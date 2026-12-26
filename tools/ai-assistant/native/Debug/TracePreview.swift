import AppKit
import CryptoKit
import Mac50gL10n

struct TraceManualPage: Sendable, Equatable {
    enum Book: String, Sendable {
        case guide = "hp50g-users-guide-en.pdf"
        case reference = "hp50g-advanced-users-reference-en.pdf"

        var pages: Int { self == .guide ? 887 : 693 }
        // Match the two editions used to segment the original manuals. Page numbers are one-based physical PDF pages.
        var digest: String {
            switch self {
            case .guide: "890af4bcce8974bab3867c7783c77e9b63f08f3d2e53e13bc7adeddda8b04122"
            case .reference: "d7f15f3c06ba674f4ecf3a4b35dccdab7c098a3a7b46e1892f86f9751616e333"
            }
        }
    }

    let book: Book
    let number: Int

    static func pages(_ block: TraceValue) -> [Self] {
        guard let name = block["pdf"].text, let book = Book(rawValue: name),
              let first = block["startPage"].int, let last = block["endPage"].int,
              first >= 1, last >= first, last <= book.pages, last - first < 12 else { return [] }
        return (first...last).map { Self(book: book, number: $0) }
    }

    static var sources: [URL] {
        let manager = FileManager.default
        let support = manager.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/handbooks-original/source")
        var paths = [support]
        if let db = ProcessInfo.processInfo.environment["MAC50G_ORIGINAL_DB"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !db.isEmpty {
            paths.insert(URL(fileURLWithPath: db).deletingLastPathComponent().appendingPathComponent("source"), at: 0)
        }
        var roots = [URL(fileURLWithPath: manager.currentDirectoryPath)]
        if Bundle.main.bundleURL.pathExtension == "app" {
            roots.insert(Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent(), at: 0)
        }
        for root in roots {
            paths.append(root.appendingPathComponent("tools/ai-assistant/knowledge-base/local/handbooks-original/source"))
            paths.append(root.appendingPathComponent("reference"))
        }
        return paths
    }

    func render(sources: [URL] = Self.sources) -> CGImage? {
        // Allow only fixed names and known editions. Render the exact validated bytes and never follow links in the PDF.
        guard (1...book.pages).contains(number) else { return nil }
        for directory in sources where directory.isFileURL {
            let path = directory.appendingPathComponent(book.rawValue).path
            let fd = Darwin.open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
            guard fd >= 0 else { continue }
            let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            defer { try? file.close() }
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, (1...16_000_000).contains(info.st_size),
                  let data = try? file.read(upToCount: Int(info.st_size)), data.count == info.st_size,
                  SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == book.digest,
                  let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider),
                  let page = document.page(at: number) else { continue }
            let box = page.getBoxRect(.cropBox)
            let factor = 2000 / max(box.width, box.height)
            let width = Int(box.width * factor), height = Int(box.height * factor)
            guard let graphics = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                           bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                           bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            let rect = CGRect(x: 0, y: 0, width: width, height: height)
            graphics.setFillColor(CGColor(gray: 1, alpha: 1))
            graphics.fill(rect)
            graphics.concatenate(page.getDrawingTransform(.cropBox, rect: rect, rotate: 0, preserveAspectRatio: true))
            graphics.drawPDFPage(page)
            return graphics.makeImage()
        }
        return nil
    }
}

enum TracePreview: Sendable {
    case page(TraceManualPage)
    case image(Data)

    var caption: String {
        switch self {
        case .page(let page): L10n.app("debug.localPage", String(page.number)) + "    ·    " + page.book.rawValue
        case .image: L10n.app("debug.imageSnapshot")
        }
    }

    func render() -> CGImage? {
        switch self {
        case .page(let page): return page.render()
        case .image(let data):
            guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 2400
            ] as CFDictionary)
        }
    }
}

@MainActor
final class TracePreviewController: NSViewController {
    let image = NSImageView()
    let heading = NSTextField(labelWithString: "")
    let close = NSButton()
    let zoom = NSSegmentedControl(labels: ["1×", "2×", "3×"], trackingMode: .selectOne, target: nil, action: nil)
    let status = NSTextField(wrappingLabelWithString: "")
    private let preview: TracePreview
    private let scroll = NSScrollView()
    private var statusKey: String? = "debug.previewLoading"

    init(_ preview: TracePreview) {
        self.preview = preview
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1024, height: 768)
        preferredContentSize = NSSize(width: min(screen.width * 0.82, 800), height: min(screen.height * 0.8, 850))
        view = NSView(frame: NSRect(origin: .zero, size: preferredContentSize))
        heading.lineBreakMode = .byTruncatingMiddle
        heading.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        close.target = self
        close.action = #selector(closePreview)
        close.keyEquivalent = "\u{1b}"
        zoom.target = self
        zoom.action = #selector(zoomChanged(_:))
        zoom.selectedSegment = 0
        status.alignment = .center
        status.textColor = .secondaryLabelColor
        NotificationCenter.default.addObserver(self, selector: #selector(localize), name: L10n.didChange, object: nil)
        localize()
        image.imageScaling = .scaleProportionallyUpOrDown
        scroll.allowsMagnification = true
        scroll.minMagnification = 1
        scroll.maxMagnification = 4
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        for child in [heading, close, zoom, scroll, status] {
            view.addSubview(child)
            child.translatesAutoresizingMaskIntoConstraints = false
        }
        NSLayoutConstraint.activate([
            heading.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            heading.centerYAnchor.constraint(equalTo: close.centerYAnchor),
            heading.trailingAnchor.constraint(lessThanOrEqualTo: zoom.leadingAnchor, constant: -12),
            zoom.trailingAnchor.constraint(equalTo: close.leadingAnchor, constant: -12),
            zoom.centerYAnchor.constraint(equalTo: close.centerYAnchor),
            close.topAnchor.constraint(equalTo: view.topAnchor, constant: 12),
            close.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -14),
            scroll.topAnchor.constraint(equalTo: close.bottomAnchor, constant: 10),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -12),
            status.centerYAnchor.constraint(equalTo: scroll.centerYAnchor),
            status.centerXAnchor.constraint(equalTo: scroll.centerXAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo: scroll.widthAnchor, constant: -60)
        ])
        view.layoutSubtreeIfNeeded()
        image.frame = scroll.contentView.bounds
        scroll.documentView = image
        // Verify PDFs and decode large images off the main thread. Stop updating views once the preview closes.
        Task { [weak self, preview] in
            let bitmap = await Task.detached(priority: .userInitiated) { preview.render() }.value
            guard let self else { return }
            if let bitmap {
                image.image = NSImage(cgImage: bitmap, size: NSSize(width: bitmap.width, height: bitmap.height))
                statusKey = nil
            } else {
                switch preview {
                case .page: statusKey = "debug.pageMissing"
                case .image: statusKey = "debug.imageMissing"
                }
            }
            localize()
        }
    }

    // A live sheet owns its own labels. Keep the rendered image and zoom level across language changes.
    @objc private func localize() {
        heading.stringValue = preview.caption
        close.title = L10n.app("debug.close")
        zoom.setAccessibilityLabel(L10n.app("debug.zoom"))
        status.isHidden = statusKey == nil
        status.stringValue = statusKey.map { L10n.app($0) } ?? ""
    }

    @objc private func zoomChanged(_ sender: NSSegmentedControl) {
        scroll.magnification = CGFloat(sender.selectedSegment + 1)
    }

    @objc private func closePreview() { dismiss(nil) }
}
