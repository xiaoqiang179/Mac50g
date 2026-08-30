import XCTest
@testable import Mac50gHost

final class KeyboardInputPipelineTests: XCTestCase {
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
        let initial = pipeline.process([
            .tap(tap(1, .one, holdDuration: 0)),
            .tap(tap(2, .two, holdDuration: 0.1))
        ], at: 0)
        XCTAssertEqual(initial.changes, edges(.one, pressed: true))
        let beforeDeadline = pipeline.process([], at: 0.049)
        XCTAssertTrue(beforeDeadline.changes.isEmpty)
        XCTAssertTrue(beforeDeadline.tapResults.isEmpty)
        let next = pipeline.process([], at: 0.05)
        XCTAssertEqual(next.changes, edges(.one, pressed: false) + edges(.two, pressed: true))
        XCTAssertEqual(next.tapResults, [1: true])
        XCTAssertTrue(pipeline.process([], at: 0.149).tapResults.isEmpty)
        let completed = pipeline.process([], at: 0.151)
        XCTAssertEqual(completed.changes, edges(.two, pressed: false))
        XCTAssertEqual(completed.tapResults, [2: true])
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
}
