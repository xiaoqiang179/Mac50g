#!/usr/bin/env python3
"""Check local links in Mac50g Markdown without fetching external resources."""

import html
import os
import re
import subprocess
import sys
import unicodedata
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SCRATCH = {".git", ".codegraph", ".build", ".swiftpm", ".vscode", "DerivedData", "dist", "build",
           "node_modules", "__pycache__", "runs", "emu48", "skins", "sd", "LearningModules"}
ORIGINALS = {"vendor", "thirdparty", "third-party", "third_party", "generated"}
CODE = re.compile(r"(?<![\\`])(`+)(?!`)(.+?)(?<!`)\1(?!`)")
# Inline links and images, plus destinations defined by reference labels.
LINK = re.compile(
    r"(?<!\\)\[([^\]\n]*)\](?:\(\s*|:\s+)"
    r"(?:<([^>]+)>|((?:[^\s()\\]|\\.|\([^()]*\))+))(?=[\s)]|$)"
)
ATTRIBUTE = re.compile(r"""\b(href|src|id|name)\s*=\s*["']([^"']+)["']""", re.I)


def repository_files(root):
    if (root / ".git").exists():
        # The index provides the exact spelling even on case-insensitive volumes.
        names = subprocess.check_output(["git", "ls-files", "-z"], cwd=root)
        return {Path(os.fsdecode(name)) for name in names.split(b"\0") if name}

    # Source archives have no index. Prune local inputs before walking subtrees.
    files = set()
    for folder, dirs, names in os.walk(root):
        base = Path(folder).relative_to(root)
        dirs[:] = [d for d in dirs if d not in SCRATCH and
                   base / d != Path("tools/ai-assistant/knowledge-base/local")]
        files.update(base / n for n in names if not (base == Path("reference") and n.endswith(".pdf")))
    return files


def active_document(path):
    if path.suffix.lower() != ".md" or path.parts[:2] in {("docs", "archive"), ("reference", "satrun")}:
        return False
    return not any(d in SCRATCH or d.lower() in ORIGINALS for d in path.parts)


def slug(title):
    title = LINK.sub(r"\1", title)
    title = html.unescape(re.sub(r"<[^>]*>", "", title)).lower()
    return "".join(c for c in title if c in " _-" or
                   unicodedata.category(c)[0] in "LMN").replace(" ", "-")


def parse(text):
    headings, anchors, links = set(), set(), []
    fence = None
    # Keep diagnostic line numbers stable across commented-out links.
    text = re.sub(r"<!--.*?-->", lambda m: "\n" * m[0].count("\n"), text, flags=re.S)
    for number, line in enumerate(text.splitlines(), 1):
        if fence:
            if re.fullmatch(r" {0,3}" + fence + r"\s*", line):
                fence = None
            continue
        opening = re.match(r" {0,3}(`{3,}|~{3,})", line)
        if opening:
            marker = opening[1]
            fence = marker[0] + "{%d,}" % len(marker)
            continue

        heading = re.match(r" {0,3}#{1,6}\s+(.+?)\s*$", line)
        if heading:
            base = slug(re.sub(r"\s+#+$", "", heading[1]))
            name, suffix = base, 0
            while name in headings:
                suffix += 1
                name = f"{base}-{suffix}"
            headings.add(name)

        visible = CODE.sub("", line)
        for match in LINK.finditer(visible):
            destination = match[2] or match[3]
            links.append((number, re.sub(r"\\([()])", r"\1", destination)))
        for tag in re.findall(r"<(?:a|img)\s+([^>]*)>", visible, re.I):
            for attr, value in ATTRIBUTE.findall(tag):
                if attr.lower() in ("name", "id"):
                    anchors.add(html.unescape(value))
                else:
                    links.append((number, value))
    return headings | anchors, links


def check(root):
    root = root.resolve()
    files = {p for p in repository_files(root) if (root / p).resolve() == root / p
             and (root / p).is_file()}
    folders = {parent for path in files for parent in path.parents}
    sources = sorted(filter(active_document, files))

    @lru_cache(None)
    def document(path):
        return parse((root / path).read_text(encoding="utf-8"))

    errors = []
    links = fragments = 0
    for source in sources:
        for line, raw in document(source)[1]:
            url = urlsplit(html.unescape(raw))
            if url.scheme or url.netloc:
                continue
            links += 1
            target = source
            if url.path:
                target = Path(os.path.normpath(source.parent / unquote(url.path)))
            location = f"{source}:{line}: {raw}"
            if target not in files and target not in folders:
                errors.append(f"{location} (missing repository target)")
                continue
            if target in folders:
                target /= "README.md"
            if url.fragment and target.suffix.lower() == ".md":
                fragments += 1
                if target not in files or unquote(url.fragment) not in document(target)[0]:
                    errors.append(f"{location} (missing fragment)")
    return len(sources), links, fragments, errors


if __name__ == "__main__":
    documents, links, fragments, errors = check(ROOT)
    for error in errors:
        print(error, file=sys.stderr)
    print(f"Checked {documents} documents, {links} local links and {fragments} fragments. "
          f"Found {len(errors)} errors.")
    sys.exit(bool(errors))
