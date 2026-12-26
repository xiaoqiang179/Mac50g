/// Native LCD coordinates start at (0,0) in the top left and exclude the right and bottom bounds.
public struct HP50gLCDBounds: Equatable, Hashable, Sendable {
    public let x, y, width, height: Int

    var right: Int { x + width }
    var bottom: Int { y + height }
}

public struct HP50gLCDTextElement: Equatable, Sendable {
    public let text: String
    public let bounds: HP50gLCDBounds
    public let inverted: Bool
    /// Visual highlight evidence. Return nil when decoration or multiple candidates make focus ambiguous.
    public let selected: Bool?
    public let selectionBounds: HP50gLCDBounds?
    public let key: String?
}

public struct HP50gLCDRecognitionResult: Equatable, Sendable {
    public let width, height: Int
    public let text: String
    public let elements: [HP50gLCDTextElement]
    public let unrecognizedRegions: [HP50gLCDBounds]
    public let mainRegionUnrecognizedRatio: Double
}

/// Derive compatible text and geometry from one side-effect-free LCD sample using only pixels and fonts.
public enum HP50gLCDRecognition {
    private typealias Box = HP50gLCDBounds
    private typealias Glyph = HP50gGlyphMatch
    private typealias Matcher = HP50gGlyphMatcher

    public static func recognize(
        pixels: [UInt8], width: Int = HP50gGlyphMatcher.lcdWidth, height: Int = HP50gGlyphMatcher.lcdHeight,
        headerLines: Int = HP50gGlyphMatcher.defaultHeaderLines
    ) -> HP50gLCDRecognitionResult {
        guard Matcher.valid(pixels, width, height), pixels.contains(1) else {
            return .init(width: width, height: height, text: "", elements: [],
                         unrecognizedRegions: [], mainRegionUnrecognizedRatio: 0)
        }
        let frame = Matcher.removingDecoration(pixels, width: width, height: height)
        let top = Matcher.menuRegionTop(pixels: frame, width: width, height: height)
        let matches = Matcher.scan(frame, width: width, height: height)
        let body = matches.filter { $0.row < top }
        var runs: [[Glyph]] = []
        var bands: [Box?] = []
        for run in textRuns(body) {
            let band = run[0].inverted ? highlight(around: bounds(run), pixels: frame, width: width) : nil
            // Words within a single highlight bar belong to one option.
            if let band, bands.last == band {
                runs[runs.count - 1] += run
            } else {
                runs.append(run)
                bands.append(band)
            }
        }
        let highlights = Set(bands.compactMap { $0 })
        // A form behind a dialog can retain its highlight. Prefer dialog rows only when the frame is visible.
        let foreground = highlights.filter { inPanel($0, pixels: frame, width: width, height: top) }
        let choices = foreground.isEmpty ? highlights : foreground
        var elements: [HP50gLCDTextElement] = []
        for (i, run) in runs.enumerated() {
            let box = bounds(run)
            let inverted = run[0].inverted
            var selected: Bool? = inverted ? nil : false
            if let band = bands[i], choices.count == 1, choices.contains(band) {
                let peers = body.contains { glyph in
                    guard !glyph.inverted else { return false }
                    let sameLine = abs(glyph.row - box.y) <= 1
                    let sameColumn = abs(glyph.column - box.x) <= 1 &&
                        abs(glyph.row - box.y) <= box.height * 2
                    return sameLine || sameColumn
                }
                // A single inverted cell may just be an editing cursor.
                if foreground.contains(band) || (peers && band.y > 0 && band.width > run[0].width) {
                    selected = true
                }
            }
            elements.append(.init(text: Matcher.renderText(from: run), bounds: box,
                                  inverted: inverted, selected: selected, selectionBounds: bands[i], key: nil))
        }
        let labels = Matcher.menuLabels(matches, pixels: frame, width: width, top: top, height: height)
        var backgrounds = Array(highlights)
        for (slot, label) in labels.enumerated() {
            let box = Box(x: slot * 22, y: top, width: 21, height: height - top)
            let inverted = frame[top * width + box.x] == 1
            if inverted { backgrounds.append(box) }
            elements.append(.init(text: label, bounds: box, inverted: inverted, selected: false,
                                  selectionBounds: nil, key: "soft\(slot + 1)"))
        }
        let coverage = coverageOf(frame, width: width, height: height, matches: matches,
                                  backgrounds: backgrounds, header: max(0, headerLines), menu: top)
        return .init(width: width, height: height,
                     text: Matcher.renderDisplayText(from: matches, pixels: frame, width: width, height: height),
                     elements: elements, unrecognizedRegions: coverage.regions,
                     mainRegionUnrecognizedRatio: coverage.ratio)
    }

