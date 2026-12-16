import AppKit
import CoreText
import Foundation

private func check(_ condition: @autoclosure () -> Bool, _ message: String) {
    guard condition() else { fatalError(message) }
}

private func pattern(_ x: Int, _ y: Int) -> UInt8 {
    var value = UInt32(truncatingIfNeeded: (x / 3 + 1) &* 374761393 &+ (y + 29) &* 668265263)
    value = (value ^ (value >> 13)) &* 1274126177
    return UInt8(truncatingIfNeeded: value ^ (value >> 16))
}

private func frame(width: Int = 128, height: Int = 180, offset: Int, sticky: Bool = false,
                   scrollbar: Int = 0, blank: Bool = false) -> ScrollFrame {
    var bytes = Data(count: width * height * 4)
    bytes.withUnsafeMutableBytes { (buffer: UnsafeMutableRawBufferPointer) in
        for y in 0..<height {
            let contentRow = sticky && (y < 20 || y >= height - 16) ? -y - 1 : y + offset
            for x in 0..<width {
                let index = (y * width + x) * 4
                let value: UInt8
                if blank { value = 255 }
                else if x >= width - 7 { value = (y - scrollbar).magnitude < 20 ? 30 : 230 }
                else { value = pattern(x, contentRow) }
                buffer[index] = value
                buffer[index + 1] = value
                buffer[index + 2] = value
                buffer[index + 3] = 255
            }
        }
    }
    return ScrollFrame(width: width, height: height, rgba: bytes)!
}

private func chatPage(width: Int, height: Int) -> Data {
    let stride = width * 4
    let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: stride,
                           space: CGColorSpaceCreateDeviceRGB(),
                           bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    func fill(_ x: Int, _ y: Int, _ w: Int, _ h: Int, gray: CGFloat) {
        canvas.setFillColor(CGColor(gray: gray, alpha: 1))
        canvas.fill(CGRect(x: x, y: height - y - h, width: w, height: h))
    }
    fill(0, 0, width, height, gray: 1)
    var y = 12
    var item = 0
    while y < height - 48 {
        let sent = item % 3 == 0
        let x = sent ? 390 : 65
        fill(x - 10, y - 2, 283, 44, gray: sent ? 0.8 : 0.94)
        let label = NSAttributedString(string: "Sample item \(item)   ID \(item * 3571)",
                                       attributes: [.font: NSFont.systemFont(ofSize: 17), .foregroundColor: NSColor.black])
        canvas.textPosition = CGPoint(x: x, y: height - y - 24)
        CTLineDraw(CTLineCreateWithAttributedString(label), canvas)
        y += 65 + (item * 59) % 44
        item += 1
    }
    return Data(bytes: canvas.data!, count: height * stride)
}

private func preview(_ sample: [String: Any]) -> NSBitmapImageRep {
    guard let preview = sample["preview"] as? [String: Any],
          let base64 = preview["jpeg"] as? String,
          let data = Data(base64Encoded: base64),
          let decoded = NSBitmapImageRep(data: data) else { fatalError("Missing scroll thumbnail") }
    check(data.count <= 96 * 1024 && data.starts(with: [0xff, 0xd8]), "The preview is a bounded JPEG")
    check(decoded.pixelsWide == preview["width"] as? Int && decoded.pixelsHigh == preview["height"] as? Int,
          "Thumbnail dimensions match the payload")
    return decoded
}

private func checksPreview() {
    var session = ScrollStitchSession(first: frame(offset: 0))
    let first = preview(session.sample(since: 0))
    check(first.pixelsWide == 128 && first.pixelsHigh == 180, "The first viewport is available immediately")
    session.append(frame(offset: 0))
    check(session.sample(since: 1)["preview"] == nil, "An idle step sends no image")
    session.append(frame(offset: 64))
    let pixels = session.mergedPixels()
    let grown = preview(session.sample(since: 1))
    check(grown.pixelsHigh == 244 && grown.pixelsWide == 128, "The preview includes the full stitched prefix")
    check(session.mergedPixels() == pixels, "Preview generation cannot change export pixels")
    session.append(frame(offset: 0))
    check(session.sample(since: 2)["preview"] == nil, "A backward scroll keeps the previous thumbnail")
    session.append(frame(offset: 900))
    check(session.alignmentPending && session.sample(since: 2)["preview"] == nil,
          "An unmatched viewport never appears in the preview")
    let large = ScrollStitchSession(first: frame(width: 896, height: 2560, offset: 0))
    let bounded = preview(large.sample(since: 0))
    check(bounded.pixelsWide <= 448 && bounded.pixelsHigh <= 1280, "Large previews stay within the budget")
    check(abs(bounded.pixelsHigh * 7 - bounded.pixelsWide * 20) <= 14, "Preview scaling preserves proportions")
}

