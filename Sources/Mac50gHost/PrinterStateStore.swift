import Foundation

public struct PrinterStateStore {
    private let directoryURL: URL
    private let fileManager: FileManager

    public init(
        directoryURL: URL? = nil,
        fileManager: FileManager = .default
    ) throws {
        self.fileManager = fileManager
        if let directoryURL {
            self.directoryURL = directoryURL
        } else {
            guard let applicationSupport = fileManager.urls(
                for: .applicationSupportDirectory,
                in: .userDomainMask
            ).first else {
                throw CocoaError(.fileNoSuchFile)
            }
            self.directoryURL = applicationSupport
                .appendingPathComponent("Mac50g", isDirectory: true)
                .appendingPathComponent("Printer", isDirectory: true)
        }
    }

    public func loadRawData() throws -> Data? {
        let url = activeRollURL
        guard fileManager.fileExists(atPath: url.path) else { return nil }
        return try Data(contentsOf: url, options: [.mappedIfSafe])
    }

    public func save(rawData: Data) throws {
        try fileManager.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: true
        )
        try rawData.write(to: activeRollURL, options: .atomic)
    }

    public var activeRollURL: URL {
        directoryURL.appendingPathComponent("ActiveRoll.bin", isDirectory: false)
    }
}
