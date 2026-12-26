import AppKit
import Mac50gL10n

@MainActor
final class AboutWindowController: NSWindowController {
    private let version = NSTextField(labelWithString: "")
    private let summary = NSTextField(labelWithString: "")
    let licensesButton = NSButton()
    let sourceButton = NSButton()
    private(set) lazy var licenses = LicenseWindowController(directory: licenseDirectory)
    private let licenseDirectory: URL?

    init(licenseDirectory: URL? = Bundle.main.resourceURL?.appending(path: "Licenses")) {
        self.licenseDirectory = licenseDirectory
        // Receive actions in a native panel without a custom URL scheme or changes to the system About view hierarchy.
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 360, height: 280),
                            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init(window: panel)
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true

        let icon = NSImageView(image: NSApp.applicationIconImage)
        icon.imageScaling = .scaleProportionallyUpOrDown
        let name = NSTextField(labelWithString: L10n.app("app.name"))
        name.font = .systemFont(ofSize: 22, weight: .semibold)
        version.textColor = .secondaryLabelColor
        let copyright = NSTextField(labelWithString:
            Bundle.main.object(forInfoDictionaryKey: "NSHumanReadableCopyright") as? String ?? "")
        copyright.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        copyright.textColor = .secondaryLabelColor

        licensesButton.target = self
        licensesButton.bezelStyle = .rounded
        licensesButton.action = #selector(showLicenses)
        sourceButton.target = self
        sourceButton.bezelStyle = .rounded
        sourceButton.action = #selector(showSource)
        sourceButton.image = NSImage(systemSymbolName: "arrow.up.right", accessibilityDescription: nil)
        sourceButton.imagePosition = .imageTrailing
        let actions = NSStackView(views: [licensesButton, sourceButton])
        actions.setHuggingPriority(.required, for: .horizontal)
        let stack = NSStackView(views: [icon, name, version, summary, actions, copyright])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 5
        stack.setCustomSpacing(16, after: summary)
        stack.setCustomSpacing(14, after: actions)
        stack.translatesAutoresizingMaskIntoConstraints = false
        let content = panel.contentView!
        content.addSubview(stack)
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 88),
            icon.heightAnchor.constraint(equalTo: icon.widthAnchor),
            stack.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: content.widthAnchor, constant: -24)
        ])
        localize()
        NotificationCenter.default.addObserver(self, selector: #selector(localize),
                                               name: L10n.didChange, object: nil)
        panel.center()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    @objc private func localize() {
        window?.title = L10n.app("menu.about")
        let info = Bundle.main.infoDictionary
        version.stringValue = L10n.app("about.version", info?["CFBundleShortVersionString"] as? String ?? "–",
                                       info?["CFBundleVersion"] as? String ?? "–")
        summary.stringValue = L10n.app("about.description")
        licensesButton.title = L10n.app("about.licenses")
        sourceButton.title = L10n.app("about.source")
    }

    @objc private func showLicenses() {
        licenses.showWindow(self)
    }

    @objc private func showSource() {
        NSWorkspace.shared.open(URL(string: "https://github.com/xiaoqiang179/Mac50g")!)
    }
}

@MainActor
final class LicenseWindowController: NSWindowController {
    private let directory: URL?
    private let sections: [(file: String, key: String)]
    let picker = NSPopUpButton()
    let textView: NSTextView
    let findButton = NSButton()

    init(directory: URL?) {
        self.directory = directory
        var entries = [("NOTICE.md", "licenses.notices"), ("COPYING", "licenses.gpl"),
                       ("FontLicenses.txt", "licenses.fonts"), ("AI-frontend.txt", "licenses.frontend"),
                       ("AI-backend.txt", "licenses.backend")]
        // Only releases identify a source archive. Read from the app so installs need no source tree or network.
        if let directory, FileManager.default.fileExists(atPath: directory.appending(path: "SOURCE_MANIFEST.txt").path) {
            entries.append(("SOURCE_MANIFEST.txt", "licenses.manifest"))
        }
        sections = entries
        let scroll = NSTextView.scrollableTextView()
        textView = scroll.documentView as! NSTextView
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 710, height: 520),
                              styleMask: [.titled, .closable, .resizable, .miniaturizable],
                              backing: .buffered, defer: false)
        super.init(window: window)
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 460, height: 300)
        picker.target = self
        picker.action = #selector(displaySection)
        findButton.target = textView
        findButton.bezelStyle = .rounded
        findButton.action = #selector(NSTextView.performFindPanelAction(_:))
        findButton.tag = NSTextFinder.Action.showFindInterface.rawValue
        // NSButton defaults to no modifiers. Let the search field handle an unmodified f.
        findButton.keyEquivalent = "f"
        findButton.keyEquivalentModifierMask = .command
        textView.isEditable = false
        textView.isSelectable = true
        textView.usesFindBar = true
        textView.isIncrementalSearchingEnabled = true
        textView.textContainerInset = NSSize(width: 16, height: 14)
        scroll.borderType = .bezelBorder
        scroll.findBarPosition = .belowContent
        let toolbar = NSStackView(views: [picker, NSView(), findButton])
        let content = window.contentView!
        for view in [toolbar, scroll] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            toolbar.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 14),
            toolbar.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            toolbar.topAnchor.constraint(equalTo: content.topAnchor, constant: 12),
            scroll.topAnchor.constraint(equalTo: toolbar.bottomAnchor, constant: 12),
            scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: content.bottomAnchor)
        ])
        localize()
        displaySection()
        NotificationCenter.default.addObserver(self, selector: #selector(localize),
                                               name: L10n.didChange, object: nil)
        window.center()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    @objc private func localize() {
        window?.title = L10n.app("about.licenses")
        findButton.title = L10n.app("licenses.find")
        picker.setAccessibilityLabel(L10n.app("about.licenses"))
        let index = max(0, picker.indexOfSelectedItem)
        picker.removeAllItems()
        picker.addItems(withTitles: sections.map { L10n.app($0.key) })
        picker.selectItem(at: index)
        textView.setAccessibilityLabel(picker.titleOfSelectedItem)
    }

    @objc private func displaySection() {
        let file = sections[picker.indexOfSelectedItem].file
        textView.setAccessibilityLabel(picker.titleOfSelectedItem)
        let text = directory.flatMap { try? String(contentsOf: $0.appending(path: file), encoding: .utf8) }
        let contents = text ?? L10n.app("licenses.unavailable", file)
        textView.textStorage?.setAttributedString(Self.format(contents, file: file))
        textView.setSelectedRange(NSRange(location: 0, length: 0))
        textView.scrollToBeginningOfDocument(nil)
    }

    private static func format(_ text: String, file: String) -> NSAttributedString {
        // Parse links only in project notices and preserve the original dependency license text.
        let result: NSMutableAttributedString
        if file == "NOTICE.md", let notice = try? AttributedString(
            markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        ) {
            result = NSMutableAttributedString(attributedString: NSAttributedString(notice))
        } else {
            result = NSMutableAttributedString(string: text)
        }
        result.addAttributes([.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.textColor],
                             range: NSRange(location: 0, length: result.length))
        if file == "NOTICE.md" || file.hasPrefix("AI-") {
            let string = result.string
            for title in string.matches(of: /(?m)^#{1,2} (.+)$/).reversed() {
                result.addAttribute(.font, value: NSFont.systemFont(ofSize: 15, weight: .semibold),
                                    range: NSRange(title.1.startIndex..<title.1.endIndex, in: string))
                result.deleteCharacters(in: NSRange(title.range.lowerBound..<title.1.startIndex, in: string))
            }
        }
        return result
    }
}
