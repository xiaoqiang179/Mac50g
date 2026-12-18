import AppKit
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct PrinterPanelTests {
    @Test func reparentingKeepsPaperAndFitsNarrowPane() async throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let printer = PrinterWindowController(session: session)
        let original = try #require(printer.window)
        let panel = printer.panelContent
        let host = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 360, height: 520),
            styleMask: [.titled, .resizable], backing: .buffered, defer: false
        )
        host.isReleasedWhenClosed = false
        defer {
            host.close()
            original.close()
        }

        let scroll = try #require(panel.view.subviews.compactMap { $0 as? NSScrollView }.first)
        let document = try #require(scroll.documentView)
        let body = try #require(panel.view as? PrinterPanelView)
        let buttons = [body.deck.powerButton, body.deck.advanceButton, body.deck.clearButton,
                       body.follow, body.printButton, body.exportButton, body.shareButton]
        original.contentViewController = nil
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
            #expect(body.deck.frame.maxY <= body.exportButton.frame.minY)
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
        host.setContentSize(NSSize(width: 360, height: 420))
        panel.view.layoutSubtreeIfNeeded()
        #expect(scroll.contentView.bounds.maxY >= document.frame.height - 1)
        host.contentViewController = nil
        original.contentViewController = panel
        #expect(panel.view.window === original)
        #expect(scroll.documentView === document)
    }

    @Test func deckControlsAndFooterFollowRealPaper() async throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let printer = PrinterWindowController(session: session)
        let window = try #require(printer.window)
        defer { window.close() }
        let panel = try #require(printer.panelContent.view as? PrinterPanelView)
        window.setContentSize(NSSize(width: 360, height: 420))
        panel.layoutSubtreeIfNeeded()
        let actions = [panel.printButton, panel.exportButton, panel.shareButton]
        #expect(actions.map(\.title) == ["打印", "导出", "共享"])
        #expect(actions.allSatisfy { $0.target != nil && $0.action != nil && !$0.isEnabled })
        #expect(panel.cutter.action == panel.deck.clearButton.action)
        #expect(panel.cutter.frame.minY < panel.scroll.frame.maxY)
        #expect(panel.deck.frame.minY >= panel.cutter.frame.maxY)
        let bytes = Data("1+2=3\n".utf8)
        session.replacePrinterRawData(bytes)
        #expect(try await session.copyPrinterRawData() == bytes)
        for _ in 0..<100 {
            if panel.printButton.isEnabled { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(actions.allSatisfy { $0.isEnabled })
        #expect(panel.deck.statusLabel.stringValue == "就绪")
        panel.deck.advanceButton.performClick(nil)
        #expect(try await session.copyPrinterRawData() == bytes + Data([4]))
        panel.deck.powerButton.performClick(nil)
        for _ in 0..<100 {
            if !panel.deck.advanceButton.isEnabled { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(!panel.deck.advanceButton.isEnabled)
        #expect(panel.deck.lightColor == nil)
        #expect(actions.allSatisfy { $0.isEnabled })
    }
}
