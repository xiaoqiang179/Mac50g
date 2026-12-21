import AppKit
import Emu48LegacyCore
import Mac50gHost
import Mac50gL10n

/// 一扇主窗口只拥有一台运行中的计算器。先验证输入，交换成功后才改变文档身份。
@MainActor
final class CalculatorDocumentCoordinator: NSObject {
    enum DocumentIssue: LocalizedError {
        case fileChanged
        case invalidDestination

        var errorDescription: String? {
            switch self {
            case .fileChanged: L10n.calculator("document.changed")
            case .invalidDestination: L10n.calculator("document.invalidDestination")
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

    /// 原子保存会替换文件，关闭时不应静默覆盖在 Finder 或另一进程中替换过的版本。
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
    private(set) var busy = false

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

    /// Finder 明确指定的文件优先。恢复副本和原文件必须能独立打开。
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

    /// 避免在面板的嵌套事件循环中重入另一个打开、保存或退出操作。
    @discardableResult
    private func perform(_ action: () throws -> Void) -> Bool {
        guard !busy else { return false }
        busy = true
        defer { busy = false }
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

    private func mayLeave() throws -> Bool {
        guard let current else { return true }
        controller.cancelKeyboardInput()
        if current.url != nil && dialogs.automaticallySave {
            return try requestSave(as: false)
        }
        switch dialogs.beforeLeaving(name: current.name) {
        case .save: return try requestSave(as: false)
        case .discard: return true
        case .cancel: return false
        }
    }

    private func requestSave(as copy: Bool) throws -> Bool {
        guard let current else { return false }
        let destination: URL?
        if copy || current.url == nil {
            destination = dialogs.saveDestination(name: current.name, previous: current.url)
        } else {
            destination = current.url
        }
        guard let destination else { return false }
        try save(to: destination)
        return true
    }

    func save(to destination: URL) throws {
        guard let current else { throw EmulatorSession.SessionError.noROMLoaded }
        let url = destination.standardizedFileURL.resolvingSymlinksInPath()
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
        if let key = current.migrationKey { defaults.set(true, forKey: key) }
        removeRecoveryCopy()
        if !sameFile { remember(url) }
        updateTitle()
    }

    func openDocument(at source: URL) throws {
        guard source.isFileURL, source.pathExtension.lowercased() == "mac50g" else {
            throw CalculatorDocument.DocumentError.malformed
        }
        let url = source.standardizedFileURL.resolvingSymlinksInPath()
        if current?.url == url {
            controller.showWindow(nil)
            return
        }
        let revision = try Revision(url)
        let document = try CalculatorDocument.read(from: url)
        guard try mayLeave() else { return }
        // 保存旧机器时可能在“另存为”面板中选中了正在打开的目标。
        guard revision == (try? Revision(url)) else { throw DocumentIssue.fileChanged }
        try activate(Active(id: document.id, model: document.model, rom: document.rom, url: url,
                            revision: revision, migrationKey: nil), snapshot: document.snapshot)
    }

    func create(from url: URL, expected: HPEmu48LegacyModel? = nil) throws {
        let data = try CalculatorROM.read(at: url)
        let model: HPEmu48LegacyModel
        do {
            model = try CalculatorROM.detectModel(in: data)
        } catch CalculatorROM.DetectionError.ambiguous {
            // 经典 49G 与一些 50g 套件的镜像完全相同。只在新建时询问。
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

    @objc private func updateTitle() {
        guard let current else { return }
        controller.showDocumentName(current.name, url: current.url)
    }

    // 周期性副本永远不写用户文档。每次打开独立分配路径，防止复制的文档共用旧的恢复点。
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
