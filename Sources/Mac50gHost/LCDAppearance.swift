import Foundation

/// HP 50g LCD 拟真外观参数。纯值、平台无关，供 AppKit 视图使用并可单元测试。
public struct LCDAppearance: Equatable, Sendable {

    /// 归一化 RGB 分量（0~1）。
    public struct RGB: Equatable, Sendable {
        public var red: Float
        public var green: Float
        public var blue: Float

        public init(red: Float, green: Float, blue: Float) {
            self.red = red
            self.green = green
            self.blue = blue
        }
    }

    /// 关态像素与屏幕底色。
    public var background: RGB
    /// 开态像素颜色。
    public var foreground: RGB
    /// 开态像素四周留出的间隙比例（占像素块的 0~0.5）。
    public var gapFraction: Float
    /// 玻璃反光高光的峰值强度（0~1，叠加白色）。
    public var highlightAlpha: Float

    public init(
        background: RGB,
        foreground: RGB,
        gapFraction: Float,
        highlightAlpha: Float
    ) {
        self.background = background
        self.foreground = foreground
        self.gapFraction = gapFraction
        self.highlightAlpha = highlightAlpha
    }

    /// 接近真实 HP 50g 灰绿色 STN 液晶观感：偏暗的低饱和灰绿底、近黑墨绿的
    /// 开态像素、轻微像素间隙与克制的玻璃反光。
    public static let hp50g = LCDAppearance(
        background: RGB(red: 0.62, green: 0.67, blue: 0.54),
        foreground: RGB(red: 0.02, green: 0.05, blue: 0.03),
        gapFraction: 0.04,
        highlightAlpha: 0.04
    )
}

/// LCD 有效显示区与外层屏框的几何参数。
public struct LCDBezelGeometry: Equatable, Sendable {
    public var pixelWidth: Int
    public var pixelHeight: Int
    /// 黑色屏框到绿色 LCD 玻璃的距离。
    public var bezelInset: Float
    /// 绿色 LCD 玻璃内部到 131×80 像素内容的距离。
    public var screenContentInset: Float

    public init(
        pixelWidth: Int,
        pixelHeight: Int,
        bezelInset: Float,
        screenContentInset: Float
    ) {
        precondition(
            pixelWidth > 0 && pixelHeight > 0
                && bezelInset >= 0 && screenContentInset >= 0
        )
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
        self.bezelInset = bezelInset
        self.screenContentInset = screenContentInset
    }

    /// 有效显示区的高宽比，也是外框高度约束的 multiplier。
    public var outerHeightMultiplier: Float {
        Float(pixelHeight) / Float(pixelWidth)
    }

    /// 补偿四周等宽 inset，使扣除 inset 后的内层仍保持原始像素宽高比。
    public var outerHeightConstant: Float {
        2 * (bezelInset + screenContentInset) * (1 - outerHeightMultiplier)
    }

    public static let hp50g = LCDBezelGeometry(
        pixelWidth: 131,
        pixelHeight: 80,
        bezelInset: 12,
        screenContentInset: 8
    )
}

/// 玻璃反光高光强度的纯函数。
public enum LCDGlassHighlight {
    /// 归一化坐标 (u, v) ∈ [0,1]×[0,1] 处的高光强度，返回 0~1。
    ///
    /// 用沿左上到右下斜向轴的抛物线亮带近似液晶屏玻璃反光：峰值落在斜向
    /// 约 22% 处（偏左上），两端衰减到 0。纯算术、无三角/指数依赖，可复现。
    public static func intensity(u: Float, v: Float) -> Float {
        let diagonal = u * 0.55 + v * 0.45
        let center: Float = 0.22
        let halfWidth: Float = 0.30
        let distance = abs(diagonal - center) / halfWidth
        guard distance < 1 else { return 0 }
        let falloff = 1 - distance
        return falloff * falloff
    }
}
