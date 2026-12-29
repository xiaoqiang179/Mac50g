import Mac50gL10n
import AppKit
import Emu48LegacyCore
import Mac50gAIAssistant
import Mac50gHost

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuItemValidation {
    private var calculatorWindowController: CalculatorWindowController?
    private var debugTask: Task<Void, Never>?
    private var emulatorSession: EmulatorSession? { calculatorWindowController?.session }
    private let recentDocuments = RecentCalculatorMenu()
    private var documents: CalculatorDocumentCoordinator?
    private var launchURL: URL?
    private var preferencesWindowController: PreferencesWindowController?
    private lazy var about = AboutWindowController()
    private var printerViewController: PrinterViewController?
    private var aiAssistantViewController: AIAssistantViewController?
    private lazy var agentDebugger = AgentDebuggerWindowController()
    private var controlService: CalculatorControlService?
    private let sandbox = CalculatorSandbox()
    private(set) var processExitCode: Int32 = 0

    private let controlDirectory: URL

    init(controlDirectory: URL? = nil) {
        let baseDirectory = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first ?? FileManager.default.temporaryDirectory
        self.controlDirectory = controlDirectory ?? baseDirectory.appendingPathComponent(
            "com.sunyongqiang.Mac50g", isDirectory: true)
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        AppSettings.shared.registerDefaults()
        configureMenus()

        let arguments = Array(CommandLine.arguments.dropFirst())
        let options: Mac50gDebugOptions
        do {
            options = try Mac50gDebugOptions.parse(arguments: arguments)
        } catch {
            writeDebugMessage(
                "Mac50g debug options failed: \(error.localizedDescription)",
                error: true
            )
            finishDebugCommands(exitCode: 64)
            return
        }

        func fileArgument(_ flag: String) -> URL? {
            guard let index = arguments.firstIndex(of: flag), arguments.indices.contains(index + 1) else { return nil }
            return URL(fileURLWithPath: arguments[index + 1])
        }
        let rom = fileArgument("--rom")
        let kml = fileArgument("--kml")
        let useDocuments = !options.isEnabled && kml == nil
        let finderDocument = launchURL
        launchURL = nil
        let expected = options.isEnabled || arguments.contains("--model") ? options.model : nil
        let initial = Result<CalculatorFile?, Error> {
            // Only legacy debug paths read and write internal state keyed by ROM.
            guard !useDocuments, let url = kml ?? rom else { return nil }
            return try CalculatorFile(at: url, asKML: kml != nil, romOverride: rom, expectedModel: expected,
                                      existing50gStates: options.isEnabled ? nil : try? MachineStateStore())
        }
        let session = EmulatorSession(
            persistenceEnabled: options.resetMemory || options.usePersistedState || !options.isEnabled,
            audioEnabled: !options.isEnabled,
            model: (try? initial.get())?.model ?? options.model,
            documentMode: useDocuments
        )
        if !useDocuments && !options.isEnabled && session.model == HPEmu48LegacyModel50g {
            startControlService(session: session)
        }
        let controller = CalculatorWindowController(session: session, restoreLayout: !options.isEnabled)
        let coordinator = useDocuments
            ? CalculatorDocumentCoordinator(controller: controller, recent: recentDocuments) : nil
        bindCalculator(controller, documents: coordinator)
        controller.showWindow(nil)
        if !useDocuments { controller.workspace.restorePanels() }
        controller.applySettings(AppSettings.shared)
        documents?.launch(document: finderDocument, rom: rom, expected: expected)
        do {
            if let file = try initial.get() { try controller.open(file) }
        } catch {
            if options.isEnabled {
                writeDebugMessage(CalculatorErrorMessage.describe(error), error: true)
                finishDebugCommands(exitCode: 1)
                return
            }
            controller.presentCalculatorError(error)
        }
        if let speedFlag = arguments.firstIndex(of: "--speed"),
           arguments.indices.contains(arguments.index(after: speedFlag)),
           let speed = Double(arguments[arguments.index(after: speedFlag)]),
           speed >= 0.1 {
            if controller.session.model == HPEmu48LegacyModel50g { AppSettings.shared.speedMultiplier = speed }
            controller.setSpeedMultiplier(speed)
        }

        if options.isEnabled {
            startDebugCommands(
                options,
                controller: controller,
                session: session
            )
        }

        NSApp.activate(ignoringOtherApps: true)
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first else { return }
        #if MAC50G_SATURNCORE
        if let controller = calculatorWindowController, controller.saturnPilot != nil {
            controller.presentCalculatorError(CalculatorDocumentCoordinator.DocumentIssue.pilotActive)
            return
        }
        #endif
        if let documents {
            documents.open(url: url)
        } else {
            launchURL = url
        }
    }

    private var supportsKeyboardShortcuts: Bool {
        emulatorSession?.model == HPEmu48LegacyModel50g
    }

    func bindCalculator(_ controller: CalculatorWindowController, documents: CalculatorDocumentCoordinator? = nil) {
        calculatorWindowController = controller
        self.documents = documents
        controller.permitsManualInput = { [weak self] in self?.controlService?.permitsManualInput ?? true }
        controller.onTakeover = { [weak self] source in
            guard let self, let source,
                  source === self.calculatorWindowController?.window || source === self.aiAssistantViewController?.view.window,
                  self.controlService?.endControlTask() == true else { return false }
            self.aiAssistantViewController?.takeOver()
            self.calculatorWindowController?.returnKeyboardFocus()
            return true
        }
        documents?.reserveControl = { [weak self] in
            guard let service = self?.controlService else { throw SandboxError.disconnected }
            return try service.reserveDocumentSwitch()
        }
        documents?.onDocumentFork = { [weak self] id in
            self?.controlService?.endControlTask()
            self?.controlService?.forgetAgentUndo()
            self?.aiAssistantViewController?.switchDocument(to: id)
        }
        if documents != nil { controller.window?.delegate = self }
        controller.workspace.assistantAvailable = controlService != nil
        controller.workspace.makePanel = { [weak self] in self?.makePanel($0) }
        controller.workspace.onShow = { [weak self] tool in
            if tool == .assistant { self?.aiAssistantViewController?.startIfNeeded() }
        }
        controller.willReplaceCalculator = { [weak self] in
            if self?.documents?.activatingSandbox != true { self?.aiAssistantViewController?.cancelTask() }
            self?.controlService?.stop(retiring: true)
            self?.controlService = nil
            self?.sandbox.stop()
        }
        controller.didReplaceCalculator = { [weak self] success in
            self?.rebindCalculator(afterSuccess: success)
        }
    }

    private func rebindCalculator(afterSuccess success: Bool) {
        guard let controller = calculatorWindowController else { return }
        if success {
            printerViewController = nil
            if documents?.activatingSandbox == true { aiAssistantViewController?.finishDocumentHandoff() }
            else { aiAssistantViewController?.stop() }
            aiAssistantViewController = nil
        }
        if controller.session.model == HPEmu48LegacyModel50g && controller.session.hasLoadedROM {
            startControlService(session: controller.session)
        }
        preferencesWindowController?.keyboardEditingEnabled = supportsKeyboardShortcuts
        controller.workspace.assistantAvailable = controlService != nil
    }

    func applicationShouldTerminateAfterLastWindowClosed(
        _ sender: NSApplication
    ) -> Bool {
        true
    }

    // Closing a temporary face returns to the document. Only the document owns a save decision.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard sender === calculatorWindowController?.window, documents != nil else { return true }
        #if MAC50G_SATURNCORE
        if calculatorWindowController?.saturnPilot != nil {
            endSaturnPilot()
            return false
        }
        #endif
        NSApp.terminate(sender)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        #if MAC50G_SATURNCORE
        // The save decision always describes the original document, even if the user cancels quit.
        if calculatorWindowController?.saturnPilot != nil { endSaturnPilot() }
        #endif
        return documents?.prepareToTerminate() == false ? .terminateCancel : .terminateNow
    }

    func applicationWillTerminate(_ notification: Notification) {
        debugTask?.cancel()
        aiAssistantViewController?.stop()
        controlService?.stop()
        sandbox.stop()
        emulatorSession?.stop()
    }

    private func startControlService(session: EmulatorSession) {
        let handler = CalculatorControlHandler(host: session, controlFeedback: { [weak self, weak session] phase in
            DispatchQueue.main.async {
                guard let self, let session, self.emulatorSession === session else { return }
                self.calculatorWindowController?.updateControl(phase)
            }
        })
        let service = CalculatorControlService(handler: handler)
        try? FileManager.default.createDirectory(at: controlDirectory, withIntermediateDirectories: true)
        let path = controlDirectory.appendingPathComponent("control.sock").path
        do {
            try service.start(at: path)
            controlService = service
            writeDebugMessage("Mac50g control service: \(path)")
        } catch {
            writeDebugMessage(
                "Mac50g control service failed: \(error.localizedDescription)",
                error: true
            )
        }
    }

    private func startDebugCommands(
        _ options: Mac50gDebugOptions,
        controller: CalculatorWindowController,
        session: EmulatorSession
    ) {
        debugTask = Task { @MainActor [weak self, weak controller] in
            guard let self, let controller else { return }
            do {
                let keys = try options.keyNames.map { keyName in
                    guard let key = HP50gKey.debugKey(named: keyName) else {
                        throw AppDebugCommandError.unknownKey(keyName)
                    }
                    return key
                }
                let hostScript = try options.hostKeyboardScriptPath.map {
                    try HostKeyboardDebugScript.decode(Data(contentsOf: URL(fileURLWithPath: $0)))
                }
                let sandboxImages = options.sandboxDumpPaths.filter {
                    URL(fileURLWithPath: $0).pathExtension.lowercased() != "json"
                }
                for dumpPath in options.dumpPaths + sandboxImages {
                    let url = URL(fileURLWithPath: dumpPath)
                    _ = try LCDFrameDumpFormat(pathExtension: url.pathExtension)
                }
                for dumpPath in options.printerDumpPaths {
                    let url = URL(fileURLWithPath: dumpPath)
                    _ = try PrinterDebugDumpFormat(
                        pathExtension: url.pathExtension
                    )
                }

                let startTime = ProcessInfo.processInfo.systemUptime
                let timeoutAt = startTime
                    + Double(options.timeoutMilliseconds) / 1_000
                var sandboxRoute: SandboxRoute?
                if !options.sandboxDumpPaths.isEmpty, !options.copyToSandbox {
                    let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
                    sandboxRoute = try await sandbox.start(for: owner, from: session, access: .readOnly)
                    writeDebugMessage("Mac50g sandbox started with PID \(sandbox.processIdentifier ?? 0)")
                }
                let startupDeadline = startTime
                    + Double(options.startupDelayMilliseconds) / 1_000
                try await sleep(
                    until: startupDeadline,
                    timeoutAt: timeoutAt
                )
                try await controller.waitForLCDFrame(
                    receivedAfter: startupDeadline,
                    timeoutAt: timeoutAt
                )

                if options.resetMemory {
                    let resetStartedAt = ProcessInfo.processInfo.systemUptime
                    try controller.resetCalculatorMemory()
                    writeDebugMessage("Mac50g debug calculator memory reset completed")
                    let resetReadyAt = resetStartedAt
                        + Double(options.startupDelayMilliseconds) / 1_000
                    try await sleep(
                        until: resetReadyAt,
                        timeoutAt: timeoutAt
                    )
                    try await controller.waitForLCDFrame(
                        receivedAfter: resetReadyAt,
                        timeoutAt: timeoutAt
                    )
                }

                if options.clearPrinter {
                    session.clearPrinterPaper()
                    let rawData = try await session.copyPrinterRawData()
                    guard rawData.isEmpty else {
                        throw AppDebugCommandError.printerClearFailed
                    }
                    writeDebugMessage("Mac50g debug printer paper cleared")
                }

                for key in keys {
                    try await controller.performDebugKeyTap(
                        key,
                        timeoutAt: timeoutAt
                    )
                    writeDebugMessage(
                        "Mac50g debug key completed: \(key.rawValue)"
                    )
                }

                if let hostScript {
                    try await controller.performHostKeyboardScript(hostScript, timeoutAt: timeoutAt)
                }

                let settleDeadline = ProcessInfo.processInfo.systemUptime
                    + Double(options.settleDelayMilliseconds) / 1_000
                try await sleep(
                    until: settleDeadline,
                    timeoutAt: timeoutAt
                )
                try await controller.waitForLCDFrame(
                    receivedAfter: settleDeadline,
                    timeoutAt: timeoutAt
                )

                for dumpPath in options.dumpPaths {
                    let url = URL(fileURLWithPath: dumpPath)
                    try controller.writeLCDDump(to: url)
                    writeDebugMessage("Mac50g LCD dump written: \(url.path)")
                }
                if options.copyToSandbox {
                    let frame = try await copiedSandboxFrame(
                        from: session, checkpointKey: options.sandboxCheckpointKey, timeoutAt: timeoutAt
                    )
                    try writeSandboxDumps(options.sandboxDumpPaths, frame: frame)
                } else if let sandboxRoute {
                    let frame = try await stableSandboxFrame(on: sandboxRoute, coldBoot: true, timeoutAt: timeoutAt)
                    try writeSandboxDumps(options.sandboxDumpPaths, frame: frame)
                }
                if !options.printerDumpPaths.isEmpty {
                    let rawData = try await session.copyPrinterRawData()
                    for dumpPath in options.printerDumpPaths {
                        let url = URL(fileURLWithPath: dumpPath)
                        try writePrinterDump(rawData: rawData, to: url)
                        writeDebugMessage(
                            "Mac50g printer dump written: \(url.path)"
                        )
                    }
                }

                if options.exitAfterCommands {
                    finishDebugCommands(exitCode: 0)
                }
            } catch {
                writeDebugMessage(
                    "Mac50g debug commands failed: \(error.localizedDescription)",
                    error: true
                )
                finishDebugCommands(exitCode: 1)
            }
        }
    }

    private func copiedSandboxFrame(
        from session: EmulatorSession, checkpointKey: HP50gKey?, timeoutAt: TimeInterval
    ) async throws -> SandboxScreen {
        // Only isolated AppKit debugging can use a local gate. Never bypass a live control service.
        guard controlService == nil, emulatorSession === session,
              let sessionID = session.copyCalculatorReadback().identity?.id else { throw SandboxError.wrongSession }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let control = CalculatorControlHandler(host: session)
        let approval = sandbox.approveCopy(for: owner, sessionID: sessionID, through: control)
        let route = try await sandbox.start(
            for: owner, from: session, access: checkpointKey == nil ? .readOnly : .readWrite, copy: approval
        )
        writeDebugMessage("Mac50g sandbox copy started with PID \(sandbox.processIdentifier ?? 0)")
        guard let checkpointKey else {
            return try await stableSandboxFrame(on: route, coldBoot: false, timeoutAt: timeoutAt)
        }
        let original = try await sandbox.perform(.observe, on: route)
        guard ProcessInfo.processInfo.systemUptime < timeoutAt else { throw AppDebugCommandError.timeout }

        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        _ = try await sandbox.perform(.tap(checkpointKey), on: route)
        _ = try await stableSandboxFrame(on: route, coldBoot: false, timeoutAt: timeoutAt)
        let restored = try await sandbox.restore(checkpoint, on: route)
        guard ProcessInfo.processInfo.systemUptime < timeoutAt else { throw AppDebugCommandError.timeout }
        guard restored.paused, restored.readback.pixels == original.readback.pixels,
              restored.readback.status == original.readback.status,
              restored.readback.stack == original.readback.stack else { throw SandboxError.invalidSnapshot }
        writeDebugMessage("Mac50g sandbox checkpoint restored after \(checkpointKey.rawValue)")
        return try await stableSandboxFrame(on: restored.route, coldBoot: false, timeoutAt: timeoutAt)
    }

    private func stableSandboxFrame(
        on route: SandboxRoute, coldBoot: Bool, timeoutAt: TimeInterval
    ) async throws -> SandboxScreen {
        let remaining = timeoutAt - ProcessInfo.processInfo.systemUptime
        guard remaining > 0 else { throw AppDebugCommandError.timeout }
        do {
            return try await sandbox.readScreen(on: route, timeout: .seconds(remaining), coldBoot: coldBoot)
        } catch SandboxError.busy {
            throw AppDebugCommandError.timeout
        }
    }

    private func writeSandboxDumps(_ paths: [String], frame: SandboxScreen) throws {
        for path in paths {
            let url = URL(fileURLWithPath: path)
            let data: Data
            if url.pathExtension.lowercased() == "json" {
                data = try frame.diagnosticJSON()
            } else {
                let status = frame.status
                data = try LCDFrameDump.encode(
                    pixels: frame.pixels, width: HPEmu48LegacyLCDWidth, height: HPEmu48LegacyLCDHeight,
                    contrast: status.contrast, displayOn: status.displayOn, annunciators: status.annunciators,
                    publicationSequence: frame.sequence, format: try LCDFrameDumpFormat(pathExtension: url.pathExtension)
                )
            }
            try data.write(to: url, options: .atomic)
            writeDebugMessage("Mac50g sandbox LCD dump written: \(url.path)")
        }
    }

    private func sleep(
        until deadline: TimeInterval,
        timeoutAt: TimeInterval
    ) async throws {
        let wakeTime = min(deadline, timeoutAt)
        let remaining = max(
            wakeTime - ProcessInfo.processInfo.systemUptime,
            0
        )
        try? await Task.sleep(
            nanoseconds: UInt64(remaining * 1_000_000_000)
        )
        guard deadline < timeoutAt,
              ProcessInfo.processInfo.systemUptime < timeoutAt else {
            throw AppDebugCommandError.timeout
        }
    }

    private func finishDebugCommands(exitCode: Int32) {
        processExitCode = exitCode
        sandbox.stop()
        emulatorSession?.stop()
        NSApp.stop(nil)
        if let wakeEvent = NSEvent.otherEvent(
            with: .applicationDefined,
            location: .zero,
            modifierFlags: [],
            timestamp: 0,
            windowNumber: 0,
            context: nil,
            subtype: 0,
            data1: 0,
            data2: 0
        ) {
            NSApp.postEvent(wakeEvent, atStart: false)
        }
    }

    private func writeDebugMessage(_ message: String, error: Bool = false) {
        let handle = error ? FileHandle.standardError : FileHandle.standardOutput
        handle.write(Data((message + "\n").utf8))
    }

    private func writePrinterDump(rawData: Data, to url: URL) throws {
        let format = try PrinterDebugDumpFormat(
            pathExtension: url.pathExtension
        )
        let data: Data
        switch format {
        case .raw:
            data = rawData
        case .png:
            let paper = try HP82240PaperModel(rawData: rawData)
            data = try HP82240PaperDocumentEncoder.makePNGData(paper: paper)
        case .pdf:
            let paper = try HP82240PaperModel(rawData: rawData)
            data = try HP82240PaperDocumentEncoder.makePDFData(paper: paper)
        }
        try data.write(to: url, options: .atomic)
    }

    @objc private func showAbout(_ sender: Any?) {
        about.showWindow(sender)
    }

    @objc private func showPreferences(_ sender: Any?) {
        if preferencesWindowController == nil {
            let keyboard = KeyboardPreferencesViewController(
                readConfiguration: { AppSettings.shared.keyboardConfiguration },
                writeConfiguration: { [weak self] configuration in
                    guard self?.supportsKeyboardShortcuts == true else { return }
                    for binding in configuration.bindings where configuration.mode == .custom {
                        if let reason = KeyboardEventAdapter.reservedReason(for: binding.stroke) {
                            throw NSError(domain: "Mac50g.Keyboard", code: 1,
                                          userInfo: [NSLocalizedDescriptionKey: reason])
                        }
                    }
                    try AppSettings.shared.saveKeyboardConfiguration(configuration)
                    self?.calculatorWindowController?.applySettings(AppSettings.shared)
                },
                reservedReason: { KeyboardEventAdapter.reservedReason(for: $0) },
                cancelCalculatorInput: { [weak self] in self?.calculatorWindowController?.cancelKeyboardInput() },
                activeInterfaceDescription: { [weak self] in
                    self?.calculatorWindowController?.keyboardInterfaceDescription ?? L10n.calculator("keyboard.default")
                },
                configurationWarning: { AppSettings.shared.keyboardConfigurationWarning }
            )
            preferencesWindowController = PreferencesWindowController(keyboardViewController: keyboard)
        }
        calculatorWindowController?.cancelKeyboardInput()
        preferencesWindowController?.keyboardEditingEnabled = supportsKeyboardShortcuts
        preferencesWindowController?.showWindow(sender)
        preferencesWindowController?.window?.makeKeyAndOrderFront(sender)
    }

    #if MAC50G_SATURNCORE
    private var canStartSaturnPilot: Bool {
        guard let documents, !documents.busy, let current = documents.current,
              current.model == HPEmu48LegacyModel50g, calculatorWindowController?.window?.attachedSheet == nil
        else { return false }
        return CalculatorROM.isHP50g215(current.rom)
    }

    @objc func toggleSaturnCore(_ sender: Any?) {
        guard let controller = calculatorWindowController else { return }
        if controller.saturnPilot != nil { return endSaturnPilot() }
        guard canStartSaturnPilot, let rom = documents?.current?.rom else { return }
        do {
            // Exclude a concurrent control write until the old listener has retired.
            let release: (() -> Void)?
            do { release = try controlService?.reserveDocumentSwitch() }
            catch { throw CalculatorDocumentCoordinator.DocumentIssue.controlBusy }
            defer { release?() }
            try controller.startSaturnPilot(rom: rom)
            aiAssistantViewController?.stop()
            aiAssistantViewController = nil
            printerViewController = nil
            installMainMenu()
        } catch {
            controller.presentCalculatorError(error)
        }
    }

    private func endSaturnPilot() {
        calculatorWindowController?.stopSaturnPilot()
        documents?.updateTitle()
        installMainMenu()
    }
    #endif

    @objc private func newCalculator(_ sender: Any?) { documents?.newCalculator() }
    @objc private func openCalculator(_ sender: Any?) { documents?.open() }
    @objc private func saveCalculator(_ sender: Any?) { documents?.save() }
    @objc private func saveCalculatorAs(_ sender: Any?) { documents?.save(as: true) }

    @objc private func resetCalculatorMemory(_ sender: Any?) {
        calculatorWindowController?.confirmAndResetCalculatorMemory()
    }

    @objc private func newSDCard(_ sender: Any?) {
        calculatorWindowController?.chooseAndCreateSDCard()
    }

    @objc private func insertSDCard(_ sender: Any?) {
        calculatorWindowController?.chooseAndInsertSDCard()
    }

    @objc private func ejectSDCard(_ sender: Any?) {
        calculatorWindowController?.ejectSDCard()
    }

    @objc private func showRegisters(_ sender: Any?) {
        calculatorWindowController?.showRegisterInspector()
    }

    private func makePanel(_ tool: WorkspaceTool) -> WorkspacePanel? {
        switch tool {
        case .printer:
            guard let emulatorSession else { return nil }
            let controller = PrinterViewController(session: emulatorSession)
            printerViewController = controller
            return WorkspacePanel(tool: tool, content: controller)
        case .keyboard:
            return calculatorWindowController?.makeKeyboardPanel()
        case .assistant:
            guard let controlService, let socketPath = controlService.socketPath, let emulatorSession else { return nil }
            let controller = AIAssistantViewController(
                controlSocketPath: socketPath,
                sandboxDevice: SandboxAgent(foreground: emulatorSession, documents: documents, controlService: controlService),
                taskControl: true, documentID: documents?.assistantDocumentID
            )
            aiAssistantViewController = controller
            return WorkspacePanel(tool: tool, content: controller)
        }
    }

    @objc private func showPrinter(_ sender: Any?) {
        calculatorWindowController?.workspace.toggle(.printer)
    }

    @objc private func showKeyboard(_ sender: Any?) {
        calculatorWindowController?.workspace.toggle(.keyboard)
    }

    @objc private func showAIAssistant(_ sender: Any?) {
        calculatorWindowController?.workspace.toggle(.assistant)
    }

    @objc private func showAgentDebugger(_ sender: Any?) {
        // The debugger can inspect old runs without a ROM, an open document, or a running assistant process.
        agentDebugger.present()
    }

    @objc private func inspectAgentRun(_ notification: Notification) {
        guard let id = notification.object as? UUID else { return }
        agentDebugger.present(runID: id)
    }

    @objc private func stopAssistant(_ sender: Any?) {
        controlService?.endControlTask()
        aiAssistantViewController?.cancelTask()
        sandbox.stop()
    }

    @objc private func undoAgentOperation(_ sender: Any?) {
        guard let controlService, let calculatorWindowController else { return }
        do { try calculatorWindowController.undoAgentOperation(using: controlService) }
        catch {
            let alert = NSAlert()
            alert.messageText = L10n.calculator("control.undoFailed")
            alert.informativeText = error.localizedDescription
            alert.runModal()
        }
    }

    private func visiblePrinter() -> PrinterViewController? {
        guard let workspace = calculatorWindowController?.workspace else { return nil }
        workspace.show(.printer)
        return workspace.placement(of: .printer) == .docked ? printerViewController : nil
    }

    @objc private func openPrinterData(_ sender: Any?) {
        visiblePrinter()?.chooseAndLoadRawData()
    }

    @objc private func savePrinterData(_ sender: Any?) {
        visiblePrinter()?.chooseAndSaveRawData()
    }

    @objc private func copyPrinterPaper(_ sender: Any?) {
        visiblePrinter()?.copyPaper()
    }

    @objc private func exportPrinterPNG(_ sender: Any?) {
        visiblePrinter()?.chooseAndExportPNG()
    }

    @objc private func exportPrinterPDF(_ sender: Any?) {
        visiblePrinter()?.chooseAndExportPDF()
    }

    @objc private func printPrinterPaper(_ sender: Any?) {
        visiblePrinter()?.printPaper()
    }

    func configureMenus() {
        installMainMenu()
        NotificationCenter.default.addObserver(self, selector: #selector(installMainMenu),
                                               name: L10n.didChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(inspectAgentRun(_:)),
                                               name: .agentDebuggerRequested, object: nil)
    }

    @objc private func installMainMenu() {
        let mainMenu = NSMenu()

        let applicationItem = NSMenuItem()
        mainMenu.addItem(applicationItem)
        let applicationMenu = NSMenu()
        applicationMenu.addItem(
            withTitle: L10n.app("menu.about"),
            action: #selector(showAbout(_:)),
            keyEquivalent: ""
        ).target = self
        applicationMenu.addItem(.separator())
        let prefsItem = applicationMenu.addItem(
            withTitle: L10n.app("menu.preferences"),
            action: #selector(showPreferences(_:)),
            keyEquivalent: ","
        )
        prefsItem.target = self
        applicationMenu.addItem(.separator())
        applicationMenu.addItem(
            withTitle: L10n.app("menu.quit"),
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        applicationItem.submenu = applicationMenu

        let fileItem = NSMenuItem()
        mainMenu.addItem(fileItem)
        let fileMenu = NSMenu(title: L10n.app("menu.file"))
        let newItem = fileMenu.addItem(
            withTitle: L10n.app("menu.newCalculator"),
            action: #selector(newCalculator(_:)),
            keyEquivalent: "n"
        )
        newItem.target = self
        let openItem = fileMenu.addItem(
            withTitle: L10n.app("menu.openCalculator"),
            action: #selector(openCalculator(_:)),
            keyEquivalent: "o"
        )
        openItem.target = self
        let recent = fileMenu.addItem(withTitle: L10n.app("menu.openRecent"), action: nil, keyEquivalent: "")
        recent.submenu = recentDocuments.makeMenu()
        #if MAC50G_SATURNCORE
        let inTrial = calculatorWindowController?.saturnPilot != nil
        recent.isHidden = inTrial
        fileMenu.addItem(.separator())
        let pilot = fileMenu.addItem(withTitle: L10n.app("menu.saturnPilot"),
                                     action: #selector(toggleSaturnCore(_:)), keyEquivalent: "")
        pilot.target = self
        pilot.state = inTrial ? .on : .off
        #endif

        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: L10n.app("menu.close"), action: #selector(NSWindow.performClose(_:)),
                         keyEquivalent: "w")
        let save = fileMenu.addItem(withTitle: L10n.app("menu.save"), action: #selector(saveCalculator(_:)),
                                    keyEquivalent: "s")
        save.target = self
        let saveAs = fileMenu.addItem(withTitle: L10n.app("menu.saveAs"), action: #selector(saveCalculatorAs(_:)),
                                      keyEquivalent: "S")
        saveAs.keyEquivalentModifierMask = [.command, .shift]
        saveAs.target = self

        fileMenu.addItem(.separator())

        let resetItem = fileMenu.addItem(
            withTitle: L10n.app("menu.reset"),
            action: #selector(resetCalculatorMemory(_:)),
            keyEquivalent: ""
        )
        resetItem.target = self

        fileMenu.addItem(.separator())

        let openPrinterItem = fileMenu.addItem(
            withTitle: L10n.app("menu.openPrinter"),
            action: #selector(openPrinterData(_:)),
            keyEquivalent: "o"
        )
        openPrinterItem.keyEquivalentModifierMask = [.command, .option]
        openPrinterItem.target = self

        let savePrinterItem = fileMenu.addItem(
            withTitle: L10n.app("menu.savePrinter"),
            action: #selector(savePrinterData(_:)),
            keyEquivalent: "s"
        )
        savePrinterItem.keyEquivalentModifierMask = [.command, .option]
        savePrinterItem.target = self

        fileMenu.addItem(.separator())

        let exportPNGItem = fileMenu.addItem(
            withTitle: L10n.app("menu.png"),
            action: #selector(exportPrinterPNG(_:)),
            keyEquivalent: ""
        )
        exportPNGItem.target = self

        let exportPDFItem = fileMenu.addItem(
            withTitle: L10n.app("menu.pdf"),
            action: #selector(exportPrinterPDF(_:)),
            keyEquivalent: ""
        )
        exportPDFItem.target = self

        let printPrinterItem = fileMenu.addItem(
            withTitle: L10n.app("menu.print"),
            action: #selector(printPrinterPaper(_:)),
            keyEquivalent: "p"
        )
        printPrinterItem.target = self

        fileMenu.addItem(.separator())

        let newSDItem = fileMenu.addItem(
            withTitle: L10n.app("menu.newSD"),
            action: #selector(newSDCard(_:)),
            keyEquivalent: ""
        )
        newSDItem.target = self

        let insertSDItem = fileMenu.addItem(
            withTitle: L10n.app("menu.insertSD"),
            action: #selector(insertSDCard(_:)),
            keyEquivalent: ""
        )
        insertSDItem.target = self

        let ejectSDItem = fileMenu.addItem(
            withTitle: L10n.app("menu.ejectSD"),
            action: #selector(ejectSDCard(_:)),
            keyEquivalent: ""
        )
        ejectSDItem.target = self

        fileItem.submenu = fileMenu

        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: L10n.app("menu.edit"))
        let undoAgent = editMenu.addItem(withTitle: L10n.calculator("control.undo"),
                                          action: #selector(undoAgentOperation(_:)), keyEquivalent: "")
        undoAgent.target = self
        undoAgent.toolTip = L10n.calculator("control.undoScope")
        editMenu.addItem(.separator())
        editMenu.addItem(
            withTitle: L10n.app("menu.copy"),
            action: #selector(NSText.copy(_:)),
            keyEquivalent: "c"
        )
        editMenu.addItem(
            withTitle: L10n.app("menu.selectAll"),
            action: #selector(NSText.selectAll(_:)),
            keyEquivalent: "a"
        )
        editMenu.addItem(.separator())
        let copyPrinterItem = editMenu.addItem(
            withTitle: L10n.app("menu.copyPrinter"),
            action: #selector(copyPrinterPaper(_:)),
            keyEquivalent: "c"
        )
        copyPrinterItem.keyEquivalentModifierMask = [.command, .option]
        copyPrinterItem.target = self
        editItem.submenu = editMenu

        let windowItem = NSMenuItem()
        mainMenu.addItem(windowItem)
        let windowMenu = NSMenu(title: L10n.app("menu.window"))
        windowMenu.addItem(
            withTitle: L10n.app("menu.minimize"),
            action: #selector(NSWindow.performMiniaturize(_:)),
            keyEquivalent: "m"
        )
        windowMenu.addItem(
            withTitle: L10n.app("menu.zoom"),
            action: #selector(NSWindow.performZoom(_:)),
            keyEquivalent: ""
        )
        windowMenu.addItem(.separator())
        let registersItem = windowMenu.addItem(
            withTitle: L10n.app("menu.registers"),
            action: #selector(showRegisters(_:)),
            keyEquivalent: "r"
        )
        registersItem.keyEquivalentModifierMask = [.command, .shift]
        registersItem.target = self
        let viewItem = NSMenuItem()
        mainMenu.insertItem(viewItem, at: mainMenu.index(of: windowItem))
        let viewMenu = NSMenu(title: L10n.app("menu.view"))
        viewItem.submenu = viewMenu
        let printerItem = viewMenu.addItem(
            withTitle: L10n.app("menu.printer"),
            action: #selector(showPrinter(_:)),
            keyEquivalent: "p"
        )
        printerItem.keyEquivalentModifierMask = [.command, .shift]
        printerItem.target = self
        viewMenu.addItem(withTitle: WorkspaceTool.keyboard.title, action: #selector(showKeyboard(_:)),
                         keyEquivalent: "").target = self
        let aiItem = viewMenu.addItem(
            withTitle: L10n.app("menu.assistant"),
            action: #selector(showAIAssistant(_:)),
            keyEquivalent: "a"
        )
        aiItem.keyEquivalentModifierMask = [.command, .shift]
        aiItem.target = self
        // As for Save As, AppKit expects an uppercase equivalent with Shift. A modifier mask alone cannot trigger it.
        let debugItem = viewMenu.addItem(withTitle: L10n.app("debug.title"),
                                         action: #selector(showAgentDebugger(_:)), keyEquivalent: "D")
        debugItem.keyEquivalentModifierMask = [.command, .shift]
        debugItem.target = self
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: L10n.app("menu.stop"), action: #selector(stopAssistant(_:)),
                         keyEquivalent: "").target = self
        windowItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        #if MAC50G_SATURNCORE
        let inTrial = calculatorWindowController?.saturnPilot != nil
        if menuItem.action == #selector(toggleSaturnCore(_:)) {
            menuItem.state = inTrial ? .on : .off
            return inTrial || canStartSaturnPilot
        }
        if inTrial { return menuItem.action == #selector(showAbout(_:)) }
        #endif
        if menuItem.action == #selector(undoAgentOperation(_:)) {
            return controlService?.canUndoAgent == true && documents?.busy != true
        }
        // Keep license and source links available on the welcome screen before a calculator loads.
        if menuItem.action == #selector(showAbout(_:)) || menuItem.action == #selector(showAgentDebugger(_:)) { return true }
        if menuItem.action == #selector(newCalculator(_:)) || menuItem.action == #selector(openCalculator(_:)) {
            return documents?.busy == false
        }
        if menuItem.action == #selector(saveCalculator(_:)) || menuItem.action == #selector(saveCalculatorAs(_:)) {
            return documents?.current != nil && documents?.busy == false
        }
        if documents != nil && documents?.current == nil {
            return menuItem.action == #selector(showPreferences(_:))
        }
        if emulatorSession?.model == HPEmu48LegacyModel48GX,
           let action = menuItem.action,
           [#selector(newSDCard(_:)), #selector(insertSDCard(_:)),
            #selector(ejectSDCard(_:))].contains(action) {
            return false
        }
        let tool: WorkspaceTool? = switch menuItem.action {
        case #selector(showPrinter(_:)): .printer
        case #selector(showKeyboard(_:)): .keyboard
        case #selector(showAIAssistant(_:)): .assistant
        default: nil
        }
        if let tool {
            let hidden = calculatorWindowController?.workspace.placement(of: tool) == .hidden
            menuItem.title = L10n.app(hidden ? "menu.show" : "menu.hide", tool.title)
            switch tool {
            case .printer: return true
            case .keyboard: return calculatorWindowController?.workspace.keyboardAvailable == true
            case .assistant: return controlService != nil
            }
        }
        if menuItem.action == #selector(stopAssistant(_:)) { return aiAssistantViewController != nil }
        if menuItem.action == #selector(resetCalculatorMemory(_:)) {
            return calculatorWindowController?.canResetCalculatorMemory == true
        }
        return true
    }
}

private enum AppDebugCommandError: LocalizedError {
    case unknownKey(String)
    case printerClearFailed
    case timeout

    var errorDescription: String? {
        switch self {
        case .unknownKey(let keyName):
            return "Unknown debug key '\(keyName)'; use an HP50gKey case name such as on, one, leftShift or enter."
        case .printerClearFailed:
            return "The HP 82240B printer paper could not be cleared."
        case .timeout:
            return "The debug command reached --debug-timeout-ms."
        }
    }
}

private enum PrinterDebugDumpFormat {
    case raw
    case png
    case pdf

    init(pathExtension: String) throws {
        switch pathExtension.lowercased() {
        case "bin", "raw":
            self = .raw
        case "png":
            self = .png
        case "pdf":
            self = .pdf
        default:
            throw PrinterDebugDumpError.unsupportedExtension(pathExtension)
        }
    }
}

private enum PrinterDebugDumpError: LocalizedError {
    case unsupportedExtension(String)

    var errorDescription: String? {
        switch self {
        case .unsupportedExtension(let pathExtension):
            return "Unsupported printer dump extension '.\(pathExtension)'; use .bin, .raw, .png or .pdf."
        }
    }
}
