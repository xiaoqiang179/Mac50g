import AppKit
import Mac50gL10n
import Mac50gHost
import UniformTypeIdentifiers

@MainActor
final class PrinterViewController: NSViewController {
    private let session: EmulatorSession
    private let settings: AppSettings
    private let paperView = PrinterPaperView()
    private let textView = PrinterTextView(frame: .zero)
    private let panel = PrinterPanelView(frame: NSRect(x: 0, y: 0, width: 440, height: 680))
    private var scrollView: NSScrollView { panel.scroll }
    private var sharingPicker: NSSharingServicePicker?
    private var paper = HP82240PaperModel()
    private enum Status {
        case snapshot(HP82240PrinterSnapshot)
        case rejected(Error)
        case operationFailed(Error)
    }
    private var status: Status? { didSet { refreshStatus() } }
    private var showingEmptyText = false
    private var previousViewportHeight: CGFloat = 0
    private var following = true

    init(session: EmulatorSession, settings: AppSettings = .shared) {
        self.session = session
        self.settings = settings
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
        view = panel
        let deck = panel.deck
        deck.powerButton.target = self
        deck.powerButton.action = #selector(togglePower(_:))
        deck.powerButton.state = .on
        deck.advanceButton.target = self
        deck.advanceButton.action = #selector(advancePaper(_:))
        deck.clearButton.target = self
        deck.clearButton.action = #selector(confirmClear(_:))
        for button in [deck.printButton, deck.exportButton, deck.shareButton] { button.isEnabled = false }
        panel.cutter.target = self
        panel.cutter.action = #selector(confirmClear(_:))
        panel.cutter.isBordered = false
        panel.cutter.title = ""
        panel.cutter.isEnabled = false
        deck.clearButton.isEnabled = false
        deck.printButton.target = self
        deck.printButton.action = #selector(printPaper)
        deck.exportButton.target = self
        deck.exportButton.action = #selector(exportPaper(_:))
        deck.shareButton.target = self
        deck.shareButton.action = #selector(sharePaper(_:))
        panel.follow.target = self
        panel.follow.action = #selector(toggleFollow(_:))
        panel.mode.target = self
        panel.mode.action = #selector(changeDisplayMode(_:))
        panel.lineNumbers.target = self
        panel.lineNumbers.action = #selector(toggleLineNumbers(_:))
        paperView.onTravel = { [weak panel] offset in
            panel?.cutter.travel = offset
            panel?.deck.pulse = min(1, offset / PrinterPaperView.lineHeight)
        }
        panel.onViewportChange = { [weak self] in self?.fitDocumentWidth() }
        NotificationCenter.default.addObserver(self, selector: #selector(refreshLocalization),
                                               name: L10n.didChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(applyPrinterSettings),
                                               name: AppSettings.printerDidChangeNotification, object: settings)
        refreshLocalization()
        configureTextView()
        applyPrinterSettings()
        // Registration may synchronously deliver the restored roll and power state.
        session.setPrinterStatusHandler { [weak self] snapshot in
            self?.update(with: snapshot)
        }
    }

    @objc private func refreshLocalization() {
        title = L10n.printer("window.title")
        panel.setAccessibilityLabel(title)
        panel.refreshLocalization()
        paperView.setAccessibilityLabel(L10n.printer("paper.label"))
        refreshStatus()
        // Keep existing text in place to preserve selection, attachments, and reading position.
        if showingEmptyText { refreshTextView() }
    }

    private func fitDocumentWidth() {
        guard let document = scrollView.documentView, scrollView.contentSize.width > 0 else { return }
        if document === paperView {
            paperView.fit(scrollView.contentSize)
        } else if document.frame.width != scrollView.contentSize.width {
            document.setFrameSize(NSSize(width: scrollView.contentSize.width, height: document.frame.height))
        }
        // AppKit first clips the old scroll range on resize. Realign the cutter using the new paper length.
        let viewport = scrollView.contentView.bounds
        let previousHeight = previousViewportHeight
        previousViewportHeight = viewport.height
        guard viewport.height != previousHeight, following else { return }
        scrollPaperToBottom()
    }

