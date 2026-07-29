import Emu48LegacyCore
import Foundation
import HP82240Core

package struct HP82240PrinterSnapshot: Sendable, Equatable {
    package let generation: UInt64
    package let rawByteCount: UInt64
    package let paperLineCount: UInt32
    package let currentLine: UInt32
    package let currentColumn: UInt16
    package let paperWidth: UInt16
    package let poweredOn: Bool
    package let expanded: Bool
    package let underlined: Bool
    package let ecma94: Bool
    package let escapePending: Bool
    package let graphicsRemaining: UInt8
    package let paperOut: Bool
    package let changedLineStart: UInt32
    package let changedLineCount: UInt32
    package let changedColumns: Data
    package let replacesPaper: Bool
    package let transportQueuedByteCount: UInt32
    package let transportDroppedByteCount: UInt64
    package let correctedByteCount: UInt64
    package let errorByteCount: UInt64
    package let lastInputCycle: UInt64
    package let failureCode: Int32?
}

package final class HP82240PrinterPipeline: @unchecked Sendable {
    private enum Command: Sendable {
        case setPower(Bool)
        case advance
        case clear
        case replaceRawData(Data)
    }

    private let printer: OpaquePointer
    private let commandLock = NSLock()
    private var commands: [Command] = []
    private var transportBytes = [
        HPEmu48LegacyPrinterByte
    ](repeating: .init(), count: 64)
    private var transportState = HPEmu48LegacyPrinterTransportState()
    private var pendingDirtyStart: UInt32?
    private var pendingDirtyEnd: UInt32 = 0
    private var fullRefreshPending = true
    private var correctedByteCount: UInt64 = 0
    private var errorByteCount: UInt64 = 0
    private var lastInputCycle: UInt64 = 0
    private var failureCode: Int32?

    package init?() {
        guard let printer = hp82240_printer_create() else {
            return nil
        }
        self.printer = printer
        hpemu48_legacy_copy_printer_transport_state(&transportState)
    }

    deinit {
        hp82240_printer_destroy(printer)
    }

    package func enqueuePower(_ poweredOn: Bool) {
        append(.setPower(poweredOn))
    }

    package func enqueueAdvance() {
        append(.advance)
    }

    package func enqueueClear() {
        append(.clear)
    }

    package func enqueueRawDataReplacement(_ data: Data) {
        append(.replaceRawData(data))
    }

    package func processPendingInput() {
        drainTransportBytes()
        applyCommands()
        hpemu48_legacy_copy_printer_transport_state(&transportState)
    }

    package func takeSnapshot() -> HP82240PrinterSnapshot {
        var state = HP82240PrinterState()
        let stateStatus = hp82240_printer_copy_state(printer, &state)
        recordFailure(stateStatus)

        let replacesPaper = fullRefreshPending
        let requestedStart: UInt32
        let requestedCount: UInt32
        if replacesPaper {
            requestedStart = 0
            requestedCount = state.paperLineCount
        } else if let pendingDirtyStart {
            requestedStart = min(pendingDirtyStart, state.paperLineCount)
            let end = min(pendingDirtyEnd, state.paperLineCount)
            requestedCount = end > requestedStart ? end - requestedStart : 0
        } else {
            requestedStart = 0
            requestedCount = 0
        }

        let byteCount =
            Int(requestedCount) * Int(HP82240PaperWidth)
        var changedColumns = Data(count: byteCount)
        var required = 0
        let copyStatus = changedColumns.withUnsafeMutableBytes {
            hp82240_printer_copy_line_columns(
                printer,
                requestedStart,
                requestedCount,
                $0.bindMemory(to: UInt8.self).baseAddress,
                $0.count,
                &required
            )
        }
        recordFailure(copyStatus)
        if copyStatus == HP82240StatusOK && required == byteCount {
            pendingDirtyStart = nil
            pendingDirtyEnd = 0
            fullRefreshPending = false
        } else {
            changedColumns.removeAll()
        }

        return HP82240PrinterSnapshot(
            generation: state.generation,
            rawByteCount: state.rawByteCount,
            paperLineCount: state.paperLineCount,
            currentLine: state.currentLine,
            currentColumn: state.currentColumn,
            paperWidth: state.paperWidth,
            poweredOn: state.poweredOn != 0,
            expanded: state.expanded != 0,
            underlined: state.underlined != 0,
            ecma94: state.ecma94 != 0,
            escapePending: state.escapePending != 0,
            graphicsRemaining: state.graphicsRemaining,
            paperOut: state.paperOut != 0,
            changedLineStart: requestedStart,
            changedLineCount:
                changedColumns.isEmpty && requestedCount != 0
                    ? 0
                    : requestedCount,
            changedColumns: changedColumns,
            replacesPaper: replacesPaper,
            transportQueuedByteCount: transportState.queuedByteCount,
            transportDroppedByteCount: transportState.droppedByteCount,
            correctedByteCount: correctedByteCount,
            errorByteCount: errorByteCount,
            lastInputCycle: lastInputCycle,
            failureCode: failureCode
        )
    }

    package func copyRawData() -> Data? {
        let size = hp82240_printer_raw_data_size(printer)
        var data = Data(count: size)
        var required = 0
        let status = data.withUnsafeMutableBytes {
            hp82240_printer_copy_raw_data(
                printer,
                $0.bindMemory(to: UInt8.self).baseAddress,
                $0.count,
                &required
            )
        }
        recordFailure(status)
        guard status == HP82240StatusOK, required == size else {
            return nil
        }
        return data
    }

    private func append(_ command: Command) {
        commandLock.withLock {
            commands.append(command)
        }
    }

    private func takeCommands() -> [Command] {
        commandLock.withLock {
            defer { commands.removeAll(keepingCapacity: true) }
            return commands
        }
    }

    private func drainTransportBytes() {
        var values: [UInt8] = []
        while true {
            let count = transportBytes.withUnsafeMutableBufferPointer {
                hpemu48_legacy_drain_printer_bytes(
                    $0.baseAddress,
                    $0.count
                )
            }
            guard count != 0 else { break }
            for byte in transportBytes[..<Int(count)] {
                values.append(byte.value)
                lastInputCycle = byte.cycles
                switch byte.decodeStatus {
                case UInt8(HPEmu48LegacyPrinterDecodeStatusCorrected.rawValue):
                    correctedByteCount &+= 1
                case UInt8(HPEmu48LegacyPrinterDecodeStatusError.rawValue):
                    errorByteCount &+= 1
                default:
                    break
                }
            }
            if count < transportBytes.count {
                break
            }
        }

        guard !values.isEmpty else { return }
        var accepted = 0
        let status = values.withUnsafeBufferPointer {
            hp82240_printer_write_bytes(
                printer,
                $0.baseAddress,
                $0.count,
                &accepted
            )
        }
        recordFailure(status)
        if accepted != values.count && status == HP82240StatusOK {
            failureCode = Int32(HP82240StatusOutOfMemory.rawValue)
        }
        accumulateDirtyState()
    }

    private func applyCommands() {
        for command in takeCommands() {
            let status: HP82240Status
            switch command {
            case .setPower(let poweredOn):
                status = hp82240_printer_set_power(
                    printer,
                    poweredOn ? 1 : 0
                )
            case .advance:
                status = hp82240_printer_advance(printer)
            case .clear:
                fullRefreshPending = true
                status = hp82240_printer_clear(printer)
            case .replaceRawData(let data):
                fullRefreshPending = true
                status = data.withUnsafeBytes {
                    hp82240_printer_replace_raw_data(
                        printer,
                        $0.bindMemory(to: UInt8.self).baseAddress,
                        $0.count
                    )
                }
            }
            recordFailure(status)
            accumulateDirtyState()
        }
    }

    private func accumulateDirtyState() {
        var state = HP82240PrinterState()
        let status = hp82240_printer_copy_state(printer, &state)
        recordFailure(status)
        guard status == HP82240StatusOK, state.dirtyLineCount != 0 else {
            return
        }
        let start = state.dirtyStartLine
        let end = start &+ state.dirtyLineCount
        pendingDirtyStart = min(pendingDirtyStart ?? start, start)
        pendingDirtyEnd = max(pendingDirtyEnd, end)
    }

    private func recordFailure(_ status: HP82240Status) {
        if status != HP82240StatusOK {
            failureCode = Int32(status.rawValue)
        }
    }
}
