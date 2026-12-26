"""Exercise English copy checks with localized data on both sides of the boundary."""
import tempfile
import unittest
from pathlib import Path

if __package__:
    from . import check_language as checker
else:
    import check_language as checker


class LanguageTests(unittest.TestCase):
    def issues(self, name, text):
        path = Path(name)
        scan = checker.documentation if path.suffix == ".md" else checker.source_issues
        return list(scan(path, text))

    def test_examples_and_legacy_anchors_are_preserved(self):
        source = """# English
<a id="旧标题"></a>
<a href="README_ZH.md">简体中文</a>
An original request was “打印一次”. A label can be `[空]`.
~~~text
历史记录
~~~
### 中文标题
"""
        self.assertEqual(self.issues("docs/notes.md", source), [(8, "engineering prose")])
        self.assertFalse(self.issues("README_ZH.md", source))
        self.assertFalse(self.issues("tools/ai-assistant/skills/hp50g-ch01-sample.md", source))
        self.assertTrue(self.issues("tools/ai-assistant/skills/en/hp50g-ch01-sample.md", source))

    def test_comments_do_not_match_literals_urls_or_input_data(self):
        for name, text in [
            ("host.swift", 'let raw = "https://example.test/日志" // 说明'),
            ("core.c", '/* English\n中文 */'),
            ("view.vue", '<!-- 中文 -->'),
            ("agent.ts", "const value = '中文' // 中文"),
            ("check.py", 'x = "# 读数"  # 注释'),
            ("build.sh", 'value="# 原文"  # 注释'),
            ("test/app.test.ts", '// 中文'),
        ]:
            with self.subTest(path=name):
                self.assertEqual([kind for _, kind in self.issues(name, text)], ["source comment"])
        self.assertFalse(self.issues("host.swift", 'let s = "https://example.test/日志"'))
        self.assertFalse(self.issues("test/data.swift", '#expect(value == "[空]")'))
        self.assertFalse(self.issues("test/input.py", 'sample = """\n# 中文\n"""'))

    def test_diagnostics_and_test_titles_leave_simulated_failures_alone(self):
        for name, text in [
            ("launch.sh", 'echo "启动失败"'),
            ("app.ts", "throw new Error(\n'失败')"),
            ("cli.py", 'parser.add_argument("--db", help="查找")'),
            ("server.mjs", "console.warn('异常')"),
            ("menu.swift", 'logger.error("失败")'),
            ("probe.c", 'fprintf(stderr, "失败")'),
        ]:
            with self.subTest(path=name):
                self.assertEqual([kind for _, kind in self.issues(name, text)], ["developer diagnostic"])
        self.assertEqual(self.issues("mock.test.ts", "test('中文', cb)"), [(1, "test name")])
        self.assertEqual(self.issues("test_x.py", "def test_标题(): pass"), [(1, "test name")])
        self.assertFalse(self.issues("mock.test.ts", "test('error', () => { throw Error('离线') })"))
        self.assertFalse(self.issues("test_x.py", 'sample = "test(\'中文\', cb)"'))

    def test_localized_resources_are_distinct_from_prompts_and_tool_help(self):
        for name in ["tools/packages/mac50g-agent/src/system-prompt.ts",
                     "tools/packages/mac50g-agent/src/sequence/review.ts",
                     "tools/packages/mac50g-agent/src/locales/en.ts",
                     "tools/ai-assistant/web/src/locales/en.ts",
                     "Resources/en.lproj/Localizable.strings"]:
            with self.subTest(path=name):
                self.assertTrue(self.issues(name, 'const value = "中文"'))
        self.assertFalse(self.issues("Resources/zh-Hans.lproj/Localizable.strings", '"app" = "中文";'))
        self.assertFalse(self.issues("Resources/en.lproj/Settings.strings",
                                     '"language.simplifiedChinese" = "简体中文";'))
        tool = "tools/packages/mac50g-mcp/src/tools.ts"
        self.assertFalse(self.issues(tool, 'const text = "Keep [空] and [未识别]";'))
        self.assertTrue(self.issues(tool, 'const text = "保留 [空]";'))

    def test_new_model_modules_are_checked_without_rejecting_inputs_or_display_markers(self):
        agent = "tools/packages/mac50g-agent/src/"
        mcp = "tools/packages/mac50g-mcp/src/"
        for name in (agent + "sequence/new-step.ts", agent + "prompts/answer.ts",
                     agent + "locales/review-en.ts", mcp + "new-tool.ts"):
            with self.subTest(path=name):
                self.assertTrue(self.issues(name, 'const instruction = "请确认输出"'))
        for name in ("assistant.ts", "clear-stack.ts", "manual-search.ts",
                     "locales/sequence-zh-Hans.ts", "sequence/new-step.test.ts"):
            self.assertFalse(self.issues(agent + name, 'const input = "继续上次任务"'))
        self.assertTrue(self.issues(agent + "assistant.ts", 'throw Error("无法启动")'))
        self.assertFalse(self.issues(agent + "checkpoint.ts", r"const marker = /^\[未识别\]$/"))
        self.assertFalse(self.issues(agent + "sequence/display.ts", 'const empty = "[空]"'))
        self.assertTrue(self.issues(agent + "sequence/display.ts", 'const empty = "标记为[空]"'))

    def test_source_archive_excludes_historical_and_generated_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for file in ("docs/archive/notes.md", "reference/satrun/orig.c", "tools/node_modules/lib/a.js",
                         "tools/vendor/lib.c", "docs/DEVELOPMENT_LOG.md"):
                path = root / file
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("// 原文", encoding="utf-8")
            count, errors = checker.check(root)
            self.assertEqual(count, 1)
            self.assertEqual(errors, ["docs/DEVELOPMENT_LOG.md:1: use English for engineering prose"])


if __name__ == "__main__":
    unittest.main()
