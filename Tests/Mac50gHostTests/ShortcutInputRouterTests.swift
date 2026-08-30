import XCTest
@testable import Mac50gHost

final class ShortcutInputRouterTests: XCTestCase {
    func testReleaseUsesOriginalTargetAfterModifierAndConfigurationChanges() throws {
        var router = ShortcutInputRouter()
        let before = try ShortcutResolver(configuration: .defaults(mode: .custom))
        let down = router.keyDown(.init(keyCode: 28, modifiers: .shift), resolver: before)
        XCTAssertEqual(down.first?.key, .multiply)
        XCTAssertTrue(router.modifiersChanged([]).isEmpty)
        let changed = try KeyboardShortcutConfiguration.defaults(mode: .custom)
            .setting(stroke: .init(keyCode: 28, modifiers: .shift), target: .alpha, replacingConflict: true)
        let after = try ShortcutResolver(configuration: changed)
        XCTAssertTrue(router.keyDown(.init(keyCode: 28), resolver: after).isEmpty)
        let up = router.keyUp(keyCode: 28)
        XCTAssertEqual(up.first?.key, .multiply)
        XCTAssertEqual(up.first?.source, down.first?.source)
        XCTAssertFalse(up[0].pressed)
    }

    func testRepeatAndCancelledPressAreNotReplayed() throws {
        var router = ShortcutInputRouter()
        let resolver = try ShortcutResolver(configuration: .defaults(mode: .custom))
        let old = router.keyDown(.init(keyCode: 18), resolver: resolver)
        XCTAssertTrue(router.keyDown(.init(keyCode: 18), isRepeat: true, resolver: resolver).isEmpty)
        XCTAssertEqual(router.cancel().first?.source, old.first?.source)
        XCTAssertTrue(router.keyUp(keyCode: 18).isEmpty)
        XCTAssertTrue(router.keyDown(.init(keyCode: 18), isRepeat: true, resolver: resolver).isEmpty)
        let new = router.keyDown(.init(keyCode: 18), resolver: resolver)
        XCTAssertNotEqual(new.first?.source, old.first?.source)
    }

    func testCommandReleaseIsIdempotentAndKeepsOtherKeys() throws {
        var router = ShortcutInputRouter()
        let configuration = try KeyboardShortcutConfiguration.defaults(mode: .custom)
            .setting(stroke: .init(keyCode: 40, modifiers: .command), target: .alpha)
        let resolver = try ShortcutResolver(configuration: configuration)
        _ = router.keyDown(.init(keyCode: 18), resolver: resolver)
        _ = router.keyDown(.init(keyCode: 40, modifiers: .command), resolver: resolver)
        XCTAssertTrue(router.modifiersChanged([.command]).isEmpty) // Other Command still held.
        XCTAssertEqual(router.modifiersChanged([]).map(\.key), [.alpha])
        XCTAssertTrue(router.keyUp(keyCode: 40).isEmpty)
        XCTAssertEqual(router.activeKeys, [.one])
    }

    func testAliasesHaveIndependentTokensAndDeletedBindingsDoNothing() throws {
        var router = ShortcutInputRouter()
        let configuration = KeyboardShortcutConfiguration.defaults(mode: .custom)
        let resolver = try ShortcutResolver(configuration: configuration)
        let a = router.keyDown(.init(keyCode: 18), resolver: resolver)
        let b = router.keyDown(.init(keyCode: 83), resolver: resolver)
        XCTAssertNotEqual(a.first?.source, b.first?.source)
        _ = router.keyUp(keyCode: 18)
        XCTAssertEqual(router.activeKeys, [.one])
        let empty = try ShortcutResolver(configuration: .init(mode: .custom))
        XCTAssertTrue(router.keyDown(.init(keyCode: 18), resolver: empty).isEmpty)
    }
}
