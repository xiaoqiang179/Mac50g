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
}
