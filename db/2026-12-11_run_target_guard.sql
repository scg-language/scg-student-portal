-- 2026-12-11 対象者であることが明確な場合だけ実施回への提出・途中保存を許可する。
-- クラス未設定などで対象判定が NULL になる場合も、対象外として拒否する。
-- 全員対象・学生の個別指定・クラス一致という対象の決め方は変えない。
-- 既存の基準SQL・適用済みSQLは書き換えず、この関数だけを置き換える。
--
-- 巻き戻し: db/2026-09-10_four_layers.sql の app_hidden.assert_run_open の
-- create or replace function から grant execute までを再適用する。
-- ただし対象判定が NULL の場合に通過する不具合も戻るため、通常は修正版で対応する。

begin;

create or replace function app_hidden.assert_run_open(p_run_id uuid, p_quiz_set_id uuid)
returns void
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare r quiz_runs%rowtype;
begin
  select * into r from public.quiz_runs where id = p_run_id;
  if r.id is null then
    raise exception 'no such run' using errcode = '22023';
  end if;
  if r.quiz_set_id <> p_quiz_set_id then
    raise exception 'run does not belong to this quiz set' using errcode = '22023';
  end if;
  if r.is_void then
    raise exception 'run was cancelled' using errcode = '22023';
  end if;
  if now() < r.opens_at then
    raise exception 'run has not started' using errcode = '22023';
  end if;
  if now() >= r.closes_at then
    raise exception 'run is closed' using errcode = '22023';
  end if;
  if (
    (coalesce(array_length(r.class_names, 1), 0) = 0
     and coalesce(array_length(r.student_ids, 1), 0) = 0)
    or auth.uid() = any (r.student_ids)
    or app_hidden.my_class() = any (r.class_names)
  ) is not true then
    raise exception 'not a target of this run' using errcode = '42501';
  end if;
end $$;

revoke all on function app_hidden.assert_run_open(uuid, uuid) from public, anon, service_role;
grant execute on function app_hidden.assert_run_open(uuid, uuid) to authenticated;

commit;
