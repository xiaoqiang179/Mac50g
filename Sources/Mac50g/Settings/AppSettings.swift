import Foundation
import Mac50gHost

/// Centralised UserDefaults-backed settings store.
///
/// All persisted preferences are read on launch and written immediately on
/// change.  Call ``registerDefaults()`` once during app startup so that
/// missing keys fall back to sensible values.
///
/// Printer display changes are separate so dragging a color doesn't reapply
/// the calculator's speed, keyboard configuration and audio settings.
@MainActor
final class AppSettings {
    static let shared = AppSettings()

    static let didChangeNotification = Notification.Name("AppSettings.didChange")
    static let printerDidChangeNotification = Notification.Name("AppSettings.printerDidChange")

    private let defaults: UserDefaults
    private let shortcutStore: KeyboardShortcutStore
    private(set) var keyboardConfiguration: KeyboardShortcutConfiguration
    private(set) var keyboardConfigurationWarning: String?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        shortcutStore = KeyboardShortcutStore(defaults: defaults)
        let loaded = shortcutStore.load()
        keyboardConfiguration = loaded.configuration
        keyboardConfigurationWarning = loaded.warning
    }

    func saveKeyboardConfiguration(_ configuration: KeyboardShortcutConfiguration) throws {
        try shortcutStore.save(configuration)
        keyboardConfiguration = configuration
        keyboardConfigurationWarning = nil
        notify()
    }

    private func notify() {
        NotificationCenter.default.post(
            name: Self.didChangeNotification,
            object: self
        )
    }

    // MARK: - Defaults registration

    /// Register fallback values.  Call once before reading any property.
    func registerDefaults() {
        defaults.register(defaults: [
            Key.speedMultiplier.rawValue: 1.0,
            Key.autoSaveState.rawValue: true,
            Key.autosaveInterval.rawValue: 60.0,
            Key.audioVolume.rawValue: 0.25,
            Key.audioEnabled.rawValue: true,
            Key.printerTextMode.rawValue: false,
            Key.printerLineNumbers.rawValue: false,
            Key.printerFollow.rawValue: true,
            Key.printerPaperColor.rawValue: PrinterPaperColor.classic.rgb,
        ])
    }

    // MARK: - General

    /// Emulation speed multiplier; 1.0 = real HP 50g speed.
    /// Clamped to ≥ 0.1.
    var speedMultiplier: Double {
        get { max(defaults.double(forKey: Key.speedMultiplier.rawValue), 0.1) }
        set {
            defaults.set(max(newValue, 0.1), forKey: Key.speedMultiplier.rawValue)
            notify()
        }
    }

    /// Autosave named documents on close or switch. Always prompt for an untitled calculator.
    var autoSaveState: Bool {
        get { defaults.bool(forKey: Key.autoSaveState.rawValue) }
        set {
            defaults.set(newValue, forKey: Key.autoSaveState.rawValue)
            notify()
        }
    }

    /// Internal recovery interval in seconds. Zero disables periodic saving. User documents are written separately.
    var autosaveInterval: TimeInterval {
        get {
            let raw = defaults.double(forKey: Key.autosaveInterval.rawValue)
            return raw < 0 ? 0 : raw
        }
        set {
            defaults.set(max(newValue, 0), forKey: Key.autosaveInterval.rawValue)
            notify()
        }
    }

    // MARK: - Audio

    /// Audio volume (amplitude) in the range 0…1.
    var audioVolume: Float {
        get {
            let raw = defaults.float(forKey: Key.audioVolume.rawValue)
            return min(max(raw, 0), 1)
        }
        set {
            defaults.set(min(max(newValue, 0), 1), forKey: Key.audioVolume.rawValue)
            notify()
        }
    }

    /// Whether the beeper audio output is enabled.
    var audioEnabled: Bool {
        get { defaults.bool(forKey: Key.audioEnabled.rawValue) }
        set {
            defaults.set(newValue, forKey: Key.audioEnabled.rawValue)
            notify()
        }
    }

    // MARK: - Printer

    private func setPrinterPreference(_ value: Any, for key: Key) {
        defaults.set(value, forKey: key.rawValue)
        NotificationCenter.default.post(name: Self.printerDidChangeNotification, object: self)
    }

    var printerPaperColor: PrinterPaperColor {
        get {
            guard let rgb = defaults.object(forKey: Key.printerPaperColor.rawValue) as? Int,
                  (0...0xffffff).contains(rgb) else { return .classic }
            return PrinterPaperColor(rgb: rgb)
        }
        set {
            if newValue != printerPaperColor { setPrinterPreference(newValue.rgb, for: .printerPaperColor) }
        }
    }

    var printerFollow: Bool {
        get { defaults.object(forKey: Key.printerFollow.rawValue) as? Bool ?? true }
        set { setPrinterPreference(newValue, for: .printerFollow) }
    }

    /// Whether the HP 82240B printer window shows decoded plain text instead of
    /// the simulated thermal paper.
    var printerTextMode: Bool {
        get { defaults.bool(forKey: Key.printerTextMode.rawValue) }
        set { setPrinterPreference(newValue, for: .printerTextMode) }
    }

    /// Whether the printer text mode prefixes each line with its line number.
    var printerLineNumbers: Bool {
        get { defaults.bool(forKey: Key.printerLineNumbers.rawValue) }
        set { setPrinterPreference(newValue, for: .printerLineNumbers) }
    }

    // MARK: - Keys

    private enum Key: String {
        case speedMultiplier = "SpeedMultiplier"
        case autoSaveState   = "AutoSaveState"
        case autosaveInterval = "AutosaveInterval"
        case audioVolume     = "AudioVolume"
        case audioEnabled    = "AudioEnabled"
        case printerTextMode = "PrinterTextMode"
        case printerLineNumbers = "PrinterLineNumbers"
        case printerFollow = "PrinterFollow"
        case printerPaperColor = "PrinterPaperColor"
    }
}
