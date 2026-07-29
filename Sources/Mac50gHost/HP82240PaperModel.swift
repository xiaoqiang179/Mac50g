import Foundation

package enum HP82240PaperModelError: Error, Equatable {
    case invalidWidth(UInt16)
    case invalidChangedRange
    case invalidChangedByteCount(expected: Int, actual: Int)
    case nonReplacementShrink
}

package struct HP82240PaperModel: Sendable, Equatable {
    package private(set) var lineCount: UInt32 = 0
    package private(set) var columns = Data()

    package init() {}

    package mutating func apply(
        _ snapshot: HP82240PrinterSnapshot
    ) throws {
        guard snapshot.paperWidth == 166 else {
            throw HP82240PaperModelError.invalidWidth(
                snapshot.paperWidth
            )
        }
        guard snapshot.changedLineStart <= snapshot.paperLineCount,
              snapshot.changedLineCount <=
                snapshot.paperLineCount - snapshot.changedLineStart else {
            throw HP82240PaperModelError.invalidChangedRange
        }

        let expectedChangedByteCount =
            Int(snapshot.changedLineCount) * Int(snapshot.paperWidth)
        guard snapshot.changedColumns.count == expectedChangedByteCount else {
            throw HP82240PaperModelError.invalidChangedByteCount(
                expected: expectedChangedByteCount,
                actual: snapshot.changedColumns.count
            )
        }
        if !snapshot.replacesPaper &&
            snapshot.paperLineCount < lineCount {
            throw HP82240PaperModelError.nonReplacementShrink
        }

        let targetByteCount =
            Int(snapshot.paperLineCount) * Int(snapshot.paperWidth)
        var replacement: Data
        if snapshot.replacesPaper {
            replacement = Data(count: targetByteCount)
        } else {
            replacement = columns
            if replacement.count < targetByteCount {
                replacement.append(
                    Data(count: targetByteCount - replacement.count)
                )
            }
        }

        if !snapshot.changedColumns.isEmpty {
            let byteOffset =
                Int(snapshot.changedLineStart) *
                Int(snapshot.paperWidth)
            replacement.replaceSubrange(
                byteOffset..<(byteOffset + expectedChangedByteCount),
                with: snapshot.changedColumns
            )
        }

        columns = replacement
        lineCount = snapshot.paperLineCount
    }
}
