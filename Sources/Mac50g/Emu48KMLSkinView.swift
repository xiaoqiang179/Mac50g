// AppKit implementation of drawing and input semantics described by Emu48 KML.
// No upstream platform drawing code is copied into this file.
// SPDX-License-Identifier: GPL-2.0-or-later

import AppKit
import Mac50gL10n
import Mac50gHost

@MainActor
final class Emu48KMLSkinView: NSView {
    let skin: Emu48KMLSkin
    let runtime: Emu48KMLRuntime

    var onMatrixChange: ((Int, Int, Bool) -> Void)?
    var onButtonMatrixChange: ((Int, Int, Int, Bool) -> Void)?
    var onInputCancellation: (() -> Void)?
    var isInputAllowed: (() -> Bool)?
    var customMode = false
    private var customPressedMatrix: Set<KeyboardMatrixKey> = []
    var onMenuItem: ((Int) -> Void)?
    var onSystemItem: ((Int) -> Void)?
    var peekMemory: ((UInt32) -> UInt8)?

    private let mainImage: NSImage
    private let annunciatorImage: NSImage?
    private let lcdGeometry: LCDBezelGeometry
    private var lcdPixels: [UInt8]
    private var lcdContrast: UInt8 = 0
    private var annunciatorStates = [Bool](repeating: false, count: 6)
    private var pressedKeyCodes: [UInt16: Int] = [:]
    private var modifierKeys = KMLModifierKeyTracker()

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    var controlCover: AgentKeyboardCover? {
        didSet {
            if let controlCover { addSubview(controlCover) }
            needsLayout = true
        }
    }

    override func layout() {
        super.layout()
        guard let controlCover else { return }
        let display = skin.display
        let lcd = viewRect(for: Emu48KMLRect(x: display.origin.x, y: display.origin.y,
            width: lcdGeometry.pixelWidth * display.zoomX, height: lcdGeometry.pixelHeight * display.zoomY))
        // The cover uses the same fitted transform as the LCD, buttons, and input hit tests.
        controlCover.frame = NSRect(x: 0, y: lcd.maxY, width: bounds.width, height: max(0, bounds.maxY - lcd.maxY))
    }

