import AppKit
import Mac50gL10n

@MainActor
private final class TraceCell: NSTableCellView {
    private let icon = NSImageView()
    private let name = NSTextField(labelWithString: "")
    private let detail = NSTextField(labelWithString: "")

    init(history: Bool) {
        super.init(frame: .zero)
        name.font = .systemFont(ofSize: 13, weight: .medium)
        name.maximumNumberOfLines = history ? 2 : 1
        name.cell?.wraps = history
        name.cell?.usesSingleLineMode = !history
        name.lineBreakMode = history ? .byWordWrapping : .byTruncatingTail
        name.cell?.truncatesLastVisibleLine = true
        detail.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        detail.lineBreakMode = .byTruncatingTail
        detail.maximumNumberOfLines = history ? 2 : 1
        detail.cell?.usesSingleLineMode = !history
        for label in [name, detail] { label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal) }
        for child in [icon, name, detail] { child.translatesAutoresizingMaskIntoConstraints = false; addSubview(child) }
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 16),
            icon.heightAnchor.constraint(equalToConstant: 16),
            icon.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 3),
            icon.topAnchor.constraint(equalTo: name.topAnchor),
            name.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            name.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 7),
            name.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -4),
            detail.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 3),
            detail.leadingAnchor.constraint(equalTo: name.leadingAnchor),
            detail.trailingAnchor.constraint(equalTo: name.trailingAnchor),
        ])
        textField = name
        imageView = icon
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var backgroundStyle: NSView.BackgroundStyle {
        didSet { detail.textColor = backgroundStyle == .emphasized ? .alternateSelectedControlTextColor : .secondaryLabelColor }
    }

    func configure(_ title: String, subtitle: String, symbol: String, color: NSColor) {
        icon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
        icon.contentTintColor = color
        name.stringValue = title
        detail.stringValue = subtitle
        detail.textColor = backgroundStyle == .emphasized ? .alternateSelectedControlTextColor : .secondaryLabelColor
        toolTip = title + "\n" + subtitle
        setAccessibilityLabel(toolTip)
    }
}

// Show remaining gaps alongside completion in history and summary. Device failures keep priority and the same filter rules.
@MainActor
private func resultIcon(_ status: String, completion: TraceCompletion?) -> (String, NSColor) {
    if TraceRun.failed(status) { return ("exclamationmark.circle.fill", .systemRed) }
    if completion == .partial { return ("circle.lefthalf.filled", .systemOrange) }
    if completion == .uncertain { return ("questionmark.circle.fill", .systemOrange) }
    if status == "verified" { return ("checkmark.circle.fill", .systemGreen) }
    if status == "answered" { return ("text.bubble", .secondaryLabelColor) }
    return ("circle.dashed", .secondaryLabelColor)
}

@MainActor
private func traceCell(_ table: NSTableView, history: Bool = false) -> TraceCell {
    let identifier = NSUserInterfaceItemIdentifier(history ? "run" : "event")
    let view = table.makeView(withIdentifier: identifier, owner: nil) as? TraceCell ?? TraceCell(history: history)
    view.identifier = identifier
    return view
}

@MainActor
private func prepareList(_ root: NSView, heading: NSView, table: NSTableView, empty: NSTextField) {
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("item"))
    column.resizingMask = .autoresizingMask
    table.addTableColumn(column)
    if let outline = table as? NSOutlineView { outline.outlineTableColumn = column }
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    table.headerView = nil
    table.allowsMultipleSelection = false
    table.allowsEmptySelection = true
    table.usesAutomaticRowHeights = false
    table.intercellSpacing = .init(width: 0, height: 1)
    let scroll = NSScrollView()
    scroll.documentView = table
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.drawsBackground = false
    empty.textColor = .secondaryLabelColor
    empty.alignment = .center
    for child in [heading, scroll, empty] {
        child.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(child)
    }
    NSLayoutConstraint.activate([
        heading.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 12),
        heading.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -12),
        heading.topAnchor.constraint(equalTo: root.topAnchor, constant: 12),
        heading.heightAnchor.constraint(equalToConstant: 25),
        scroll.topAnchor.constraint(equalTo: heading.bottomAnchor, constant: 8),
        scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor),
        scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        scroll.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        empty.centerYAnchor.constraint(equalTo: root.centerYAnchor),
        empty.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10),
        empty.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10)
    ])
}