    private static func bounds(_ run: [Glyph]) -> Box {
        let first = run[0]
        let end = run.map { $0.column + $0.width }.max()!
        return Box(x: first.column, y: first.row, width: end - first.column, height: first.height)
    }

    // Keep original cell coordinates for small labels and large values sharing a row.
    private static func textRuns(_ matches: [Glyph]) -> [[Glyph]] {
        var runs: [[Glyph]] = []
        for glyph in matches {
            if let last = runs.last?.last, last.row == glyph.row, last.height == glyph.height,
               last.inverted == glyph.inverted, glyph.column <= last.column + last.width {
                runs[runs.count - 1].append(glyph)
            } else {
                runs.append([glyph])
            }
        }
        return runs
    }

    // Extend the solid top border above the cells in both directions before checking the sides.
    // Descenders such as a comma or g can interrupt the last row, so it need not be solid black.
    private static func highlight(around box: Box, pixels: [UInt8], width: Int) -> Box? {
        func black(_ x: Int, _ y: Int) -> Bool { pixels[y * width + x] == 1 }
        let hasTop = box.y > 0 && (box.x..<box.right).allSatisfy { black($0, box.y - 1) }
        let edge = hasTop ? box.y - 1 : box.bottom - 1
        guard (box.x..<box.right).allSatisfy({ black($0, edge) }) else { return nil }
        var left = box.x
        var right = box.right
        while left > 0 && black(left - 1, edge) { left -= 1 }
        while right < width && black(right, edge) { right += 1 }
        guard (left == 0 || (box.y..<box.bottom).allSatisfy({ black(left, $0) })),
              (right == width || (box.y..<box.bottom).allSatisfy({ black(right - 1, $0) })) else { return nil }
        let y = hasTop ? edge : box.y
        return Box(x: left, y: y, width: right - left, height: box.bottom - y)
    }

    private static func inPanel(_ band: Box, pixels: [UInt8], width: Int, height: Int) -> Bool {
        guard band.x >= 2, band.right + 1 < width, band.y >= 2, band.bottom < height else { return false }
        let left = band.x - 2
        let right = band.right + 1
        guard (band.y...band.bottom).allSatisfy({
            pixels[$0 * width + left] == 1 && pixels[$0 * width + right] == 1
        }) else { return false }
        return (0..<band.y).contains { y in (left...right).allSatisfy { pixels[y * width + $0] == 1 } }
    }

    private static func coverageOf(
        _ pixels: [UInt8], width: Int, height: Int, matches: [Glyph], backgrounds: [Box],
        header: Int, menu: Int
    ) -> (regions: [Box], ratio: Double) {
        var ink = pixels
        for box in backgrounds {
            for y in box.y..<box.bottom {
                for x in box.x..<box.right { ink[y * width + x] = 1 - pixels[y * width + x] }
            }
        }
        var covered = [Bool](repeating: false, count: ink.count)
        for glyph in matches {
            for y in glyph.row..<(glyph.row + glyph.height) {
                for x in glyph.column..<(glyph.column + glyph.width) { covered[y * width + x] = true }
            }
        }
        // Exclude a solid black bottom bar with no text from the main ink count.
        var end = menu
        while end > 0 && pixels[((end - 1) * width)..<(end * width)].allSatisfy({ $0 == 1 }) {
            end -= 1
        }
        var total = 0, unknown = 0
        var regions: [Box] = []
        // Merge adjacent unexplained strokes to bound the rectangle count sent to the model for complex graphics.
        for y in 0..<height {
            var start: Int?
            for x in 0...width {
                let i = y * width + x
                if x < width && ink[i] == 1 {
                    if y >= header && y < end {
                        total += 1
                        if !covered[i] { unknown += 1 }
                    }
                    if !covered[i] {
                        if start == nil { start = x }
                        continue
                    }
                }
                if let left = start {
                    let neighbor = regions.lastIndex {
                        // Separate long horizontal and vertical edges so known dialog text stays outside unknown regions.
                        $0.bottom >= y && $0.x <= x + 1 && $0.right + 1 >= left &&
                            abs($0.width - (x - left)) <= 6
                    }
                    if let index = neighbor ?? (regions.count >= 24 ? 23 : nil) {
                        let old = regions[index]
                        let merged = min(old.x, left)
                        regions[index] = Box(x: merged, y: old.y, width: max(old.right, x) - merged,
                                             height: y + 1 - old.y)
                    } else {
                        regions.append(Box(x: left, y: y, width: x - left, height: 1))
                    }
                    start = nil
                }
            }
        }
        return (regions, total == 0 ? 0 : Double(unknown) / Double(total))
    }
}
