import Foundation

enum ScrollAlignment {
    case unchanged
    case forward(delta: Int, footer: Int)
    case backward
    case unmatched
}

struct ScrollOverlap {
    let previous: [UInt8]
    let current: [UInt8]
    let height: Int
    private let columns = ScrollFrame.columns

    private func rowDifference(_ old: Int, _ new: Int, columnStep: Int) -> Int {
        var total = 0
        for col in stride(from: 0, to: columns, by: columnStep) {
            total += abs(Int(previous[old * columns + col]) - Int(current[new * columns + col]))
        }
        return total
    }

    private func rowTexture(_ values: [UInt8], row: Int) -> Int {
        let start = row * columns
        let adjacent = (row == 0 ? 1 : row - 1) * columns
        var low = 255
        var high = 0
        var edge = 0
        for column in 0..<columns {
            let value = Int(values[start + column])
            low = min(low, value)
            high = max(high, value)
            edge = max(edge, abs(value - Int(values[adjacent + column])))
        }
        return max(high - low, edge)
    }

    private func edgeBand(fromTop: Bool, limit: Int, texture: [Int]) -> Int {
        var texturedRows = 0
        var same = 0
        for i in 0..<limit {
            let row = fromTop ? i : height - 1 - i
            if rowDifference(row, row, columnStep: 1) > 2 * columns { break }
            if texture[row] >= 18 { texturedRows += 1 }
            same += 1
        }
        // Shared white margins are part of the scrolling content.
        return texturedRows >= 3 ? same : 0
    }

    func alignment() -> ScrollAlignment {
        if previous == current { return .unchanged }
        let oldTexture = (0..<height).map { rowTexture(previous, row: $0) }
        let newTexture = (0..<height).map { rowTexture(current, row: $0) }
        let top = edgeBand(fromTop: true, limit: height / 4, texture: oldTexture)
        let footer = edgeBand(fromTop: false, limit: height / 5, texture: oldTexture)
        let end = height - footer
        let core = end - top
        let minimumOverlap = min(72, max(8, core / 3))
        let maxDelta = core - minimumOverlap
        guard maxDelta > 0 else { return .unmatched }

        // Take strong rows from across the viewport, including rows above a blank tail.
        let bucket = max(1, core / 48)
        var anchors = [Int]()
        for start in stride(from: top, to: end, by: bucket) {
            let rows = start..<min(start + bucket, end)
            if let strongest = rows.max(by: { oldTexture[$0] < oldTexture[$1] }),
               oldTexture[strongest] >= 18 {
                anchors.append(strongest)
            }
        }

        func coarseScore(_ delta: Int) -> Double? {
            var total = 0
            var count = 0
            for row in anchors {
                let shifted = row - delta
                guard shifted >= top, shifted < end else { continue }
                total += rowDifference(row, shifted, columnStep: 4)
                count += 1
            }
            return count >= 2 ? Double(total) / Double(count * (columns / 4)) : nil
        }

        // Compare both directions on the whole overlap. A locally similar bubble
        // or a blank strip cannot veto a better match elsewhere in the viewport.
        func verifiedScore(_ delta: Int) -> Double? {
            let start = max(top, top + delta)
            let stop = min(end, end + delta)
            var total = 0
            var informative = 0
            for row in start..<stop {
                let shifted = row - delta
                let error = rowDifference(row, shifted, columnStep: 1)
                if max(oldTexture[row], newTexture[shifted]) >= 18 || error > 2 * columns {
                    informative += 1
                    total += error
                }
            }
            return informative >= 4 ? Double(total) / Double(informative * columns) : nil
        }

        let coarse = (-maxDelta...maxDelta).compactMap { delta -> (delta: Int, score: Double)? in
            guard let score = coarseScore(delta) else { return nil }
            return (delta, score)
        }.sorted { $0.score < $1.score }
        var offsets: Set<Int> = [0]
        for candidate in coarse.prefix(12) {
            offsets.formUnion(max(-maxDelta, candidate.delta - 2)...min(maxDelta, candidate.delta + 2))
        }
        let candidates = offsets.compactMap { delta -> (delta: Int, score: Double)? in
            guard let score = verifiedScore(delta) else { return nil }
            return (delta, score)
        }
        guard let best = candidates.min(by: {
            $0.score == $1.score ? abs($0.delta) < abs($1.delta) : $0.score < $1.score
        }), best.score < 8 else { return .unmatched }

        let tolerance = min(0.8, best.score * 0.2 + 0.15)
        if candidates.contains(where: {
            abs($0.delta - best.delta) > 2 && $0.score <= best.score + tolerance
        }) { return .unmatched }
        if best.delta == 0 { return best.score < 1.5 ? .unchanged : .unmatched }
        if best.delta < 0 { return .backward }
        return .forward(delta: best.delta, footer: footer)
    }
}
