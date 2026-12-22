#!/usr/bin/env python3
"""从已安装的 pnpm 工作区汇总调试包和发布包的离线许可。"""

import json
import os
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NOTICE = re.compile(
    r"(?:licen[cs]e|copying|notice|copyright(?:notice)?|authors|thirdpartynoticetext)"
    r"(?:[-_][\w-]+)?(?:\.(?:md|txt|rst))?", re.I
)


def read_notice(file):
    data = file.read_bytes()
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252")
    if not text.strip() or "\0" in text:
        raise ValueError(f"许可文件为空或并非文本：{file}")
    return text


def notices(package):
    # 保留包内嵌第三方源码的独立声明，不跟随 pnpm 链接重复收集其他包。
    result = {}
    for directory, children, files in os.walk(package):
        children[:] = [name for name in children if name != "node_modules"]
        for name in files:
            file = Path(directory) / name
            if NOTICE.fullmatch(name) and not file.is_symlink():
                result[file.relative_to(package).as_posix()] = read_notice(file)
    return result


def packages(tools, roots):
    # pnpm 的本地安装记录可能滞后。沿实际链接逐层取生产依赖，跳过残留包和开发工具。
    pending = [tools / root for root in roots]
    seen = set()
    dependencies = {}
    while pending:
        package = pending.pop()
        if package in seen:
            continue
        seen.add(package)
        relative = package.relative_to(tools)
        info = json.loads((package / "package.json").read_text(encoding="utf-8"))
        if "node_modules" in relative.parts:
            dependencies[package] = info
        required = set(info.get("dependencies", {}))
        if info["name"] == "@mac50g/web":
            # Tailwind 作为开发依赖编译，样式会进入前端产物。
            required.add("tailwindcss")
        optional = set(info.get("optionalDependencies", {}))
        peers = set(info.get("peerDependencies", {}))
        for name in required | optional | peers:
            # pnpm 的间接依赖通常链接在真实包目录的上层。查找到工作区根为止。
            for parent in (package, *package.parents):
                candidate = parent / "node_modules" / name
                if (candidate / "package.json").is_file():
                    pending.append(candidate.resolve(strict=True))
                    break
                if parent == tools:
                    if name in required and name not in optional:
                        raise ValueError(f"{info['name']} 缺少依赖 {name}")
                    break
    if not dependencies:
        raise ValueError(f"没有找到已安装的生产依赖：{roots}")
    return dependencies


def collect(tools, title, *roots):
    entries = {}
    apache = []
    for package, info in sorted(packages(tools, roots).items()):
        key = f"{info['name']}@{info['version']}"
        files = notices(package)
        if not any("/" not in name and name.lower().startswith(("license", "licence", "copying"))
                   for name in files):
            # provider-utils 的内嵌 ISC 只适用于转换器。主包按清单附上同仓库 AI SDK 声明。
            if (info["name"] != "@ai-sdk/provider-utils" or info.get("license") != "Apache-2.0"
                    or info.get("repository", {}).get("url") != "https://github.com/vercel/ai"):
                raise ValueError(f"{key} 缺少包级 LICENSE 或 COPYING，请核对依赖")
            sdk = tools / "packages/mac50g-agent/node_modules/ai"
            files["AI SDK 项目声明（ai/LICENSE）"] = read_notice(sdk / "LICENSE")
        if info["license"] == "Apache-2.0":
            apache.append(key)
        parts = [f"## {key}  [{info['license']}]"]
        parts.extend(f"— {name} —\n{text}" for name, text in sorted(files.items()))
        entries[key] = "\n\n".join(parts)
    heading = f"AI 助手{title}依赖许可（{len(entries)} 项）"
    # 有些 Apache 包只提供简短声明，全文可共用本组其他包随附的副本。
    if apache:
        full = next((key for key in sorted(apache) if "END OF TERMS AND CONDITIONS" in entries[key]), None)
        if not full:
            raise ValueError(f"{title}依赖缺少 Apache-2.0 许可全文")
        heading += f"\nApache-2.0 完整条款见 {full}。"
    return "\n\n".join([heading, *(entries[key] for key in sorted(entries))]) + "\n"


def install(tools, resources):
    frontend = collect(tools, "前端", "ai-assistant/web")
    backend = collect(tools, "后端", "packages/mac50g-agent", "packages/mac50g-mcp")
    directory = resources / "Licenses"
    directory.mkdir(parents=True, exist_ok=True)
    for name in ("COPYING", "NOTICE.md"):
        shutil.copyfile(ROOT / name, directory / name)
    shutil.copyfile(ROOT / "Packaging/FontLicenses.txt", directory / "FontLicenses.txt")
    (directory / "AI-frontend.txt").write_text(frontend, encoding="utf-8")
    (directory / "AI-backend.txt").write_text(backend, encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("用法：install_licenses.py <tools 路径> <应用 Contents/Resources 路径>")
    try:
        install(Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]))
    except (OSError, ValueError, KeyError) as error:
        sys.exit(f"安装许可失败：{error}")
