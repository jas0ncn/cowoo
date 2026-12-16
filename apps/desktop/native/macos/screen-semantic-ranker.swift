import CoreGraphics

struct SnapGeometry {
    let bounds: CGRect
    let role: String
    let subrole: String?
    let parent: Int?
    let childCount: Int

    var area: CGFloat { bounds.width * bounds.height }
}

private let controls: Set<String> = [
    "AXButton", "AXMenuButton", "AXTextField", "AXTextArea", "AXSearchField", "AXComboBox", "AXPopUpButton",
    "AXCheckBox", "AXRadioButton", "AXTabButton", "AXLink", "AXMenuItem", "AXIncrementor", "AXSwitch"
]
private let blocks: Set<String> = [
    "AXRow", "AXCell", "AXOutlineRow", "AXArticle", "AXHeading", "AXParagraph", "AXBlockquote",
    "VisualBlock", "VisualRow", "VisualBubble", "VisualParagraph"
]
private let panes: Set<String> = [
    "AXScrollArea", "AXSplitGroup", "AXTabGroup", "AXToolbar", "AXWebArea", "AXPopover", "AXSheet",
    "AXList", "AXTable", "AXOutline", "AXLayoutArea"
]

func semanticTier(_ item: SnapGeometry, parent: SnapGeometry?, window: CGRect) -> Int {
    let width = item.bounds.width
    let height = item.bounds.height
    let ratio = item.area / (window.width * window.height)
    if item.role == "AXWindow" || item.role == "AXApplication" { return 4 }
    if item.role == "AXScrollBar" || item.role == "AXSplitter" || width < 14 || height < 12 { return 0 }
    if max(width, height) / min(width, height) > 18 && !blocks.contains(item.role) && !controls.contains(item.role) && item.role != "AXStaticText" {
        return 0
    }
    if let parent, controls.contains(parent.role) || blocks.contains(parent.role) {
        if item.role == "AXStaticText" || (item.role == "AXImage" && width < 40 && height < 40) { return 0 }
    }
    if controls.contains(item.role) || (item.role == "AXImage" && min(width, height) >= 48) { return 1 }
    if blocks.contains(item.role) { return 2 }
    if panes.contains(item.role) { return 3 }
    if item.role == "AXGroup" || item.role == "AXSection" || item.role == "AXUnknown" {
        if item.childCount == 1 && parent.map({ sameBounds(item.bounds, $0.bounds, slop: dedupSlop(item.bounds)) }) == true {
            return 0
        }
        let landmark = item.subrole.map { $0.hasPrefix("AXLandmark") || $0 == "AXApplicationArticle" || $0 == "AXContentList" } ?? false
        return landmark || (width >= 80 && height >= 28 && (0.008...0.55).contains(ratio) && item.childCount >= 2) ? 2 : 3
    }
    return item.role == "AXStaticText" ? 1 : 3
}

private func dedupSlop(_ rect: CGRect) -> CGFloat {
    max(4, min(10, min(rect.width, rect.height) * 0.02))
}

func viewportIndexRange(count: Int, viewport: CGRect, position: (Int) -> CGRect?) -> Range<Int>? {
    guard count > 160 else { return nil }
    let seeds = (0...7).map { $0 * (count - 1) / 7 }
    let samples = seeds.compactMap(position)
    guard samples.count == seeds.count, let first = samples.first, let last = samples.last,
          first.minY != last.minY else { return nil }
    let reverse = first.minY > last.minY
    let ordered = reverse ? Array(samples.reversed()) : samples
    guard zip(ordered, ordered.dropFirst()).allSatisfy({ $0.minY <= $1.minY && $0.maxY <= $1.maxY }) else { return nil }
    func lowerBound(_ condition: (CGRect) -> Bool) -> Int? {
        var lo = 0
        var hi = count
        while lo < hi {
            let mid = (lo + hi) / 2
            guard let rect = position(reverse ? count - mid - 1 : mid) else { return nil }
            if condition(rect) { hi = mid } else { lo = mid + 1 }
        }
        return lo
    }
    guard let start = lowerBound({ $0.maxY >= viewport.minY }),
          let end = lowerBound({ $0.minY > viewport.maxY }), start < end else { return nil }
    return reverse ? (count - min(end, start + 128))..<(count - start) : start..<min(end, start + 128)
}

func isDirectSnapTarget(_ item: SnapGeometry) -> Bool {
    controls.contains(item.role) || item.role == "VisualItem" ||
        (item.role == "AXImage" && min(item.bounds.width, item.bounds.height) >= 48)
}

func semanticRank(items: [SnapGeometry], path: [Int], window: CGRect)
    -> (indices: [Int], defaultIndex: Int, scores: [Int]) {
    var ranked: [(index: Int, score: Int)] = []
    var intentResolved = false
    var blockFound = false
    for index in path {
        let item = items[index]
        let parent = item.parent.map { items[$0] }
        let tier = semanticTier(item, parent: parent, window: window)
        guard tier > 0, tier < 4, !sameBounds(item.bounds, window, slop: dedupSlop(window)) else { continue }
        let direct = isDirectSnapTarget(item)
        let block = tier == 2
        let score: Int
        if direct && !intentResolved { score = 135 }
        else if item.role == "AXToolbar" { score = 120 }
        else if block { score = blockFound ? 108 : 118 }
        else { score = tier == 1 ? 65 : 40 }
        if let last = ranked.last {
            let inner = items[last.index]
            if sameBounds(item.bounds, inner.bounds, slop: dedupSlop(inner.bounds)) {
                if score > last.score { ranked[ranked.count - 1] = (index, score) }
                continue
            }
            guard item.area > inner.area, item.bounds.insetBy(dx: -2, dy: -2).contains(inner.bounds) else { continue }
        }
        ranked.append((index, score))
        if direct || block { intentResolved = true }
        if block { blockFound = true }
    }
    if ranked.count > 7 {
        let keep = ranked.indices.sorted {
            ranked[$0].score == ranked[$1].score ? $0 < $1 : ranked[$0].score > ranked[$1].score
        }.prefix(6)
        let indices = Set(keep).union([ranked.count - 1])
        ranked = ranked.indices.filter(indices.contains).map { ranked[$0] }
    }
    let scores = ranked.map(\.score)
    return (ranked.map(\.index), scores.indices.max { scores[$0] < scores[$1] } ?? 0, scores)
}