private func checksSparseChatOverlap() throws {
    let width = 720, height = 600, stride = width * 4
    let page = chatPage(width: width, height: 4800)
    func viewport(_ offset: Int) -> ScrollFrame {
        let bytes = page.subdata(in: offset * stride..<(offset + height) * stride)
        return ScrollFrame(width: width, height: height, rgba: bytes)!
    }
    for delta in [40, 80] {
        var session = ScrollStitchSession(first: viewport(0))
        for offset in strideOffsets(step: delta) {
            session.append(viewport(offset))
            check(session.height == height + offset, "Repeated chat bubbles must not mask a true overlap")
        }
        for _ in 0..<12 { session.append(viewport(400)) }
        let encoded = try session.finish(allowPartial: false)
        let bytes = Data(base64Encoded: encoded["image"] as! String)!
        let decoded = NSBitmapImageRep(data: bytes)!
        check(decoded.pixelsHigh == 1000, "The exported chat image must include the last 240 pixels")
        check(session.mergedPixels() == page.prefix(1000 * stride), "The full stitched chat must match the source pixels")
        check(session.progress["idleHint"] as? Bool == true, "Idle hint resumes after the final frame is stitched")
    }

    var missed = ScrollStitchSession(first: viewport(0))
    missed.append(viewport(40))
    for _ in 0..<12 { missed.append(viewport(1400)) }
    check(missed.alignmentPending && missed.height == 640, "A skipped viewport leaves the validated prefix available")
    check(missed.progress["idleHint"] as? Bool == false, "A gap must not look like the bottom of the page")
    let gated = try missed.finish(allowPartial: false)
    check(gated["progress"] != nil && gated["image"] == nil, "Finish must not silently export a prefix")
    let partial = try missed.finish(allowPartial: true)
    check(partial["height"] as? Int == 640 && partial["image"] != nil, "A deliberate partial export keeps the prefix")
    missed.append(viewport(80))
    check(!missed.alignmentPending && missed.height == 680, "Scrolling back to overlapping content restores stitching")
    let recovered = try missed.finish(allowPartial: false)
    check(recovered["height"] as? Int == 680, "Recovered captures can finish normally")
}

private func strideOffsets(step: Int) -> StrideThrough<Int> {
    stride(from: step, through: 400, by: step)
}

@main
private struct ScreenScrollStitcherTests {
    static func main() throws {
        let steady = frame(offset: 0, sticky: true, scrollbar: 20)
        let down = frame(offset: 41, sticky: true, scrollbar: 48)
        let stride = steady.bytesPerRow
        var session = ScrollStitchSession(first: steady)
        session.append(frame(offset: 0, sticky: true, scrollbar: 65))
        check(session.frameCount == 1, "A moving scrollbar must not append duplicate rows")
        session.append(down)
        check(session.height == 221 && session.frameCount == 2 && session.screens == 2, "Exact overlap with sticky edges")
        let stitched = session.mergedPixels()
        check(stitched.prefix(20 * stride) == steady.rgba.prefix(20 * stride), "The original sticky header remains")
        check(stitched.suffix(16 * stride) == down.rgba.suffix(16 * stride), "The newest sticky footer remains")
        check(stitched.dropLast(16 * stride).suffix(41 * stride) == down.rgba.dropLast(16 * stride).suffix(41 * stride),
              "Only newly exposed pixels are appended")
        session.append(steady)
        check(session.height == 221 && session.frameCount == 2, "Upward bounce must not append")
        for _ in 0..<10 { session.append(down) }
        check(session.progress["idleHint"] as? Bool == true, "Stationary capture offers a soft hint")
        session.append(frame(offset: 66, sticky: true))
        check(session.height == 246 && session.progress["idleHint"] as? Bool == false, "Scrolling resumes after idle")

        var blank = ScrollStitchSession(first: frame(offset: 0, blank: true))
        blank.append(frame(offset: 500, blank: true))
        check(blank.frameCount == 1, "White space does not create a match")

        var capped = ScrollStitchSession(first: frame(offset: 0))
        for i in 1...34 { capped.append(frame(offset: i * 11)) }
        check(capped.frameCount == 30 && capped.stopReason == .maxHeight, "Thirty-frame hard limit")

        var tall = ScrollStitchSession(first: frame(width: 96, height: 4300, offset: 0))
        for i in 1...7 { tall.append(frame(width: 96, height: 4300, offset: i * 1300)) }
        check(tall.height == 12_000 && tall.stopReason == .maxHeight, "Height clips to twelve thousand pixels")

        let png = try session.encode()
        check(png["mimeType"] as? String == "image/png", "Small captures prefer PNG")
        let jpeg = try session.encode(limit: 5400)
        let data = Data(base64Encoded: jpeg["image"] as! String)!
        check(jpeg["mimeType"] as? String == "image/jpeg" && data.count < 5400, "JPEG and downscaling meet a tight cap")
        check((jpeg["height"] as? Int ?? 1000) < session.height, "Tight caps fall back to proportional downscaling")
        checksPreview()
        try checksSparseChatOverlap()
        print("Scroll stitching checks passed, including sparse chat overlap and partial export")
    }
}
