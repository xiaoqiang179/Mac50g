import AppKit
import Mac50gHost
import UniformTypeIdentifiers

@MainActor
final class PrinterWindowController: NSWindowController {
    private let printerViewController: PrinterViewController
    var panelContent: NSViewController { printerViewController }

    init(session: EmulatorSession) {
        printerViewController = PrinterViewController(session: session)

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 440, height: 680),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "HP 82240B Printer"
        window.contentMinSize = NSSize(width: 360, height: 420)
        window.contentViewController = printerViewController
        window.isReleasedWhenClosed = false
        window.setFrameAutosaveName("Mac50gHP82240BPrinterWindow")

        super.init(window: window)
        shouldCascadeWindows = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func chooseAndLoadRawData() {
        printerViewController.chooseAndLoadRawData()
    }

    func chooseAndSaveRawData() {
        printerViewController.chooseAndSaveRawData()
    }

    func copyPaper() {
        printerViewController.copyPaper()
    }

    func chooseAndExportPNG() {
        printerViewController.chooseAndExportPNG()
    }

    func chooseAndExportPDF() {
        printerViewController.chooseAndExportPDF()
    }

    func printPaper() {
        printerViewController.printPaper()
    }
}

@MainActor
private final class PrinterViewController: NSViewController {
    private let session: EmulatorSession
    private let paperView = PrinterPaperView()
    private let textView = PrinterTextView(frame: .zero)
    private let scrollView = NSScrollView()
    private let modeControl = NSSegmentedControl(
        labels: ["Paper", "Text"],
        trackingMode: .selectOne,
        target: nil,
        action: nil
    )
    private let lineNumbersButton = NSButton(
        checkboxWithTitle: "Line numbers",
        target: nil,
        action: nil
    )
    private let powerButton = NSButton(
        checkboxWithTitle: "Power",
        target: nil,
        action: nil
    )
    private let advanceButton = NSButton(
        title: "Advance",
        target: nil,
        action: nil
    )
    private let clearButton = NSButton(
        title: "Clear…",
        target: nil,
        action: nil
    )
    private let autoScrollButton = NSButton(
        checkboxWithTitle: "Auto-scroll",
        target: nil,
        action: nil
    )
    private let statusLabel = NSTextField(labelWithString: "Printer ready")
    private var paper = HP82240PaperModel()
    private var previousViewportHeight: CGFloat = 0

    init(session: EmulatorSession) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
        let root = NSView(
            frame: NSRect(x: 0, y: 0, width: 440, height: 680)
        )

        powerButton.target = self
        powerButton.action = #selector(togglePower(_:))
        powerButton.state = .on
        powerButton.toolTip = "Turn the virtual HP 82240B printer on or off"
        powerButton.setAccessibilityLabel("Printer power")

        advanceButton.target = self
        advanceButton.action = #selector(advancePaper(_:))
        advanceButton.toolTip = "Advance the paper by one printer line"
        advanceButton.setAccessibilityLabel("Advance printer paper")

        clearButton.target = self
        clearButton.action = #selector(confirmClear(_:))
        clearButton.toolTip = "Clear the current virtual paper roll"
        clearButton.setAccessibilityLabel("Clear printer paper")

        autoScrollButton.state = .on
        autoScrollButton.toolTip = "Keep the newest printer output visible"
        autoScrollButton.setAccessibilityLabel("Automatically scroll printer paper")

        modeControl.target = self
        modeControl.action = #selector(changeDisplayMode(_:))
        modeControl.selectedSegment = AppSettings.shared.printerTextMode ? 1 : 0
        modeControl.toolTip = "Show simulated thermal paper or decoded text"
        modeControl.setAccessibilityLabel("Printer display mode")

        lineNumbersButton.target = self
        lineNumbersButton.action = #selector(toggleLineNumbers(_:))
        lineNumbersButton.state =
            AppSettings.shared.printerLineNumbers ? .on : .off
        lineNumbersButton.toolTip = "Prefix each text line with its line number"
        lineNumbersButton.setAccessibilityLabel("Show printer line numbers")

        statusLabel.font = .monospacedSystemFont(
            ofSize: NSFont.smallSystemFontSize,
            weight: .regular
        )
        statusLabel.textColor = .secondaryLabelColor
        statusLabel.lineBreakMode = .byTruncatingTail
        statusLabel.setAccessibilityLabel("Printer status")

