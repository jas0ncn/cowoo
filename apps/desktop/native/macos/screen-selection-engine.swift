import ApplicationServices
import Carbon
import CoreGraphics
import Foundation

struct SnapWindowKey: Hashable {
    let id: Int
    let pid: pid_t
}

struct ScreenSnapHit {
    let nodes: [IndexedSnapNode]
    let indices: [Int]
    let scores: [Int]
    let defaultIndex: Int
    let refine: Bool
    let labels: [Int: String]
    var visualFingerprints: [Int: String] = [:]

    static let empty = ScreenSnapHit(nodes: [], indices: [], scores: [], defaultIndex: 0, refine: false, labels: [:])
}

struct IndexedWindow {
    let panes = FusedPaneCache()
    let index: AXWindowIndex
    var spotCheck: TimeInterval = 0
    var lastPoint: CGPoint?
}

final class ScreenSelectionEngine: @unchecked Sendable {
    private let lock = NSLock()
    private var accessOrder: [SnapWindowKey] = []
    private var entries: [SnapWindowKey: IndexedWindow] = [:]
    private var activeWindow: SnapWindowKey?
    private var activeSince: TimeInterval = 0
    private var generation = 0
    private var building: Int?
    private var activating: Set<pid_t> = []
    private var activated: [pid_t: TimeInterval] = [:]

    func clear() {
        lock.withLock {
            generation += 1
            activeWindow = nil
            building = nil
            accessOrder.removeAll()
            entries.removeAll()
        }
    }

    func leaveWindow() {
        lock.withLock {
            guard activeWindow != nil else { return }
            generation += 1
            activeWindow = nil
            building = nil
        }
    }

    private func valid(_ version: Int, _ key: SnapWindowKey) -> Bool {
        lock.withLock { generation == version && activeWindow == key }
    }

    private func isChromium(_ bundle: String?) -> Bool {
        guard let bundle else { return false }
        let id = bundle.lowercased()
        return ["chrome", "chromium", "edgemac", "arc", "brave", "ego.", "cursor", "vscode",
                "slack", "notion", "discord", "lark"].contains { id.contains($0) }
    }

