import Emu48LegacyCore
import XCTest

final class LegacySystemFontTests: XCTestCase {
    private let bankNibbleCount = 0x40000
    private let packedROMByteCount = 0x80000

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    private func nibbles(_ value: UInt32, count: Int) -> [UInt8] {
        (0..<count).map { UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0x0F }
    }

    private func write(
        _ nibbles: [UInt8],
        atExpandedOffset offset: Int,
        to packedROM: inout [UInt8]
    ) {
        for (index, nibble) in nibbles.enumerated() {
            let expandedOffset = offset + index
            let byteOffset = expandedOffset / 2
            if expandedOffset.isMultiple(of: 2) {
                packedROM[byteOffset] = (packedROM[byteOffset] & 0xF0) | nibble
            } else {
                packedROM[byteOffset] =
                    (packedROM[byteOffset] & 0x0F) | (nibble << 4)
            }
        }
    }

    private func syntheticGlyphRows(code: Int, height: Int) -> [UInt8] {
        (0..<8).map { row in
            row < height ? UInt8((code + row * 7 + height) & 0x3F) : 0
        }
    }

    private func loadSyntheticFonts(
        corruptHeight: Int? = nil,
        corruptMiniFont: Bool = false
    ) {
        var packedROM = [UInt8](repeating: 0, count: packedROMByteCount)
        let locations = [(6, 0x42DA4), (7, 0x41D73), (8, 0x40D42)]
        for (height, saturnAddress) in locations {
            let storedHeight = corruptHeight == height ? height + 1 : height
            let name = Array("SYSTEM \(height)".utf8)
            var object =
                nibbles(0x02BCC, count: 5) +
                nibbles(0x0101D, count: 5) +
                nibbles(UInt32(storedHeight), count: 2) +
                nibbles(0, count: 2) +
                nibbles(8, count: 2)
            for character in name {
                object += nibbles(UInt32(character), count: 2)
            }
            object += nibbles(8, count: 2)
            for code in 0..<256 {
                for rowByte in syntheticGlyphRows(code: code, height: height) {
                    object.append(rowByte & 0x0F)
                    object.append(rowByte >> 4)
                }
            }
            XCTAssertEqual(object.count, 0x1022)
            let expandedOffset = 3 * bankNibbleCount + (saturnAddress & 0x3FFFF)
            write(object, atExpandedOffset: expandedOffset, to: &packedROM)
        }

        var miniFont =
            nibbles(corruptMiniFont ? 0x026FF : 0x026FE, count: 5) +
            nibbles(0x00607, count: 5) +
            nibbles(0, count: 2)
        for code in 0..<256 {
            for row in 0..<6 {
                miniFont.append(UInt8((code + row * 3) & 0x0F))
            }
        }
        XCTAssertEqual(miniFont.count, 0x60C)
        let miniFontOffset = 3 * bankNibbleCount + (0x40731 & 0x3FFFF)
        write(miniFont, atExpandedOffset: miniFontOffset, to: &packedROM)
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
    }

    func testResolvesPackedNibbleLocationThroughQBankLatch() {
        loadSyntheticFonts()
        var location = HPEmu48LegacyROMAddress()
        XCTAssertEqual(
            hpemu48_legacy_resolve_rom_address(0x00006, 0x40D42, &location),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(location.physicalBank, 3)
        XCTAssertEqual(location.expandedNibbleOffset, 0x0C0D42)
        XCTAssertEqual(location.packedByteOffset, 0x0606A1)
        XCTAssertEqual(location.packedHighNibble, 0)

        XCTAssertEqual(
            hpemu48_legacy_resolve_rom_address(0x00006, 0x41D73, &location),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(location.expandedNibbleOffset, 0x0C1D73)
        XCTAssertEqual(location.packedByteOffset, 0x060EB9)
        XCTAssertEqual(location.packedHighNibble, 1)
    }

    func testExplicitROMCopyDoesNotMutateActiveBankLatch() {
        loadSyntheticFonts()
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)
        var nibbles = [UInt8](repeating: 0, count: 5)
        XCTAssertEqual(
            hpemu48_legacy_copy_rom_nibbles(0x00006, 0x40D42, &nibbles, nibbles.count),
            HPEmu48LegacyStatusOK
        )
        var after = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&after)
        XCTAssertEqual(nibbles, self.nibbles(0x02BCC, count: 5))
        XCTAssertEqual(after.romBankAddress, before.romBankAddress)
    }

