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
        XCTAssertFalse(options.copyToSandbox)
        XCTAssertNil(options.sandboxCheckpointKey)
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
        let options = try Mac50gDebugOptions.parse(arguments: [flag, "back.pbm", flag, "back.txt", flag, "back.json"])
        XCTAssertTrue(options.isEnabled)
        XCTAssertEqual(options.sandboxDumpPaths, ["back.pbm", "back.txt", "back.json"])
        XCTAssertThrowsError(try LCDFrameDumpFormat(pathExtension: "json"))
        XCTAssertFalse(options.copyToSandbox)
        XCTAssertTrue(options.dumpPaths.isEmpty)
        XCTAssertThrowsError(try Mac50gDebugOptions.parse(arguments: [flag]))
        for model in ["--model", "--debug-model"] {
            XCTAssertThrowsError(try Mac50gDebugOptions.parse(arguments: [model, "48gx", "--rom", "rom", flag, "back.txt"]))
        }
    }

    func testSandboxCopySeparatesCheckpointKeyFromForegroundInput() throws {
        let copy = ["--debug-copy-to-sandbox", "--debug-dump-sandbox-lcd", "back.txt"]
        let readOnly = try Mac50gDebugOptions.parse(arguments: copy)
        XCTAssertTrue(readOnly.isEnabled)
        XCTAssertTrue(readOnly.copyToSandbox)
        XCTAssertNil(readOnly.sandboxCheckpointKey)

        let options = try Mac50gDebugOptions.parse(arguments: [
            "--debug-key", "soft6", "--debug-sandbox-checkpoint-key", "left-shift"
        ] + copy)
        XCTAssertEqual(options.keyNames, ["soft6"])
        XCTAssertEqual(options.sandboxCheckpointKey, .leftShift)
        XCTAssertEqual(options.sandboxDumpPaths, ["back.txt"])
    }

    func testRejectsIncompleteOrUnsafeSandboxCopyBeforeDebugInput() {
        let copy = "--debug-copy-to-sandbox"
        let key = "--debug-sandbox-checkpoint-key"
        let dump = ["--debug-dump-sandbox-lcd", "back.txt"]
        let valid = [copy] + dump
        let invalid = [
            [copy], dump + [key, "one"], valid + [key], valid + [key, "unknown"],
            valid + [copy], valid + [key, "one", key, "two"],
            valid + ["--debug-use-state"], valid + ["--debug-reset-memory"],
            ["--model", "48gx"] + valid, ["--debug-model", "48gx", "--rom", "rom"] + valid
        ]
        for arguments in invalid {
            XCTAssertThrowsError(try Mac50gDebugOptions.parse(arguments: arguments), "\(arguments)")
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
