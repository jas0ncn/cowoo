import ApplicationServices
import Carbon
import Foundation

@main struct ScreenVisualFusionTests {
    static let window = CGRect(x: -1200, y: 37, width: 1100, height: 720)
    static let column = CGRect(x: -750, y: 80, width: 600, height: 370)
    static let bubble = CGRect(x: -660, y: 110, width: 292, height: 87)
    static let avatar = CGRect(x: -722, y: 112, width: 40, height: 40)
    static func main() throws {
        let text = [CGRect(x: -640, y: 130, width: 230, height: 18),
                    CGRect(x: -640, y: 157, width: 164, height: 18),
                    CGRect(x: -625, y: 270, width: 115, height: 18),
                    CGRect(x: -630, y: 302, width: 149, height: 16)]
        let items = fuseVisualRegions(column: column, components: [avatar, bubble], lines: text, bands: [])
        let index = indexFusedRegions(items, bounds: column)
        func roles(_ rect: CGRect) -> [String] {
            index.path(at: CGPoint(x: rect.midX, y: rect.midY)).map { index.nodes[$0].geometry.role }
        }
        precondition(roles(avatar) == ["VisualItem", "VisualRow", "VisualPane"])
        precondition(roles(bubble) == ["VisualBubble", "VisualRow", "VisualPane"])
        precondition(roles(text[3]) == ["VisualParagraph", "VisualRow", "VisualPane"])
        precondition(items.filter { $0.role == "VisualRow" }.count == 2)
        // A wide chat row is still a block even when it is more than 18 times as wide as it is tall.
        let wide = CGRect(x: 300, y: 33, width: 1192, height: 865)
        let narrow = CGRect(x: 300, y: 441, width: 1192, height: 36)
        let rows = indexFusedRegions([VisualRegion(role: "VisualPane", bounds: wide),
                                      VisualRegion(role: "VisualRow", bounds: narrow)], bounds: wide)
        let rank = semanticRank(items: rows.nodes.map(\.geometry),
                                     path: rows.path(at: CGPoint(x: 425, y: 473)),
                                     window: CGRect(x: 0, y: 33, width: 1492, height: 865))
        precondition(rows.nodes[rank.indices[rank.defaultIndex]].geometry.role == "VisualRow")
        let root = SnapGeometry(bounds: window, role: "AXWindow", subrole: nil, parent: nil, childCount: 1)
        let pane = SnapGeometry(bounds: column, role: "AXGroup", subrole: nil, parent: 0, childCount: 0)
        let tree = [root,pane].map { IndexedSnapNode(geometry: $0, element: nil) }
        let partial = AXWindowIndex(bounds: window, nodes: tree, secure: false)
        let pointer = CGPoint(x: bubble.midX, y: bubble.midY)
        precondition(partial.localBlindSpot(at: pointer) == column)
        precondition(AXWindowIndex(bounds: window, nodes: tree, secure: true).localBlindSpot(at: pointer) == nil)
        let control = SnapGeometry(bounds: bubble, role: "AXButton", subrole: nil, parent: 1, childCount: 0)
        let ready = AXWindowIndex(bounds: window, nodes: tree + [IndexedSnapNode(geometry: control, element: nil)],
                                  secure: false)
        precondition(ready.localBlindSpot(at: pointer) == nil)
        let routing = HoverTapAreas(work: [column], passthrough: [bubble])
        precondition(!routing.picks(pointer) && routing.picks(CGPoint(x: avatar.midX, y: avatar.midY)))
        precondition(!routing.picks(CGPoint(x: column.midX, y: 20)))
        let context = CGContext(data: nil, width: 600, height: 370, bitsPerComponent: 8, bytesPerRow: 0,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(gray: 0.85, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 600, height: 370))
        context.setFillColor(CGColor(gray: 0.45, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 158, height: 370))
        context.fill(CGRect(x: 210, y: 110, width: 65, height: 65))
        let image = context.makeImage()!
        let layout = SnapVisualLayout(image, bounds: column)!
        precondition(layout.panes().count == 2)
        let visual = try layout.fusedIndex(image: image, active: { true })!
        let point = CGPoint(x: column.minX + 235, y: column.minY + 230)
        let path = visual.path(at: point)
        precondition(path.map { visual.nodes[$0].geometry.role } == ["VisualItem", "VisualRow", "VisualPane"])
        let fingerprint = fingerprintedVisualSnapIndex(visual, image: image)!.fingerprints[path[0]]!
        let chosen = visual.nodes[path[0]].geometry.bounds
        precondition(validatedVisualSnapCrop(image: image, index: visual, point: point, selection: chosen,
                                             display: window, fingerprint: fingerprint) != nil)
        context.fill(CGRect(x: 115, y: 130, width: 4, height: 4))
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: 232, y: 132, width: 1, height: 1))
        precondition(validatedVisualSnapCrop(image: context.makeImage()!, index: visual, point: point, selection: chosen,
                                             display: window, fingerprint: fingerprint) == nil)
        print("Fused columns, bubbles, paragraphs, rows, partial panes, tap routing and fingerprints passed")
    }
}
