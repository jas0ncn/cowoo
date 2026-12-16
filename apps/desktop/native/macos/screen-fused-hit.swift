import ApplicationServices
import Carbon
import Foundation

// The owner is one generation of a window index. Dropping the index drops the pane cache.
final class FusedPaneCache: @unchecked Sendable {
    private struct Entry {
        let id: UUID
        let pane: CGRect
        let started: TimeInterval
        var visual: VisualSnapIndex?
        var complete = false
    }
    private var entries: [Entry] = []
    private let lock = NSLock()

    @available(macOS 14.0, *)
    func lookup(key: SnapWindowKey, window: CGRect, pane: CGRect, mayStart: Bool, active: @escaping () -> Bool)
        -> (visual: VisualSnapIndex?, pending: Bool) {
        let now = axNow()
        let id = UUID()
        let hit: Entry? = lock.withLock {
            entries.removeAll { now - $0.started > 2.5 }
            if let index = entries.firstIndex(where: { $0.pane.integral == pane.integral }) {
                let entry = entries.remove(at: index)
                entries.append(entry)
                return entry
            }
            guard mayStart else { return nil }
            if entries.count == 4 { entries.removeFirst() }
            entries.append(Entry(id: id, pane: pane, started: now))
            return nil
        }
        if let hit { return (hit.visual, !hit.complete) }
        guard mayStart else { return (nil, true) }
        Task.detached(priority: .userInitiated) { [weak self] in
            let current = { [weak self] in
                active() && self?.lock.withLock { self?.entries.contains { $0.id == id } == true } == true
            }
            let frame = await fusedSnapFrame(key: key, window: window, pane: pane, active: current)
            let visual = frame.flatMap { fingerprintedVisualSnapIndex($0.1, image: $0.0) }
            guard let self else { return }
            let valid = current()
            lock.withLock {
                guard let i = self.entries.firstIndex(where: { $0.id == id }) else { return }
                guard valid else {
                    self.entries.remove(at: i)
                    return
                }
                self.entries[i].visual = visual
                self.entries[i].complete = true
            }
        }
        return (nil, true)
    }
}

private final class LivePointProbe: @unchecked Sendable {
    private let ready = DispatchSemaphore(value: 0)
    private let end = axNow() + 0.025
    private var result: [IndexedSnapNode] = []
    private var protected = false

    init(key: SnapWindowKey, point: CGPoint, window: CGRect) {
        DispatchQueue.global(qos: .userInteractive).async { [self] in
            defer { ready.signal() }
            guard axNow() < end, !IsSecureEventInputEnabled() else { return }
            let app = AXUIElementCreateApplication(key.pid)
            AXUIElementSetMessagingTimeout(app, 0.012)
            result = directAXPath(app, point: point, window: window, deadline: end,
                                  onProtected: { self.protected = true })
        }
    }

    func finish() -> (nodes: [IndexedSnapNode], protected: Bool, timedOut: Bool) {
        guard ready.wait(timeout: .now() + max(0, end - axNow())) == .success else { return ([], false, true) }
        return (result, protected, false)
    }
}

extension ScreenSelectionEngine {
    func fusedHit(_ key: SnapWindowKey, cached: IndexedWindow, point: CGPoint, outer: CGRect,
                  allowVision: Bool, dwell: TimeInterval, active: @escaping () -> Bool) -> ScreenSnapHit {
        let window = cached.index.bounds
        let probe = LivePointProbe(key: key, point: point, window: window)
        let indexed = visibleNodes(cached.index, point: point, display: outer)
        let pane = cached.index.localBlindSpot(at: point)?.intersection(outer)
        let live = probe.finish()
        guard !live.protected, !IsSecureEventInputEnabled(), active() else { return .empty }
        let retry = cached.lastPoint != point
        if live.nodes.contains(where: { isDirectSnapTarget($0.geometry) && $0.geometry.bounds.contains(point) }) {
            let visible = visibleNodes(AXWindowIndex(bounds: window, nodes: live.nodes, secure: false),
                                       point: point, display: outer)
            return ranked(visible.nodes, path: visible.path, outer: outer, refine: false)
        }
        var refine = retry || live.timedOut
        if #available(macOS 14.0, *), allowVision, !live.timedOut, CGPreflightScreenCaptureAccess(),
           let pane, pane.width >= 120, pane.height >= 80 {
            let found = cached.panes.lookup(key: key, window: window, pane: pane,
                                            mayStart: dwell >= 0.09 && !retry, active: active)
            refine = found.pending || retry
            if let visual = found.visual {
                let local = visibleNodes(visual.index, point: point, display: outer)
                let path = local.path.filter { visual.fingerprints[$0] != nil }
                var hit = ranked(local.nodes, path: path, outer: outer, refine: retry)
                if !hit.indices.isEmpty {
                    hit.visualFingerprints = visual.fingerprints
                    return hit
                }
            }
        }
        let result = ranked(indexed.nodes, path: indexed.path, outer: outer, refine: refine)
        if result.indices.isEmpty && !live.nodes.isEmpty {
            let index = AXWindowIndex(bounds: window, nodes: live.nodes, secure: false)
            let visible = visibleNodes(index, point: point, display: outer)
            return ranked(visible.nodes, path: visible.path, outer: outer, refine: refine)
        }
        return result
    }
}
