import AppKit
import Mac50gHost
import Mac50gL10n
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct PrinterPanelTests {
    @Test func paperPreviewUsesMutedGreenStock() throws {
        _ = NSApplication.shared
        let paper = PrinterPaperView()
        paper.fit(NSSize(width: 380, height: 110))
        let bitmap = try #require(paper.bitmapImageRepForCachingDisplay(in: paper.bounds))
        paper.cacheDisplay(in: paper.bounds, to: bitmap)
        let center = try #require(bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)?
            .usingColorSpace(.sRGB))
        #expect((0.6...0.9).contains(center.greenComponent))
        #expect(center.greenComponent > center.redComponent && center.redComponent > center.blueComponent)
    }

    @Test func feedAccumulatesWithoutJumpingAndTearEndsOnFreshPaper() {
        var motion = PrinterPaperMotion()
        motion.advance(by: 16, at: 0)
        #expect(motion.offset == 16)
        motion.step(at: 0.1)
        let remaining = motion.offset
        #expect(remaining > 0 && remaining < 16)
        motion.advance(by: 16, at: 0.1)
        #expect(motion.offset == remaining + 16)
        motion.advance(by: 1600, at: 0.1)
        #expect(motion.offset == 160)
        motion.step(at: 0.6)
        #expect(!motion.active)
        motion.advance(by: 16, at: 0.9)
        motion.detach(at: 1)
        #expect(motion.offset == 0)
        #expect(motion.tear == 0)
        motion.step(at: 1.39)
        #expect(abs((motion.tear ?? 0) - 0.5) < 0.001)
        motion.step(at: 1.8)
        #expect(!motion.active)
    }

    @Test(arguments: [360, 380, 500])
    func feedKeepsThePaperSeatedBehindTheCutter(width: Int) throws {
        _ = NSApplication.shared
        let panel = PrinterPanelView(frame: NSRect(x: 0, y: 0, width: width, height: 420))
        let paper = PrinterPaperView()
        panel.scroll.documentView = paper
        panel.onViewportChange = { [weak panel] in
            if let panel { paper.fit(panel.scroll.contentSize) }
        }
        panel.layoutSubtreeIfNeeded()

        let pipeline = try #require(HP82240PrinterPipeline(logPayloads: false))
        var model = HP82240PaperModel()
        let slit = Int(panel.scroll.frame.maxY)
        let center = Int(panel.bounds.midX)
        func render(_ rect: NSRect) throws -> NSBitmapImageRep {
            let bitmap = try #require(panel.bitmapImageRepForCachingDisplay(in: rect))
            panel.cacheDisplay(in: rect, to: bitmap)
            return bitmap
        }
        func color(_ bitmap: NSBitmapImageRep, in rect: NSRect, x: Int, y: Int) -> NSColor? {
            let column = (x - Int(rect.minX)) * bitmap.pixelsWide / Int(rect.width)
            let row = (y - Int(rect.minY)) * bitmap.pixelsHigh / Int(rect.height)
            return bitmap.colorAt(x: column, y: row)?.usingColorSpace(.sRGB)
        }
        func leftEdge(_ bitmap: NSBitmapImageRep, in rect: NSRect) throws -> Int {
            try #require((0..<center).first { (color(bitmap, in: rect, x: $0, y: slit - 8)?.greenComponent ?? 0) > 0.5 })
        }
        var firstEdge: Int?
        for line in 0...5 {
            let snapshot = pipeline.takeSnapshot()
            #expect(snapshot.currentLine == UInt32(line))
            try model.apply(snapshot)
            paper.update(model, snapshot: snapshot, following: true)
            paper.fit(panel.scroll.contentSize)
            #expect(paper.bounds.height == panel.scroll.contentSize.height)

            let frame = try render(panel.bounds)
            let edge = try leftEdge(frame, in: panel.bounds)
            if let firstEdge { #expect(edge == firstEdge) } else { firstEdge = edge }
            #expect(try #require(color(frame, in: panel.bounds, x: center, y: slit - 4)).greenComponent > 0.5)
            #expect(try #require(color(frame, in: panel.bounds, x: center, y: slit - 1)).greenComponent < 0.4)
            if line == 5 {
                let crop = NSRect(x: 0, y: slit - 12, width: Int(panel.bounds.width), height: 12)
                #expect(try leftEdge(render(crop), in: crop) == edge)
            }

            pipeline.enqueueAdvance()
            pipeline.processPendingInput()
        }
    }

    @Test(arguments: [360, 380, 500])
    func compactControlsLeaveExtraHeightToPaperAndText(width: Int) {
        _ = NSApplication.shared
        let panel = PrinterPanelView(frame: NSRect(x: 0, y: 0, width: CGFloat(width), height: 420))
        let deck = panel.deck
        let buttons = [deck.powerButton, deck.advanceButton, deck.clearButton,
                       panel.deck.printButton, panel.deck.exportButton, panel.deck.shareButton]
        for textMode in [false, true] {
            panel.showText(textMode)
            panel.setFrameSize(NSSize(width: width, height: 420))
            panel.layoutSubtreeIfNeeded()
            let shortViewport = panel.scroll.frame
            panel.setFrameSize(NSSize(width: width, height: 968))
            panel.layoutSubtreeIfNeeded()
            let tallViewport = panel.scroll.frame
            #expect(tallViewport.minY == shortViewport.minY)
            #expect(tallViewport.height - shortViewport.height == CGFloat(968 - 420))
            #expect(tallViewport.height >= panel.bounds.height * 0.85)
            #expect(panel.cutter.isHidden == textMode)
            #expect(panel.lineNumbers.isHidden != textMode)

            var controls: [NSControl] = [panel.mode, panel.follow]
            if textMode { controls.append(panel.lineNumbers) }
            let top = controls.map { $0.convert($0.bounds, to: panel) }.sorted { $0.minX < $1.minX }
            for rect in top {
                #expect(!rect.isEmpty && panel.bounds.contains(rect))
                #expect(rect.maxY <= tallViewport.minY)
            }
            for (left, right) in zip(top, top.dropFirst()) {
                #expect(left.maxX <= right.minX)
            }

            var previousRight = deck.bounds.minX
            for button in buttons {
                let rect = button.convert(button.bounds, to: deck)
                #expect(!button.isHiddenOrHasHiddenAncestor)
                #expect(!rect.isEmpty && deck.bounds.contains(rect))
                #expect(rect.minX >= previousRight)
                #expect(abs(rect.midY - deck.powerButton.frame.midY) <= 1)
                previousRight = rect.maxX
            }
        }
    }

    private func makeHost(_ controller: NSViewController) -> NSWindow {
        let host = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 520),
                            styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        host.isReleasedWhenClosed = false
        host.contentViewController = controller
        return host
    }

    private func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }

    @Test func printerPreferencesUpdateTheOpenRollAndRememberPanelChanges() throws {
        _ = NSApplication.shared
        let domain = UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let settings = AppSettings(defaults: defaults)
        settings.registerDefaults()
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let printer = PrinterViewController(session: session, settings: settings)
        let host = makeHost(printer)
        defer { host.close() }
        let panel = try #require(printer.view as? PrinterPanelView)
        panel.layoutSubtreeIfNeeded()
        let paper = try #require(panel.scroll.documentView as? PrinterPaperView)
        let preferences = PrinterPreferencesViewController(settings: settings)
        let views = descendants(preferences.view)
        func button(_ name: String) throws -> NSButton {
            try #require(views.first { $0.identifier?.rawValue == "settings.printer." + name } as? NSButton)
        }
        func sample() throws -> NSColor {
            // The blank leader is anchored to the cutter, even on a tall, empty roll.
            let rect = NSRect(x: paper.bounds.midX - 4, y: paper.bounds.maxY - 70, width: 8, height: 8)
            let bitmap = try #require(paper.bitmapImageRepForCachingDisplay(in: rect))
            paper.cacheDisplay(in: rect, to: bitmap)
            return try #require(bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)?
                .usingColorSpace(.sRGB))
        }
        #expect(settings.printerPaperColor.rgb == 0xc6ceba)
        try button("white").performClick(nil)
        #expect(settings.printerPaperColor.rgb == 0xffffff)
        let white = try sample()
        #expect(white.blueComponent > 0.9)
        try button("yellow").performClick(nil)
        let yellow = try sample()
        #expect(yellow.redComponent > yellow.blueComponent + 0.08)
        let well = try #require(views.compactMap { $0 as? NSColorWell }.first)
        well.color = NSColor(graphiteRGB: 0x76baff)
        #expect(well.sendAction(well.action, to: well.target))
        let custom = try sample()
        #expect(custom.blueComponent > custom.redComponent + 0.25)
        #expect(panel.scroll.documentView === paper)

        let mode = try #require(views.compactMap { $0 as? NSSegmentedControl }.first)
        mode.selectedSegment = 1
        #expect(mode.sendAction(mode.action, to: mode.target))
        #expect(panel.mode.selectedSegment == 1 && panel.scroll.documentView is NSTextView)
        try button("lineNumbers").performClick(nil)
        #expect(panel.lineNumbers.state == .on)
        #expect(panel.follow.state == .on)
        panel.follow.performClick(nil)
        #expect(try button("follow").state == .off)
        let saved = AppSettings(defaults: defaults)
        #expect(saved.printerPaperColor.rgb == 0x76baff)
        #expect(saved.printerTextMode && saved.printerLineNumbers && !saved.printerFollow)
        panel.mode.selectedSegment = 0
        #expect(panel.mode.sendAction(panel.mode.action, to: panel.mode.target))
        #expect(mode.selectedSegment == 0 && panel.scroll.documentView === paper)
    }

    @Test func reopeningKeepsPaperAndFitsNarrowPane() async throws {
        _ = NSApplication.shared
        let domain = UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let settings = AppSettings(defaults: defaults)
        settings.registerDefaults()
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let panel = PrinterViewController(session: session, settings: settings)
        let host = makeHost(panel)
        defer { host.close() }
        let scroll = try #require(panel.view.subviews.compactMap { $0 as? NSScrollView }.first)
        let document = try #require(scroll.documentView)
        let body = try #require(panel.view as? PrinterPanelView)
        let buttons = [body.deck.powerButton, body.deck.advanceButton, body.deck.clearButton,
                       body.follow, body.deck.printButton, body.deck.exportButton, body.deck.shareButton]
        host.contentViewController = nil
        let data = Data(String(repeating: "123456789\n", count: 100).utf8)
        session.replacePrinterRawData(data)
        #expect(try await session.copyPrinterRawData() == data)
        host.contentViewController = panel
        scroll.scrollerStyle = .legacy
        scroll.autohidesScrollers = false
        for width: CGFloat in [360, 380, 500, 360] {
            host.setContentSize(NSSize(width: width, height: 520))
            panel.view.layoutSubtreeIfNeeded()
            #expect(panel.view.window === host)
            #expect(panel.view.bounds.width == width)
            #expect(scroll.contentSize.width >= 332)
            #expect(scroll.contentSize.width == document.frame.width)
            #expect(body.deck.frame.maxY == body.bounds.maxY)
            for button in buttons {
                let rect = button.convert(button.bounds, to: panel.view)
                #expect(!button.isHiddenOrHasHiddenAncestor)
                #expect(panel.view.bounds.contains(rect))
            }
        }

        for _ in 0..<100 {
            if document.frame.height > scroll.contentSize.height,
               scroll.contentView.bounds.maxY >= document.frame.height - 1 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(document.frame.height > scroll.contentSize.height)
        #expect(scroll.contentView.bounds.maxY >= document.frame.height - 1)
        // Keep the paper bay centered on the housing even with always-visible system scrollers.
        #expect(scroll.scrollerStyle == .overlay)
        #expect(scroll.hasVerticalScroller)
        #expect(scroll.contentSize.width == body.bounds.width)
        #expect(document.frame.width == body.bounds.width)
        #expect(body.cutter.frame.midX == body.bounds.midX)
        #expect(scroll.contentView.bounds.maxY >= document.frame.height - 1)
        host.setContentSize(NSSize(width: 360, height: 420))
        panel.view.layoutSubtreeIfNeeded()
        #expect(scroll.contentView.bounds.maxY >= document.frame.height - 1)
        host.setContentSize(NSSize(width: 360, height: 780))
        panel.view.layoutSubtreeIfNeeded()
        #expect(scroll.contentView.bounds.maxY >= document.frame.height - 1)
        body.follow.performClick(nil)
        scroll.contentView.scroll(to: NSPoint(x: 0, y: 100))
        let before = document.frame.height
        session.advancePrinterPaper()
        for _ in 0..<100 {
            if document.frame.height > before { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(document.frame.height == before + PrinterPaperView.lineHeight)
        #expect(scroll.contentView.bounds.minY == 100)
        body.follow.performClick(nil)
        #expect(scroll.contentView.bounds.maxY >= document.frame.height - 1)
        host.contentViewController = nil
        #expect(panel.view.window == nil)
        host.contentViewController = panel
        #expect(panel.view.window === host)
        #expect(scroll.documentView === document)
    }

    @Test func textFollowsPastLazyLayoutAndGraphicAttachments() async throws {
        _ = NSApplication.shared
        let domain = UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let settings = AppSettings(defaults: defaults)
        settings.registerDefaults()
        settings.printerTextMode = true
        settings.printerLineNumbers = true

        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let printer = PrinterViewController(session: session, settings: settings)
        let window = makeHost(WorkspacePanel(tool: .printer, content: printer))
        defer { window.close() }
        let panel = try #require(printer.view as? PrinterPanelView)
        let document = try #require(panel.scroll.documentView as? NSTextView)
        #expect(panel.scroll.drawsBackground && panel.scroll.backgroundColor == WorkspacePanel.contentColor)
        #expect(document.backgroundColor == panel.scroll.backgroundColor)
        #expect(panel.scroll.scrollerStyle == NSScroller.preferredScrollerStyle)
        window.setContentSize(NSSize(width: 380, height: 760))
        panel.layoutSubtreeIfNeeded()
        var bytes = Data(String(repeating: "123456789\n", count: 120).utf8)
        for _ in 0..<12 {
            bytes.append(contentsOf: [0x1b, 166])
            bytes.append(Data(repeating: 0x80, count: 166))
            bytes.append(10)
        }
        session.replacePrinterRawData(bytes)
        #expect(try await session.copyPrinterRawData() == bytes)
        for _ in 0..<100 {
            if document.frame.height > 1800,
               panel.scroll.contentView.bounds.maxY >= document.frame.height - 1 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        let graphic = try #require(document.string.firstIndex(of: "\u{fffc}"))
        let index = graphic.utf16Offset(in: document.string)
        let attachment = try #require(document.textStorage?.attribute(.attachment, at: index,
                                                                       effectiveRange: nil) as? NSTextAttachment)
        let original = try #require(attachment.image)
        let preview = try #require(attachment.image(forBounds: NSRect(origin: .zero, size: original.size),
                                                    textContainer: document.textContainer, characterIndex: index))
        #expect(preview !== original && preview.size == original.size)
        // Check contrast only in the line-number gutter. Text and graphics sit in the container to its right.
        let gutter = NSRect(x: 0, y: document.visibleRect.minY + 20,
                            width: document.textContainerOrigin.x, height: 40)
        let sample = try #require(document.bitmapImageRepForCachingDisplay(in: gutter))
        document.cacheDisplay(in: gutter, to: sample)
        let hasLightInk = (0..<sample.pixelsHigh).contains { y in
            (0..<sample.pixelsWide).contains { x in
                (sample.colorAt(x: x, y: y)?.usingColorSpace(.sRGB)?.greenComponent ?? 0) > 0.45
            }
        }
        #expect(hasLightInk)
        let selection = NSRange(location: 1, length: 3)
        let content = document.string
        document.setSelectedRange(selection)
        // Recolor a cached preview while retaining the monochrome attachment used for copying.
        settings.printerPaperColor = .init(rgb: 0x183875)
        let tinted = try #require(attachment.image(forBounds: NSRect(origin: .zero, size: original.size),
            textContainer: document.textContainer, characterIndex: index))
        let data = try #require(tinted.tiffRepresentation)
        let bitmap = try #require(NSBitmapImageRep(data: data))
        let background = try #require(bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)?
            .usingColorSpace(.sRGB))
        #expect(background.blueComponent > background.redComponent + 0.25)
        #expect(attachment.image === original)
        #expect(document.selectedRange() == selection)
        #expect(try await session.copyPrinterRawData() == bytes)
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = L10n.language == "en" ? .simplifiedChinese : .english
        #expect(panel.scroll.documentView === document)
        #expect(document.selectedRange() == selection)
        #expect(document.string == content)
        #expect(panel.scroll.contentView.bounds.maxY >= document.frame.height - 1)
    }

    @Test func compactDeckControlsFollowRealPaper() async throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let printer = PrinterViewController(session: session)
        let window = makeHost(printer)
        defer { window.close() }
        let panel = try #require(printer.view as? PrinterPanelView)
        window.setContentSize(NSSize(width: 360, height: 420))
        panel.layoutSubtreeIfNeeded()
        let actions = [panel.deck.printButton, panel.deck.exportButton, panel.deck.shareButton]
        let english = L10n.language == "en"
        let titles = english ? ["Print", "Export", "Share"] : ["打印", "导出", "共享"]
        #expect(actions.map(\.title) == titles)
        #expect(actions.allSatisfy { $0.imagePosition == .imageOnly && $0.image != nil })
        #expect(actions.allSatisfy { $0.target != nil && $0.action != nil && !$0.isEnabled })
        #expect(panel.cutter.action == panel.deck.clearButton.action)
        #expect(panel.cutter.frame.minY < panel.scroll.frame.maxY)
        #expect(panel.deck.frame.minY >= panel.cutter.frame.maxY)
        let bytes = Data("1+2=3\n".utf8)
        session.replacePrinterRawData(bytes)
        #expect(try await session.copyPrinterRawData() == bytes)
        for _ in 0..<100 {
            if panel.deck.printButton.isEnabled { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(actions.allSatisfy { $0.isEnabled })
        #expect(panel.deck.powerButton.toolTip?.contains(english ? "Ready" : "就绪") == true)
        // Switch language on the same roll while preserving the session, power state, and document.
        verifyLanguageSwitch(printer: printer, panel: panel)
        #expect(try await session.copyPrinterRawData() == bytes)
        panel.deck.advanceButton.performClick(nil)
        #expect(try await session.copyPrinterRawData() == bytes + Data([4]))
        panel.deck.powerButton.performClick(nil)
        for _ in 0..<100 {
            if !panel.deck.advanceButton.isEnabled { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(!panel.deck.advanceButton.isEnabled)
        #expect(panel.deck.lightColor == nil)
        #expect(panel.deck.powerButton.toolTip?.contains(english ? "Powered off" : "已关机") == true)
        #expect(actions.allSatisfy { $0.isEnabled })
        panel.deck.powerButton.performClick(nil)
        for _ in 0..<100 {
            if panel.deck.advanceButton.isEnabled { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(panel.deck.lightColor == NSColor(graphiteRGB: 0x44ef87))
        #expect(panel.deck.powerButton.toolTip?.contains(english ? "Ready" : "就绪") == true)
        session.clearPrinterPaper()
        #expect(try await session.copyPrinterRawData().isEmpty)
        for _ in 0..<100 {
            if !panel.cutter.isEnabled { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(!panel.cutter.isEnabled && !panel.deck.clearButton.isEnabled)
        #expect(actions.allSatisfy { !$0.isEnabled })
    }

    private func verifyLanguageSwitch(printer: PrinterViewController, panel: PrinterPanelView) {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        let document = panel.scroll.documentView
        let selected = panel.mode.selectedSegment
        let power = panel.deck.powerButton
        for language: LanguagePreference in [.english, .simplifiedChinese, .english] {
            L10n.preference = language
            let en = language == .english
            #expect(printer.title == (en ? "HP 82240B Printer" : "HP 82240B 打印机"))
            #expect(panel.mode.label(forSegment: 0) == (en ? "Paper" : "纸带"))
            #expect(panel.mode.label(forSegment: 1) == (en ? "Text" : "文本"))
            #expect(panel.mode.selectedSegment == selected)
            #expect(panel.scroll.documentView === document)
            #expect(panel.deck.advanceButton.title == (en ? "Feed" : "进纸"))
            #expect(panel.deck.printButton.toolTip == (en ? "Print" : "打印"))
            #expect(panel.deck.shareButton.accessibilityLabel() == (en ? "Share" : "共享"))
            #expect(panel.deck.exportButton.isEnabled)
            #expect(power.state == .on)
            #expect(power.toolTip?.contains(en ? "6 bytes" : "6 字节") == true)
            #expect(power.accessibilityLabel() == (en ? "Printer power, Ready" : "打印机电源，就绪"))
        }
    }

    @Test func localizedTextOptionsFitNarrowDock() {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        for language: LanguagePreference in [.english, .simplifiedChinese] {
            L10n.preference = language
            let panel = PrinterPanelView(frame: NSRect(x: 0, y: 0, width: 360, height: 420))
            let close = NSButton()
            panel.installCloseButton(close)
            panel.showText(true)
            panel.layoutSubtreeIfNeeded()
            #expect(panel.mode.frame.width >= panel.mode.intrinsicContentSize.width)
            #expect(panel.mode.frame.maxX <= panel.lineNumbers.frame.minX)
            #expect(panel.lineNumbers.frame.maxX <= panel.follow.frame.minX)
            #expect(panel.follow.frame.maxX <= close.frame.minX)
            for button in [panel.follow, panel.lineNumbers] {
                #expect(button.frame.width >= button.intrinsicContentSize.width)
            }
        }
    }
}
