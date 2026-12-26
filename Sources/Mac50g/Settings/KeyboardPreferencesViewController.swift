import AppKit
import Mac50gL10n
import Mac50gHost

/// Native shortcut editor with host-supplied read/write transactions. Recorded candidates stay outside saved settings.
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
    private let modeLabel = NSTextField(labelWithString: "")
    private let note = NSTextField(wrappingLabelWithString: "")
    private let modePopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private let sourceLabel = NSTextField(wrappingLabelWithString: "")
    private let warningLabel = NSTextField(wrappingLabelWithString: "")
    private let searchField = NSSearchField()
    private let tableView = NSTableView()
    private let selectionLabel = NSTextField(labelWithString: "")
    private let bindingPopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private let addButton = NSButton(title: "", target: nil, action: nil)
    private let editButton = NSButton(title: "", target: nil, action: nil)
    private let removeButton = NSButton(title: "", target: nil, action: nil)
    private let restoreButton = NSButton(title: "", target: nil, action: nil)
    private let restoreAllButton = NSButton(title: "", target: nil, action: nil)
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
        refreshLanguage()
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

    /// Refresh labels on configuration or input source changes without changing physical key identities.
    func refreshConfiguration() {
        let updated = readConfiguration()
        if updated != configuration, editingTarget != nil { endEditing() }
        configuration = updated
        guard isViewLoaded else { return }
        modePopup.selectItem(at: configuration.mode == .custom ? 1 : 0)
        sourceLabel.stringValue = configuration.mode == .custom
            ? L10n.settings("keyboard.source.custom")
            : L10n.settings("keyboard.source.follow", activeInterfaceDescription())
        warningLabel.stringValue = configurationWarning() == nil ? "" : L10n.settings("keyboard.loadFailed")
        warningLabel.isHidden = warningLabel.stringValue.isEmpty
        reloadRows()
        recorder.refreshCandidateLabel()
    }

    func refreshLanguage() {
        modeLabel.stringValue = L10n.settings("keyboard.mode")
        modePopup.removeAllItems()
        modePopup.addItems(withTitles: [L10n.settings("keyboard.follow"), L10n.settings("keyboard.custom")])
        modePopup.setAccessibilityLabel(modeLabel.stringValue)
        searchField.placeholderString = L10n.settings("keyboard.search")
        searchField.setAccessibilityLabel(searchField.placeholderString)
        bindingPopup.setAccessibilityLabel(L10n.settings("keyboard.selected"))
        note.stringValue = L10n.settings("keyboard.note")
        tableView.setAccessibilityLabel(L10n.settings("keyboard.table"))
        for column in tableView.tableColumns {
            switch column.identifier.rawValue {
            case "key": column.title = L10n.settings("column.key")
            case "bindings": column.title = L10n.settings("column.bindings")
            case "state": column.title = L10n.settings("column.state")
            default: break
            }
        }
        addButton.title = L10n.settings("button.add")
        editButton.title = L10n.settings("button.edit")
        removeButton.title = L10n.settings("button.remove")
        restoreButton.title = L10n.settings("button.restoreKey")
        restoreAllButton.title = L10n.settings("button.restoreAll")
        if let editingTarget { updateRecordingTitle(for: editingTarget) }
        refreshConfiguration()
        recorder.refreshLanguage()
    }

    private func buildUI() {
        modePopup.target = self
        modePopup.action = #selector(modeChanged)
        let modeRow = NSStackView(views: [modeLabel, modePopup])
        modeRow.orientation = .horizontal
        modeRow.spacing = 10
        sourceLabel.textColor = .secondaryLabelColor
        sourceLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        warningLabel.textColor = .systemRed
        warningLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        searchField.delegate = self
        searchField.sendsSearchStringImmediately = true
        configureTable()
        let scrollView = NSScrollView()
        scrollView.hasVerticalScroller = true
        scrollView.borderType = .bezelBorder
        scrollView.documentView = tableView
        scrollView.setContentHuggingPriority(.defaultLow, for: .vertical)
        selectionLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        bindingPopup.target = self
        bindingPopup.action = #selector(bindingSelectionChanged)
        for button in [addButton, editButton, removeButton, restoreButton, restoreAllButton] {
            button.bezelStyle = .rounded
            button.target = self
        }
        addButton.identifier = NSUserInterfaceItemIdentifier("shortcut.add")
        editButton.identifier = NSUserInterfaceItemIdentifier("shortcut.edit")
        removeButton.identifier = NSUserInterfaceItemIdentifier("shortcut.remove")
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
                return L10n.settings("error.unsupportedKey", Int(stroke.keyCode))
            }
            return self?.reservedReason(stroke)
        }
        recorder.onBeginRecording = { [weak self] in self?.cancelCalculatorInput() }
        recorder.onSave = { [weak self] stroke in self?.saveRecordedShortcut(stroke) }
        recorder.onCancel = { [weak self] in self?.endEditing() }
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
        for (identifier, width) in [("key", 185.0), ("bindings", 375.0), ("state", 100.0)] {
            let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(identifier))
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
            let isDefault = Set(bindings.map(\.stroke)) == Set(defaults.map(\.stroke))
            label.stringValue = bindings.isEmpty ? L10n.settings("state.unbound")
                : isDefault ? L10n.settings("state.default") : L10n.settings("keyboard.custom")
            label.textColor = .secondaryLabelColor
        }
        label.toolTip = label.stringValue
        label.setAccessibilityLabel(L10n.settings("keyboard.cell", Self.keyName(key), label.stringValue))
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
            // A language switch can invalidate the search match. Retain the recording target until editing ends.
            if query.isEmpty || key == editingTarget { return true }
            let names = [Self.keyName(key), key.localizedName, key.rawValue]
            let shortcuts = configuration.bindings.filter { $0.target == key }
                .map { KeyboardEventAdapter.displayName(for: $0.stroke) }
            return (names + shortcuts).joined(separator: " ").localizedCaseInsensitiveContains(query)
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
        selectionLabel.stringValue = key.map { L10n.settings("keyboard.selection", Self.keyName($0)) }
            ?? L10n.settings("keyboard.noMatch")
        selectedBindings = configuration.bindings.filter { $0.target == key }
        bindingPopup.removeAllItems()
        for binding in selectedBindings {
            bindingPopup.addItem(withTitle: KeyboardEventAdapter.displayName(for: binding.stroke))
        }
        if selectedBindings.isEmpty { bindingPopup.addItem(withTitle: L10n.settings("keyboard.noAssignment")) }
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
                title: L10n.settings("custom.title"),
                message: L10n.settings("custom.message"),
                action: L10n.settings("custom.action")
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
        updateRecordingTitle(for: key)
        recordingStack.isHidden = false
        view.layoutSubtreeIfNeeded()
        refreshSelection()
        recorder.beginRecording(initial: binding?.stroke)
    }

    private func updateRecordingTitle(for key: HP50gKey) {
        recordingTitle.stringValue = editingBindingID == nil
            ? L10n.settings("record.add", Self.keyName(key))
            : L10n.settings("record.edit", Self.keyName(key))
    }

    private func endEditing() {
        guard editingTarget != nil else { return }
        recorder.finishRecording()
        editingTarget = nil
        editingBindingID = nil
        recordingStack.isHidden = true
        if isViewLoaded { reloadRows() }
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
                // Approval covers the current conflict only. A new conflict after a settings change needs fresh approval.
                var updated = self.readConfiguration()
                guard updated == current, updated.mode == .custom else {
                    self.endEditing()
                    self.refreshConfiguration()
                    self.showError(L10n.settings("error.recordAgain"))
                    return
                }
                if let oldID { updated = updated.removing(bindingID: oldID) }
                updated = try updated.setting(stroke: stroke, target: target, replacingConflict: replace)
                if let oldID, let index = updated.bindings.firstIndex(where: { $0.stroke == stroke }) {
                    updated.bindings[index].id = oldID
                }
                if self.saveConfiguration(updated) { self.endEditing() }
            } catch { self.showError(Self.errorMessage(error)) }
        }
        if let conflicting {
            confirm(
                title: L10n.settings("replace.title"),
                message: L10n.settings("replace.message", KeyboardEventAdapter.displayName(for: stroke),
                                       Self.keyName(conflicting.target), Self.keyName(target)),
                action: L10n.settings("replace.action")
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
                title: L10n.settings("restore.title"),
                message: L10n.settings("restore.message", Self.keyName(key), Self.errorMessage(error)),
                action: L10n.settings("restore.action")
            ) { [weak self] confirmed in
                guard let self, confirmed else { return }
                guard self.readConfiguration() == current else {
                    self.refreshConfiguration()
                    self.showError(L10n.settings("error.restoreAgain"))
                    return
                }
                do { self.saveConfiguration(try current.restoringDefaults(for: key, replacingConflicts: true)) }
                catch { self.showError(Self.errorMessage(error)) }
            }
        }
    }

    @objc private func restoreAll() {
        confirm(
            title: L10n.settings("reset.title"),
            message: L10n.settings("reset.message"),
            action: L10n.settings("reset.action")
        ) { [weak self] confirmed in
            guard let self, confirmed else { return }
            do { self.saveConfiguration(try self.readConfiguration().restoringDefaults(for: nil, replacingConflicts: true)) }
            catch { self.showError(Self.errorMessage(error)) }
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
            showError(Self.errorMessage(error))
            return false
        }
    }

    private static func errorMessage(_ error: Error) -> String {
        if let shortcut = error as? KeyboardShortcutError {
            switch shortcut {
            case .unsupportedSchemaVersion(let value): return L10n.settings("error.version", value)
            case .unsupportedDefaultRevision(let value): return L10n.settings("error.revision", value)
            case .unsupportedModel(let model): return L10n.settings("error.model", model)
            case .unsupportedKeyCode(let value): return L10n.settings("error.unsupportedKey", Int(value))
            case .unsupportedModifiers(let flags): return L10n.settings("error.modifiers", Int(flags))
            case .emptyBindingID: return L10n.settings("error.emptyID")
            case .duplicateBindingID(let id): return L10n.settings("error.duplicateID", id)
            case .duplicateStroke: return L10n.settings("error.duplicateStroke")
            case .reservedStroke: return L10n.settings("error.reserved")
            case .conflict(let stroke, let target):
                return L10n.settings("error.conflict", KeyboardEventAdapter.displayName(for: stroke), keyName(target))
            }
        }
        if let store = error as? KeyboardShortcutStore.StoreError {
            switch store {
            case .invalidStoredValue: return L10n.settings("error.invalid")
            case .tooManyBindings: return L10n.settings("error.tooMany", KeyboardShortcutStore.maximumBindingCount)
            case .dataTooLarge: return L10n.settings("error.tooLarge")
            }
        }
        if (error as NSError).domain == "Mac50g.Keyboard" { return error.localizedDescription }
        return L10n.settings("error.save", (error as NSError).code)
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
        alert.addButton(withTitle: L10n.settings("button.cancel"))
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
        case .quote: return L10n.settings("keyboard.keyName", "'", key.localizedName)
        case .symbolic: return "SYMB"
        case .backspace: return L10n.settings("keyboard.keyName", "⌫", key.localizedName)
        case .power: return L10n.settings("keyboard.keyName", "Yˣ", key.localizedName)
        case .squareRoot: return L10n.settings("keyboard.keyName", "√", key.localizedName)
        case .sine: return "SIN"
        case .cosine: return "COS"
        case .tangent: return "TAN"
        case .exponent: return "EEX"
        case .negate: return L10n.settings("keyboard.keyName", "+/−", key.localizedName)
        case .variable: return "X"
        case .reciprocal: return "1/X"
        case .alpha: return "ALPHA"
        case .leftShift, .rightShift: return key.localizedName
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
        case .decimal: return L10n.settings("keyboard.keyName", ".", key.localizedName)
        case .enter: return "ENTER"
        case .add: return L10n.settings("keyboard.keyName", "+", key.localizedName)
        case .subtract: return L10n.settings("keyboard.keyName", "−", key.localizedName)
        case .multiply: return L10n.settings("keyboard.keyName", "×", key.localizedName)
        case .divide: return L10n.settings("keyboard.keyName", "÷", key.localizedName)
        case .space: return "SPC"
        case .right: return L10n.settings("keyboard.keyName", "▶", key.localizedName)
        case .down: return L10n.settings("keyboard.keyName", "▼", key.localizedName)
        case .left: return L10n.settings("keyboard.keyName", "◀", key.localizedName)
        case .up: return L10n.settings("keyboard.keyName", "▲", key.localizedName)
        case .on: return "ON / CANCEL"
        }
    }
}
