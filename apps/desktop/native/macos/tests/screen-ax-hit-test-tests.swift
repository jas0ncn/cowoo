import ApplicationServices
import Foundation

@main
struct ScreenAXHitTestTests {
    static func main() {
        skipsDockDisplaySurface()
        preservesVisibleRowPath()
        clipsByAncestors()
        respectsTraversalLimits()
        prefersReadableAndNonEditableText()
        findsViewportBeyondFirstPage()
        indexesClippedWindowGeometry()
        ranksLinksAboveTheirRows()
        fusedIntentAndOverflow()
        filtersSystemSurfaces()
        clustersVisionTextInScreenCoordinates()
        detectsSyntheticCanvasRectangle()
        keepsVisualFallbackOutOfSemanticAndSecureAreas()
        revalidatesExpiredVisualBlocksAgainstCurrentPixels()
        print("Fourteen screen hit-testing, ranking and Vision geometry checks passed")
    }

    static func skipsDockDisplaySurface() {
        let display = CGRect(x: -1512, y: 0, width: 1512, height: 982)
        let dockLayer = Int(CGWindowLevelForKey(.dockWindow))
        precondition(isDockDisplaySurface(bundleID: "com.apple.dock", layer: dockLayer, bounds: display, display: display))
        precondition(!isDockDisplaySurface(bundleID: "com.tencent.xinWeChat", layer: dockLayer, bounds: display, display: display))
        let dock = CGRect(x: -1000, y: 920, width: 540, height: 62)
        precondition(!isDockDisplaySurface(bundleID: "com.apple.dock", layer: dockLayer, bounds: dock, display: display))
    }

    static func preservesVisibleRowPath() {
        let window = CGRect(x: 0, y: 35, width: 800, height: 600)
        let list = CGRect(x: 200, y: 80, width: 600, height: 475)
        let row = CGRect(x: 200, y: 120, width: 600, height: 12)
        let point = CGPoint(x: 600, y: 125)
        let bounds = [0: window, 1: list, 2: row, 3: CGRect(x: 600, y: 125, width: 10, height: 10)]
        let children = [0: [1], 1: [3, 2]]
        let path = visibleAXPath(root: 0, point: point, clip: window, mayVisit: { true },
                                 geometry: { AXGeometryNode(bounds: bounds[$0], hidden: $0 == 3) },
                                 children: { children[$0] ?? [] })
        precondition(path == [2, 1, 0])
        precondition(isSelectableAXFrame(row, at: point, in: window))
        precondition(!isSelectableAXFrame(window, at: point, in: window))
    }

    static func clipsByAncestors() {
        let root = CGRect(x: 0, y: 0, width: 600, height: 500)
        let point = CGPoint(x: 200, y: 125)
        let frames = [
            0: root,
            1: CGRect(x: 100, y: 200, width: 400, height: 250),
            2: CGRect(x: 100, y: 110, width: 400, height: 60)
        ]
        let path = visibleAXPath(root: 0, point: point, clip: root, mayVisit: { true },
                                 geometry: { AXGeometryNode(bounds: frames[$0], hidden: false) },
                                 children: { [$0 + 1] })
        precondition(path == [0])
    }

    static func respectsTraversalLimits() {
        let root = CGRect(x: 0, y: 0, width: 600, height: 500)
        var visits = 0
        let path = visibleAXPath(root: 0, point: CGPoint(x: 12, y: 12), clip: root,
                                 maxVisits: 4, maxLevels: 6, mayVisit: { true }, geometry: { _ in
            visits += 1
            return AXGeometryNode(bounds: root, hidden: false)
        }, children: { [0, $0 + 1] })
        precondition(visits == 4 && path == [3, 2, 1, 0])
    }

    static func prefersReadableAndNonEditableText() {
        precondition(preferredAXSummary(role: "AXStaticText", attributes: {
            ["AXTitle": "  ", "AXDescription": "AXStaticText", "AXValue": "Pinned\n  Conversation"][$0]
        }) == "Pinned Conversation")
        precondition(preferredAXSummary(role: "AXTextArea", attributes: {
            precondition($0 != "AXValue")
            return nil
        }) == nil)
        precondition(preferredAXSummary(role: "AXSecureTextField", attributes: { _ in
            preconditionFailure("A secure field must not read its attributes")
        }) == nil)
        let summary = preferredAXSummary(role: "AXStaticText", attributes: { _ in String(repeating: "字", count: 200) })
        precondition(summary?.utf16.count == 121 && summary?.hasSuffix("…") == true)
    }

