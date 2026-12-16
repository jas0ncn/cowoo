import CoreGraphics
import Foundation

// Scan the downsampled window in top-left pixel coordinates. Never retain pixels in the index.
struct SnapVisualLayout {
    let width: Int
    let height: Int
    private let pixels: [UInt32]
    let bounds: CGRect

    init?(_ image: CGImage, bounds: CGRect) {
        let w = image.width, h = image.height
        guard w >= 32, h >= 32, w <= 1280, h <= 1280, !bounds.isEmpty else { return nil }
        var pixels = [UInt32](repeating: 0, count: w * h)
        let copied = pixels.withUnsafeMutableBytes { raw in
            guard let ctx = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard copied else { return nil }
        self.width = w
        self.height = h
        self.pixels = pixels
        self.bounds = bounds
    }

    private func distance(_ a: UInt32, _ b: UInt32) -> Int {
        max(abs(Int(a & 255) - Int(b & 255)), abs(Int((a >> 8) & 255) - Int((b >> 8) & 255)),
            abs(Int((a >> 16) & 255) - Int((b >> 16) & 255)))
    }

    private func px(_ points: CGFloat) -> Int {
        max(1, Int((points * CGFloat(width) / bounds.width).rounded()))
    }

    // A sidebar divider persists through most of the height, unlike the edge of a picture.
    func panes() -> [Range<Int>] {
        var split = [0]
        for x in 1..<width {
            guard x - split.last! >= px(40), width - x >= px(40) else { continue }
            var count = 0
            for y in stride(from: 4, to: height - 4, by: 3) {
                let i = y * width + x
                if distance(pixels[i], pixels[i - 1]) >= 4 { count += 1 }
            }
            if count * 3 > height * 3 / 5 { split.append(x) }
        }
        return zip(split, split.dropFirst() + [width]).map { $0..<$1 }
    }

    // Use samples from both margins to accommodate alternating list backgrounds.
    private func margin(_ line: Int, _ span: Range<Int>) -> UInt32 {
        let inset = min(px(5), span.count / 5)
        let left = line + span.lowerBound, right = line + span.upperBound - 1
        let a = pixels[left + inset], b = pixels[right - inset]
        if distance(a, b) <= 2 { return a }
        let c = pixels[left], d = pixels[right]
        if distance(b, c) < distance(a, d) { return b }
        return a
    }

    func runs(in span: Range<Int>, y: Int) -> [Range<Int>] {
        let line = y * width
        let background = margin(line, span)
        var ranges: [Range<Int>] = []
        var start = -1, last = -1
        let bridge = px(6)
        for x in span where distance(pixels[line + x], background) >= 4 {
            if start < 0 { start = x }
            else if x - last > bridge {
                if last > start { ranges.append(start..<(last + 1)) }
                start = x
            }
            last = x
        }
        if last > start { ranges.append(start..<(last + 1)) }
        return ranges
    }

    func inputDivider(in span: Range<Int>) -> Int? {
        guard span.count > width / 2, height > px(240) else { return nil }
        for y in (height * 3 / 5)..<(height - px(64)) {
            let line = y * width
            var votes = 0
            for x in stride(from: span.lowerBound, to: span.upperBound, by: 3) {
                if distance(pixels[line + x], pixels[line + x - width]) >= 7 { votes += 1 }
            }
            if votes * 3 > span.count * 9 / 10 { return y }
        }
        return nil
    }

    private func bands(_ lines: [[Range<Int>]], gap: Int) -> [Range<Int>] {
        var result: [Range<Int>] = []
        for (y, runs) in lines.enumerated() where runs.contains(where: { $0.count >= 4 }) {
            if let last = result.last, y - last.upperBound < gap {
                result[result.count - 1] = last.lowerBound..<(y + 1)
            } else {
                result.append(y..<(y + 1))
            }
        }
        return result.filter { $0.count >= px(7) }
    }

    func rowRects(_ lines: [[Range<Int>]], pane: Range<Int>) -> [CGRect] {
        let ranges = bands(lines, gap: px(8))
        return ranges.enumerated().map { i, band in
            let above = i == 0 ? 0 : (ranges[i - 1].upperBound + band.lowerBound) / 2
            let below = i + 1 == ranges.count ? lines.count : (band.upperBound + ranges[i + 1].lowerBound) / 2
            let top = max(above, band.lowerBound - px(15))
            let bottom = min(below, band.upperBound + px(15))
            return CGRect(x: pane.lowerBound, y: top, width: pane.count, height: bottom - top)
        }
    }

    func componentRects(_ lines: [[Range<Int>]]) -> [CGRect] {
        var regions: [CGRect] = []
        let dx = CGFloat(px(5)), dy = CGFloat(px(4))
        for band in bands(lines, gap: px(5)) {
            var components: [CGRect] = []
            for y in band {
                for run in lines[y] {
                    var box = CGRect(x: run.lowerBound, y: y, width: run.count, height: 1)
                    for i in components.indices.reversed() where
                        components[i].insetBy(dx: -dx, dy: -dy).intersects(box) {
                        box = components.remove(at: i).union(box)
                    }
                    components.append(box)
                }
                if components.count > 256 { break }
            }
            for box in components where box.width >= CGFloat(px(10)) && box.height >= CGFloat(px(7)) {
                regions.append(box.insetBy(dx: -2, dy: -2))
            }
        }
        return regions
    }

    #if SCREEN_HELPER_TEST
    func regions(rows: Bool) -> [CGRect] {
        var boxes: [CGRect] = []
        for pane in panes() where pane.count > 16 {
            let span = (pane.lowerBound + 4)..<(pane.upperBound - 5)
            let divider = rows ? inputDivider(in: span) : nil
            let stop = divider ?? height
            let lines: [[Range<Int>]] = (0..<stop).map { y in
                guard y >= 5, y < height - 5 else { return [] }
                return runs(in: span, y: y)
            }
            boxes += rows ? rowRects(lines, pane: pane) : componentRects(lines)
            if let divider {
                boxes.append(CGRect(x: pane.lowerBound, y: divider, width: pane.count, height: height - divider))
            }
        }
        let scaleX = bounds.width / CGFloat(width), scaleY = bounds.height / CGFloat(height)
        return boxes.compactMap { box -> CGRect? in
            let rect = CGRect(x: bounds.minX + box.minX * scaleX, y: bounds.minY + box.minY * scaleY,
                              width: box.width * scaleX, height: box.height * scaleY).intersection(bounds)
            guard !rect.isNull, rect.width >= 16, rect.height >= 12,
                  rect.width * rect.height <= 0.55 * bounds.width * bounds.height else { return nil }
            return rect
        }.prefix(350).map { $0 }
    }
    #endif
}
