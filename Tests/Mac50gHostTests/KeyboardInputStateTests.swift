import XCTest
@testable import Mac50gHost

final class KeyboardInputStateTests: XCTestCase {
    func testLogicalAndKMLAliasesDoNotReleaseEachOther() {
        var state = KeyboardInputState()
        let keys = KeyboardMatrixKey.targets(for: .one)
        XCTAssertEqual(state.change(source: "physical", targets: keys, pressed: true, at: 0).count, 1)
        XCTAssertTrue(state.change(source: "kml/1", targets: .init(keys), pressed: true, at: 0.01).isEmpty)
        XCTAssertTrue(state.change(source: "physical", targets: keys, pressed: false, at: 1).isEmpty)
        XCTAssertEqual(state.heldKeys, keys)
        let release = state.change(source: "kml/1", targets: keys, pressed: false, at: 2)
        XCTAssertEqual(release.count, 1)
        XCTAssertFalse(release[0].pressed)
        XCTAssertTrue(state.heldKeys.isEmpty)
    }

    func testOverlappingKMLMasksRetainSharedBit() {
        var state = KeyboardInputState(minimumHold: 0)
        let a = KeyboardMatrixKey.targets(output: 3, input: 3)
        let b = KeyboardMatrixKey.targets(output: 3, input: 6)
        XCTAssertEqual(state.change(source: "button1", targets: a, pressed: true, at: 0).count, 2)
        XCTAssertEqual(state.change(source: "button2", targets: b, pressed: true, at: 0).count, 1)
        XCTAssertEqual(state.change(source: "button1", targets: a, pressed: false, at: 1).count, 1)
        XCTAssertEqual(state.heldKeys, b)
        XCTAssertEqual(state.cancel().count, 2)
    }

    func testTapCompletionAndCancellationDoNotReleasePhysicalSource() {
        var state = KeyboardInputState()
        let on = KeyboardMatrixKey.targets(for: .on)
        XCTAssertEqual(on, KeyboardMatrixKey.targets(output: 0, input: 0x8000))
        _ = state.change(source: "physical", targets: on, pressed: true, at: 0)
        _ = state.change(source: "tap/1", targets: on, pressed: true, at: 0.01)
        XCTAssertTrue(state.change(source: "tap/1", targets: on, pressed: false, at: 0.1).isEmpty)
        XCTAssertEqual(state.heldKeys, on)
        XCTAssertEqual(state.cancel().count, 1)
        XCTAssertTrue(state.change(source: "physical", targets: on, pressed: false, at: 0.2).isEmpty)
    }

    func testMinimumHoldRepeatAndRepress() {
        var state = KeyboardInputState()
        let key = KeyboardMatrixKey.targets(for: .enter)
        _ = state.change(source: "a", targets: key, pressed: true, at: 0)
        XCTAssertTrue(state.change(source: "a", targets: key, pressed: true, at: 0.01).isEmpty)
        XCTAssertTrue(state.change(source: "a", targets: key, pressed: false, at: 0.02).isEmpty)
        XCTAssertTrue(state.advance(to: 0.049).isEmpty)
        _ = state.change(source: "a", targets: key, pressed: true, at: 0.03)
        XCTAssertTrue(state.advance(to: 0.06).isEmpty)
        XCTAssertEqual(state.change(source: "a", targets: key, pressed: false, at: 0.07).count, 1)
    }

    func testCancelClearsDeferredReleaseBeforeNewGeneration() {
        var state = KeyboardInputState()
        let key = KeyboardMatrixKey.targets(for: .one)
        _ = state.change(source: "old/1", targets: key, pressed: true, at: 0)
        _ = state.change(source: "old/1", targets: key, pressed: false, at: 0.01)
        XCTAssertEqual(state.cancel().count, 1)
        _ = state.change(source: "new/1", targets: key, pressed: true, at: 0.02)
        XCTAssertTrue(state.change(source: "old/1", targets: key, pressed: false, at: 0.03).isEmpty)
        XCTAssertTrue(state.advance(to: 1).isEmpty)
        XCTAssertEqual(state.heldKeys, key)
    }

    func testCancelSourcesReleasesOnlyMatchingSource() {
        var state = KeyboardInputState(minimumHold: 0)
        let user = KeyboardMatrixKey.targets(for: .one)
        let control = KeyboardMatrixKey.targets(for: .leftShift)
        _ = state.change(source: "host/native/one", targets: user, pressed: true, at: 0)
        _ = state.change(source: "host/control/leftShift", targets: control, pressed: true, at: 0)
        let released = state.cancelSources { $0.hasPrefix("host/control/") }
        XCTAssertEqual(released, control.sorted().map { KeyboardMatrixChange(key: $0, pressed: false) })
        XCTAssertEqual(state.heldKeys, user)
    }

    func testInvalidMatrixNeverProducesInput() {
        XCTAssertTrue(KeyboardMatrixKey.targets(output: 9, input: 1).isEmpty)
        XCTAssertTrue(KeyboardMatrixKey.targets(output: 0, input: 256).isEmpty)
        XCTAssertTrue(KeyboardMatrixKey.targets(output: -1, input: 1).isEmpty)
        XCTAssertTrue(KeyboardMatrixKey.targets(output: 0, input: 0).isEmpty)
    }
}
