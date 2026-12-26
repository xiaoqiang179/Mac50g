import Foundation
import XCTest
@testable import Mac50gHost

final class KeyboardShortcutsTests: XCTestCase {
    func testAll51TargetsPreserveNamesAndVerifiedMatrix() throws {
        let rows: [[HP50gKey?]] = [
            [.enter, .add, .subtract, .multiply, .divide, .tangent, .backspace, .next],
            [.space, .three, .six, .nine, .reciprocal, .cosine, .symbolic, .store],
            [.decimal, .two, .five, .eight, .variable, .sine, .quote, .variables],
            [.zero, .one, .four, .seven, .negate, .squareRoot, .evaluate, .toolbox],
            [nil, nil, nil, nil, .exponent, .power, .history, .mode],
            [.soft1, .soft2, .soft3, .soft4, .soft5, .soft6, nil, .apps],
            [.right, .down, .left, .up],
            [nil, .rightShift, .leftShift, .alpha]
        ]
        var verified: Set<HP50gKey> = [.on]
        for (row, keys) in rows.enumerated() {
            for (column, key) in keys.enumerated() {
                guard let key else { continue }
                XCTAssertEqual(key.matrixBinding?.row, UInt8(row), key.rawValue)
                XCTAssertEqual(key.matrixBinding?.mask, UInt16(1) << column, key.rawValue)
                // Compare an independent key table to catch swapped names or mapping errors a coordinate set would miss.
                let targets = KeyboardMatrixKey.targets(for: key)
                XCTAssertEqual(targets.count, 1, key.rawValue)
                let target = try XCTUnwrap(targets.first)
                XCTAssertFalse(target.isON, key.rawValue)
                XCTAssertEqual(target.row, UInt8(row), key.rawValue)
                XCTAssertEqual(target.mask, UInt16(1) << column, key.rawValue)
                XCTAssertTrue(verified.insert(key).inserted)
            }
        }
        XCTAssertEqual(HP50gKey.allCases.count, 51)
        XCTAssertEqual(verified, Set(HP50gKey.allCases))
        XCTAssertNil(HP50gKey.on.matrixBinding)
        let wake = KeyboardMatrixKey.targets(for: .on)
        XCTAssertEqual(wake.count, 1)
        XCTAssertTrue(try XCTUnwrap(wake.first).isON)
        for key in HP50gKey.allCases {
            let data = try JSONEncoder().encode(key)
            XCTAssertEqual(String(data: data, encoding: .utf8), "\"\(key.rawValue)\"")
            XCTAssertEqual(try JSONDecoder().decode(HP50gKey.self, from: data), key)
        }
        XCTAssertEqual(HP50gKey.debugKey(named: "LEFT-SHIFT"), .leftShift)
    }

    func testDefaultsExactlyPreservePlainKeysAndExplicitShiftAliases() throws {
        let defaults = KeyboardShortcutConfiguration.defaults(mode: .custom)
        let resolver = try ShortcutResolver(configuration: defaults)
        let expected: [UInt16: HP50gKey] = [
            122: .soft1, 120: .soft2, 99: .soft3, 118: .soft4, 96: .soft5, 97: .soft6,
            29: .zero, 82: .zero, 18: .one, 83: .one, 19: .two, 84: .two,
            20: .three, 85: .three, 21: .four, 86: .four, 23: .five, 87: .five,
            22: .six, 88: .six, 26: .seven, 89: .seven, 28: .eight, 91: .eight,
            25: .nine, 92: .nine, 47: .decimal, 65: .decimal, 36: .enter, 76: .enter,
            24: .add, 69: .add, 27: .subtract, 78: .subtract, 67: .multiply,
            44: .divide, 75: .divide, 48: .next, 49: .space, 51: .backspace,
            53: .on, 123: .left, 124: .right, 125: .down, 126: .up
        ]
        XCTAssertEqual(defaults.bindings.count, expected.count + 2)
        for keyCode in UInt16(0)...UInt16(126) {
            XCTAssertEqual(resolver.target(for: HostKeyStroke(keyCode: keyCode)), expected[keyCode])
        }
        XCTAssertEqual(resolver.target(for: HostKeyStroke(keyCode: 28, modifiers: .shift)), .multiply)
        XCTAssertEqual(resolver.target(for: HostKeyStroke(keyCode: 24, modifiers: .shift)), .add)
        XCTAssertNil(resolver.target(for: HostKeyStroke(keyCode: 28, modifiers: [.shift, .option])))
        XCTAssertNil(resolver.target(for: HostKeyStroke(keyCode: 18, modifiers: .command)))
        XCTAssertEqual(defaults, .defaults(mode: .custom))
    }

