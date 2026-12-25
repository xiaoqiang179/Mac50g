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
    let status: String
    let duration: Int?
    let error: String

    var failed: Bool { TraceRun.failed(status) }
    var searchable: String {
        [runID, conversationID ?? "", intent, model, route, status, error].joined(separator: " ")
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
        status = TraceRun.status(end)
        duration = end["durationMs"].int
        error = end["result"]["answer"].text ?? end["error"]["message"].text ?? ""
    }
}

private extension Date.ISO8601FormatStyle {
    var fractional: Self { .init(includingFractionalSeconds: true) }
}

// 索引只读头尾。旧会话可有上百 MB，选择一条后才在后台解码详情，文件追加时继续读上次的偏移。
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
            // 尾行可能仍在追加。只有完整的 run_end 才能认定任务已结束。
            let limit = 65_536
            let head = try input.read(upToCount: limit) ?? Data()
            var tail = head
            if size > limit {
                try input.seek(toOffset: UInt64(size - limit))
                tail = try input.read(upToCount: limit) ?? Data()
            }
            var decoder = TraceDecoder()
            let start = head.split(separator: 10, maxSplits: 1).first.flatMap { decoder.decode($0) } ?? .null
            let last = tail.split(separator: 10).last
            let end = last.flatMap { data -> TraceValue? in
                guard data.prefix(512).range(of: Data(#""run_end""#.utf8)) != nil else { return nil }
                return decoder.decode(data)
            } ?? .null
            fresh[url] = TraceSummary(file: file, start: start, end: end.type == "run_end" ? end : .null)
        }
        cache = fresh
        return fresh.values.sorted { $0.date == $1.date ? $0.runID > $1.runID : $0.date > $1.date }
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

    // 只能读取刚索引的普通文件，防止列表更新与选择之间被替换成链接或命名管道。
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
            // 单行超限只丢该事件。写到一半的尾行跨刷新拼接，不能把下一行一起丢掉。
            if !skipping {
                if buffer.count + end - start > 16 * 1024 * 1024 {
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
