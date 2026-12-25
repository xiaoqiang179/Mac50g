import XCTest
@testable import Mac50gHost

final class KeyboardInputPipelineTests: XCTestCase {
    func testSnapshotChecksPhysicalKeysIncludingDeferredRelease() {
        var pipeline = KeyboardInputPipeline()
        XCTAssertFalse(pipeline.hasActiveInput)
        _ = pipeline.process([.change(source: "physical", targets: targets(.one), pressed: true)], at: 0)
        XCTAssertTrue(pipeline.hasActiveInput)
        XCTAssertFalse(pipeline.hasPendingTaps)
        _ = pipeline.process([.change(source: "physical", targets: targets(.one), pressed: false)], at: 0.01)
        XCTAssertTrue(pipeline.hasActiveInput)
        _ = pipeline.process([], at: 0.06)
        XCTAssertFalse(pipeline.hasActiveInput)
        _ = pipeline.process([.tap(tap(1, .one)), .tap(tap(2, .two))], at: 0.07)
        XCTAssertTrue(pipeline.hasActiveInput)
        _ = pipeline.process([.cancelControl], at: 0.08)
        XCTAssertFalse(pipeline.hasActiveInput)
    }
    func testUnappliedONBeforeCancelNeverProducesPress() {
        var pipeline = KeyboardInputPipeline()
        let output = pipeline.process([
            .change(source: "physical/on", targets: targets(.on), pressed: true),
            .tap(tap(1, .one)),
            .cancel
        ], at: 0)

        XCTAssertTrue(output.changes.isEmpty)
        XCTAssertEqual(output.tapResults, [1: false])
        XCTAssertTrue(pipeline.process([], at: 1).changes.isEmpty)
    }

    func testLastCancelDiscardsPrefixAndStartsOnlySuffix() {
        var pipeline = KeyboardInputPipeline()
        let output = pipeline.process([
            .tap(tap(1, .on)),
            .cancel,
            .change(source: "old", targets: targets(.one), pressed: true),
            .tap(tap(2, .two)),
            .cancel,
            .change(source: "new", targets: targets(.three), pressed: true),
            .tap(tap(3, .three))
        ], at: 0)

        XCTAssertEqual(output.changes, edges(.three, pressed: true))
        XCTAssertEqual(output.tapResults, [1: false, 2: false])
        let completion = pipeline.process([], at: 0.1)
        XCTAssertTrue(completion.changes.isEmpty)
        XCTAssertEqual(completion.tapResults, [3: true])
        let release = pipeline.process([
            .change(source: "new", targets: targets(.three), pressed: false)
        ], at: 0.2)
        XCTAssertEqual(release.changes, edges(.three, pressed: false))
    }

    func testTapCompletionPreservesPhysicalSourceAndInternalNamespace() {
        var pipeline = KeyboardInputPipeline()
        let initial = pipeline.process([
            .change(source: "tap/1", targets: targets(.on), pressed: true),
            .tap(tap(1, .on))
        ], at: 0)
        XCTAssertEqual(initial.changes, edges(.on, pressed: true))

        let completion = pipeline.process([], at: 0.05)
        XCTAssertEqual(completion.tapResults, [1: true])
        XCTAssertTrue(completion.changes.isEmpty)
        let release = pipeline.process([
            .change(source: "tap/1", targets: targets(.on), pressed: false)
        ], at: 0.1)
        XCTAssertEqual(release.changes, edges(.on, pressed: false))
    }

    func testPhysicalReleaseDoesNotShortenActiveTap() {
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process([
            .change(source: "physical", targets: targets(.one), pressed: true),
            .tap(tap(1, .one, holdDuration: 0.2))
        ], at: 0)
        let release = pipeline.process([
            .change(source: "physical", targets: targets(.one), pressed: false)
        ], at: 0.01)
        XCTAssertTrue(release.changes.isEmpty)
        XCTAssertTrue(pipeline.process([], at: 0.19).changes.isEmpty)

        let completion = pipeline.process([], at: 0.2)
        XCTAssertEqual(completion.changes, edges(.one, pressed: false))
        XCTAssertEqual(completion.tapResults, [1: true])
    }

    func testCancelImmediatelyReleasesActiveTapAndRejectsPendingAndQueuedTaps() {
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process([.tap(tap(1, .one)), .tap(tap(2, .two))], at: 0)
        let cancelled = pipeline.process([
            .tap(tap(3, .three)), .cancel, .tap(tap(4, .four))
        ], at: 0.01)

        XCTAssertEqual(cancelled.changes,
                       edges(.one, pressed: false) + edges(.four, pressed: true))
        XCTAssertEqual(cancelled.tapResults, [1: false, 2: false, 3: false])
        let completion = pipeline.process([], at: 0.061)
        XCTAssertEqual(completion.changes, edges(.four, pressed: false))
        XCTAssertEqual(completion.tapResults, [4: true])
        XCTAssertTrue(pipeline.process([], at: 1).tapResults.isEmpty)
    }

