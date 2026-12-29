import AppKit
import Emu48LegacyCore
import Mac50gHost
import Mac50gL10n

/// Each window owns one calculator. Validate inputs first and update document identity only after a successful swap.
@MainActor
final class CalculatorDocumentCoordinator: NSObject {
    enum DocumentIssue: LocalizedError {
        case fileChanged
        case invalidDestination
        case sandboxNew
        case sandboxUnavailable
        case controlBusy
        #if MAC50G_SATURNCORE
        case pilotActive
        #endif

        var errorDescription: String? {
            switch self {
            case .fileChanged: L10n.calculator("document.changed")
            case .invalidDestination: L10n.calculator("document.invalidDestination")
            case .sandboxNew: L10n.calculator("document.sandboxNew")
            case .sandboxUnavailable: L10n.calculator("document.sandboxUnavailable")
            case .controlBusy: L10n.calculator("document.controlBusy")
            #if MAC50G_SATURNCORE
            case .pilotActive: L10n.app("pilot.open")
            #endif
            }
        }
    }

    struct Active {
        let id: UUID
        let model: HPEmu48LegacyModel
        let rom: Data
        let url: URL?
        fileprivate let revision: Revision?
        fileprivate let migrationKey: String?

        var name: String {
            url?.deletingPathExtension().lastPathComponent ?? L10n.calculator("document.untitled")
        }

        @MainActor func capture(in session: EmulatorSession, id: UUID) throws -> CalculatorDocument {
            try CalculatorDocument(id: id, model: model, rom: rom, snapshot: session.captureDocumentSnapshot())
        }
    }

    /// Atomic saves replace files. Detect replacement by Finder or another process before autosaving on close.
    fileprivate struct Revision: Equatable {
        let fileNumber: UInt64
        let modified: Date
        let size: UInt64

        init(_ url: URL) throws {
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            guard let number = attributes[.systemFileNumber] as? NSNumber,
                  let date = attributes[.modificationDate] as? Date,
                  let bytes = attributes[.size] as? NSNumber else {
                throw DocumentIssue.invalidDestination
            }
            fileNumber = number.uint64Value
            modified = date
            size = bytes.uint64Value
        }
    }

    private let controller: CalculatorWindowController
    private let recent: RecentCalculatorMenu
    private let dialogs: CalculatorDocumentDialogs
    private let defaults: UserDefaults
    private let recoveryDirectory: URL
    private var recoveryURL: URL?
    private var recoveryTimer: Timer?
    private static let lastKey = "LastCalculatorDocument"
    private(set) var current: Active?
    // Restoring a docked assistant can start its sidecar from inside activateDocument.
    private var activatingID: UUID?
    var assistantDocumentID: UUID? { activatingID ?? current?.id }
    var onDocumentFork: ((UUID) -> Void)?
    private var performing = false
    var busy: Bool {
        #if MAC50G_SATURNCORE
        if controller.saturnPilot != nil { return true }
        #endif
        return performing
    }
    private(set) var activatingSandbox = false
    var reserveControl: (() throws -> () -> Void)?

    init(controller: CalculatorWindowController, recent: RecentCalculatorMenu,
         dialogs: CalculatorDocumentDialogs = CalculatorDocumentDialogs(), defaults: UserDefaults = .standard,
         applicationSupport: URL = .applicationSupportDirectory) {
        self.controller = controller
        self.recent = recent
        self.dialogs = dialogs
        self.defaults = defaults
        recoveryDirectory = applicationSupport.appendingPathComponent("Mac50g/Recovery", isDirectory: true)
        super.init()
        recent.onOpen = { [weak self] in self?.open(url: $0) }
        recent.onClear = { [weak self] in self?.defaults.removeObject(forKey: Self.lastKey) }
        NotificationCenter.default.addObserver(self, selector: #selector(updateTitle),
                                               name: L10n.didChange, object: nil)
    }

