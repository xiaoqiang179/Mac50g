import AppKit
import Darwin
import Mac50gHost

// 机型调试独占本进程的单实例内核，不能先创建窗口、控制服务或自动存档。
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