        let buttons = [powerButton, advanceButton, clearButton, autoScrollButton]
        for button in buttons {
            button.controlSize = .small
            button.font = .systemFont(ofSize: NSFont.systemFontSize(for: .small))
        }
        let controls = NSStackView(views: buttons)
        controls.orientation = .horizontal
        controls.alignment = .centerY
        controls.spacing = 8
        controls.translatesAutoresizingMaskIntoConstraints = false

        let displayControls = NSStackView(views: [
            modeControl,
            lineNumbersButton,
        ])
        displayControls.orientation = .horizontal
        displayControls.alignment = .centerY
        displayControls.spacing = 12
        displayControls.translatesAutoresizingMaskIntoConstraints = false

        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true
        scrollView.borderType = .noBorder
        scrollView.drawsBackground = true
        scrollView.backgroundColor = .windowBackgroundColor
        scrollView.translatesAutoresizingMaskIntoConstraints = false

        configureTextView()

        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(controls)
        root.addSubview(displayControls)
        root.addSubview(statusLabel)
        root.addSubview(scrollView)

        NSLayoutConstraint.activate([
            controls.leadingAnchor.constraint(
                equalTo: root.leadingAnchor,
                constant: 14
            ),
            controls.trailingAnchor.constraint(
                lessThanOrEqualTo: root.trailingAnchor,
                constant: -14
            ),
            controls.topAnchor.constraint(
                equalTo: root.topAnchor,
                constant: 12
            ),

            displayControls.leadingAnchor.constraint(
                equalTo: root.leadingAnchor,
                constant: 14
            ),
            displayControls.trailingAnchor.constraint(
                lessThanOrEqualTo: root.trailingAnchor,
                constant: -14
            ),
            displayControls.topAnchor.constraint(
                equalTo: controls.bottomAnchor,
                constant: 8
            ),

            statusLabel.leadingAnchor.constraint(
                equalTo: root.leadingAnchor,
                constant: 14
            ),
            statusLabel.trailingAnchor.constraint(
                equalTo: root.trailingAnchor,
                constant: -14
            ),
            statusLabel.topAnchor.constraint(
                equalTo: displayControls.bottomAnchor,
                constant: 8
            ),

            scrollView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            scrollView.topAnchor.constraint(
                equalTo: statusLabel.bottomAnchor,
                constant: 8
            ),
            scrollView.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])

