import AppKit
import Mac50gL10n
import UniformTypeIdentifiers

@MainActor
public final class AgentDebuggerWindowController: NSWindowController, NSWindowDelegate {
    let browser: TraceBrowser

    public convenience init() { self.init(store: TraceStore()) }

    init(store: TraceStore) {
        browser = TraceBrowser(store: store)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 735),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.contentViewController = browser
        window.contentMinSize = NSSize(width: 900, height: 480)
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("Mac50gAgentDebugger")
        super.init(window: window)
        window.delegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(localize), name: L10n.didChange, object: nil)
        localize()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    public func present(runID: UUID? = nil) {
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
        browser.start(runID: runID)
    }

    @objc private func localize() {
        window?.title = L10n.app("debug.title")
        if browser.isViewLoaded { browser.localize() }
    }

    public func windowWillClose(_ notification: Notification) { browser.stop() }
}

@MainActor
final class TraceBrowser: NSViewController, NSSearchFieldDelegate {
    private let store: TraceStore
    private let split = NSSplitViewController()
    let history = TraceHistoryList()
    let timeline = TraceTimeline()
    let inspector = TraceInspector()
    let search = NSSearchField()
    let follow = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    let related = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private var conversation: String?
    private let refresh = NSButton()
    private let first = NSButton()
    let export = NSButton()
    private let headline = NSTextField(labelWithString: "")
    let footer = NSTextField(labelWithString: "")
    private enum FooterNotice: String { case noLink, loading, loadFailed }
    private var footerNotice: FooterNotice? { didSet { localizeFooter() } }
    private let mode = NSTextField(labelWithString: "")
    private let actions = NSStackView()
    private var catalog: [TraceSummary] = []
    private var selection: TraceSummary?
    private var targetID: UUID?
    private var watch: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private(set) var watching = false

