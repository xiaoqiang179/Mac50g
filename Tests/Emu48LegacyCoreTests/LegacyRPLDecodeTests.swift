import Emu48LegacyCore
import XCTest

// Q-series RPL object-to-text decoding, ported from Emu48 Plus STACK.C
// (RPL_GetZInt / RPL_GetBcd / RPL_GetComplex / DOCSTR clipboard branch).
// These tests feed hand-constructed unpacked objects directly into the pure
// C ABI and assert the decoded string and object type.
final class LegacyRPLDecodeTests: XCTestCase {
    private enum Prolog {
        static let doInt: UInt32 = 0x02614
        static let doReal: UInt32 = 0x02933
        static let doComplex: UInt32 = 0x02977
        static let doString: UInt32 = 0x02A2C
        static let doList: UInt32 = 0x02A74
    }

    private func nibbles(_ value: UInt32, count: Int = 5) -> [UInt8] {
        (0..<count).map { UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF }
    }

    private func decode(
        _ object: [UInt8]
    ) -> (HPEmu48LegacyStatus, HPEmu48LegacyRPLObjectType, String) {
        var textBuffer = [CChar](repeating: 0, count: 256)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        let status = object.withUnsafeBufferPointer { buffer in
            textBuffer.withUnsafeMutableBufferPointer { text in
                hpemu48_legacy_rpl_decode_object(
                    buffer.baseAddress, buffer.count, text.baseAddress, text.count, &type)
            }
        }
        let text = textBuffer.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
        return (status, type, text)
    }

    private func assertDecode(
        _ object: [UInt8],
        type: HPEmu48LegacyRPLObjectType,
        text: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let (status, decodedType, decodedText) = decode(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusOK, file: file, line: line)
        XCTAssertEqual(decodedType, type, file: file, line: line)
        XCTAssertEqual(decodedText, text, file: file, line: line)
    }

    func testDecodesPositiveInteger() {
        // 408 -> digits [8,0,4] (LSB first) + sign 0; length field = 5 + 4.
        let object = nibbles(Prolog.doInt) + nibbles(9) + [8, 0, 4, 0]
        assertDecode(object, type: HPEmu48LegacyRPLObjectTypeInteger, text: "408")
    }

    func testDecodesNegativeInteger() {
        // -5 -> digit [5] + sign 9; length field = 5 + 2.
        let object = nibbles(Prolog.doInt) + nibbles(7) + [5, 9]
        assertDecode(object, type: HPEmu48LegacyRPLObjectTypeInteger, text: "-5")
    }

    func testDecodesZeroInteger() {
        // 0 is stored as a single zero nibble without a sign; length field = 6.
        let object = nibbles(Prolog.doInt) + nibbles(6) + [0]
        assertDecode(object, type: HPEmu48LegacyRPLObjectTypeInteger, text: "0")
    }

    func testDecodesRealWithoutFraction() {
        // 12 = 1.2E1: exp 1 (biased), mantissa 12 padded to 12 digits, sign 0.
        let data: [UInt8] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 1, 0]
        assertDecode(
            nibbles(Prolog.doReal) + data,
            type: HPEmu48LegacyRPLObjectTypeReal,
            text: "12"
        )
    }

    func testDecodesRealWithFraction() {
        // 12.5 = 1.25E1.
        let data: [UInt8] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 2, 1, 0]
        assertDecode(
            nibbles(Prolog.doReal) + data,
            type: HPEmu48LegacyRPLObjectTypeReal,
            text: "12.5"
        )
    }

    func testDecodesComplexNumber() {
        let real: [UInt8] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 2, 1, 0]  // 12.5
        let imag: [UInt8] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 9]  // -3
        assertDecode(
            nibbles(Prolog.doComplex) + real + imag,
            type: HPEmu48LegacyRPLObjectTypeComplex,
            text: "(12.5,-3)"
        )
    }

    func testDecodesString() {
        // "AB" -> chars A(0x41), B(0x42) as [low,high] nibbles; length field = 5+4.
        let object = nibbles(Prolog.doString) + nibbles(9) + [1, 4, 2, 4]
        assertDecode(object, type: HPEmu48LegacyRPLObjectTypeString, text: "AB")
    }

    func testUnsupportedObjectClassReturnsEmptyText() {
        // DOLIST is recognised but not decoded here.
        let (status, type, text) = decode(nibbles(Prolog.doList) + [0, 0, 0, 0, 0])
        XCTAssertEqual(status, HPEmu48LegacyStatusOK)
        XCTAssertEqual(type, HPEmu48LegacyRPLObjectTypeUnsupported)
        XCTAssertEqual(text, "")
    }

    func testRejectsInvalidArguments() {
        var textBuffer = [CChar](repeating: 0, count: 16)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        XCTAssertEqual(
            hpemu48_legacy_rpl_decode_object(nil, 0, &textBuffer, 16, &type),
            HPEmu48LegacyStatusInvalidArgument
        )
        var nibble: UInt8 = 0
        XCTAssertEqual(
            hpemu48_legacy_rpl_decode_object(&nibble, 1, nil, 0, &type),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_rpl_decode_object(&nibble, 1, &textBuffer, 16, nil),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testRejectsNibbleAboveFifteen() {
        var object = nibbles(Prolog.doReal) + [UInt8](repeating: 0, count: 16)
        object[3] = 0x10
        let (status, _, _) = decode(object)
        XCTAssertEqual(status, HPEmu48LegacyStatusInvalidArgument)
    }

    func testRejectsTruncatedReal() {
        let (status, _, _) = decode(nibbles(Prolog.doReal))
        XCTAssertEqual(status, HPEmu48LegacyStatusMalformedObject)
    }

    func testRejectsTooSmallBuffer() {
        let data: [UInt8] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 2, 1, 0]
        let object = nibbles(Prolog.doReal) + data
        var textBuffer = [CChar](repeating: 0, count: 2)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        let status = object.withUnsafeBufferPointer { buffer in
            textBuffer.withUnsafeMutableBufferPointer { text in
                hpemu48_legacy_rpl_decode_object(
                    buffer.baseAddress, buffer.count, text.baseAddress, text.count, &type)
            }
        }
        XCTAssertEqual(status, HPEmu48LegacyStatusBufferTooSmall)
    }
}
