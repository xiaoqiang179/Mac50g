import XCTest
@testable import Mac50gHost

final class KMLModifierKeyTrackerTests: XCTestCase {
    func testFlagsOnlyEventsDoNotLeaveTheFirstReleasedSideStuck() {
        var tracker = KMLModifierKeyTracker()
        let sequence: [(UInt16, Bool)] = [(56, true), (60, true), (56, true), (60, false), (56, true)]
        let changes = sequence.flatMap { keyCode, groupPressed in
            tracker.flagsChanged(keyCode: keyCode, virtualKey: 0x10,
                                 groupPressed: groupPressed, physicalPressed: nil)
        }
        XCTAssertEqual(changes, [.init(virtualKey: 0x10, pressed: true),
                                 .init(virtualKey: 0x10, pressed: false),
                                 .init(virtualKey: 0x10, pressed: true)])
    }

    func testDeviceReleaseAfterCancellationDoesNotReplayUnknownHeldSide() {
        var tracker = KMLModifierKeyTracker()
        _ = tracker.flagsChanged(keyCode: 56, virtualKey: 0x10, groupPressed: true, physicalPressed: true)
        tracker.reset()
        // On refocus the right side is held. A combined flag cannot override the left device bit’s released state.
        XCTAssertTrue(tracker.flagsChanged(keyCode: 56, virtualKey: 0x10,
                                          groupPressed: true, physicalPressed: false).isEmpty)
        XCTAssertTrue(tracker.flagsChanged(keyCode: 60, virtualKey: 0x10,
                                          groupPressed: false, physicalPressed: false).isEmpty)
    }

    func testBothSidesEmitOnlyFirstDownAndLastUpAndCanPressAgain() {
        for (left, right, virtualKey): (UInt16, UInt16, Int) in [
            (56, 60, 0x10), (59, 62, 0x11), (58, 61, 0x12), (55, 54, 0x5B)
        ] {
            var tracker = KMLModifierKeyTracker()
            XCTAssertEqual(tracker.setPressed(keyCode: left, virtualKey: virtualKey, pressed: true),
                           [.init(virtualKey: virtualKey, pressed: true)])
            XCTAssertTrue(tracker.setPressed(keyCode: right, virtualKey: virtualKey, pressed: true).isEmpty)
            XCTAssertTrue(tracker.setPressed(keyCode: left, virtualKey: virtualKey, pressed: false).isEmpty)
            XCTAssertFalse(tracker.isPressed(keyCode: left))
            XCTAssertEqual(tracker.setPressed(keyCode: right, virtualKey: virtualKey, pressed: false),
                           [.init(virtualKey: virtualKey, pressed: false)])
            XCTAssertEqual(tracker.setPressed(keyCode: left, virtualKey: virtualKey, pressed: true),
                           [.init(virtualKey: virtualKey, pressed: true)])
        }
    }

    func testReverseReleaseOrderAndDuplicatePhysicalEventsAreIdempotent() {
        var tracker = KMLModifierKeyTracker()
        _ = tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: true)
        XCTAssertTrue(tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: true).isEmpty)
        _ = tracker.setPressed(keyCode: 60, virtualKey: 0x10, pressed: true)
        XCTAssertTrue(tracker.setPressed(keyCode: 60, virtualKey: 0x10, pressed: false).isEmpty)
        XCTAssertEqual(tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: false),
                       [.init(virtualKey: 0x10, pressed: false)])
        XCTAssertTrue(tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: false).isEmpty)
    }

    func testAggregateReleaseClearsOnlyMatchingVirtualKey() {
        var tracker = KMLModifierKeyTracker()
        _ = tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: true)
        _ = tracker.setPressed(keyCode: 60, virtualKey: 0x10, pressed: true)
        _ = tracker.setPressed(keyCode: 59, virtualKey: 0x11, pressed: true)
        XCTAssertEqual(tracker.release(virtualKey: 0x10), [.init(virtualKey: 0x10, pressed: false)])
        XCTAssertFalse(tracker.isPressed(keyCode: 56))
        XCTAssertFalse(tracker.isPressed(keyCode: 60))
        XCTAssertTrue(tracker.isPressed(keyCode: 59))
        XCTAssertTrue(tracker.release(virtualKey: 0x10).isEmpty)
    }

    func testResetDiscardsOwnershipWithoutSyntheticScancodeRelease() {
        var tracker = KMLModifierKeyTracker()
        _ = tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: true)
        _ = tracker.setPressed(keyCode: 60, virtualKey: 0x10, pressed: true)
        tracker.reset()
        XCTAssertFalse(tracker.isPressed(keyCode: 56))
        XCTAssertTrue(tracker.setPressed(keyCode: 56, virtualKey: 0x10, pressed: false).isEmpty)
        XCTAssertEqual(tracker.setPressed(keyCode: 60, virtualKey: 0x10, pressed: true),
                       [.init(virtualKey: 0x10, pressed: true)])
    }

    func testCapsLockRetainsLatchedFlagSemantics() {
        var tracker = KMLModifierKeyTracker()
        XCTAssertEqual(tracker.setPressed(keyCode: 57, virtualKey: 0x14, pressed: true),
                       [.init(virtualKey: 0x14, pressed: true)])
        XCTAssertTrue(tracker.setPressed(keyCode: 57, virtualKey: 0x14, pressed: true).isEmpty)
        XCTAssertEqual(tracker.setPressed(keyCode: 57, virtualKey: 0x14, pressed: false),
                       [.init(virtualKey: 0x14, pressed: false)])
    }
}