    func testExtractsAllThreeIndependentSystemFonts() {
        loadSyntheticFonts()
        let expectedObjectAddresses: [Int: UInt32] = [
            6: 0x42DA4, 7: 0x41D73, 8: 0x40D42
        ]
        for height in 6...8 {
            var rows = [UInt8](repeating: 0xFF, count: 256 * 8)
            var info = HPEmu48LegacySystemFontInfo()
            XCTAssertEqual(
                hpemu48_legacy_extract_hp50g_system_font(
                    UInt8(height), &rows, rows.count, &info
                ),
                HPEmu48LegacyStatusOK
            )
            XCTAssertEqual(info.height, UInt8(height))
            XCTAssertEqual(info.width, 6)
            XCTAssertEqual(info.slotWidth, 8)
            XCTAssertEqual(info.rowCount, 8)
            XCTAssertEqual(info.physicalBank, 3)
            XCTAssertEqual(info.bankSelectAddress, 0x00006)
            XCTAssertEqual(info.objectSaturnAddress, expectedObjectAddresses[height])
            XCTAssertEqual(
                info.glyphSaturnAddress,
                expectedObjectAddresses[height]! + 0x22
            )
            for code in [0, 0x30, 0x41, 0x87, 0x8D, 0xFF] {
                XCTAssertEqual(
                    Array(rows[(code * 8)..<(code * 8 + 8)]),
                    syntheticGlyphRows(code: code, height: height)
                )
            }
        }
    }

    func testExtractsType27MiniFont() {
        loadSyntheticFonts()
        var rows = [UInt8](repeating: 0xFF, count: 256 * 6)
        var info = HPEmu48LegacySystemFontInfo()
        XCTAssertEqual(
            hpemu48_legacy_extract_hp50g_minifont(&rows, rows.count, &info),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(info.height, 6)
        XCTAssertEqual(info.width, 4)
        XCTAssertEqual(info.slotWidth, 4)
        XCTAssertEqual(info.rowCount, 6)
        XCTAssertEqual(info.identifier, 0)
        XCTAssertEqual(info.physicalBank, 3)
        XCTAssertEqual(info.bankSelectAddress, 0x00006)
        XCTAssertEqual(info.objectSaturnAddress, 0x40731)
        XCTAssertEqual(info.glyphSaturnAddress, 0x4073D)
        XCTAssertEqual(info.objectExpandedNibbleOffset, 0x0C0731)
        XCTAssertEqual(info.objectPackedByteOffset, 0x060398)
        XCTAssertEqual(info.objectPackedHighNibble, 1)
        XCTAssertEqual(info.glyphExpandedNibbleOffset, 0x0C073D)
        XCTAssertEqual(info.glyphPackedByteOffset, 0x06039E)
        XCTAssertEqual(info.glyphPackedHighNibble, 1)
        for code in [0, 0x30, 0x41, 0x87, 0xFF] {
            XCTAssertEqual(
                Array(rows[(code * 6)..<(code * 6 + 6)]),
                (0..<6).map { UInt8((code + $0 * 3) & 0x0F) }
            )
        }
    }

    func testRejectsWrongHeightSmallBufferAndMalformedObject() {
        loadSyntheticFonts()
        var rows = [UInt8](repeating: 0, count: 256 * 8)
        var info = HPEmu48LegacySystemFontInfo()
        XCTAssertEqual(
            hpemu48_legacy_extract_hp50g_system_font(5, &rows, rows.count, &info),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_extract_hp50g_system_font(8, &rows, rows.count - 1, &info),
            HPEmu48LegacyStatusBufferTooSmall
        )

        hpemu48_legacy_unload_rom()
        loadSyntheticFonts(corruptHeight: 8)
        XCTAssertEqual(
            hpemu48_legacy_extract_hp50g_system_font(8, &rows, rows.count, &info),
            HPEmu48LegacyStatusMalformedObject
        )

        hpemu48_legacy_unload_rom()
        loadSyntheticFonts(corruptMiniFont: true)
        var miniRows = [UInt8](repeating: 0, count: 256 * 6)
        XCTAssertEqual(
            hpemu48_legacy_extract_hp50g_minifont(
                &miniRows, miniRows.count, &info),
            HPEmu48LegacyStatusMalformedObject
        )
        XCTAssertEqual(
            hpemu48_legacy_extract_hp50g_minifont(
                &miniRows, miniRows.count - 1, &info),
            HPEmu48LegacyStatusBufferTooSmall
        )
    }

    func testROMQueriesRequireLoadedROMAndValidateArguments() {
        var location = HPEmu48LegacyROMAddress()
        var nibble: UInt8 = 0
        XCTAssertEqual(
            hpemu48_legacy_resolve_rom_address(0, 0, &location),
            HPEmu48LegacyStatusROMNotLoaded
        )
        XCTAssertEqual(
            hpemu48_legacy_copy_rom_nibbles(0, 0, &nibble, 1),
            HPEmu48LegacyStatusROMNotLoaded
        )

        loadSyntheticFonts()
        XCTAssertEqual(
            hpemu48_legacy_resolve_rom_address(0x100000, 0, &location),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_copy_rom_nibbles(0, 0x100000, &nibble, 1),
            HPEmu48LegacyStatusInvalidArgument
        )
    }
}
