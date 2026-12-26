import AppKit
import Testing

@MainActor
struct AppIconTests {
    @Test func calculatorFitsInsideFullBleedWindow() throws {
        let icon = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "Packaging/AppIcon.icon")
        let data = try Data(contentsOf: icon.appending(path: "icon.json"))
        let document = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let groups = try #require(document["groups"] as? [[String: Any]])
        let layers = try groups.map { try #require($0["layers"] as? [[String: Any]]) }
        try #require(layers.map { $0.count } == [1, 1])
        let calculator = layers[0][0]
        let window = layers[1][0]
        try #require(calculator["image-name"] as? String == "Calculator.png")
        try #require(window["image-name"] as? String == "Window.svg")

        // Let the system mask the corners. Keep the background square.
        let svg = try #require(NSImage(contentsOf: icon.appending(path: "Assets/Window.svg")))
        let tiff = try #require(svg.tiffRepresentation)
        let background = try #require(NSBitmapImageRep(data: tiff))
        #expect(svg.size == CGSize(width: 1024, height: 1024))
        for x in [0, background.pixelsWide - 1] {
            for y in [0, background.pixelsHigh - 1] {
                #expect(background.colorAt(x: x, y: y)?.alphaComponent == 1)
            }
        }

        // Check only the housing. Transparent margins may extend past the canvas. The origin is central, with y down.
        let position = try #require(calculator["position"] as? [String: Any])
        let scale = try #require(position["scale"] as? Double)
        let offset = try #require(position["translation-in-points"] as? [Double])
        try #require(scale > 0 && offset.count == 2)
        let png = try Data(contentsOf: icon.appending(path: "Assets/Calculator.png"))
        let body = try #require(NSBitmapImageRep(data: png))
        let canvas = CGRect(origin: .zero, size: svg.size)
        let center = CGPoint(x: canvas.midX + offset[0], y: canvas.midY + offset[1])
        #expect(body.hasAlpha)
        let middle = try #require(body.colorAt(x: body.pixelsWide / 2, y: body.pixelsHigh / 2))
        #expect(middle.alphaComponent > 0.5)
        for y in stride(from: 0, to: body.pixelsHigh, by: 4) {
            for x in stride(from: 0, to: body.pixelsWide, by: 4) {
                let point = CGPoint(x: center.x + (Double(x) - body.size.width / 2) * scale,
                                    y: center.y + (Double(y) - body.size.height / 2) * scale)
                if !canvas.contains(point), let color = body.colorAt(x: x, y: y), color.alphaComponent > 0.5 {
                    Issue.record("Calculator housing exceeds the icon canvas at source coordinates (\(x), \(y)).")
                    return
                }
            }
        }
    }
}
