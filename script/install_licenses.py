#!/usr/bin/env python3
"""Collect offline license notices from the installed pnpm workspace for debug and release bundles."""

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
        raise ValueError(f"License file is empty or not text: {file}")
    return text


def notices(package):
    # Keep notices for vendored sources. Following pnpm links here would collect other packages twice.
    result = {}
    for directory, children, files in os.walk(package):
        children[:] = [name for name in children if name != "node_modules"]
        for name in files:
            file = Path(directory) / name
            if NOTICE.fullmatch(name) and not file.is_symlink():
                result[file.relative_to(package).as_posix()] = read_notice(file)
    return result


def packages(tools, roots):
    # pnpm metadata can be stale. Follow installed production links to exclude unused packages and development tools.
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
            # Tailwind is a development dependency, but its styles ship in the web bundle.
            required.add("tailwindcss")
        optional = set(info.get("optionalDependencies", {}))
        peers = set(info.get("peerDependencies", {}))
        for name in required | optional | peers:
            # pnpm often links transitive dependencies above the real package directory. Stop at the workspace root.
            for parent in (package, *package.parents):
                candidate = parent / "node_modules" / name
                if (candidate / "package.json").is_file():
                    pending.append(candidate.resolve(strict=True))
                    break
                if parent == tools:
                    if name in required and name not in optional:
                        raise ValueError(f"{info['name']} is missing dependency {name}")
                    break
    if not dependencies:
        raise ValueError(f"No installed production dependencies found for {roots}")
    return dependencies


def collect(tools, title, *roots):
    entries = {}
    apache = []
    for package, info in sorted(packages(tools, roots).items()):
        key = f"{info['name']}@{info['version']}"
        files = notices(package)
        if not any("/" not in name and name.lower().startswith(("license", "licence", "copying"))
                   for name in files):
            # The embedded ISC license covers only the converter. Use the AI SDK notice for the package after checking its metadata.
            if (info["name"] != "@ai-sdk/provider-utils" or info.get("license") != "Apache-2.0"
                    or info.get("repository", {}).get("url") != "https://github.com/vercel/ai"):
                raise ValueError(f"{key} is missing a package-level LICENSE or COPYING file. Check the installed dependency.")
            sdk = tools / "packages/mac50g-agent/node_modules/ai"
            files["AI SDK project notice (ai/LICENSE)"] = read_notice(sdk / "LICENSE")
        if info["license"] == "Apache-2.0":
            apache.append(key)
        parts = [f"## {key}  [{info['license']}]"]
        parts.extend(f"— {name} —\n{text}" for name, text in sorted(files.items()))
        entries[key] = "\n\n".join(parts)
    heading = f"AI assistant {title} dependency licenses ({len(entries)} packages)"
    # For abbreviated Apache notices, point to a full copy in the same group.
    if apache:
        full = next((key for key in sorted(apache) if "END OF TERMS AND CONDITIONS" in entries[key]), None)
        if not full:
            raise ValueError(f"No complete Apache-2.0 license text found in the {title} dependencies")
        heading += f"\nSee {full} for the full Apache-2.0 terms."
    return "\n\n".join([heading, *(entries[key] for key in sorted(entries))]) + "\n"


def install(tools, resources):
    frontend = collect(tools, "frontend", "ai-assistant/web")
    backend = collect(tools, "backend", "packages/mac50g-agent", "packages/mac50g-mcp")
    directory = resources / "Licenses"
    directory.mkdir(parents=True, exist_ok=True)
    for name in ("COPYING", "NOTICE.md"):
        shutil.copyfile(ROOT / name, directory / name)
    shutil.copyfile(ROOT / "Packaging/FontLicenses.txt", directory / "FontLicenses.txt")
    (directory / "AI-frontend.txt").write_text(frontend, encoding="utf-8")
    (directory / "AI-backend.txt").write_text(backend, encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: install_licenses.py <tools-path> <app-contents-resources-path>")
    try:
        install(Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]))
    except (OSError, ValueError, KeyError) as error:
        sys.exit(f"Failed to install license notices: {error}")
