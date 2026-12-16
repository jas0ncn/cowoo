import ApplicationServices
import Carbon
import CoreGraphics
import CryptoKit
import Foundation
import ScreenCaptureKit
import Vision

func visualTextBlocks(_ lines: [CGRect]) -> [CGRect] {
    var blocks: [CGRect] = []
    var lastLines: [CGRect] = []
    for line in lines.sorted(by: { $0.minY < $1.minY }) {
        if let index = lastLines.indices.reversed().first(where: { index in
            let prior = lastLines[index]
            let gap = line.minY - prior.maxY
            let overlap = min(prior.maxX, line.maxX) - max(prior.minX, line.minX)
            return gap >= -2 && gap <= 1.6 * max(prior.height, line.height) &&
                overlap >= 0.4 * min(prior.width, line.width)
        }) {
            blocks[index] = blocks[index].union(line)
            lastLines[index] = line
        } else {
            blocks.append(line)
            lastLines.append(line)
        }
    }
    return blocks
}

func visualScreenRect(_ normalized: CGRect, window: CGRect) -> CGRect {
    CGRect(x: window.minX + normalized.minX * window.width,
           y: window.minY + (1 - normalized.maxY) * window.height,
           width: normalized.width * window.width,
           height: normalized.height * window.height).intersection(window)
}

#if SCREEN_HELPER_TEST
func detectVisualSnapRegions(_ image: CGImage, bounds: CGRect) throws -> [CGRect] {
    let text = VNDetectTextRectanglesRequest()
    text.reportCharacterBoxes = false
    let rectangles = VNDetectRectanglesRequest()
    rectangles.minimumConfidence = 0.75
    rectangles.minimumSize = 0.04
    rectangles.maximumObservations = 32
    try VNImageRequestHandler(cgImage: image).perform([text, rectangles])
    let lines = (text.results ?? []).prefix(350).map { visualScreenRect($0.boundingBox, window: bounds) }
    let regions = visualTextBlocks(lines) + (rectangles.results ?? []).map { visualScreenRect($0.boundingBox, window: bounds) }
    return regions.filter {
        !$0.isNull && $0.width >= 16 && $0.height >= 12 && $0.width * $0.height <= 0.55 * bounds.width * bounds.height
    }
}

func indexVisualSnapRegions(_ regions: [CGRect], bounds: CGRect) -> AXWindowIndex {
    var nodes: [IndexedSnapNode] = []
    for region in regions.sorted(by: { $0.width * $0.height > $1.width * $1.height }) {
        guard !nodes.contains(where: { sameBounds($0.geometry.bounds, region, slop: 4) }) else { continue }
        let parent = nodes.lastIndex { item in
            item.geometry.area > region.width * region.height && item.geometry.bounds.insetBy(dx: -2, dy: -2).contains(region)
        }
        nodes.append(IndexedSnapNode(geometry: SnapGeometry(bounds: region, role: "VisualBlock", subrole: nil,
                                                           parent: parent, childCount: 0), element: nil))
    }
    return AXWindowIndex(bounds: bounds, nodes: nodes, secure: false)
}

#endif

struct VisualSnapIndex {
    let index: AXWindowIndex
    let fingerprints: [Int: String]
}

private func visualPixelRect(_ region: CGRect, in bounds: CGRect, width: Int, height: Int) -> CGRect {
    let scaleX = CGFloat(width) / bounds.width
    let scaleY = CGFloat(height) / bounds.height
    return CGRect(x: (region.minX - bounds.minX) * scaleX, y: (region.minY - bounds.minY) * scaleY,
                  width: region.width * scaleX, height: region.height * scaleY)
        .integral.intersection(CGRect(x: 0, y: 0, width: width, height: height))
}

private struct VisualSnapPixels {
    let bytes: Data
    let width: Int
    let height: Int
    let bounds: CGRect

    init?(_ image: CGImage, bounds: CGRect) {
        let width = image.width
        let height = image.height
        var bytes = Data(count: width * height * 4)
        let copied = bytes.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: width * 4,
                                          space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard copied else { return nil }
        self.bytes = bytes
        self.width = width
        self.height = height
        self.bounds = bounds
    }

    func fingerprint(_ region: CGRect) -> String? {
        let rect = visualPixelRect(region, in: bounds, width: width, height: height)
        guard !rect.isEmpty else { return nil }
        let columns = Int(rect.width)
        let rows = Int(rect.height)
        var hash = SHA256()
        let dimensions = [UInt32(columns).littleEndian, UInt32(rows).littleEndian]
        dimensions.withUnsafeBytes { hash.update(bufferPointer: $0) }
        bytes.withUnsafeBytes { buffer in
            let first = (Int(rect.minY) * width + Int(rect.minX)) * 4
            for row in 0..<rows {
                let line = UnsafeRawBufferPointer(start: buffer.baseAddress! + first + row * width * 4,
                                                  count: columns * 4)
                hash.update(bufferPointer: line)
            }
        }
        return Data(hash.finalize()).base64EncodedString()
    }
}

func fingerprintedVisualSnapIndex(_ index: AXWindowIndex, image: CGImage) -> VisualSnapIndex? {
    guard let pixels = VisualSnapPixels(image, bounds: index.bounds) else { return nil }
    let fingerprints = index.nodes.enumerated().compactMap { offset, node in
        pixels.fingerprint(node.geometry.bounds).map { (offset, $0) }
    }
    return VisualSnapIndex(index: index, fingerprints: Dictionary(uniqueKeysWithValues: fingerprints))
}

func validatedVisualSnapCrop(image: CGImage, index: AXWindowIndex, point: CGPoint, selection: CGRect,
                             display: CGRect, fingerprint: String) -> CGImage? {
    guard let pixels = VisualSnapPixels(image, bounds: index.bounds) else { return nil }
    let matches = index.path(at: point).contains { offset in
        let bounds = index.nodes[offset].geometry.bounds
        return sameBounds(bounds.intersection(display), selection, slop: 2) &&
            pixels.fingerprint(bounds) == fingerprint
    }
    guard matches else { return nil }
    return image.cropping(to: visualPixelRect(selection, in: index.bounds, width: image.width, height: image.height))
}

@available(macOS 14.0, *)
func captureVisualSnapFrame(windowId: Int, pid: pid_t, bounds: CGRect, pane: CGRect, active: () -> Bool) async -> CGImage? {
    guard active(), CGPreflightScreenCaptureAccess(), !IsSecureEventInputEnabled() else { return nil }
    do {
        let current = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        guard active(), !IsSecureEventInputEnabled(),
              let window = current.windows.first(where: {
                  Int($0.windowID) == windowId && $0.owningApplication?.processID == pid
              }), sameBounds(window.frame, bounds, slop: 2) else { return nil }
        let configuration = SCStreamConfiguration()
        let area = pane
        guard bounds.contains(area), !area.isEmpty else { return nil }
        configuration.sourceRect = area.offsetBy(dx: -bounds.minX, dy: -bounds.minY)
        configuration.ignoreShadowsSingleWindow = true
        let scale = min(2, 1280 / max(area.width, area.height))
        configuration.width = max(1, Int((area.width * scale).rounded()))
        configuration.height = max(1, Int((area.height * scale).rounded()))
        configuration.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window),
                                                               configuration: configuration)
        return active() && !IsSecureEventInputEnabled() ? image : nil
    } catch {
        return nil
    }
}
