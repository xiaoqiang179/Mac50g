import Emu48LegacyCore
import XCTest

// Q-series RPL object-size validation, ported from Emu48 Plus RPL.C
// RPL_ObjectSize. The pure C ABI reports the nibble count of the first
// complete unpacked object; these tests exercise the exact upstream
// arithmetic for every object class the reference dispatches on.
final class LegacyRPLTests: XCTestCase {
    private enum Prolog {
        static let doInt: UInt32 = 0x02614
        static let doLongReal: UInt32 = 0x0263A
        static let doLongComplex: UInt32 = 0x02660
        static let doMatrix: UInt32 = 0x02686
        static let doFlashPointer: UInt32 = 0x026AC
        static let doAplet: UInt32 = 0x026D5
        static let doMiniFont: UInt32 = 0x026FE
        static let doBinaryInteger: UInt32 = 0x02911
        static let doReal: UInt32 = 0x02933
        static let doLongReal49: UInt32 = 0x02955
        static let doComplex: UInt32 = 0x02977
        static let doLongComplex49: UInt32 = 0x0299D
        static let doCharacter: UInt32 = 0x029BF
        static let doArray: UInt32 = 0x029E8
        static let doLinkedArray: UInt32 = 0x02A0A
        static let doString: UInt32 = 0x02A2C
        static let doHexString: UInt32 = 0x02A4E
        static let doList: UInt32 = 0x02A74
        static let doDirectory: UInt32 = 0x02A96
        static let doSymbolic: UInt32 = 0x02AB8
        static let doUnit: UInt32 = 0x02ADA
        static let doTag: UInt32 = 0x02AFC
        static let doGraphic: UInt32 = 0x02B1E
        static let doLibrary: UInt32 = 0x02B40
        static let doBackup: UInt32 = 0x02B62
        static let doExtension0: UInt32 = 0x02B88
        static let doExtension1: UInt32 = 0x02BAA
        static let doExtension2: UInt32 = 0x02BCC
        static let doExtension3: UInt32 = 0x02BEE
        static let doExtension4: UInt32 = 0x02C10
        static let doProgram: UInt32 = 0x02D9D
        static let doCode: UInt32 = 0x02DCC
        static let doIdentifier: UInt32 = 0x02E48
        static let doLocalName: UInt32 = 0x02E6D
        static let doXLIBName: UInt32 = 0x02E92
        static let semi: UInt32 = 0x0312B
    }

    private func nibbles(_ value: UInt32, count: Int = 5) -> [UInt8] {
        (0..<count).map { UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF }
    }

    private func measure(_ object: [UInt8]) -> (HPEmu48LegacyStatus, Int) {
        var size = 0
        let status = object.withUnsafeBufferPointer {
            hpemu48_legacy_rpl_object_size($0.baseAddress, $0.count, &size)
        }
        return (status, size)
    }

