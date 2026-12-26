import AppKit
import Darwin
import Mac50gHost

// Never fall through to AppKit, document restoration or the foreground socket, even on a bad launch.
if CommandLine.arguments.dropFirst().contains(SandboxHelper.argument) {
    SandboxHelper.run()
}

// Model debugging owns the process-wide core. Run it before creating windows, control services, or autosaves.
if CommandLine.arguments.dropFirst().contains("--debug-model") {
    do {
        let command = try ModelDebugCommand(arguments: Array(CommandLine.arguments.dropFirst()))
        try command.run()
        exit(EXIT_SUCCESS)
    } catch {
        FileHandle.standardError.write(Data("Mac50g: \(error.localizedDescription)\n".utf8))
        exit(error is Mac50gDebugOptionsError ? EX_USAGE : EXIT_FAILURE)
    }
}

let application = NSApplication.shared
let applicationDelegate = AppDelegate()

application.setActivationPolicy(.regular)
application.delegate = applicationDelegate
application.run()
exit(applicationDelegate.processExitCode)
