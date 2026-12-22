# Mac50g 产品页

官网使用 React、Vite、Tailwind CSS、Base UI 和 Motion。简体中文和英文各有一个静态入口，语言以 URL 为准。构建时使用相对路径，字体与图片随站点一起发布。无需启动模拟器或连接模型服务。

## 本地预览

在仓库根目录执行以下命令。发布工作流使用 Node.js 24 和 npm。

```sh
cd website
npm ci
npm run build
npm test
npm run preview -- --host 127.0.0.1 --port 4173 --base /Mac50g/
```

- [中文预览](http://127.0.0.1:4173/Mac50g/)
- [英文预览](http://127.0.0.1:4173/Mac50g/en/)

日常修改可在 `website/` 运行 `npm run dev`。静态测试检查 `dist/`，修改后先重新构建。

## 发布

1. 将官网和 [发布工作流](../.github/workflows/pages.yml) 推送到仓库默认分支。
2. 首次使用时，在仓库 **Settings → Pages → Build and deployment** 将 **Source** 设为 **GitHub Actions**。
3. 在 **Actions → 发布 Mac50g 官网 → Run workflow** 选定待发布分支，手动启动。构建与测试通过后，工作流只上传 `website/dist/`。
4. 打开部署任务给出的地址，分别访问项目根路径和 `en/`，刷新后核对主图、下载链接和手机导航。后续更新重复第 3 步即可。

[GitHub Pages 自定义工作流说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## 维护

- [中文内容与发布版本](src/copy.js) 和 [英文内容](src/english.js) 共用同一组图和下载信息。发布新版本时，按 GitHub Release 核对版本、安装包文件名、签名状态、机型范围和首次导入步骤。
- [界面资源](src/media/) 来自 Mac50g。更新截图时保持中英文窗口尺寸、绘图范围与纸带一致。当前产品图使用 HP 50g 的 RPN 模式和弧度制，函数是 `SIN(3*X)*COS(X/2)`，横轴范围为 ±3.25，纵轴范围为 ±1.25。纸带特写依赖左栏宽度，改布局后需复核裁切。
- [视觉验收记录](design-qa.md) 和网页预览图在网站源码目录中保留，发布包只含页面、静态资源和依赖许可。
