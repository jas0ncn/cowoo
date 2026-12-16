import ApplicationServices
import Carbon
import Foundation

private let maxDepth = 18
private let maxNodes = 100
func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func uiElement(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func frame(_ element: AXUIElement) -> CGRect? {
    batchedFrame(batchAX(element, ["AXFrame", kAXPositionAttribute, kAXSizeAttribute]))
}

func sameBounds(_ lhs: CGRect, _ rhs: CGRect, slop: Double = 4) -> Bool {
    abs(lhs.minX - rhs.minX) <= slop && abs(lhs.minY - rhs.minY) <= slop
        && abs(lhs.maxX - rhs.maxX) <= slop && abs(lhs.maxY - rhs.maxY) <= slop
}

func isDockDisplaySurface(bundleID: String?, layer: Int, bounds: CGRect, display: CGRect) -> Bool {
    bundleID == "com.apple.dock" && layer == Int(CGWindowLevelForKey(.dockWindow))
        && bounds.insetBy(dx: -1, dy: -1).contains(display)
}

func isSelectableAXFrame(_ bounds: CGRect, at point: CGPoint, in window: CGRect) -> Bool {
    let clipped = bounds.intersection(window)
    return clipped.contains(point) && clipped.width >= 12 && clipped.height >= 10 && !sameBounds(window, clipped)
}

func secure(_ element: AXUIElement) -> Bool {
    [kAXRoleAttribute, kAXSubroleAttribute].contains { key in
        guard let value = attribute(element, key) as? String else { return false }
        return value == "AXSecureTextField" || value == "AXPasswordField"
    } || (attribute(element, "AXProtectedContent") as? Bool) == true
}

func preferredAXSummary(
    role: String,
    attributes: (String) -> String?
) -> String? {
    guard role != "AXSecureTextField", role != "AXPasswordField" else { return nil }
    let keys = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute]
    for key in keys {
        if key == kAXValueAttribute && role != "AXStaticText" { continue }
        guard let value = attributes(key) else { continue }
        let sample = String(decoding: value.utf16.prefix(300), as: UTF16.self)
        let summary = sample
            .components(separatedBy: .controlCharacters).joined(separator: " ")
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !summary.isEmpty, summary.caseInsensitiveCompare(role) != .orderedSame,
              summary.caseInsensitiveCompare(String(role.dropFirst(2))) != .orderedSame
        else { continue }
        let prefix = String(decoding: summary.utf16.prefix(120), as: UTF16.self)
        return sample == value && prefix == summary ? prefix : prefix + "…"
    }
    return nil
}

func safeAXSummary(_ element: AXUIElement, ancestors: ArraySlice<AXUIElement>, deadline: TimeInterval) -> String? {
    let safetyKeys = [kAXRoleAttribute, kAXSubroleAttribute, "AXHidden", "AXProtectedContent"]
    var role: String?
    for ancestor in ancestors {
        guard !IsSecureEventInputEnabled(), axNow() < deadline else { return nil }
        let values = batchAX(ancestor, safetyKeys)
        let info = AXSnapshot(values)
        guard values[kAXRoleAttribute] is String, !info.secure, !info.hidden else { return nil }
        if ancestor == element { role = info.role }
    }
    guard let role, !IsSecureEventInputEnabled(), axNow() < deadline else { return nil }
    var keys = [kAXTitleAttribute, kAXDescriptionAttribute]
    if role == "AXStaticText" { keys.append(kAXValueAttribute) }
    let values = batchAX(element, keys)
    guard !IsSecureEventInputEnabled() else { return nil }
    return preferredAXSummary(role: role) { values[$0] as? String }
}

struct AXGeometryNode {
    let bounds: CGRect?
    let hidden: Bool
}

// Use the smallest visible hit and retain its ancestor path for stepping and secure-field checks.
func visibleAXPath<Node: Equatable>(
    root: Node,
    point: CGPoint,
    clip: CGRect,
    maxVisits: Int = maxNodes,
    maxLevels: Int = maxDepth,
    mayVisit: () -> Bool,
    geometry: (Node) -> AXGeometryNode,
    children: (Node) -> [Node]
) -> [Node] {
    var bestPath: [Node] = []
    var bestArea = CGFloat.infinity
    var visits = 0
    func visit(_ node: Node, parents: [Node], clip: CGRect) {
        guard visits < maxVisits, parents.count < maxLevels, mayVisit(), !parents.contains(node) else { return }
        visits += 1
        let info = geometry(node)
        guard !info.hidden else { return }
        let bounds = info.bounds.map { $0.intersection(clip) } ?? clip
        guard bounds.contains(point) else { return }
        let path = parents + [node]
        let area = bounds.width * bounds.height
        if info.bounds != nil && (area < bestArea || (area == bestArea && path.count > bestPath.count)) {
            bestArea = area
            bestPath = path
        }
        guard mayVisit(), visits < maxVisits else { return }
        for child in children(node) {
            if !mayVisit() || visits >= maxVisits { break }
            visit(child, parents: path, clip: bounds)
        }
    }
    visit(root, parents: [], clip: clip)
    return Array(bestPath.reversed())
}

