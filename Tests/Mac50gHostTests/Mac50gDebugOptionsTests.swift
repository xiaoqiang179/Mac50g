import XCTest
@testable import Mac50gHost

final class Mac50gDebugOptionsTests: XCTestCase {
    func testParsesRepeatedKeysDumpAndTiming() throws {
        let options = try Mac50gDebugOptions.parse(arguments: [
            "--rom", "/tmp/rom.bin",
            "--debug-key", "on",
            "--debug-key", "left-shift",
            "--debug-wait-ms", "1500",
            "--debug-settle-ms", "400",
            "--debug-dump-lcd", "/tmp/frame.pbm",
            "--debug-dump-lcd", "/tmp/frame.txt",
            "--debug-dump-printer", "/tmp/tape.bin",
            "--debug-dump-printer", "/tmp/tape.png",
            "--debug-timeout-ms", "5000",
            "--debug-reset-memory",
            "--debug-use-state",
            "--debug-clear-printer",
            "--debug-exit"
        ])

        XCTAssertEqual(options.keyNames, ["on", "left-shift"])
        XCTAssertEqual(options.dumpPaths, ["/tmp/frame.pbm", "/tmp/frame.txt"])
        XCTAssertEqual(
            options.printerDumpPaths,
            ["/tmp/tape.bin", "/tmp/tape.png"]
        )
        XCTAssertEqual(options.startupDelayMilliseconds, 1_500)
        XCTAssertEqual(options.settleDelayMilliseconds, 400)
        XCTAssertEqual(options.timeoutMilliseconds, 5_000)
        XCTAssertTrue(options.resetMemory)
        XCTAssertTrue(options.usePersistedState)
        XCTAssertTrue(options.clearPrinter)
        XCTAssertTrue(options.exitAfterCommands)
        XCTAssertTrue(options.isEnabled)
    }

    func testDefaultsAreStable() throws {
        let options = try Mac50gDebugOptions.parse(arguments: ["--rom", "rom.bin"])

        XCTAssertEqual(options.keyNames, [])
        XCTAssertEqual(options.dumpPaths, [])
        XCTAssertEqual(options.sandboxDumpPaths, [])
        XCTAssertEqual(options.printerDumpPaths, [])
        XCTAssertEqual(options.startupDelayMilliseconds, 1_000)
        XCTAssertEqual(options.settleDelayMilliseconds, 250)
        XCTAssertEqual(options.timeoutMilliseconds, 15_000)
        XCTAssertFalse(options.resetMemory)
        XCTAssertFalse(options.usePersistedState)
        XCTAssertFalse(options.clearPrinter)
        XCTAssertFalse(options.exitAfterCommands)
        XCTAssertFalse(options.isEnabled)
    }

    func testSandboxDumpEnablesIsolatedAppDebuggingOnlyOn50g() throws {
        let flag = "--debug-dump-sandbox-lcd"
        let options = try Mac50gDebugOptions.parse(arguments: [flag, "back.pbm", flag, "back.txt"])
        XCTAssertTrue(options.isEnabled)
        XCTAssertEqual(options.sandboxDumpPaths, ["back.pbm", "back.txt"])
        XCTAssertTrue(options.dumpPaths.isEmpty)
        XCTAssertThrowsError(try Mac50gDebugOptions.parse(arguments: [flag]))
        for model in ["--model", "--debug-model"] {
            XCTAssertThrowsError(try Mac50gDebugOptions.parse(arguments: [model, "48gx", "--rom", "rom", flag, "back.txt"]))
        }
    }

    func testRejectsMissingValueAndExcessiveDelay() {
        XCTAssertThrowsError(
            try Mac50gDebugOptions.parse(arguments: ["--debug-key"])
        ) { error in
            XCTAssertEqual(
                error as? Mac50gDebugOptionsError,
                .missingValue("--debug-key")
            )
        }
        XCTAssertThrowsError(
            try Mac50gDebugOptions.parse(arguments: [
                "--debug-wait-ms", "60001"
            ])
        ) { error in
            XCTAssertEqual(
                error as? Mac50gDebugOptionsError,
                .invalidDelay("--debug-wait-ms", "60001")
            )
        }
    }

    func testRejectsUnknownDebugOptionInsteadOfIgnoringIt() {
        XCTAssertThrowsError(
            try Mac50gDebugOptions.parse(arguments: ["--debug-headless"])
        ) { error in
            XCTAssertEqual(
                error as? Mac50gDebugOptionsError,
                .unknownOption("--debug-headless")
            )
        }
    }
}
