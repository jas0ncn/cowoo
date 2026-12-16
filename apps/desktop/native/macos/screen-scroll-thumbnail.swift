import AppKit
import CoreGraphics

// Only a bounded, downsampled copy of the accepted prefix may leave the stitcher before Finish.
func scrollThumbnail(_ image: CGImage) -> [String: Any]? {
    let fit = min(1.0, 448.0 / Double(image.width), 1280.0 / Double(image.height))
    for scale in [fit, fit * 0.6, fit * 0.35] {
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        guard let canvas = CGContext(data: nil, width: width, height: height,
                                     bitsPerComponent: 8, bytesPerRow: 0,
                                     space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                     bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        canvas.interpolationQuality = .medium
        canvas.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let scaled = canvas.makeImage() else { return nil }
        let bitmap = NSBitmapImageRep(cgImage: scaled)
        if let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.78]),
           jpeg.count <= 96 * 1024 {
            return ["width": width, "height": height, "jpeg": jpeg.base64EncodedString()]
        }
    }
    return nil
}
