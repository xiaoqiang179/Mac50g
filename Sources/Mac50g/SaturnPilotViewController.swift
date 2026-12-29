#if MAC50G_SATURNCORE
import AppKit
import Mac50gHost
import Mac50gL10n

/// A new native face belongs to just one temporary machine. No document state crosses the switch.
@MainActor
final class SaturnPilotViewController: NSViewController {
    let worker: SaturnPilotWorker
    let lcd = LCDView(pixelWidth: SaturnMachine.width, pixelHeight: SaturnMachine.height)
    let keyboard: CalculatorKeyboardCoordinator
    private let root = CalculatorKeyboardView()
    private let status = NSTextField(labelWithString: "")
    private let face: CalculatorFaceView
    private(set) var lastFrame: SaturnMachine.Frame?
    private(set) var failure: Error?
    private var stopped = false

    init(rom: Data) throws {
        worker = try SaturnPilotWorker(rom: rom)
        let panel = HP50gKeyboardPanel()
        keyboard = CalculatorKeyboardCoordinator(session: worker, rootView: root, panel: panel)
        face = CalculatorFaceView(lcd: lcd, keyboard: panel, status: status)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = root
        root.wantsLayer = true
        face.frame = root.bounds
        root.addSubview(face)
        status.alignment = .center
        status.font = .systemFont(ofSize: 12, weight: .medium)
        status.textColor = NSColor(white: 0.86, alpha: 1)
        status.maximumNumberOfLines = 2
        status.lineBreakMode = .byWordWrapping
        NotificationCenter.default.addObserver(self, selector: #selector(refreshStatus),
                                               name: L10n.didChange, object: nil)
        refreshStatus()
    }

    @objc private func refreshStatus() {
        status.stringValue = failure.map { L10n.app("pilot.failure", String(describing: $0)) }
            ?? L10n.app("pilot.status")
    }

    func applySettings(_ settings: AppSettings) {
        keyboard.apply(settings.keyboardConfiguration)
        worker.configure(speed: settings.speedMultiplier, volume: settings.audioVolume,
                         audioEnabled: settings.audioEnabled)
    }

    func start() {
        view.window?.makeFirstResponder(root)
        worker.start { [weak self] result in
            guard let self, !stopped else { return }
            switch result {
            case .success(let frame):
                lastFrame = frame
                lcd.update(pixels: frame.pixels)
                face.indicators.update(frame.annunciators)
            case .failure(let error):
                failure = error
                stop()
                refreshStatus()
            }
        }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        keyboard.cancelInput()
        worker.stop()
    }
}
#endif
