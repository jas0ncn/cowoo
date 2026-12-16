import ApplicationServices
import Carbon
import CoreGraphics
import Foundation

private let geometryKeys = ["AXFrame", kAXPositionAttribute, kAXSizeAttribute]
private let metadataKeys = geometryKeys + [kAXRoleAttribute, kAXSubroleAttribute, "AXHidden", "AXProtectedContent"]

func batchAX(_ element: AXUIElement, _ keys: [String]) -> [String: Any] {
    var raw: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(element, keys as CFArray, [], &raw) == .success,
          let values = raw as? [Any] else { return [:] }
    return Dictionary(uniqueKeysWithValues: zip(keys, values))
}

private func validBounds(_ rect: CGRect) -> CGRect? {
    rect.minX.isFinite && rect.minY.isFinite && rect.width.isFinite && rect.height.isFinite &&
        rect.width > 0 && rect.height > 0 ? rect : nil
}

func batchedFrame(_ values: [String: Any]) -> CGRect? {
    func value(_ key: String) -> AXValue? {
        guard let raw = values[key] as CFTypeRef?, CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
        return (raw as! AXValue)
    }
    var rect = CGRect.zero
    if let frame = value("AXFrame"), AXValueGetValue(frame, .cgRect, &rect) { return validBounds(rect) }
    guard let position = value(kAXPositionAttribute), let dimensions = value(kAXSizeAttribute) else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(position, .cgPoint, &point), AXValueGetValue(dimensions, .cgSize, &size) else { return nil }
    return validBounds(CGRect(origin: point, size: size))
}

struct AXSnapshot {
    let bounds: CGRect?
    let role: String
    let subrole: String?
    let hidden: Bool
    let secure: Bool

    init(_ values: [String: Any]) {
        bounds = batchedFrame(values)
        role = values[kAXRoleAttribute] as? String ?? "AXUnknown"
        subrole = values[kAXSubroleAttribute] as? String
        hidden = (values["AXHidden"] as? Bool) == true
        secure = [role, subrole].contains("AXSecureTextField") ||
            [role, subrole].contains("AXPasswordField") || (values["AXProtectedContent"] as? Bool) == true
    }
}

func snapshot(_ element: AXUIElement, parent: Bool = false) -> (AXSnapshot, AXUIElement?) {
    let values = batchAX(element, parent ? metadataKeys + [kAXParentAttribute] : metadataKeys)
    return (AXSnapshot(values), uiElement(values[kAXParentAttribute] as CFTypeRef?))
}

func axNow() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

func childPage(_ element: AXUIElement, _ key: String, range: Range<Int>) -> [AXUIElement] {
    guard !range.isEmpty else { return [] }
    var values: CFArray?
    guard AXUIElementCopyAttributeValues(element, key as CFString, range.lowerBound, range.count, &values) == .success else { return [] }
    return values as? [AXUIElement] ?? []
}

func axChildren(_ element: AXUIElement, viewport: CGRect, canContinue: () -> Bool) -> [AXUIElement] {
    for key in ["AXVisibleRows", "AXVisibleChildren", kAXChildrenAttribute] {
        guard canContinue() else { return [] }
        var count: CFIndex = 0
        let status = AXUIElementGetAttributeValueCount(element, key as CFString, &count)
        if status != .success {
            let page = childPage(element, key, range: 0..<64)
            if !page.isEmpty { return page }
            continue
        }
        guard count > 0 else { continue }
        var pages: [Range<Int>] = []
        let longList = key == kAXChildrenAttribute && count > 160
        if !longList {
            pages = stride(from: 0, to: min(600, count), by: 64).map { $0..<min($0 + 64, min(600, count)) }
        } else {
            if let viewportRange = viewportIndexRange(count: count, viewport: viewport, position: { index in
                guard canContinue(), let item = childPage(element, key, range: index..<(index + 1)).first else { return nil }
                return batchedFrame(batchAX(item, geometryKeys))
            }) {
                pages.append(viewportRange)
            }
            pages.append((count - 96)..<count)
            pages.append(0..<64)
        }
        var result: [AXUIElement] = []
        var seen = Set<AXUIElement>()
        for page in pages where canContinue() {
            let children = childPage(element, key, range: page)
            let ordered = longList && page.upperBound == count ? Array(children.reversed()) : children
            result.append(contentsOf: ordered.filter { seen.insert($0).inserted })
        }
        if !result.isEmpty { return result }
    }
    return []
}