@MainActor
final class TraceHistoryList: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
    let table = NSTableView()
    let filter = NSPopUpButton()
    private let empty = NSTextField(wrappingLabelWithString: "")
    private(set) var rows: [TraceSummary] = []
    private var updating = false
    var picked: ((TraceSummary) -> Void)?

    override func loadView() {
        view = NSView()
        table.style = .inset
        table.rowHeight = 80
        table.dataSource = self
        table.delegate = self
        prepareList(view, heading: filter, table: table, empty: empty)
        localize()
    }

    func localize() {
        let current = max(0, filter.indexOfSelectedItem)
        filter.removeAllItems()
        filter.addItems(withTitles: ["all", "failed", "incomplete", "sequencePath", "legacyPath", "retries"].map {
            L10n.app("debug.\($0)")
        })
        filter.selectItem(at: current)
        table.setAccessibilityLabel(L10n.app("debug.history"))
        table.reloadData()
    }

    func display(_ catalog: [TraceSummary], query: String, selected: String?, conversation: String? = nil) {
        updating = true
        defer { updating = false }
        rows = catalog.filter { item in
            if let conversation, item.conversationID != conversation { return false }
            guard query.isEmpty || item.searchable.localizedCaseInsensitiveContains(query) else { return false }
            switch filter.indexOfSelectedItem {
            case 1: return item.failed
            case 2: return item.status == "incomplete"
            case 3: return item.executor == "sequence"
            case 4: return item.executor == "legacy"
            case 5: return item.hasRetry
            default: return true
            }
        }
        empty.stringValue = L10n.app(catalog.isEmpty ? "debug.empty" : "debug.noMatches")
        empty.isHidden = !rows.isEmpty
        table.reloadData()
        if let index = rows.firstIndex(where: { $0.runID == selected }) {
            table.selectRowIndexes([index], byExtendingSelection: false)
            table.scrollRowToVisible(index)
        } else { table.deselectAll(nil) }
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableViewSelectionDidChange(_ notification: Notification) {
        let index = table.selectedRow
        if !updating && rows.indices.contains(index) { picked?(rows[index]) }
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let item = rows[row]
        let cell = traceCell(tableView, history: true)
        let time = item.date.formatted(.dateTime.month(.twoDigits).day(.twoDigits).hour().minute().second())
        let turn = item.turn.map { "  #\($0)" } ?? ""
        let retry = item.hasRetry ? "   ↻" : ""
        let (symbol, color) = resultIcon(item.status, completion: item.completion)
        let title = item.intent.isEmpty ? item.runID : item.intent.replacingOccurrences(of: "\n", with: " ")
        let delivery = TraceText.delivery(item.answerDelivered) ?? item.completion?.label
        let detail = [delivery, item.model, TraceText.duration(item.duration)].compactMap { $0 }.joined(separator: "  ·  ")
        cell.configure(title, subtitle: time + turn + retry + "\n" + detail, symbol: symbol, color: color)
        cell.toolTip = [item.intent, item.model, item.executor, item.route, TraceText.label(item.status), delivery ?? "", item.runID]
            .filter { !$0.isEmpty }.joined(separator: "\n")
        return cell
    }
}

@MainActor
final class TraceTimeline: NSViewController, NSOutlineViewDelegate, NSOutlineViewDataSource, NSSearchFieldDelegate {
    private(set) var run: TraceRun?
    let outline = NSOutlineView()
    let filter = NSSearchField()
    let empty = NSTextField(wrappingLabelWithString: "")
    private var top: [TraceBranch] = []
    private var updating = false
    var picked: ((TraceEvent?) -> Void)?
    var browsing: (() -> Void)?
    var selected: TraceEvent? {
        guard outline.selectedRow >= 0 else { return nil }
        return (outline.item(atRow: outline.selectedRow) as? TraceBranch)?.event
    }

    override func loadView() {
        view = NSView()
        outline.style = .inset
        outline.rowHeight = 44
        outline.indentationPerLevel = 13
        outline.dataSource = self
        outline.delegate = self
        filter.delegate = self
        filter.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        prepareList(view, heading: filter, table: outline, empty: empty)
        localize()
    }

