import Emu48LegacyCore
import Foundation
import Testing
@testable import Mac50g

struct CalculatorReadbackTests {
    private func capture(
        depth: UInt32 = 1,
        romLoaded: Bool = true,
        displayOn: Bool = true,
        idle: Bool = true,
        pending: Bool = false,
        depthStatus: HPEmu48LegacyStatus = HPEmu48LegacyStatusOK,
        pick: (UInt32, Int) -> (HPEmu48LegacyStatus, Data)
    ) -> ControlStackReadback {
        var state = HPEmu48LegacyProbeState()
        state.displayOn = displayOn ? 1 : 0
        state.shutdown = idle ? 1 : 0
        return ControlStackReadback.capture(
            romLoaded: romLoaded,
            state: state,
            keyboardPending: pending,
            readDepth: { $0?.pointee = depth; return depthStatus },
            pick: { level, buffer, capacity, written in
                // A short buffer must receive only the required size, matching the C ABI without writing past its bounds.
                let (status, data) = pick(level, capacity)
                written?.pointee = data.count
                guard data.count <= capacity else { return HPEmu48LegacyStatusBufferTooSmall }
                if let buffer { data.copyBytes(to: buffer, count: data.count) }
                return status
            }
        )
    }

    @Test func invalidAndUnstableStatesNeverReadObjectsOrReportEmptyStacks() {
        func unexpected(_ level: UInt32, _ capacity: Int) -> (HPEmu48LegacyStatus, Data) {
            Issue.record("An unreadable stack must never reach Pick.")
            return (HPEmu48LegacyStatusInvalidArgument, Data())
        }
        #expect(capture(depth: 0, pick: unexpected) == .captured([]))
        #expect(capture(depth: 0, displayOn: false, pick: unexpected) == .poweredOff([]))
        #expect(capture(romLoaded: false, pick: unexpected) == .unavailable("unavailable"))
        #expect(capture(displayOn: false, idle: false, pick: unexpected) == .unavailable("busy"))
        #expect(capture(displayOn: false, pending: true, pick: unexpected) == .unavailable("busy"))
        #expect(capture(idle: false, pick: unexpected) == .unavailable("busy"))
        #expect(capture(pending: true, pick: unexpected) == .unavailable("busy"))
        #expect(capture(depth: 0, depthStatus: HPEmu48LegacyStatusMalformedObject,
                        pick: unexpected) == .unavailable("invalid_depth"))
        #expect(capture(depth: 257, pick: unexpected) == .unavailable("depth_limit", depth: 257))
    }

    @Test func poweredOffStackRequiresEveryLevelWithinTheSameBudget() {
        let first = Data([1, 2, 3, 4, 5])
        let second = Data([15, 14, 13, 12, 11])
        let stack = capture(depth: 2, displayOn: false) { level, _ in
            (HPEmu48LegacyStatusOK, level == 1 ? first : second)
        }
        #expect(stack == .poweredOff([first, second]))
        let oversized = capture(depth: 2, displayOn: false) { level, remaining in
            (HPEmu48LegacyStatusOK, level == 1 ? first : Data(repeating: 0, count: remaining + 1))
        }
        #expect(oversized == .unavailable("nibble_limit", depth: 2))
    }

    @Test func deepStackPreservesRawUnknownObjectsAndOneBasedOrder() {
        let data = (0..<256).map { Data([15, 15, 15, UInt8($0 >> 4), UInt8($0 & 15)]) }
        var picks: [UInt32] = []
        let result = capture(depth: 256) { level, _ in
            picks.append(level)
            return (HPEmu48LegacyStatusOK, data[Int(level) - 1])
        }
        #expect(picks == Array(1...256))
        #expect(result == .captured(data))
    }

    @Test func missingTruncatedOrNonNibbleObjectsInvalidateTheEntireSample() {
        let good = Data([15, 15, 15, 15, 15])
        for invalid in [
            (HPEmu48LegacyStatusMalformedObject, good),
            (HPEmu48LegacyStatusInvalidArgument, Data()),
            (HPEmu48LegacyStatusOK, Data()),
            (HPEmu48LegacyStatusOK, Data([1, 2, 3, 4])),
            (HPEmu48LegacyStatusOK, Data([1, 2, 3, 4, 16])),
        ] {
            var picks: [UInt32] = []
            let result = capture(depth: 3) { level, _ in
                picks.append(level)
                return level == 2 ? invalid : (HPEmu48LegacyStatusOK, good)
            }
            #expect(picks == [1, 2])
            #expect(result == .unavailable("invalid_level", depth: 3))
        }
    }

    @Test func totalBudgetAllowsExactFitAndRejectsOneExtraNibbleWithoutReturningPrefix() {
        let limit = ControlStackReadback.maximumNibbles
        let first = Data(repeating: 15, count: limit - 5)
        for count in [5, 6] {
            let last = Data(repeating: 2, count: count)
            var budgets: [Int] = []
            let result = capture(depth: 2) { level, capacity in
                budgets.append(capacity)
                return (HPEmu48LegacyStatusOK, level == 1 ? first : last)
            }
            #expect(budgets == [limit, 5])
            if count == 5 {
                #expect(result == .captured([first, last]))
            } else {
                #expect(result == .unavailable("nibble_limit", depth: 2))
            }
        }
        var picks = 0
        let noRoom = capture(depth: 2) { _, _ in
            picks += 1
            return (HPEmu48LegacyStatusOK, Data(repeating: 0, count: limit))
        }
        #expect(picks == 1)
        #expect(noRoom == .unavailable("nibble_limit", depth: 2))
    }
}