    func testEveryTargetCanBeBoundAndHasMultipleBindings() throws {
        let keyCodes = (UInt16(0)...126).filter(HostKeyStroke.isSupportedKeyCode)
        var config = KeyboardShortcutConfiguration(mode: .custom)
        for (key, keyCode) in zip(HP50gKey.allCases, keyCodes) {
            config = try config.setting(stroke: HostKeyStroke(keyCode: keyCode), target: key)
            config = try config.setting(stroke: HostKeyStroke(keyCode: keyCode, modifiers: .option), target: key)
        }
        let resolver = try ShortcutResolver(configuration: config)
        XCTAssertEqual(config.bindings.count, 102)
        for binding in config.bindings {
            XCTAssertEqual(resolver.target(for: binding.stroke), binding.target)
        }
    }

    func testConflictRequiresExplicitReplacementAndKeepsStableID() throws {
        let original = KeyboardShortcutConfiguration.defaults(mode: .custom)
        let stroke = HostKeyStroke(keyCode: 18)
        XCTAssertThrowsError(try original.setting(stroke: stroke, target: .alpha)) { error in
            XCTAssertEqual(error as? KeyboardShortcutError, .conflict(stroke: stroke, existingTarget: .one))
        }
        let changed = try original.setting(stroke: stroke, target: .alpha, replacingConflict: true)
        let old = try XCTUnwrap(original.bindings.first { $0.stroke == stroke })
        let new = try XCTUnwrap(changed.bindings.first { $0.stroke == stroke })
        XCTAssertEqual(old.id, new.id)
        XCTAssertEqual(new.target, .alpha)
        XCTAssertEqual(try changed.setting(stroke: stroke, target: .alpha), changed)
        XCTAssertEqual(try ShortcutResolver(configuration: original).target(for: stroke), .one)
    }

    func testDeletingDefaultAndEmptyConfigurationNeverFallBack() throws {
        let original = KeyboardShortcutConfiguration.defaults(mode: .custom)
        let binding = try XCTUnwrap(original.bindings.first { $0.stroke == HostKeyStroke(keyCode: 18) })
        let changed = original.removing(bindingID: binding.id)
        let resolver = try ShortcutResolver(configuration: changed)
        XCTAssertNil(resolver.target(for: binding.stroke))
        XCTAssertEqual(resolver.target(for: HostKeyStroke(keyCode: 83)), .one)
        let empty = KeyboardShortcutConfiguration(mode: .custom)
        XCTAssertNil(try ShortcutResolver(configuration: empty).target(for: binding.stroke))
        XCTAssertEqual(try roundTrip(empty), empty)
    }

    func testRestoringOneTargetPreservesOtherTargetsAndDetectsConflict() throws {
        let stroke = HostKeyStroke(keyCode: 18)
        var changed = try KeyboardShortcutConfiguration.defaults(mode: .custom)
            .setting(stroke: stroke, target: .alpha, replacingConflict: true)
        changed = try changed.setting(stroke: HostKeyStroke(keyCode: 0), target: .one)
        XCTAssertThrowsError(try changed.restoringDefaults(for: .one))
        let restored = try changed.restoringDefaults(for: .one, replacingConflicts: true)
        let resolver = try ShortcutResolver(configuration: restored)
        XCTAssertEqual(resolver.target(for: stroke), .one)
        XCTAssertEqual(resolver.target(for: HostKeyStroke(keyCode: 83)), .one)
        XCTAssertNil(resolver.target(for: HostKeyStroke(keyCode: 0)))
        XCTAssertEqual(restored.bindings.filter { $0.target == .two }, changed.bindings.filter { $0.target == .two })
        XCTAssertEqual(restored.mode, .custom)
    }

    func testRestoringTargetWithNoDefaultsUnbindsIt() throws {
        let custom = try KeyboardShortcutConfiguration.defaults(mode: .custom)
            .setting(stroke: HostKeyStroke(keyCode: 0), target: .alpha)
        let restored = try custom.restoringDefaults(for: .alpha)
        XCTAssertFalse(restored.bindings.contains { $0.target == .alpha })
        XCTAssertEqual(restored, .defaults(mode: .custom))
    }

