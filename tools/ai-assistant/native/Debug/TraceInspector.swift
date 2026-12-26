import AppKit
import Mac50gL10n

@MainActor
final class TraceInspector: NSViewController, NSTextViewDelegate {
    let tabs = NSSegmentedControl(labels: ["", "", "", "", ""], trackingMode: .selectOne, target: nil, action: nil)
    let followLCD = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    var followsSandbox: Bool { tabs.selectedSegment == 4 && followLCD.state == .on }
    var selectLatestSandbox: (() -> Void)?
    let text = NSTextView()
    let comparison = NSPopUpButton()
    let pin = NSButton()
    private var baseline: TraceSnapshot?
    private var contentTop: NSLayoutConstraint!
    private let copyButton = NSButton()
    private let scroll = NSScrollView()
    private var selected: TraceEvent?
    private var current: TraceRun?
    private var previews: [URL: TracePreview] = [:]
    private var renderedLines: [TraceReport.Line] = []
    private var renderedImages: [String: Data] = [:]
    private var renderedWidth: CGFloat = 0

    override func loadView() {
        view = NSView()
        tabs.selectedSegment = 0
        tabs.segmentStyle = .rounded
        tabs.controlSize = .small
        tabs.target = self
        tabs.action = #selector(tabChanged)
        followLCD.state = .on
        followLCD.target = self
        followLCD.action = #selector(tabChanged)
        copyButton.bezelStyle = .texturedRounded
        copyButton.image = NSImage(systemSymbolName: "doc.on.doc", accessibilityDescription: nil)
        copyButton.target = self
        copyButton.action = #selector(copyReport)
        text.isEditable = false
        text.delegate = self
        text.isAutomaticLinkDetectionEnabled = false
        text.isSelectable = true
        text.usesFindBar = true
        text.isIncrementalSearchingEnabled = true
        text.isHorizontallyResizable = false
        text.isVerticallyResizable = true
        text.autoresizingMask = [.width]
        text.textContainer?.widthTracksTextView = true
        text.textContainerInset = NSSize(width: 14, height: 12)
        text.backgroundColor = .textBackgroundColor
        scroll.documentView = text
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        comparison.target = self
        comparison.action = #selector(tabChanged)
        pin.bezelStyle = .rounded
        pin.target = self
        pin.action = #selector(pinCurrent)
        let rule = NSBox()
        rule.boxType = .separator
        for child in [tabs, copyButton, rule, comparison, pin, followLCD, scroll] {
            child.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(child)
        }
        contentTop = scroll.topAnchor.constraint(equalTo: rule.bottomAnchor)
        NSLayoutConstraint.activate([
            tabs.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 15),
            tabs.centerYAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            tabs.trailingAnchor.constraint(lessThanOrEqualTo: copyButton.leadingAnchor, constant: -6),
            copyButton.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            copyButton.centerYAnchor.constraint(equalTo: tabs.centerYAnchor),
            rule.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            rule.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            rule.topAnchor.constraint(equalTo: view.topAnchor, constant: 47),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            comparison.leadingAnchor.constraint(equalTo: tabs.leadingAnchor),
            comparison.centerYAnchor.constraint(equalTo: rule.bottomAnchor, constant: 18),
            comparison.trailingAnchor.constraint(lessThanOrEqualTo: pin.leadingAnchor, constant: -5),
            pin.trailingAnchor.constraint(equalTo: copyButton.trailingAnchor),
            pin.centerYAnchor.constraint(equalTo: comparison.centerYAnchor),
            followLCD.leadingAnchor.constraint(equalTo: tabs.leadingAnchor),
            followLCD.centerYAnchor.constraint(equalTo: comparison.centerYAnchor),
            contentTop,
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        localize()
    }

    func localize() {
        for (index, key) in ["summary", "context", "changes", "json", "sandbox"].enumerated() {
            tabs.setLabel(L10n.app("debug.\(key)"), forSegment: index)
        }
        followLCD.title = L10n.app("debug.sandbox.follow")
        copyButton.toolTip = L10n.app("debug.copy")
        copyButton.setAccessibilityLabel(L10n.app("debug.copy"))
        text.setAccessibilityLabel(L10n.app("debug.inspector"))
        localizeComparison()
        render(preserve: false)
    }

    private func localizeComparison() {
        let index = max(0, comparison.indexOfSelectedItem)
        comparison.removeAllItems()
        comparison.addItems(withTitles: [
            L10n.app(baseline == nil ? "debug.previousModel" : "debug.pinnedModel"),
            L10n.app("debug.assembly"), L10n.app("debug.transport")
        ])
        comparison.selectItem(at: index)
        pin.title = L10n.app(baseline == nil ? "debug.pin" : "debug.unpin")
        pin.toolTip = baseline?.label ?? L10n.app("debug.setBaselineHint")
    }

    @objc private func pinCurrent() {
        if baseline != nil { baseline = nil }
        else if let selected { baseline = current?.baseline(near: selected) }
        comparison.selectItem(at: 0)
        localizeComparison()
        tabChanged()
    }

    func clearBaseline() {
        guard baseline != nil else { return }
        baseline = nil
        localizeComparison()
        tabChanged()
    }

    func show(_ item: TraceEvent?, in run: TraceRun?) {
        let same = current?.start["runId"] == run?.start["runId"] && selected?.id == item?.id
        current = run
        selected = item
        render(preserve: same)
    }

    @objc private func tabChanged() {
        if followsSandbox { selectLatestSandbox?() }
        render(preserve: false)
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        if !renderedImages.isEmpty, renderedWidth != thumbnailWidth { render(preserve: true) }
    }

    func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
        // Links index previews in this report only. Never pass a link from a log to the system or browser.
        if let id = link as? URL, let preview = previews[id] {
            presentAsSheet(TracePreviewController(preview))
        }
        return true
    }

