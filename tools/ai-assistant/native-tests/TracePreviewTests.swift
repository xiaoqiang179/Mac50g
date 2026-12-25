import AppKit
import Testing
@testable import Mac50gAIAssistant

struct TracePreviewTests {
    private func block(_ pdf: String, _ first: Int, _ last: Int) -> TraceValue {
        .object(["pdf": .string(pdf), "startPage": .number(Double(first)), "endPage": .number(Double(last))])
    }

    @Test func linksOnlyUseRecognizedManualEditionsAndPageNumbers() throws {
        let filename = TraceManualPage.Book.guide.rawValue
        let pages = TraceManualPage.pages(block(filename, 310, 311))
        #expect(pages.map(\.number) == [310, 311])
        #expect(TraceManualPage.pages(block("../" + filename, 1, 2)).isEmpty)
        #expect(TraceManualPage.pages(block(filename, 0, 1)).isEmpty)
        #expect(TraceManualPage.pages(block(filename, 2, 1)).isEmpty)
        #expect(TraceManualPage.pages(block(filename, 886, 888)).isEmpty)
        #expect(TraceManualPage.pages(block(filename, 1, 100)).isEmpty)
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: temp) }
        try Data("%PDF-1.7 fake".utf8).write(to: temp.appendingPathComponent(filename))
        #expect(pages.first?.render(sources: [temp]) == nil)
    }

    @Test func localEditionsRenderWhenInstalled() throws {
        // 源码包不含版权手册。开发机安装的原版存在时，核对实际页码和渲染，不把 PDF 放进测试资源。
        for book in [TraceManualPage.Book.guide, .reference] {
            let roots = TraceManualPage.sources
            guard roots.contains(where: { FileManager.default.fileExists(atPath: $0.appendingPathComponent(book.rawValue).path) })
            else { continue }
            let page = TraceManualPage(book: book, number: 310)
            let image = try #require(page.render(sources: roots))
            #expect(max(image.width, image.height) >= 1999)
            #expect(min(image.width, image.height) >= 500)
        }
    }

    @MainActor
    @Test func reportLinksOpenOnlyInternalPreviews() throws {
        _ = NSApplication.shared
        let inspector = TraceInspector()
        let window = NSWindow(contentViewController: inspector)
        window.setContentSize(NSSize(width: 700, height: 600))
        window.orderFront(nil)
        defer { window.orderOut(nil) }
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"manual_context","blocks":[{"pdf":"hp50g-users-guide-en.pdf","startPage":310,"endPage":311,"original":"https://example.invalid"}]}
        """.utf8))
        let run = reader.snapshot()
        inspector.show(run.events.first, in: run)
        let storage = try #require(inspector.text.textStorage)
        var targets: [(URL, Int)] = []
        storage.enumerateAttribute(.link, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
            if let target = value as? URL { targets.append((target, range.location)) }
        }
        #expect(targets.count == 2)
        #expect(inspector.textView(inspector.text, clickedOnLink: "file:///tmp", at: 0))
        #expect(inspector.presentedViewControllers?.isEmpty != false)
        let target = try #require(targets.first)
        inspector.text.clicked(onLink: target.0, at: target.1)
        let preview = try #require(inspector.presentedViewControllers?.first as? TracePreviewController)
        #expect(preview.image.frame.width > 200)
        let sheet = try #require(window.attachedSheet)
        #expect(sheet.contentViewController === preview)
        inspector.dismiss(preview)
        #expect(window.attachedSheet == nil)
        #expect(!sheet.isVisible)
    }
}
