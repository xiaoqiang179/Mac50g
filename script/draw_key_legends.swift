// From the repository root, run swift script/draw_key_legends.swift /usr/local/texlive/2024/texmf-dist/fonts/opentype/public
// Only design changes require Latin Modern Math 1.959 and Fira Sans 4.301. The app embeds the generated sheet.
import AppKit

guard CommandLine.arguments.count == 2 else {
    fatalError("Specify the TeX Live fonts/opentype/public directory.")
}
let directory = URL(fileURLWithPath: CommandLine.arguments[1])
func font(_ name: String) -> CTFont {
    let url = directory.appendingPathComponent(name + ".otf")
    guard let data = CGDataProvider(url: url as CFURL), let face = CGFont(data) else {
        fatalError("Cannot read font at \(url.path).")
    }
    return CTFontCreateWithGraphicsFont(face, 1000, nil, nil)
}
let math = font("lm-math/latinmodern-math")
let medium = font("fira/FiraSans-Medium")
let semibold = font("fira/FiraSans-SemiBold")

// Center each glyph using its actual outline. Reject fallback to a local font if a glyph is missing.
func outline(_ text: String, _ font: CTFont, _ size: CGFloat, tracking: CGFloat = 0) -> CGPath {
    let line = CTLineCreateWithAttributedString(NSAttributedString(
        string: text, attributes: [.font: font, .kern: tracking * 1000 / size]))
    let result = CGMutablePath()
    for run in CTLineGetGlyphRuns(line) as! [CTRun] {
        let actual = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName] as! CTFont
        precondition(CFEqual(CTFontCopyPostScriptName(actual), CTFontCopyPostScriptName(font)), text)
        let count = CTRunGetGlyphCount(run)
        var glyphs = [CGGlyph](repeating: 0, count: count)
        var offsets = [CGPoint](repeating: .zero, count: count)
        CTRunGetGlyphs(run, CFRange(), &glyphs)
        CTRunGetPositions(run, CFRange(), &offsets)
        for (glyph, offset) in zip(glyphs, offsets) {
            precondition(glyph != 0, text)
            if let path = CTFontCreatePathForGlyph(font, glyph, nil) {
                result.addPath(path, transform: CGAffineTransform(translationX: offset.x, y: offset.y))
            }
        }
    }
    var scale = CGAffineTransform(scaleX: size / 1000, y: size / 1000)
    return result.copy(using: &scale)!
}

// Round to 1/40 pt throughout, invert y for SVG, and preserve the cubic Bézier outlines.
func svgPath(_ path: CGPath, bounds: CGRect) -> String {
    var d = ""
    path.applyWithBlock { pointer in
        let e = pointer.pointee
        func point(_ i: Int) -> String {
            let p = e.points[i]
            return "\(Int(((p.x - bounds.minX) * 40).rounded())) \(Int(((bounds.maxY - p.y) * 40).rounded()))"
        }
        switch e.type {
        case .moveToPoint: d += "M" + point(0)
        case .addLineToPoint: d += "L" + point(0)
        case .addQuadCurveToPoint: d += "Q" + point(0) + " " + point(1)
        case .addCurveToPoint: d += "C" + point(0) + " " + point(1) + " " + point(2)
        case .closeSubpath: d += "Z"
        @unknown default: fatalError()
        }
    }
    return d
}

var rows = [String]()
var x = 0, y = 0
func add(_ name: String, _ color: String, _ width: Int, _ height: Int, _ drawing: String) {
    if x + width > 9000 { x = 0; y += 330 }
    let label = name.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: "\"", with: "&quot;")
    rows.append("""
      <svg xmlns="http://www.w3.org/2000/svg" data-label="\(label)" x="\(x)" y="\(y)" width="\(width)" height="\(height)" viewBox="0 0 \(width * 4) \(height * 4)" fill="#\(color)">\(drawing)</svg>
    """)
    x += width + 140
}

func label(_ name: String, _ color: String, _ path: CGPath, stroke: CGFloat = 0) {
    let margin = (stroke + 0.2) / 2
    let box = path.boundingBoxOfPath.insetBy(dx: -margin, dy: -margin)
    let style = stroke > 0 ? " stroke=\"#\(color)\" stroke-width=\"\(Int(stroke * 40))\" stroke-linejoin=\"round\"" : ""
    add(name, color, Int(ceil(box.width * 10)), Int(ceil(box.height * 10)),
        "<path\(style) d=\"\(svgPath(path, bounds: box))\"/>")
}