    init(skin: Emu48KMLSkin, lcdGeometry: LCDBezelGeometry) throws {
        guard let bitmapURL = skin.bitmapURL,
              let image = NSImage(contentsOf: bitmapURL) else {
            throw SkinViewError.missingBitmap(skin.bitmapURL?.path)
        }
        Self.normalizePixelSize(of: image)
        self.skin = skin
        self.lcdGeometry = lcdGeometry
        lcdPixels = [UInt8](repeating: 0, count: lcdGeometry.pixelWidth * lcdGeometry.pixelHeight)
        mainImage = Self.applyingColorKey(
            to: image,
            color: skin.transparencyColor,
            tolerance: skin.transparencyTolerance
        )
        if let url = skin.display.annunciatorBitmapURL {
            let image = NSImage(contentsOf: url)
            if let image { Self.normalizePixelSize(of: image) }
            annunciatorImage = image
        } else {
            annunciatorImage = nil
        }
        runtime = Emu48KMLRuntime(skin: skin)
        super.init(frame: NSRect(
            x: 0,
            y: 0,
            width: max(skin.preferredSize.width, 1),
            height: max(skin.preferredSize.height, 1)
        ))
        wantsLayer = true
        layer?.backgroundColor = NSColor.black.cgColor
        layer?.magnificationFilter = .nearest
        runtime.onButtonStateChange = { [weak self] _, _ in self?.needsDisplay = true }
        runtime.onMatrixChange = { [weak self] in self?.onMatrixChange?($0, $1, $2) }
        runtime.onButtonMatrixChange = { [weak self] buttonID, output, input, pressed in
            guard let self else { return }
            if let onButtonMatrixChange { onButtonMatrixChange(buttonID, output, input, pressed) }
            else { onMatrixChange?(output, input, pressed) }
        }
        runtime.onMenuItem = { [weak self] in self?.onMenuItem?($0) }
        runtime.onSystemItem = { [weak self] in self?.onSystemItem?($0) }
        runtime.peekMemory = { [weak self] in self?.peekMemory?($0) ?? 0 }
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(releaseAllInput),
            name: NSApplication.didResignActiveNotification,
            object: nil
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if window != nil, window !== newWindow { onInputCancellation?() }
        if let window {
            NotificationCenter.default.removeObserver(
                self,
                name: NSWindow.didResignKeyNotification,
                object: window
            )
        }
        super.viewWillMove(toWindow: newWindow)
        if let newWindow {
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(releaseAllInput),
                name: NSWindow.didResignKeyNotification,
                object: newWindow
            )
        }
    }

    func updateLCD(pixels: [UInt8], contrast: UInt8 = 0) {
        guard pixels.count == lcdPixels.count else { return }
        guard pixels != lcdPixels || contrast != lcdContrast else { return }
        lcdPixels = pixels
        lcdContrast = contrast
        needsDisplay = true
    }

    func setAnnunciator(_ id: Int, on: Bool) {
        guard (1...6).contains(id), annunciatorStates[id - 1] != on else { return }
        annunciatorStates[id - 1] = on
        needsDisplay = true
    }

    override func resetCursorRects() {
        super.resetCursorRects()
        for button in skin.buttons {
            addCursorRect(viewRect(for: button.frame), cursor: .pointingHand)
        }
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        guard isInputAllowed?() != false else { return }
        runtime.mouseDown(at: sourcePoint(for: event.locationInWindow))
    }

    override func mouseDragged(with event: NSEvent) {
        guard isInputAllowed?() != false else { return }
        runtime.mouseMoved(
            to: sourcePoint(for: event.locationInWindow),
            leftButtonDown: true
        )
    }

    override func mouseUp(with event: NSEvent) {
        runtime.mouseUp(at: sourcePoint(for: event.locationInWindow))
    }

    override func keyDown(with event: NSEvent) {
        guard !customMode, isInputAllowed?() != false else { return }
        guard !event.isARepeat, pressedKeyCodes[event.keyCode] == nil,
              let virtualKey = Self.windowsVirtualKey(for: event) else {
            if !event.isARepeat { super.keyDown(with: event) }
            return
        }
        pressedKeyCodes[event.keyCode] = virtualKey
        runtime.runScancode(virtualKey, pressed: true)
    }

    override func keyUp(with event: NSEvent) {
        guard !customMode else { return }
        guard let virtualKey = pressedKeyCodes.removeValue(forKey: event.keyCode) else {
            super.keyUp(with: event)
            return
        }
        runtime.runScancode(virtualKey, pressed: false)
    }

    override func flagsChanged(with event: NSEvent) {
        guard !customMode, isInputAllowed?() != false else { return }
        guard let mapping = Self.modifierVirtualKey(for: event.keyCode) else {
            super.flagsChanged(with: event)
            return
        }
        let groupPressed = event.modifierFlags.contains(mapping.flag)
        let deviceFlags = event.modifierFlags.rawValue
        let physicalPressed: Bool?
        if mapping.deviceMask == 0 {
            physicalPressed = groupPressed // Caps Lock retains its latched state across physical edges.
        } else if deviceFlags & mapping.groupDeviceMask != 0 {
            physicalPressed = deviceFlags & mapping.deviceMask != 0
        } else {
            physicalPressed = nil // The host tracker infers synthetic changes from physical key identity.
        }
        let changes = modifierKeys.flagsChanged(keyCode: event.keyCode, virtualKey: mapping.virtualKey,
                                                groupPressed: groupPressed, physicalPressed: physicalPressed)
        for change in changes {
            runtime.runScancode(change.virtualKey, pressed: change.pressed)
        }
    }

    @objc private func releaseAllInput() {
        if let onInputCancellation { onInputCancellation() } else { resetInput() }
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { releaseAllInput() }
        return resigned
    }

    func resetInput() {
        pressedKeyCodes.removeAll()
        modifierKeys.reset()
        runtime.resetInput()
        customPressedMatrix.removeAll()
        needsDisplay = true
    }

    func setCustomPressedKeys(_ keys: Set<HP50gKey>) {
        let matrix = keys.reduce(into: Set<KeyboardMatrixKey>()) { $0.formUnion(KeyboardMatrixKey.targets(for: $1)) }
        guard matrix != customPressedMatrix else { return }
        customPressedMatrix = matrix
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard skin.background.size.width > 0, skin.background.size.height > 0 else { return }
        let contentRect = fittedContentRect
        NSColor.black.setFill()
        bounds.fill()
        draw(
            image: mainImage,
            source: skin.background,
            destination: contentRect
        )
        drawLCD(in: contentRect)
        drawAnnunciators(in: contentRect)
        drawPressedButtons(in: contentRect)
    }

    private var fittedContentRect: NSRect {
        let sourceSize = skin.background.size
        // KML assets can extend to the bottom pixel. Keep a permanent status area so controls never move.
        let height = max(1, bounds.height - (controlCover == nil ? 0 : 38))
        let scale = min(
            bounds.width / CGFloat(max(sourceSize.width, 1)),
            height / CGFloat(max(sourceSize.height, 1))
        )
        let size = NSSize(
            width: CGFloat(sourceSize.width) * scale,
            height: CGFloat(sourceSize.height) * scale
        )
        return NSRect(
            x: bounds.midX - size.width / 2,
            y: (height - size.height) / 2,
            width: size.width,
            height: size.height
        )
    }

    private func drawLCD(in contentRect: NSRect) {
        let display = skin.display
        let frame = Emu48KMLRect(
            x: display.origin.x,
            y: display.origin.y,
            width: lcdGeometry.pixelWidth * display.zoomX,
            height: lcdGeometry.pixelHeight * display.zoomY
        )
        let destination = viewRect(for: frame, contentRect: contentRect)
        let colors = display.resolvedColors(contrast: lcdContrast)

        guard let context = NSGraphicsContext.current?.cgContext,
              let lcdImage = makeLCDImage(
                pixels: lcdPixels,
                background: colors.background,
                foreground: colors.foreground
              ) else { return }

        context.interpolationQuality = .none
        context.draw(lcdImage, in: destination)
    }

    private func makeLCDImage(
        pixels: [UInt8],
        background: Emu48KMLColor,
        foreground: Emu48KMLColor
    ) -> CGImage? {
        let pixelWidth = lcdGeometry.pixelWidth
        let pixelHeight = lcdGeometry.pixelHeight
        let bytesPerRow = pixelWidth * 4
        var bitmap = [UInt8](repeating: 0, count: pixelHeight * bytesPerRow)

        // CGImage treats the first row in memory as the bottom of the image.
        // The pixel buffer has row 0 at the top (matching the flipped view),
        // so we write rows in reverse so the image appears right-side up.
        for dstRow in 0..<pixelHeight {
            let srcRow = pixelHeight - 1 - dstRow
            var offset = dstRow * bytesPerRow
            for col in 0..<pixelWidth {
                if pixels[srcRow * pixelWidth + col] != 0 {
                    bitmap[offset]     = foreground.red
                    bitmap[offset + 1] = foreground.green
                    bitmap[offset + 2] = foreground.blue
                } else {
                    bitmap[offset]     = background.red
                    bitmap[offset + 1] = background.green
                    bitmap[offset + 2] = background.blue
                }
                bitmap[offset + 3] = 255
                offset += 4
            }
        }

        guard let provider = CGDataProvider(data: Data(bitmap) as CFData) else {
            return nil
        }
        return CGImage(
            width: pixelWidth,
            height: pixelHeight,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: bytesPerRow,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
        )
    }

    private func drawAnnunciators(in contentRect: NSRect) {
        for annunciator in skin.annunciators
        where annunciatorStates[annunciator.id - 1] {
            let source = Emu48KMLRect(
                x: annunciator.downOrigin.x,
                y: annunciator.downOrigin.y,
                width: annunciator.frame.size.width,
                height: annunciator.frame.size.height
            )
            draw(
                image: annunciatorImage ?? mainImage,
                source: source,
                destination: viewRect(for: annunciator.frame, contentRect: contentRect)
            )
        }
    }

    private func drawPressedButtons(in contentRect: NSRect) {
        for index in skin.buttons.indices {
            let button = skin.buttons[index]
            let targets = KeyboardMatrixKey.targets(output: button.output, input: button.input)
            guard runtime.isButtonPressed(at: index)
                || (!targets.isEmpty && targets.isSubset(of: customPressedMatrix)) else { continue }
            let destination = viewRect(for: button.frame, contentRect: contentRect)
            switch button.type {
            case 0:
                draw(
                    image: mainImage,
                    source: Emu48KMLRect(
                        x: button.downOrigin.x,
                        y: button.downOrigin.y,
                        width: button.frame.size.width,
                        height: button.frame.size.height
                    ),
                    destination: destination
                )
            case 1:
                draw(
                    image: mainImage,
                    source: button.frame,
                    destination: destination.insetBy(dx: 2, dy: 2).offsetBy(dx: 1, dy: 1)
                )
                NSColor.black.setStroke()
                let path = NSBezierPath(rect: destination.insetBy(dx: 0.5, dy: 0.5))
                path.lineWidth = 1
                path.stroke()
            case 2:
                break
            case 3:
                NSColor.white.setFill()
                destination.fill(using: .difference)
            case 4:
                draw(image: mainImage, source: button.frame, destination: destination)
            case 5:
                let path = NSBezierPath(ovalIn: destination)
                NSColor(calibratedWhite: 0, alpha: 0.28).setFill()
                path.fill()
                NSColor(calibratedWhite: 1, alpha: 0.38).setStroke()
                path.lineWidth = max(min(destination.width, destination.height) * 0.06, 1)
                path.stroke()
            default:
                NSColor.black.setFill()
                destination.fill()
            }
        }
    }

    private func draw(image: NSImage, source: Emu48KMLRect, destination: NSRect) {
        let imageHeight = image.size.height
        let sourceRect = NSRect(
            x: source.origin.x,
            y: Int(imageHeight) - source.origin.y - source.size.height,
            width: source.size.width,
            height: source.size.height
        )
        image.draw(
            in: destination,
            from: sourceRect,
            operation: .copy,
            fraction: 1,
            respectFlipped: true,
            hints: [.interpolation: NSImageInterpolation.none.rawValue]
        )
    }

    private func viewRect(
        for source: Emu48KMLRect,
        contentRect: NSRect? = nil
    ) -> NSRect {
        let contentRect = contentRect ?? fittedContentRect
        let scale = contentRect.width / CGFloat(max(skin.background.size.width, 1))
        return NSRect(
            x: contentRect.minX + CGFloat(source.origin.x - skin.background.origin.x) * scale,
            y: contentRect.minY + CGFloat(source.origin.y - skin.background.origin.y) * scale,
            width: CGFloat(source.size.width) * scale,
            height: CGFloat(source.size.height) * scale
        )
    }

    private func sourcePoint(for windowPoint: NSPoint) -> Emu48KMLPoint {
        let point = convert(windowPoint, from: nil)
        let contentRect = fittedContentRect
        let scale = contentRect.width / CGFloat(max(skin.background.size.width, 1))
        return Emu48KMLPoint(
            x: Int((point.x - contentRect.minX) / scale) + skin.background.origin.x,
            y: Int((point.y - contentRect.minY) / scale) + skin.background.origin.y
        )
    }

    private func nsColor(_ color: Emu48KMLColor) -> NSColor {
        NSColor(
            calibratedRed: CGFloat(color.red) / 255,
            green: CGFloat(color.green) / 255,
            blue: CGFloat(color.blue) / 255,
            alpha: 1
        )
    }

    private static func normalizePixelSize(of image: NSImage) {
        guard let representation = image.representations.max(by: {
            $0.pixelsWide * $0.pixelsHigh < $1.pixelsWide * $1.pixelsHigh
        }), representation.pixelsWide > 0, representation.pixelsHigh > 0 else { return }
        image.size = NSSize(width: representation.pixelsWide, height: representation.pixelsHigh)
    }

    private static func applyingColorKey(
        to image: NSImage,
        color: Emu48KMLColor?,
        tolerance: Int
    ) -> NSImage {
        var proposedRect = NSRect(origin: .zero, size: image.size)
        guard let color,
              let source = image.cgImage(
                forProposedRect: &proposedRect,
                context: nil,
                hints: nil
              ),
              let context = CGContext(
                data: nil,
                width: source.width,
                height: source.height,
                bitsPerComponent: 8,
                bytesPerRow: source.width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                    CGBitmapInfo.byteOrder32Big.rawValue
              ), let data = context.data else { return image }
        context.draw(
            source,
            in: CGRect(x: 0, y: 0, width: source.width, height: source.height)
        )
        let bytes = data.bindMemory(
            to: UInt8.self,
            capacity: source.width * source.height * 4
        )
        let allowed = UInt8(clamping: max(tolerance, 0))
        func isClose(_ value: UInt8, _ target: UInt8) -> Bool {
            abs(Int(value) - Int(target)) <= Int(allowed)
        }
        for offset in stride(
            from: 0,
            to: source.width * source.height * 4,
            by: 4
        ) where isClose(bytes[offset], color.red) &&
            isClose(bytes[offset + 1], color.green) &&
            isClose(bytes[offset + 2], color.blue) {
            bytes[offset] = 0
            bytes[offset + 1] = 0
            bytes[offset + 2] = 0
            bytes[offset + 3] = 0
        }
        guard let keyedImage = context.makeImage() else { return image }
        return NSImage(cgImage: keyedImage, size: image.size)
    }

    private static func windowsVirtualKey(for event: NSEvent) -> Int? {
        switch event.keyCode {
        case 122: return 0x70
        case 120: return 0x71
        case 99: return 0x72
        case 118: return 0x73
        case 96: return 0x74
        case 97: return 0x75
        case 98: return 0x76
        case 100: return 0x77
        case 101: return 0x78
        case 109: return 0x79
        case 103: return 0x7A
        case 111: return 0x7B
        case 36, 76: return 0x0D
        case 48: return 0x09
        case 49: return 0x20
        case 51: return 0x08
        case 53: return 0x1B
        case 71: return 0x0C
        case 115: return 0x24
        case 119: return 0x23
        case 116: return 0x21
        case 121: return 0x22
        case 117: return 0x2E
        case 123: return 0x25
        case 124: return 0x27
        case 125: return 0x28
        case 126: return 0x26
        case 41: return 0xBA
        case 24, 81: return 0xBB
        case 43: return 0xBC
        case 27: return 0xBD
        case 47: return 0xBE
        case 44: return 0xBF
        case 50: return 0xC0
        case 33: return 0xDB
        case 42: return 0xDC
        case 30: return 0xDD
        case 39: return 0xDE
        case 82: return 0x60
        case 83: return 0x61
        case 84: return 0x62
        case 85: return 0x63
        case 86: return 0x64
        case 87: return 0x65
        case 88: return 0x66
        case 89: return 0x67
        case 91: return 0x68
        case 92: return 0x69
        case 65: return 0x6E
        case 67: return 0x6A
        case 69: return 0x6B
        case 75: return 0x6F
        case 78: return 0x6D
        default:
            guard let character = event.charactersIgnoringModifiers?.uppercased().first,
                  let ascii = character.asciiValue else { return nil }
            return Int(ascii)
        }
    }

    private static func modifierVirtualKey(
        for keyCode: UInt16
    ) -> (virtualKey: Int, flag: NSEvent.ModifierFlags, deviceMask: UInt, groupDeviceMask: UInt)? {
        // Side-specific bits come from NX_DEVICE*KEYMASK in the macOS SDK’s IOKit/hidsystem/IOLLEvent.h.
        switch keyCode {
        case 56: return (0x10, .shift, 0x2, 0x6)
        case 60: return (0x10, .shift, 0x4, 0x6)
        case 59: return (0x11, .control, 0x1, 0x2001)
        case 62: return (0x11, .control, 0x2000, 0x2001)
        case 58: return (0x12, .option, 0x20, 0x60)
        case 61: return (0x12, .option, 0x40, 0x60)
        case 55: return (0x5B, .command, 0x8, 0x18)
        case 54: return (0x5B, .command, 0x10, 0x18)
        case 57: return (0x14, .capsLock, 0, 0)
        default: return nil
        }
    }
}

enum SkinViewError: Error {
    case missingBitmap(String?)
}