    /// Honor explicit Finder requests first. The original file and recovery copy must open independently.
    func launch(document: URL?, rom: URL?, expected: HPEmu48LegacyModel? = nil) {
        if let document {
            open(url: document)
        } else if let rom {
            perform { try create(from: rom, expected: expected) }
        } else {
            perform {
                if try offerRecovery() { return }
                guard let url = defaults.url(forKey: Self.lastKey) else { return }
                guard FileManager.default.fileExists(atPath: url.path) else {
                    defaults.removeObject(forKey: Self.lastKey)
                    return
                }
                try openDocument(at: url)
            }
        }
        if current == nil {
            let welcome = CalculatorWelcomeController()
            welcome.onNew = { [weak self] in self?.newCalculator() }
            welcome.onOpen = { [weak self] in self?.open() }
            controller.workspace.controls.isHidden = true
            controller.window?.title = L10n.app("app.name")
            controller.workspace.replaceCalculator(with: welcome, native: true, initial: true)
        }
    }

    func newCalculator() {
        perform {
            guard let rom = dialogs.chooseROM() else { return }
            try create(from: rom)
        }
    }

    func open(url: URL? = nil) {
        perform {
            guard let file = url ?? dialogs.chooseDocument() else { return }
            try openDocument(at: file)
        }
    }

    func save(as copy: Bool = false) {
        perform { _ = try requestSave(as: copy) }
    }

    /// Ask before consuming the private machine. A second cancellation at the normal save prompt keeps both documents.
    @discardableResult
    func openSandbox(_ takeDocument: @MainActor () async throws -> CalculatorDocument) async -> Bool {
        let session = controller.session
        guard !busy, session.documentMode, let original = current, original.model == HPEmu48LegacyModel50g else {
            return false
        }
        performing = true
        defer { performing = false }
        do {
            guard !Task.isCancelled, let destination = dialogs.sandboxDestination() else { return false }
            let url = try newSandboxURL(destination)
            try Task.checkCancellation()
            let release: (() -> Void)?
            do { release = try reserveControl?() }
            catch { throw DocumentIssue.controlBusy }
            defer { release?() }
            let document: CalculatorDocument
            do { document = try await takeDocument() }
            catch is CancellationError { return false }
            catch { throw DocumentIssue.sandboxUnavailable }
            try Task.checkCancellation()
            guard current?.id == original.id, controller.session === session, document.id != original.id,
                  document.model == original.model, document.rom == original.rom else { throw DocumentIssue.sandboxUnavailable }
            do { try document.writeNew(to: url) }
            catch CocoaError.fileWriteFileExists { throw DocumentIssue.sandboxNew }
            return try switchDocument(at: url, verifying: document)
        } catch is CancellationError {
            return false
        } catch {
            if !Task.isCancelled { dialogs.report(error) }
            return false
        }
    }

    private func newSandboxURL(_ destination: URL) throws -> URL {
        guard destination.isFileURL, !destination.hasDirectoryPath, destination.pathExtension.lowercased() == "mac50g"
        else { throw DocumentIssue.invalidDestination }
        // Resolve the directory only. Following the leaf would let a dangling link choose the output name.
        let directory = destination.standardizedFileURL.deletingLastPathComponent().resolvingSymlinksInPath()
        let attributes = try directory.resourceValues(forKeys: [.isDirectoryKey, .isWritableKey])
        guard attributes.isDirectory == true, attributes.isWritable == true else { throw DocumentIssue.invalidDestination }
        let url = directory.appendingPathComponent(destination.lastPathComponent, isDirectory: false)
        var info = stat()
        guard directory.path != recoveryDirectory.resolvingSymlinksInPath().path,
              current?.url?.path.caseInsensitiveCompare(url.path) != .orderedSame,
              lstat(url.path, &info) != 0, errno == ENOENT else { throw DocumentIssue.sandboxNew }
        return url
    }

    /// Prevent reentrant open, save, or quit operations in a panel’s nested event loop.
    @discardableResult
    private func perform(_ action: () throws -> Void) -> Bool {
        guard !busy else { return false }
        performing = true
        defer { performing = false }
        do {
            try action()
            return true
        } catch {
            dialogs.report(error)
            return false
        }
    }

    func prepareToTerminate() -> Bool {
        var approved = false
        let finished = perform {
            guard try mayLeave() else { return }
            endRecovery()
            approved = true
        }
        return finished && approved
    }

    private func mayLeave(protecting incoming: URL? = nil) throws -> Bool {
        guard let current else { return true }
        controller.cancelKeyboardInput()
        if current.url != nil && dialogs.automaticallySave {
            return try requestSave(as: false, protecting: incoming)
        }
        switch dialogs.beforeLeaving(name: current.name) {
        case .save: return try requestSave(as: false, protecting: incoming)
        case .discard: return true
        case .cancel: return false
        }
    }

