import Emu48LegacyCore
import Foundation

/// Run in a separate process using simulated cycles, without AppKit, preferences, documents, or the assistant.
package struct ModelDebugCommand {
    private let options: Mac50gDebugOptions
    private let rom: URL
    private let dumps: [(URL, LCDFrameDumpFormat)]
    let keys: [KeyboardMatrixKey]

    package init(arguments: [String]) throws {
        let options = try Mac50gDebugOptions.parse(arguments: arguments)
        guard let path = options.isolatedROMPath else {
            throw Mac50gDebugOptionsError.missingValue("--debug-model")
        }
        self.options = options
        rom = URL(fileURLWithPath: path).resolvingSymlinksInPath()
        keys = try options.keyNames.map(Self.key)
        dumps = try options.dumpPaths.map {
            let url = URL(fileURLWithPath: $0)
            return (url, try LCDFrameDumpFormat(pathExtension: url.pathExtension))
        }
    }

    private static func key(_ value: String) throws -> KeyboardMatrixKey {
        let targets: Set<KeyboardMatrixKey>
        if let key = HP48GXKey.parse(value) {
            targets = KeyboardMatrixKey.targets(output: Int(key.row), input: Int(key.inputMask))
        } else {
            let fields = value.lowercased().split(separator: ":", omittingEmptySubsequences: false)
            guard fields.count == 2, let row = UInt8(fields[0]), row < HPEmu48LegacyKeyboardRowCount else {
                throw Mac50gDebugOptionsError.invalidKey(value)
            }
            let text = fields[1]
            let mask = text.hasPrefix("0x") ? UInt16(text.dropFirst(2), radix: 16) : UInt16(text)
            guard let mask, mask != 0x8000 || row == 0 else {
                throw Mac50gDebugOptionsError.invalidKey(value)
            }
            targets = KeyboardMatrixKey.targets(output: Int(row), input: Int(mask))
        }
        guard targets.count == 1, let key = targets.first else {
            throw Mac50gDebugOptionsError.invalidKey(value)
        }
        return key
    }

    package func run() throws {
        guard hpemu48_legacy_is_rom_loaded() == 0,
              let model = hpemu48_legacy_model_info(HPEmu48LegacyModel48GX)?.pointee,
              model.canLoad != 0 else { throw Failure.unavailable }

        let source = try rom.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .fileResourceIdentifierKey])
        guard source.isRegularFile == true, source.fileSize == Int(model.packedROMBytes) else {
            throw Failure.invalidROMSize(model.packedROMBytes)
        }
        for (url, _) in dumps {
            let destination = url.resolvingSymlinksInPath()
            let id = try? destination.resourceValues(forKeys: [.fileResourceIdentifierKey]).fileResourceIdentifier
            guard rom != destination, id?.isEqual(source.fileResourceIdentifier) != true else {
                throw Failure.wouldOverwriteROM
            }
        }

        let data = try Data(contentsOf: rom, options: .mappedIfSafe)
        try check(data.withUnsafeBytes {
            hpemu48_legacy_load_packed_rom_for_model(
                model.model, $0.bindMemory(to: UInt8.self).baseAddress, $0.count
            )
        })
        defer { hpemu48_legacy_unload_rom() }

        // A fixed cold-boot clock keeps key timing and frame contents independent of host time.
        var clock = HPEmu48LegacyWallClock(year: 2000, month: 1, day: 1, hour: 0,
                                          minute: 0, second: 0, millisecond: 0)
        try check(hpemu48_legacy_rtc_write_time(&clock))
        var machine = ModelDebugMachine(sampleCycles: UInt64(model.cyclesPerSample),
                                        deadline: .now + .milliseconds(options.timeoutMilliseconds))
        try machine.advance(milliseconds: options.startupDelayMilliseconds)
        for (index, key) in keys.enumerated() {
            try machine.tap(key, releaseMilliseconds: options.postKeyDelayMilliseconds[index] ?? 175)
        }
        try machine.advance(milliseconds: options.settleDelayMilliseconds)

        let width = Int(model.lcdWidth), height = Int(model.lcdHeight)
        var pixels = [UInt8](repeating: 0, count: width * height)
        var display = HPEmu48LegacyDisplayState()
        try check(hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display))
        func encode(_ format: LCDFrameDumpFormat) throws -> Data {
            try LCDFrameDump.encode(
                pixels: pixels, width: width, height: height, contrast: display.contrast,
                displayOn: display.displayOn != 0, annunciators: display.annunciators,
                publicationSequence: 1, format: format
            )
        }
        if dumps.isEmpty {
            try FileHandle.standardOutput.write(contentsOf: encode(.text))
        }
        for (url, format) in dumps {
            try encode(format).write(to: url, options: .atomic)
        }
    }
}