    @objc private func copyReport() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text.string, forType: .string)
    }

    private func render(preserve: Bool) {
        let comparing = tabs.selectedSegment == 2
        let sandbox = tabs.selectedSegment == 4
        comparison.isHidden = !comparing
        pin.isHidden = !comparing
        followLCD.isHidden = !sandbox
        contentTop.constant = comparing || sandbox ? 37 : 0
        pin.isEnabled = baseline != nil || current?.modelCalls.isEmpty == false
        tabs.isEnabled = selected != nil
        copyButton.isEnabled = selected != nil
        guard let run = current, let selected else {
            previews.removeAll()
            renderedLines.removeAll()
            renderedImages.removeAll()
            text.string = ""
            return
        }
        let report: TraceReport = switch tabs.selectedSegment {
        case 1: .context(selected, run: run)
        case 2: .comparison(selected, run: run, pinned: baseline, mode: comparison.indexOfSelectedItem)
        case 3: .json(selected)
        case 4: .sandbox(selected, run: run)
        default: .summary(selected, run: run)
        }
        // Images share one text placeholder. Comparing text alone may keep stale images or decode on every append.
        var images: [String: Data] = [:]
        for line in report.lines where line.style == .image { images[line.text] = run.images[line.text] }
        if preserve, renderedLines == report.lines, renderedImages == images,
           images.isEmpty || renderedWidth == thumbnailWidth { return }
        renderedLines = report.lines
        renderedImages = images
        renderedWidth = thumbnailWidth
        previews.removeAll()
        let value = NSMutableAttributedString()
        func link(_ title: String, _ preview: TracePreview) {
            guard let id = URL(string: "mac50g-preview:preview-\(previews.count)") else { return }
            var attributes = Self.attributes(.muted)
            attributes[.link] = id
            previews[id] = preview
            value.append(NSAttributedString(string: title, attributes: attributes))
            value.append(NSAttributedString(string: "   "))
        }
        for (index, line) in report.lines.enumerated() {
            if line.style == .keys {
                var attributes = Self.attributes(.keys)
                attributes[.backgroundColor] = NSColor.controlAccentColor.withAlphaComponent(0.14)
                value.append(NSAttributedString(string: "\u{00a0}\(line.text)\u{00a0}", attributes: attributes))
                let nextKey = index + 1 < report.lines.count && report.lines[index + 1].style == .keys
                value.append(NSAttributedString(string: nextKey ? "   " : "\n"))
            } else if line.style == .image, let data = run.images[line.text], let image = thumbnail(data) {
                let attachment = NSTextAttachment()
                attachment.image = image
                attachment.bounds = .init(origin: .zero, size: image.size)
                value.append(NSAttributedString(attachment: attachment))
                value.append(NSAttributedString(string: "\n"))
                link(L10n.app("debug.openImage"), .image(data))
                value.append(NSAttributedString(string: "\n"))
            } else {
                let body = line.style == .image ? L10n.app("debug.imageMissing") : line.text
                value.append(NSAttributedString(string: body + "\n", attributes: Self.attributes(line.style)))
                if !line.pages.isEmpty {
                    value.append(NSAttributedString(string: L10n.app("debug.localPages") + "   ", attributes: Self.attributes(.muted)))
                    for page in line.pages { link(String(page.number), .page(page)) }
                    value.append(NSAttributedString(string: "\n"))
                }
            }
        }
        let offset = scroll.contentView.bounds.origin
        text.textStorage?.setAttributedString(value)
        text.scroll(preserve ? offset : .zero)
    }

    private var thumbnailWidth: CGFloat { min(480, max(160, floor(scroll.contentSize.width - 54))) }

    private func thumbnail(_ data: Data) -> NSImage? {
        // Decode only small PNG thumbnails to avoid allocating the dimensions claimed by a malformed historical image.
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let bitmap = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: 960
              ] as CFDictionary) else { return nil }
        let scale = min(2, thumbnailWidth / CGFloat(bitmap.width), 720 / CGFloat(bitmap.height))
        let size = NSSize(width: CGFloat(bitmap.width) * scale, height: CGFloat(bitmap.height) * scale)
        return NSImage(cgImage: bitmap, size: size)
    }

    private static func attributes(_ style: TraceReport.Style) -> [NSAttributedString.Key: Any] {
        let font: NSFont
        let color: NSColor
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 3
        paragraph.paragraphSpacing = 4
        paragraph.lineBreakMode = .byWordWrapping
        switch style {
        case .title:
            font = .systemFont(ofSize: 18, weight: .semibold)
            color = .labelColor
        case .heading:
            font = .systemFont(ofSize: 12, weight: .semibold)
            color = .secondaryLabelColor
            paragraph.paragraphSpacingBefore = 10
        case .muted, .image:
            font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
            color = .secondaryLabelColor
        case .code, .failure, .added:
            font = .monospacedSystemFont(ofSize: 12, weight: style == .failure ? .medium : .regular)
            color = style == .failure ? .systemRed : style == .added ? .systemGreen : .labelColor
        case .body:
            font = .systemFont(ofSize: 13)
            color = .labelColor
        case .keys:
            font = .monospacedSystemFont(ofSize: 12, weight: .semibold)
            color = .labelColor
            paragraph.lineSpacing = 5
        }
        return [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]
    }
}