func shouldSkipSystemOverlayWindow(bundleID: String?, layer: Int, bounds: CGRect, display: CGRect,
                                   prohibited: Bool, regular: Bool) -> Bool {
    let nonContent: Set<String> = [
        "com.apple.WindowServer", "com.apple.WallpaperAgent", "com.apple.screencaptureui",
        "com.apple.TextInputMenuAgent", "com.apple.universalcontrol"
    ]
    if let bundleID, nonContent.contains(bundleID) { return true }
    if isDockDisplaySurface(bundleID: bundleID, layer: layer, bounds: bounds, display: display) { return true }
    let overlap = bounds.intersection(display)
    let displayArea = display.width * display.height
    if !regular && layer > 0 && !overlap.isNull && overlap.width * overlap.height >= displayArea * 0.95 { return true }
    return prohibited
}

// A floating toolbar can be a child of a message bubble while living outside its frame.
// Bypass only layout groups on a verified point hit. Keep them in the security ancestry.
func projectedAXFrames(_ path: [AXSnapshot], point: CGPoint, window: CGRect) -> [CGRect] {
    guard window.contains(point), !path.contains(where: { $0.hidden || $0.secure }) else { return [] }
    var frames: [CGRect] = []
    var clip = window
    for info in path {
        let rect = info.bounds?.intersection(clip) ?? clip
        if !clipsAXChildren(info.role) {
            frames.append(rect.contains(point) ? rect : .null)
            continue
        }
        guard rect.contains(point) else { break }
        frames.append(rect)
        clip = rect
    }
    return frames
}

func directAXPath(_ app: AXUIElement, point: CGPoint, window: CGRect, deadline: TimeInterval,
                  onProtected: () -> Void = {}) -> [IndexedSnapNode] {
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit) == .success else { return [] }
    var seen = Set<AXUIElement>()
    var path: [(AXUIElement, AXSnapshot)] = []
    var complete = false
    while let node = hit, seen.insert(node).inserted, path.count < 24, axNow() < deadline {
        let (info, parent) = snapshot(node, parent: true)
        if info.secure { onProtected(); return [] }
        guard !info.hidden else { return [] }
        path.append((node, info))
        if info.role == "AXWindow" || info.role == "AXApplication" {
            complete = true
            break
        }
        hit = parent
    }
    guard complete,
          path.last?.1.role != "AXWindow" || path.last?.1.bounds.map({ sameBounds($0, window, slop: 12) }) == true else { return [] }
    path.reverse()
    let frames = projectedAXFrames(path.map { $0.1 }, point: point, window: window)
    return frames.enumerated().map { index, rect in
        let (element, info) = path[index]
        let geometry = SnapGeometry(bounds: rect, role: info.role, subrole: info.subrole,
                                    parent: index == 0 ? nil : index - 1, childCount: 1)
        return IndexedSnapNode(geometry: geometry, element: element)
    }
}

func matchingAXWindow(_ app: AXUIElement, window: CGRect, deadline: TimeInterval) -> AXUIElement? {
    var closest: (AXUIElement, CGFloat)?
    var windows = childPage(app, kAXWindowsAttribute, range: 0..<16)
    if windows.isEmpty, let focused = uiElement(attribute(app, kAXFocusedWindowAttribute)) { windows = [focused] }
    for candidate in windows where axNow() < deadline {
        let (info, _) = snapshot(candidate)
        guard let rect = info.bounds, !info.hidden, !info.secure else { continue }
        if sameBounds(rect, window, slop: 6) { return candidate }
        let overlap = rect.intersection(window)
        let common = overlap.isNull ? 0 : overlap.width * overlap.height
        let area = rect.width * rect.height + window.width * window.height
        if common > 0, 2 * common / area >= 0.82, closest.map({ $0.1 < common }) ?? true {
            closest = (candidate, common)
        }
    }
    return closest?.0
}