    func testRestoringAllDefaultsRequiresConflictConfirmation() throws {
        let custom = try KeyboardShortcutConfiguration.defaults(mode: .custom)
            .setting(stroke: HostKeyStroke(keyCode: 18), target: .alpha, replacingConflict: true)
        XCTAssertThrowsError(try custom.restoringDefaults())
        XCTAssertEqual(try custom.restoringDefaults(replacingConflicts: true), .defaults(mode: .custom))
    }

    func testCommandAllowedUnlessReservedAndUsesPortableModifierBits() throws {
        let stroke = HostKeyStroke(keyCode: 40, modifiers: [.control, .option, .command])
        let config = try KeyboardShortcutConfiguration(mode: .custom).setting(stroke: stroke, target: .alpha)
        XCTAssertEqual(try ShortcutResolver(configuration: config).target(for: stroke), .alpha)
        XCTAssertThrowsError(try ShortcutResolver(configuration: config, reserved: [stroke])) { error in
            XCTAssertEqual(error as? KeyboardShortcutError, .reservedStroke(stroke))
        }
        let data = try JSONEncoder().encode(HostKeyModifiers.supported)
        XCTAssertEqual(String(data: data, encoding: .utf8), "15")
        XCTAssertEqual(try roundTrip(config), config)
    }

    func testRejectsVersionsModelsDuplicateIDsStrokesAndInvalidInputs() throws {
        let stroke = HostKeyStroke(keyCode: 0)
        let binding = ShortcutBinding(id: "one", stroke: stroke, target: .alpha)
        let invalid = [
            KeyboardShortcutConfiguration(schemaVersion: 2),
            KeyboardShortcutConfiguration(modelID: "hp48"),
            KeyboardShortcutConfiguration(defaultRevision: 2),
            KeyboardShortcutConfiguration(bindings: [binding, binding]),
            KeyboardShortcutConfiguration(bindings: [binding, ShortcutBinding(id: "two", stroke: stroke, target: .one)]),
            KeyboardShortcutConfiguration(bindings: [binding, ShortcutBinding(id: "one", stroke: HostKeyStroke(keyCode: 1), target: .one)]),
            KeyboardShortcutConfiguration(bindings: [ShortcutBinding(id: " ", stroke: stroke, target: .one)]),
            KeyboardShortcutConfiguration(bindings: [ShortcutBinding(stroke: HostKeyStroke(keyCode: 127), target: .one)]),
            KeyboardShortcutConfiguration(bindings: [ShortcutBinding(stroke: HostKeyStroke(keyCode: 0, modifiers: HostKeyModifiers(rawValue: 16)), target: .one)])
        ]
        for config in invalid {
            XCTAssertThrowsError(try ShortcutResolver(configuration: config))
            XCTAssertThrowsError(try roundTrip(config))
        }
        for keyCode: UInt16 in [54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 72, 73, 74, 127, 65535] {
            XCTAssertThrowsError(try KeyboardShortcutConfiguration().setting(stroke: HostKeyStroke(keyCode: keyCode), target: .alpha))
        }
        for keyCode: UInt16 in [10, 90, 93, 94, 95, 102, 104, 122, 126] {
            XCTAssertTrue(HostKeyStroke.isSupportedKeyCode(keyCode))
        }
    }

    func testRejectsUnknownTargetOrModeInPersistedJSON() throws {
        let config = KeyboardShortcutConfiguration(mode: .custom, bindings: [
            ShortcutBinding(stroke: HostKeyStroke(keyCode: 0), target: .alpha)
        ])
        let json = try XCTUnwrap(String(data: JSONEncoder().encode(config), encoding: .utf8))
        for invalid in [json.replacingOccurrences(of: "\"alpha\"", with: "\"unknown\""),
                        json.replacingOccurrences(of: "\"custom\"", with: "\"unknown\"")] {
            XCTAssertThrowsError(try JSONDecoder().decode(KeyboardShortcutConfiguration.self, from: Data(invalid.utf8)))
        }
    }

    private func roundTrip(_ config: KeyboardShortcutConfiguration) throws -> KeyboardShortcutConfiguration {
        try JSONDecoder().decode(KeyboardShortcutConfiguration.self, from: JSONEncoder().encode(config))
    }
}
