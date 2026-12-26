import Emu48LegacyCore
import XCTest
@testable import Mac50gHost

final class HP82240PrinterPipelineTests: XCTestCase {
    private let correctionMasks: [UInt8] = [0x78, 0xE6, 0xD5, 0x8B]

    override func setUp() {
        super.setUp()
        hpemu48_legacy_probe_reset()
    }

    private func correctionBits(for value: UInt8) -> UInt8 {
        correctionMasks.reduce(0) { result, mask in
            let parity = UInt8((value & mask).nonzeroBitCount & 1)
            return (result << 1) | parity
        }
    }

    private func frameHalfBits(
        for value: UInt8,
        missedBits: Set<Int> = [],
        toggledBits: Set<Int> = []
    ) -> [UInt8] {
        var frame =
            UInt16(value) |
            (UInt16(correctionBits(for: value)) << 8)
        for bit in toggledBits {
            frame ^= UInt16(1) << bit
        }

        var halfBits: [UInt8] = [0, 0, 0, 1, 1, 1]
        for bit in stride(from: 11, through: 0, by: -1) {
            if missedBits.contains(bit) {
                halfBits.append(contentsOf: [0, 0])
            } else if frame & (UInt16(1) << bit) != 0 {
                halfBits.append(contentsOf: [1, 0])
            } else {
                halfBits.append(contentsOf: [0, 1])
            }
        }
        return halfBits
    }

    private func emit(
        _ value: UInt8,
        missedBits: Set<Int> = [],
        toggledBits: Set<Int> = []
    ) {
        for var halfBit in frameHalfBits(
            for: value,
            missedBits: missedBits,
            toggledBits: toggledBits
        ) {
            XCTAssertEqual(
                hpemu48_legacy_probe_write_io(0x1D, &halfBit, 1),
                HPEmu48LegacyStatusOK
            )
        }
    }

    func testDrainPreservesTransportOrderAndDiagnostics() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        hpemu48_legacy_probe_advance_cycles(123)
        emit(0x41)
        emit(0x52, missedBits: [3])
        emit(0x35, toggledBits: [8])

        pipeline.processPendingInput()
        let snapshot = pipeline.takeSnapshot()

