-- =====================================================================
-- 学籍番号に9桁を足す（2025年度の入学生＝いまの2年生の発行のため）        2026-12-23
--
-- ■ なぜ
--   2025年度の入学生の学籍番号は 25-0401999 の形で、ハイフンを取ると9桁になる。
--   いまの決まり（7桁だけ）では、発行のときに全員「形式がおかしい」で断られる。
--   2026年度からの番号は7桁（2604999）。両方を通す。8桁・6桁・文字は、今までどおり通さない
--
-- ■ このファイルでやること
--   app_hidden.normalize_student_no() の桁の判定だけを「7桁」→「7桁か9桁」に替える。
--   表・ほかの関数・権限には触らない。使っているのは発行の2つ（issue_precheck / issue_attach_profile）だけ
--   ＝流しても、いまいる学生・職員の動きは何も変わらない
--
-- ■ 順番：この SQL を流す → 画面を公開する（画面が先だと、確認では「新しく作る」に入り、発行で断られる）
--   Edge Function（issue-accounts）は直さない。番号の形を見ていないので、置き直しも要らない
--
-- 流す前: py -X utf8 -m unittest discover -s tests -p "test_db_migrations.py"
-- 流したあと: tests/sql/student_no_9digits_check.sql（読むだけ・何も書かない）
-- 巻き戻し: 下の正規表現を '^[0-9]{7}$' に戻して流し直す（発行済みの9桁のアカウントは、そのまま使える）
-- =====================================================================

begin;

create or replace function app_hidden.normalize_student_no(p_raw text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when s ~ '^([0-9]{7}|[0-9]{9})$' then s else null end
    from (select regexp_replace(translate(coalesce(p_raw, ''), '０１２３４５６７８９', '0123456789'),
                                '[-‐‑–—―ー－−\s　]', '', 'g') as s) x
$$;

revoke all     on function app_hidden.normalize_student_no(text) from public, anon, service_role;
grant  execute on function app_hidden.normalize_student_no(text) to authenticated;

commit;
