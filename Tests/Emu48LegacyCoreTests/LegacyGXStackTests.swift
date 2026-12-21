import Emu48LegacyCore
import XCTest

final class LegacyGXStackTests: XCTestCase {
    private let stackTop: UInt32 = 0xB8000

    override func setUp() {
        super.setUp()
        let rom = [UInt8](repeating: 0, count: 512 * 1024)
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom_for_model(HPEmu48LegacyModel48GX, rom, rom.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(HPEmu48LegacyModulePort0, 0x80, 0x3F),
            HPEmu48LegacyStatusOK
        )
    }

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    private func word(_ value: UInt32) -> [UInt8] {
        (0..<5).map { UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF }
    }

    private func write(_ nibbles: [UInt8], at address: UInt32) {
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(address, nibbles, nibbles.count),
            HPEmu48LegacyStatusOK
        )
    }

    private func configureStack(_ addresses: [UInt32]) {
        // RPL.C: DSKTOP and EDITLINE, with one extra five-nibble stack slot.
        write(word(stackTop), at: 0x806F8)
        write(word(stackTop + UInt32(addresses.count + 1) * 5), at: 0x806FD)
        write(addresses.flatMap(word) + word(0), at: stackTop)
    }

    private func pick(_ level: UInt32, count: Int) -> [UInt8] {
        var object = [UInt8](repeating: 0xFF, count: count)
        var written = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_pick(level, &object, count, &written),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(written, count)
        return object
    }

    func testStandardStackDepthAndRealReadback() {
        var depth: UInt32 = 99
        configureStack([])
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 0)

        let real = word(0x02933) + [UInt8](repeating: 0, count: 14) + [5, 0]
        let character = word(0x029BF) + [1, 4]
        write(real, at: 0x81000)
        write(character, at: 0x82000)
        configureStack([0x81000, 0x82000])
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 2)

        let object = pick(1, count: 21)
        XCTAssertEqual(object, real)
        XCTAssertEqual(pick(2, count: 7), character)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        var text = [CChar](repeating: 0, count: 32)
        XCTAssertEqual(
            hpemu48_legacy_rpl_decode_object(object, object.count, &text, 32, &type),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(type, HPEmu48LegacyRPLObjectTypeReal)
        XCTAssertEqual(text.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, "5")
    }

    func testGXSkipsHP49OnlyPrologsAsSingleWordsInsideList() {
        let words: [UInt32] = [0x02614, 0x0263A, 0x02660, 0x02686, 0x026AC, 0x026D5, 0x026FE]
        let list = word(0x02A74) + words.flatMap(word) + word(0x0312B)
        write(list, at: 0x81000)
        configureStack([0x81000])
        var short = [UInt8](repeating: 0xEE, count: 5)
        var written = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_pick(1, &short, 5, &written),
            HPEmu48LegacyStatusBufferTooSmall
        )
        XCTAssertEqual(written, list.count)
        XCTAssertEqual(short, [UInt8](repeating: 0xEE, count: 5))
        XCTAssertEqual(pick(1, count: list.count), list)
    }

    func testGXRejectsWritesAndLeavesStackAndSystemMemoryUnchanged() {
        let original = word(0x029BF) + [1, 4]
        let replacement = word(0x029BF) + [2, 4]
        write(original, at: 0x81000)
        configureStack([0x81000])
        write(word(0x85000), at: 0x806EE) // TEMPTOP
        write(word(0x85010), at: 0x806F3) // RSKTOP
        write(word(100), at: 0x807ED) // GX AVMEM
        write(word(42), at: 0x80E9B) // Q AVMEM location
        func systemMemory() -> [UInt8] {
            var memory = [UInt8](repeating: 0, count: 0x1000)
            XCTAssertEqual(
                hpemu48_legacy_probe_peek_memory(0x80000, &memory, 0x1000),
                HPEmu48LegacyStatusOK
            )
            return memory
        }
        let before = systemMemory()
        XCTAssertEqual(
            hpemu48_legacy_rpl_push(1, replacement, replacement.count),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_replace(1, replacement, replacement.count),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(pick(1, count: original.count), original)
        XCTAssertEqual(systemMemory(), before)
    }
}
