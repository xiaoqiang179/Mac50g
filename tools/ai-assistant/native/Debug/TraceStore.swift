import Foundation

struct TraceFile: Equatable, Sendable {
    let url: URL
    let size: Int
    let modified: Date
    let identity: UInt64
}

struct TraceSummary: Equatable, Sendable {
    let file: TraceFile
    let runID: String
    let conversationID: String?
    let turn: Int?
    let date: Date
    let intent: String
    let model: String
    let route: String
    let executor: String
    let status: String
    let answerDelivered: Bool?
    let completion: TraceCompletion?
    let duration: Int?
    let error: String
    let indexTerms: String
    let hasRetry: Bool

    var failed: Bool { TraceRun.failed(status) }
    var searchable: String {
        [runID, conversationID ?? "", intent, model, executor, route, status, completion?.rawValue ?? "", indexTerms, error].joined(separator: " ")
    }

    init(file: TraceFile, start: TraceValue, end: TraceValue) {
        self.file = file
        runID = start["runId"].text ?? file.url.lastPathComponent
        conversationID = start["conversationId"].text
        turn = start["turnId"].int
        date = start["startedAt"].text.flatMap { try? Date($0, strategy: .iso8601.fractional) } ?? file.modified
        intent = start["intent"].text ?? ""
        model = start["model"].text ?? start["provider"].text ?? "—"
        route = end["route"].text ?? start["route"].text ?? ""
        // Either entry point can run clear or recap. The final branch alone cannot identify the architecture.
        executor = start["executor"].text ?? (route == "sequence" ? "sequence" : route == "calculator" ? "legacy" : "")
        status = TraceRun.status(end)
        answerDelivered = end["result"]["answerDelivered"].flag
        completion = TraceCompletion(end: end)
        duration = end["durationMs"].int
        error = String((end["result"]["answer"].text ?? end["error"]["message"].text ?? "").prefix(4096))
        let index = end["traceIndex"]
        indexTerms = index["terms"].items.prefix(64).compactMap(\.text).joined(separator: " ")
        hasRetry = ["corrections", "recoveries", "transportRetries"].contains { (index[$0].int ?? 0) > 0 }
    }
}

private extension Date.ISO8601FormatStyle {
    var fractional: Self { .init(includingFractionalSeconds: true) }
}

