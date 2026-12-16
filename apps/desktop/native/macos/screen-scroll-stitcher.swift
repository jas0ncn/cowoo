import AppKit
import CoreGraphics

struct ScrollFrame {
    static let columns = 64
    let width: Int
    let height: Int
    let rgba: Data
    let fingerprint: [UInt8]

    var bytesPerRow: Int { width * 4 }

    init?(width: Int, height: Int, rgba: Data) {
        guard width > 0, width <= 1600, height >= 16, height <= 12_000,
              rgba.count == width * height * 4 else { return nil }
        self.width = width
        self.height = height
        self.rgba = rgba
        let columns = Self.columns
        let xs = (0..<columns).map { min(width - 1, width * (8 * columns + 80 * $0) / (100 * columns)) }
        var rows = [UInt8](repeating: 0, count: height * columns)
        rgba.withUnsafeBytes { (pixels: UnsafeRawBufferPointer) in
            for row in 0..<height {
                for (column, x) in xs.enumerated() {
                    let i = (row * width + x) * 4
                    let red = 77 * Int(pixels[i])
                    let green = 150 * Int(pixels[i + 1])
                    let blue = 29 * Int(pixels[i + 2])
                    rows[row * columns + column] = UInt8((red + green + blue) >> 8)
                }
            }
        }
        fingerprint = rows
    }

    init?(image: CGImage) {
        let width = image.width
        let height = image.height
        guard width > 0, width <= 1600, height >= 16, height <= 12_000 else { return nil }
        var pixels = Data(count: width * height * 4)
        let drawn = pixels.withUnsafeMutableBytes { (buffer: UnsafeMutableRawBufferPointer) in
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: width * 4,
                                          space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard drawn else { return nil }
        self.init(width: width, height: height, rgba: pixels)
    }
}

enum ScrollStopReason: String {
    case maxHeight, maxBytes, windowChanged
}

struct ScrollStitchSession {
    static let maxHeight = 12_000
    static let maxFrames = 30
    static let maxRawBytes = 64 * 1024 * 1024
    static let maxImageBytes = 7_864_320

    private var previous: ScrollFrame
    private var pixels: Data
    private var unchanged = 0
    private(set) var alignmentPending = false
    private(set) var frameCount = 1
    private(set) var stopReason: ScrollStopReason?
    var height: Int { pixels.count / previous.bytesPerRow }
    var width: Int { previous.width }
    var screens: Int { min(frameCount, (height + previous.height - 1) / previous.height) }

    init(first: ScrollFrame) {
        previous = first
        pixels = first.rgba
        if height >= Self.maxHeight { stopReason = .maxHeight }
    }

    var progress: [String: Any] {
        ["frameCount": frameCount, "stitchedHeightPx": height, "screens": screens,
         "stopReason": stopReason.map { $0.rawValue as Any } ?? NSNull(),
         "idleHint": frameCount >= 2 && unchanged >= 10, "alignmentPending": alignmentPending]
    }

    mutating func windowChanged() {
        stopReason = .windowChanged
    }

    mutating func append(_ frame: ScrollFrame) {
        guard stopReason == nil else { return }
        guard frame.width == width, frame.height == previous.height else {
            windowChanged()
            return
        }
        let match = ScrollOverlap(previous: previous.fingerprint, current: frame.fingerprint, height: frame.height)
        switch match.alignment() {
        case .unchanged:
            unchanged += 1
            alignmentPending = false
        case .backward:
            unchanged = 0
            alignmentPending = false
        case .unmatched:
            unchanged = 0
            alignmentPending = true
        case .forward(let delta, let footer):
            unchanged = 0
            alignmentPending = false
            append(frame, delta: delta, footer: footer)
        }
    }

    private mutating func append(_ frame: ScrollFrame, delta: Int, footer: Int) {
        let rows = frame.height
        let stride = previous.bytesPerRow
        let room = min(Self.maxHeight, Self.maxRawBytes / stride) - height
        let appended = min(delta, max(0, room))
        if appended > 0 {
            let start = (rows - footer - delta) * stride
            pixels.removeLast(footer * stride)
            pixels.append(frame.rgba[start..<(start + appended * stride)])
            pixels.append(frame.rgba.suffix(footer * stride))
            previous = frame
            frameCount += 1
        }
        if height >= Self.maxHeight || frameCount >= Self.maxFrames { stopReason = .maxHeight }
        else if room <= delta { stopReason = .maxBytes }
    }

    func mergedPixels() -> Data { pixels }

    func finish(allowPartial: Bool) throws -> [String: Any] {
        if alignmentPending && !allowPartial { return ["progress": progress] }
        return try encode()
    }

    private func mergedImage() -> CGImage? {
        guard let provider = CGDataProvider(data: pixels as CFData) else { return nil }
        return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                       bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }

    func sample(since acceptedFrames: Int) -> [String: Any] {
        var update = progress
        if frameCount > acceptedFrames, let image = mergedImage() {
            update["preview"] = scrollThumbnail(image)
        }
        return update
    }

    func encode(limit: Int = Self.maxImageBytes) throws -> [String: Any] {
        guard let image = mergedImage() else { throw HelperError.captureUnavailable }
        let bitmap = NSBitmapImageRep(cgImage: image)
        if let png = bitmap.representation(using: .png, properties: [:]),
           png.count < min(limit, 6_815_744) {
            return result(png, type: "image/png", width: width, height: height)
        }
        for scale in [1.0, 0.8, 0.64, 0.5, 0.4, 0.32, 0.25] {
            let w = max(1, Int(Double(width) * scale))
            let h = max(1, Int(Double(height) * scale))
            let output: NSBitmapImageRep
            if scale == 1 { output = bitmap }
            else {
                guard let canvas = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: image.colorSpace!,
                                             bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { continue }
                canvas.interpolationQuality = .high
                canvas.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
                guard let resized = canvas.makeImage() else { continue }
                output = NSBitmapImageRep(cgImage: resized)
            }
            for quality in [0.90, 0.82, 0.72, 0.60] {
                if let jpeg = output.representation(using: .jpeg, properties: [.compressionFactor: quality]),
                   jpeg.count < limit {
                    return result(jpeg, type: "image/jpeg", width: w, height: h)
                }
            }
        }
        throw HelperError.captureUnavailable
    }

    private func result(_ data: Data, type: String, width: Int, height: Int) -> [String: Any] {
        ["image": data.base64EncodedString(), "mimeType": type, "width": width, "height": height,
         "frameCount": frameCount, "screens": screens]
    }
}