let white = "ffffff", blue = "90ceff", orange = "ffb08c"
func words(_ list: String, _ size: CGFloat, _ color: String = white, font: CTFont = semibold) {
    for word in list.split(separator: " ").map(String.init) {
        label(word, color, outline(word, font, size, tracking: 0.15))
    }
}

// Use dark labels on pale silver soft keys and the navigation disc. Keep blue Shift and green letter labels distinct.
let charcoal = "1c1c21", darkBlue = "123f70"
words("F1 F2 F3 F4 F5 F6", 22, charcoal)
words("APPS MODE TOOL VAR STO▶ NXT HIST EVAL SYMB SIN COS TAN EEX SPC ENTER", 19)
words("ON", 21)
words("ALPHA", 18, "102c20")
words("0 1 2 3 4 5 6 7 8 9", 28)
words(".", 31)
words("'", 24)
for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ" {
    label("alpha-\(letter)", letter <= "F" ? "174825" : "9ce7ac", outline(String(letter), semibold, 13))
}
words("WIN GRAPH 2D/3D TBLSET TABLE", 12.5, darkBlue, font: medium)
words("FILES CUSTOM UPDIR RCL PREV CMD PRG MTRW MTH DEL ASIN ACOS ATAN ABS S.SLV EXP&LN FINANCE CALC MATRICES CONVERT ARITH DEF # CONT ANS", 12.5, blue, font: medium)
words("BEGIN END COPY CUT PASTE UNDO CHARS EQW CAT CLEAR LN LOG ARG NUM.SLV TRIG TIME ALG STAT UNITS CMPLX LIB BASE OFF", 12.5, orange, font: medium)
words("USER", 12.5, "14519e")
words("ENTRY", 12.5, "92331e")

// Thicken fine Latin Modern strokes on small keys while preserving italic variables and upright digits.
label("Y=", darkBlue, outline("𝒀=", math, 12.5), stroke: 0.45)
for sign in ["+", "−", "×", "÷"] {
    label(sign, white, outline(sign, math, sign == "×" ? 26 : 23), stroke: 1.45)
}
label("+/−", white, outline("+/−", math, 19, tracking: -0.6), stroke: 1.1)
label("X", white, outline("𝑿", math, 22), stroke: 0.65)

// Stack the reciprocal. Center the numerator and denominator by their ink and leave equal gaps around the bar.
let fraction = CGMutablePath()
fraction.addRect(CGRect(x: -8.5, y: -0.45, width: 17, height: 0.9))
for (symbol, top) in [("𝟏", true), ("𝑿", false)] {
    let item = outline(symbol, math, 14)
    let box = item.boundingBoxOfPath
    let offset = top ? 2.1 - box.minY : -2.1 - box.maxY
    fraction.addPath(item, transform: CGAffineTransform(translationX: -box.midX, y: offset))
}
label("1/X", white, fraction, stroke: 0.45)

for sign in ["≠", "≤", "≥", "∞", "π", "i", "[ ]", "( )", "{ }", "::"] {
    label(sign, blue, outline(sign == "i" ? "𝑖" : sign, math, sign.contains(" ") ? 11 : 14), stroke: 0.65)
}
for sign in ["=", "<", ">", "Σ", "∂", "∫", "|", "→", "↵", ",", "_", "\" \"", "<< >>"] {
    let size: CGFloat = ["Σ", "∫", "|", "<< >>"].contains(sign) ? 12 : 14
    label(sign, orange, outline(sign == "Σ" ? "∑" : sign, math, size), stroke: 0.65)
}

let toNumber = outline("→", math, 13).mutableCopy()!
toNumber.addPath(outline("NUM", medium, 12.5), transform: CGAffineTransform(translationX: 13, y: 0))
label("→NUM", orange, toNumber, stroke: 0.35)

