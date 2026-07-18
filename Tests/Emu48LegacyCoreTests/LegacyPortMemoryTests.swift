import Emu48LegacyCore
import XCTest

final class LegacyPortMemoryTests: XCTestCase {
    private enum CardStatus {
        static let port1Present: UInt8 = 0x02
        static let port1Writeable: UInt8 = 0x08
        static let allPresentAndWriteable: UInt8 = 0x0F
    }

    override func setUpWithError() throws {
        try super.setUpWithError()
        hpemu48_legacy_probe_reset()

        // Both ROM nibbles are 2, making ROM fallthrough distinguishable from
        // mapped port values and the D/E open-data-bus pattern.
        let packedROM: [UInt8] = [0x22]
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
    }

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    private func configure(
        _ module: HPEmu48LegacyModule,
        basePage: UInt8,
        sizeMask: UInt8,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(module, basePage, sizeMask),
            HPEmu48LegacyStatusOK,
            file: file,
            line: line
        )
    }

    private func setCardsStatus(
        _ status: UInt8,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(
            hpemu48_legacy_probe_set_cards_status(status),
            HPEmu48LegacyStatusOK,
            file: file,
            line: line
        )
    }

    private func peek(
        at address: UInt32,
        count: Int,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> [UInt8] {
        var nibbles = [UInt8](repeating: 0xFF, count: count)
        let status = nibbles.withUnsafeMutableBufferPointer {
            hpemu48_legacy_probe_peek_memory(address, $0.baseAddress, $0.count)
        }
        XCTAssertEqual(status, HPEmu48LegacyStatusOK, file: file, line: line)
        return nibbles
    }

    private func write(
        _ nibbles: [UInt8],
        at address: UInt32,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let status = nibbles.withUnsafeBufferPointer {
            hpemu48_legacy_probe_write_memory(address, $0.baseAddress, $0.count)
        }
        XCTAssertEqual(status, HPEmu48LegacyStatusOK, file: file, line: line)
    }

    private func read(
        at address: UInt32,
        count: Int,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> [UInt8] {
        var nibbles = [UInt8](repeating: 0xFF, count: count)
        let status = nibbles.withUnsafeMutableBufferPointer {
            hpemu48_legacy_probe_read_memory(address, $0.baseAddress, $0.count)
        }
        XCTAssertEqual(status, HPEmu48LegacyStatusOK, file: file, line: line)
        return nibbles
    }

    private func crc16(
        after nibbles: [UInt8],
        startingAt initialValue: UInt16 = 0
    ) -> UInt16 {
        nibbles.reduce(initialValue) { crc, nibble in
            (crc >> 4) ^ (((crc ^ UInt16(nibble)) & 0x0F) * 0x1081)
        }
    }

    private func romBankLatch() -> UInt32 {
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        return state.romBankAddress
    }

    private func currentCRC() -> UInt16 {
        var state = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&state)
        return state.crc
    }

    private func loadFourBankPatternROM(
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let packedBytesPerBank = 0x20000
        var packedROM: [UInt8] = []
        packedROM.reserveCapacity(packedBytesPerBank * 4)
        for bank in UInt8(0)..<4 {
            let packedNibble = bank | (bank << 4)
            packedROM.append(
                contentsOf: repeatElement(packedNibble, count: packedBytesPerBank)
            )
        }
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK,
            file: file,
            line: line
        )
    }

    private func loadUniformFlashROM(
        _ byte: UInt8,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let packedROM = [UInt8](repeating: byte, count: 0x20000)
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK,
            file: file,
            line: line
        )
    }

    private func setFlashWindowEnabled(
        _ enabled: Bool,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        var lcr: UInt8 = enabled ? 0x08 : 0x00
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x1C, &lcr, 1),
            HPEmu48LegacyStatusOK,
            file: file,
            line: line
        )
    }

    func testPort1HonorsPresenceAndWriteProtectionWithoutFallingThrough() {
        configure(HPEmu48LegacyModulePort1, basePage: 0x20, sizeMask: 0x00)
        setCardsStatus(CardStatus.allPresentAndWriteable)

        write([0x04, 0x05], at: 0x20000)
        XCTAssertEqual(peek(at: 0x20000, count: 2), [0x04, 0x05])

        setCardsStatus(CardStatus.port1Present)
        write([0x06, 0x07], at: 0x20000)
        XCTAssertEqual(
            peek(at: 0x20000, count: 2),
            [0x04, 0x05],
            "A present, read-only P1 must ignore writes"
        )

        setCardsStatus(CardStatus.port1Writeable)
        XCTAssertEqual(
            peek(at: 0x20000, count: 2),
            [0x0D, 0x0E],
            "An absent P1 owns the bus and returns open-bus values, not ROM"
        )
    }

    func testPort1MirrorsIts128KBNibbleBacking() {
        configure(HPEmu48LegacyModulePort1, basePage: 0x00, sizeMask: 0xFF)
        setCardsStatus(CardStatus.allPresentAndWriteable)

        write([0x0A], at: 0x00000)
        XCTAssertEqual(peek(at: 0x40000, count: 1), [0x0A])
        XCTAssertEqual(peek(at: 0x80000, count: 1), [0x0A])

        write([0x0C], at: 0x3FFFF)
        XCTAssertEqual(peek(at: 0x7FFFF, count: 1), [0x0C])
    }

    func testInternalPort2IgnoresCardStatusAndMirrorsIts128KBBacking() {
        configure(HPEmu48LegacyModulePort2, basePage: 0x00, sizeMask: 0xFF)
        setCardsStatus(0x00)

        write([0x0B], at: 0x00000)
        XCTAssertEqual(peek(at: 0x40000, count: 1), [0x0B])
        XCTAssertEqual(peek(at: 0x80000, count: 1), [0x0B])

        write([0x07], at: 0x3FFFF)
        XCTAssertEqual(peek(at: 0x7FFFF, count: 1), [0x07])
    }

    func testPort1HasPriorityOverPort2AndMissingPort1StillShadowsROM() {
        configure(HPEmu48LegacyModulePort2, basePage: 0x20, sizeMask: 0x00)
        setCardsStatus(CardStatus.allPresentAndWriteable)
        write([0x06], at: 0x20000)
        XCTAssertEqual(
            peek(at: 0x20000, count: 1),
            [0x06],
            "P2 must have priority over the ROM fallback"
        )

        configure(HPEmu48LegacyModulePort1, basePage: 0x20, sizeMask: 0x00)
        write([0x09], at: 0x20000)
        XCTAssertEqual(
            peek(at: 0x20000, count: 1),
            [0x09],
            "P1 must have priority over an overlapping P2 mapping"
        )

        setCardsStatus(0x00)
        XCTAssertEqual(
            peek(at: 0x20000, count: 2),
            [0x0D, 0x0E],
            "An absent mapped P1 must shadow both P2 and ROM"
        )
    }

    func testResetPreservesPortBackingAndRestoresQCardMetadata() {
        configure(HPEmu48LegacyModulePort1, basePage: 0x20, sizeMask: 0x00)
        setCardsStatus(CardStatus.allPresentAndWriteable)
        write([0x0A], at: 0x20000)

        hpemu48_legacy_probe_reset()
        configure(HPEmu48LegacyModulePort1, basePage: 0x20, sizeMask: 0x00)
        XCTAssertEqual(peek(at: 0x20000, count: 1), [0x0A])

        write([0x0B], at: 0x20000)
        XCTAssertEqual(
            peek(at: 0x20000, count: 1),
            [0x0B],
            "Reset must restore the Q profile's writable P1 card status"
        )
    }

    func testReloadClearsBothPortBackingsAndUnloadMakesBusProbesSafe() {
        configure(HPEmu48LegacyModulePort1, basePage: 0x20, sizeMask: 0x00)
        configure(HPEmu48LegacyModulePort2, basePage: 0x30, sizeMask: 0x00)
        write([0x0A], at: 0x20000)
        write([0x0B], at: 0x30000)

        let replacementROM: [UInt8] = [0x33]
        XCTAssertEqual(
            replacementROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
        configure(HPEmu48LegacyModulePort1, basePage: 0x20, sizeMask: 0x00)
        configure(HPEmu48LegacyModulePort2, basePage: 0x30, sizeMask: 0x00)
        XCTAssertEqual(peek(at: 0x20000, count: 1), [0])
        XCTAssertEqual(peek(at: 0x30000, count: 1), [0])

        hpemu48_legacy_unload_rom()
        var nibble: UInt8 = 0
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0, &nibble, 1),
            HPEmu48LegacyStatusROMNotLoaded
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0, &nibble, 1),
            HPEmu48LegacyStatusROMNotLoaded
        )
        hpemu48_legacy_unload_rom()
    }

    func testPortMemoryProbeValidatesCardStatusAddressAndNibbles() {
        XCTAssertEqual(
            hpemu48_legacy_probe_set_cards_status(0x10),
            HPEmu48LegacyStatusInvalidArgument
        )
        var nibble: UInt8 = 0
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0x100000, &nibble, 1),
            HPEmu48LegacyStatusInvalidArgument
        )
        var invalidNibble: UInt8 = 0x10
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0, &invalidNibble, 1),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0, nil, 1),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testBankSelectPeekDoesNotChangeTheROMBankLatch() {
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)

        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)
        XCTAssertEqual(peek(at: 0x20020, count: 4), [0x0D, 0x0E, 0x0D, 0x0E])

        var after = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&after)
        XCTAssertEqual(after.romBankAddress, before.romBankAddress)
    }

    func testBankSelectReadLatchesEndOffsetAndUpdatesCRCWithOpenBusNibbles() {
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)

        let nibbles = read(at: 0x20020, count: 4)
        XCTAssertEqual(nibbles, [0x0D, 0x0E, 0x0D, 0x0E])

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(
            state.romBankAddress,
            0x24,
            "Q BS reads must latch the page offset immediately after the read range"
        )

        var timerState = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerState)
        XCTAssertEqual(timerState.crc, crc16(after: nibbles))
    }

    func testBankSelectLatchSelectsPhysicalBanksForBothROMViews() {
        loadFourBankPatternROM()
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)

        _ = read(at: 0x20020, count: 4)

        // Bank_FF 0x24 becomes latch 0x12. The low ROM view selects its high
        // nibble (bank 1), while the 0x40000 view selects its low nibble (bank 2).
        XCTAssertEqual(peek(at: 0x00000, count: 1), [0x01])
        XCTAssertEqual(peek(at: 0x40000, count: 1), [0x02])
    }

    func testWritableBankSelectWriteLatchesTheLastNibbleAndDiscardsData() {
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)
        let crcBeforeWrite = currentCRC()

        write([0x0A, 0x0B, 0x0C, 0x0D], at: 0x20020)

        XCTAssertEqual(
            romBankLatch(),
            0x23,
            "A writable Q BS must latch v + c - 1 for the whole page block"
        )
        XCTAssertEqual(currentCRC(), crcBeforeWrite, "Nwrite must not update CRC")

        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x30, sizeMask: 0x00)
        XCTAssertEqual(
            peek(at: 0x20020, count: 4),
            [0x02, 0x02, 0x02, 0x02],
            "BS write payload must be discarded rather than stored in ROM"
        )
    }

    func testWriteProtectedBankSelectOnlyLatchesOddBusCycles() {
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)
        setCardsStatus(CardStatus.allPresentAndWriteable & ~0x04)
        let crcBeforeWrites = currentCRC()

        write([0x0A, 0x0B], at: 0x20000)
        XCTAssertEqual(
            romBankLatch(),
            0,
            "An even v=0, c=2 write has no odd boundary cycle and must not switch"
        )

        write([0x0C], at: 0x20001)
        XCTAssertEqual(
            romBankLatch(),
            1,
            "An odd v=1, c=1 write must latch its low-address cycle"
        )

        write([0x0D, 0x0E], at: 0x20001)
        XCTAssertEqual(
            romBankLatch(),
            2,
            "For odd v=1, c=2, the odd high boundary cycle must win and latch v+c-1"
        )
        XCTAssertEqual(currentCRC(), crcBeforeWrites, "Nwrite must not update CRC")

        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x30, sizeMask: 0x00)
        XCTAssertEqual(
            peek(at: 0x20000, count: 3),
            [0x02, 0x02, 0x02],
            "Write-protected BS cycles must discard every payload nibble"
        )
    }

    func testLEDFlashWindowRoutesPort2ReadsAndIgnoresUnknownCommands() {
        loadFourBankPatternROM()
        configure(HPEmu48LegacyModulePort2, basePage: 0x00, sizeMask: 0x00)
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)
        _ = read(at: 0x20020, count: 4)

        write([0x0A, 0x0B], at: 0x00010)
        XCTAssertEqual(peek(at: 0x00010, count: 2), [0x0A, 0x0B])
        XCTAssertEqual(read(at: 0x00010, count: 2), [0x0A, 0x0B])

        setFlashWindowEnabled(true)
        XCTAssertEqual(
            peek(at: 0x00010, count: 2),
            [0x01, 0x01],
            "LED=8 must route a P2 window read to the current physical ROM bank"
        )
        XCTAssertEqual(read(at: 0x00010, count: 2), [0x01, 0x01])

        write([0x0C, 0x0D], at: 0x00010)
        XCTAssertEqual(
            peek(at: 0x00010, count: 2),
            [0x01, 0x01],
            "An unknown flash command must not alter ROM array data"
        )

        setFlashWindowEnabled(false)
        XCTAssertEqual(
            peek(at: 0x00010, count: 2),
            [0x0A, 0x0B],
            "Flash-window writes must not leak into the underlying P2 backing"
        )
    }


    func testFlashWindowExposesIntelIdentifierQueryAndStatusModes() {
        loadUniformFlashROM(0xFF)
        configure(HPEmu48LegacyModulePort2, basePage: 0x00, sizeMask: 0x00)
        setFlashWindowEnabled(true)

        write([0x00, 0x09], at: 0)
        XCTAssertEqual(peek(at: 0, count: 2), [0x00, 0x0B])
        XCTAssertEqual(
            peek(at: 0x10000, count: 2),
            [0x0D, 0x0E],
            "Register mode must unmap ordinary ROM pages like Emu48"
        )

        write([0x08, 0x09], at: 0)
        XCTAssertEqual(peek(at: 0x40, count: 2), [0x01, 0x05])
        XCTAssertEqual(peek(at: 0x44, count: 2), [0x02, 0x05])
        XCTAssertEqual(
            peek(at: 0x48, count: 2),
            [0x09, 0x05],
            "CFI addresses 0x10...0x12 must expose the QRY signature"
        )

        write([0x00, 0x05], at: 0)
        write([0x00, 0x07], at: 0)
        XCTAssertEqual(peek(at: 0, count: 2), [0, 0])

        write([0x0F, 0x0F], at: 0)
        XCTAssertEqual(peek(at: 0, count: 2), [0x0F, 0x0F])
        XCTAssertEqual(peek(at: 0x10000, count: 2), [0x0F, 0x0F])
    }

    func testFlashByteProgramAndBufferedProgramMatchEmu48WSM() {
        loadUniformFlashROM(0xFF)
        configure(HPEmu48LegacyModulePort2, basePage: 0x00, sizeMask: 0xFF)
        setFlashWindowEnabled(true)

        write([0x00, 0x04], at: 0x10)
        write([0x0A, 0x05], at: 0x10)
        XCTAssertEqual(peek(at: 0, count: 2), [0, 8])
        write([0x0F, 0x0F], at: 0)
        XCTAssertEqual(peek(at: 0x10, count: 2), [0x0A, 0x05])

        write([0x08, 0x0E], at: 0x40)
        XCTAssertEqual(peek(at: 0, count: 2), [0, 8])
        write([0x01, 0x00], at: 0x40)
        write([0x0C, 0x03, 0x06, 0x09], at: 0x40)
        write([0x00, 0x0D], at: 0x40)
        XCTAssertEqual(peek(at: 0, count: 2), [0, 8])
        write([0x0F, 0x0F], at: 0)
        XCTAssertEqual(peek(at: 0x40, count: 4), [0x0C, 0x03, 0x06, 0x09])
    }

    func testFlashBlockEraseRestoresUnlockedBlockToOnes() {
        loadUniformFlashROM(0xFF)
        configure(HPEmu48LegacyModulePort2, basePage: 0x00, sizeMask: 0xFF)
        setFlashWindowEnabled(true)
        let address: UInt32 = 0x20010

        write([0x00, 0x04], at: address)
        write([0, 0], at: address)
        write([0x0F, 0x0F], at: address)
        XCTAssertEqual(peek(at: address, count: 2), [0, 0])

        write([0x00, 0x02], at: address)
        write([0x00, 0x0D], at: address)
        XCTAssertEqual(peek(at: 0, count: 2), [0, 8])
        write([0x0F, 0x0F], at: address)
        XCTAssertEqual(peek(at: address, count: 2), [0x0F, 0x0F])
    }

    func testOverlappingPort1HasPriorityOverTheLEDFlashWindow() {
        loadFourBankPatternROM()
        configure(HPEmu48LegacyModulePort2, basePage: 0x00, sizeMask: 0x00)
        configure(HPEmu48LegacyModuleBankSelect, basePage: 0x20, sizeMask: 0x00)
        _ = read(at: 0x20020, count: 4)

        write([0x0A], at: 0x00010)
        configure(HPEmu48LegacyModulePort1, basePage: 0x00, sizeMask: 0x00)
        write([0x0B], at: 0x00010)

        setFlashWindowEnabled(true)
        XCTAssertEqual(
            peek(at: 0x00010, count: 1),
            [0x0B],
            "P1 must win MapData priority and prevent the LED flash overlay"
        )
        XCTAssertEqual(read(at: 0x00010, count: 1), [0x0B])
        write([0x0C], at: 0x00010)
        XCTAssertEqual(
            peek(at: 0x00010, count: 1),
            [0x0C],
            "With overlapping P1, LED=8 writes must still target P1"
        )
    }
}
