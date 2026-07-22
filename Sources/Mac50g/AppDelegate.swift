import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var calculatorWindowController: CalculatorWindowController?

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMainMenu()

        let controller = CalculatorWindowController()
        calculatorWindowController = controller
        controller.showWindow(nil)

        let arguments = CommandLine.arguments.dropFirst()
        if let romFlag = arguments.firstIndex(of: "--rom"),
           arguments.indices.contains(arguments.index(after: romFlag)) {
            let romPath = arguments[arguments.index(after: romFlag)]
            controller.loadROM(at: URL(fileURLWithPath: romPath))
        }
        if let kmlFlag = arguments.firstIndex(of: "--kml"),
           arguments.indices.contains(arguments.index(after: kmlFlag)) {
            let kmlPath = arguments[arguments.index(after: kmlFlag)]
            controller.loadKML(at: URL(fileURLWithPath: kmlPath))
        }

        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(
        _ sender: NSApplication
    ) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        calculatorWindowController?.stopEmulation()
    }

    @objc private func openROM(_ sender: Any?) {
        calculatorWindowController?.chooseAndLoadROM()
    }

    @objc private func openKML(_ sender: Any?) {
        calculatorWindowController?.chooseAndLoadKML()
    }

    @objc private func showRegisters(_ sender: Any?) {
        calculatorWindowController?.showRegisterInspector()
    }

    private func installMainMenu() {
        let mainMenu = NSMenu()

        let applicationItem = NSMenuItem()
        mainMenu.addItem(applicationItem)
        let applicationMenu = NSMenu()
        applicationMenu.addItem(
            withTitle: "About Mac50g",
            action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
            keyEquivalent: ""
        )
        applicationMenu.addItem(.separator())
        applicationMenu.addItem(
            withTitle: "Quit Mac50g",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        applicationItem.submenu = applicationMenu

        let fileItem = NSMenuItem()
        mainMenu.addItem(fileItem)
        let fileMenu = NSMenu(title: "File")
        let openItem = fileMenu.addItem(
            withTitle: "Open ROM…",
            action: #selector(openROM(_:)),
            keyEquivalent: "o"
        )
        openItem.target = self
        let openKMLItem = fileMenu.addItem(
            withTitle: "Open Emu48 KML Skin…",
            action: #selector(openKML(_:)),
            keyEquivalent: "o"
        )
        openKMLItem.keyEquivalentModifierMask = [.command, .shift]
        openKMLItem.target = self
        fileItem.submenu = fileMenu

        let windowItem = NSMenuItem()
        mainMenu.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(
            withTitle: "Minimize",
            action: #selector(NSWindow.performMiniaturize(_:)),
            keyEquivalent: "m"
        )
        windowMenu.addItem(
            withTitle: "Zoom",
            action: #selector(NSWindow.performZoom(_:)),
            keyEquivalent: ""
        )
        windowMenu.addItem(.separator())
        let registersItem = windowMenu.addItem(
            withTitle: "Saturn Registers",
            action: #selector(showRegisters(_:)),
            keyEquivalent: "r"
        )
        registersItem.keyEquivalentModifierMask = [.command, .shift]
        registersItem.target = self
        windowItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = mainMenu
    }
}