// Index only log ends. Decode details off-thread on selection and resume at the saved offset on append.
actor TraceStore {
    static var defaultDirectory: URL {
        if let dir = ProcessInfo.processInfo.environment["MAC50G_AGENT_LOG_DIR"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !dir.isEmpty { return URL(fileURLWithPath: dir, isDirectory: true) }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations")
    }

    private let directory: URL
    private var cache: [URL: TraceSummary] = [:]
    private var selected: TraceFile?
    private var reader = TraceReader()

    init(directory: URL = TraceStore.defaultDirectory) { self.directory = directory }

    func catalog() throws -> [TraceSummary] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
        let urls: [URL]
        do {
            urls = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys),
                                                               options: .skipsHiddenFiles)
        } catch CocoaError.fileReadNoSuchFile { cache = [:]; return [] }
        var fresh: [URL: TraceSummary] = [:]
        for url in urls where url.pathExtension == "jsonl" {
            try Task.checkCancellation()
            guard let info = try? url.resourceValues(forKeys: keys),
                  info.isRegularFile == true, info.isSymbolicLink == false,
                  let size = info.fileSize, let date = info.contentModificationDate else { continue }
            if let last = cache[url], last.file.modified == date && last.file.size == size {
                fresh[url] = last
                continue
            }
            guard let input = try? Self.open(url) else { continue }
            defer { try? input.close() }
            let file = TraceFile(url: url, size: size, modified: date,
                                 identity: (try? input.identity()) ?? 0)
            fresh[url] = try? Self.summary(input, file: file)
        }
        cache = fresh
        return fresh.values.sorted { $0.date == $1.date ? $0.runID > $1.runID : $0.date > $1.date }
    }

    private static func summary(_ input: FileHandle, file: TraceFile) throws -> TraceSummary {
        // Start with one block per end. For long questions or receipts, double reads up to the size of one permitted event.
        let cap = min(file.size, TraceReader.lineLimit + 1)
        guard cap > 0 else { return TraceSummary(file: file, start: .null, end: .null) }
        var count = min(cap, 65_536)
        var head = try input.read(upToCount: count) ?? Data()
        var tail = head
        while count < cap, !head.contains(10) {
            count = min(cap, count * 2)
            guard let data = try input.read(upToCount: count - head.count), !data.isEmpty else { break }
            head.append(data)
        }
        var decoder = TraceDecoder()
        let start = head.split(separator: 10, maxSplits: 1).first.flatMap { decoder.decode($0) } ?? .null
        count = min(cap, 65_536)
        var end = TraceValue.null
        while count > 0 {
            try Task.checkCancellation()
            if file.size > tail.count {
                try input.seek(toOffset: UInt64(file.size - count))
                tail = try input.read(upToCount: count) ?? Data()
            }
            let lines = tail.split(separator: 10, omittingEmptySubsequences: false)
            let complete = file.size > tail.count ? lines.dropFirst() : lines[...]
            // An incomplete trailing line on close leaves earlier completion records valid.
            for line in complete.suffix(8).reversed() where line.prefix(512).range(of: Data(#""run_end""#.utf8)) != nil {
                if let result = decoder.decode(line), result.type == "run_end" {
                    end = result
                    break
                }
            }
            if end.exists || count >= cap || complete.contains(where: { $0.prefix(512).range(of: Data(#""type""#.utf8)) != nil }) { break }
            count = min(cap, count * 2)
        }
        return TraceSummary(file: file, start: start.type == "run_start" ? start : .null, end: end)
    }

    func releaseDetails() {
        selected = nil
        reader = TraceReader()
    }

    func read(_ entry: TraceSummary) throws -> TraceRun {
        let file = entry.file
        guard cache[file.url]?.file == file else { throw CocoaError(.fileReadNoSuchFile) }
        let input = try Self.open(file.url)
        defer { try? input.close() }
        guard try input.identity() == file.identity else { throw CocoaError(.fileReadUnknown) }
        if selected?.url != file.url || selected?.identity != file.identity ||
            (selected != file && file.size <= (selected?.size ?? 0)) {
            reader = TraceReader()
        }
        selected = file
        try input.seek(toOffset: UInt64(reader.offset))
        while reader.offset < file.size {
            try Task.checkCancellation()
            guard let chunk = try input.read(upToCount: min(262_144, file.size - reader.offset)), !chunk.isEmpty else { break }
            reader.consume(chunk)
        }
        return reader.snapshot()
    }

    // Read only the regular file just indexed. Reject symlinks or named pipes substituted before selection.
    private static func open(_ url: URL) throws -> FileHandle {
        let fd = Darwin.open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw CocoaError(.fileReadNoPermission) }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        _ = try handle.identity()
        return handle
    }
}

private extension FileHandle {
    func identity() throws -> UInt64 {
        var info = stat()
        guard fstat(fileDescriptor, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { throw CocoaError(.fileReadUnknown) }
        return UInt64(info.st_ino)
    }
}

struct TraceReader {
    static let lineLimit = 16 * 1024 * 1024
    private var decoder = TraceDecoder()
    private var buffer = Data()
    private var skipping = false
    private var rows: [TraceValue] = []
    private var invalid = 0
    private(set) var offset = 0

    mutating func consume(_ bytes: Data) {
        offset += bytes.count
        var start = bytes.startIndex
        while start < bytes.endIndex {
            let end = bytes[start...].firstIndex(of: 10) ?? bytes.endIndex
            // Drop only the oversized event. Join partial trailing lines across refreshes without discarding the next line.
            if !skipping {
                if buffer.count + end - start > Self.lineLimit {
                    buffer = Data()
                    skipping = true
                    invalid += 1
                } else { buffer.append(bytes[start..<end]) }
            }
            if end < bytes.endIndex {
                if !skipping, !buffer.isEmpty {
                    if let event = decoder.decode(buffer) { rows.append(event) } else { invalid += 1 }
                }
                skipping = false
                buffer.removeAll(keepingCapacity: buffer.count < 262_144)
            }
            start = end + 1
        }
    }

    func snapshot() -> TraceRun {
        var complete = rows
        var decoder = decoder
        let last = buffer.isEmpty ? nil : decoder.decode(buffer)
        if let last { complete.append(last) }
        return TraceRun(rows: complete, images: decoder.images, damaged: invalid, partial: !buffer.isEmpty && last == nil)
    }
}
