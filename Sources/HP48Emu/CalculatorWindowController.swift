import AppKit

@MainActor
final class CalculatorWindowController: NSWindowController {
    private let calculatorViewController: CalculatorViewController

    init() {
        calculatorViewController = CalculatorViewController()

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 900),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "HP48Emu — HP 50g"
        window.contentMinSize = NSSize(width: 420, height: 760)
        window.contentViewController = calculatorViewController
        window.center()
        window.setFrameAutosaveName("HP48EmuCalculatorWindow")

        super.init(window: window)
        shouldCascadeWindows = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func chooseAndLoadROM() {
        calculatorViewController.chooseAndLoadROM()
    }

    func loadROM(at url: URL) {
        calculatorViewController.loadROM(at: url)
    }

    func stopEmulation() {
        calculatorViewController.stopEmulation()
    }
}
