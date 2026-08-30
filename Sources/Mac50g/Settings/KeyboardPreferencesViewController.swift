import AppKit
import Mac50gHost

/// 原生快捷键编辑器；读写事务由宿主注入，录制候选不进入持久化配置。
@MainActor
final class KeyboardPreferencesViewController: NSViewController, NSTableViewDataSource,
    NSTableViewDelegate, NSSearchFieldDelegate {
    private let readConfiguration: () -> KeyboardShortcutConfiguration
    private let writeConfiguration: (KeyboardShortcutConfiguration) throws -> Void
    private let reservedReason: (HostKeyStroke) -> String?
    private let cancelCalculatorInput: () -> Void
    private let activeInterfaceDescription: () -> String
    private let configurationWarning: () -> String?
    private var configuration: KeyboardShortcutConfiguration
    private var visibleKeys = HP50gKey.allCases
    private var selectedBindings: [ShortcutBinding] = []
    private var isRefreshingRows = false
    private var editingTarget: HP50gKey?
    private var editingBindingID: String?
    private let modePopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private let sourceLabel = NSTextField(wrappingLabelWithString: "")
    private let warningLabel = NSTextField(wrappingLabelWithString: "")
    private let searchField = NSSearchField()
    private let tableView = NSTableView()
    private let selectionLabel = NSTextField(labelWithString: "Select an HP key")
    private let bindingPopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private let addButton = NSButton(title: "Add…", target: nil, action: nil)
    private let editButton = NSButton(title: "Edit…", target: nil, action: nil)
    private let removeButton = NSButton(title: "Remove", target: nil, action: nil)
    private let restoreButton = NSButton(title: "Restore Key Defaults", target: nil, action: nil)
    private let restoreAllButton = NSButton(title: "Restore All Defaults…", target: nil, action: nil)
    private let recorder = ShortcutRecorderView(frame: .zero)
    private let recordingTitle = NSTextField(labelWithString: "")
    private lazy var recordingStack = NSStackView(views: [recordingTitle, recorder])

    init(
        readConfiguration: @escaping () -> KeyboardShortcutConfiguration,
        writeConfiguration: @escaping (KeyboardShortcutConfiguration) throws -> Void,
        reservedReason: @escaping (HostKeyStroke) -> String?,
        cancelCalculatorInput: @escaping () -> Void,
        activeInterfaceDescription: @escaping () -> String,
        configurationWarning: @escaping () -> String? = { nil }
    ) {
        self.readConfiguration = readConfiguration
        self.writeConfiguration = writeConfiguration
        self.reservedReason = reservedReason
        self.cancelCalculatorInput = cancelCalculatorInput
        self.activeInterfaceDescription = activeInterfaceDescription
        self.configurationWarning = configurationWarning
        configuration = readConfiguration()
        super.init(nibName: nil, bundle: nil)
        preferredContentSize = NSSize(width: 760, height: 700)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func loadView() {
        view = NSView(frame: NSRect(origin: .zero, size: preferredContentSize))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        buildUI()
        refreshConfiguration()
    }

    override func viewWillAppear() {
        super.viewWillAppear()
        refreshConfiguration()
    }

    override func viewWillDisappear() {
        recorder.cancelRecording()
        endEditing()
        super.viewWillDisappear()
    }

    /// 可在配置或输入源变化通知中调用；只刷新标签，不改键位身份。
    func refreshConfiguration() {
        let updated = readConfiguration()
        if updated != configuration, editingTarget != nil { endEditing() }
        configuration = updated
        guard isViewLoaded else { return }
        modePopup.selectItem(at: configuration.mode == .custom ? 1 : 0)
        sourceLabel.stringValue = configuration.mode == .custom
            ? "Active: Custom shortcuts. KML physical-key scripts are replaced. Skin mouse buttons remain available, but mouse scripts using physical IfPressed state no longer receive it."
            : "Active: \(activeInterfaceDescription()). Switch to Custom to edit the shared HP 50g shortcuts below."
        warningLabel.stringValue = configurationWarning() ?? ""
        warningLabel.isHidden = warningLabel.stringValue.isEmpty
        reloadRows()
        recorder.refreshCandidateLabel()
    }

    private func buildUI() {
        modePopup.addItems(withTitles: ["Follow Current Interface", "Custom"])
        modePopup.target = self
        modePopup.action = #selector(modeChanged)
        modePopup.setAccessibilityLabel("Keyboard mapping mode")
        let modeRow = NSStackView(views: [NSTextField(labelWithString: "Keyboard Mode:"), modePopup])
        modeRow.orientation = .horizontal
        modeRow.spacing = 10
        sourceLabel.textColor = .secondaryLabelColor
        sourceLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        warningLabel.textColor = .systemRed
        warningLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        searchField.placeholderString = "Search HP keys or shortcuts"
        searchField.delegate = self
        searchField.sendsSearchStringImmediately = true
        searchField.setAccessibilityLabel("Search HP keys and shortcuts")
        configureTable()
        let scrollView = NSScrollView()
        scrollView.hasVerticalScroller = true
        scrollView.borderType = .bezelBorder
        scrollView.documentView = tableView
        scrollView.setContentHuggingPriority(.defaultLow, for: .vertical)
        selectionLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        bindingPopup.target = self
        bindingPopup.action = #selector(bindingSelectionChanged)
        bindingPopup.setAccessibilityLabel("Selected HP key shortcut")
        for button in [addButton, editButton, removeButton, restoreButton, restoreAllButton] {
            button.bezelStyle = .rounded
            button.target = self
            button.setAccessibilityLabel(button.title)
        }
        addButton.action = #selector(addShortcut)
        editButton.action = #selector(editShortcut)
        removeButton.action = #selector(removeShortcut)
        restoreButton.action = #selector(restoreSelectedKey)
        restoreAllButton.action = #selector(restoreAll)
        let bindingRow = NSStackView(views: [bindingPopup, editButton, removeButton])
        bindingRow.orientation = .horizontal
        bindingRow.spacing = 8
        let operations = NSStackView(views: [addButton, restoreButton, NSView(), restoreAllButton])
        operations.orientation = .horizontal
        operations.spacing = 8
        recordingTitle.font = .systemFont(ofSize: 13, weight: .semibold)
        recordingStack.orientation = .vertical
        recordingStack.alignment = .leading
        recordingStack.spacing = 8
        recordingStack.isHidden = true
        recorder.validate = { [weak self] stroke in
            guard HostKeyStroke.isSupportedKeyCode(stroke.keyCode) else {
                return "This physical key cannot be used as a shortcut (keyCode \(stroke.keyCode))."
            }
            return self?.reservedReason(stroke)
        }
        recorder.onBeginRecording = { [weak self] in self?.cancelCalculatorInput() }
        recorder.onSave = { [weak self] stroke in self?.saveRecordedShortcut(stroke) }
        recorder.onCancel = { [weak self] in self?.endEditing() }
        let note = NSTextField(wrappingLabelWithString:
            "Shortcuts use physical key positions and apply only in the calculator. Menu shortcuts are reserved. macOS may intercept system or media keys.")
        note.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        note.textColor = .secondaryLabelColor
        let stack = NSStackView(views: [
            modeRow, sourceLabel, warningLabel, searchField, scrollView,
            selectionLabel, bindingRow, operations, recordingStack, note
        ])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let fullWidthViews: [NSView] = [
            sourceLabel, warningLabel, searchField, scrollView, bindingRow, operations,
            recordingStack, note
        ]
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -20),
            scrollView.heightAnchor.constraint(greaterThanOrEqualToConstant: 180),
            bindingPopup.widthAnchor.constraint(greaterThanOrEqualToConstant: 250),
            recorder.widthAnchor.constraint(equalTo: recordingStack.widthAnchor)
        ] + fullWidthViews.map {
            $0.widthAnchor.constraint(equalTo: stack.widthAnchor)
        })
    }

    private func configureTable() {
        for (identifier, title, width) in [("key", "HP Key", 185.0), ("bindings", "Shortcuts", 380.0), ("state", "Status", 100.0)] {
            let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(identifier))
            column.title = title
            column.width = width
            column.minWidth = identifier == "bindings" ? 180 : 80
            tableView.addTableColumn(column)
        }
        tableView.delegate = self
        tableView.dataSource = self
        tableView.rowHeight = 27
        tableView.usesAlternatingRowBackgroundColors = true
        tableView.allowsMultipleSelection = false
        tableView.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
        tableView.setAccessibilityLabel("HP 50g keyboard mappings")
    }

    func numberOfRows(in tableView: NSTableView) -> Int { visibleKeys.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard visibleKeys.indices.contains(row), let tableColumn else { return nil }
        let key = visibleKeys[row]
        let bindings = configuration.bindings.filter { $0.target == key }
        let label = NSTextField(labelWithString: "")
        label.lineBreakMode = .byTruncatingTail
        switch tableColumn.identifier.rawValue {
        case "key": label.stringValue = Self.keyName(key)
        case "bindings":
            label.stringValue = bindings.isEmpty ? "—" : bindings.map { KeyboardEventAdapter.displayName(for: $0.stroke) }.joined(separator: "  ·  ")
            label.textColor = bindings.isEmpty ? .tertiaryLabelColor : .labelColor
        default:
            let defaults = KeyboardShortcutConfiguration.defaults(mode: .custom).bindings.filter { $0.target == key }
            label.stringValue = bindings.isEmpty ? "Unbound" :
                Set(bindings.map(\.stroke)) == Set(defaults.map(\.stroke)) ? "Default" : "Custom"
            label.textColor = .secondaryLabelColor
        }
        label.toolTip = label.stringValue
        label.setAccessibilityLabel("\(Self.keyName(key)): \(label.stringValue)")
        return label
    }

    func tableViewSelectionDidChange(_ notification: Notification) {
        guard !isRefreshingRows else { return }
        if editingTarget != nil { recorder.cancelRecording(); endEditing() }
        refreshSelection()
    }

    func controlTextDidChange(_ obj: Notification) {
        recorder.cancelRecording()
        endEditing()
        reloadRows()
    }

    private var selectedKey: HP50gKey? {
        visibleKeys.indices.contains(tableView.selectedRow) ? visibleKeys[tableView.selectedRow] : nil
    }
    private var selectedBinding: ShortcutBinding? {
        selectedBindings.indices.contains(bindingPopup.indexOfSelectedItem)
            ? selectedBindings[bindingPopup.indexOfSelectedItem] : nil
    }

    private func reloadRows() {
        isRefreshingRows = true
        defer { isRefreshingRows = false }
        let oldSelection = selectedKey
        let query = searchField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        visibleKeys = HP50gKey.allCases.filter { key in
            query.isEmpty || (Self.keyName(key) + " " + key.rawValue + " " + configuration.bindings
                .filter { $0.target == key }.map { KeyboardEventAdapter.displayName(for: $0.stroke) }
                .joined(separator: " ")).localizedCaseInsensitiveContains(query)
        }
        tableView.reloadData()
        if let oldSelection, let index = visibleKeys.firstIndex(of: oldSelection) {
            tableView.selectRowIndexes(IndexSet(integer: index), byExtendingSelection: false)
        } else if !visibleKeys.isEmpty {
            tableView.selectRowIndexes(IndexSet(integer: 0), byExtendingSelection: false)
        } else {
            tableView.deselectAll(nil)
        }
        refreshSelection()
    }

    private func refreshSelection() {
        let oldID = selectedBinding?.id
        let key = selectedKey
        selectionLabel.stringValue = key.map { "Shortcuts for \(Self.keyName($0))" } ?? "No matching HP keys"
        selectedBindings = configuration.bindings.filter { $0.target == key }
        bindingPopup.removeAllItems()
        for binding in selectedBindings {
            bindingPopup.addItem(withTitle: KeyboardEventAdapter.displayName(for: binding.stroke))
        }
        if selectedBindings.isEmpty { bindingPopup.addItem(withTitle: "No shortcut assigned") }
        if let oldID, let index = selectedBindings.firstIndex(where: { $0.id == oldID }) {
            bindingPopup.selectItem(at: index)
        }
        let editable = configuration.mode == .custom && editingTarget == nil
        bindingPopup.isEnabled = editable && !selectedBindings.isEmpty
        addButton.isEnabled = editable && key != nil
        editButton.isEnabled = editable && !selectedBindings.isEmpty
        removeButton.isEnabled = editButton.isEnabled
        restoreButton.isEnabled = editable && key != nil
        restoreAllButton.isEnabled = editable
        modePopup.isEnabled = editingTarget == nil
    }

    @objc private func bindingSelectionChanged() { refreshSelection() }

    @objc private func modeChanged() {
        recorder.cancelRecording()
        endEditing()
        var updated = readConfiguration()
        let custom = modePopup.indexOfSelectedItem == 1
        guard custom != (updated.mode == .custom) else { return }
        updated.mode = custom ? .custom : .followInterface
        if custom {
            confirm(
                title: "Use custom keyboard shortcuts?",
                message: "This replaces the current interface’s physical-key mappings, including KML keyboard scripts. The skin and mouse buttons remain available, but mouse scripts using physical IfPressed state no longer receive it. Switch back to Follow Current Interface when needed. Saved custom shortcuts are preserved.",
                action: "Use Custom"
            ) { [weak self] confirmed in
                guard let self else { return }
                if confirmed { self.saveConfiguration(updated) } else { self.refreshConfiguration() }
            }
        } else {
            saveConfiguration(updated)
        }
    }

    @objc private func addShortcut() { beginEditing(binding: nil) }
    @objc private func editShortcut() {
        guard let binding = selectedBinding else { return }
        beginEditing(binding: binding)
    }

    private func beginEditing(binding: ShortcutBinding?) {
        guard configuration.mode == .custom, let key = selectedKey else { return }
        editingTarget = key
        editingBindingID = binding?.id
        recordingTitle.stringValue = "\(binding == nil ? "Add" : "Edit") shortcut for \(Self.keyName(key))"
        recordingStack.isHidden = false
        view.layoutSubtreeIfNeeded()
        refreshSelection()
        recorder.beginRecording(initial: binding?.stroke)
    }

    private func endEditing() {
        recorder.finishRecording()
        editingTarget = nil
        editingBindingID = nil
        recordingStack.isHidden = true
        if isViewLoaded { refreshSelection() }
    }

    private func saveRecordedShortcut(_ stroke: HostKeyStroke) {
        guard let target = editingTarget else { return }
        if let reason = reservedReason(stroke) { showError(reason); return }
        let current = readConfiguration()
        let oldID = editingBindingID
        let conflicting = current.bindings.first { $0.stroke == stroke && $0.target != target && $0.id != oldID }
        let apply: (Bool) -> Void = { [weak self] replace in
            guard let self else { return }
            do {
                // 确认只授权当前冲突，配置变化后不能覆盖用户尚未确认的新冲突。
                var updated = self.readConfiguration()
                guard updated == current, updated.mode == .custom else {
                    self.endEditing()
                    self.refreshConfiguration()
                    self.showError("Keyboard settings changed while editing. Please record the shortcut again.")
                    return
                }
                if let oldID { updated = updated.removing(bindingID: oldID) }
                updated = try updated.setting(stroke: stroke, target: target, replacingConflict: replace)
                if let oldID, let index = updated.bindings.firstIndex(where: { $0.stroke == stroke }) {
                    updated.bindings[index].id = oldID
                }
                if self.saveConfiguration(updated) { self.endEditing() }
            } catch { self.showError(error.localizedDescription) }
        }
        if let conflicting {
            confirm(
                title: "Replace an existing shortcut?",
                message: "\(KeyboardEventAdapter.displayName(for: stroke)) is assigned to \(Self.keyName(conflicting.target)). Replace that assignment with \(Self.keyName(target))?",
                action: "Replace"
            ) { confirmed in if confirmed { apply(true) } }
        } else { apply(false) }
    }

    @objc private func removeShortcut() {
        guard let binding = selectedBinding else { return }
        saveConfiguration(readConfiguration().removing(bindingID: binding.id))
    }

    @objc private func restoreSelectedKey() {
        guard let key = selectedKey else { return }
        let current = readConfiguration()
        do {
            saveConfiguration(try current.restoringDefaults(for: key, replacingConflicts: false))
        } catch {
            confirm(
                title: "Replace conflicting shortcuts?",
                message: "Restoring defaults for \(Self.keyName(key)) conflicts with another HP key. \(error.localizedDescription)",
                action: "Replace and Restore"
            ) { [weak self] confirmed in
                guard let self, confirmed else { return }
                guard self.readConfiguration() == current else {
                    self.refreshConfiguration()
                    self.showError("Keyboard settings changed. Please restore the key defaults again.")
                    return
                }
                do { self.saveConfiguration(try current.restoringDefaults(for: key, replacingConflicts: true)) }
                catch { self.showError(error.localizedDescription) }
            }
        }
    }

    @objc private func restoreAll() {
        confirm(
            title: "Restore all keyboard defaults?",
            message: "This removes all custom assignments and restores the default HP 50g shortcuts. Custom mode stays enabled.",
            action: "Restore Defaults"
        ) { [weak self] confirmed in
            guard let self, confirmed else { return }
            do { self.saveConfiguration(try self.readConfiguration().restoringDefaults(for: nil, replacingConflicts: true)) }
            catch { self.showError(error.localizedDescription) }
        }
    }

    @discardableResult
    private func saveConfiguration(_ updated: KeyboardShortcutConfiguration) -> Bool {
        do {
            cancelCalculatorInput()
            try writeConfiguration(updated)
            refreshConfiguration()
            return true
        } catch {
            showError(error.localizedDescription)
            return false
        }
    }

    private func showError(_ message: String) {
        warningLabel.stringValue = message
        warningLabel.isHidden = false
        NSAccessibility.post(element: warningLabel, notification: .valueChanged)
    }

    private func confirm(title: String, message: String, action: String, completion: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: action)
        alert.addButton(withTitle: "Cancel")
        if let window = view.window {
            alert.beginSheetModal(for: window) { result in completion(result == .alertFirstButtonReturn) }
        } else {
            completion(alert.runModal() == .alertFirstButtonReturn)
        }
    }

    private static func keyName(_ key: HP50gKey) -> String {
        switch key {
        case .soft1: return "F1 / A"
        case .soft2: return "F2 / B"
        case .soft3: return "F3 / C"
        case .soft4: return "F4 / D"
        case .soft5: return "F5 / E"
        case .soft6: return "F6 / F"
        case .apps: return "APPS"
        case .mode: return "MODE"
        case .toolbox: return "TOOL"
        case .variables: return "VAR"
        case .store: return "STO▶"
        case .next: return "NXT"
        case .history: return "HIST"
        case .evaluate: return "EVAL"
        case .quote: return "' (Quote)"
        case .symbolic: return "SYMB"
        case .backspace: return "⌫ (Backspace)"
        case .power: return "Yˣ (Power)"
        case .squareRoot: return "√ (Square Root)"
        case .sine: return "SIN"
        case .cosine: return "COS"
        case .tangent: return "TAN"
        case .exponent: return "EEX"
        case .negate: return "+/− (Negate)"
        case .variable: return "X"
        case .reciprocal: return "1/X"
        case .alpha: return "ALPHA"
        case .leftShift: return "Left Shift"
        case .rightShift: return "Right Shift"
        case .zero: return "0"
        case .one: return "1"
        case .two: return "2"
        case .three: return "3"
        case .four: return "4"
        case .five: return "5"
        case .six: return "6"
        case .seven: return "7"
        case .eight: return "8"
        case .nine: return "9"
        case .decimal: return ". (Decimal)"
        case .enter: return "ENTER"
        case .add: return "+ (Add)"
        case .subtract: return "− (Subtract)"
        case .multiply: return "× (Multiply)"
        case .divide: return "÷ (Divide)"
        case .space: return "SPC"
        case .right: return "▶ (Right)"
        case .down: return "▼ (Down)"
        case .left: return "◀ (Left)"
        case .up: return "▲ (Up)"
        case .on: return "ON / CANCEL"
        }
    }
}
