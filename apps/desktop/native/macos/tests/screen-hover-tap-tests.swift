import Foundation

@main struct ScreenHoverTapTests {
    static func main() {
        let work = CGRect(x: -1512, y: 37, width: 1512, height: 940)
        let panel = CGRect(x: -820, y: 95, width: 500, height: 108)
        let input = CGPoint(x: -620, y: 225)
        var areas = HoverTapAreas(work: [work], passthrough: [panel])
        precondition(areas.route(input) == .pick)
        // The chip row grows over a stationary pointer during lock.
        areas.passthrough = [CGRect(x: -820, y: 95, width: 380, height: 144)]
        precondition(areas.route(areas.lastPick!) == .leave)
        precondition(areas.lastPick == nil)
        precondition(areas.route(input) == .pass)
        precondition(areas.route(CGPoint(x: -820, y: 95)) == .pass)
        precondition(areas.route(CGPoint(x: -440, y: 95)) == .pick)
        precondition(areas.route(input) == .leave)
        precondition(areas.route(input) == .pass)
        areas.passthrough = [panel.offsetBy(dx: 260, dy: 70)]
        precondition(areas.route(input) == .pick)
        precondition(areas.route(CGPoint(x: -300, y: 180)) == .leave)
        precondition(areas.route(CGPoint(x: -300, y: 36)) == .pass)
        print("Hover exit, panel resize, relocation and global coordinates passed")
    }
}
