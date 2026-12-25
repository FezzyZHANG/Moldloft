import re
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit


class DocumentationTests(unittest.TestCase):
    def test_local_markdown_links_resolve(self):
        root = Path(__file__).resolve().parents[1]
        for source in (root / "DESIGN.md", *root.glob("README*.md"), *root.glob("docs/*.md")):
            for href in re.findall(r"\]\(([^)\s]+)\)", source.read_text(encoding="utf-8")):
                url = urlsplit(href)
                if url.scheme or url.netloc or not url.path.endswith(".md"):
                    continue
                with self.subTest(source=str(source.relative_to(root)), href=href):
                    self.assertTrue((source.parent / unquote(url.path)).is_file())


if __name__ == "__main__":
    unittest.main()
