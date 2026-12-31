export const repository = "https://github.com/xiaoqiang179/Mac50g";

// Keep download links, supported models and the New Calculator shortcut in sync with the same release.
const version = "0.4.0";
export const release = {
  tag: "v" + version,
  notes: repository + "/releases/tag/v" + version,
  dmg: repository + "/releases/download/v" + version + "/Mac50g-" + version + ".dmg",
};

export const zh = {
  language: "English", locale: "en",
  docs: repository + "/blob/main/README_ZH.md",
  build: repository + "/blob/main/README_ZH.md#从源码构建",
  nav: ["功能演示", "快速上手", "常见问题"],
  menu: "切换导航", home: "返回首页", light: "切换到浅色", dark: "切换到深色",
  title: "在 Mac 上，重遇经典 HP 计算器",
  intro: "用熟悉的 HP 50g 和 48GX 键盘计算、绘图，把结果留在纸带上。",
  download: "下载 Mac50g", guide: "使用指南", system: "macOS 13 及以上",
  fit: "适应窗口", close: "关闭", get: "获取 Mac50g",
  stable: "支持 HP 50g 和 HP 48GX。安装包不含 ROM，应用采用临时签名，尚未经过 Apple 公证。",
  notes: "发行说明", source: "从源码构建",
  preview: "从 v0.2.0 升级时，按 ⌘N 选择原 ROM，按提示导入旧存档，再按 ⌘S 保存。",
  views: "切换产品截图", workspace: "工作区", keyboard: "全键盘", expand: "放大截图", original: "查看原图",
  images: [
    "Mac50g 中文工作区，HP 50g 绘出曲线，左边纸带上印着公式和图形，右边是 AI 助手。",
    "HP 50g 计算器右侧展开了 QWERTY 全键盘和 RPL 速查表。",
    "HP 50g 单机窗口，点阵屏上显示正弦和余弦相乘的曲线。",
    "HP 48GX 的 49 键面板，按 2 ENTER 3 + 后，栈顶显示 5。",
  ],
  captions: ["HP 50g · 打印机与 AI 助手", "HP 50g · QWERTY 全键盘与 RPL 速查表", "HP 50g · 51 键，支持 ALG 与 RPN", "HP 48GX · 49 键，RPN 输入"],
  tour: "从函数到纸带", sectionLabel: "绘图步骤",
  tourIntro: "用 HP 50g 的 RPN 模式和弧度制，重现上面的曲线。",
  steps: [
    ["输入函数", "按住蓝色换挡键，按 F1 打开函数列表。选择 ADD，输入 sin(3x) × cos(x/2)，按 ENTER 确认。", "函数列表中的 Y1(X) 等于 SIN(3X) 乘以 COS(X/2)"],
    ["设置视窗", "按住蓝色换挡键，按 F2。横轴设为 −3.25 到 3.25，纵轴设为 −1.25 到 1.25。", "绘图窗口的横轴范围和纵轴范围"],
    ["绘制曲线", "按 DRAW，点阵屏会显示完整的波形。按 TRACE，可沿曲线逐点查看坐标。", "HP 50g 点阵屏上的函数图，底部有缩放和追踪菜单"],
    ["打印结果", "按 ⌘⇧P 展开 HP 82240B。回到主屏，将公式放到栈顶，用 PR1 打印。再执行 PICT RCL 和 PR1 打印图形。纸带可导出为 PNG 或 PDF。", "HP 82240B 打印的函数式和曲线"],
  ],
  startTitle: "第一笔计算", startIntro: "以 HP 50g 为例。",
  start: [
    ["安装应用", "打开 DMG，将 Mac50g 拖到“应用程序”。支持 Apple Silicon 和 Intel Mac。"],
    ["载入 ROM", "选择「文件 → 新建计算器…」，打开自己的 HP 50g 模拟器固件 rom.49g。"],
    ["试算 2¹⁰", "切换到 ALG 模式，依次按下这些键。屏幕会显示 1024。"],
  ],
  faqTitle: "常见问题",
  faqs: [
    ["安装包里有 ROM 吗？", "没有。请自备有权使用的 ROM。已验证 HP 50g 模拟器版 2.15 的 rom.49g 和 HP 48GX 修订版 R 的 gxrom-r。"],
    ["怎样使用截图里的界面？", "按 ⌘N 用 ROM 新建一台 HP 50g。选择「显示 → 显示QWERTY 键盘」即可输入字母和符号。用 ⌘⇧P 和 ⌘⇧A 分别开关打印机和助手。可拖动分隔线调整宽度。"],
    ["离线能用吗？", "计算、绘图和模拟打印都可以离线完成。AI 助手是可选功能，可操作 HP 50g 并读取屏幕和栈核对结果，需另装 Node.js 20 或更新版本，并配置模型服务和 API 密钥。"],
    ["怎样接着上次的计算？", "按 ⌘S 保存为 .mac50g 文件，按 ⌘O 重新打开。存档包含 ROM、内存和运行状态，请谨慎分享。纸带和外部存储卡需单独保管。"],
  ],
  back: "回到顶部", license: "开源许可",
};
