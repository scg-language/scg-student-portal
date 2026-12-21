-- 教材削除による受験記録の消失を防ぐ（2026-12-12）
-- 前提: 2026-11-24_tighten_existing.sql まで適用済み。
-- 過去の SQL は変更せず、直接削除・連鎖削除・同時提出の穴だけを閉じる。
-- 適用前: py -X utf8 tests/test_db_migrations.py
--         py -X utf8 tests/test_delete_quiz_set.py
-- 適用前・適用後: tests/sql/protect_quiz_attempts_check.sql（最後に例外で止めて全部ロールバック）
-- ★tests/test_choices.py --live の片付けは delete_quiz_set に替えてある（直接 DELETE はもう通らない）

begin;

-- 通常の API ロールは削除 RPC だけを使う。登録・編集・閲覧は従来どおり。
revoke delete on table public.quiz_sets from public, anon, authenticated;
drop policy if exists "teacher manage" on public.quiz_sets;
create policy "teacher insert quiz sets" on public.quiz_sets
  for insert to authenticated
  with check (app_hidden.is_teacher());
create policy "teacher update quiz sets" on public.quiz_sets
  for update to authenticated
  using (app_hidden.is_teacher())
  with check (app_hidden.is_teacher());

-- RPC 以外の経路でも、教材の削除で受験記録を消せないようにする。
-- 同じトランザクションで張り替えるため、制約が無い状態は外部へ見せない。
alter table public.attempts drop constraint attempts_quiz_set_id_fkey;
alter table public.attempts add constraint attempts_quiz_set_id_fkey
  foreign key (quiz_set_id) references public.quiz_sets(id)
  on delete restrict not deferrable;

create or replace function public.delete_quiz_set(p_quiz_set_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text;
  v_attempts integer;
  v_questions integer;
begin
  if auth.uid() is null or not app_hidden.can('quiz.edit') then
    raise exception '問題を消せるのは、その権限を持つ人だけです' using errcode = '42501';
  end if;

  -- 受験記録の INSERT は外部キー検査でこの教材に KEY SHARE ロックを取る。
  -- UPDATE ロックを件数確認より先に取り、削除完了まで保持する。
  -- 提出が先なら確定を待ってから数え、削除が先なら提出側の外部キー検査が断る。
  -- NO KEY UPDATE では KEY SHARE を止められないため、必ず FOR UPDATE。
  select title into v_title from public.quiz_sets
    where id = p_quiz_set_id for update;
  if v_title is null then
    raise exception 'no such quiz set' using errcode = '22023';
  end if;

  select count(*) into v_attempts from public.attempts where quiz_set_id = p_quiz_set_id;
  if v_attempts > 0 then
    raise exception '受験記録が % 件あるので消せません（停止にしてください）', v_attempts
      using errcode = '23503';
  end if;

  select count(*) into v_questions from public.questions where quiz_set_id = p_quiz_set_id;
  delete from public.quiz_sets where id = p_quiz_set_id;

  return jsonb_build_object('ok', true, 'title', v_title, 'questions', v_questions);
end $$;

revoke all on function public.delete_quiz_set(uuid) from public;
revoke execute on function public.delete_quiz_set(uuid) from anon;
grant execute on function public.delete_quiz_set(uuid) to authenticated;

commit;

-- 適用後に別途確認すること（ダミーデータだけの検証DBで実施）:
-- ・直接 DELETE は拒否。権限ありの RPC は受験0件なら成功、1件以上なら拒否。
-- ・権限なしの RPC は拒否。登録・編集・公開と従来の戻り値は維持。
-- ・2接続で提出→削除／削除→提出を試す。前者は削除拒否、後者は提出拒否。
--   保存が成功した受験記録・回答が残ることも確認する。
-- ・特権ロールから教材を直接削除しても、受験記録があれば外部キーで拒否。
--
-- 巻き戻し（削除防止が元の弱い状態へ戻るため、実施は人が判断する）:
--   begin;
--   drop policy "teacher insert quiz sets" on public.quiz_sets;
--   drop policy "teacher update quiz sets" on public.quiz_sets;
--   create policy "teacher manage" on public.quiz_sets for all to authenticated
--     using (app_hidden.is_teacher()) with check (app_hidden.is_teacher());
--   grant delete on table public.quiz_sets to anon, authenticated;
--   alter table public.attempts drop constraint attempts_quiz_set_id_fkey;
--   alter table public.attempts add constraint attempts_quiz_set_id_fkey
--     foreign key (quiz_set_id) references public.quiz_sets(id) on delete cascade;
--   同じトランザクション内で 2026-11-24_tighten_existing.sql の
--   delete_quiz_set の CREATE OR REPLACE FUNCTION 文だけを実行する。
--   commit;
