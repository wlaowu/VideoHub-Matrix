"""Exercise the archive validator with disposable copies of the authoring template."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from decisions import read_topics
from review import resolved_topics

TEMPLATE = Path(__file__).resolve().parents[2] / "docs/10-讨论与决策/模板/决策记录.md"
BOARD = {
    "phases": [{"id": "00"}, {"id": "01"}],
    "lists": [{"id": "01-01"}],
    "modules": [{"id": "M01"}],
    "work": [{"id": "1.03"}],
    "cases": [{"id": "T01"}],
    "tasks": [{"id": "PM-20261228-004"}],
}


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.docs = Path(temp.name).resolve()
        self.folder = self.docs / "10-讨论与决策/2026/12月"
        self.folder.mkdir(parents=True)
        self.source = (TEMPLATE.read_text(encoding="utf-8")
                       .replace("DEC-编号", "DEC-001")
                       .replace("YYYY-MM-DD", "2026-12-28")
                       .replace("PM-YYYYMMDD-000", "PM-20261228-004")
                       .replace("../../07-开发任务/tasks.md", "../../../依据.md"))
        (self.docs / "依据.md").touch()
        self.write(self.source)

    def write(self, source, name="DEC-001-主题"):
        (self.folder / f"{name}.md").write_text(source, encoding="utf-8")

    def test_template_round_trip(self):
        result, = read_topics(self.docs, BOARD)
        self.assertEqual(result["status"], "讨论中")
        self.assertEqual(result["tasks"], ["PM-20261228-004"])
        self.assertEqual(result["sources"], [["任务台账", "../依据.md"]])

    def test_invalid_board_links_or_out_of_date_status(self):
        for old, new, reason in [
            ("PM-20261228-004", "PM-20261228-099", "PM 无效"),
            ("| 2026-12-28", "| 2026-12-27 | PM-20261228-004 | 讨论中 | 不完整\n| 2026-12-28", "格式异常"),
            ("| 模块 | —", "| 模块 | M99", "模块"),
            ("| 验收 | —", "| 验收 | T01 T01", "验收"),
            ("| 清单 | —", "| 清单 | 01-01", "所属阶段"),
            ("| 状态 | 讨论中", "| 状态 | 已确认", "最后一次记录"),
            ("| 后继 | —", "| 后继 | DEC-002", "后继与状态冲突"),
        ]:
            with self.subTest(case=new):
                self.write(self.source.replace(old, new))
                with self.assertRaisesRegex(ValueError, reason):
                    read_topics(self.docs, BOARD)

    def test_ambiguous_number(self):
        for key in ("DEC-000", "DEC-0001"):
            with self.subTest(key=key):
                self.write(self.source.replace("DEC-001", key), key + "-主题")
                with self.assertRaisesRegex(ValueError, "编号格式"):
                    read_topics(self.docs, BOARD)
                (self.folder / f"{key}-主题.md").unlink()

    def test_duplicate_id(self):
        self.write(self.source.replace(" · 主题", " · 另题"), "DEC-001-另题")
        with self.assertRaisesRegex(ValueError, "编号重复"):
            read_topics(self.docs, BOARD)

    def test_replacement_must_resolve_to_a_decision(self):
        old = self.source.replace("讨论中", "已取代").replace("| 后继 | —", "| 后继 | DEC-002")
        self.write(old)
        with self.assertRaisesRegex(ValueError, "后继不存在"):
            read_topics(self.docs, BOARD)
        new = self.source.replace("DEC-001", "DEC-002")
        self.write(new, "DEC-002-主题")
        with self.assertRaisesRegex(ValueError, "后继尚未确认"):
            read_topics(self.docs, BOARD)
        cycle = new.replace("讨论中", "已取代").replace("| 后继 | —", "| 后继 | DEC-001")
        self.write(cycle, "DEC-002-主题")
        with self.assertRaisesRegex(ValueError, "循环"):
            read_topics(self.docs, BOARD)
        self.write(new.replace("讨论中", "已确认"), "DEC-002-主题")
        self.assertEqual(read_topics(self.docs, BOARD)[0]["next"], "DEC-002")

    def test_evidence_and_drawing_pair(self):
        self.write(self.source.replace("依据.md", "图.svg"))
        with self.assertRaisesRegex(ValueError, "无效的本地依据"):
            read_topics(self.docs, BOARD)
        (self.docs / "图.svg").touch()
        with self.assertRaisesRegex(ValueError, "缺少源图或预览"):
            read_topics(self.docs, BOARD)


class ResolutionTests(unittest.TestCase):
    def test_only_confirmed_exact_references_count_once_in_their_batch(self):
        pages = [{"id": key, "href": key + "/index.html"} for key in ("first", "second")]
        proposals = [{"batch": p["id"], "id": "Q01"} for p in pages]
        url = "../second/index.html#decisions/Q01"
        topic = dict(id="DEC-009", status="已确认", sources=[("已裁决 Q01", url)])

        def results(*topics):
            return resolved_topics(topics, pages, proposals)

        self.assertEqual(results(topic), {"second/Q01": "DEC-009"})
        self.assertEqual(results(dict(topic, sources=[("仅引用", url)])), {})
        with self.assertRaisesRegex(ValueError, "重复裁决"):
            results(topic, dict(topic, id="DEC-010"))
        for change in [dict(status="待确认"), dict(sources=[("已裁决 Q02", url)]),
                       dict(sources=[("已裁决 Q01", url.replace("second", "other"))])]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                results(dict(topic, **change))


if __name__ == "__main__":
    unittest.main()
