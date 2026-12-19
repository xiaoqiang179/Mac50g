import AppKit
import Mac50gL10n

@MainActor
final class RegisterInspectorWindowController: NSWindowController {
    private let inspectorViewController = RegisterInspectorViewController()

    init() {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 680),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.contentMinSize = NSSize(width: 430, height: 420)
        window.contentViewController = inspectorViewController
        window.isReleasedWhenClosed = false
        window.setFrameAutosaveName("Mac50gRegisterInspectorWindow")

        super.init(window: window)
        shouldCascadeWindows = true
        NotificationCenter.default.addObserver(
            self, selector: #selector(localize), name: L10n.didChange, object: nil
        )
        localize()
    }

    @objc private func localize() {
        window?.title = L10n.calculator("registers.title")
        inspectorViewController.localize()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func update(with runtime: EmulatorRuntimeStatus) {
        inspectorViewController.update(with: runtime)
    }
}

@MainActor
private final class RegisterInspectorViewController: NSViewController,
    NSTableViewDataSource, NSTableViewDelegate {
    private struct Row {
        let key: String?
        let title: String

        static func section(_ title: String) -> Row {
            Row(key: nil, title: title)
        }

        static func value(_ key: String, _ title: String) -> Row {
            Row(key: key, title: title)
        }
    }

    private let summaryLabel = NSTextField(wrappingLabelWithString: "")
    private let beeperDot = NSView()
    private let beeperLabel = NSTextField(labelWithString: "")
    private let tableView = NSTableView()
    private var values: [String: String] = [:]
    private var changedKeys: Set<String> = []

    private var latestRuntime: EmulatorRuntimeStatus?
    private var rows: [Row] = []

    private static func makeRows() -> [Row] {
        [
            .section(L10n.calculator("registers.working")),
            .value("a", "A"), .value("b", "B"),
            .value("c", "C"), .value("d", "D"),
            .value("r0", "R0"), .value("r1", "R1"),
            .value("r2", "R2"), .value("r3", "R3"),
            .value("r4", "R4"),
            .section(L10n.calculator("registers.status")),
            .value("d0", "D0"), .value("d1", "D1"),
            .value("p", "P"), .value("pc", "PC"),
            .value("out", "OUT"), .value("in", "IN"),
            .value("st", "ST"), .value("cy", "CY"),
            .value("mode", L10n.calculator("registers.mode")), .value("mp", "MP"),
            .value("sr", "SR"), .value("sb", "SB"),
            .value("xm", "XM"),
            .section(L10n.calculator("registers.stack")),
            .value("rstkp", L10n.calculator("registers.pointer"))
        ] + (0..<8).map { index in
            .value("stack\(index)", L10n.calculator("registers.slot", String(index)))
        }
    }

    override func loadView() {
        let rootView = NSView()
        view = rootView

        summaryLabel.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        summaryLabel.textColor = .secondaryLabelColor
        summaryLabel.lineBreakMode = .byWordWrapping
        summaryLabel.maximumNumberOfLines = 3
        summaryLabel.translatesAutoresizingMaskIntoConstraints = false

        beeperDot.wantsLayer = true
        beeperDot.layer?.cornerRadius = 5
        beeperDot.layer?.backgroundColor = NSColor.tertiaryLabelColor.cgColor
        beeperDot.translatesAutoresizingMaskIntoConstraints = false
        beeperLabel.font = .monospacedSystemFont(ofSize: 12, weight: .semibold)
        beeperLabel.textColor = .secondaryLabelColor
        let beeperIndicator = NSStackView(views: [beeperDot, beeperLabel])
        beeperIndicator.orientation = .horizontal
        beeperIndicator.alignment = .centerY
        beeperIndicator.spacing = 7
        beeperIndicator.translatesAutoresizingMaskIntoConstraints = false

        let nameColumn = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("name"))
        nameColumn.width = 100
        nameColumn.minWidth = 80
        let valueColumn = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("value"))
        valueColumn.width = 360
        valueColumn.minWidth = 240
        tableView.addTableColumn(nameColumn)
        tableView.addTableColumn(valueColumn)
        tableView.dataSource = self
        tableView.delegate = self
        tableView.usesAlternatingRowBackgroundColors = true
        tableView.rowSizeStyle = .medium
        tableView.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle

        let scrollView = NSScrollView()
        scrollView.documentView = tableView
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.borderType = .bezelBorder
        scrollView.translatesAutoresizingMaskIntoConstraints = false

        rootView.addSubview(beeperIndicator)
        rootView.addSubview(summaryLabel)
        rootView.addSubview(scrollView)
        NSLayoutConstraint.activate([
            beeperIndicator.leadingAnchor.constraint(equalTo: rootView.leadingAnchor, constant: 12),
            beeperIndicator.topAnchor.constraint(equalTo: rootView.topAnchor, constant: 10),
            beeperDot.widthAnchor.constraint(equalToConstant: 10),
            beeperDot.heightAnchor.constraint(equalToConstant: 10),
            summaryLabel.leadingAnchor.constraint(equalTo: rootView.leadingAnchor, constant: 12),
            summaryLabel.trailingAnchor.constraint(equalTo: rootView.trailingAnchor, constant: -12),
            summaryLabel.topAnchor.constraint(equalTo: beeperIndicator.bottomAnchor, constant: 6),
            scrollView.leadingAnchor.constraint(equalTo: rootView.leadingAnchor, constant: 10),
            scrollView.trailingAnchor.constraint(equalTo: rootView.trailingAnchor, constant: -10),
            scrollView.topAnchor.constraint(equalTo: summaryLabel.bottomAnchor, constant: 8),
            scrollView.bottomAnchor.constraint(equalTo: rootView.bottomAnchor, constant: -10)
        ])
        localize()
    }

    func localize() {
        guard isViewLoaded else { return }
        rows = Self.makeRows()
        beeperLabel.setAccessibilityLabel(L10n.calculator("registers.beeper"))
        tableView.tableColumns[0].title = L10n.calculator("registers.name")
        tableView.tableColumns[1].title = L10n.calculator("registers.value")
        if let latestRuntime {
            values = Self.makeValues(from: latestRuntime.registers)
            refreshSummary(latestRuntime)
        } else {
            summaryLabel.stringValue = L10n.calculator("registers.empty")
            beeperLabel.stringValue = L10n.calculator("registers.idle")
        }
        tableView.reloadData()
    }

    func update(with runtime: EmulatorRuntimeStatus) {
        latestRuntime = runtime
        let nextValues = Self.makeValues(from: runtime.registers)
        if values.isEmpty {
            changedKeys = []
        } else {
            changedKeys = Set(nextValues.keys.filter { values[$0] != nextValues[$0] })
        }
        values = nextValues

        refreshSummary(runtime)
        tableView.reloadData()
    }

    private func refreshSummary(_ runtime: EmulatorRuntimeStatus) {
        summaryLabel.stringValue = L10n.calculator(
            "registers.summary", runtime.localizedState, runtime.executedInstructions.formatted(),
            runtime.cycles.formatted()
        )
        beeperDot.layer?.backgroundColor = (
            runtime.beeperActive ? NSColor.systemGreen : NSColor.tertiaryLabelColor
        ).cgColor
        beeperLabel.stringValue = runtime.beeperActive ? L10n.calculator("registers.active") : L10n.calculator("registers.idle")
        beeperLabel.textColor = runtime.beeperActive ? .systemGreen : .secondaryLabelColor
        beeperLabel.setAccessibilityValue(runtime.beeperActive
            ? L10n.calculator("registers.beeperActive")
            : L10n.calculator("registers.beeperIdle"))
    }

    func numberOfRows(in tableView: NSTableView) -> Int {
        rows.count
    }

    func tableView(_ tableView: NSTableView, isGroupRow row: Int) -> Bool {
        rows[row].key == nil
    }

    func tableView(
        _ tableView: NSTableView,
        shouldSelectRow row: Int
    ) -> Bool {
        false
    }

    func tableView(
        _ tableView: NSTableView,
        viewFor tableColumn: NSTableColumn?,
        row: Int
    ) -> NSView? {
        let descriptor = rows[row]
        guard let key = descriptor.key else {
            guard tableColumn == nil || tableColumn?.identifier.rawValue == "name" else {
                return nil
            }
            let label = NSTextField(labelWithString: descriptor.title)
            label.font = .systemFont(ofSize: 12, weight: .semibold)
            label.textColor = .secondaryLabelColor
            return label
        }

        let isValueColumn = tableColumn?.identifier.rawValue == "value"
        let label = NSTextField(
            labelWithString: isValueColumn ? values[key, default: "—"] : descriptor.title
        )
        label.font = .monospacedSystemFont(ofSize: 12, weight: isValueColumn ? .regular : .medium)
        label.lineBreakMode = .byClipping
        label.textColor = isValueColumn && changedKeys.contains(key)
            ? .systemOrange
            : .labelColor
        return label
    }

    private static func makeValues(
        from snapshot: SaturnRegisterSnapshot
    ) -> [String: String] {
        var result = [
            "a": hex(nibbles: snapshot.registerA),
            "b": hex(nibbles: snapshot.registerB),
            "c": hex(nibbles: snapshot.registerC),
            "d": hex(nibbles: snapshot.registerD),
            "r0": hex(nibbles: snapshot.registerR0),
            "r1": hex(nibbles: snapshot.registerR1),
            "r2": hex(nibbles: snapshot.registerR2),
            "r3": hex(nibbles: snapshot.registerR3),
            "r4": hex(nibbles: snapshot.registerR4),
            "d0": hex(snapshot.dataPointer0, width: 5),
            "d1": hex(snapshot.dataPointer1, width: 5),
            "p": hex(UInt32(snapshot.nibblePointer), width: 1),
            "pc": hex(snapshot.programCounter, width: 5),
            "out": hex(UInt32(snapshot.outputRegister), width: 3),
            "in": hex(UInt32(snapshot.inputRegister), width: 4),
            "st": hex(nibbles: snapshot.statusRegister),
            "cy": snapshot.carry ? "1" : "0",
            "mode": snapshot.decimalMode ? "DEC" : "HEX",
            "mp": bit(snapshot.hardwareStatus, mask: 0x8),
            "sr": bit(snapshot.hardwareStatus, mask: 0x4),
            "sb": bit(snapshot.hardwareStatus, mask: 0x2),
            "xm": bit(snapshot.hardwareStatus, mask: 0x1),
            "rstkp": String(snapshot.returnStackPointer & 7)
        ]
        let top = Int((snapshot.returnStackPointer &- 1) & 7)
        for (index, address) in snapshot.returnStack.enumerated() {
            let value = hex(address, width: 5)
            result["stack\(index)"] = index == top ? L10n.calculator("registers.top", value) : value
        }
        return result
    }

    private static func hex(nibbles: [UInt8]) -> String {
        nibbles.reversed().map {
            String($0 & 0xF, radix: 16, uppercase: true)
        }.joined()
    }

    private static func hex(_ value: UInt32, width: Int) -> String {
        String(format: "%0*X", width, value)
    }

    private static func bit(_ value: UInt8, mask: UInt8) -> String {
        value & mask == 0 ? "0" : "1"
    }
}
