"""Catch Chinese prose in English-only surfaces without rejecting localized data."""
import io
import re
import sys
import tokenize
from pathlib import Path

if __package__:
    from .check_doc_links import CODE, ORIGINALS, ROOT, active_document, repository_files
else:
    from check_doc_links import CODE, ORIGINALS, ROOT, active_document, repository_files

HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\U00020000-\U000323af]")
CODE_FILES = {".c", ".cpp", ".h", ".hpp", ".m", ".mm", ".swift", ".java", ".js", ".jsx",
              ".mjs", ".ts", ".tsx", ".vue", ".css", ".html", ".py", ".sh", ".yaml", ".yml", ".strings"}
AGENT = Path("tools/packages/mac50g-agent/src")
# The MCP description quotes the two exact soft-key markers returned by the bridge.
SOFT_KEYS = re.compile(r"\[(?:空|未识别)\]")
MODELS = {"context.ts", "history.ts", "system-prompt.ts", "run-steps.ts", "handbook-content.ts",
          "sequence/dialogue.ts", "sequence/input.ts", "sequence/loop.ts", "sequence/review.ts"}
DIAGNOSTIC = re.compile(
    r"\b(?:(?:console|logger|log)\.(?:log|warn|warning|info|error|debug|critical)|"
    r"print|printf|fprintf|puts|perror|NSLog|os_log|fatalError|assertionFailure|preconditionFailure|"
    r"\w*Error|SystemExit|(?:process\.)?stderr\.write|(?:parser\.)?add_argument)\s*\("
    r"|\b(?:echo|printf)\s+|\b(?:help|usage|description)\s*=\s*"
)
TEST_NAME = re.compile(r"""(?:\b(?:it|describe|test)(?:\.(?:only|skip))?|@(?:Suite|Test))\s*\(\s*(['"`])(.*?)\1""")
# Match a string before searching it for comment markers, including URLs and raw test inputs.
TOKENS = re.compile(r'''(?P<string>"""[\s\S]*?"""|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\n\\])*"|'''
                    r"""'(?:\\.|[^'\n\\])*')|(?P<comment>//[^\n]*|/\*[\s\S]*?\*/|<!--[\s\S]*?-->)""")
HASH_TOKENS = re.compile(r""""(?:\\.|[^"\n\\])*"|'[^'\n]*'|(?P<comment>(?<!\S)#[^\n]*)""")


def documentation(path, source):
    if path == Path("README_ZH.md") or (
        path.parent == Path("tools/ai-assistant/skills") and re.fullmatch(r"hp50g-ch\d\d-.+\.md", path.name)
    ):
        return
    fence = None
    for n, line in enumerate(source.splitlines(), 1):
        if fence:
            if re.fullmatch(r" {0,3}" + fence + r"\s*", line):
                fence = None
            continue
        opening = re.match(r" {0,3}(`{3,}|~{3,})", line)
        if opening:
            marker = opening[1]
            fence = marker[0] + "{%d,}" % len(marker)
            continue
        if not HAN.search(line):
            continue
        # Preserve literal queries in evidence, old heading IDs, and the language switch.
        prose = CODE.sub("", line)
        prose = re.sub(r'<a (?:id|name)="[^"]+"></a>|\]\([^)]+\)|“[^”]+”', "", prose)
        prose = prose.replace('<a href="README_ZH.md">简体中文</a>', "")
        if HAN.search(prose):
            yield n, "engineering prose"


def english_only(path):
    if path.is_relative_to(AGENT):
        name = path.relative_to(AGENT).as_posix()
        return name in MODELS or name in {"locales/en.ts", "locales/sequence-en.ts"}
    return (path == Path("tools/packages/mac50g-mcp/src/tools.ts") or
            path == Path("tools/ai-assistant/web/src/locales/en.ts") or
            ("en.lproj" in path.parts and path.suffix == ".strings"))


def comments(path, source):
    if path.suffix == ".py":
        for token in tokenize.generate_tokens(io.StringIO(source).readline):
            if token.type == tokenize.COMMENT:
                yield token.start[0], token.string
        return
    pattern = HASH_TOKENS if path.suffix in {".sh", ".yaml", ".yml"} else TOKENS
    for token in pattern.finditer(source):
        comment = token["comment"]
        if not comment or not HAN.search(comment):
            continue
        first = 1 + source.count("\n", 0, token.start())
        for i, line in enumerate(comment.splitlines()):
            yield first + i, line


def source_issues(path, source):
    for n, comment in comments(path, source):
        if HAN.search(comment):
            yield n, "source comment"
    strict = english_only(path)
    tests = (any(part.lower() in {"test", "tests", "native-tests"} for part in path.parts) or
             path.name.startswith("test_") or
             any(token in path.name for token in (".test.", ".smoke.")))
    lines = source.splitlines()
    for n, line in enumerate(lines, 1):
        if not HAN.search(line):
            continue
        if strict:
            if path.name == "tools.ts":
                line = SOFT_KEYS.sub("", line)
            # The language menu lists each language by its own name.
            if path.name == "Settings.strings" and line.strip() == '"language.simplifiedChinese" = "简体中文";':
                continue
            if HAN.search(line):
                yield n, "English resource, model instruction or tool definition"
        elif ((path.suffix in {".ts", ".tsx", ".js", ".jsx", ".mjs", ".swift"} and
               any(HAN.search(match[2]) for match in TEST_NAME.finditer(line))) or
              (path.suffix == ".py" and re.match(r"\s*(?:async )?def test_\w+", line) and
               HAN.search(line.split("(", 1)[0]))):
            yield n, "test name"
        elif not tests:
            # Deliberate foreign errors from mocked providers and devices are regression data.
            if n > 1 and lines[n - 2].rstrip().endswith("("):
                line = lines[n - 2] + line
            for match in DIAGNOSTIC.finditer(line):
                if HAN.search(line[match.end():].split(")", 1)[0]):
                    yield n, "developer diagnostic"
                    break


def check(root):
    checked = 0
    issues = []
    for path in sorted(repository_files(root)):
        if (path.parts[:2] in {("docs", "archive"), ("reference", "satrun")} or
                any(part.lower() in ORIGINALS for part in path.parts) or (root / path).is_symlink()):
            continue
        if active_document(path):
            scan = documentation
        elif path.suffix in CODE_FILES and path.name != "pnpm-lock.yaml":
            scan = source_issues
        else:
            continue
        checked += 1
        source = (root / path).read_text(encoding="utf-8")
        if HAN.search(source):
            for line, kind in scan(path, source):
                issues.append(f"{path}:{line}: use English for {kind}")
    return checked, issues


if __name__ == "__main__":
    count, errors = check(ROOT)
    for error in errors:
        print(error, file=sys.stderr)
    print(f"Checked language boundaries in {count} files. Found {len(errors)} errors.")
    sys.exit(bool(errors))