    private func update(with snapshot: HP82240PrinterSnapshot) {
        let oldLineCount = paper.lineCount
        do {
            try paper.apply(snapshot)
        } catch {
            status = .rejected(error)
            return
        }

        let moved = snapshot.currentLine != paperView.head
        paperView.update(paper, snapshot: snapshot, following: following)
        fitDocumentWidth()
        refreshTextView()
        panel.deck.clearButton.isEnabled = !snapshot.rawData.isEmpty
        panel.cutter.isEnabled = !snapshot.rawData.isEmpty
        panel.deck.powerButton.state = snapshot.poweredOn ? .on : .off
        panel.deck.advanceButton.isEnabled = snapshot.poweredOn && !snapshot.paperOut
        status = .snapshot(snapshot)

        if following &&
            (moved || snapshot.replacesPaper ||
                snapshot.changedLineCount != 0 ||
                snapshot.paperLineCount != oldLineCount) {
            followOutput()
        }
    }

    private func configureTextView() {
        textView.isEditable = false
        textView.isSelectable = true
        textView.isRichText = true
        textView.drawsBackground = true
        textView.backgroundColor = WorkspacePanel.contentColor
        textView.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        textView.minSize = NSSize(width: 0, height: 0)
        textView.maxSize = NSSize(
            width: CGFloat.greatestFiniteMagnitude,
            height: CGFloat.greatestFiniteMagnitude
        )
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.textContainer?.widthTracksTextView = true
        textView.textContainer?.containerSize = NSSize(
            width: 0,
            height: CGFloat.greatestFiniteMagnitude
        )
    }

    private func refreshTextView() {
        guard settings.printerTextMode else { return }
        let lines = HP82240PaperTextDecoder.decode(paper.rawData)
        let document: NSAttributedString
        showingEmptyText = lines.isEmpty
        if lines.isEmpty {
            document = NSAttributedString(
                string: L10n.printer("paper.empty"),
                attributes: [
                    .font: NSFont.systemFont(ofSize: 13),
                    .foregroundColor: NSColor.secondaryLabelColor,
                ]
            )
        } else {
            document = makeAttributedDocument(
                lines: lines,
                columns: paper.columns
            )
        }
        textView.textStorage?.setAttributedString(document)
    }

    private func makeAttributedDocument(
        lines: [HP82240PaperLine],
        columns: Data
    ) -> NSAttributedString {
        let document = NSMutableAttributedString()
        let textFont = NSFont.monospacedSystemFont(
            ofSize: 12,
            weight: .regular
        )
        let textColor = NSColor.labelColor

        for (index, line) in lines.enumerated() {
            if line.containsGraphics {
                if let image = makeGraphicLineImage(
                    lineIndex: index,
                    columns: columns
                ) {
                    let attachment = PrinterGraphicAttachment()
                    attachment.image = image
                    attachment.paperColor = paperView.paperColor
                    document.append(NSAttributedString(attachment: attachment))
                }
                document.append(NSAttributedString(string: "\n"))
            } else {
                document.append(NSAttributedString(
                    string: line.text + "\n",
                    attributes: [
                        .font: textFont,
                        .foregroundColor: textColor,
                    ]
                ))
            }
        }
        return document
    }

    private func makeGraphicLineImage(
        lineIndex: Int,
        columns: Data
    ) -> NSImage? {
        let width = 166
        let height = 8
        var pixels = Data(repeating: 0xFF, count: width * height)
        columns.withUnsafeBytes { rawBuffer in
            let bytes = rawBuffer.bindMemory(to: UInt8.self)
            let offset = lineIndex * width
            guard offset + width <= bytes.count else { return }
            for column in 0..<width {
                let bits = bytes[offset + column]
                guard bits != 0 else { continue }
                for bit in 0..<height where bits & (1 << UInt8(bit)) != 0 {
                    pixels[bit * width + column] = 0
                }
            }
        }
        guard let image = try? HP82240PaperDocumentEncoder.makeImage(
            width: width,
            height: height,
            bytesPerRow: width,
            pixels: pixels
        ) else {
            return nil
        }
        return NSImage(
            cgImage: image,
            size: NSSize(width: width * 2, height: height * 2)
        )
    }

