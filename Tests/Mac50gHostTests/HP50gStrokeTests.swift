import XCTest
@testable import Mac50gHost

final class HP50gStrokeTests: XCTestCase {
    func testPrefixesUseLiveAnnunciatorsAndPreserveLockedAlphaForEditing() {
        let letter = HP50gStroke(.soft1, alpha: true, shift: .left)
        XCTAssertEqual(letter.nextKey(annunciators: 0), .alpha)
        XCTAssertEqual(letter.nextKey(annunciators: 1), .leftShift)
        XCTAssertEqual(letter.nextKey(annunciators: 2), .rightShift)
        XCTAssertEqual(letter.nextKey(annunciators: 4), .leftShift)
        XCTAssertEqual(letter.nextKey(annunciators: 5), .soft1)
        XCTAssertEqual(HP50gStroke(.left).nextKey(annunciators: 4), .left)
        XCTAssertEqual(HP50gStroke(.quote, alpha: false).nextKey(annunciators: 4), .alpha)
    }

    func testQuickClicksWaitForReleaseAtDeviceSpeedAndNeverSupplyControlReceipts() throws {
        var pipeline = KeyboardInputPipeline()
        let letter = KeyboardInputCommand.userStroke(.init(.soft1, alpha: true))
        var keys: [KeyboardMatrixChange] = []
        var samples: [UInt8] = [0, 4, 0, 4]
        for tick in 0..<40 {
            let output = pipeline.process(tick == 0 ? [letter, letter] : [],
                                          at: Double(tick) * 0.005, speedMultiplier: 4) {
                samples.isEmpty ? nil : samples.removeFirst()
            }
            XCTAssertTrue(output.tapResults.isEmpty)
            keys += output.changes
        }
        XCTAssertTrue(samples.isEmpty)
        XCTAssertFalse(pipeline.hasActiveInput)
        let expected: [HP50gKey] = [.alpha, .soft1, .alpha, .soft1]
        XCTAssertEqual(keys.map(\.key), try expected.flatMap { contact in
            Array(repeating: try XCTUnwrap(KeyboardMatrixKey.targets(for: contact).first), count: 2)
        })
        XCTAssertEqual(keys.map(\.pressed), expected.flatMap { _ in [true, false] })
    }

    func testUserCancellationDiscardsPrefixesAndReleasesOnlyManualContacts() throws {
        let stroke = KeyboardInputCommand.userStroke(.init(.soft1, alpha: true))
        var pipeline = KeyboardInputPipeline()
        XCTAssertTrue(pipeline.process([stroke, .cancelUser], at: 0) { 0 }.changes.isEmpty)
        let first = pipeline.process([stroke, .cancelControl], at: 1) { 0 }
        XCTAssertEqual(first.changes.first?.key, KeyboardMatrixKey.targets(for: .alpha).first)
        let control = KeyboardInputCommand.tap(.init(identifier: 0, targets: KeyboardMatrixKey.targets(for: .two),
                                                     holdDuration: 0.06))
        let cancel = pipeline.process([control, .cancelUser], at: 1.01) { 4 }
        XCTAssertEqual(cancel.changes.map(\.pressed), [false, true])
        XCTAssertEqual(cancel.changes.last?.key, KeyboardMatrixKey.targets(for: .two).first)
        XCTAssertEqual(pipeline.process([], at: 1.1).tapResults, [0: true])
        XCTAssertFalse(pipeline.hasActiveInput)
        XCTAssertTrue(pipeline.process([stroke], at: 2).changes.isEmpty)
        XCTAssertTrue(pipeline.process([], at: 5) { 4 }.changes.isEmpty)
        XCTAssertFalse(pipeline.hasActiveInput)
    }
}
