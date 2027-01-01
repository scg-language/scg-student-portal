# -*- coding: utf-8 -*-
"""「しけんの ひ」の日程と残り日数を、架空の試験と固定時刻で検査する。

  py -X utf8 tests/test_exam_rows.py
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest


INDEX = Path(__file__).resolve().parents[1] / "src" / "index.html"
NODE = shutil.which("node")


def exam_rows(now, *, for_me=True, class_name="A1"):
    """画面の初期化はせず、index.html の myClassHead と examRows を動かす。"""
    html = INDEX.read_text(encoding="utf-8")
    start = html.index("function myClassHead(")
    functions = html[start:html.index("function renderExams(", start)]
    script = """
        const [now, forMe, class_name] = JSON.parse(process.argv[1]);
        const Date = class extends globalThis.Date {
            constructor(...args) { super(...(args.length ? args : [now])); }
        };
        const api = {profile: {class_name}};
        const t = key => key;
        const window = {EXAM_DATES: {
            school_exams: [
                {date: "2028-03-01", test: "JLPT"},
                {date: "2028-02-27", test: "JPT"}
            ],
            school_tests: [
                {date: "2028-03-02", kind: "kanji", classes: ["A", "B"]},
                {date: "2028-02-29", kind: "kaiwa", classes: ["B"]},
                {date: "2028-02-28", kind: "chukan", classes: ["A"]}
            ]
        }};
    """ + functions + """
        console.log(JSON.stringify(examRows(forMe).map(e => [e.kind || e.test, e.left])));
    """
    result = subprocess.run(
        [NODE, "-e", script, json.dumps([now, for_me, class_name])],
        env={**os.environ, "TZ": "Asia/Tokyo"},
        capture_output=True, text=True, encoding="utf-8", timeout=20,
    )
    if result.returncode:
        raise AssertionError(result.stderr[:600])
    return json.loads(result.stdout)


@unittest.skipUnless(NODE, "node が無いので skip")
class ExamRowsTest(unittest.TestCase):
    def test_public_list_merges_all_classes_in_date_order(self):
        self.assertEqual(exam_rows("2028-02-28T23:59:59", for_me=False), [
            ["chukan", 0], ["kaiwa", 1], ["JLPT", 2], ["kanji", 3],
        ])

    def test_midnight_removes_yesterday_and_counts_from_leap_day(self):
        self.assertEqual(exam_rows("2028-02-29T00:00:00", for_me=False), [
            ["kaiwa", 0], ["JLPT", 1], ["kanji", 2],
        ])

    def test_personal_list_keeps_own_and_shared_tests(self):
        self.assertEqual(exam_rows("2028-02-28T12:00:00", class_name=" b2 "), [
            ["kaiwa", 1], ["JLPT", 2], ["kanji", 3],
        ])

    def test_missing_class_keeps_only_external_exams(self):
        self.assertEqual(exam_rows("2028-02-28T12:00:00", class_name=None), [["JLPT", 2]])

    def test_no_upcoming_exams(self):
        self.assertEqual(exam_rows("2028-03-03T00:00:00"), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