    @objc private func applyPrinterSettings() {
        let textMode = settings.printerTextMode
        let changedFollow = following != settings.printerFollow
        following = settings.printerFollow
        panel.follow.state = following ? .on : .off
        panel.lineNumbers.state = settings.printerLineNumbers ? .on : .off
        textView.showsLineNumbers = settings.printerLineNumbers
        panel.mode.selectedSegment = textMode ? 1 : 0

        let color = settings.printerPaperColor
        let changedColor = paperView.paperColor != color
        paperView.paperColor = color
        let document: NSView = textMode ? textView : paperView
        let changedMode = scrollView.documentView !== document
        if changedMode {
            scrollView.documentView = document
            panel.showText(textMode)
            fitDocumentWidth()
            refreshTextView()
        } else if textMode && changedColor, let storage = textView.textStorage {
            // Recolor in place so a live picker drag never replaces the selection or scroll position.
            storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: storage.length)) { value, _, _ in
                (value as? PrinterGraphicAttachment)?.paperColor = color
            }
            textView.needsDisplay = true
        }
        if following && (changedMode || changedFollow) { followOutput() }
        if !following && changedFollow { paperView.stopMotion() }
    }

    @objc private func changeDisplayMode(_ sender: NSSegmentedControl) {
        settings.printerTextMode = sender.selectedSegment == 1
    }

    @objc private func toggleLineNumbers(_ sender: NSButton) {
        settings.printerLineNumbers = sender.state == .on
    }

    private func refreshStatus() {
        switch status {
        case .snapshot(let snapshot):
            updateStatus(with: snapshot)
        case .rejected(let error):
            showStatus(L10n.printer("error.update"), color: .systemRed, details: errorSummary(error))
        case .operationFailed(let error):
            showStatus(L10n.printer("error.operation"), color: .systemRed, details: errorSummary(error))
        case nil:
            break
        }
    }

    private func updateStatus(with snapshot: HP82240PrinterSnapshot) {
        let state: (String, NSColor?)
        if !snapshot.poweredOn {
            state = (L10n.printer("status.off"), nil)
        } else if snapshot.failureCode != nil {
            state = (snapshot.outOfMemory ? L10n.printer("status.memory") : L10n.printer("status.failed"), .systemRed)
        } else if snapshot.paperOut {
            state = (L10n.printer("status.paper"), .systemOrange)
        } else if snapshot.hasTransportWarning {
            state = (L10n.printer("status.transport"), .systemOrange)
        } else {
            state = (L10n.printer("status.ready"), NSColor(graphiteRGB: 0x44ef87))
        }
        var diagnostics = [
            L10n.printer(snapshot.rawByteCount == 1 ? "status.bytes.one" : "status.bytes.other",
                         snapshot.rawByteCount),
            L10n.printer(snapshot.paperLineCount == 1 ? "status.lines.one" : "status.lines.other",
                         snapshot.paperLineCount),
            L10n.printer("status.diagnostics", snapshot.correctedByteCount, snapshot.errorByteCount,
                         snapshot.transportDroppedByteCount, snapshot.serialDroppedByteCount)
        ]
        if let code = snapshot.failureCode { diagnostics.append(L10n.printer("status.code", code)) }
        showStatus(state.0, color: state.1, details: diagnostics.joined(separator: " · "))
        let deck = panel.deck
        for button in [deck.printButton, deck.exportButton, deck.shareButton] {
            button.isEnabled = snapshot.paperLineCount != 0
        }
    }

    private func showStatus(_ status: String, color: NSColor?, details: String) {
        panel.deck.lightColor = color
        let power = panel.deck.powerButton
        power.toolTip = L10n.printer("power.status", status, details)
        power.setAccessibilityLabel(L10n.printer("power.label", status))
        power.setAccessibilityHelp(details)
    }

    private func followOutput() {
        if scrollView.documentView === paperView {
            scrollPaperToBottom()
        } else {
            // TextKit needs another layout pass to measure the full height including bitmap attachments.
            DispatchQueue.main.async { [weak self] in
                guard let self, following, scrollView.documentView === textView else { return }
                scrollPaperToBottom()
            }
        }
    }

    @objc private func toggleFollow(_ sender: NSButton) {
        settings.printerFollow = sender.state == .on
    }

    private func scrollPaperToBottom() {
        guard let documentView = scrollView.documentView else { return }
        if documentView === textView {
            // TextKit lays out long text in sections. Finish layout before scrolling to the full height with graphics.
            let end = textView.textStorage?.length ?? 0
            textView.scrollRangeToVisible(NSRange(location: end, length: 0))
        }
        let visibleHeight = scrollView.contentView.bounds.height
        let targetY = max(documentView.bounds.height - visibleHeight, 0)
        scrollView.contentView.scroll(
            to: NSPoint(x: 0, y: targetY)
        )
        scrollView.reflectScrolledClipView(scrollView.contentView)
    }

    @objc private func togglePower(_ sender: NSButton) {
        session.setPrinterPower(sender.state == .on)
    }

    @objc private func advancePaper(_ sender: Any?) {
        session.advancePrinterPaper()
    }

    @objc private func confirmClear(_ sender: Any?) {
        let alert = NSAlert()
        alert.messageText = L10n.printer("tear.confirm")
        alert.informativeText =
            L10n.printer("tear.warning")
        alert.alertStyle = .warning
        alert.addButton(withTitle: L10n.printer("tear.action"))
        alert.addButton(withTitle: L10n.printer("cancel")).keyEquivalent = "\u{1b}"

        if let window = presentationWindow {
            alert.beginSheetModal(for: window) { [weak self] response in
                if response == .alertFirstButtonReturn {
                    self?.session.clearPrinterPaper()
                }
            }
        } else if alert.runModal() == .alertFirstButtonReturn {
            session.clearPrinterPaper()
        }
    }

    private var presentationWindow: NSWindow? {
        guard let window = view.window, window.isVisible else { return nil }
        return window
    }

    private func chooseURL(
        with panel: NSSavePanel,
        perform action: @escaping @MainActor (URL) async throws -> Void
    ) {
        Task { @MainActor in
            let response: NSApplication.ModalResponse
            if let window = presentationWindow {
                response = await panel.beginSheetModal(for: window)
            } else {
                response = await panel.begin()
            }
            guard response == .OK, let url = panel.url else { return }
            do {
                try await action(url)
            } catch {
                present(error: error)
            }
        }
    }

    func chooseAndLoadRawData() {
        let panel = NSOpenPanel()
        panel.title = L10n.printer("open.title")
        panel.prompt = L10n.printer("open.action")
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        if let binaryType = UTType(filenameExtension: "bin") {
            panel.allowedContentTypes = [binaryType]
        }

        chooseURL(with: panel) { [session] url in
            try session.loadPrinterRawData(at: url)
        }
    }

    @objc func chooseAndSaveRawData() {
        let panel = NSSavePanel()
        panel.title = L10n.printer("save.title")
        panel.prompt = L10n.printer("save.action")
        panel.nameFieldStringValue = "HP82240B.bin"
        if let binaryType = UTType(filenameExtension: "bin") {
            panel.allowedContentTypes = [binaryType]
        }

        chooseURL(with: panel) { [session] url in
            try await session.savePrinterRawData(to: url)
        }
    }

    func copyPaper() {
        let currentPaper = paper
        Task { @MainActor [weak self] in
            do {
                let data = try await Task.detached(priority: .userInitiated) {
                    try HP82240PaperDocumentEncoder.makePNGData(
                        paper: currentPaper
                    )
                }.value
                let pasteboard = NSPasteboard.general
                pasteboard.clearContents()
                guard pasteboard.setData(data, forType: .png) else {
                    throw PrinterPaperOutputError.pasteboardWriteFailed
                }
            } catch {
                self?.present(error: error)
            }
        }
    }

    @objc private func exportPaper(_ sender: NSButton) {
        let menu = NSMenu()
        for (name, action) in [(L10n.printer("export.png"), #selector(chooseAndExportPNG)),
                               (L10n.printer("export.pdf"), #selector(chooseAndExportPDF)),
                               (L10n.printer("export.raw"), #selector(chooseAndSaveRawData))] {
            menu.addItem(withTitle: name, action: action, keyEquivalent: "").target = self
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.maxY), in: sender)
    }

    @objc private func sharePaper(_ sender: NSButton) {
        let currentPaper = paper
        Task { [weak self] in
            do {
                let data = try await Task.detached(priority: .userInitiated) {
                    try HP82240PaperDocumentEncoder.makePNGData(paper: currentPaper)
                }.value
                guard let self, sender.window?.isVisible == true, let image = NSImage(data: data) else { return }
                let picker = NSSharingServicePicker(items: [image])
                sharingPicker = picker
                picker.show(relativeTo: sender.bounds, of: sender, preferredEdge: .maxY)
            } catch {
                self?.present(error: error)
            }
        }
    }

    @objc func chooseAndExportPNG() {
        let panel = NSSavePanel()
        panel.title = L10n.printer("export.png.title")
        panel.prompt = L10n.printer("export")
        panel.nameFieldStringValue = "HP82240B-Paper.png"
        panel.allowedContentTypes = [.png]
        chooseURL(with: panel) { [self] url in
            let currentPaper = paper
            try await Task.detached(priority: .userInitiated) {
                let data = try HP82240PaperDocumentEncoder.makePNGData(paper: currentPaper)
                try data.write(to: url, options: .atomic)
            }.value
        }
    }

    @objc func chooseAndExportPDF() {
        let panel = NSSavePanel()
        panel.title = L10n.printer("export.pdf.title")
        panel.prompt = L10n.printer("export")
        panel.nameFieldStringValue = "HP82240B-Paper.pdf"
        panel.allowedContentTypes = [.pdf]
        chooseURL(with: panel) { [self] url in
            let currentPaper = paper
            try await Task.detached(priority: .userInitiated) {
                let data = try HP82240PaperDocumentEncoder.makePDFData(paper: currentPaper)
                try data.write(to: url, options: .atomic)
            }.value
        }
    }

    @objc func printPaper() {
        let currentPaper = paper
        Task { @MainActor [weak self] in
            do {
                let raster = try await Task.detached(
                    priority: .userInitiated
                ) {
                    try HP82240PaperRenderer.makeRaster(
                        paper: currentPaper
                    )
                }.value
                let printView = try PrinterPaperPrintView(raster: raster)
                let printInfo = NSPrintInfo.shared.copy() as! NSPrintInfo
                printInfo.horizontalPagination = .fit
                printInfo.verticalPagination = .automatic
                printInfo.isHorizontallyCentered = true
                printInfo.isVerticallyCentered = false
                let operation = NSPrintOperation(
                    view: printView,
                    printInfo: printInfo
                )
                operation.showsPrintPanel = true
                operation.showsProgressPanel = true
                if let window = self?.presentationWindow {
                    operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
                } else {
                    _ = operation.run()
                }
            } catch {
                self?.present(error: error)
            }
        }
    }

    private func errorSummary(_ error: Error) -> String {
        switch error {
        case is PrinterPaperOutputError:
            return L10n.printer("error.copy")
        case is HP82240PaperDocumentEncoderError, is HP82240PaperRendererError:
            return L10n.printer("error.render")
        case EmulatorSession.SessionError.printerDataUnavailable:
            return L10n.printer("error.raw")
        case let error as CocoaError where error.isFileError:
            return L10n.printer(error.code.rawValue < CocoaError.Code.fileWriteUnknown.rawValue
                ? "error.read" : "error.write")
        default:
            let info = error as NSError
            return L10n.printer("error.detail", info.domain, info.code)
        }
    }

    private func present(error: Error) {
        status = .operationFailed(error)
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = L10n.printer("error.operation")
        alert.informativeText = errorSummary(error)
        alert.addButton(withTitle: L10n.printer("ok"))
        if let window = presentationWindow {
            alert.beginSheetModal(for: window)
        } else {
            alert.runModal()
        }
        NSSound.beep()
    }
}

private enum PrinterPaperOutputError: Error {
    case pasteboardWriteFailed
}

// Line numbers switch to NSLayoutManager. Both TextKit paths must fit graphics to the actual line width.
private final class PrinterGraphicAttachment: NSTextAttachment {
    // Replace only the image drawn by TextKit. Rich-text copies retain the attachment’s original monochrome image.
    var paperColor = PrinterPaperColor.classic {
        didSet { cachedPreview = nil }
    }
    private var cachedPreview: NSImage?
    private var preview: NSImage? {
        if let cachedPreview { return cachedPreview }
        guard let original = image else { return nil }
        let color = paperColor
        cachedPreview = NSImage(size: original.size, flipped: false) { rect in
            original.draw(in: rect)
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.saveGState()
            if color.usesLightInk {
                // Invert the dots before tinting the dark paper, leaving the ink white.
                context.setBlendMode(.difference)
                context.setFillColor(NSColor.white.cgColor)
                context.fill(rect)
                context.setBlendMode(.screen)
            } else {
                context.setBlendMode(.multiply)
            }
            context.setFillColor(color.background.cgColor)
            context.fill(rect)
            context.restoreGState()
            return true
        }
        return cachedPreview
    }

    override func image(forBounds imageBounds: CGRect, textContainer: NSTextContainer?,
                        characterIndex charIndex: Int) -> NSImage? {
        preview
    }

    override func image(for bounds: CGRect, attributes: [NSAttributedString.Key: Any],
                        location: any NSTextLocation, textContainer: NSTextContainer?) -> NSImage? {
        preview
    }

    override func attachmentBounds(
        for textContainer: NSTextContainer?,
        proposedLineFragment lineFrag: CGRect,
        glyphPosition position: CGPoint,
        characterIndex charIndex: Int
    ) -> CGRect {
        graphicBounds(in: lineFrag, container: textContainer)
    }

    override func attachmentBounds(
        for attributes: [NSAttributedString.Key: Any],
        location: any NSTextLocation,
        textContainer: NSTextContainer?,
        proposedLineFragment: CGRect,
        position: CGPoint
    ) -> CGRect {
        graphicBounds(in: proposedLineFragment, container: textContainer)
    }

    private func graphicBounds(in fragment: CGRect, container: NSTextContainer?) -> CGRect {
        let padding = container?.lineFragmentPadding ?? 0
        let width = min(332, max(1, fragment.width - padding * 2))
        return CGRect(x: 0, y: 0, width: width, height: width * 8 / 166)
    }
}

/// Read-only text view for the printer's hybrid text mode. Line numbers are
/// drawn in a left gutter inside `draw(_:)`, outside the selectable text, so
/// they never enter the copy buffer or the selection.
@MainActor
private final class PrinterTextView: NSTextView {
    private static let gutterWidth: CGFloat = 44
    private static let gutterPadding: CGFloat = 10
    private static let contentPadding: CGFloat = 12

    private let numberFont = NSFont.monospacedSystemFont(
        ofSize: 11,
        weight: .regular
    )
    private let numberColor = NSColor.secondaryLabelColor

    var showsLineNumbers = false {
        didSet {
            guard showsLineNumbers != oldValue else { return }
            updateTextContainerInset()
            needsDisplay = true
        }
    }

    override init(frame: NSRect) {
        super.init(frame: frame)
        updateTextContainerInset()
    }

    override init(frame frameRect: NSRect, textContainer container: NSTextContainer?) {
        super.init(frame: frameRect, textContainer: container)
        updateTextContainerInset()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func draw(_ dirtyRect: NSRect) {
        // NSTextView narrows the clip to the text container while drawing the body. Line numbers sit outside that region.
        NSGraphicsContext.saveGraphicsState()
        super.draw(dirtyRect)
        NSGraphicsContext.restoreGraphicsState()
        if showsLineNumbers {
            drawLineNumbers(in: dirtyRect)
        }
    }

    private func updateTextContainerInset() {
        let leading = showsLineNumbers
            ? Self.gutterWidth + Self.gutterPadding
            : Self.contentPadding
        textContainerInset = NSSize(
            width: leading,
            height: Self.contentPadding
        )
    }

    private func drawLineNumbers(in rect: NSRect) {
        guard let textContainer, let layoutManager else { return }
        let origin = textContainerOrigin
        let glyphRange = layoutManager.glyphRange(
            forBoundingRect: NSRect(x: 0, y: rect.minY - origin.y,
                                    width: textContainer.size.width, height: rect.height),
            in: textContainer
        )
        let text = string as NSString
        let attributes: [NSAttributedString.Key: Any] = [
            .font: numberFont,
            .foregroundColor: numberColor,
        ]

        layoutManager.enumerateLineFragments(
            forGlyphRange: glyphRange
        ) { lineRect, _, _, fragmentRange, _ in
            let charIndex = layoutManager.characterIndexForGlyph(
                at: fragmentRange.location
            )
            let number = String(self.lineNumber(at: charIndex, in: text))
            let size = (number as NSString).size(withAttributes: attributes)
            let x = Self.gutterWidth - Self.gutterPadding - size.width
            let y = origin.y + lineRect.minY + (lineRect.height - size.height) / 2
            (number as NSString).draw(
                at: NSPoint(x: x, y: y),
                withAttributes: attributes
            )
        }
    }

    private func lineNumber(at charIndex: Int, in text: NSString) -> Int {
        guard charIndex > 0 else { return 1 }
        let prefix = text.substring(
            with: NSRange(location: 0, length: charIndex)
        )
        return prefix.components(separatedBy: .newlines).count
    }
}
