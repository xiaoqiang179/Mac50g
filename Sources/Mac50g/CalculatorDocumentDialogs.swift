import AppKit
import Mac50gL10n
import UniformTypeIdentifiers

/// Finish cancelable choices before writing or handing off. Tests can substitute panels while using the same document flow.
@MainActor
class CalculatorDocumentDialogs {
    enum Leave { case save, discard, cancel }
    enum Migration { case restore, fresh, cancel }
    enum Recovery { case restore, discard, later }

    var automaticallySave: Bool { AppSettings.shared.autoSaveState }
    private var documentType: UTType { UTType(filenameExtension: "mac50g") ?? .data }

    func chooseROM() -> URL? {
        let panel = NSOpenPanel()
        panel.title = L10n.app("menu.newCalculator")
        panel.message = L10n.calculator("rom.choose")
        panel.prompt = L10n.calculator("rom.load")
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        return panel.runModal() == .OK ? panel.url : nil
    }

    func chooseDocument() -> URL? {
        let panel = NSOpenPanel()
        panel.title = L10n.calculator("document.open")
        panel.allowedContentTypes = [documentType]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        return panel.runModal() == .OK ? panel.url : nil
    }

    func saveDestination(name: String, previous: URL?) -> URL? {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [documentType]
        panel.canCreateDirectories = true
        panel.message = L10n.calculator("document.includesROM")
        let proposed = previous == nil ? name : L10n.calculator("document.copy", name)
        panel.nameFieldStringValue = proposed + ".mac50g"
        panel.directoryURL = previous?.deletingLastPathComponent()
        return panel.runModal() == .OK ? panel.url : nil
    }

    func sandboxDestination() -> URL? {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [documentType]
        panel.canCreateDirectories = true
        panel.title = L10n.calculator("document.sandboxSave")
        panel.prompt = L10n.calculator("document.sandboxSave")
        panel.message = L10n.calculator("document.sandboxDetail")
        panel.nameFieldStringValue = L10n.calculator("document.sandboxName") + ".mac50g"
        return panel.runModal() == .OK ? panel.url : nil
    }

    func beforeLeaving(name: String) -> Leave {
        switch ask(L10n.calculator("document.saveQuestion", name), detail: "document.saveDetail",
                   buttons: ["document.save", "document.discard", "action.cancel"]) {
        case .alertFirstButtonReturn: return .save
        case .alertSecondButtonReturn: return .discard
        default: return .cancel
        }
    }

    func importLegacy() -> Migration {
        switch ask(L10n.calculator("document.importQuestion"), detail: "document.importDetail",
                   buttons: ["document.import", "document.fresh", "action.cancel"]) {
        case .alertFirstButtonReturn: return .restore
        case .alertSecondButtonReturn: return .fresh
        default: return .cancel
        }
    }

    func ignoreDamagedLegacy() -> Bool {
        ask(L10n.calculator("document.legacyDamaged"), detail: "document.legacyDetail",
            buttons: ["document.fresh", "action.cancel"]) == .alertFirstButtonReturn
    }

    func confirmShared50g() -> Bool {
        ask(L10n.calculator("document.shared"), detail: "document.sharedDetail",
            buttons: ["document.use50g", "action.cancel"]) == .alertFirstButtonReturn
    }

    func recoveryChoice(modified: Date) -> Recovery {
        switch ask(L10n.calculator("document.recovery", modified.formatted()), detail: "document.recoveryDetail",
                   buttons: ["document.restore", "document.removeRecovery", "document.later"]) {
        case .alertFirstButtonReturn: return .restore
        case .alertSecondButtonReturn: return .discard
        default: return .later
        }
    }

    func report(_ error: Error) {
        CalculatorErrorMessage.alert(for: error).runModal()
    }

    private func ask(_ title: String, detail: String, buttons: [String]) -> NSApplication.ModalResponse {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = L10n.calculator(detail)
        for key in buttons {
            let button = alert.addButton(withTitle: L10n.calculator(key))
            if key == "action.cancel" || key == "document.later" { button.keyEquivalent = "\u{1b}" }
            if key == "document.discard" || key == "document.removeRecovery" { button.hasDestructiveAction = true }
        }
        return alert.runModal()
    }
}

/// Let users open an existing document without first supplying a ROM.
@MainActor
final class CalculatorWelcomeController: NSViewController {
    var onNew: (() -> Void)?
    var onOpen: (() -> Void)?
    private let hint = NSTextField(wrappingLabelWithString: "")
    private let newButton = NSButton()
    private let openButton = NSButton()

    override func loadView() {
        view = NSView()
        let icon = NSImageView()
        icon.image = NSApp.applicationIconImage
        icon.imageScaling = .scaleProportionallyUpOrDown
        let title = NSTextField(labelWithString: L10n.app("app.name"))
        title.font = .systemFont(ofSize: 28, weight: .bold)
        hint.textColor = .secondaryLabelColor
        hint.alignment = .center
        hint.font = .systemFont(ofSize: 14)
        for button in [newButton, openButton] {
            button.target = self
            button.bezelStyle = .rounded
            button.controlSize = .large
            button.font = .systemFont(ofSize: 14, weight: .medium)
            button.widthAnchor.constraint(equalToConstant: 248).isActive = true
        }
        newButton.action = #selector(create)
        newButton.keyEquivalent = "\r"
        openButton.action = #selector(open)
        let stack = NSStackView(views: [icon, title, hint, newButton, openButton])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 10
        stack.setCustomSpacing(26, after: hint)
        view.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 112),
            icon.heightAnchor.constraint(equalTo: icon.widthAnchor),
            hint.widthAnchor.constraint(equalToConstant: 320),
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -20)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(localize),
                                               name: L10n.didChange, object: nil)
        localize()
    }

    @objc private func localize() {
        hint.stringValue = L10n.calculator("document.welcome")
        newButton.title = L10n.app("menu.newCalculator")
        openButton.title = L10n.calculator("document.open")
    }

    @objc private func create() { onNew?() }
    @objc private func open() { onOpen?() }
}