struct IndexedSnapNode {
    let geometry: SnapGeometry
    let element: AXUIElement?
}

struct SnapSpatialGrid {
    private let window: CGRect
    private var buckets = Array(repeating: [Int](), count: 256)

    init(window: CGRect, bounds: [CGRect]) {
        self.window = window
        for (index, rect) in bounds.enumerated() {
            let clipped = rect.intersection(window)
            guard !clipped.isNull, !clipped.isEmpty else { continue }
            let a = cell(CGPoint(x: clipped.minX, y: clipped.minY))
            let b = cell(CGPoint(x: clipped.maxX, y: clipped.maxY))
            for y in a.y...b.y {
                for x in a.x...b.x { buckets[y * 16 + x].append(index) }
            }
        }
    }

    private func cell(_ point: CGPoint) -> (x: Int, y: Int) {
        (max(0, min(15, Int((point.x - window.minX) / window.width * 16))),
         max(0, min(15, Int((point.y - window.minY) / window.height * 16))))
    }

    func lookup(_ point: CGPoint) -> [Int] {
        guard window.contains(point) else { return [] }
        let coordinate = cell(point)
        return buckets[coordinate.y * 16 + coordinate.x]
    }
}

struct AXWindowIndex {
    let bounds: CGRect
    let nodes: [IndexedSnapNode]
    let grid: SnapSpatialGrid
    let secure: Bool
    let created = axNow()

    init(bounds: CGRect, nodes: [IndexedSnapNode], secure: Bool) {
        self.bounds = bounds
        self.nodes = nodes
        self.grid = SnapSpatialGrid(window: bounds, bounds: nodes.map { $0.geometry.bounds })
        self.secure = secure

    }

    func path(at point: CGPoint) -> [Int] {
        let hits = grid.lookup(point).filter { nodes[$0].geometry.bounds.contains(point) }
        guard var index = hits.min(by: {
            let a = nodes[$0].geometry
            let b = nodes[$1].geometry
            return a.area == b.area ? $0 > $1 : a.area < b.area
        }) else { return [] }
        var result = [index]
        while let parent = nodes[index].geometry.parent {
            result.append(parent)
            index = parent
        }
        return result
    }

    func localBlindSpot(at point: CGPoint) -> CGRect? {
        guard !secure, let first = path(at: point).first else { return nil }
        let leaf = nodes[first].geometry
        guard ["AXWindow", "AXWebArea", "AXScrollArea", "AXGroup", "AXUnknown", "AXLayoutArea",
               "AXList", "AXTable"].contains(leaf.role),
              leaf.bounds.width >= 120, leaf.bounds.height >= 80 else { return nil }
        return leaf.bounds
    }
}

func clipsAXChildren(_ role: String) -> Bool {
    ["AXWindow", "AXScrollArea", "AXWebArea", "AXSplitGroup", "AXSheet", "AXPopover"].contains(role)
}

func buildAXWindowIndex(root: AXUIElement, bounds: CGRect, deadline: TimeInterval,
                        active: @escaping () -> Bool) -> AXWindowIndex {
    var queue: [(AXUIElement, Int?, CGRect, Int)] = [(root, nil, bounds, 0)]
    var seen = Set<AXUIElement>()
    var nodes: [IndexedSnapNode] = []
    var index = 0
    var secure = false
    let canContinue = { axNow() < deadline && active() }
    while index < queue.count && nodes.count < 600 && canContinue() {
        let (element, parent, viewport, depth) = queue[index]
        index += 1
        guard seen.insert(element).inserted else { continue }
        let info = snapshot(element).0
        guard !info.hidden else { continue }
        let rect = info.bounds?.intersection(viewport) ?? viewport
        let clips = clipsAXChildren(info.role)
        let childViewport = clips ? rect : viewport
        guard !childViewport.isNull, childViewport.width >= 2, childViewport.height >= 2 else { continue }
        if info.secure {
            secure = true
            continue
        }
        let last = nodes.count
        let limit = 24
        let children = depth < limit ? axChildren(element, viewport: childViewport, canContinue: canContinue) : []
        let geometry = SnapGeometry(bounds: rect, role: info.role, subrole: info.subrole, parent: parent, childCount: children.count)
        nodes.append(IndexedSnapNode(geometry: geometry, element: element))
        if queue.count < 4_000 {
            queue.append(contentsOf: children.prefix(4_000 - queue.count).map { ($0, last, childViewport, depth + 1) })
        }
    }
    return AXWindowIndex(bounds: bounds, nodes: nodes, secure: secure)
}