        XCTAssertEqual(pipeline.copyRawData(), Data([0x41, 0x52, 0x7F]))
        XCTAssertEqual(snapshot.rawData, Data([0x41, 0x52, 0x7F]))
        XCTAssertEqual(snapshot.rawByteCount, 3)
        XCTAssertEqual(snapshot.paperLineCount, 1)
        XCTAssertEqual(snapshot.changedLineStart, 0)
        XCTAssertEqual(snapshot.changedLineCount, 1)
        XCTAssertTrue(snapshot.replacesPaper)
        XCTAssertEqual(snapshot.correctedByteCount, 1)
        XCTAssertEqual(snapshot.errorByteCount, 1)
        XCTAssertTrue(snapshot.hasTransportWarning)
        XCTAssertEqual(snapshot.lastInputCycle, 123)
        XCTAssertEqual(snapshot.transportQueuedByteCount, 0)
        XCTAssertEqual(snapshot.transportDroppedByteCount, 0)
        XCTAssertNil(snapshot.failureCode)
        XCTAssertEqual(
            Array(snapshot.changedColumns.prefix(6)),
            [0x7C, 0x12, 0x12, 0x12, 0x7C, 0]
        )
        pipeline.processPendingInput()
        XCTAssertTrue(pipeline.takeSnapshot().hasTransportWarning)
        emit(0x41)
        pipeline.processPendingInput()
        let recovered = pipeline.takeSnapshot()
        XCTAssertFalse(recovered.hasTransportWarning)
        XCTAssertEqual(recovered.errorByteCount, 1)
    }

    func testCommandsRunAfterQueuedTransportAndPreserveCoreSemantics() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        emit(0x41)
        pipeline.enqueueAdvance()
        pipeline.processPendingInput()

        var snapshot = pipeline.takeSnapshot()
        XCTAssertEqual(pipeline.copyRawData(), Data([0x41, 0x04]))
        XCTAssertEqual(snapshot.currentLine, 1)
        XCTAssertEqual(snapshot.currentColumn, 0)

        emit(0x1B)
        emit(251)
        emit(0x42)
        pipeline.enqueueClear()
        pipeline.processPendingInput()
        snapshot = pipeline.takeSnapshot()
        XCTAssertEqual(snapshot.paperLineCount, 0)
        XCTAssertEqual(snapshot.rawByteCount, 0)
        XCTAssertTrue(snapshot.underlined)
        XCTAssertTrue(snapshot.replacesPaper)

        let replacement = Data([0x41, 0x04, 0x42])
        pipeline.enqueueRawDataReplacement(replacement)
        pipeline.processPendingInput()
        snapshot = pipeline.takeSnapshot()
        XCTAssertEqual(pipeline.copyRawData(), replacement)
        XCTAssertEqual(snapshot.rawData, replacement)
        XCTAssertEqual(snapshot.paperLineCount, 2)
        XCTAssertFalse(snapshot.underlined)

        pipeline.enqueuePower(false)
        pipeline.processPendingInput()
        emit(0x43)
        pipeline.processPendingInput()
        snapshot = pipeline.takeSnapshot()
        XCTAssertFalse(snapshot.poweredOn)
        XCTAssertNil(snapshot.failureCode)
        XCTAssertEqual(pipeline.copyRawData(), replacement)

        pipeline.enqueuePower(true)
        pipeline.processPendingInput()
        snapshot = pipeline.takeSnapshot()
        XCTAssertTrue(snapshot.poweredOn)
        XCTAssertNil(snapshot.failureCode)
        XCTAssertFalse(snapshot.expanded)
        XCTAssertFalse(snapshot.underlined)
        XCTAssertFalse(snapshot.ecma94)
        emit(0x44)
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.copyRawData(), replacement + Data([0x44]))
        XCTAssertNil(pipeline.takeSnapshot().failureCode)
    }

    func testTransportOverflowReachesPublishedDiagnostics() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        for index in 0...256 {
            emit(UInt8(truncatingIfNeeded: index))
        }

        pipeline.processPendingInput()
        let snapshot = pipeline.takeSnapshot()
        let raw = try XCTUnwrap(pipeline.copyRawData())

        XCTAssertEqual(raw.count, 256)
        XCTAssertEqual(raw.first, 1)
        XCTAssertEqual(raw.last, 0)
        XCTAssertEqual(snapshot.transportDroppedByteCount, 1)
        XCTAssertTrue(snapshot.hasTransportWarning)
        XCTAssertEqual(pipeline.readPaperForControl(maximumBytes: 256), .unavailable)
        XCTAssertEqual(snapshot.transportQueuedByteCount, 0)
        XCTAssertNil(snapshot.failureCode)
        pipeline.enqueueClear()
        pipeline.processPendingInput()
        let cleared = pipeline.takeSnapshot()
        XCTAssertFalse(cleared.hasTransportWarning)
        XCTAssertEqual(cleared.transportDroppedByteCount, 1)
    }

    private func sendSerialA() {
        var ioc: UInt8 = 0x08 // SON
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x10, &ioc, 1),
            HPEmu48LegacyStatusOK
        )
        let nibbles: [UInt8] = [0x01, 0x04] // 'A' = 0x41
        XCTAssertEqual(
            nibbles.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_io(0x16, $0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
    }

    func testPrivateByteCeilingCutsOffAnInfraredBurstAndAlsoBlocksSerial() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        XCTAssertNil(pipeline.remainingInputBytes)
        pipeline.remainingInputBytes = 2
        emit(0x41)
        emit(0x42)
        emit(0x43)
        sendSerialA()
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.remainingInputBytes, 0)
        XCTAssertEqual(pipeline.takeSnapshot().rawData, Data("AB".utf8))
        sendSerialA()
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.takeSnapshot().rawData, Data("AB".utf8))
        pipeline.remainingInputBytes = 1
        sendSerialA()
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.remainingInputBytes, 0)
        XCTAssertEqual(pipeline.takeSnapshot().rawData, Data("ABA".utf8))
    }

    func testSerialInputWhileOffIsIgnoredWithoutLatchingAnError() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        pipeline.enqueuePower(false)
        pipeline.processPendingInput()
        sendSerialA()
        pipeline.processPendingInput()
        let off = pipeline.takeSnapshot()
        XCTAssertFalse(off.poweredOn)
        XCTAssertTrue(off.rawData.isEmpty)
        XCTAssertEqual(off.serialQueuedByteCount, 0)
        XCTAssertNil(off.failureCode)

        pipeline.enqueuePower(true)
        pipeline.processPendingInput()
        XCTAssertNil(pipeline.takeSnapshot().failureCode)
        sendSerialA()
        pipeline.processPendingInput()
        let ready = pipeline.takeSnapshot()
        XCTAssertTrue(ready.poweredOn)
        XCTAssertEqual(ready.rawData, Data([0x41]))
        XCTAssertNil(ready.failureCode)
    }

    func testSerialBytesFlowIntoPrinterCore() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        hpemu48_legacy_probe_advance_cycles(100)
        sendSerialA()
        pipeline.processPendingInput()
        let snapshot = pipeline.takeSnapshot()

        XCTAssertEqual(pipeline.copyRawData(), Data([0x41]))
        XCTAssertEqual(snapshot.rawByteCount, 1)
        XCTAssertEqual(snapshot.paperLineCount, 1)
        XCTAssertEqual(snapshot.lastInputCycle, 100)
        XCTAssertEqual(snapshot.serialQueuedByteCount, 0)
        XCTAssertEqual(snapshot.serialDroppedByteCount, 0)
        XCTAssertNil(snapshot.failureCode)
    }

    func testReadbackDistinguishesAppendFromIdenticalReplacementAndClear() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        func capture(_ bytes: [UInt8]) throws -> UUID {
            pipeline.processPendingInput()
            _ = pipeline.takeSnapshot()
            let paper = pipeline.readPaperForControl(maximumBytes: bytes.count)
            guard case .captured(let id, let data) = paper else {
                XCTFail("Expected an available paper roll.")
                throw CocoaError(.fileReadUnknown)
            }
            XCTAssertEqual(data, Data(bytes))
            XCTAssertEqual(pipeline.readPaperForControl(maximumBytes: bytes.count), paper)
            return id
        }

        let original = try capture([])
        emit(0x41)
        XCTAssertEqual(try capture([0x41]), original)
        pipeline.enqueueAdvance()
        XCTAssertEqual(try capture([0x41, 0x04]), original)
        pipeline.enqueuePower(false)
        XCTAssertEqual(try capture([0x41, 0x04]), original)
        pipeline.enqueueRawDataReplacement(Data([0x41, 0x04]))
        let replacement = try capture([0x41, 0x04])
        XCTAssertNotEqual(replacement, original)
        pipeline.enqueueClear()
        let cleared = try capture([])
        XCTAssertNotEqual(cleared, replacement)
        pipeline.enqueueClear()
        XCTAssertNotEqual(try capture([]), cleared)
        let fresh = try XCTUnwrap(HP82240PrinterPipeline())
        _ = fresh.takeSnapshot()
        XCTAssertNotEqual(fresh.readPaperForControl(maximumBytes: 0),
                          pipeline.readPaperForControl(maximumBytes: 0))
    }

    func testReadbackNeverConsumesInputOrReturnsStaleAndTruncatedBytes() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline())
        _ = pipeline.takeSnapshot()
        let original = pipeline.readPaperForControl(maximumBytes: 0)
        emit(0x41)
        XCTAssertEqual(pipeline.readPaperForControl(maximumBytes: 0), original)
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.readPaperForControl(maximumBytes: 1), .unavailable)
        let snapshot = pipeline.takeSnapshot()
        XCTAssertEqual(snapshot.rawData, Data([0x41]))
        XCTAssertEqual(snapshot.changedLineCount, 1)
        XCTAssertEqual(pipeline.readPaperForControl(maximumBytes: 0), .oversized)
        pipeline.enqueueRawDataReplacement(Data([0x42]))
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.readPaperForControl(maximumBytes: 1), .unavailable)
        XCTAssertEqual(pipeline.takeSnapshot().rawData, Data([0x42]))
        guard case .captured(_, let raw) = pipeline.readPaperForControl(maximumBytes: 1) else {
            return XCTFail("Expected the paper roll to be readable after replacement.")
        }
        XCTAssertEqual(raw, Data([0x42]))
    }

    func testCheckpointRestoresTheRasterAndUnfinishedGraphicsOnIndependentBranches() throws {
        let original = try XCTUnwrap(HP82240PrinterPipeline(logPayloads: false))
        for byte in [UInt8(0x1B), 253, 0x1B, 251, 0x1B, 249] { emit(byte) }
        // The mode commands are no longer on the roll. A byte replay would lose them.
        original.enqueueClear()
        original.processPendingInput()
        hpemu48_legacy_probe_advance_cycles(123)
        emit(0x1B)
        emit(3)
        emit(0xAA, missedBits: [3])
        original.processPendingInput()
        let saved = original.takeSnapshot()
        XCTAssertTrue(saved.expanded && saved.underlined && saved.ecma94)
        XCTAssertEqual(saved.graphicsRemaining, 2)
        XCTAssertEqual(saved.correctedByteCount, 1)
        let checkpoint = try XCTUnwrap(original.makeCheckpoint())
        guard case .captured(let initialID, _) = original.readPaperForControl(maximumBytes: 3) else {
            return XCTFail("Expected the original roll.")
        }
        var ids = Set([initialID])
        let fresh = try XCTUnwrap(HP82240PrinterPipeline(logPayloads: false))
        for pipeline in [original, fresh, fresh] {
            pipeline.enqueueRawDataReplacement(Data([1, 2, 3]))
            pipeline.processPendingInput()
            _ = pipeline.takeSnapshot()
            pipeline.enqueueAdvance()
            XCTAssertTrue(pipeline.restoreCheckpoint(checkpoint))
            guard case .captured(let id, let bytes) = pipeline.readPaperForControl(maximumBytes: 3) else {
                return XCTFail("Expected an immediately readable restored roll.")
            }
            XCTAssertTrue(ids.insert(id).inserted)
            XCTAssertEqual(bytes, Data([0x1B, 3, 0xAA]))
            XCTAssertEqual(pipeline.takeSnapshot(), saved)
            emit(0xBB)
            emit(0xCC)
            pipeline.processPendingInput()
            let continued = pipeline.takeSnapshot()
            XCTAssertEqual(continued.graphicsRemaining, 0)
            XCTAssertEqual(continued.rawData, bytes + Data([0xBB, 0xCC]))
            XCTAssertEqual(Array(continued.changedColumns.prefix(6)), [0xAA, 0xAA, 0xBB, 0xBB, 0xCC, 0xCC])
        }
    }

    func testCheckpointKeepsPowerAndAnUnfinishedEscapeSeparateFromTheRoll() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline(logPayloads: false))
        emit(0x1B)
        pipeline.processPendingInput()
        let pending = try XCTUnwrap(pipeline.makeCheckpoint())
        emit(253)
        pipeline.enqueuePower(false)
        pipeline.processPendingInput()
        let off = try XCTUnwrap(pipeline.makeCheckpoint())
        pipeline.enqueuePower(true)
        pipeline.processPendingInput()
        XCTAssertTrue(pipeline.restoreCheckpoint(off))
        sendSerialA()
        pipeline.processPendingInput()
        let ignored = pipeline.takeSnapshot()
        XCTAssertFalse(ignored.poweredOn)
        XCTAssertTrue(ignored.expanded)
        XCTAssertEqual(ignored.rawData, Data([0x1B, 253]))
        XCTAssertTrue(pipeline.restoreCheckpoint(pending))
        let resumed = pipeline.takeSnapshot()
        XCTAssertTrue(resumed.poweredOn && resumed.escapePending)
        emit(251)
        pipeline.processPendingInput()
        let result = pipeline.takeSnapshot()
        XCTAssertTrue(result.underlined)
        XCTAssertFalse(result.expanded || result.escapePending)
        XCTAssertEqual(result.rawData, Data([0x1B, 251]))
    }

    func testCheckpointRequiresDrainedTransportAndCompleteInfraredFrames() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline(logPayloads: false))
        let empty = try XCTUnwrap(pipeline.makeCheckpoint())
        pipeline.enqueueAdvance()
        XCTAssertNil(pipeline.makeCheckpoint())
        pipeline.processPendingInput()
        emit(0x41)
        XCTAssertNil(pipeline.makeCheckpoint())
        XCTAssertFalse(pipeline.restoreCheckpoint(empty))
        pipeline.processPendingInput()
        sendSerialA()
        XCTAssertNil(pipeline.makeCheckpoint())
        pipeline.processPendingInput()
        XCTAssertEqual(pipeline.copyRawData(), Data([4, 0x41, 0x41]))
        emit(0x35, toggledBits: [8])
        pipeline.processPendingInput()
        XCTAssertNil(pipeline.makeCheckpoint())
        emit(0x42)
        pipeline.processPendingInput()
        XCTAssertNotNil(pipeline.makeCheckpoint())
        for var bit in frameHalfBits(for: 0x43).prefix(18) {
            XCTAssertEqual(hpemu48_legacy_probe_write_io(0x1D, &bit, 1), HPEmu48LegacyStatusOK)
        }
        pipeline.processPendingInput()
        XCTAssertNil(pipeline.makeCheckpoint())
        XCTAssertFalse(pipeline.restoreCheckpoint(empty))
    }

    func testCheckpointPreservesRecoveredDiagnosticsAcrossMachineReset() throws {
        let pipeline = try XCTUnwrap(HP82240PrinterPipeline(logPayloads: false))
        for _ in 0...256 {
            emit(0x41)
            sendSerialA()
        }
        pipeline.processPendingInput()
        XCTAssertNil(pipeline.makeCheckpoint())
        pipeline.enqueueClear()
        pipeline.processPendingInput()
        let recovered = try XCTUnwrap(pipeline.makeCheckpoint())
        hpemu48_legacy_probe_reset()
        XCTAssertTrue(pipeline.restoreCheckpoint(recovered))
        emit(0x42)
        pipeline.processPendingInput()
        let snapshot = pipeline.takeSnapshot()
        XCTAssertEqual(snapshot.transportDroppedByteCount, 1)
        XCTAssertEqual(snapshot.serialDroppedByteCount, 1)
        XCTAssertFalse(snapshot.hasTransportWarning)
        XCTAssertEqual(snapshot.rawData, Data([0x42]))
    }
}