// Scale and raise exponents independently. Extend the radical bar to the right edge of the radicand.
func power(_ name: String, _ base: String, _ exponent: String, _ size: CGFloat, _ color: String) {
    let path = outline(base, math, size).mutableCopy()!
    let script = outline(exponent, math, size * 0.69)
    let gap = (name == "Yˣ" ? 0.035 : 0.065) * size
    let offset = path.boundingBoxOfPath.maxX + gap - script.boundingBoxOfPath.minX
    path.addPath(script, transform: CGAffineTransform(translationX: offset, y: 0.48 * size))
    label(name, color, path, stroke: 0.03 * size)
}
power("Yˣ", "𝒀", "𝒙", 22, white)
power("eˣ", "𝒆", "𝒙", 13, blue)
power("10ˣ", "𝟏𝟎", "𝒙", 12.5, blue)
power("X²", "𝒙", "𝟐", 13, blue)

func root(_ name: String, _ variable: String, _ size: CGFloat, _ color: String, indexed: Bool) {
    let path = CGMutablePath()
    path.addPath(outline("√", math, size), transform: CGAffineTransform(scaleX: 1, y: 0.96))
    let radical = path.boundingBoxOfPath
    let body = outline(variable, math, size)
    let dx = radical.maxX - body.boundingBoxOfPath.minX
    let dy = radical.maxY - size * 0.17 - body.boundingBoxOfPath.maxY
    path.addPath(body, transform: CGAffineTransform(translationX: dx, y: dy))
    let bar = CGRect(x: radical.maxX - 0.055 * size, y: radical.maxY - 0.04 * size,
                     width: body.boundingBoxOfPath.width + size * 0.15, height: 0.04 * size)
    path.addRect(bar)
    if indexed {
        let index = outline("𝒙", math, size * 0.65)
        path.addPath(index, transform: CGAffineTransform(translationX: radical.minX + 0.02 * size,
                                                       y: radical.maxY - 0.34 * size))
    }
    label(name, color, path, stroke: 0.035 * size)
}
root("√X", "𝑿", 20, white, indexed: false)
root("ˣ√Y", "𝒚", 12, orange, indexed: true)

for (index, arrow) in ["▲", "▶", "▼", "◀"].enumerated() {
    add(arrow, charcoal, 160, 160, """
    <path transform="rotate(\(90 * index) 320 320)" d="M270 76Q320 -8 370 76L613 510Q655 595 560 595H80Q-15 595 27 510Z"/>
    """)
}
add("⌫", white, 240, 168, """
<path fill="none" stroke="#ffffff" stroke-width="76" stroke-linecap="round" stroke-linejoin="round" d="M52 336L315 52H840Q908 52 908 120V552Q908 620 840 620H315ZM445 213L691 459M445 459L691 213"/>
""")
for (arrow, side, color) in [("⇦", "left", "183a63"), ("⇨", "right", "602719")] {
    let url = URL(fileURLWithPath: "Sources/Mac50g/Indicators/shift-\(side).svg")
    let path = try XMLDocument(contentsOf: url).rootElement()!.elements(forName: "path")[0]
    add(arrow, color, 288, 288, "<g transform=\"scale(48)\">\(path.xmlString)</g>")
}

// Extension legends are primary labels, distinct from the small green ALPHA letters and shifted symbols.
for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz" {
    label("qwerty-\(letter)", white, outline(String(letter), semibold, 22))
}
for pair in ["()", "[]", "{}"] {
    label("qwerty-\(pair)", charcoal, outline(pair, math, 21, tracking: 4), stroke: 1.1)
}
for pair in ["«»", "\"\"", "''"] {
    label("qwerty-\(pair)", charcoal, outline(pair, semibold, 22, tracking: 4))
}
for symbol in ["#", "_", ":", ","] {
    label("qwerty-\(symbol)", white, outline(symbol, semibold, 22))
}
label("qwerty-⇧", white, outline("⇧", semibold, 22), stroke: 0.85)
for symbol in ["=", "<", ">", "→"] {
    label("qwerty-\(symbol)", white, outline(symbol, math, 22), stroke: 1.2)
}
label("qwerty-LEFT", white, outline("←", math, 22), stroke: 1.2)
label("qwerty-RIGHT", white, outline("→", math, 22), stroke: 1.2)

let sheet = """
<svg xmlns="http://www.w3.org/2000/svg" width="930" height="\(y / 10 + 45)" viewBox="-120 -80 9300 \(y + 450)">
  <!-- Generated by script/draw_key_legends.swift. See NOTICE.md for typeface credits. -->
\(rows.joined(separator: "\n"))
</svg>

"""
try sheet.write(toFile: "Sources/Mac50g/KeyLegends.svg", atomically: true, encoding: .utf8)