    func testMinimumHoldAndSequentialTapResults() {
        var pipeline = KeyboardInputPipeline()
        XCTAssertFalse(pipeline.hasPendingTaps)
        let initial = pipeline.process([
            .tap(tap(1, .one, holdDuration: 0)),
            .tap(tap(2, .two, holdDuration: 0.1))
        ], at: 0)
        XCTAssertEqual(initial.changes, edges(.one, pressed: true))
        XCTAssertTrue(pipeline.hasPendingTaps)
        let beforeDeadline = pipeline.process([], at: 0.049)
        XCTAssertTrue(beforeDeadline.changes.isEmpty)
        XCTAssertTrue(beforeDeadline.tapResults.isEmpty)
        let next = pipeline.process([], at: 0.05)
        XCTAssertEqual(next.changes, edges(.one, pressed: false) + edges(.two, pressed: true))
        XCTAssertEqual(next.tapResults, [1: true])
        XCTAssertTrue(pipeline.hasPendingTaps)
        XCTAssertTrue(pipeline.process([], at: 0.149).tapResults.isEmpty)
        let completed = pipeline.process([], at: 0.151)
        XCTAssertEqual(completed.changes, edges(.two, pressed: false))
        XCTAssertEqual(completed.tapResults, [2: true])
        XCTAssertFalse(pipeline.hasPendingTaps)
    }

    func testCancelClearsDeferredReleaseWithoutAffectingNewSource() {
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process([
            .change(source: "old", targets: targets(.enter), pressed: true)
        ], at: 0)
        let deferred = pipeline.process([
            .change(source: "old", targets: targets(.enter), pressed: false)
        ], at: 0.01)
        XCTAssertTrue(deferred.changes.isEmpty)

        let newInput = pipeline.process([
            .cancel,
            .change(source: "new", targets: targets(.enter), pressed: true)
        ], at: 0.02)
        XCTAssertEqual(newInput.changes, edges(.enter, pressed: false) + edges(.enter, pressed: true))
        XCTAssertTrue(pipeline.process([], at: 1).changes.isEmpty)
    }

    func testInvalidTapFailsImmediatelyAndDoesNotBlockFollowingTap() {
        var pipeline = KeyboardInputPipeline()
        let result = pipeline.process([
            .tap(.init(identifier: 1, targets: [], holdDuration: 1)),
            .tap(tap(2, .two, holdDuration: .infinity)),
            .tap(tap(3, .three))
        ], at: 0)
        XCTAssertEqual(result.tapResults, [1: false, 2: false])
        XCTAssertEqual(result.changes, edges(.three, pressed: true))
        XCTAssertEqual(pipeline.process([], at: 0.05).tapResults, [3: true])
    }

    // MARK: - 保持时长跟随运行速度（计算器时间）

    func testTapHoldIsCalculatorTimeAtFastSpeed() {
        // holdDuration 0.1 是“计算器秒”：20× 下墙钟只需 0.005s 即到期释放。
        var pipeline = KeyboardInputPipeline()
        let press = pipeline.process(
            [.tap(tap(1, .one, holdDuration: 0.1))], at: 0, speedMultiplier: 20
        )
        XCTAssertEqual(press.changes, edges(.one, pressed: true))
        // 墙钟 0.0049×20 = 0.098 计算器秒 < 0.1：尚未到期。
        let before = pipeline.process([], at: 0.0049, speedMultiplier: 20)
        XCTAssertTrue(before.changes.isEmpty)
        XCTAssertTrue(before.tapResults.isEmpty)
        // 墙钟 0.0051×20 = 0.102 计算器秒 ≥ 0.1：释放。
        let completed = pipeline.process([], at: 0.0051, speedMultiplier: 20)
        XCTAssertEqual(completed.changes, edges(.one, pressed: false))
        XCTAssertEqual(completed.tapResults, [1: true])
    }

    func testTapHoldKeepsCalculatorDurationAtSlowSpeed() {
        // 0.5× 下 holdDuration 0.1 计算器秒需要 0.2 墙钟秒才到期。
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process(
            [.tap(tap(1, .one, holdDuration: 0.1))], at: 0, speedMultiplier: 0.5
        )
        XCTAssertTrue(
            pipeline.process([], at: 0.19, speedMultiplier: 0.5).changes.isEmpty
        )
        let completed = pipeline.process([], at: 0.21, speedMultiplier: 0.5)
        XCTAssertEqual(completed.changes, edges(.one, pressed: false))
        XCTAssertEqual(completed.tapResults, [1: true])
    }

