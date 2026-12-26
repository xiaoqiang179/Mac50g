"""Test pnpm license collection in an isolated directory."""

import json
import tempfile
import unittest
from pathlib import Path

from install_licenses import collect


class LicenseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tools = Path(temp.name).resolve()

    def package(self, path, name, **fields):
        folder = self.tools / path
        folder.mkdir(parents=True)
        info = dict(name=name, version="1", license="MIT", **fields)
        (folder / "package.json").write_text(json.dumps(info), encoding="utf-8")
        (folder / "LICENSE").write_text(f"{name} notice", encoding="utf-8")
        return folder

    def test_follows_installed_links_without_cached_dependency_list(self):
        web = self.package("web", "@mac50g/web", dependencies={"a": "1"}, devDependencies={"tool": "1"})
        store = "node_modules/.pnpm/a@1/node_modules/"
        a = self.package(store + "a", "a", dependencies={"b": "1"}, optionalDependencies={"absent": "1"})
        self.package(store + "b", "b", peerDependencies={"a": "1"})
        self.package("web/node_modules/tool", "tool")
        self.package("web/node_modules/tailwindcss", "tailwindcss")
        (web / "node_modules/a").symlink_to(a)
        text = collect(self.tools, "frontend", "web")
        self.assertEqual(text.splitlines()[0], "AI assistant frontend dependency licenses (3 packages)")
        for name in ("a", "b", "tailwindcss"):
            self.assertEqual(text.count(f"## {name}@1 "), 1)
        self.assertNotIn("tool notice", text)

    def test_missing_dependency_or_package_license_fails(self):
        self.package("agent", "agent", dependencies={"lib": "1"})
        with self.assertRaisesRegex(ValueError, "is missing dependency lib"):
            collect(self.tools, "backend", "agent")
        lib = self.package("agent/node_modules/lib", "lib")
        (lib / "nested").mkdir()
        (lib / "LICENSE").rename(lib / "nested/LICENSE")
        with self.assertRaisesRegex(ValueError, "is missing a package-level"):
            collect(self.tools, "backend", "agent")


if __name__ == "__main__":
    unittest.main()
