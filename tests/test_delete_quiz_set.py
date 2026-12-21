"""教材削除の保護を検査する（DB・認証情報・ネットワーク不要）。

SQL の構造と実行順を検査する。同時実行やDB上の権限検証の代わりにはならない。
"""
from pathlib import Path
import re
import unittest

from test_db_migrations import strip_comments


DB = Path(__file__).resolve().parents[1] / "db"


class DeleteQuizSetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = strip_comments(
            (DB / "2026-12-12_protect_quiz_attempts.sql").read_text(encoding="utf-8")
        )
        # 過去の定義でなく、適用順で最後に有効になる削除関数を検査する。
        definitions = []
        for path in sorted(DB.glob("*.sql")):
            definitions.extend(re.findall(
                r"create\s+or\s+replace\s+function\s+public\.delete_quiz_set\b"
                r".*?as\s+\$\$(.*?)\$\$;",
                strip_comments(path.read_text(encoding="utf-8")), re.I | re.S,
            ))
        cls.body = definitions[-1]

    def test_direct_delete_privilege_is_removed(self):
        self.assertRegex(self.sql, r"(?is)revoke\s+delete\s+on\s+table\s+public\.quiz_sets"
                         r"\s+from\s+public,\s*anon,\s*authenticated\s*;")

    def test_all_operations_policy_is_replaced_without_delete(self):
        self.assertIn('drop policy if exists "teacher manage" on public.quiz_sets;', self.sql)
        policies = re.findall(r"create policy[^;]+;", self.sql, re.I)
        self.assertEqual(len(policies), 2)
        self.assertTrue(any("for insert to authenticated" in p for p in policies))
        self.assertTrue(any("for update to authenticated" in p for p in policies))
        for policy in policies:
            self.assertNotRegex(policy, r"(?i)for\s+(all|delete)\b")
            self.assertIn("with check (app_hidden.is_teacher())", policy)
            if "for update" in policy:
                self.assertIn("using (app_hidden.is_teacher())", policy)

    def test_cascade_is_replaced_with_immediate_restrict(self):
        self.assertIn("drop constraint attempts_quiz_set_id_fkey;", self.sql)
        self.assertRegex(self.sql, r"(?is)add constraint attempts_quiz_set_id_fkey\s+"
                         r"foreign key \(quiz_set_id\) references public\.quiz_sets\(id\)"
                         r"\s+on delete restrict not deferrable\s*;")
        self.assertNotRegex(self.sql, r"(?i)on\s+delete\s+cascade")

    def test_permission_then_lock_then_count_then_delete(self):
        permission = self.body.index("if auth.uid() is null or not app_hidden.can('quiz.edit')")
        lock = re.search(r"select title into v_title from public\.quiz_sets\s+"
                         r"where id = p_quiz_set_id for update;", self.body)
        self.assertIsNotNone(lock, "KEY SHARE と競合する FOR UPDATE が必要")
        count = self.body.index("select count(*) into v_attempts from public.attempts")
        guard = self.body.index("if v_attempts > 0 then")
        delete = self.body.index("delete from public.quiz_sets where id = p_quiz_set_id;")
        self.assertLess(permission, lock.start())
        self.assertLess(lock.start(), count)
        self.assertLess(count, guard)
        self.assertLess(guard, delete)
        self.assertNotRegex(self.body, r"(?i)\b(commit|rollback)\s*;")
        self.assertIn("using errcode = '23503'", self.body[guard:delete])

    def test_missing_set_and_result_contract_are_preserved(self):
        self.assertIn("raise exception 'no such quiz set' using errcode = '22023'", self.body)
        self.assertIn("jsonb_build_object('ok', true, 'title', v_title, 'questions', v_questions)",
                      self.body)
        self.assertNotRegex(self.body, r"(?i)delete\s+from\s+public\.attempt")

    def test_rpc_is_available_only_to_authenticated_callers(self):
        self.assertIn("revoke all on function public.delete_quiz_set(uuid) from public;", self.sql)
        self.assertIn("revoke execute on function public.delete_quiz_set(uuid) from anon;", self.sql)
        self.assertIn("grant execute on function public.delete_quiz_set(uuid) to authenticated;", self.sql)
        self.assertIn("using errcode = '42501'", self.body)


if __name__ == "__main__":
    unittest.main(verbosity=2)