    func localize() {
        outline.setAccessibilityLabel(L10n.app("debug.timeline"))
        filter.placeholderString = L10n.app("debug.filter")
        // A bare reload collapses selected child rows, including a pinned sandbox frame.
        if let run { display(run, preserve: true) }
        else { localizeEmptyState() }
    }

    private func localizeEmptyState() {
        empty.stringValue = L10n.app(filter.stringValue.isEmpty ? "debug.noEvents" : "debug.noMatches")
    }

    func display(_ value: TraceRun?, preserve: Bool = false, firstIssue: Bool = false, followSandbox: Bool = false) {
        updating = true
        defer { updating = false }
        let old = preserve ? selected?.id : nil
        var expanded = Set<Int>()
        if preserve {
            for i in 0..<outline.numberOfRows {
                if let item = outline.item(atRow: i) as? TraceBranch, outline.isItemExpanded(item) { expanded.insert(item.event.id) }
            }
        }
        run = value
        if !preserve { filter.stringValue = "" }
        top = value.map { TraceBranch.build($0, filter: filter.stringValue) } ?? []
        outline.reloadData()
        empty.isHidden = !top.isEmpty
        localizeEmptyState()
        let latest = followSandbox ? value?.sandbox.latest : nil
        let desired = latest ?? old ?? value?.firstFailure ?? value?.events.first?.id
        // The first error may be a nested MCP sample. Expand its full path and retain selection on refresh.
        func markPath(_ item: TraceBranch) -> Bool {
            if item.event.id == desired {
                if firstIssue { expanded.insert(item.event.id) }
                return true
            }
            if item.children.contains(where: markPath) {
                expanded.insert(item.event.id)
                return true
            }
            return false
        }
        _ = top.contains(where: markPath)
        func restore(_ item: TraceBranch) {
            guard !item.children.isEmpty, expanded.contains(item.event.id) || !filter.stringValue.isEmpty else { return }
            outline.expandItem(item)
            for child in item.children { restore(child) }
        }
        for item in top { restore(item) }
        let index = (0..<outline.numberOfRows).first { (outline.item(atRow: $0) as? TraceBranch)?.event.id == desired }
        if let row = index ?? (outline.numberOfRows == 0 ? nil : 0) {
            outline.selectRowIndexes([row], byExtendingSelection: false)
            outline.scrollRowToVisible(row)
        } else { outline.deselectAll(nil) }
        picked?(selected)
    }

    func controlTextDidChange(_ obj: Notification) {
        browsing?()
        display(run, preserve: true)
    }

    func outlineViewSelectionDidChange(_ notification: Notification) {
        if !updating {
            browsing?()
            picked?(selected)
        }
    }

    func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int {
        (item as? TraceBranch)?.children.count ?? top.count
    }

    func outlineView(_ view: NSOutlineView, child index: Int, ofItem item: Any?) -> Any {
        ((item as? TraceBranch)?.children ?? top)[index]
    }

    func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool {
        (item as? TraceBranch)?.children.isEmpty == false
    }

    func outlineView(_ view: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
        guard let run, let node = item as? TraceBranch else { return nil }
        let event = node.event
        let cell = traceCell(view)
        if event.type == "run_end" && !event.isFailure {
            let (symbol, color) = resultIcon(event.status, completion: run.completion)
            cell.configure(run.title(event), subtitle: run.subtitle(event), symbol: symbol, color: color)
            return cell
        }
        let symbol: String
        if event.isFailure { symbol = "exclamationmark.triangle.fill" }
        else if event.modelCall { symbol = "sparkles" }
        else if event.tool { symbol = "wrench.and.screwdriver" }
        else if event.type == "manual_context" { symbol = "book" }
        else if event.isSandbox { symbol = "rectangle.on.rectangle" }
        else if event.type == "device_step" { symbol = "keyboard" }
        else if event.type == "mcp_call" { symbol = "arrow.left.arrow.right" }
        else { symbol = "circle.fill" }
        let color: NSColor = event.isFailure ? .systemRed : run.sandbox.discarded(event) ? .secondaryLabelColor :
            event.isSandbox ? .systemBlue : event.modelCall ? .systemPurple :
            event.tool ? .systemTeal : event.status == "verified" ? .systemGreen : .secondaryLabelColor
        cell.configure(run.title(event), subtitle: run.subtitle(event), symbol: symbol, color: color)
        return cell
    }
}
