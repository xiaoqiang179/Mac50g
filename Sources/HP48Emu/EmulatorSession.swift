import Foundation
import HPEmuCore

final class EmulatorSession {
    enum SessionError: LocalizedError {
        case machineCreationFailed
        case coreFailure(HPEmuStatus)

        var errorDescription: String? {
            switch self {
            case .machineCreationFailed:
                return "Could not create the HP 50g emulator machine."
            case .coreFailure(let status):
                return "The emulator core rejected the ROM (status \(status.rawValue))."
            }
        }
    }

    let profile: HPEmuDeviceProfile
    private let machine: OpaquePointer

    init() throws {
        guard let profilePointer = hpemu_profile_hp50g() else {
            throw SessionError.machineCreationFailed
        }
        profile = profilePointer.pointee

        guard let machine = hpemu_machine_create(profilePointer) else {
            throw SessionError.machineCreationFailed
        }
        self.machine = machine
    }

    deinit {
        hpemu_machine_destroy(machine)
    }

    func loadROM(at url: URL) throws -> String {
        let data = try Data(contentsOf: url, options: [.mappedIfSafe])
        let status = data.withUnsafeBytes { rawBuffer in
            hpemu_machine_load_packed_rom(
                machine,
                rawBuffer.bindMemory(to: UInt8.self).baseAddress,
                rawBuffer.count
            )
        }

        guard status == HPEmuStatusOK else {
            throw SessionError.coreFailure(status)
        }

        let resetStatus = hpemu_machine_reset(machine)
        guard resetStatus == HPEmuStatusOK else {
            throw SessionError.coreFailure(resetStatus)
        }

        let nibbleCount = hpemu_machine_rom_nibble_count(machine)
        return "Loaded \(data.count) packed bytes / \(nibbleCount) ROM nibbles"
    }

    func copyLCDPixels() -> [UInt8] {
        let count = hpemu_machine_lcd_pixel_count(machine)
        var pixels = [UInt8](repeating: 0, count: count)
        pixels.withUnsafeMutableBufferPointer { buffer in
            _ = hpemu_machine_copy_lcd(machine, buffer.baseAddress, buffer.count)
        }
        return pixels
    }
}
