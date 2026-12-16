import Carbon
import CoreGraphics
import Foundation
import Vision

struct VisualRegion {
    let role: String
    let bounds: CGRect
}

func fuseVisualRegions(column: CGRect, components: [CGRect], lines: [CGRect], bands: [CGRect]) -> [VisualRegion] {
    let text = lines.filter { !$0.isEmpty && column.contains(CGPoint(x: $0.midX, y: $0.midY)) }
    var enclosed = Set<Int>()
    var content: [VisualRegion] = []
    for component in components.prefix(350) {
        let box = component.intersection(column)
        guard !box.isEmpty, box.width >= 12, box.height >= 10 else { continue }
        let matches = text.indices.filter { i in
            let common = text[i].intersection(box)
            return !common.isEmpty && common.width * common.height >= 0.6 * text[i].width * text[i].height
        }
        if !matches.isEmpty {
            enclosed.formUnion(matches)
            content.append(VisualRegion(role: "VisualBubble", bounds: box))
        } else if min(box.width, box.height) >= 24 {
            content.append(VisualRegion(role: "VisualItem", bounds: box))
        }
    }
    let paragraphs = visualTextBlocks(text.indices.filter { !enclosed.contains($0) }.map { text[$0] })
    for paragraph in paragraphs {
        content.append(VisualRegion(role: "VisualParagraph", bounds: paragraph.intersection(column)))
    }
    // Expand a detected band to include component padding. Merge bands spanned by a multiline paragraph.
    var rows = bands
    for region in content {
        let box = region.bounds
        var row = CGRect(x: column.minX, y: box.minY, width: column.width, height: box.height)
        for i in rows.indices.reversed() where rows[i].maxY > box.minY && rows[i].minY < box.maxY {
            row = row.union(rows.remove(at: i))
        }
        rows.append(row)
    }
    let parents = rows.map { VisualRegion(role: "VisualRow", bounds: $0.intersection(column)) }
    return [VisualRegion(role: "VisualPane", bounds: column)] + parents + content
}

func indexFusedRegions(_ regions: [VisualRegion], bounds: CGRect) -> AXWindowIndex {
    var nodes: [IndexedSnapNode] = []
    for region in regions.sorted(by: { $0.bounds.width * $0.bounds.height > $1.bounds.width * $1.bounds.height }) {
        let box = region.bounds.intersection(bounds)
        guard nodes.count < 600, box.width >= 12, box.height >= 10,
              !nodes.contains(where: { sameBounds($0.geometry.bounds, box, slop: 1) }) else { continue }
        let parent = nodes.lastIndex { $0.geometry.bounds.contains(box) }
        let g = SnapGeometry(bounds: box, role: region.role, subrole: nil, parent: parent, childCount: 0)
        nodes.append(IndexedSnapNode(geometry: g, element: nil))
    }
    return AXWindowIndex(bounds: bounds, nodes: nodes, secure: false)
}

extension SnapVisualLayout {
    func fusedIndex(image: CGImage, active: () -> Bool) throws -> AXWindowIndex? {
        let sx = bounds.width / CGFloat(width), sy = bounds.height / CGFloat(height)
        func screen(_ box: CGRect) -> CGRect {
            CGRect(x: bounds.minX + box.minX * sx, y: bounds.minY + box.minY * sy,
                   width: box.width * sx, height: box.height * sy).intersection(bounds)
        }
        var regions: [VisualRegion] = []
        for pane in panes() where pane.count > 16 {
            guard active(), !IsSecureEventInputEnabled() else { return nil }
            let pixels = CGRect(x: pane.lowerBound, y: 0, width: pane.count, height: height)
            guard let strip = image.cropping(to: pixels) else { continue }
            let column = screen(pixels)
            let request = VNDetectTextRectanglesRequest()
            request.reportCharacterBoxes = false
            try VNImageRequestHandler(cgImage: strip).perform([request])
            let text = (request.results ?? []).prefix(350).map { visualScreenRect($0.boundingBox, window: column) }
            let span = (pane.lowerBound + 4)..<(pane.upperBound - 5)
            let lines = (0..<height).map { runs(in: span, y: $0) }
            let components = componentRects(lines).map(screen)
            var bands = rowRects(lines, pane: pane).map(screen)
            if let divider = inputDivider(in: span) {
                let input = screen(CGRect(x: pane.lowerBound, y: divider, width: pane.count, height: height - divider))
                bands.removeAll { $0.midY >= input.minY }
                bands.append(input)
            }
            regions += fuseVisualRegions(column: column, components: components, lines: text, bands: bands)
        }
        return indexFusedRegions(regions, bounds: bounds)
    }
}

@available(macOS 14.0, *)
func fusedSnapFrame(key: SnapWindowKey, window: CGRect, pane: CGRect, active: () -> Bool) async
    -> (CGImage, AXWindowIndex)? {
    guard let frame = await captureVisualSnapFrame(windowId: key.id, pid: key.pid, bounds: window, pane: pane, active: active),
          let layout = SnapVisualLayout(frame, bounds: pane),
          let index = try? layout.fusedIndex(image: frame, active: active),
          active(), !IsSecureEventInputEnabled() else { return nil }
    return (frame, index)
}
