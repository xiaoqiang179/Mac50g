import AppKit
import Mac50gHost
import UniformTypeIdentifiers

@MainActor
final class PrinterWindowController: NSWindowController {
    private let printerViewController: PrinterViewController

    init(session: EmulatorSession) {
        printerViewController = PrinterViewController(session: session)

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 440, height: 680),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "HP 82240B Printer"
        window.contentMinSize = NSSize(width: 400, height: 420)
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
    private let textView = PrinterTextView()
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

    init(session: EmulatorSession) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        session.setPrinterStatusHandler { [weak self] snapshot in
            self?.update(with: snapshot)
        }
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

        let controls = NSStackView(views: [
            powerButton,
            advanceButton,
            clearButton,
            autoScrollButton,
        ])
        controls.orientation = .horizontal
        controls.alignment = .centerY
        controls.spacing = 12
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
        scrollView.borderType = .bezelBorder
        scrollView.drawsBackground = true
        scrollView.backgroundColor = .windowBackgroundColor
        scrollView.translatesAutoresizingMaskIntoConstraints = false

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

            scrollView.leadingAnchor.constraint(
                equalTo: root.leadingAnchor,
                constant: 12
            ),
            scrollView.trailingAnchor.constraint(
                equalTo: root.trailingAnchor,
                constant: -12
            ),
            scrollView.topAnchor.constraint(
                equalTo: statusLabel.bottomAnchor,
                constant: 8
            ),
            scrollView.bottomAnchor.constraint(
                equalTo: root.bottomAnchor,
                constant: -12
            ),
        ])

        applyDisplayMode()
        view = root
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

    private func refreshTextView() {
        guard AppSettings.shared.printerTextMode else { return }
        let lines = HP82240PaperTextDecoder.decode(paper.rawData)
        textView.update(
            lines: lines,
            columns: paper.columns,
            showLineNumbers: AppSettings.shared.printerLineNumbers
        )
    }

    private func applyDisplayMode() {
        let textMode = AppSettings.shared.printerTextMode
        modeControl.selectedSegment = textMode ? 1 : 0
        lineNumbersButton.isEnabled = textMode
        scrollView.documentView = textMode ? textView : paperView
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

        if let window = view.window {
            alert.beginSheetModal(for: window) { [weak self] response in
                if response == .alertFirstButtonReturn {
                    self?.session.clearPrinterPaper()
                }
            }
        } else if alert.runModal() == .alertFirstButtonReturn {
            session.clearPrinterPaper()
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

        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try session.loadPrinterRawData(at: url)
        } catch {
            present(error: error)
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

        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await session.savePrinterRawData(to: url)
            } catch {
                present(error: error)
            }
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
        guard panel.runModal() == .OK, let url = panel.url else { return }

        let currentPaper = paper
        Task { @MainActor [weak self] in
            do {
                let data = try await Task.detached(priority: .userInitiated) {
                    try HP82240PaperDocumentEncoder.makePNGData(
                        paper: currentPaper
                    )
                }.value
                try data.write(to: url, options: .atomic)
            } catch {
                self?.present(error: error)
            }
        }
    }

    func chooseAndExportPDF() {
        let panel = NSSavePanel()
        panel.title = "Export HP 82240B Paper as PDF"
        panel.prompt = "Export"
        panel.nameFieldStringValue = "HP82240B-Paper.pdf"
        panel.allowedContentTypes = [.pdf]
        guard panel.runModal() == .OK, let url = panel.url else { return }

        let currentPaper = paper
        Task { @MainActor [weak self] in
            do {
                let data = try await Task.detached(priority: .userInitiated) {
                    try HP82240PaperDocumentEncoder.makePDFData(
                        paper: currentPaper
                    )
                }.value
                try data.write(to: url, options: .atomic)
            } catch {
                self?.present(error: error)
            }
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
                _ = operation.run()
            } catch {
                self?.present(error: error)
            }
        }
    }

    private func present(error: Error) {
        statusLabel.stringValue = error.localizedDescription
        statusLabel.textColor = .systemRed
        let alert = NSAlert(error: error)
        if let window = view.window {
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
    private static let horizontalMargin: CGFloat = 24
    private static let verticalMargin: CGFloat = 20
    private static let minimumHeight: CGFloat = 420

    private var paper = HP82240PaperModel()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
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
                x: Self.horizontalMargin,
                y: y,
                width: CGFloat(166) * Self.scale,
                height: height
            )
        )
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        dirtyRect.fill()

        let paperRect = NSRect(
            x: Self.horizontalMargin,
            y: 0,
            width: CGFloat(166) * Self.scale,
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
                                x: Self.horizontalMargin +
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
        let width =
            CGFloat(166) * Self.scale +
            Self.horizontalMargin * 2
        let contentHeight =
            CGFloat(paper.lineCount) * 8 * Self.scale +
            Self.verticalMargin * 2
        setFrameSize(
            NSSize(
                width: width,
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

/// Hybrid render of the decoded HP 82240B paper, shown when the printer window
/// is switched to text mode: text-only lines are drawn as crisp monospaced
/// text, and any line carrying graphic columns is drawn back as that line's
/// thermal-paper bitmap. Optionally draws a right-aligned line-number gutter.
@MainActor
private final class PrinterTextView: NSView {
    private static let lineHeight: CGFloat = 16
    private static let horizontalPadding: CGFloat = 12
    private static let verticalPadding: CGFloat = 12
    private static let gutterSpacing: CGFloat = 12
    private static let minimumWidth: CGFloat = 360
    private static let minimumHeight: CGFloat = 420
    private static let rasterScale: CGFloat = 2
    private static let paperWidth = 166

    private let font = NSFont.monospacedSystemFont(
        ofSize: 12,
        weight: .regular
    )
    private let numberFont = NSFont.monospacedSystemFont(
        ofSize: 11,
        weight: .regular
    )

    private var lines: [HP82240PaperLine] = []
    private var columns = Data()
    private var showLineNumbers = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setAccessibilityElement(true)
        setAccessibilityRole(.staticText)
        setAccessibilityLabel("HP 82240B printer text")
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
        lines: [HP82240PaperLine],
        columns: Data,
        showLineNumbers: Bool
    ) {
        self.lines = lines
        self.columns = columns
        self.showLineNumbers = showLineNumbers
        updateFrameSize()
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        dirtyRect.fill()

        guard !lines.isEmpty else {
            drawEmptyMessage()
            return
        }

        let contentX = textLeadingX()
        let textAttributes: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: NSColor.labelColor,
        ]
        let numberAttributes: [NSAttributedString.Key: Any] = [
            .font: numberFont,
            .foregroundColor: NSColor.secondaryLabelColor,
        ]

        columns.withUnsafeBytes { rawBuffer in
            let bytes = rawBuffer.bindMemory(to: UInt8.self)
            for (index, line) in lines.enumerated() {
                let y = Self.verticalPadding + CGFloat(index) * Self.lineHeight
                if showLineNumbers {
                    let number = String(index + 1)
                    let size = (number as NSString).size(
                        withAttributes: numberAttributes
                    )
                    (number as NSString).draw(
                        at: NSPoint(
                            x: contentX - Self.gutterSpacing - size.width,
                            y: y
                        ),
                        withAttributes: numberAttributes
                    )
                }
                if line.containsGraphics {
                    drawRasterLine(
                        index,
                        atY: y,
                        x: contentX,
                        columns: bytes
                    )
                } else {
                    (line.text as NSString).draw(
                        at: NSPoint(x: contentX, y: y),
                        withAttributes: textAttributes
                    )
                }
            }
        }
    }

    private func drawRasterLine(
        _ lineIndex: Int,
        atY y: CGFloat,
        x: CGFloat,
        columns: UnsafeBufferPointer<UInt8>
    ) {
        let lineOffset = lineIndex * Self.paperWidth
        guard lineOffset + Self.paperWidth <= columns.count else { return }

        NSGraphicsContext.current?.shouldAntialias = false
        let ink = NSBezierPath()
        for column in 0..<Self.paperWidth {
            let bits = columns[lineOffset + column]
            guard bits != 0 else { continue }
            for bit in 0..<8 where bits & (1 << UInt8(bit)) != 0 {
                ink.appendRect(
                    NSRect(
                        x: x + CGFloat(column) * Self.rasterScale,
                        y: y + CGFloat(bit) * Self.rasterScale,
                        width: Self.rasterScale,
                        height: Self.rasterScale
                    )
                )
            }
        }
        NSColor.black.setFill()
        ink.fill()
    }

    private func updateFrameSize() {
        let gutterWidth = showLineNumbers
            ? numberColumnWidth() + Self.gutterSpacing
            : 0
        let maxTextWidth = lines
            .map { ($0.text as NSString).size(withAttributes: [.font: font]).width }
            .max() ?? 0
        let rasterWidth = CGFloat(Self.paperWidth) * Self.rasterScale
        let contentWidth = max(rasterWidth, maxTextWidth)
        let width = max(
            Self.horizontalPadding * 2 + gutterWidth + contentWidth,
            Self.minimumWidth
        )
        let height = max(
            Self.verticalPadding * 2 +
                CGFloat(max(lines.count, 1)) * Self.lineHeight,
            Self.minimumHeight
        )
        setFrameSize(NSSize(width: width, height: height))
    }

    private func numberColumnWidth() -> CGFloat {
        let widest = String(max(lines.count, 1))
        return (widest as NSString).size(
            withAttributes: [.font: numberFont]
        ).width
    }

    private func textLeadingX() -> CGFloat {
        guard showLineNumbers else { return Self.horizontalPadding }
        return Self.horizontalPadding +
            numberColumnWidth() +
            Self.gutterSpacing
    }

    private func drawEmptyMessage() {
        let message = "No printout yet"
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13),
            .foregroundColor: NSColor.secondaryLabelColor,
        ]
        message.draw(
            at: NSPoint(
                x: Self.horizontalPadding,
                y: Self.verticalPadding
            ),
            withAttributes: attributes
        )
    }
}
