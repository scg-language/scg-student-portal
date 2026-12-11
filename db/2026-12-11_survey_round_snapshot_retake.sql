-- アンケートの回の「設問の写し」を、回答が0件の間だけ取り直せるようにする。               2026-12-11
--
-- ★なぜ
--   2026-11-24 の写し（db/2026-11-24_survey_round_snapshot.sql）は「1回だけ書ける」。
--   写しを固定する目的は「出た回答の意味が、あとで設問を直したせいで変わる」のを防ぐこと。
--   回答が1件も無い回には守るものが無いのに、回を作った瞬間に固まっていた。
--   12/11 に本番の回（12月の進路アンケート）を作ったあと「設問をまだ作りこみたい」となり、
--   取り消して作り直す（題名も変える）しか道が無かった。
--   【決 12/11 きあ】回答が0件の間は、写しを取り直せてよい。
--
-- ★決めたこと
--   ・取り直せるのは、回答（survey_responses）がその回に0件のときだけ。1件目が入ったら、今までどおり誰も変えられない
--   ・学生の書きかけはサーバーに無い（index.html の surveyDrafts＝画面のメモリだけ）。なのでサーバーが見られるのは回答の件数だけ。
--     受付が始まったあとに取り直すときは、画面が「答えている途中の学生がいるかもしれない」と先に断る
--   ・取り直す瞬間は回答の受け付けを止める（survey_responses を SHARE で錠）＝同じ瞬間に届いた回答と入れ違わない
--   ・入口は retake_survey_round_def だけ。表へ直接（authenticated）は今までどおり書けない
--   ・取り直せる人＝survey.manage（回を始める・閉じるのと同じ）。写しの保存（save_survey_round_def）は survey.read でもできるが、
--     取り直しは「回を作り直す」のと同じ重さなので読む人には渡さない
--   ・取り消した回（is_void）は取り直さない
--   ・画面で作った定義（survey_defs）の回は、送られてきた値を使わず survey_defs から写し直す（今までの save と同じ）
--   ・操作の記録に1行（survey.round.retake_def。受付が始まっていたか・中身が変わったかだけ）
--
-- 流す前: py -X utf8 tests/test_db_migrations.py ／ tests/sql/survey_round_snapshot_retake_check.sql を「流す前の形」で（全部ロールバック）
-- 流したあと: tests/sql/survey_round_snapshot_check.sql ／ tests/sql/survey_round_snapshot_retake_check.sql ／ python tests/test_security.py ／
--            get_advisors（WARN が1件増える＝retake_survey_round_def。中で権限を見ている・仕様）
begin;

-- 写しの番人（11/24 の版に「取り直しの口から・回答0件なら通す」を足しただけ。ほかは同じ）。
create or replace function app_hidden.keep_survey_round_def() returns trigger
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_def jsonb;
begin
  if tg_op = 'INSERT' then
    select d.def into v_def from public.survey_defs d where d.survey_key = new.survey_key;
    if found then
      new.def_snapshot    := v_def;
      new.def_snapshot_at := now();
    elsif current_user = 'authenticated' then
      new.def_snapshot    := null;
      new.def_snapshot_at := null;
    elsif new.def_snapshot is not null and new.def_snapshot_at is null then
      new.def_snapshot_at := now();
    end if;
    return new;
  end if;

  if old.def_snapshot is not null then
    if new.def_snapshot is distinct from old.def_snapshot
       or new.def_snapshot_at is distinct from old.def_snapshot_at then
      -- 取り直しの口（retake_survey_round_def）の中からで、その回に回答が1件も無いときだけ通す。
      -- ★current_user が authenticated（表へ直接）なら、合図があっても通さない
      if current_user = 'authenticated'
         or coalesce(current_setting('app.retake_survey_round', true), '') <> old.id::text
         or new.def_snapshot is null
         or exists (select 1 from public.survey_responses s where s.round_id = old.id) then
        raise exception 'この回の設問の写しは変えられません' using errcode = '23514';
      end if;
    end if;
  elsif (new.def_snapshot is not null or new.def_snapshot_at is not null)
        and current_user = 'authenticated' then
    raise exception '設問の写しは表へ直接書けません' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function app_hidden.keep_survey_round_def()
  from public, anon, authenticated, service_role;


-- 写しを取り直す（survey.manage を持つ人だけ・回答0件の間だけ）。
--   写しがまだ無い回でも使える（そのときは入れるだけ）。中身が同じなら何もしない（changed=false）。
create or replace function public.retake_survey_round_def(p_round_id uuid, p_def jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_round survey_rounds%rowtype;
  v_def   jsonb;
  v_at    timestamptz := now();
  v_n     int;
begin
  if auth.uid() is null or not app_hidden.can('survey.manage') then
    raise exception '設問の写しを取り直せるのは、アンケートの回を始められる人だけです' using errcode = '42501';
  end if;

  select * into v_round from public.survey_rounds where id = p_round_id for update;
  if v_round.id is null then
    raise exception 'no such survey round' using errcode = '22023';
  end if;
  if v_round.is_void then
    raise exception '取り消した回の写しは取り直せません' using errcode = '22023';
  end if;

  -- 同じ瞬間に届いた回答と入れ違わないよう、回答の書き込みをこの処理の終わりまで待たせる（ふつうは一瞬）
  lock table public.survey_responses in share mode;
  select count(*) into v_n from public.survey_responses where round_id = v_round.id;
  if v_n > 0 then
    raise exception 'この回には回答が % 件あるので、設問の写しは取り直せません', v_n using errcode = '23514';
  end if;

  select d.def into v_def from public.survey_defs d where d.survey_key = v_round.survey_key;
  if not found then
    if p_def is null or jsonb_typeof(p_def) <> 'object' then
      raise exception '定義の形が正しくありません' using errcode = '22023';
    end if;
    if octet_length(p_def::text) > 200000 then
      raise exception '定義が大きすぎます' using errcode = '22023';
    end if;
    if jsonb_typeof(p_def -> 'q') is distinct from 'array'
       or jsonb_array_length(p_def -> 'q') = 0 then
      raise exception '質問が1つもありません' using errcode = '22023';
    end if;
    v_def := p_def - 'key' - '_db';
  end if;

  if v_round.def_snapshot is not distinct from v_def then
    return jsonb_build_object('round_id', v_round.id, 'saved', true, 'changed', false,
                              'def_snapshot_at', v_round.def_snapshot_at);
  end if;

  perform set_config('app.retake_survey_round', v_round.id::text, true);
  update public.survey_rounds
     set def_snapshot = v_def, def_snapshot_at = v_at
   where id = v_round.id;
  perform set_config('app.retake_survey_round', '', true);

  perform app_hidden.audit('survey.round.retake_def', 'survey_round', v_round.id::text,
    jsonb_build_object('opened', v_round.opens_at <= v_at, 'had_snapshot', v_round.def_snapshot is not null));

  return jsonb_build_object('round_id', v_round.id, 'saved', true, 'changed', true, 'def_snapshot_at', v_at);
end $$;

revoke all on function public.retake_survey_round_def(uuid, jsonb) from public;
revoke execute on function public.retake_survey_round_def(uuid, jsonb) from anon;
grant execute on function public.retake_survey_round_def(uuid, jsonb) to authenticated;

commit;

-- 巻き戻し（写しの中身は残す。番人を 11/24 の形に戻すと、また「1回だけ」になる）:
--   begin;
--   drop function if exists public.retake_survey_round_def(uuid, jsonb);
--   （db/2026-11-24_survey_round_snapshot.sql の keep_survey_round_def を流し直す）
--   commit;
