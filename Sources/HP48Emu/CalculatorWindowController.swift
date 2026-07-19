import AppKit

@MainActor
final class CalculatorWindowController: NSWindowController {
    private let calculatorViewController: CalculatorViewController

    init() {
        calculatorViewController = CalculatorViewController()

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 1020),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "HP48Emu — HP 50g"
        window.isOpaque = true
        window.backgroundColor = .black
        window.contentMinSize = NSSize(width: 460, height: 940)
        window.contentViewController = calculatorViewController
        window.center()
        window.setFrameAutosaveName("HP48EmuCalculatorWindow")
        calculatorViewController.onSkinChange = { [weak window] size, title in
            guard let window else { return }
            let contentSize = NSSize(
                width: max(CGFloat(size.width), 320),
                height: max(CGFloat(size.height), 320)
            )
            window.title = "HP48Emu — \(title)"
            window.contentAspectRatio = contentSize
            window.contentMinSize = NSSize(
                width: min(contentSize.width, 420),
                height: min(contentSize.height, 420)
            )
            window.setContentSize(contentSize)
            window.center()
        }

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

    func chooseAndLoadKML() {
        calculatorViewController.chooseAndLoadKML()
    }

    func loadROM(at url: URL) {
        calculatorViewController.loadROM(at: url)
    }

    func loadKML(at url: URL) {
        calculatorViewController.loadKML(at: url)
    }

    func stopEmulation() {
        calculatorViewController.stopEmulation()
    }
}
