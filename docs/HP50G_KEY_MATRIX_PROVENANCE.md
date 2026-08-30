# HP 50g 键盘矩阵来源

最后更新：2026-07-23

本文档固化 `Sources/Mac50gHost/HP50gKey.swift` 中 51 个键的来源和复核边界。矩阵的普通
按键由 8 个扫描行和 16-bit mask 表示，ON 键在宿主和内核中使用独立输入路径。

## 1. 历史输入

最初开发记录引用了 Eric Rechlin 的 Real Calcs KML Scripts for Emu48+ 3.0：

- HP Calculator Archive ID 6190：<https://www.hpcalc.org/details/6190>
- 包名 `realcalcsplus.zip`，页面记录作者 Eric Rechlin、版本 3.0 和文件日期
  2019-02-27。
- 使用过的文件名为 `skins/real50g-m.kml` 和 `skins/keyb4950.kmi`；该包未进入 Git
  或发布制品。
- 归档页面把该包标为“Source code: Not included”，当前仓库也没有足以为该包整体
  确认许可证的原始声明。因此它只作为历史追溯记录，不再作为当前矩阵的许可依据。

## 2. 可审计基线

当前 50 个普通矩阵键已逐项独立复核 Carl Reinke 的 Calypso 2K KML：

- 本地参考包 `skins/Calypso-50g-main.zip`，ZIP 注释记录提交
  `a36b6043ae837ae7d9f105bde17934f22339b4b4`，SHA-256 为
  `c2d2413587cba73c6295e80b9bac0ced79e57a37e27e898527335645fc7352cf`。
- `calypso2k.kml` 的 SHA-256 为
  `c54e11178d319c09b3030a0cdd4ff169850534ce626922231181113630ddf09f`；文件头声明
  Copyright 2019 Carl Reinke，GPL 第 2 版或任何后续版本。
- 同包 `LICENSE` 的 SHA-256 为
  `8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643`，内容为 GPL
  第 2 版全文。
- 包内 README 说明 Calypso 来自 GPL 发布的
  <https://github.com/dgis/emu48android>；本地包、KML、图片和 ROM 仍被 Git 忽略，
  不随 Mac50g 分发。

## 3. 差分方法与结论

验证时分别提取：

1. `HP50gKey.matrixBinding` 中所有 `(row, mask)`；
2. `calypso2k.kml` 中全部 `OutIn row mask`；
3. 将十六进制 mask 转为十进制后按 row、mask 排序并做集合差分。

结果为：Swift 中 50 个普通键与 Calypso 的 50 个普通 `OutIn` 完全一致；Calypso
额外的 `(0, 32768)` 是 ON 键。Mac50g 有意把 ON 表示为 `matrixBinding == nil`，并经
独立的 `setONKey`/wake 路径处理，因此不是矩阵缺项。

该复核只确认扫描坐标和值来源，不复制 Calypso 的图像、按钮坐标、文字、宏或 ROM。
未来修改任一 row/mask 时，必须重新运行集合差分，并在开发日志中记录新来源与结果。