    private func assertObject(
        _ object: [UInt8],
        hasSize expected: Int,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let (status, size) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusOK, file: file, line: line)
        XCTAssertEqual(size, expected, file: file, line: line)
    }

    func testFixedSizeObjectPrologsReportExactLengths() {
        let cases: [(UInt32, Int)] = [
            (Prolog.doFlashPointer, 12),
            (Prolog.doBinaryInteger, 10),
            (Prolog.doReal, 21),
            (Prolog.doLongReal49, 26),
            (Prolog.doComplex, 37),
            (Prolog.doLongComplex49, 47),
            (Prolog.doCharacter, 7),
            (Prolog.doXLIBName, 11)
        ]

        for (prolog, expected) in cases {
            let object = nibbles(prolog) + [UInt8](repeating: 0, count: 47)
            assertObject(object, hasSize: expected)
        }
    }

    func testLengthPrefixedPrologsSumPrologAndPayload() {
        let cases: [UInt32] = [
            Prolog.doInt, Prolog.doAplet, Prolog.doMiniFont,
            Prolog.doArray, Prolog.doLinkedArray, Prolog.doString,
            Prolog.doHexString, Prolog.doGraphic, Prolog.doLibrary,
            Prolog.doBackup, Prolog.doExtension0, Prolog.doExtension2,
            Prolog.doExtension3, Prolog.doExtension4, Prolog.doCode
        ]

        for prolog in cases {
            let payload: [UInt8] = [1, 2, 3, 4, 5, 6, 7]
            let object = nibbles(prolog) + nibbles(UInt32(payload.count)) + payload
            assertObject(object, hasSize: 5 + payload.count)
        }
    }

    func testAccessPointerPrologReportsFifteenNibbles() {
        assertObject(
            nibbles(Prolog.doExtension1) + [UInt8](repeating: 0, count: 10),
            hasSize: 15
        )
    }

    func testLongRealAndLongComplexSumTheirFieldLengths() {
        let realFields: [UInt32] = [8, 6]
        var real = nibbles(Prolog.doLongReal)
        for field in realFields {
            real += nibbles(field)
            real += [UInt8](repeating: 0, count: Int(field) - 5)
        }
        assertObject(real, hasSize: 5 + 8 + 6)

        let complexFields: [UInt32] = [7, 9, 6, 8]
        var complex = nibbles(Prolog.doLongComplex)
        for field in complexFields {
            complex += nibbles(field)
            complex += [UInt8](repeating: 0, count: Int(field) - 5)
        }
        assertObject(complex, hasSize: 5 + 7 + 9 + 6 + 8)
    }

    func testCompoundObjectConsumesChildrenUntilSemi() {
        // DOMATRIX, DOLIST, DOSYMB, DOEXT and DOCOL share the same
        // children-until-SEMI layout for Q-series machines.
        let compoundPrologs: [UInt32] = [
            Prolog.doMatrix, Prolog.doList, Prolog.doSymbolic,
            Prolog.doUnit, Prolog.doProgram
        ]
        for prolog in compoundPrologs {
            let real = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
            let character = nibbles(Prolog.doCharacter) + [0, 0]
            let object = nibbles(prolog) + real + character + nibbles(Prolog.semi)
            assertObject(object, hasSize: 5 + 21 + 7 + 5)
        }
    }

    func testCompoundObjectRecursesThroughNestedChildren() {
        let innerReal = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
        let innerList = nibbles(Prolog.doList) + innerReal + nibbles(Prolog.semi)
        let outerCharacter = nibbles(Prolog.doCharacter) + [0, 0]
        let object = nibbles(Prolog.doList) + innerList + outerCharacter + nibbles(Prolog.semi)
        assertObject(object, hasSize: 5 + (5 + 21 + 5) + 7 + 5)
    }

    func testNameObjectWrapsAChildObject() {
        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
        let object = nibbles(Prolog.doIdentifier) + nibbles(2, count: 2) + [1, 2, 1, 2] + real
        assertObject(object, hasSize: 7 + 4 + 21)
    }

    func testNameObjectAcceptsAnEmptyName() {
        let character = nibbles(Prolog.doCharacter) + [0, 0]
        let object = nibbles(Prolog.doIdentifier) + nibbles(0, count: 2) + character
        assertObject(object, hasSize: 7 + 7)
    }

    func testTagAndLocalNameShareNameWrappingLayout() {
        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
        for prolog in [Prolog.doTag, Prolog.doLocalName] {
            let object = nibbles(prolog) + nibbles(1, count: 2) + [3, 4] + real
            assertObject(object, hasSize: 7 + 2 + 21)
        }
    }

    func testEmptyDirectoryReportsThirteenNibbles() {
        let object = nibbles(Prolog.doDirectory) + [0, 0, 0] + nibbles(0)
        assertObject(object, hasSize: 13)
    }

    func testNonEmptyDirectorySkipsNameAndLinkBeforeChild() {
        // Upstream skips nameLength * 2 + 4 nibbles from the name-length
        // field (which itself is part of that skip), so a 1-character name
        // leaves 4 nibbles between the field and the child object.
        let character = nibbles(Prolog.doCharacter) + [0, 0]
        let object =
            nibbles(Prolog.doDirectory) + [0, 0, 0] + nibbles(5) +
            nibbles(1, count: 2) + [UInt8](repeating: 0, count: 4) + character
        assertObject(object, hasSize: 8 + 5 + 6 + 7)
    }

    func testDirectoryEntryWithEmptyNameSkipsLinkOnly() {
        // An empty name leaves only the 4-nibble link portion beyond the
        // 2-nibble name-length field before the child object.
        let character = nibbles(Prolog.doCharacter) + [0, 0]
        let object =
            nibbles(Prolog.doDirectory) + [0, 0, 0] + nibbles(5) +
            nibbles(0, count: 2) + [UInt8](repeating: 0, count: 2) + character
        assertObject(object, hasSize: 8 + 5 + 4 + 7)
    }

    func testSemiReportsZeroLength() {
        let (status, size) = measure(nibbles(Prolog.semi))
        XCTAssertEqual(status, HPEmu48LegacyStatusOK)
        XCTAssertEqual(size, 0)
    }

    func testUnknownPrologReportsFiveNibblePointer() {
        assertObject(nibbles(0x12345), hasSize: 5)
    }

    func testTrailingNibblesAreIgnoredAfterFirstObject() {
        let character = nibbles(Prolog.doCharacter) + [0, 0]
        let object = character + nibbles(Prolog.doReal)
        assertObject(object, hasSize: 7)
    }

    func testRejectsInvalidArguments() {
        var size = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_object_size(nil, 0, &size),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_object_size(nil, 1, nil),
            HPEmu48LegacyStatusInvalidArgument
        )
        var nibble: UInt8 = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_object_size(&nibble, 0, &size),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testRejectsNibbleValuesAboveFifteen() {
        var object = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
        object[3] = 0x10
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusInvalidArgument)
    }

    func testRejectsTruncatedFixedSizeObject() {
        let (status, _) = measure(nibbles(Prolog.doReal))
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsTruncatedLengthPrefixedObject() {
        let object = nibbles(Prolog.doString) + [1, 0]
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsPayloadLengthBeyondBuffer() {
        let object = nibbles(Prolog.doString) + nibbles(0xFFFFF) + [0]
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsCompoundObjectWithoutTerminator() {
        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
        let object = nibbles(Prolog.doList) + real
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsTruncatedNameObject() {
        let object = nibbles(Prolog.doIdentifier) + nibbles(4, count: 2) + [1, 2]
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsTruncatedDirectory() {
        let object = nibbles(Prolog.doDirectory) + [0, 0, 0, 0]
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsNameObjectWhoseChildIsTruncated() {
        let object = nibbles(Prolog.doIdentifier) + nibbles(1, count: 2) + [3, 4] + nibbles(Prolog.doReal)
        let (status, _) = measure(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    // MARK: - Read-only data-stack access

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    private func configureQSystemRAM() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0, 0x80, 0x7F
            ),
            HPEmu48LegacyStatusOK
        )
    }

    private func writeNibbles(_ values: [UInt8], at address: UInt32) {
        XCTAssertEqual(
            values.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_memory(
                    address, $0.baseAddress, $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
    }

    private func writePointer(_ value: UInt32, at address: UInt32) {
        writeNibbles(nibbles(value), at: address)
    }

    private func pickLevel(
        _ level: UInt32,
        capacity: Int
    ) -> (HPEmu48LegacyStatus, Int, [UInt8]) {
        var buffer = [UInt8](repeating: 0xEE, count: capacity)
        var written = 0
        let status = buffer.withUnsafeMutableBufferPointer {
            hpemu48_legacy_rpl_pick(
                level, $0.baseAddress, $0.count, &written
            )
        }
        return (status, written, buffer)
    }

    func testRPLDepthRequiresROM() {
        hpemu48_legacy_unload_rom()
        var depth: UInt32 = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_depth(&depth),
            HPEmu48LegacyStatusROMNotLoaded
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_depth(nil),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testRPLDepthReflectsStackPointers() {
        configureQSystemRAM()

        // Empty stack: EDITLINE - DSKTOP == 5 -> depth 0.
        writePointer(0x91000, at: 0x806F8) // DSKTOP
        writePointer(0x91005, at: 0x806FD) // EDITLINE
        var depth: UInt32 = 99
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 0)

        // Two entries: EDITLINE - DSKTOP == 15 -> depth 2.
        writePointer(0x9100F, at: 0x806FD)
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 2)
    }

    func testRPLDepthRejectsInconsistentStackPointers() {
        configureQSystemRAM()
        writePointer(0x91000, at: 0x806F8) // DSKTOP
        writePointer(0x90FFF, at: 0x806FD) // EDITLINE < DSKTOP
        var depth: UInt32 = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_depth(&depth),
            HPEmu48LegacyStatusMalformedObject
        )
    }

    func testRPLPickCopiesLevelOneAndTwoObjects() {
        configureQSystemRAM()

        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        let character = nibbles(Prolog.doCharacter) + [3, 4]
        writeNibbles(real, at: 0x90000)      // level-1 object, 21 nibbles
        writeNibbles(character, at: 0x90020) // level-2 object, 7 nibbles

        writePointer(0x91000, at: 0x806F8) // DSKTOP
        writePointer(0x9100F, at: 0x806FD) // EDITLINE -> depth 2
        writePointer(0x90000, at: 0x91000) // level 1 -> real
        writePointer(0x90020, at: 0x91005) // level 2 -> character

        let level1 = pickLevel(1, capacity: 21)
        XCTAssertEqual(level1.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(level1.1, 21)
        XCTAssertEqual(Array(level1.2.prefix(21)), real)

        let level2 = pickLevel(2, capacity: 7)
        XCTAssertEqual(level2.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(level2.1, 7)
        XCTAssertEqual(Array(level2.2.prefix(7)), character)
    }

    func testRPLPickReportsRequiredSizeWhenBufferIsTooSmall() {
        configureQSystemRAM()

        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        writeNibbles(real, at: 0x90000)
        writePointer(0x91000, at: 0x806F8)
        writePointer(0x9100A, at: 0x806FD) // depth 1
        writePointer(0x90000, at: 0x91000)

        let result = pickLevel(1, capacity: 5)
        XCTAssertEqual(result.0, HPEmu48LegacyStatusBufferTooSmall)
        XCTAssertEqual(result.1, 21)
        XCTAssertTrue(result.2.allSatisfy { $0 == 0xEE })
    }

    func testRPLPickValidatesLevelAndArguments() {
        configureQSystemRAM()

        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        writeNibbles(real, at: 0x90000)
        writePointer(0x91000, at: 0x806F8)
        writePointer(0x9100A, at: 0x806FD) // depth 1
        writePointer(0x90000, at: 0x91000)

        var buffer = [UInt8](repeating: 0, count: 21)
        var written = 0
        XCTAssertEqual(
            buffer.withUnsafeMutableBufferPointer {
                hpemu48_legacy_rpl_pick(
                    2, $0.baseAddress, $0.count, &written
                )
            },
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            buffer.withUnsafeMutableBufferPointer {
                hpemu48_legacy_rpl_pick(
                    0, $0.baseAddress, $0.count, &written
                )
            },
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_pick(1, nil, 0, &written),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testRPLPickWalksCompoundObjectInCoreMemory() {
        configureQSystemRAM()

        // A list containing a REAL and a CHAR, terminated by SEMI.
        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 7, count: 16)
        let character = nibbles(Prolog.doCharacter) + [9, 9]
        let list =
            nibbles(Prolog.doList) + real + character + nibbles(Prolog.semi)
        writeNibbles(list, at: 0x90000)
        writePointer(0x91000, at: 0x806F8)
        writePointer(0x9100A, at: 0x806FD) // depth 1
        writePointer(0x90000, at: 0x91000)

        let result = pickLevel(1, capacity: list.count)
        XCTAssertEqual(result.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(result.1, list.count)
        XCTAssertEqual(Array(result.2.prefix(list.count)), list)
    }

    // MARK: - Data-stack write access (RPL_Push / RPL_Replace)

    private func packedValue(at address: UInt32) -> UInt32 {
        var buffer = [UInt8](repeating: 0, count: 5)
        XCTAssertEqual(
            hpemu48_legacy_probe_read_memory(address, &buffer, buffer.count),
            HPEmu48LegacyStatusOK
        )
        return buffer.enumerated().reduce(0) {
            $0 | (UInt32($1.element & 0xF) << ($1.offset * 4))
        }
    }

    private func readNibbles(at address: UInt32, count: Int) -> [UInt8] {
        var buffer = [UInt8](repeating: 0, count: count)
        XCTAssertEqual(
            hpemu48_legacy_probe_read_memory(address, &buffer, count),
            HPEmu48LegacyStatusOK
        )
        return buffer
    }

    /// Writes the Q-series system pointers for a stack with the given depth.
    private func configureStackMemory(
        depth: UInt32,
        tempTop: UInt32 = 0x81000,
        returnStackTop: UInt32 = 0x81000,
        dataStackTop: UInt32 = 0x91000,
        availableMemory: UInt32 = 0x400
    ) {
        writePointer(tempTop, at: 0x806EE)         // TEMPTOP
        writePointer(returnStackTop, at: 0x806F3)  // RSKTOP
        writePointer(dataStackTop, at: 0x806F8)    // DSKTOP
        writePointer(
            dataStackTop + (depth + 1) * 5,
            at: 0x806FD                            // EDITLINE
        )
        writePointer(availableMemory, at: 0x80E9B) // AVMEM
    }

    private func pushObject(
        _ object: [UInt8],
        level: UInt32
    ) -> HPEmu48LegacyStatus {
        object.withUnsafeBufferPointer {
            hpemu48_legacy_rpl_push(level, $0.baseAddress, $0.count)
        }
    }

    private func replaceObject(
        _ object: [UInt8],
        level: UInt32
    ) -> HPEmu48LegacyStatus {
        object.withUnsafeBufferPointer {
            hpemu48_legacy_rpl_replace(level, $0.baseAddress, $0.count)
        }
    }

    func testRPLPushAtLevelOneShiftsExistingEntries() {
        configureQSystemRAM()
        configureStackMemory(depth: 1)

        let character = nibbles(Prolog.doCharacter) + [3, 4]
        writeNibbles(character, at: 0x80000)
        writePointer(0x80000, at: 0x91000)

        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        XCTAssertEqual(pushObject(real, level: 1), HPEmu48LegacyStatusOK)

        var depth: UInt32 = 0
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 2)

        let level1 = pickLevel(1, capacity: 21)
        XCTAssertEqual(level1.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(Array(level1.2.prefix(21)), real)

        let level2 = pickLevel(2, capacity: 7)
        XCTAssertEqual(level2.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(Array(level2.2.prefix(7)), character)

        // The new object starts at TEMPTOP + 1 and carries the upstream
        // allocation-size trailer (object size + 6).
        let base = packedValue(at: 0x90FFB)
        XCTAssertEqual(base, 0x81001)
        XCTAssertEqual(readNibbles(at: base, count: 21), real)
        XCTAssertEqual(packedValue(at: base + 21), 27)
        XCTAssertEqual(
            packedValue(at: 0x80E9B),
            (0x91000 - 0x81000 - 27) / 5 - 1
        )
    }

    func testRPLPushAtLevelTwoKeepsExistingTop() {
        configureQSystemRAM()
        configureStackMemory(depth: 1)

        let character = nibbles(Prolog.doCharacter) + [3, 4]
        writeNibbles(character, at: 0x80000)
        writePointer(0x80000, at: 0x91000)

        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        XCTAssertEqual(pushObject(real, level: 2), HPEmu48LegacyStatusOK)

        var depth: UInt32 = 0
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 2)

        let level1 = pickLevel(1, capacity: 7)
        XCTAssertEqual(level1.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(Array(level1.2.prefix(7)), character)

        let level2 = pickLevel(2, capacity: 21)
        XCTAssertEqual(level2.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(Array(level2.2.prefix(21)), real)
    }

    func testRPLReplaceRewritesSelectedLevelOnly() {
        configureQSystemRAM()
        configureStackMemory(depth: 2)

        let character = nibbles(Prolog.doCharacter) + [3, 4]
        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        writeNibbles(character, at: 0x80000)
        writeNibbles(real, at: 0x80020)
        writePointer(0x80000, at: 0x91000) // level 1 -> character
        writePointer(0x80020, at: 0x91005) // level 2 -> real

        // The 5-nibble length field includes itself: 5 + 3 payload nibbles.
        let replacement = nibbles(Prolog.doString) + nibbles(8) + [1, 2, 3]
        XCTAssertEqual(
            replaceObject(replacement, level: 1),
            HPEmu48LegacyStatusOK
        )

        var depth: UInt32 = 0
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 2)

        let level1 = pickLevel(1, capacity: replacement.count)
        XCTAssertEqual(level1.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(Array(level1.2.prefix(replacement.count)), replacement)

        let level2 = pickLevel(2, capacity: 21)
        XCTAssertEqual(level2.0, HPEmu48LegacyStatusOK)
        XCTAssertEqual(Array(level2.2.prefix(21)), real)
    }

    func testRPLPushAndReplaceValidateArgumentsAndROM() {
        let object = nibbles(Prolog.doCharacter) + [1, 2]

        hpemu48_legacy_unload_rom()
        XCTAssertEqual(pushObject(object, level: 1), HPEmu48LegacyStatusROMNotLoaded)
        XCTAssertEqual(
            replaceObject(object, level: 1),
            HPEmu48LegacyStatusROMNotLoaded
        )

        configureQSystemRAM()
        configureStackMemory(depth: 1)
        XCTAssertEqual(
            pushObject(object, level: 0),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            pushObject(object, level: 3),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            replaceObject(object, level: 0),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            replaceObject(object, level: 2),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_push(1, nil, 0),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_replace(1, nil, 0),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testRPLPushAndReplaceRejectMalformedObjectsWithoutChangingStack() {
        configureQSystemRAM()
        configureStackMemory(depth: 1)
        writePointer(0x80000, at: 0x91000)

        let stackTopBefore = packedValue(at: 0x806F8)
        let tempTopBefore = packedValue(at: 0x806EE)
        let returnStackTopBefore = packedValue(at: 0x806F3)

        XCTAssertEqual(
            pushObject(nibbles(Prolog.doReal), level: 1),
            HPEmu48LegacyStatusMalformedObject
        )
        XCTAssertEqual(
            pushObject(nibbles(Prolog.semi), level: 1),
            HPEmu48LegacyStatusMalformedObject
        )
        XCTAssertEqual(
            replaceObject(nibbles(Prolog.semi), level: 1),
            HPEmu48LegacyStatusMalformedObject
        )

        XCTAssertEqual(packedValue(at: 0x806F8), stackTopBefore)
        XCTAssertEqual(packedValue(at: 0x806EE), tempTopBefore)
        XCTAssertEqual(packedValue(at: 0x806F3), returnStackTopBefore)
    }

    func testRPLPushReportsOutOfMemoryWithoutChangingStack() {
        configureQSystemRAM()
        configureStackMemory(
            depth: 1,
            returnStackTop: 0x91000 - 10
        )
        writePointer(0x80000, at: 0x91000)

        let real = nibbles(Prolog.doReal) + [UInt8](repeating: 1, count: 16)
        let stackTopBefore = packedValue(at: 0x806F8)
        let tempTopBefore = packedValue(at: 0x806EE)
        let returnStackTopBefore = packedValue(at: 0x806F3)
        let availableBefore = packedValue(at: 0x80E9B)

        XCTAssertEqual(
            pushObject(real, level: 1),
            HPEmu48LegacyStatusOutOfMemory
        )

        XCTAssertEqual(packedValue(at: 0x806F8), stackTopBefore)
        XCTAssertEqual(packedValue(at: 0x806EE), tempTopBefore)
        XCTAssertEqual(packedValue(at: 0x806F3), returnStackTopBefore)
        XCTAssertEqual(packedValue(at: 0x80E9B), availableBefore)
    }
}
