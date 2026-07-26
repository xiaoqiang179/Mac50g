import Emu48LegacyCore
import Foundation

/// Manages the virtual SD card directory lifecycle on the Swift host side.
///
/// All state mutations flow through the C ABI (`hpemu48_legacy_sd_*`); this
/// actor merely publishes the result for AppKit observers.
@MainActor
final class SDCardManager: ObservableObject {
    @Published private(set) var isMounted = false
    @Published private(set) var mountedPath: String?
    @Published private(set) var totalBytes: UInt64 = 0
    @Published private(set) var errorMessage: String?

    /// Mount a host directory as the virtual SD card.
    /// - Returns: `true` when the mount succeeds.
    @discardableResult
    func mountDirectory(at url: URL) -> Bool {
        var isDirectory: ObjCBool = false
        guard url.isFileURL,
              FileManager.default.fileExists(
                atPath: url.path,
                isDirectory: &isDirectory
              ),
              isDirectory.boolValue else {
            errorMessage = "SD card must be a local directory."
            return false
        }

        let path = url.path
        let status = path.withCString { cPath in
            hpemu48_legacy_sd_mount(cPath)
        }

        switch status {
        case HPEmu48LegacyStatusOK:
            isMounted = true
            mountedPath = path
            errorMessage = nil
            refreshInfo()
            return true
        case HPEmu48LegacyStatusROMNotLoaded:
            errorMessage = "Load a ROM before inserting an SD card."
        case HPEmu48LegacyStatusInvalidArgument:
            errorMessage = "Cannot open the selected directory."
        default:
            errorMessage = "SD card mount failed (status \(status.rawValue))."
        }
        isMounted = false
        mountedPath = nil
        totalBytes = 0
        return false
    }

    /// Unmount the current SD card directory.
    func unmount() {
        _ = hpemu48_legacy_sd_unmount()
        isMounted = false
        mountedPath = nil
        totalBytes = 0
        errorMessage = nil
    }

    /// Create a dedicated virtual-card directory at `url`.
    func createDirectory(at url: URL) -> Bool {
        let status = url.path.withCString { cPath in
            hpemu48_legacy_sd_create_directory(cPath)
        }
        if status != HPEmu48LegacyStatusOK {
            errorMessage = "Failed to create the SD card directory."
            return false
        }
        return true
    }

    /// Refresh the total / free space query from the C core.
    private func refreshInfo() {
        guard isMounted else { return }
        var bytes: UInt64 = 0
        var sectors: UInt64 = 0
        let status = hpemu48_legacy_sd_get_info(&bytes, &sectors)
        if status == HPEmu48LegacyStatusOK {
            totalBytes = bytes
        }
    }
}
