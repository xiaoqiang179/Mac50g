import Foundation
import HP82240Core

package enum HP82240PaperModelError: Error, Equatable {
    case printerAllocationFailed
    case coreFailure(UInt32)
    case invalidWidth(UInt16)
    case invalidChangedRange
    case invalidChangedByteCount(expected: Int, actual: Int)
    case nonReplacementShrink
}

package struct HP82240PaperModel: Sendable, Equatable {
    package private(set) var lineCount: UInt32 = 0
    package private(set) var columns = Data()
    package private(set) var rawData = Data()

    package init() {}

    package init(rawData: Data) throws {
        guard let printer = hp82240_printer_create() else {
            throw HP82240PaperModelError.printerAllocationFailed
        }
        defer { hp82240_printer_destroy(printer) }

        let replaceStatus = rawData.withUnsafeBytes {
            hp82240_printer_replace_raw_data(
                printer,
                $0.bindMemory(to: UInt8.self).baseAddress,
                $0.count
            )
        }
        guard replaceStatus == HP82240StatusOK else {
            throw HP82240PaperModelError.coreFailure(replaceStatus.rawValue)
        }

        var state = HP82240PrinterState()
        let stateStatus = hp82240_printer_copy_state(printer, &state)
        guard stateStatus == HP82240StatusOK else {
            throw HP82240PaperModelError.coreFailure(stateStatus.rawValue)
        }
        guard state.paperWidth == HP82240PaperWidth else {
            throw HP82240PaperModelError.invalidWidth(state.paperWidth)
        }

        let byteCount =
            Int(state.paperLineCount) * Int(state.paperWidth)
        var decodedColumns = Data(count: byteCount)
        var requiredCount = 0
        let copyStatus = decodedColumns.withUnsafeMutableBytes {
            hp82240_printer_copy_line_columns(
                printer,
                0,
                state.paperLineCount,
                $0.bindMemory(to: UInt8.self).baseAddress,
                $0.count,
                &requiredCount
            )
        }
        guard copyStatus == HP82240StatusOK else {
            throw HP82240PaperModelError.coreFailure(copyStatus.rawValue)
        }
        guard requiredCount == byteCount else {
            throw HP82240PaperModelError.invalidChangedByteCount(
                expected: byteCount,
                actual: requiredCount
            )
        }

        lineCount = state.paperLineCount
        columns = decodedColumns
        self.rawData = rawData
    }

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
        rawData = snapshot.rawData
    }
}
