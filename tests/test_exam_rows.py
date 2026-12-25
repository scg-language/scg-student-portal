#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""学生の試験一覧。日付の切り替わりとクラスごとの出し分けをダミー日程で確かめる。"""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

INDEX = Path(__file__).resolve().parent.parent / "src" / "index.html"
NODE = shutil.which("node")


def exam_rows(now, *, for_me=False, class_name=None):
    """画面の初期化は実行せず、index.html の一覧作成部分だけを node で動かす。"""
    html = INDEX.read_text(encoding="utf-8")
    start = html.index("function myClassHead(")
    end = html.index("function renderExams(", start)
    script = """
        process.env.TZ = "Asia/Tokyo";
        const [now, forMe, className] = JSON.parse(process.argv[1]);
        const Date = class extends globalThis.Date {
            constructor(...args) { super(...(args.length ? args : [now])); }
        };
        const api = {profile: {class_name: className}};
        const t = key => key;
        const window = {EXAM_DATES: {
            school_exams: [
                {date: "2028-03-02", test: "JPT"},
                {date: "2028-02-27", test: "JLPT"}
            ],
            school_tests: [
                {date: "2028-03-01", kind: "kanji", classes: ["A", "B"]},
                {date: "2028-02-29", kind: "kaiwa", classes: ["B"]},
                {date: "2028-02-28", kind: "chukan", classes: ["A"]}
            ]
        }};
    """ + html[start:end] + """
        console.log(JSON.stringify(examRows(forMe).map(e => [e.kind || e.test, e.left])));
    """
    args = json.dumps([now, for_me, class_name])
    p = subprocess.run([NODE, "-e", script, args], capture_output=True, text=True,
                       encoding="utf-8", timeout=60)
    if p.returncode != 0:
        raise AssertionError(f"node が失敗した: {p.stderr[:400]}")
    return json.loads(p.stdout)


@unittest.skipUnless(NODE, "node が無いので skip")
class ExamRowsTest(unittest.TestCase):
    def test_public_list_before_midnight(self):
        """教室の投影ではログイン中でも全クラス分と外部試験を日付順に出す。"""
        self.assertEqual(exam_rows("2028-02-28T23:59:59+09:00", class_name="A1"),
                         [["chukan", 0], ["kaiwa", 1], ["kanji", 2], ["JPT", 3]])

    def test_midnight_on_leap_day(self):
        """日本時間の0時に前日分だけが消え、3月1日は「明日」になる。"""
        self.assertEqual(exam_rows("2028-02-29T00:00:00+09:00"),
                         [["kaiwa", 0], ["kanji", 1], ["JPT", 2]])

    def test_my_class_and_shared_tests(self):
        self.assertEqual(exam_rows("2028-02-28T12:00:00+09:00", for_me=True, class_name=" b12 "),
                         [["kaiwa", 1], ["kanji", 2], ["JPT", 3]])

    def test_no_class_keeps_only_external_exams(self):
        self.assertEqual(exam_rows("2028-02-28T12:00:00+09:00", for_me=True),
                         [["JPT", 3]])


if __name__ == "__main__":
    unittest.main(verbosity=2)