    static func findsViewportBeyondFirstPage() {
        func frame(_ row: Int) -> CGRect { CGRect(x: 10, y: row * 24, width: 340, height: 20) }
        let range = viewportIndexRange(count: 240, viewport: CGRect(x: 0, y: 5240, width: 500, height: 400), position: frame)
        precondition(range?.contains(230) == true && range?.contains(12) == false)
        let reverse = viewportIndexRange(count: 240, viewport: CGRect(x: 0, y: 5240, width: 500, height: 400)) { frame(239 - $0) }
        precondition(reverse?.contains(9) == true && reverse?.contains(230) == false)
        precondition(viewportIndexRange(count: 240, viewport: CGRect(x: 0, y: 0, width: 500, height: 200), position: { _ in nil }) == nil)
    }

    static func indexesClippedWindowGeometry() {
        let window = CGRect(x: -800, y: 35, width: 800, height: 600)
        let row = CGRect(x: -720, y: 525, width: 500, height: 26)
        let grid = SnapSpatialGrid(window: window, bounds: [window, row, CGRect(x: 20, y: 0, width: 10, height: 10)])
        precondition(grid.lookup(CGPoint(x: -435, y: 537)) == [0, 1])
        precondition(grid.lookup(CGPoint(x: 3, y: 537)).isEmpty)
        precondition(!sameBounds(row, row.offsetBy(dx: 0, dy: 5), slop: 4))
    }

    static func ranksLinksAboveTheirRows() {
        let window = CGRect(x: 0, y: 35, width: 900, height: 650)
        func node(_ role: String, _ rect: CGRect, parent: Int? = nil) -> SnapGeometry {
            SnapGeometry(bounds: rect, role: role, subrole: nil, parent: parent, childCount: 2)
        }
        let nodes = [
            node("AXWindow", window),
            node("AXScrollArea", CGRect(x: 200, y: 55, width: 690, height: 565), parent: 0),
            node("AXRow", CGRect(x: 200, y: 500, width: 690, height: 46), parent: 1),
            node("AXLink", CGRect(x: 310, y: 505, width: 100, height: 24), parent: 2),
            node("AXStaticText", CGRect(x: 320, y: 507, width: 78, height: 18), parent: 3)
        ]
        let rank = semanticRank(items: nodes, path: [4, 3, 2, 1, 0], window: window)
        precondition(rank.indices == [3, 2, 1] && rank.defaultIndex == 0)
    }

    static func fusedIntentAndOverflow() {
        let window = CGRect(x: 0, y: 0, width: 900, height: 700)
        let row = CGRect(x: 10, y: 70, width: 860, height: 120)
        let bubble = CGRect(x: 24, y: 75, width: 280, height: 100)
        let button = CGRect(x: 310, y: 90, width: 24, height: 24)
        func snapshot(_ role: String, _ box: CGRect) -> AXSnapshot {
            var rect = box
            return AXSnapshot([kAXRoleAttribute: role, "AXFrame": AXValueCreate(.cgRect, &rect)!])
        }
        let point = CGPoint(x: button.midX, y: button.midY)
        let path = [snapshot("AXWindow", window), snapshot("AXRow", row),
                    snapshot("AXGroup", bubble), snapshot("AXButton", button)]
        precondition(projectedAXFrames(path, point: point, window: window).last == button)
        for role in ["AXWindow", "AXScrollArea", "AXWebArea", "AXSplitGroup", "AXSheet", "AXPopover"] {
            precondition(clipsAXChildren(role))
        }
        for role in ["AXGroup", "AXCell", "AXRow"] { precondition(!clipsAXChildren(role)) }
        func node(_ role: String, _ frame: CGRect, _ parent: Int?) -> SnapGeometry {
            SnapGeometry(bounds: frame, role: role, subrole: nil, parent: parent, childCount: 2)
        }
        let ancestors = [node("AXWindow", window, nil), node("AXRow", row, 0)]
        for role in ["AXButton", "AXTextField", "AXLink", "AXTabButton", "AXImage"] {
            let tree = ancestors + [node(role, bubble, 1), node("AXStaticText", CGRect(x: 40, y: 83, width: 50, height: 20), 2)]
            let rank = semanticRank(items: tree, path: [3,2,1,0], window: window)
            precondition(rank.indices[rank.defaultIndex] == 2 && rank.scores[rank.defaultIndex] == 135)
        }
        for role in ["AXStaticText", "AXImage"] {
            let rank = semanticRank(items: ancestors + [node(role, button, 1)], path: [2,1,0], window: window)
            precondition(rank.indices[rank.defaultIndex] == 1)
        }
    }

    static func filtersSystemSurfaces() {
        let display = CGRect(x: 0, y: 0, width: 1512, height: 982)
        let popover = CGRect(x: 1200, y: 45, width: 300, height: 280)
        precondition(shouldSkipSystemOverlayWindow(bundleID: "com.apple.WallpaperAgent", layer: 1,
                                                   bounds: popover, display: display, prohibited: false, regular: false))
        precondition(shouldSkipSystemOverlayWindow(bundleID: "dev.fixture", layer: 4,
                                                   bounds: display, display: display, prohibited: false, regular: false))
        precondition(!shouldSkipSystemOverlayWindow(bundleID: "dev.fixture", layer: 4,
                                                    bounds: popover, display: display, prohibited: false, regular: false))
        precondition(shouldSkipSystemOverlayWindow(bundleID: "dev.fixture", layer: 0,
                                                   bounds: popover, display: display, prohibited: true, regular: false))
    }