    func testMinimumHoldFloorScalesWithSpeedForQuickPhysicalTap() {
        // 快速 keyDown/keyUp 的最短保持 0.05 是计算器秒：20× 下约 2.5ms 墙钟即到期。
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process([
            .change(source: "physical", targets: targets(.one), pressed: true)
        ], at: 0, speedMultiplier: 20)
        // 墙钟 1ms 内释放：计算器时间只经过 0.02s，不足最短保持 → 延迟释放。
        let earlyRelease = pipeline.process([
            .change(source: "physical", targets: targets(.one), pressed: false)
        ], at: 0.001, speedMultiplier: 20)
        XCTAssertTrue(earlyRelease.changes.isEmpty)
        // 墙钟 0.0024×20 = 0.048 < 0.05：仍保持。
        XCTAssertTrue(pipeline.process([], at: 0.0024, speedMultiplier: 20).changes.isEmpty)
        // 墙钟 0.0026×20 = 0.052 ≥ 0.05：释放边沿出现。
        let released = pipeline.process([], at: 0.0026, speedMultiplier: 20)
        XCTAssertEqual(released.changes, edges(.one, pressed: false))
    }

    func testSpeedMultiplierChangeRescalesHoldDeadline() {
        // 倍速中途改变时按墙钟增量×当时倍速积分，机器时间总量一致。
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process(
            [.tap(tap(1, .one, holdDuration: 0.1))], at: 0, speedMultiplier: 20
        )
        // 墙钟 0.001×20 = 0.02 计算器秒。
        XCTAssertTrue(pipeline.process([], at: 0.001, speedMultiplier: 20).changes.isEmpty)
        // 倍速降到 1：墙钟再走 0.082s → 计算器时间共 0.102s，到期释放。
        let completed = pipeline.process([], at: 0.082, speedMultiplier: 1)
        XCTAssertEqual(completed.changes, edges(.one, pressed: false))
        XCTAssertEqual(completed.tapResults, [1: true])
    }

    func testCancelControlKeepsSameBatchUserPressAndDropsControlPress() {
        var pipeline = KeyboardInputPipeline()
        let output = pipeline.process([
            .change(source: "native/one", targets: targets(.one), pressed: true),
            .change(source: "control/leftShift", targets: targets(.leftShift), pressed: true),
            .cancelControl,
        ], at: 0)
        XCTAssertEqual(output.changes, edges(.one, pressed: true))
        XCTAssertTrue(pipeline.process([], at: 0.2).changes.isEmpty)
    }

    func testCancelControlReleasesHeldControlKeyAndActiveTap() {
        var pipeline = KeyboardInputPipeline()
        _ = pipeline.process([
            .change(source: "native/one", targets: targets(.one), pressed: true),
            .change(source: "control/leftShift", targets: targets(.leftShift), pressed: true),
            .tap(tap(1, .two)),
        ], at: 0)
        let output = pipeline.process([.cancelControl], at: 0.01)
        assertReleased(output.changes, [.leftShift, .two])
        XCTAssertEqual(output.tapResults, [1: false])
        XCTAssertTrue(pipeline.process([], at: 0.2).changes.isEmpty)
    }

    func testCancelUserDropsUnappliedUserPressAndKeepsControlHold() {
        var pipeline = KeyboardInputPipeline()
        let output = pipeline.process([
            .change(source: "native/one", targets: targets(.one), pressed: true),
            .change(source: "control/leftShift", targets: targets(.leftShift), pressed: true),
            .tap(tap(1, .two)),
            .cancelUser,
        ], at: 0)
        XCTAssertEqual(output.changes, edges(.leftShift, pressed: true) + edges(.two, pressed: true))
        XCTAssertTrue(output.tapResults.isEmpty)
        let release = pipeline.process([.cancelControl], at: 0.01)
        assertReleased(release.changes, [.leftShift, .two])
        XCTAssertEqual(release.tapResults, [1: false])
    }

    private func targets(_ key: HP50gKey) -> Set<KeyboardMatrixKey> {
        KeyboardMatrixKey.targets(for: key)
    }

    private func tap(
        _ identifier: UInt64, _ key: HP50gKey, holdDuration: TimeInterval = 0.05
    ) -> KeyboardTapRequest {
        .init(identifier: identifier, targets: targets(key), holdDuration: holdDuration)
    }

    private func edges(_ key: HP50gKey, pressed: Bool) -> [KeyboardMatrixChange] {
        targets(key).sorted().map { .init(key: $0, pressed: pressed) }
    }

    private func assertReleased(_ changes: [KeyboardMatrixChange], _ keys: [HP50gKey]) {
        XCTAssertTrue(changes.allSatisfy { !$0.pressed })
        XCTAssertEqual(
            Set(changes.map(\.key)),
            Set(keys.flatMap { edges($0, pressed: false).map(\.key) })
        )
    }
}
