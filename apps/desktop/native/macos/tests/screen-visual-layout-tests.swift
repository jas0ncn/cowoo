import CoreGraphics
import Foundation

@main
struct VisualLayoutTests {
    static let bounds = CGRect(x: -1600, y: 37, width: 1600, height: 1200)
    static func main() throws {
        try compare(dark: false)
        try compare(dark: true)
        let empty = chat(dark: false, empty: true)
        for rows in [false, true] {
            let boxes = SnapVisualLayout(empty, bounds: bounds)!.regions(rows: rows)
            precondition(boxes.isEmpty)
        }
        print("Visual layout checks passed for light and dark content, rows, clipping and revalidation")
    }

    static func chat(dark: Bool, empty: Bool = false, changed: Bool = false) -> CGImage {
        let context = CGContext(data: nil, width: 800, height: 600, bitsPerComponent: 8, bytesPerRow: 0,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        func box(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ shade: CGFloat) {
            context.setFillColor(CGColor(gray: dark ? 1 - shade : shade, alpha: 1))
            context.fill(CGRect(x: x, y: 600 - y - h, width: w, height: h))
        }
        box(0, 0, 800, 600, 0.94)
        if empty { return context.makeImage()! }
        box(0, 0, 202, 600, 0.9)
        for y in stride(from: 20, through: 555, by: 52) {
            box(20, y, 30, 30, 0.25)
            box(65, y, 80, 10, 0.4)
            box(65, y + 16, 95, 10, 0.55)
        }
        box(226, 60, 32, 32, 0.3)
        box(273, 60, 180, 50, 0.97)
        box(287, 70, 150, 12, 0.1)
        box(287, 87, 80, 12, 0.1)
        if changed { box(290, 91, 1, 1, 0.4) }
        box(470, 135, 48, 12, 0.5)
        box(735, 170, 32, 32, 0.37)
        box(514, 170, 205, 90, 0.5)
        box(202, 480, 598, 2, 0.67)
        box(220, 492, 100, 14, 0.1)
        return context.makeImage()!
    }

    static func compare(dark: Bool) throws {
        let image = chat(dark: dark)
        func point(_ x: Int, _ y: Int) -> CGPoint {
            CGPoint(x: bounds.minX + CGFloat(x * 2), y: bounds.minY + CGFloat(y * 2))
        }
        func hit(_ index: AXWindowIndex, _ point: CGPoint) -> CGRect? {
            index.path(at: point).first.map { index.nodes[$0].geometry.bounds }
        }
        let avatar = point(240, 76), body = point(300, 74), padding = point(720, 76)
        for rows in [false, true] {
            let regions = SnapVisualLayout(image, bounds: bounds)!.regions(rows: rows)
            let index = indexVisualSnapRegions(regions, bounds: bounds)
            precondition(regions.allSatisfy { bounds.contains($0) })
            let bubble = hit(index, body)!
            precondition(hit(index, point(300, 93)) == bubble)
            precondition(hit(index, point(520, 192)) != bubble)
            if rows {
                precondition(hit(index, avatar) == bubble && hit(index, padding) == bubble)
                precondition(hit(index, point(713, 136)) != nil && hit(index, point(713, 136)) != bubble)
                precondition(hit(index, point(320, 550)) != nil)
                precondition(hit(index, point(170, 76)) != bubble)
                precondition(hit(index, point(30, 29)) == hit(index, point(170, 29)))
                precondition(hit(index, point(30, 29)) != hit(index, point(30, 85)))
            } else {
                precondition(hit(index, padding) == nil)
                precondition(hit(index, avatar) != nil && hit(index, avatar) != bubble)
                precondition(bubble.width < 400 && bubble.height < 120)
            }
            let initial = fingerprintedVisualSnapIndex(index, image: image)!
            let hash = initial.fingerprints[index.path(at: body)[0]]!
            func verify(_ frame: CGImage) throws -> Bool {
                let live = SnapVisualLayout(frame, bounds: bounds)!.regions(rows: rows)
                return validatedVisualSnapCrop(image: frame, index: indexVisualSnapRegions(live, bounds: bounds),
                                               point: body, selection: bubble, display: bounds, fingerprint: hash) != nil
            }
            let matches = try verify(image)
            let stale = try verify(chat(dark: dark, changed: true))
            precondition(matches && !stale)
        }
    }
}