    func warm(_ key: SnapWindowKey, bundle: String?) {
        guard AXIsProcessTrusted() else { return }
        let shouldActivate = lock.withLock {
            let now = axNow()
            activated = activated.filter { now - $0.value < 15 }
            guard activated[key.pid] == nil, activating.insert(key.pid).inserted else { return false }
            return true
        }
        guard shouldActivate else { return }
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            let app = AXUIElementCreateApplication(key.pid)
            AXUIElementSetMessagingTimeout(app, 0.025)
            let manual = "AXManualAccessibility" as CFString
            let enhanced = "AXEnhancedUserInterface" as CFString
            if isChromium(bundle) {
                let result = AXUIElementSetAttributeValue(app, manual, kCFBooleanTrue)
                if result != .success { AXUIElementSetAttributeValue(app, enhanced, kCFBooleanTrue) }
            } else {
                AXUIElementSetAttributeValue(app, enhanced, kCFBooleanTrue)
                AXUIElementSetAttributeValue(app, manual, kCFBooleanTrue)
            }
            lock.withLock {
                activating.remove(key.pid)
                activated[key.pid] = axNow()
            }
        }
    }

    private func scheduleBuild(_ key: SnapWindowKey, bounds: CGRect, version: Int, enhance: Bool = false) {
        let queued = lock.withLock {
            guard generation == version, building != version else { return false }
            building = version
            return true
        }
        guard queued else { return }
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            guard valid(version, key) else { return }
            let app = AXUIElementCreateApplication(key.pid)
            AXUIElementSetMessagingTimeout(app, 0.025)
            if enhance { AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue) }
            let deadline = axNow() + 0.22
            let index = matchingAXWindow(app, window: bounds, deadline: deadline).map { root in
                buildAXWindowIndex(root: root, bounds: bounds, deadline: deadline,
                                   active: { self.valid(version, key) })
            }
            lock.withLock {
                guard generation == version, activeWindow == key else { return }
                building = nil
                guard let index, !index.nodes.isEmpty else { return }
                accessOrder.removeAll { $0 == key }
                accessOrder.append(key)
                entries[key] = IndexedWindow(index: index)
                if accessOrder.count > 3 { entries.removeValue(forKey: accessOrder.removeFirst()) }
            }
        }
    }

    private func activate(_ key: SnapWindowKey, bounds: CGRect, point: CGPoint) -> (version: Int, entry: IndexedWindow?, dwell: TimeInterval) {
        lock.withLock {
            let now = axNow()
            if activeWindow != key {
                generation += 1
                building = nil
                activeWindow = key
                activeSince = now
            }
            if let cached = entries[key], !sameBounds(cached.index.bounds, bounds, slop: 2) {
                entries.removeValue(forKey: key)
                accessOrder.removeAll { $0 == key }
                generation += 1
                building = nil
            }
            let previous = entries[key]
            if previous != nil {
                accessOrder.removeAll { $0 == key }
                accessOrder.append(key)
                entries[key]?.lastPoint = point
            }
            return (generation, previous, now - activeSince)
        }
    }

    func visibleNodes(_ index: AXWindowIndex, point: CGPoint, display: CGRect) -> (nodes: [IndexedSnapNode], path: [Int]) {
        let nodes = index.nodes.map { node in
            let g = node.geometry
            return IndexedSnapNode(geometry: SnapGeometry(bounds: g.bounds.intersection(display), role: g.role,
                subrole: g.subrole, parent: g.parent, childCount: g.childCount), element: node.element)
        }
        return (nodes, index.path(at: point))
    }

    func hit(key: SnapWindowKey, bundle: String?, point: CGPoint, bounds: CGRect, display: CGRect, allowVision: Bool) -> ScreenSnapHit {
        guard AXIsProcessTrusted(), !IsSecureEventInputEnabled() else {
            clear()
            return .empty
        }
        let (version, cached, dwell) = activate(key, bounds: bounds, point: point)
        let outer = bounds.intersection(display)
        if let cached {
            let pointPath = cached.index.path(at: point)
            if axNow() - cached.spotCheck >= 0.35,
               let node = pointPath.compactMap({ cached.index.nodes[$0].element != nil ? cached.index.nodes[$0] : nil }).first,
               let element = node.element {
                let live = snapshot(element).0
                if live.secure || live.hidden || live.bounds.map({
                    !sameBounds($0.intersection(bounds), node.geometry.bounds, slop: 4)
                }) ?? true {
                    lock.withLock {
                        entries.removeValue(forKey: key)
                        accessOrder.removeAll { $0 == key }
                    }
                    scheduleBuild(key, bounds: bounds, version: version)
                    return direct(key, point: point, bounds: bounds, outer: outer, refine: true)
                }
                lock.withLock { if entries[key]?.index.created == cached.index.created { entries[key]?.spotCheck = axNow() } }
            }
            if axNow() - cached.index.created >= 2 {
                scheduleBuild(key, bounds: bounds, version: version)
            }
            return fusedHit(key, cached: cached, point: point, outer: outer, allowVision: allowVision, dwell: dwell,
                            active: { [weak self] in self?.valid(version, key) == true && !desktopIsLocked() })
        }
        warm(key, bundle: bundle)
        let result = direct(key, point: point, bounds: bounds, outer: outer, refine: true)
        let coarse = !result.scores.contains { $0 >= 65 }
        scheduleBuild(key, bounds: bounds, version: version,
                      enhance: coarse && isChromium(bundle))
        return result
    }

    private func direct(_ key: SnapWindowKey, point: CGPoint, bounds: CGRect, outer: CGRect, refine: Bool) -> ScreenSnapHit {
        let app = AXUIElementCreateApplication(key.pid)
        AXUIElementSetMessagingTimeout(app, 0.012)
        let nodes = directAXPath(app, point: point, window: bounds, deadline: axNow() + 0.025)
        let clipped = visibleNodes(AXWindowIndex(bounds: bounds, nodes: nodes, secure: false),
                                   point: point, display: outer)
        return ranked(clipped.nodes, path: clipped.path, outer: outer, refine: refine)
    }

    func ranked(_ nodes: [IndexedSnapNode], path: [Int], outer: CGRect, refine: Bool) -> ScreenSnapHit {
        let rank = semanticRank(items: nodes.map(\.geometry), path: path, window: outer)
        var labels: [Int: String] = [:]
        if let index = rank.indices.indices.contains(rank.defaultIndex) ? rank.indices[rank.defaultIndex] : nil,
           let element = nodes[index].element, !IsSecureEventInputEnabled() {
            let ancestors = path.drop(while: { $0 != index }).compactMap { nodes[$0].element }
            labels[index] = safeAXSummary(element, ancestors: ancestors[...], deadline: axNow() + 0.035) ?? ""
        }
        return ScreenSnapHit(nodes: nodes, indices: rank.indices, scores: rank.scores, defaultIndex: rank.defaultIndex,
                             refine: refine, labels: labels)
    }

    func cachedIndex(_ key: SnapWindowKey) -> AXWindowIndex? {
        lock.withLock { entries[key]?.index }
    }
}