    init(store: TraceStore) {
        self.store = store
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = NSView(frame: NSRect(x: 0, y: 0, width: 1180, height: 735))
        split.splitView.isVertical = true
        split.splitView.dividerStyle = .thin
        split.splitView.autosaveName = "Mac50gAgentTracePanes"
        let left = NSSplitViewItem(sidebarWithViewController: history)
        left.minimumThickness = 226
        left.maximumThickness = 390
        left.preferredThicknessFraction = 0.24
        left.canCollapse = false
        let middle = NSSplitViewItem(viewController: timeline)
        middle.minimumThickness = 248
        middle.preferredThicknessFraction = 0.26
        middle.maximumThickness = 500
        let right = NSSplitViewItem(viewController: inspector)
        right.minimumThickness = 410
        split.addSplitViewItem(left)
        split.addSplitViewItem(middle)
        split.addSplitViewItem(right)
        addChild(split)
        search.delegate = self
        search.widthAnchor.constraint(equalToConstant: 226).isActive = true
        search.sendsSearchStringImmediately = true
        follow.state = .on
        follow.target = self
        follow.action = #selector(followChanged)
        related.isEnabled = false
        related.target = self
        related.action = #selector(conversationChanged)
        first.bezelStyle = .rounded
        first.target = self
        first.action = #selector(goToFirst)
        first.isEnabled = false
        refresh.image = NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: nil)
        refresh.bezelStyle = .texturedRounded
        refresh.target = self
        refresh.action = #selector(reload)
        export.image = NSImage(systemSymbolName: "square.and.arrow.up", accessibilityDescription: nil)
        export.bezelStyle = .texturedRounded
        export.target = self
        export.action = #selector(saveDiagnostics)
        export.isEnabled = false
        headline.font = .systemFont(ofSize: 13, weight: .medium)
        headline.lineBreakMode = .byTruncatingTail
        headline.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        headline.setContentHuggingPriority(.defaultLow, for: .horizontal)
        actions.orientation = .horizontal
        actions.distribution = .fill
        actions.spacing = 10
        for child in [search, refresh, headline, NSView(), first, related, follow, export] { actions.addArrangedSubview(child) }
        let top = NSBox(), bottom = NSBox()
        top.boxType = .separator
        bottom.boxType = .separator
        footer.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        footer.lineBreakMode = .byTruncatingTail
        footer.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        mode.font = .systemFont(ofSize: 11, weight: .medium)
        mode.textColor = .secondaryLabelColor
        let content = split.view
        for child in [actions, top, content, bottom, footer, mode] {
            child.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(child)
        }
        NSLayoutConstraint.activate([
            actions.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 14),
            actions.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -14),
            actions.centerYAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            top.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            top.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            top.topAnchor.constraint(equalTo: view.topAnchor, constant: 48),
            content.topAnchor.constraint(equalTo: top.bottomAnchor),
            content.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bottom.topAnchor.constraint(equalTo: content.bottomAnchor),
            bottom.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bottom.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bottom.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -32),
            footer.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 14),
            footer.centerYAnchor.constraint(equalTo: bottom.bottomAnchor, constant: 16),
            footer.trailingAnchor.constraint(lessThanOrEqualTo: mode.leadingAnchor, constant: -10),
            mode.centerYAnchor.constraint(equalTo: footer.centerYAnchor),
            mode.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -14)
        ])
        history.filter.target = self
        history.filter.action = #selector(refilter)
        history.picked = { [weak self] entry in
            guard let self else { return }
            targetID = nil
            follow.state = .off
            select(entry)
        }
        timeline.picked = { [weak self] item in
            guard let self else { return }
            inspector.show(item, in: timeline.run)
        }
        // Follow the selected log, never the calculator. Manual browsing pins the historical event.
        timeline.browsing = { [weak self] in
            guard let self, inspector.followsSandbox else { return }
            inspector.followLCD.state = .off
        }
        inspector.selectLatestSandbox = { [weak self] in
            guard let self, let run = timeline.run, run.sandbox.latest != nil else { return }
            timeline.filter.stringValue = ""
            timeline.display(run, preserve: true, followSandbox: true)
        }
        localize()
    }

    func localize() {
        search.placeholderString = L10n.app("debug.search")
        follow.title = L10n.app("debug.follow")
        related.title = L10n.app("debug.related")
        related.toolTip = L10n.app("debug.relatedHint")
        first.title = L10n.app("debug.first")
        refresh.toolTip = L10n.app("debug.refresh")
        refresh.setAccessibilityLabel(L10n.app("debug.refresh"))
        export.toolTip = L10n.app("debug.export")
        export.setAccessibilityLabel(L10n.app("debug.export"))
        mode.stringValue = L10n.app("debug.readOnly")
        history.localize()
        timeline.localize()
        inspector.localize()
        displayCatalog()
        localizeFooter()
    }

    func start(runID: UUID?) {
        _ = view
        targetID = runID
        if runID != nil {
            conversation = nil
            // Chat links target a run. Clear filters and show the first error even when that run is already selected.
            // Ordinary refreshes preserve selection, scroll position, and the pinned comparison baseline.
            inspector.tabs.selectedSegment = 0
            clearSelection()
            related.state = .off
            search.stringValue = ""
            history.filter.selectItem(at: 0)
            follow.state = .off
        }
        reload()
    }

    func stop() {
        // This task follows a file only. It holds no chat connection or calculator and cannot cancel a live calculation.
        watch?.cancel()
        reading?.cancel()
        watch = nil
        reading = nil
        watching = false
        export.isEnabled = false
        // Release large logs and comparison snapshots on close. The reused window must reload the selected run on reopen.
        timeline.display(nil)
        footerNotice = nil
        inspector.clearBaseline()
        Task { [store] in await store.releaseDetails() }
    }

    @objc private func reload() {
        watch?.cancel()
        watching = true
        watch = Task { [weak self, store] in
            var initial = true
            while !Task.isCancelled {
                do {
                    let entries = try await store.catalog()
                    try Task.checkCancellation()
                    self?.accept(entries, force: initial, reloadDetails: initial)
                    initial = false
                } catch {
                    if !Task.isCancelled { self?.footerNotice = .loadFailed }
                }
                if self == nil { return }
                try? await Task.sleep(for: .milliseconds(1000))
            }
        }
    }

    private func displayCatalog() {
        history.display(catalog, query: search.stringValue, selected: selection?.runID, conversation: conversation)
    }

    private func accept(_ entries: [TraceSummary], force: Bool = false, reloadDetails: Bool = false) {
        guard entries != catalog || force else { return }
        catalog = entries
        displayCatalog()
        if let targetID {
            guard let match = entries.first(where: { UUID(uuidString: $0.runID) == targetID }) else {
                clearSelection()
                footerNotice = .noLink
                return
            }
            self.targetID = nil
            select(match, force: reloadDetails)
        } else if let top = history.rows.first {
            let previous = history.rows.first { $0.runID == selection?.runID }
            select(follow.state == .on ? top : previous ?? top, force: reloadDetails)
        } else { clearSelection() }
    }

    private func clearSelection() {
        reading?.cancel()
        selection = nil
        related.isEnabled = conversation != nil
        headline.stringValue = ""
        headline.toolTip = nil
        first.isEnabled = false
        export.isEnabled = false
        timeline.display(nil)
        footerNotice = nil
    }

    private func select(_ entry: TraceSummary, force: Bool = false) {
        guard force || entry != selection || timeline.run == nil else { return }
        let preserve = timeline.run != nil && entry.runID == selection?.runID && entry.file.identity == selection?.file.identity
        reading?.cancel()
        selection = entry
        related.isEnabled = conversation != nil || entry.conversationID?.isEmpty == false
        if !preserve { displayCatalog() }
        headline.stringValue = entry.intent
        headline.toolTip = entry.intent
        if !preserve {
            timeline.display(nil)
            first.isEnabled = false
            export.isEnabled = false
            footerNotice = .loading
        }
        reading = Task { [weak self, store] in
            do {
                let run = try await store.read(entry)
                guard let self, !Task.isCancelled, selection == entry else { return }
                timeline.display(run, preserve: preserve, followSandbox: inspector.followsSandbox)
                first.isEnabled = run.firstFailure != nil
                export.isEnabled = !run.events.isEmpty
                footerNotice = nil
            } catch {
                if !Task.isCancelled { self?.footerNotice = .loadFailed }
            }
        }
    }

    private func localizeFooter() {
        // A failed refresh can leave an older run visible. Keep the notice until a successful read.
        guard footerNotice == nil, let run = timeline.run else {
            footer.stringValue = footerNotice.map { L10n.app("debug.\($0.rawValue)") } ?? ""
            footer.toolTip = nil
            return
        }
        var notes = [run.stats]
        if run.damaged > 0 { notes.append(L10n.app("debug.damaged", String(run.damaged))) }
        if run.partial { notes.append(L10n.app("debug.partial")) }
        footer.stringValue = notes.joined(separator: "    ·    ")
        footer.toolTip = footer.stringValue
    }

    func controlTextDidChange(_ obj: Notification) { refilter() }

    @objc private func refilter() {
        targetID = nil
        accept(catalog, force: true)
    }

    @objc private func followChanged() {
        if follow.state == .on { refilter() }
    }

    @objc private func conversationChanged() {
        // Group by saved session ID. Keep this scope until the user clears it, even with no filter matches.
        conversation = related.state == .on ? selection?.conversationID : nil
        if conversation != nil { follow.state = .off }
        refilter()
    }

    @objc private func goToFirst() {
        inspector.tabs.selectedSegment = 0
        timeline.display(timeline.run, firstIssue: true)
    }

    @objc private func saveDiagnostics() {
        // New runs can arrive while the save panel is open. Export the immutable snapshot selected at click time.
        guard let run = timeline.run, let window = view.window else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.json]
        panel.nameFieldStringValue = "Mac50g-diagnostics.json"
        panel.title = L10n.app("debug.export")
        panel.message = L10n.app("debug.exportHint")
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let url = panel.url else { return }
            Task { @MainActor in
                do {
                    try await Task.detached(priority: .userInitiated) {
                        try TraceExport.data(for: run).write(to: url, options: .atomic)
                    }.value
                } catch { self?.presentError(error) }
            }
        }
    }
}