        applyDisplayMode()
        view = root
        // 注册时可能同步收到已恢复的纸卷和电源状态。
        session.setPrinterStatusHandler { [weak self] snapshot in
            self?.update(with: snapshot)
        }
    }

    override func viewDidLayout() {
        super.viewDidLayout()
        fitDocumentWidth()
        // 在高矮不同的窗口间移动时，原本停在纸卷末尾的视口继续跟随。
        let viewport = scrollView.contentView.bounds
        let previousHeight = previousViewportHeight
        previousViewportHeight = viewport.height
        guard viewport.height != previousHeight, autoScrollButton.state == .on,
              let document = scrollView.documentView,
              viewport.minY + previousHeight >= document.bounds.height - 1 else { return }
        scrollPaperToBottom()
    }

    private func fitDocumentWidth() {
        let width = scrollView.contentSize.width
        guard width > 0, let document = scrollView.documentView,
              document.frame.width != width else { return }
        document.setFrameSize(NSSize(width: width, height: document.frame.height))
    }

    private func update(with snapshot: HP82240PrinterSnapshot) {
        let oldLineCount = paper.lineCount
        do {
            try paper.apply(snapshot)
        } catch {
            statusLabel.stringValue =
                "Paper update rejected: \(error.localizedDescription)"
            statusLabel.textColor = .systemRed
            return
        }

        paperView.update(
            paper: paper,
            snapshot: snapshot,
            oldLineCount: oldLineCount
        )
        refreshTextView()
        powerButton.state = snapshot.poweredOn ? .on : .off
        advanceButton.isEnabled = snapshot.poweredOn
        updateStatus(with: snapshot)

        if autoScrollButton.state == .on &&
            (snapshot.replacesPaper ||
                snapshot.changedLineCount != 0 ||
                snapshot.paperLineCount != oldLineCount) {
            DispatchQueue.main.async { [weak self] in
                self?.scrollPaperToBottom()
            }
        }
    }

    private func configureTextView() {
        textView.isEditable = false
        textView.isSelectable = true
        textView.isRichText = true
        textView.drawsBackground = true
        textView.backgroundColor = .windowBackgroundColor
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
        guard AppSettings.shared.printerTextMode else { return }
        textView.showsLineNumbers = AppSettings.shared.printerLineNumbers
        let lines = HP82240PaperTextDecoder.decode(paper.rawData)
        let document: NSAttributedString
        if lines.isEmpty {
            document = NSAttributedString(
                string: "No printout yet",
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

    private func applyDisplayMode() {
        let textMode = AppSettings.shared.printerTextMode
        modeControl.selectedSegment = textMode ? 1 : 0
        lineNumbersButton.isEnabled = textMode
        scrollView.documentView = textMode ? textView : paperView
        fitDocumentWidth()
        refreshTextView()
        if autoScrollButton.state == .on {
            DispatchQueue.main.async { [weak self] in
                self?.scrollPaperToBottom()
            }
        }
    }

    @objc private func changeDisplayMode(_ sender: NSSegmentedControl) {
        AppSettings.shared.printerTextMode = sender.selectedSegment == 1
        applyDisplayMode()
    }

    @objc private func toggleLineNumbers(_ sender: NSButton) {
        AppSettings.shared.printerLineNumbers = sender.state == .on
        applyDisplayMode()
    }

    private func updateStatus(with snapshot: HP82240PrinterSnapshot) {
        var components: [String] = []
        if let failureCode = snapshot.failureCode {
            components.append("Core error \(failureCode)")
            statusLabel.textColor = .systemRed
        } else if !snapshot.poweredOn {
            components.append("Power off")
            statusLabel.textColor = .secondaryLabelColor
        } else if snapshot.paperOut {
            components.append("Out of paper")
            statusLabel.textColor = .systemOrange
        } else if snapshot.rawByteCount == 0 {
            components.append("Ready")
            statusLabel.textColor = .secondaryLabelColor
        } else {
            components.append("Receiving")
            statusLabel.textColor = .secondaryLabelColor
        }

        components.append("\(snapshot.rawByteCount) bytes")
        components.append("\(snapshot.paperLineCount) lines")
        if snapshot.correctedByteCount != 0 {
            components.append("\(snapshot.correctedByteCount) corrected")
        }
        if snapshot.errorByteCount != 0 {
            components.append("\(snapshot.errorByteCount) decode errors")
        }
        if snapshot.transportDroppedByteCount != 0 {
            components.append(
                "\(snapshot.transportDroppedByteCount) dropped"
            )
            statusLabel.textColor = .systemRed
        }
        statusLabel.stringValue = components.joined(separator: " · ")
    }

    private func scrollPaperToBottom() {
        guard let documentView = scrollView.documentView else { return }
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
        alert.messageText = "Clear Printer Paper?"
        alert.informativeText =
            "This removes the current paper roll and its raw printer data."
        alert.alertStyle = .warning
        alert.addButton(withTitle: "Clear")
        alert.addButton(withTitle: "Cancel")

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
        panel.title = "Open HP 82240B Printer Data"
        panel.prompt = "Open"
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        if let binaryType = UTType(filenameExtension: "bin") {
            panel.allowedContentTypes = [binaryType]
        }

        chooseURL(with: panel) { [session] url in
            try session.loadPrinterRawData(at: url)
        }
    }

    func chooseAndSaveRawData() {
        let panel = NSSavePanel()
        panel.title = "Save HP 82240B Printer Data"
        panel.prompt = "Save"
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

    func chooseAndExportPNG() {
        let panel = NSSavePanel()
        panel.title = "Export HP 82240B Paper as PNG"
        panel.prompt = "Export"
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

    func chooseAndExportPDF() {
        let panel = NSSavePanel()
        panel.title = "Export HP 82240B Paper as PDF"
        panel.prompt = "Export"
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

    func printPaper() {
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

    private func present(error: Error) {
        statusLabel.stringValue = error.localizedDescription
        statusLabel.textColor = .systemRed
        let alert = NSAlert(error: error)
        if let window = presentationWindow {
            alert.beginSheetModal(for: window)
        } else {
            alert.runModal()
        }
        NSSound.beep()
    }
}

private enum PrinterPaperOutputError: LocalizedError {
    case pasteboardWriteFailed

    var errorDescription: String? {
        "The HP 82240B paper image could not be copied to the clipboard."
    }
}

@MainActor
private final class PrinterPaperView: NSView {
    private static let scale: CGFloat = 2
    private static let tapeWidth: CGFloat = 166 * scale
    private var horizontalMargin: CGFloat { max(0, floor((bounds.width - Self.tapeWidth) / 2)) }
    private static let verticalMargin: CGFloat = 20
    private static let minimumHeight: CGFloat = 420

    private var paper = HP82240PaperModel()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        autoresizingMask = [.width]
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel("HP 82240B paper tape")
        updateFrameSize()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var isFlipped: Bool { true }
    override var isOpaque: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    func update(
        paper: HP82240PaperModel,
        snapshot: HP82240PrinterSnapshot,
        oldLineCount: UInt32
    ) {
        self.paper = paper
        updateFrameSize()

        if snapshot.replacesPaper ||
            snapshot.paperLineCount != oldLineCount {
            needsDisplay = true
            return
        }
        guard snapshot.changedLineCount != 0 else { return }
        let y = Self.verticalMargin +
            CGFloat(snapshot.changedLineStart * 8) * Self.scale
        let height =
            CGFloat(snapshot.changedLineCount * 8) * Self.scale
        setNeedsDisplay(
            NSRect(
                x: horizontalMargin,
                y: y,
                width: Self.tapeWidth,
                height: height
            )
        )
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        dirtyRect.fill()

        let paperRect = NSRect(
            x: horizontalMargin,
            y: 0,
            width: Self.tapeWidth,
            height: bounds.height
        )
        NSColor(calibratedWhite: 0.985, alpha: 1).setFill()
        paperRect.intersection(dirtyRect).fill()

        guard paper.lineCount != 0 else {
            drawEmptyMessage(in: paperRect)
            return
        }

        let lineHeight = CGFloat(8) * Self.scale
        let firstLine = max(
            Int((dirtyRect.minY - Self.verticalMargin) / lineHeight),
            0
        )
        let lastLine = min(
            Int(
                ceil(
                    (dirtyRect.maxY - Self.verticalMargin) / lineHeight
                )
            ),
            Int(paper.lineCount)
        )
        guard firstLine < lastLine else { return }

        NSGraphicsContext.current?.shouldAntialias = false
        let ink = NSBezierPath()
        paper.columns.withUnsafeBytes { rawBuffer in
            let columns = rawBuffer.bindMemory(to: UInt8.self)
            for line in firstLine..<lastLine {
                let lineOffset = line * 166
                for column in 0..<166 {
                    let bits = columns[lineOffset + column]
                    guard bits != 0 else { continue }
                    for bit in 0..<8 where bits & (1 << UInt8(bit)) != 0 {
                        ink.appendRect(
                            NSRect(
                                x: paperRect.minX +
                                    CGFloat(column) * Self.scale,
                                y: Self.verticalMargin +
                                    CGFloat(line * 8 + bit) * Self.scale,
                                width: Self.scale,
                                height: Self.scale
                            )
                        )
                    }
                }
            }
        }
        NSColor.black.setFill()
        ink.fill()
    }

    private func updateFrameSize() {
        let contentHeight =
            CGFloat(paper.lineCount) * 8 * Self.scale +
            Self.verticalMargin * 2
        setFrameSize(
            NSSize(
                width: frame.width,
                height: max(contentHeight, Self.minimumHeight)
            )
        )
    }

    private func drawEmptyMessage(in paperRect: NSRect) {
        let message = "No printout yet"
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13),
            .foregroundColor: NSColor.secondaryLabelColor,
        ]
        let size = message.size(withAttributes: attributes)
        message.draw(
            at: NSPoint(
                x: paperRect.midX - size.width / 2,
                y: Self.verticalMargin + 8
            ),
            withAttributes: attributes
        )
    }
}

// 显示行号时会切换到 NSLayoutManager，两种 TextKit 路径都要按实际行宽容纳图形。
private final class PrinterGraphicAttachment: NSTextAttachment {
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
        super.draw(dirtyRect)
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
        let glyphRange = layoutManager.glyphRange(
            forBoundingRect: rect,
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
            let y = lineRect.minY + (lineRect.height - size.height) / 2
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