struct ModelDebugMachine {
    let sampleCycles: UInt64
    let deadline: ContinuousClock.Instant
    var elapsedMilliseconds: UInt64 = 0
    var cycles: UInt64 = 0
    var asleep = false

    // ENGINE.C samples 16384 times per second. Carry instruction overshoot forward and advance only devices during sleep.
    mutating func advance(milliseconds: UInt64) throws {
        elapsedMilliseconds += milliseconds
        let target = elapsedMilliseconds * sampleCycles * 16_384 / 1_000
        while cycles < target {
            guard ContinuousClock.now < deadline else { throw Failure.timeout }
            if asleep {
                var idle = HPEmu48LegacyIdleResult()
                try check(hpemu48_legacy_idle(min(sampleCycles, target - cycles), &idle))
                cycles += idle.deviceCycleDelta
                asleep = idle.shutdown != 0
            } else {
                var step = HPEmu48LegacyStepResult()
                try check(hpemu48_legacy_step(&step))
                cycles += step.cycleDelta
                asleep = step.shutdown != 0
            }
        }
    }

    mutating func tap(_ key: KeyboardMatrixKey, releaseMilliseconds: UInt64) throws {
        // Match the ROM probes’ 60 ms press, above the 50 ms minimum in KEYBOARD.C.
        do {
            try set(key, pressed: true)
            try advance(milliseconds: 60)
        } catch {
            try? set(key, pressed: false)
            throw error
        }
        try set(key, pressed: false)
        try advance(milliseconds: releaseMilliseconds)
    }

    private func set(_ key: KeyboardMatrixKey, pressed: Bool) throws {
        if key.isON {
            hpemu48_legacy_keyboard_set_on_key(pressed ? 1 : 0)
        } else {
            try check(hpemu48_legacy_keyboard_set_key(key.row, key.mask, pressed ? 1 : 0))
        }
        var state = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&state)
        let mask = key.isON ? state.onKeyMask : withUnsafeBytes(of: state.keyboardRows) {
            UInt16($0[Int(key.row)])
        }
        guard mask == (pressed ? key.mask : 0) else { throw Failure.matrix }
    }
}

private func check(_ status: HPEmu48LegacyStatus) throws {
    guard status == HPEmu48LegacyStatusOK else { throw Failure.core(status.rawValue) }
}

private enum Failure: LocalizedError {
    case unavailable, wouldOverwriteROM, timeout, matrix
    case invalidROMSize(UInt32)
    case core(UInt32)

    var errorDescription: String? {
        switch self {
        case .unavailable: "The 48GX core is unavailable or already in use."
        case .wouldOverwriteROM: "An LCD dump cannot overwrite the input ROM."
        case .invalidROMSize(let size): "A packed 48GX ROM must contain \(size) bytes."
        case .timeout: "The 48GX debug command reached --debug-timeout-ms."
        case .matrix: "The 48GX keyboard matrix did not match the requested key state."
        case .core(let code): "The 48GX emulator returned status \(code)."
        }
    }
}
