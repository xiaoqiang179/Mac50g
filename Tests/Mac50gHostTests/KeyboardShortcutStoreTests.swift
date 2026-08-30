import Foundation
import XCTest
@testable import Mac50gHost

final class KeyboardShortcutStoreTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUpWithError() throws {
        suiteName = "Mac50g.KeyboardShortcutStoreTests.\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        suiteName = nil
    }

    func testAbsentConfigurationFollowsInterfaceWithoutWritingDefaults() {
        let result = KeyboardShortcutStore(defaults: defaults).load()
        XCTAssertEqual(result.configuration, .defaults(mode: .followInterface))
        XCTAssertNil(result.warning)
        XCTAssertNil(defaults.object(forKey: "KeyboardShortcuts"))
    }

    func testCustomizedConfigurationSurvivesNewStoreAndDefaultsInstance() throws {
        let config = try KeyboardShortcutConfiguration.defaults(mode: .custom)
            .setting(stroke: HostKeyStroke(keyCode: 0, modifiers: [.control, .option]), target: .alpha)
        try KeyboardShortcutStore(defaults: defaults).save(config)
        let secondDefaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        let result = KeyboardShortcutStore(defaults: secondDefaults).load()
        XCTAssertEqual(result.configuration, config)
        XCTAssertNil(result.warning)
    }

    func testEmptyCustomTableAndFollowModePreserveBindings() throws {
        let store = KeyboardShortcutStore(defaults: defaults)
        let empty = KeyboardShortcutConfiguration(mode: .custom)
        try store.save(empty)
        XCTAssertEqual(store.load().configuration, empty)
        var changed = try empty.setting(stroke: HostKeyStroke(keyCode: 0), target: .leftShift)
        changed.mode = .followInterface
        try store.save(changed)
        XCTAssertEqual(store.load().configuration, changed)
        changed.mode = .custom
        try store.save(changed)
        XCTAssertEqual(store.load().configuration, changed)
    }

    func testDeletedDefaultsStayDeletedAfterReload() throws {
        let config = KeyboardShortcutConfiguration.defaults(mode: .custom)
        let binding = try XCTUnwrap(config.bindings.first { $0.stroke == HostKeyStroke(keyCode: 18) })
        let modified = config.removing(bindingID: binding.id)
        let store = KeyboardShortcutStore(defaults: defaults)
        try store.save(modified)
        let loaded = store.load().configuration
        XCTAssertEqual(loaded, modified)
        XCTAssertNil(try ShortcutResolver(configuration: loaded).target(for: binding.stroke))
    }

    func testCorruptFutureAndInvalidConfigurationsAreRetainedUnchanged() throws {
        var future = KeyboardShortcutConfiguration.defaults(mode: .custom)
        future.schemaVersion = 2
        var badModel = future
        badModel.schemaVersion = 1
        badModel.modelID = "unknown"
        var duplicate = KeyboardShortcutConfiguration.defaults(mode: .custom)
        duplicate.bindings.append(duplicate.bindings[0])
        let fixtures = try [
            Data("not JSON".utf8),
            Data("{}".utf8),
            JSONEncoder().encode(future),
            JSONEncoder().encode(badModel),
            JSONEncoder().encode(duplicate)
        ]
        for fixture in fixtures {
            defaults.set(fixture, forKey: "KeyboardShortcuts")
            let result = KeyboardShortcutStore(defaults: defaults).load()
            XCTAssertEqual(result.configuration, .defaults(mode: .followInterface))
            XCTAssertNotNil(result.warning)
            XCTAssertEqual(defaults.data(forKey: "KeyboardShortcuts"), fixture)
        }
    }

    func testWrongPreferenceTypeIsRetainedAndReported() {
        defaults.set("legacy-or-invalid", forKey: "KeyboardShortcuts")
        let result = KeyboardShortcutStore(defaults: defaults).load()
        XCTAssertEqual(result.configuration.mode, .followInterface)
        XCTAssertNotNil(result.warning)
        XCTAssertEqual(defaults.string(forKey: "KeyboardShortcuts"), "legacy-or-invalid")
    }

    func testFailedSaveDoesNotReplaceOldDataOrMode() throws {
        let store = KeyboardShortcutStore(defaults: defaults)
        let previous = try KeyboardShortcutConfiguration(mode: .custom)
            .setting(stroke: HostKeyStroke(keyCode: 0), target: .rightShift)
        try store.save(previous)
        let previousData = try XCTUnwrap(defaults.data(forKey: "KeyboardShortcuts"))
        var invalid = previous
        invalid.mode = .followInterface
        invalid.bindings[0].stroke = HostKeyStroke(keyCode: 55)
        XCTAssertThrowsError(try store.save(invalid))
        XCTAssertEqual(defaults.data(forKey: "KeyboardShortcuts"), previousData)
        XCTAssertEqual(store.load().configuration, previous)
    }

    func testOversizedDataIsRejectedBeforeReadAndBeforeWrite() throws {
        let store = KeyboardShortcutStore(defaults: defaults)
        let largeData = Data(repeating: 32, count: KeyboardShortcutStore.maximumDataSize + 1)
        defaults.set(largeData, forKey: "KeyboardShortcuts")
        XCTAssertNotNil(store.load().warning)
        XCTAssertEqual(defaults.data(forKey: "KeyboardShortcuts"), largeData)

        let original = KeyboardShortcutConfiguration(mode: .custom)
        try store.save(original)
        let originalData = defaults.data(forKey: "KeyboardShortcuts")
        let largeConfig = KeyboardShortcutConfiguration(mode: .followInterface, bindings: [
            ShortcutBinding(id: String(repeating: "x", count: KeyboardShortcutStore.maximumDataSize),
                            stroke: HostKeyStroke(keyCode: 0), target: .alpha)
        ])
        XCTAssertThrowsError(try store.save(largeConfig)) { error in
            guard case .dataTooLarge = error as? KeyboardShortcutStore.StoreError else {
                return XCTFail("Expected data size rejection: \(error)")
            }
        }
        XCTAssertEqual(defaults.data(forKey: "KeyboardShortcuts"), originalData)
        XCTAssertEqual(store.load().configuration, original)
    }

    func testBindingCountLimitRejectsReadAndWriteWithoutChangingData() throws {
        let keyCodes = (UInt16(0)...126).filter(HostKeyStroke.isSupportedKeyCode)
        let bindings = (0...KeyboardShortcutStore.maximumBindingCount).map { index in
            ShortcutBinding(id: "binding-\(index)",
                            stroke: HostKeyStroke(keyCode: keyCodes[index % keyCodes.count],
                                                  modifiers: HostKeyModifiers(rawValue: UInt8(index / keyCodes.count))),
                            target: .alpha)
        }
        let oversized = KeyboardShortcutConfiguration(mode: .custom, bindings: bindings)
        let store = KeyboardShortcutStore(defaults: defaults)
        let original = KeyboardShortcutConfiguration(mode: .custom)
        try store.save(original)
        let originalData = defaults.data(forKey: "KeyboardShortcuts")
        XCTAssertThrowsError(try store.save(oversized)) { error in
            XCTAssertEqual(error as? KeyboardShortcutStore.StoreError,
                           .tooManyBindings(KeyboardShortcutStore.maximumBindingCount + 1))
        }
        XCTAssertEqual(defaults.data(forKey: "KeyboardShortcuts"), originalData)
        let oversizedData = try JSONEncoder().encode(oversized)
        defaults.set(oversizedData, forKey: "KeyboardShortcuts")
        XCTAssertNotNil(store.load().warning)
        XCTAssertEqual(defaults.data(forKey: "KeyboardShortcuts"), oversizedData)

        let limit = KeyboardShortcutConfiguration(mode: .custom, bindings: Array(bindings.dropLast()))
        try store.save(limit)
        XCTAssertEqual(store.load().configuration, limit)
    }

    func testCustomStorageKeyAndSortedJSONEncodingAreStable() throws {
        let store = KeyboardShortcutStore(defaults: defaults, key: "isolated")
        let config = KeyboardShortcutConfiguration.defaults(mode: .custom)
        try store.save(config)
        let firstData = try XCTUnwrap(defaults.data(forKey: "isolated"))
        try store.save(config)
        XCTAssertEqual(defaults.data(forKey: "isolated"), firstData)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        XCTAssertEqual(firstData, try encoder.encode(config))
        XCTAssertNil(defaults.object(forKey: "KeyboardShortcuts"))
        XCTAssertEqual(store.load().configuration, config)
    }
}