    static func clustersVisionTextInScreenCoordinates() {
        let window = CGRect(x: -300, y: 50, width: 400, height: 200)
        let first = visualScreenRect(CGRect(x: 0.1, y: 0.7, width: 0.5, height: 0.05), window: window)
        let second = first.offsetBy(dx: 10, dy: 15)
        let separate = first.offsetBy(dx: 0, dy: 80)
        precondition(sameBounds(first, CGRect(x: -260, y: 100, width: 200, height: 10), slop: 0.001))
        precondition(visualTextBlocks([separate, second, first]) == [first.union(second), separate])
    }

    static func detectsSyntheticCanvasRectangle() {
        let width = 640
        let height = 480
        let bounds = CGRect(x: 0, y: 0, width: width, height: height)
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(bounds)
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: 150, y: 120, width: 260, height: 140))
        let image = context.makeImage()!
        let found = (try? detectVisualSnapRegions(image, bounds: bounds)) ?? []
        let expected = CGRect(x: 150, y: 220, width: 260, height: 140)
        precondition(found.contains { sameBounds($0, expected, slop: 10) })
        let inner = expected.insetBy(dx: 16, dy: 20)
        let scene = indexVisualSnapRegions([inner, expected, expected.offsetBy(dx: 1, dy: 1)], bounds: bounds)
        precondition(scene.nodes.count == 2)
        precondition(scene.path(at: CGPoint(x: inner.midX, y: inner.midY)) == [1, 0])
    }

    static func keepsVisualFallbackOutOfSemanticAndSecureAreas() {
        let window = CGRect(x: 0, y: 0, width: 640, height: 480)
        let nodes = [
            IndexedSnapNode(geometry: SnapGeometry(bounds: window, role: "AXWindow",
                                                   subrole: nil, parent: nil, childCount: 1), element: nil),
            IndexedSnapNode(geometry: SnapGeometry(bounds: CGRect(x: 8, y: 12, width: 40, height: 22), role: "AXButton",
                                                   subrole: nil, parent: 0, childCount: 0), element: nil)
        ]
        let clean = AXWindowIndex(bounds: window, nodes: nodes, secure: false)
        let secure = AXWindowIndex(bounds: window, nodes: nodes, secure: true)
        precondition(clean.localBlindSpot(at: CGPoint(x: 200, y: 200)) == window)
        precondition(clean.localBlindSpot(at: CGPoint(x: 20, y: 20)) == nil)
        precondition(secure.localBlindSpot(at: CGPoint(x: 200, y: 200)) == nil)
    }

    static func revalidatesExpiredVisualBlocksAgainstCurrentPixels() {
        let bounds = CGRect(x: 0, y: 0, width: 900, height: 700)
        let selection = CGRect(x: 60, y: 80, width: 150, height: 100)
        let point = CGPoint(x: selection.midX, y: selection.midY)
        func frame(block: CGRect, changed: CGRect? = nil) -> CGImage {
            let context = CGContext(data: nil, width: Int(bounds.width), height: Int(bounds.height),
                                    bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(bounds)
            context.setFillColor(CGColor(gray: 0, alpha: 1))
            context.fill(CGRect(x: block.minX, y: bounds.height - block.maxY, width: block.width, height: block.height))
            if let changed {
                context.setFillColor(CGColor(gray: 0.55, alpha: 1))
                context.fill(CGRect(x: changed.minX, y: bounds.height - changed.maxY,
                                    width: changed.width, height: changed.height))
            }
            return context.makeImage()!
        }
        let original = frame(block: selection)
        let cached = fingerprintedVisualSnapIndex(indexVisualSnapRegions([selection], bounds: bounds), image: original)!
        let fingerprint = cached.fingerprints[0]!
        Thread.sleep(forTimeInterval: 2.6)
        precondition(axNow() - cached.index.created >= 2.5)
        func verify(_ image: CGImage, _ detected: CGRect) -> CGImage? {
            validatedVisualSnapCrop(image: image, index: indexVisualSnapRegions([detected], bounds: bounds),
                                    point: point, selection: selection, display: bounds, fingerprint: fingerprint)
        }
        let stable = verify(frame(block: selection), selection)
        precondition(stable?.width == 150 && stable?.height == 100)
        precondition(verify(frame(block: selection, changed: CGRect(x: 67, y: 89, width: 8, height: 8)),
                            selection) == nil)
        precondition(verify(frame(block: selection, changed: CGRect(x: 450, y: 480, width: 30, height: 30)),
                            selection) != nil)
        let moved = selection.offsetBy(dx: 16, dy: 0)
        precondition(verify(frame(block: moved), moved) == nil)
    }
}
