#if MAC50G_SATURNCORE
import CalculatorCore
import Foundation

/// One worker owns this machine. Only detached observations cross the queue.
package final class SaturnMachine {
    package enum Failure: Error, Equatable {
        case incompatibleROM, unavailable, invalidRead
        case stopped(pc: UInt32, reason: UInt32, offset: UInt8)
    }

    package struct Frame: Sendable, Equatable {
        package let pixels: [UInt8]
        package let contrast: UInt8
        package let powered: Bool
        package let annunciators: UInt8
        package let pc: UInt32
        package let cpuCycles: UInt64
        package let deviceCycles: UInt64
        package let sleeping: Bool
        package let released: Bool
    }

    package static let width = 131
    package static let height = 80
    private let handle: OpaquePointer
    package private(set) var cpuCycles: UInt64 = 0
    package private(set) var deviceCycles: UInt64 = 0
    package private(set) var sleeping = false
    package var onTone: ((_ frequencyHz: UInt32, _ milliseconds: UInt32) -> Void)?

    package init(rom: Data) throws {
        guard CalculatorROM.isHP50g215(rom) else { throw Failure.incompatibleROM }
        guard let machine = sc_machine_create(0) else { throw Failure.unavailable }
        let loaded = rom.withUnsafeBytes {
            sc_machine_load_packed_rom(machine, $0.bindMemory(to: UInt8.self).baseAddress, $0.count)
        }
        guard loaded else {
            sc_machine_destroy(machine)
            throw Failure.unavailable
        }
        handle = machine
    }

    deinit { sc_machine_destroy(handle) }

    package func set(_ key: KeyboardMatrixKey, pressed: Bool) throws {
        // The host binding is one bit. The C API expects its column index.
        let ok = key.isON ? sc_machine_set_on_key(handle, pressed)
            : sc_machine_set_key(handle, UInt32(key.row), UInt32(key.mask.trailingZeroBitCount), pressed)
        guard ok else { throw Failure.unavailable }
    }

    /// One bounded batch, possibly short on sleep, wake, tone backpressure or instruction limit.
    /// Reuse an absolute device deadline to credit instruction overshoot and time spent asleep.
    package func advance(to deadline: UInt64) throws {
        guard deadline > deviceCycles else { return }
        let budget = deadline - deviceCycles
        if sleeping {
            let idle = sc_machine_idle(handle, budget)
            guard idle.reason == SCStopCompleted || idle.reason == SCStopSleeping else { throw Failure.unavailable }
            // ON can resume immediately without consuming an idle cycle.
            sleeping = idle.reason == SCStopSleeping
            deviceCycles += idle.device_cycles
            return
        }
        let batch = sc_machine_run_until(handle, cpuCycles + budget, 4096)
        cpuCycles += batch.cycles
        // A final instruction may overshoot the deadline after long idle periods.
        guard batch.cycles <= UInt64.max - deviceCycles else { throw Failure.unavailable }
        deviceCycles += batch.cycles
        sleeping = batch.reason == SCStopSleeping
        // Always drain the single output slot, even when the host muted playback.
        var tone = SCTone()
        if sc_machine_take_tone(handle, &tone) { onTone?(tone.frequency_hz, tone.duration_ms) }
        switch batch.reason {
        case SCStopCompleted, SCStopSleeping, SCStopInstructionLimit, SCStopTonePending: break
        default:
            throw Failure.stopped(pc: batch.next_pc, reason: batch.reason.rawValue, offset: batch.fault_offset)
        }
    }

    package func frame() throws -> Frame {
        var lcd = SCLcdState()
        var cpu = SCCpuState()
        var keys = SCKeyboardState()
        var pixels = [UInt8](repeating: 0, count: Self.width * Self.height)
        guard sc_machine_read_cpu(handle, &cpu), sc_machine_read_keyboard(handle, &keys),
              pixels.withUnsafeMutableBufferPointer({ sc_machine_read_lcd(handle, &lcd, $0.baseAddress, $0.count) })
        else { throw Failure.unavailable }
        let released = !keys.scan_pending && !keys.on_pressed && withUnsafeBytes(of: keys.rows) {
            $0.allSatisfy { $0 == 0 }
        }
        return Frame(pixels: pixels, contrast: lcd.contrast, powered: lcd.powered, annunciators: lcd.annunciators,
                     pc: cpu.pc, cpuCycles: cpu.cycles, deviceCycles: deviceCycles,
                     sleeping: cpu.sleeping != 0, released: released)
    }

    /// Passive inspection for the downstream ROM checks. Never use legacy stack or memory helpers.
    package func read(at address: UInt32, count: Int) throws -> [UInt8] {
        guard (1...0x100000).contains(count) else { throw Failure.invalidRead }
        var output = [UInt8](repeating: 0, count: count)
        guard output.withUnsafeMutableBufferPointer({ sc_machine_read_memory(handle, address, $0.baseAddress, $0.count) })
        else { throw Failure.invalidRead }
        return output
    }
}
#endif
