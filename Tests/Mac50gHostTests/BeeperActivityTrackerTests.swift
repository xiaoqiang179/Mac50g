import Foundation
import Mac50gHost
import XCTest

final class BeeperActivityTrackerTests: XCTestCase {
    func testEdgeActivityRemainsVisibleLongEnoughForTheUI() {
        var tracker = BeeperActivityTracker(minimumVisibleDuration: 0.1)

        tracker.observeEdge(at: 10)

        XCTAssertTrue(tracker.isActive(at: 10))
        XCTAssertTrue(tracker.isActive(at: 10.099))
        XCTAssertFalse(tracker.isActive(at: 10.1))
    }

    func testRepeatedEdgesExtendTheVisiblePulse() {
        var tracker = BeeperActivityTracker(minimumVisibleDuration: 0.1)
        tracker.observeEdge(at: 10)
        tracker.observeEdge(at: 10.08)

        XCTAssertTrue(tracker.isActive(at: 10.17))
        XCTAssertFalse(tracker.isActive(at: 10.18))
    }

    func testExplicitTonesQueueAndResetClearsAllActivity() {
        var tracker = BeeperActivityTracker(minimumVisibleDuration: 0.1)
        tracker.observeTone(duration: 0.2, at: 10)
        tracker.observeTone(duration: 0.3, at: 10.1)
        tracker.observeEdge(at: 10.45)

        XCTAssertTrue(tracker.isActive(at: 10.49))
        XCTAssertFalse(tracker.isActive(at: 10.55))

        tracker.observeTone(duration: 1, at: 20)
        tracker.reset()
        XCTAssertFalse(tracker.isActive(at: 20))
    }

    func testShortExplicitToneStillProducesAVisiblePulse() {
        var tracker = BeeperActivityTracker(minimumVisibleDuration: 0.1)
        tracker.observeTone(duration: 0.002, at: 10)

        XCTAssertTrue(tracker.isActive(at: 10.099))
        XCTAssertFalse(tracker.isActive(at: 10.1))
    }
}
