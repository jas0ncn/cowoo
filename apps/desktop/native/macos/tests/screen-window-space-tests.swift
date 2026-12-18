import CoreGraphics
import Foundation

@main
struct ScreenWindowSpaceTests {
    static func main() throws {
        let request: Payload = ["windowId": 314, "pid": 81]
        let number = kCGWindowNumber as String
        let owner = kCGWindowOwnerPID as String
        let others: [Payload] = [[number: 314, owner: 77], [number: 469, owner: 81]]
        let absent = try windowOnScreen(request, in: others)
        precondition(!absent)
        let present = try windowOnScreen(request, in: others + [[number: 314, owner: 81]])
        precondition(present)
        // A missing WindowServer list must not look like a verified off-Space window.
        let unavailable = try? windowOnScreen(request, in: nil)
        precondition(unavailable == nil)
        print("Active Space window identity and unavailable WindowServer checks passed")
    }
}
