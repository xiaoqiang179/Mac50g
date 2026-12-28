import AppKit
import Mac50gL10n
import Testing
@testable import Mac50gAIAssistant

struct TracePreviewTests {
    @Test func deliveryIsIndependentOfDeviceStatusAndDoesNotExportText() throws {
        for (status, delivered) in [("answered", true), ("readback", true), ("verified", true), ("partial", true), ("unknown", false)] {
            var reader = TraceReader()
            reader.consume(Data("""
            {"type":"run_start","intent":"private request"}
            {"type":"run_end","status":"ok","result":{"status":"\(status)","answerDelivered":\(delivered),"answer":"private text","completion":"complete"}}
            """.utf8))
            let run = reader.snapshot()
            let end = try #require(run.events.last)
            let file = TraceFile(url: URL(fileURLWithPath: "/unused"), size: 0, modified: Date(), identity: 1)
            let summary = TraceSummary(file: file, start: run.start, end: run.end)
            #expect(run.status == status && summary.status == status)
            #expect(summary.answerDelivered == delivered && run.answerDelivered == delivered)
            #expect(summary.completion == nil && run.completion == nil)
            for text in [run.stats, run.subtitle(end)] {
                #expect(text.contains(L10n.app(delivered ? "debug.answerDelivered" : "debug.noFinalAnswer")))
                #expect(text.contains(TraceText.label(status)))
            }
            let lines = TraceReport.summary(end, run: run).lines.map(\.text)
            #expect(lines.contains(L10n.app(delivered ? "debug.modelAnswer" : "debug.runMessage")))
            #expect(lines.filter { $0 == "private text" }.count == 1)
            let data = try TraceExport.data(for: run)
            #expect(!String(decoding: data, as: UTF8.self).contains("private"))
            let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
            #expect(json["status"] as? String == status)
            #expect(json["answerDelivered"] as? Bool == delivered)
            #expect(json["completion"] == nil)
        }
    }

