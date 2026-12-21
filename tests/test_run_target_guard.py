"""実施回の対象判定の回帰検査（SQLの構造のみ・DB/通信/認証情報不要）。"""
import re
import unittest
from pathlib import Path


DB = Path(__file__).resolve().parents[1] / "db"


def function_sql(path, name):
    sql = re.sub(r"--[^\n]*", "", path.read_text(encoding="utf-8"))
    match = re.search(
        rf"create\s+or\s+replace\s+function\s+{re.escape(name)}\s*\("
        r".*?\bas\s+\$\$(.*?)\$\$;",
        sql, re.I | re.S,
    )
    return match.group(0) if match else None


def latest_function(name):
    definitions = [
        (path, body) for path in sorted(DB.glob("*.sql"))
        if (body := function_sql(path, name)) is not None
    ]
    if not definitions:
        raise AssertionError(f"関数が見つからない: {name}")
    return definitions[-1]


def normalize(sql):
    return " ".join(sql.lower().split())


class RunTargetGuardTest(unittest.TestCase):
    def test_latest_guard_rejects_false_and_null(self):
        """IF NOT への逆戻りを検出する。NULL も拒否する IS NOT TRUE が必須。"""
        _, body = latest_function("app_hidden.assert_run_open")
        self.assertRegex(
            normalize(body),
            r"if \( \(coalesce\(array_length\(r\.class_names, 1\), 0\) = 0 "
            r"and coalesce\(array_length\(r\.student_ids, 1\), 0\) = 0\) "
            r"or auth\.uid\(\) = any \(r\.student_ids\) "
            r"or app_hidden\.my_class\(\) = any \(r\.class_names\) "
            r"\) is not true then "
            r"raise exception 'not a target of this run' using errcode = '42501';",
        )

    def test_only_target_rejection_changes(self):
        """対象の3条件・時間・取消・教材一致など、他の判定を変えない。"""
        original = function_sql(
            DB / "2026-09-10_four_layers.sql", "app_hidden.assert_run_open"
        )
        self.assertIsNotNone(original)
        expected = original.replace("if not (", "if (").replace(
            ") then\n    raise exception 'not a target of this run'",
            ") is not true then\n    raise exception 'not a target of this run'",
        )
        _, actual = latest_function("app_hidden.assert_run_open")
        self.assertEqual(normalize(actual), normalize(expected))
        self.assertNotEqual(normalize(actual), normalize(original))

    def test_submission_checks_target_before_writing(self):
        """現在の提出関数が、回答を記録する前に修正した共通判定を使う。"""
        _, body = latest_function("public.submit_attempt")
        body = normalize(body)
        guard = "perform app_hidden.assert_run_open(p_run_id, p_quiz_set_id);"
        self.assertIn("if p_run_id is not null then " + guard, body)
        self.assertLess(body.index(guard), body.index("insert into attempts"))

    def test_draft_checks_target_before_writing(self):
        """同じ判定を使う途中保存でも、書き込み前の検査を維持する。"""
        _, body = latest_function("public.save_draft")
        body = normalize(body)
        guard = "perform app_hidden.assert_run_open(p_run_id, p_quiz_set_id);"
        self.assertIn("if p_run_id is not null then " + guard, body)
        self.assertLess(body.index(guard), body.index("insert into public.attempt_drafts"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
