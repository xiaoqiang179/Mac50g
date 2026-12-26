"""Offline regression tests for Markdown in a checkout or a source archive."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

if __package__:
    from . import check_doc_links as checker
else:
    import check_doc_links as checker


class DocumentationLinkTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()

    def write(self, name, text=""):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def test_unicode_legacy_ids_and_duplicate_heading_collisions(self):
        self.write("README_ZH.md", """
[chapter](docs/guide.md?plain=1#5d--%E6%B5%8B%E8%AF%95)
<a href="docs/guide.md#原文库">Original</a> [old](docs/guide.md#old)
[one](docs/guide.md#read_stack) [two](docs/guide.md#read_stack-1)
[three](docs/guide.md#read_stack-2)
""")
        self.write("docs/guide.md", """
<a id="原文库"></a><a name='old'></a>
## 5D. — 测试！
## `read_stack`
## Read_stack-1
## [Read_stack](../README_ZH.md) ###
""")
        self.assertEqual(checker.check(self.root), (2, 7, 6, []))

    def test_images_reference_definitions_folders_and_external_links(self):
        self.write("docs/README.md", "# Index\n")
        self.write("assets/A (B).png")
        self.write("README.md", """
![icon](<assets/A (B).png> "caption") <img src="assets/A%20(B).png">
[folder](docs/) [title](docs/#index)
[reference]: assets/A%20(B).png "label"
[link](https://example.invalid/a#b) ![icon](//example.invalid/x) [email](mailto:x@example.invalid)
""")
        self.assertEqual(checker.check(self.root), (2, 5, 1, []))

    def test_examples_do_not_supply_links_or_anchors(self):
        self.write("README.md", """
`[ignore](missing)` ```literal ` <img src="absent">```
````md
```
# Hidden
![image](absent)
````
~~~html
<a id="hidden"></a>
~~~
[real](#hidden) [`label`](absent.md)
""")
        self.assertEqual(checker.check(self.root), (1, 2, 1, [
            "README.md:11: #hidden (missing fragment)",
            "README.md:11: absent.md (missing repository target)",
        ]))

    def test_missing_images_and_comments_keep_source_locations(self):
        self.write("README.md", """<!--
[unused](example.md)
-->
![missing](absent.png)
<img src="absent.jpg">
""")
        self.assertEqual(checker.check(self.root), (1, 2, 0, [
            "README.md:4: absent.png (missing repository target)",
            "README.md:5: absent.jpg (missing repository target)",
        ]))

    def test_archive_excludes_generated_sources_and_local_inputs(self):
        self.write("README.md", """
[archive](docs/archive/README.md) [reference](reference/satrun/manual.pdf)
[local](reference/private.pdf) [build](.build/image.png)
""")
        self.write("reference/satrun/manual.pdf")
        self.write("reference/private.pdf")
        self.write(".build/image.png")
        for folder in ("docs/archive", "reference/satrun", "node_modules", "vendor",
                       "tools/evals/runs", "tools/ai-assistant/knowledge-base/local", "dist"):
            self.write(folder + "/README.md", "[example](broken)")
        count, links, _, errors = checker.check(self.root)
        self.assertEqual((count, links, len(errors)), (1, 4, 2))
        self.assertIn("reference/private.pdf", errors[0])
        self.assertIn(".build/image.png", errors[1])

    def test_checkout_uses_tracked_paths_including_both_chapter_languages(self):
        self.write(".git")
        paths = ["tools/ai-assistant/skills/" + lang + "hp50g-ch01.md" for lang in ("", "en/")]
        for path in paths:
            self.write(Path(path).parent / "scratch.md", "[bad](missing)")
            self.write(path, "[outside](/tmp) [scratch](scratch.md)")
        tracked = ("\0".join(paths) + "\0").encode()
        with patch.object(checker.subprocess, "check_output", return_value=tracked):
            count, links, _, errors = checker.check(self.root)
        self.assertEqual((count, links, len(errors)), (2, 4, 4))


if __name__ == "__main__":
    unittest.main()