    @Test func deviceVerificationAndRequestAssessmentRemainIndependent() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"run_start","intent":"计算并打印"}
        {"type":"run_end","status":"ok","result":{"status":"verified","verified":true,"completion":"partial","answer":"尚未打印","checks":[{"requirement":"平方","status":"met","finding":"得到 289","evidence":["s2.1","f1"]},{"requirement":"打印","status":"missing","finding":"纸带无新增内容","evidence":[]}]}}
        """.utf8))
        let run = reader.snapshot()
        let end = try #require(run.events.last)
        let file = TraceFile(url: URL(fileURLWithPath: "/unused"), size: 0, modified: Date(), identity: 1)
        let summary = TraceSummary(file: file, start: run.start, end: run.end)
        #expect(run.status == "verified")
        #expect(run.completion == .partial)
        #expect(summary.status == run.status)
        #expect(summary.completion == run.completion)
        #expect(summary.answerDelivered == nil && run.answerDelivered == nil)
        #expect(!summary.failed && run.firstFailure == nil)
        for text in [run.stats, run.subtitle(end)] {
            #expect(text.contains(L10n.app("debug.verified")))
            #expect(text.contains(L10n.app("debug.completion_partial")))
        }
        for event in run.events {
            let lines = TraceReport.summary(event, run: run).lines.map(\.text)
            #expect(lines.contains(L10n.app("debug.requirementChecks")))
            #expect(lines.contains(L10n.app("debug.check_met") + "  ·  平方"))
            #expect(lines.contains(L10n.app("debug.evidenceRefs", "s2.1  ·  f1")))
            #expect(lines.contains(L10n.app("debug.check_missing") + "  ·  打印"))
            #expect(lines.filter { $0.contains("纸带无新增内容") }.count == 1)
        }
    }

    @Test func requestAssessmentRequiresAnExplicitFinalResult() {
        for (value, expected) in [("", nil), ("verified", nil), ("complete", TraceCompletion.complete), ("uncertain", .uncertain)] {
            var reader = TraceReader()
            let field = value.isEmpty ? "" : ",\"completion\":\"\(value)\""
            reader.consume(Data("""
            {"type":"tool_start","name":"finish_task","args":{"completion":"complete"}}
            {"type":"run_end","status":"ok","result":{"verified":true\(field)}}
            """.utf8))
            let run = reader.snapshot()
            #expect(run.status == "verified")
            #expect(run.completion == expected)
            if let expected { #expect(run.stats.contains(expected.label)) }
            else { #expect(!run.stats.contains(L10n.app("debug.completion_complete"))) }
        }
    }

    @Test func skippedLegacyImagesCannotAcquireAnotherImagesBytes() throws {
        let header = Data([137, 80, 78, 71, 13, 10, 26, 10])
        var decoder = TraceDecoder(imageLimit: header.count + 1)
        func decode(_ encoded: String) throws -> String {
            let row = try JSONSerialization.data(withJSONObject: ["type": "image", "data": encoded])
            let ref = decoder.decode(row)?["data"]["$image"].text
            return try #require(ref)
        }
        let broken = try decode("invalid-data")
        let kept = try decode(header.base64EncodedString())
        let overLimit = try decode(header.base64EncodedString())
        #expect(Set([broken, kept, overLimit]).count == 3)
        #expect(decoder.images == [kept: header])
    }

    @MainActor
    @Test func refreshKeepsUnchangedImagesAndReplacesChangedSnapshots() throws {
        _ = NSApplication.shared
        let inspector = TraceInspector()
        _ = inspector.view
        func show(_ width: Int) throws -> TraceRun {
            let bitmap = try #require(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: 4,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0))
            let data = try #require(bitmap.representation(using: .png, properties: [:]))
            let record = Data(#"{"type":"model_outbound","messages":[{"role":"user","content":[{"type":"image","data":{"$image":"fig"}}]}]}"#.utf8)
            var decoder = TraceDecoder()
            let row = decoder.decode(record)
            let run = TraceRun(rows: [try #require(row)], images: ["fig": data])
            inspector.show(run.events.first, in: run)
            return run
        }
        func attachment() throws -> NSTextAttachment {
            let storage = try #require(inspector.text.textStorage)
            let range = (storage.string as NSString).range(of: "\u{fffc}")
            try #require(range.location != NSNotFound)
            return try #require(storage.attribute(.attachment, at: range.location, effectiveRange: nil) as? NSTextAttachment)
        }
        let initial = try show(8)
        let first = try attachment()
        inspector.show(initial.events.first, in: initial)
        let unchanged = try attachment()
        #expect(first === unchanged)
        _ = try show(16)
        let replacement = try attachment()
        #expect(replacement.bounds.width == first.bounds.width * 2)
        inspector.show(nil, in: nil)
        #expect(inspector.text.string.isEmpty)
    }

    @Test func reportsSearchHitsSeparatelyFromAttachedMaterial() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"manual_context","query":"matrix","hits":["a","b"],"mode":"text","fallback":"vector_unavailable","budget":{"textBytes":200,"imageBytes":50},"textBytes":120,"imageBytes":24,"blocks":[{"id":"a","rank":1,"attached":true,"bodyZh":"索引","bodyEn":"index","original":"excerpt"},{"id":"b","rank":2,"attached":false,"issue":"text_budget"}],"figures":[{"blocks":["a","b"],"attached":true,"image":{"data":{"$image":"snapshot"}}},{"blocks":["b"],"attached":false,"issue":"image_budget"}]}
        """.utf8))
        let run = reader.snapshot()
        let report = TraceReport.summary(try #require(run.events.first), run: run)
        let lines = report.lines.map(\.text)
        #expect(lines.contains("matrix"))
        #expect(lines.contains(L10n.app("debug.handbookHits", "2", "1", "1")))
        #expect(lines.contains(L10n.app("debug.handbookIndex")))
        #expect(lines.contains(L10n.app("debug.handbookOriginal")))
        #expect(lines.contains("excerpt"))
        for value in ["120 / 200", "24 / 50", "vector_unavailable", "text_budget", "image_budget", "#2"] {
            #expect(lines.contains { $0.contains(value) })
        }
        #expect(report.lines.filter { $0.style == .image }.map(\.text) == ["snapshot"])
    }

    @Test func brokenReferencesStayVisibleInThePromptAndManual() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"manual_context","blocks":[{"id":"a","attached":true,"original":{"$text":"t-0"}}]}
        {"type":"model_request"}
        {"type":"model_outbound","messages":[{"role":"user","content":{"$text":"t-1"}},{"role":"user","content":[{"type":"text","text":{"$text":"t-2"}}]}]}
        """.utf8))
        let run = reader.snapshot()
        let manual = TraceReport.summary(run.events[0], run: run)
        let request = TraceReport.context(run.events[2], run: run)
        for (report, id) in [(manual, "t-0"), (request, "t-1"), (request, "t-2")] {
            #expect(report.lines.contains { $0.text.contains(id) && $0.text.contains(L10n.app("debug.textMissing")) })
        }
    }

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
        // Check page numbers and rendering only with locally installed manuals. Keep copyrighted PDFs out of fixtures.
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
