import ApplicationServices
import Foundation

@main
struct ScreenToolbarTests {
    static let window = CGRect(x: 0, y: 0, width: 1040, height: 760)
    static let row = CGRect(x: 297, y: 506, width: 727, height: 146)
    static let bubble = CGRect(x: 297, y: 512, width: 560, height: 134)
    static let bar = CGRect(x: 863, y: 567, width: 76, height: 24)
    static let center = CGPoint(x: 901, y: 579)

    static func node(_ role: String, _ rect: CGRect, hidden: Bool = false, protected: Bool = false) -> AXSnapshot {
        var frame = rect
        return AXSnapshot([kAXRoleAttribute: role, "AXFrame": AXValueCreate(.cgRect, &frame)!,
                           "AXHidden": hidden, "AXProtectedContent": protected])
    }

    static func main() {
        let prefix = [node("AXWindow", window), node("AXRow", row)]
        let toolbar = [node("AXGroup", bar), node("AXToolbar", bar)]
        for (offset, role) in ["AXPopUpButton", "AXButton", "AXMenuButton"].enumerated() {
            let button = CGRect(x: 863 + offset * 26, y: 567, width: 24, height: 24)
            let point = CGPoint(x: button.midX, y: button.midY)
            let path = prefix + [node("AXGroup", bubble)] + toolbar + [node(role, button)]
            let frames = projectedAXFrames(path, point: point, window: window)
            precondition(frames == [window, row, .null, bar, bar, button])
            let nodes = frames.enumerated().map { i, frame in
                IndexedSnapNode(geometry: SnapGeometry(bounds: frame, role: path[i].role, subrole: nil,
                    parent: i == 0 ? nil : i - 1, childCount: i == 1 ? 6 : 1), element: nil)
            }
            let index = AXWindowIndex(bounds: window, nodes: nodes, secure: false)
            let chain = index.path(at: point)
            precondition(chain == [5, 4, 3, 2, 1, 0])
            let rank = semanticRank(items: nodes.map(\.geometry), path: chain, window: window)
            precondition(rank.indices == [5, 4, 1] && rank.defaultIndex == 0)
            precondition(rank.scores == [135, 120, 118])
        }
        for role in ["AXScrollArea", "AXWebArea", "AXWindow", "AXSheet"] {
            let path = prefix + [node(role, bubble)] + toolbar
            precondition(projectedAXFrames(path, point: center, window: window) == [window, row])
        }
        let plain = prefix + [node("AXGroup", bubble), node("AXButton", bar)]
        precondition(projectedAXFrames(plain, point: center, window: window) == [window, row, .null, bar])
        for unsafe in [node("AXGroup", bubble, hidden: true), node("AXGroup", bubble, protected: true),
                       node("AXSecureTextField", bubble), node("AXPasswordField", bubble)] {
            precondition(projectedAXFrames(prefix + [unsafe] + toolbar, point: center, window: window).isEmpty)
        }
        precondition(projectedAXFrames(prefix + toolbar, point: center, window: bubble).isEmpty)
        print("Floating toolbar actions, stepping, clipping and sensitive ancestry checks passed")
    }
}