    private func requestSave(as copy: Bool, protecting incoming: URL? = nil) throws -> Bool {
        guard let current else { return false }
        if incoming != nil { try Task.checkCancellation() }
        let destination: URL?
        if copy || current.url == nil {
            destination = dialogs.saveDestination(name: current.name, previous: current.url)
        } else {
            destination = current.url
        }
        guard let destination else { return false }
        if let incoming {
            try Task.checkCancellation()
            // The old, untitled calculator's Save As panel can select the newly published file or a link to it.
            let url = destination.standardizedFileURL.resolvingSymlinksInPath()
            var target = stat(), saved = stat()
            guard stat(incoming.path, &saved) == 0 else { throw DocumentIssue.fileChanged }
            guard url != incoming, stat(url.path, &target) != 0 ||
                target.st_dev != saved.st_dev || target.st_ino != saved.st_ino else { throw DocumentIssue.sandboxNew }
        }
        try save(to: destination)
        return true
    }

    func save(to destination: URL) throws {
        #if MAC50G_SATURNCORE
        guard controller.saturnPilot == nil else { throw DocumentIssue.pilotActive }
        #endif
        guard let current else { throw EmulatorSession.SessionError.noROMLoaded }
        let url = destination.standardizedFileURL.resolvingSymlinksInPath()
        // A replaced link must not silently turn an in-place save into Save As on another file.
        if destination == current.url && url != current.url { throw DocumentIssue.fileChanged }
        guard url.isFileURL, url.pathExtension.lowercased() == "mac50g",
              url.deletingLastPathComponent().path != recoveryDirectory.resolvingSymlinksInPath().path else {
            throw DocumentIssue.invalidDestination
        }
        let sameFile = current.url == url
        if sameFile && current.revision != (try? Revision(url)) { throw DocumentIssue.fileChanged }
        let id = current.url == nil || sameFile ? current.id : UUID()
        let document = try current.capture(in: controller.session, id: id)
        try document.write(to: url)
        let revision = try Revision(url)
        self.current = Active(id: id, model: current.model, rom: current.rom, url: url,
                              revision: revision, migrationKey: nil)
        if id != current.id { onDocumentFork?(id) }
        if let key = current.migrationKey { defaults.set(true, forKey: key) }
        removeRecoveryCopy()
        if !sameFile { remember(url) }
        updateTitle()
    }

    func openDocument(at source: URL) throws {
        _ = try switchDocument(at: source, verifying: nil)
    }

    private func switchDocument(at source: URL, verifying expected: CalculatorDocument?) throws -> Bool {
        guard source.isFileURL, source.pathExtension.lowercased() == "mac50g" else {
            throw CalculatorDocument.DocumentError.malformed
        }
        let url = source.standardizedFileURL.resolvingSymlinksInPath()
        if expected != nil && source.path != url.path { throw DocumentIssue.fileChanged }
        if current?.url == url {
            guard expected == nil else { throw DocumentIssue.sandboxNew }
            controller.showWindow(nil)
            return true
        }
        let revision = try Revision(url)
        let document = try CalculatorDocument.read(from: url)
        if let expected {
            try Task.checkCancellation()
            guard document == expected else { throw DocumentIssue.fileChanged }
        }
        guard try mayLeave(protecting: expected == nil ? nil : url) else { return false }
        // Saving the old calculator may have selected the incoming target in the Save As panel.
        guard revision == (try? Revision(url)) else { throw DocumentIssue.fileChanged }
        if expected != nil { try Task.checkCancellation() }
        // Replacing the panel must not cancel the request that just saved this document.
        activatingSandbox = expected != nil
        defer { activatingSandbox = false }
        try activate(Active(id: document.id, model: document.model, rom: document.rom, url: url,
                            revision: revision, migrationKey: nil), snapshot: document.snapshot)
        return true
    }

