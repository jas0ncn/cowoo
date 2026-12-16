import ApplicationServices
import Carbon
import Foundation

extension ScreenSelectionEngine {
    func verifiedNode(key: SnapWindowKey, point: CGPoint, window: CGRect, selection: CGRect, display: CGRect)
        -> (AXUIElement, [AXUIElement])? {
        let deadline = axNow() + 0.17
        let app = AXUIElementCreateApplication(key.pid)
        AXUIElementSetMessagingTimeout(app, 0.03)
        let matches: (AXUIElement) -> Bool = { element in
            guard axNow() < deadline else { return false }
            let info = snapshot(element).0
            return !info.hidden && !info.secure && info.bounds.map {
                sameBounds($0.intersection(window).intersection(display), selection, slop: 2)
            } == true
        }
        let direct = directAXPath(app, point: point, window: window, deadline: deadline).compactMap(\.element)
        if let index = direct.lastIndex(where: matches) { return (direct[index], Array(direct[...index].reversed())) }
        let cached = cachedIndex(key)
        guard let cached, sameBounds(cached.bounds, window, slop: 2) else { return nil }
        let path = cached.path(at: point).compactMap { cached.nodes[$0].element }
        guard let index = path.firstIndex(where: matches) else { return nil }
        return (path[index], Array(path[index...]))
    }

    @available(macOS 14.0, *)
    func captureVerifiedVisual(key: SnapWindowKey, point: CGPoint, selection: CGRect, window: CGRect,
                               display: CGRect, fingerprint: String, active: @escaping () -> Bool) async -> CGImage? {
        guard active(), AXIsProcessTrusted(), !IsSecureEventInputEnabled(), CGPreflightScreenCaptureAccess(),
              display.contains(selection), window.contains(selection), selection.contains(point) else { return nil }
        let app = AXUIElementCreateApplication(key.pid)
        AXUIElementSetMessagingTimeout(app, 0.025)
        let deadline = axNow() + 0.22
        guard let root = matchingAXWindow(app, window: window, deadline: deadline) else { return nil }
        let live = buildAXWindowIndex(root: root, bounds: window, deadline: deadline,
                                      active: { !IsSecureEventInputEnabled() })
        var protected = false
        let path = directAXPath(app, point: point, window: window, deadline: axNow() + 0.05,
                                onProtected: { protected = true })
        guard !protected, !path.contains(where: { isDirectSnapTarget($0.geometry) }),
              let pane = live.localBlindSpot(at: point)?.intersection(display), pane.contains(selection),
              let (frame, index) = await fusedSnapFrame(key: key, window: window, pane: pane, active: active)
        else { return nil }
        return validatedVisualSnapCrop(image: frame, index: index, point: point, selection: selection,
                                       display: display, fingerprint: fingerprint)
    }
}
