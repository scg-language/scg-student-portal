-- 職員（マスター・先生）にも「はじめのパスワードのまま」を知らせる（2026-12-03）
-- ※ エラーの文はマスター画面に出る＝ふつうの日本語で書く
--
-- ★決めたこと（2026-12-03 きあ）
--   ・常勤の先生にマスターのアカウントを配る（12/4）。ID は m001〜（m001＝きあ。デモだった m001 をきあ用にする）
--   ・職員のはじめのパスワード＝「scg＋ID」（例 scgm002）。紙に印刷して配る
--   ・はじめてログインしたら、決め直すまで先へ進ませない（学生と同じ）
--
-- 変えること：my_password_is_initial() の「学生だけ」を外す。
--   ・profiles.student_no は職員にも入っている（m001・t001 の形）。式は学生と同じ「scg＋student_no」
--   ・学生の判定は変わらない（同じ式・同じ列）
--   ・デモの t001 は、パスワードが scgt001 でない限り false のまま＝今までどおり
--   ・先生の画面（teacher.html）はこの関数を呼んでいない＝先生の動きは変わらない
--
-- 流したあと: tests/sql/staff_initial_password_check.sql（ロールバックで検査）
begin;

create or replace function public.my_password_is_initial()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_no   text;
  v_hash text;
begin
  if auth.uid() is null then return false; end if;
  -- 2026-12-03：職員も対象にした（前は role = 'student' だけ）
  select p.student_no into v_no from public.profiles p
   where p.id = auth.uid() and p.role in ('student', 'master', 'teacher');
  if v_no is null or btrim(v_no) = '' then return false; end if;
  select u.encrypted_password into v_hash from auth.users u where u.id = auth.uid();
  if v_hash is null or v_hash = '' then return false; end if;
  return extensions.crypt('scg' || lower(btrim(v_no)), v_hash) = v_hash;
end;
$$;

revoke all on function public.my_password_is_initial() from public;
revoke execute on function public.my_password_is_initial() from anon;
grant execute on function public.my_password_is_initial() to authenticated;

commit;

-- 巻き戻し（学生だけに戻す）:
--   db/2026-11-20_password_reset.sql の my_password_is_initial() の部分（create or replace ～ grant）を流し直す