    func create(from url: URL, expected: HPEmu48LegacyModel? = nil) throws {
        let data = try CalculatorROM.read(at: url)
        let model: HPEmu48LegacyModel
        do {
            model = try CalculatorROM.detectModel(in: data)
        } catch CalculatorROM.DetectionError.ambiguous {
            // Classic 49G and some 50g packages use identical images. Ask only when creating a calculator.
            guard dialogs.confirmShared50g() else { return }
            model = try CalculatorROM.detectModel(in: data, declaredModel: HPEmu48LegacyModel50g)
        }
        if let expected, model != expected { throw CalculatorROM.DetectionError.modelMismatch }
        let rom = try EmulatorSession.prepareROM(data, model: model)
        let key = "ImportedState.\(model.rawValue)." + MachineStateStore.hexDigest(of: rom)
        var snapshot: Data?
        var migrationKey: String?
        if !defaults.bool(forKey: key) {
            do {
                if let previous = try controller.session.legacySnapshot(for: rom, model: model) {
                    switch dialogs.importLegacy() {
                    case .restore: snapshot = previous; migrationKey = key
                    case .fresh: break
                    case .cancel: return
                    }
                }
            } catch {
                guard dialogs.ignoreDamagedLegacy() else { return }
            }
        }
        guard try mayLeave() else { return }
        try activate(Active(id: UUID(), model: model, rom: rom, url: nil, revision: nil,
                            migrationKey: migrationKey), snapshot: snapshot)
    }

    private func activate(_ next: Active, snapshot: Data?) throws {
        activatingID = next.id
        defer { activatingID = nil }
        try controller.activateDocument(rom: next.rom, model: next.model, snapshot: snapshot)
        endRecovery()
        current = next
        controller.workspace.controls.isHidden = false
        if let url = next.url {
            remember(url)
        } else {
            defaults.removeObject(forKey: Self.lastKey)
        }
        updateTitle()
        scheduleRecovery()
    }

    private func remember(_ url: URL) {
        defaults.set(url, forKey: Self.lastKey)
        recent.record(url)
    }

    @objc func updateTitle() {
        #if MAC50G_SATURNCORE
        guard controller.saturnPilot == nil else { return }
        #endif
        guard let current else { return }
        controller.showDocumentName(current.name, url: current.url)
    }

    // Give each open its own recovery path, separate from the user file and any duplicate’s checkpoint.
    private func scheduleRecovery() {
        let interval = AppSettings.shared.autosaveInterval
        guard interval > 0 else { return }
        let id = current?.id
        recoveryTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] timer in
            guard self != nil else { timer.invalidate(); return }
            Task { @MainActor [weak self] in
                guard let self, self.recoveryTimer != nil, self.current?.id == id, !self.busy else { return }
                do { try self.checkpoint() }
                catch { NSLog("Mac50g recovery: %@", error.localizedDescription) }
            }
        }
    }

    func checkpoint() throws {
        #if MAC50G_SATURNCORE
        guard controller.saturnPilot == nil else { return }
        #endif
        guard let current else { return }
        let url = recoveryURL ?? recoveryDirectory.appendingPathComponent(UUID().uuidString + ".mac50g")
        try FileManager.default.createDirectory(at: recoveryDirectory, withIntermediateDirectories: true)
        try current.capture(in: controller.session, id: current.id).write(to: url)
        recoveryURL = url
    }

    private func removeRecoveryCopy() {
        if let recoveryURL { try? FileManager.default.removeItem(at: recoveryURL) }
        recoveryURL = nil
    }

    private func endRecovery() {
        recoveryTimer?.invalidate()
        recoveryTimer = nil
        removeRecoveryCopy()
    }

    private func offerRecovery() throws -> Bool {
        let files = FileManager.default
        guard files.fileExists(atPath: recoveryDirectory.path) else { return false }
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .isRegularFileKey, .isSymbolicLinkKey]
        let candidates = try files.contentsOfDirectory(at: recoveryDirectory,
            includingPropertiesForKeys: Array(keys), options: .skipsHiddenFiles)
            .compactMap { url -> (URL, Date)? in
                guard url.pathExtension == "mac50g", UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil,
                      let values = try? url.resourceValues(forKeys: keys), values.isRegularFile == true,
                      values.isSymbolicLink != true, let date = values.contentModificationDate else { return nil }
                return (url, date)
            }
            .sorted { $0.1 > $1.1 }
        for (url, modified) in candidates {
            switch dialogs.recoveryChoice(modified: modified) {
            case .restore:
                let document = try CalculatorDocument.read(from: url)
                try activate(Active(id: UUID(), model: document.model, rom: document.rom,
                                    url: nil, revision: nil, migrationKey: nil), snapshot: document.snapshot)
                recoveryURL = url
                return true
            case .discard:
                try files.removeItem(at: url)
            case .later: return false
            }
        }
        return false
    }
}
