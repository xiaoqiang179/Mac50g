import Emu48LegacyCore
import Foundation
import Mac50gHost

/// Read-only evidence for the verified HP 50g 2.15 machine. User memory
/// remains on the worker. Only the digest reaches the native preview.
enum CalculatorProtection {
    // In this ROM the directory pointers follow the volatile edit area.
    // EDITLINE itself moves when a form or draft is opened.
    private static let directoryPointers = 0x80711
    private static let ramEnd = 0x100000
    private static let directoryProlog = 0x02A96

    // Emu48 Plus RPL.C, RPL_GetSystemFlag. The 128 system flags are
    // followed by 128 user flags, four flags per unpacked nibble.
    private static let systemFlags = 0x80F02
    private static let flagCount = 64

    /// Called on the worker only after the session has verified the original ROM.
    static func capture(state: HPEmu48LegacyProbeState) -> String? {
        // Restrict Npeek to the known port 0 mapping. An I/O or display
        // overlay would invalidate evidence read through a logical address.
        guard state.shutdown != 0, state.displayOn != 0, state.port0AddressConfigured != 0,
              state.port0SizeConfigured != 0, state.port0BasePage == 0x80,
              state.port0SizeMask == 0x7F, state.port0EndPage == 0xFF,
              state.ioBase < 0x80000, state.headerDisplayAddressPage < 0x7F,
              hpemu48_legacy_sd_is_mounted() == 0 else { return nil }

        guard let pointers = peek(directoryPointers, count: 20) else { return nil }
        let home = word(pointers, at: 0)
        let end = word(pointers, at: 5)
        let current = word(pointers, at: 10)
        let root = word(pointers, at: 15)
        guard home == root, home >= systemFlags + flagCount, end <= ramEnd, home + 13 <= end,
              current >= home, current + 13 <= end,
              let memory = peek(home, count: ramEnd - home),
              word(memory, at: current - home) == directoryProlog,
              validHome(memory, size: end - home),
              let flags = peek(systemFlags, count: flagCount) else { return nil }

        // Preserve all HOME bytes including library attachments, hidden data
        // and nested directories. Moving to another directory changes the
        // target of a write even when none of the stored objects changed.
        var protected = Data(pointers)
        protected.append(contentsOf: flags)
        protected.append(contentsOf: memory)
        return MachineStateStore.hexDigest(of: protected)
    }

    static func validHome(_ memory: [UInt8], size: Int) -> Bool {
        guard size >= 13, size <= memory.count, word(memory, at: 0) == directoryProlog else { return false }
        // HOME carries live library records between the DORRP header and
        // its relative offsets. Validate the detached object's exact extent
        // with the existing Emu48 RPL_ObjectSize port, never a guessed length.
        let attachmentSize = word(memory, at: 5, width: 3) * 13
        guard 13 + attachmentSize <= size else { return false }
        var detached = Array(memory[..<8])
        detached.append(contentsOf: memory[(8 + attachmentSize)..<size])
        var length = 0
        return hpemu48_legacy_rpl_object_size(detached, detached.count, &length) == HPEmu48LegacyStatusOK
            && length == detached.count
    }

    private static func peek(_ address: Int, count: Int) -> [UInt8]? {
        var values = [UInt8](repeating: 0, count: count)
        guard hpemu48_legacy_probe_peek_memory(UInt32(address), &values, count) == HPEmu48LegacyStatusOK else {
            return nil
        }
        return values
    }

    private static func word(_ values: [UInt8], at index: Int, width: Int = 5) -> Int {
        values[index..<(index + width)].reversed().reduce(0) { ($0 << 4) | Int($1) }
    }
}
