import XCTest
@testable import Mac50gHost

final class HostKeyboardDebugScriptTests: XCTestCase {
    func testParsesNormalizedEventsAndEnablesDebugWithoutStateWrites() throws {
        let script = try HostKeyboardDebugScript.decode(Data(#"{"events":[{"kind":"down","keyCode":28,"modifiers":1},{"kind":"wait","milliseconds":60},{"kind":"modifiers","modifiers":0},{"kind":"up","keyCode":28},{"kind":"cancel"}]}"#.utf8))
        XCTAssertEqual(script.events.count, 5)
        XCTAssertEqual(script.events[0].modifiers, .shift)
        let options = try Mac50gDebugOptions.parse(arguments: ["--debug-host-keyboard", "/tmp/events.json"])
        XCTAssertTrue(options.isEnabled)
        XCTAssertFalse(options.usePersistedState)
        XCTAssertEqual(options.hostKeyboardScriptPath, "/tmp/events.json")
    }

    func testRejectsMalformedEventsAndUnboundedWaits() {
        for event in [#"{"kind":"down"}"#, #"{"kind":"up","keyCode":55}"#,
                      #"{"kind":"wait","milliseconds":60001}"#, #"{"kind":"modifiers","modifiers":16}"#,
                      #"{"kind":"cancel","keyCode":1}"#, #"{"kind":"unknown"}"#] {
            XCTAssertThrowsError(try HostKeyboardDebugScript.decode(Data("{\"events\":[\(event)]}".utf8)))
        }
        XCTAssertThrowsError(try HostKeyboardDebugScript.decode(Data(#"{"events":[{"kind":"wait","milliseconds":40000},{"kind":"wait","milliseconds":40000}]}"#.utf8)))
    }
}
