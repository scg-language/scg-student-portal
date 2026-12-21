-- =====================================================================
-- 講師アンケート（学生が、自分のクラスを教えている先生について答える）     2026-12-21
--
-- ■ なぜ今のアンケートの表に入れないか（docs/yakusoku.md「講師アンケート」）
--   今のアンケートの回答（survey_responses.answers）は、職員なら先生用のアカウントも含めて読める。
--   講師アンケートの答えは「学生の名前つきで保存し、読めるのは決めた人だけ」なので、別の表に入れて DB の側で止める。
--
-- ■ 形
--   回・受付の期間・取り消し・「出した／まだ」は、今のアンケートの回（survey_rounds / survey_responses）に乗せる。
--     ・survey_key は 'teacher_eval'。対象は student_ids（回を始めた時点の学生の一覧）
--     ・survey_responses には「出した」の印だけを書く（answers は空の {}）。書くのは提出の関数だけ（⑧）
--     ＝担任ごと・クラスごと・学校全体の提出状況の画面は、今のまま使える。答えの中身はそこに出ない
--     ・質問の文（各言語）は回の写し（survey_rounds.def_snapshot）に入れる。リポには置かない
--   ① できること2つ。どの束にも入れない（人に付ける＝下の「人に付ける」）
--       teacher_survey.read   … 講師アンケートの答えを見る・書き出す（学生の名前つき）
--       teacher_survey.manage … 講師アンケートの先生・写真・担当を入れる。回を始める
--   ② teacher_survey_teachers … 先生の札（学生に出す名前・よみ・写真の鍵）。ポータルのアカウントとはつながない
--                                （非常勤の多くはアカウントが無い）。回をまたいで、同じ先生は同じ札
--   ③ teacher_survey_slots    … 回ごとの「クラス×先生×曜日」の写し。回を始めた時点で固定。権限には使わない
--   ④ teacher_survey_targets  … 回ごとの「学生×（その時点の）クラス」の写し。
--                                あとでクラスが変わっても、写したときのクラスの先生について答える
--   ⑤ teacher_survey_answers  … 答え（回×学生×先生）。表を直接は、だれも読めない・書けない
--   ⑥ 関数
--       学生    ：my_teacher_survey(回)／submit_teacher_survey(回, 答え)
--       見る人  ：teacher_survey_result(回, 'view' か 'export')（操作の記録に1行）
--       入れる人：set_teacher_survey_teachers(札の一覧)／start_teacher_survey_round(…)
--   ⑦ 写真の置き場＝Storage の非公開の bucket 'teacher-photos'。
--       学生は、開いている回で自分の（写しの）クラスの先生の写真だけ、期限つきの URL を作れる
--   ⑧ survey_responses の 'teacher_eval' の行は、表へ直接は書けない（提出の関数だけが書く）
--
-- ■ 🔴 決めたこと
--   ・答えは消さない。直せるのは、受付中に学生本人が出し直すときだけ（同じ先生の行を上書き）
--   ・「この先生の授業を受けたことがない」（not_taken）を押した先生は、質問の答えを持たない＝集計に入れない
--   ・答えの値は、回の写しの質問の選択肢（o[].v）に無いものを受け付けない
--   ・先生の名前・写真・担当・質問の文は、リポに入れない（DB と Storage だけ）
--   ・この SQL だけでは何も始まらない（回を作るのは start_teacher_survey_round だけ）。
--     🔴 回を作るのは、学生の画面（講師アンケートの画面）を公開したあと
--
-- 流す前: py -X utf8 -m unittest discover -s tests -p "test_db_migrations.py"
-- 流したあと: tests/sql/teacher_survey_check.sql（最後に例外で止めて全部ロールバック）／python tests/test_security.py ／
--             get_advisors（WARN が5件増える＝⑥の public の5本。どれも中で権限か本人を見ている・仕様）
-- =====================================================================

begin;

-- ① できること（2026-11-21_capabilities.sql の表に2つ足す）。★束には入れない
insert into public.capabilities (key, label, sort) values
  ('teacher_survey.read',   '講師アンケートの答えを見る・書き出す（学生の名前つき）', 170),
  ('teacher_survey.manage', '講師アンケートの先生・写真・担当を入れる。回を始める',   175)
on conflict (key) do nothing;


-- ② 先生の札
create table if not exists public.teacher_survey_teachers (
  id           uuid primary key default gen_random_uuid(),
  -- 担当表の書き方（入れるときの鍵）。学生には出さない
  label        text not null unique
               check (length(btrim(label)) between 1 and 40),
  -- 学生に出す名前（例 〇〇先生）
  display_name text not null
               check (length(btrim(display_name)) between 1 and 80),
  -- 学生に大きく出すよみ（例 まるまる せんせい）。null＝出さない
  display_kana text
               check (display_kana is null or length(btrim(display_kana)) between 1 and 80),
  -- Storage の 'teacher-photos' の中の名前。英数字だけ（日本語の名前は Storage で扱いにくい）。null＝写真なし
  photo_key    text
               check (photo_key is null or photo_key ~ '^[a-z0-9][a-z0-9_/-]{0,80}\.(jpg|jpeg|png|webp)$'),
  updated_at   timestamptz not null default now()
);

-- ③ 回ごとの「クラス×先生×曜日」の写し
create table if not exists public.teacher_survey_slots (
  round_id   uuid     not null references public.survey_rounds(id),
  class_name text     not null check (length(btrim(class_name)) between 1 and 40),
  teacher_id uuid     not null references public.teacher_survey_teachers(id),
  -- 曜日（1＝月 … 5＝金）。週2日の先生は1行に2つ
  days       smallint[] not null
             check (cardinality(days) between 1 and 5 and days <@ array[1, 2, 3, 4, 5]::smallint[]),
  sort       smallint not null default 0,
  primary key (round_id, class_name, teacher_id)
);

-- ④ 回ごとの「学生×（その時点の）クラス」の写し
create table if not exists public.teacher_survey_targets (
  round_id   uuid not null references public.survey_rounds(id),
  student_id uuid not null references public.profiles(id),
  class_name text not null,
  primary key (round_id, student_id)
);

-- ⑤ 答え
create table if not exists public.teacher_survey_answers (
  round_id    uuid        not null,
  student_id  uuid        not null,
  teacher_id  uuid        not null references public.teacher_survey_teachers(id),
  class_name  text        not null,                 -- 答えたときの（写しの）クラス
  not_taken   boolean     not null default false,   -- 「この先生の授業を受けたことがない」
  vals        jsonb,                                -- {"q1":5,"q2":4,...}。not_taken なら null
  answered_at timestamptz not null default now(),
  primary key (round_id, student_id, teacher_id),
  foreign key (round_id, student_id) references public.teacher_survey_targets(round_id, student_id),
  constraint teacher_survey_answers_shape_check
    check ((not_taken and vals is null) or (not not_taken and jsonb_typeof(vals) = 'object'))
);
create index if not exists teacher_survey_answers_teacher_idx on public.teacher_survey_answers (teacher_id, round_id);

-- 在籍でない学生の「書く」を止める（2026-11-22_account_status.sql の番人を、この表にも付ける）
drop trigger if exists block_inactive_student_write on public.teacher_survey_answers;
create trigger block_inactive_student_write before insert or update on public.teacher_survey_answers
  for each row execute function app_hidden.block_inactive_student_write();

alter table public.teacher_survey_teachers enable row level security;
alter table public.teacher_survey_slots    enable row level security;
alter table public.teacher_survey_targets  enable row level security;
alter table public.teacher_survey_answers  enable row level security;

-- ★表ごとに1行ずつ書く（tests/test_db_migrations.py が表の名前ごとに anon からの revoke を探すため）
revoke all on table public.teacher_survey_teachers from anon;
revoke all on table public.teacher_survey_slots    from anon;
revoke all on table public.teacher_survey_targets  from anon;
revoke all on table public.teacher_survey_answers  from anon;
-- 書くのは下の関数だけ
revoke insert, update, delete on table public.teacher_survey_teachers from authenticated;
revoke insert, update, delete on table public.teacher_survey_slots    from authenticated;
revoke insert, update, delete on table public.teacher_survey_targets  from authenticated;
-- 🔴 答えは表を直接は読ませもしない（読むのは teacher_survey_result だけ＝読んだことが記録に残る）
revoke all on table public.teacher_survey_answers from authenticated;

grant select on table public.teacher_survey_teachers to authenticated;
grant select on table public.teacher_survey_slots    to authenticated;
grant select on table public.teacher_survey_targets  to authenticated;

-- 札・担当・対象の一覧を直接読めるのは、①の2つのどちらかを持つ人だけ（学生は関数を通して自分の分だけ）
drop policy if exists "teacher survey staff read teachers" on public.teacher_survey_teachers;
create policy "teacher survey staff read teachers"
  on public.teacher_survey_teachers for select to authenticated
  using (app_hidden.can('teacher_survey.read') or app_hidden.can('teacher_survey.manage'));

drop policy if exists "teacher survey staff read slots" on public.teacher_survey_slots;
create policy "teacher survey staff read slots"
  on public.teacher_survey_slots for select to authenticated
  using (app_hidden.can('teacher_survey.read') or app_hidden.can('teacher_survey.manage'));

drop policy if exists "teacher survey staff read targets" on public.teacher_survey_targets;
create policy "teacher survey staff read targets"
  on public.teacher_survey_targets for select to authenticated
  using (app_hidden.can('teacher_survey.read') or app_hidden.can('teacher_survey.manage'));


-- ⑧ survey_responses の 'teacher_eval' の行（「出した」の印）は、表へ直接は書けない。
--    既存の「本人のみ」の許可に AND で重ねる（ほかのアンケートには効かない）。書くのは submit_teacher_survey だけ
drop policy if exists "teacher eval mark only via function (insert)" on public.survey_responses;
create policy "teacher eval mark only via function (insert)"
  on public.survey_responses as restrictive for insert to authenticated
  with check (survey_key <> 'teacher_eval');

drop policy if exists "teacher eval mark only via function (update)" on public.survey_responses;
create policy "teacher eval mark only via function (update)"
  on public.survey_responses as restrictive for update to authenticated
  using (survey_key <> 'teacher_eval')
  with check (survey_key <> 'teacher_eval');


-- 質問の写しの最低限の検査（学生の画面が壊れない・提出の検査ができる形か）。null＝問題なし
--   { intro?:{ja,...}, not_taken?:{ja,...},
--     q:[ { k:'q1', t:{ja,...}, note?:{ja,...}, o:[ {v:5, l:{ja,...}}, ... ] }, ... ] }
create or replace function app_hidden.teacher_survey_def_problem(p_def jsonb)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_q    jsonb;
  v_o    jsonb;
  v_keys text[] := '{}';
  v_vals jsonb[];
  v_k    text;
begin
  if p_def is null or jsonb_typeof(p_def) <> 'object' then return '質問の写しがオブジェクトではありません'; end if;
  if coalesce(jsonb_typeof(p_def->'q'), '') <> 'array' or jsonb_array_length(p_def->'q') not between 1 and 10 then
    return '質問（q）は1〜10個の配列にしてください';
  end if;
  for v_q in select * from jsonb_array_elements(p_def->'q') loop
    if jsonb_typeof(v_q) <> 'object' then return '質問がオブジェクトではありません'; end if;
    v_k := v_q->>'k';
    if v_k is null or v_k !~ '^[a-z][a-z0-9_]{0,19}$' then return '質問の鍵（k）の形が違います'; end if;
    if v_k = any(v_keys) then return format('質問の鍵「%s」が2回あります', v_k); end if;
    v_keys := v_keys || v_k;
    if coalesce(jsonb_typeof(v_q->'t'), '') <> 'object' or coalesce(btrim(v_q->'t'->>'ja'), '') = '' then
      return format('質問「%s」の日本語の文がありません', v_k);
    end if;
    if coalesce(jsonb_typeof(v_q->'o'), '') <> 'array' or jsonb_array_length(v_q->'o') not between 2 and 7 then
      return format('質問「%s」の選択肢（o）は2〜7個にしてください', v_k);
    end if;
    v_vals := '{}';
    for v_o in select * from jsonb_array_elements(v_q->'o') loop
      if jsonb_typeof(v_o) <> 'object' or coalesce(jsonb_typeof(v_o->'v'), '') <> 'number'
         or (v_o->>'v')::numeric <> trunc((v_o->>'v')::numeric) then
        return format('質問「%s」の選択肢の値（v）は整数にしてください', v_k);
      end if;
      if (v_o->'v') = any(v_vals) then return format('質問「%s」の選択肢の値が重なっています', v_k); end if;
      v_vals := v_vals || (v_o->'v');
      if coalesce(jsonb_typeof(v_o->'l'), '') <> 'object' or coalesce(btrim(v_o->'l'->>'ja'), '') = '' then
        return format('質問「%s」の選択肢に日本語の文がありません', v_k);
      end if;
    end loop;
  end loop;
  return null;
end $$;

revoke all on function app_hidden.teacher_survey_def_problem(jsonb) from public, anon, authenticated, service_role;


-- ⑦ 写真を読めるか（Storage の決まりから呼ぶ）。
--    ①のどちらかを持つ職員＝全部／学生＝開いている回で、自分の（写しの）クラスの先生の写真だけ
create or replace function app_hidden.teacher_photo_readable(p_name text)
returns boolean
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select app_hidden.can('teacher_survey.read')
      or app_hidden.can('teacher_survey.manage')
      or exists (
           select 1
             from public.teacher_survey_teachers t
             join public.teacher_survey_slots    s on s.teacher_id = t.id
             join public.teacher_survey_targets  g on g.round_id = s.round_id and g.class_name = s.class_name
             join public.survey_rounds           r on r.id = s.round_id
             join public.profiles                me on me.id = g.student_id
            where t.photo_key = p_name
              and g.student_id = auth.uid()
              and me.role = 'student' and me.status = 'active'
              and r.survey_key = 'teacher_eval' and not r.is_void
              and r.opens_at <= now() and (r.closes_at is null or now() < r.closes_at))
$$;

revoke all     on function app_hidden.teacher_photo_readable(text) from public, anon, service_role;
grant  execute on function app_hidden.teacher_photo_readable(text) to authenticated;

-- 写真の置き場（非公開・1枚 1MB まで・画像だけ）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('teacher-photos', 'teacher-photos', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;

drop policy if exists "teacher photos read" on storage.objects;
create policy "teacher photos read"
  on storage.objects for select to authenticated
  using (bucket_id = 'teacher-photos' and app_hidden.teacher_photo_readable(name));

drop policy if exists "teacher photos upload" on storage.objects;
create policy "teacher photos upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'teacher-photos' and app_hidden.can('teacher_survey.manage'));

drop policy if exists "teacher photos replace" on storage.objects;
create policy "teacher photos replace"
  on storage.objects for update to authenticated
  using (bucket_id = 'teacher-photos' and app_hidden.can('teacher_survey.manage'))
  with check (bucket_id = 'teacher-photos' and app_hidden.can('teacher_survey.manage'));


-- ⑥-1 学生：自分の（写しの）クラスの先生と、質問の写し
create or replace function public.my_teacher_survey(p_round_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_round public.survey_rounds%rowtype;
  v_class text;
  v_sub   timestamptz;
begin
  if auth.uid() is null then
    raise exception 'ログインしてください' using errcode = '42501';
  end if;
  select * into v_round from public.survey_rounds where id = p_round_id and survey_key = 'teacher_eval';
  if v_round.id is null or v_round.is_void or v_round.opens_at > now()
     or (v_round.closes_at is not null and now() >= v_round.closes_at) then
    raise exception 'この アンケートは いま こたえられません' using errcode = '22023';
  end if;
  select g.class_name into v_class
    from public.teacher_survey_targets g
    join public.profiles p on p.id = g.student_id
   where g.round_id = p_round_id and g.student_id = auth.uid()
     and p.role = 'student' and p.status = 'active';
  if v_class is null then
    raise exception 'この アンケートは あなたの ものでは ありません' using errcode = '42501';
  end if;
  select sr.submitted_at into v_sub
    from public.survey_responses sr where sr.student_id = auth.uid() and sr.round_id = p_round_id;

  return jsonb_build_object(
    'round_id', v_round.id, 'title', v_round.title, 'closes_at', v_round.closes_at,
    'class_name', v_class, 'def', v_round.def_snapshot, 'submitted_at', v_sub,
    'teachers', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.display_name, 'kana', t.display_kana,
                                          'days', to_jsonb(s.days), 'photo', t.photo_key)
                       order by s.sort, s.days[1], t.display_name)
        from public.teacher_survey_slots s
        join public.teacher_survey_teachers t on t.id = s.teacher_id
       where s.round_id = p_round_id and s.class_name = v_class), '[]'::jsonb));
end $$;

revoke all     on function public.my_teacher_survey(uuid) from public;
revoke execute on function public.my_teacher_survey(uuid) from anon;
grant  execute on function public.my_teacher_survey(uuid) to authenticated;


-- ⑥-2 学生：出す（受付中は何回でも出し直せる＝同じ先生の行を上書き）
--   p_answers = [ { "t": 先生の札の id, "nt": true|false, "a": { "q1": 5, ... } }, ... ]
--   ・自分の（写しの）クラスの先生を、ちょうど全員ぶん。多くても少なくても断る
--   ・nt＝true（受けたことがない）なら a は見ない／false なら、写しの質問を全部、選択肢の値で
create or replace function public.submit_teacher_survey(p_round_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_round  public.survey_rounds%rowtype;
  v_class  text;
  v_def    jsonb;
  v_expect uuid[];
  v_got    uuid[];
  v_el     jsonb;
  v_q      jsonb;
  v_v      jsonb;
  v_nt     boolean;
  v_n      integer := 0;
  v_at     timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'ログインしてください' using errcode = '42501';
  end if;
  select * into v_round from public.survey_rounds
   where id = p_round_id and survey_key = 'teacher_eval' for share;
  if v_round.id is null or v_round.is_void or v_round.opens_at > now()
     or (v_round.closes_at is not null and now() >= v_round.closes_at) then
    raise exception 'この アンケートは いま こたえられません' using errcode = '22023';
  end if;
  select g.class_name into v_class
    from public.teacher_survey_targets g
    join public.profiles p on p.id = g.student_id
   where g.round_id = p_round_id and g.student_id = auth.uid()
     and p.role = 'student' and p.status = 'active';
  if v_class is null then
    raise exception 'この アンケートは あなたの ものでは ありません' using errcode = '42501';
  end if;
  v_def := v_round.def_snapshot;
  if app_hidden.teacher_survey_def_problem(v_def) is not null then
    raise exception 'この アンケートの じゅんびが まだです' using errcode = '22023';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' then
    raise exception 'こたえの 形が ちがいます' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_answers) e
              where jsonb_typeof(e) <> 'object' or coalesce(e->>'t', '') !~ '^[0-9a-f-]{36}$') then
    raise exception 'こたえの 形が ちがいます' using errcode = '22023';
  end if;

  select coalesce(array_agg(s.teacher_id order by s.teacher_id), '{}') into v_expect
    from public.teacher_survey_slots s where s.round_id = p_round_id and s.class_name = v_class;
  select coalesce(array_agg((e->>'t')::uuid order by (e->>'t')::uuid), '{}') into v_got
    from jsonb_array_elements(p_answers) e;
  if cardinality(v_expect) = 0 or v_got is distinct from v_expect then
    raise exception 'こたえる 先生が ちがいます。ページを 開きなおして ください' using errcode = '22023';
  end if;

  for v_el in select * from jsonb_array_elements(p_answers) loop
    v_nt := coalesce(v_el->'nt' = 'true'::jsonb, false);
    if v_nt then
      insert into public.teacher_survey_answers
             (round_id, student_id, teacher_id, class_name, not_taken, vals, answered_at)
      values (p_round_id, auth.uid(), (v_el->>'t')::uuid, v_class, true, null, v_at)
      on conflict (round_id, student_id, teacher_id) do update
         set not_taken = true, vals = null, class_name = excluded.class_name, answered_at = excluded.answered_at;
    else
      if coalesce(jsonb_typeof(v_el->'a'), '') <> 'object' then
        raise exception 'まだ こたえて いない しつもんが あります' using errcode = '22023';
      end if;
      -- 写しの質問を全部、選択肢の値で答えている
      for v_q in select * from jsonb_array_elements(v_def->'q') loop
        v_v := v_el->'a'->(v_q->>'k');
        if v_v is null or jsonb_typeof(v_v) <> 'number'
           or not exists (select 1 from jsonb_array_elements(v_q->'o') o where o->'v' = v_v) then
          raise exception 'まだ こたえて いない しつもんが あります' using errcode = '22023';
        end if;
      end loop;
      -- 写しに無い質問の答えは受け取らない
      if (select count(*) from jsonb_object_keys(v_el->'a')) <> jsonb_array_length(v_def->'q') then
        raise exception 'こたえの 形が ちがいます' using errcode = '22023';
      end if;
      insert into public.teacher_survey_answers
             (round_id, student_id, teacher_id, class_name, not_taken, vals, answered_at)
      values (p_round_id, auth.uid(), (v_el->>'t')::uuid, v_class, false, v_el->'a', v_at)
      on conflict (round_id, student_id, teacher_id) do update
         set not_taken = false, vals = excluded.vals, class_name = excluded.class_name, answered_at = excluded.answered_at;
    end if;
    v_n := v_n + 1;
  end loop;

  -- 「出した」の印（提出状況の画面が読む）。中身は入れない
  insert into public.survey_responses (student_id, survey_key, answers, round_id, submitted_at)
  values (auth.uid(), 'teacher_eval', '{}'::jsonb, p_round_id, v_at)
  on conflict (student_id, round_id) do update set submitted_at = excluded.submitted_at;

  return jsonb_build_object('ok', true, 'submitted_at', v_at, 'teachers', v_n);
end $$;

revoke all     on function public.submit_teacher_survey(uuid, jsonb) from public;
revoke execute on function public.submit_teacher_survey(uuid, jsonb) from anon;
grant  execute on function public.submit_teacher_survey(uuid, jsonb) to authenticated;


-- ⑥-3 見る人：名前つきの答え。開いたことは記録に残す（同じ人・同じ回は10分に1行まで）。書き出しは毎回1行
--   記録に入れるのは件数だけ（答えの中身・学生の名前は入れない）
create or replace function public.teacher_survey_result(p_round_id uuid, p_purpose text default 'view')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_round public.survey_rounds%rowtype;
  v_n     integer;
  v_s     integer;
begin
  if auth.uid() is null or not app_hidden.can('teacher_survey.read') then
    raise exception '講師アンケートの答えを見られるのは、その権限を持つ人だけです' using errcode = '42501';
  end if;
  if p_purpose is null or p_purpose not in ('view', 'export') then
    raise exception '使い道は view か export です' using errcode = '22023';
  end if;
  select * into v_round from public.survey_rounds where id = p_round_id and survey_key = 'teacher_eval';
  if v_round.id is null then
    raise exception 'その回はありません' using errcode = '22023';
  end if;

  select count(*) into v_n from public.teacher_survey_answers a where a.round_id = p_round_id;
  select count(distinct a.student_id) into v_s from public.teacher_survey_answers a where a.round_id = p_round_id;

  if p_purpose = 'export' then
    perform app_hidden.audit('export.teacher_survey', 'survey_round', p_round_id::text,
                             jsonb_build_object('answers', v_n, 'students', v_s));
  elsif not exists (select 1 from public.audit_log l
                     where l.actor_id = auth.uid() and l.action = 'view.teacher_survey_result'
                       and l.target_type = 'survey_round' and l.target_id = p_round_id::text
                       and l.at > now() - interval '10 minutes') then
    perform app_hidden.audit('view.teacher_survey_result', 'survey_round', p_round_id::text,
                             jsonb_build_object('answers', v_n, 'students', v_s));
  end if;

  return jsonb_build_object(
    'round', jsonb_build_object('id', v_round.id, 'title', v_round.title, 'opens_at', v_round.opens_at,
                                'closes_at', v_round.closes_at, 'is_void', v_round.is_void,
                                'def', v_round.def_snapshot),
    'teachers', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'name', t.display_name, 'kana', t.display_kana) order by t.label)
        from public.teacher_survey_teachers t
       where exists (select 1 from public.teacher_survey_slots s where s.round_id = p_round_id and s.teacher_id = t.id)), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object('class_name', s.class_name, 'teacher_id', s.teacher_id, 'days', to_jsonb(s.days))
                       order by s.class_name, s.sort)
        from public.teacher_survey_slots s where s.round_id = p_round_id), '[]'::jsonb),
    'targets', coalesce((
      select jsonb_agg(jsonb_build_object('student_id', g.student_id, 'student_no', p.student_no,
                                          'name', p.display_name, 'class_name', g.class_name)
                       order by g.class_name, p.student_no)
        from public.teacher_survey_targets g join public.profiles p on p.id = g.student_id
       where g.round_id = p_round_id), '[]'::jsonb),
    'answers', coalesce((
      select jsonb_agg(jsonb_build_object('student_id', a.student_id, 'teacher_id', a.teacher_id,
                                          'class_name', a.class_name, 'not_taken', a.not_taken,
                                          'vals', a.vals, 'answered_at', a.answered_at)
                       order by a.class_name, a.student_id, a.teacher_id)
        from public.teacher_survey_answers a where a.round_id = p_round_id), '[]'::jsonb));
end $$;

revoke all     on function public.teacher_survey_result(uuid, text) from public;
revoke execute on function public.teacher_survey_result(uuid, text) from anon;
grant  execute on function public.teacher_survey_result(uuid, text) to authenticated;


-- ⑥-4 入れる人：先生の札を入れる・直す（label で上書き。消さない）
--   p_teachers = [ { "label": 担当表の書き方, "name": 学生に出す名前, "kana": よみ または null, "photo": 写真の鍵 または null }, ... ]
create or replace function public.set_teacher_survey_teachers(p_teachers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_el jsonb;
  v_n  integer := 0;
  v_p  integer := 0;
begin
  if auth.uid() is null or not app_hidden.can('teacher_survey.manage') then
    raise exception '講師アンケートの先生を入れられるのは、その権限を持つ人だけです' using errcode = '42501';
  end if;
  if p_teachers is null or jsonb_typeof(p_teachers) <> 'array' or jsonb_array_length(p_teachers) = 0 then
    raise exception '先生の一覧が空です' using errcode = '22023';
  end if;
  for v_el in select * from jsonb_array_elements(p_teachers) loop
    if jsonb_typeof(v_el) <> 'object' or coalesce(btrim(v_el->>'label'), '') = '' or coalesce(btrim(v_el->>'name'), '') = '' then
      raise exception '先生の一覧の %行目に、label か name がありません', v_n + 1 using errcode = '22023';
    end if;
    insert into public.teacher_survey_teachers (label, display_name, display_kana, photo_key, updated_at)
    values (btrim(v_el->>'label'), btrim(v_el->>'name'), nullif(btrim(coalesce(v_el->>'kana', '')), ''),
            nullif(btrim(coalesce(v_el->>'photo', '')), ''), now())
    on conflict (label) do update
       set display_name = excluded.display_name, display_kana = excluded.display_kana,
           photo_key = excluded.photo_key, updated_at = now();
    v_n := v_n + 1;
    if nullif(btrim(coalesce(v_el->>'photo', '')), '') is not null then v_p := v_p + 1; end if;
  end loop;
  perform app_hidden.audit('teacher_survey.teachers.set', 'teacher_survey', null,
                           jsonb_build_object('teachers', v_n, 'with_photo', v_p));
  return jsonb_build_object('teachers', v_n, 'with_photo', v_p);
end $$;

revoke all     on function public.set_teacher_survey_teachers(jsonb) from public;
revoke execute on function public.set_teacher_survey_teachers(jsonb) from anon;
grant  execute on function public.set_teacher_survey_teachers(jsonb) to authenticated;


-- ⑥-5 入れる人：回を始める（回・担当の写し・対象の学生の写し・質問の写しを1回で）
--   p_slots    = [ { "class": "B1", "label": 担当表の書き方, "days": [1, 4] }, ... ]
--   p_students = null … いまの名簿から、担当の写しにあるクラスの在籍の学生を写す
--              = [ { "student_no": "2604999", "class": "B1" }, ... ] … クラス替えのあとに、前のクラスで聞くとき
--   受付の開始（p_opens_at）は先の時刻にしてよい（その時刻まで学生には出ない）
create or replace function public.start_teacher_survey_round(
  p_title     text,
  p_def       jsonb,
  p_slots     jsonb,
  p_opens_at  timestamptz default null,
  p_closes_at timestamptz default null,
  p_students  jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_problem text;
  v_opens   timestamptz := coalesce(p_opens_at, now());
  v_classes text[];
  v_ids     uuid[];
  v_round   uuid;
  v_el      jsonb;
  v_tid     uuid;
  v_sort    integer := 0;
  v_nslots  integer;
  v_bad     integer;
begin
  if auth.uid() is null or not app_hidden.can('survey.manage') or not app_hidden.can('teacher_survey.manage') then
    raise exception '講師アンケートの回を始められるのは、その権限を持つ人だけです' using errcode = '42501';
  end if;
  if p_title is null or btrim(p_title) = '' then
    raise exception '題名が空です' using errcode = '22023';
  end if;
  v_problem := app_hidden.teacher_survey_def_problem(p_def);
  if v_problem is not null then
    raise exception '質問の写し：%', v_problem using errcode = '22023';
  end if;
  if p_closes_at is not null and (p_closes_at <= v_opens or p_closes_at <= now()) then
    raise exception '締切が、受付の開始より前か、過去です' using errcode = '22023';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) = 0 then
    raise exception '担当の一覧が空です' using errcode = '22023';
  end if;

  -- 担当の一覧の形と、先生の札があるか
  for v_el in select * from jsonb_array_elements(p_slots) loop
    if jsonb_typeof(v_el) <> 'object' or coalesce(btrim(v_el->>'class'), '') = ''
       or coalesce(btrim(v_el->>'label'), '') = '' or coalesce(jsonb_typeof(v_el->'days'), '') <> 'array' then
      raise exception '担当の一覧の形が違います（class・label・days）' using errcode = '22023';
    end if;
    if not exists (select 1 from public.teacher_survey_teachers t where t.label = btrim(v_el->>'label')) then
      raise exception '先生の札がありません：%', btrim(v_el->>'label') using errcode = '22023';
    end if;
  end loop;
  select array_agg(distinct btrim(e->>'class')) into v_classes from jsonb_array_elements(p_slots) e;

  -- 対象の学生（写し）
  if p_students is null then
    select coalesce(array_agg(p.id order by p.student_no), '{}') into v_ids
      from public.profiles p
     where p.role = 'student' and p.status = 'active' and p.class_name = any(v_classes);
  else
    if jsonb_typeof(p_students) <> 'array' then
      raise exception '学生の一覧の形が違います' using errcode = '22023';
    end if;
    -- 番号は全角・ハイフンつきも受ける（7けたにならないダミーの番号は、そのまま照らす）
    select count(*) into v_bad
      from jsonb_array_elements(p_students) e
      left join public.profiles p
        on p.student_no = coalesce(app_hidden.normalize_student_no(e->>'student_no'), btrim(e->>'student_no'))
       and p.role = 'student' and p.status = 'active'
     where p.id is null or not (btrim(coalesce(e->>'class', '')) = any(v_classes));
    if v_bad > 0 then
      raise exception '学生の一覧に、在籍の学生でない番号か、担当の一覧に無いクラスが % 件あります', v_bad using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct p.id), '{}') into v_ids
      from jsonb_array_elements(p_students) e
      join public.profiles p
        on p.student_no = coalesce(app_hidden.normalize_student_no(e->>'student_no'), btrim(e->>'student_no'))
       and p.role = 'student';
    if cardinality(v_ids) <> jsonb_array_length(p_students) then
      raise exception '学生の一覧に、同じ学生が2回あります' using errcode = '22023';
    end if;
  end if;
  if cardinality(v_ids) = 0 then
    raise exception '対象の学生がいません' using errcode = '22023';
  end if;

  insert into public.survey_rounds
        (survey_key, title, class_names, student_ids, opens_at, closes_at, created_by, def_snapshot)
  values ('teacher_eval', btrim(p_title), '{}', v_ids, v_opens, p_closes_at, auth.uid(), p_def)
  returning id into v_round;

  for v_el in select * from jsonb_array_elements(p_slots) loop
    select t.id into v_tid from public.teacher_survey_teachers t where t.label = btrim(v_el->>'label');
    v_sort := v_sort + 1;
    insert into public.teacher_survey_slots (round_id, class_name, teacher_id, days, sort)
    values (v_round, btrim(v_el->>'class'), v_tid,
            (select array_agg(distinct (d #>> '{}')::smallint order by (d #>> '{}')::smallint)
               from jsonb_array_elements(v_el->'days') d),
            v_sort);
  end loop;
  select count(*) into v_nslots from public.teacher_survey_slots where round_id = v_round;

  if p_students is null then
    insert into public.teacher_survey_targets (round_id, student_id, class_name)
    select v_round, p.id, p.class_name from public.profiles p where p.id = any(v_ids);
  else
    insert into public.teacher_survey_targets (round_id, student_id, class_name)
    select v_round, p.id, btrim(e->>'class')
      from jsonb_array_elements(p_students) e
      join public.profiles p
        on p.student_no = coalesce(app_hidden.normalize_student_no(e->>'student_no'), btrim(e->>'student_no'))
       and p.role = 'student';
  end if;

  perform app_hidden.audit('teacher_survey.round.start', 'survey_round', v_round::text,
                           jsonb_build_object('classes', cardinality(v_classes), 'slots', v_nslots,
                                              'students', cardinality(v_ids)));
  return jsonb_build_object('round_id', v_round, 'classes', cardinality(v_classes), 'slots', v_nslots,
                            'students', cardinality(v_ids), 'opens_at', v_opens, 'closes_at', p_closes_at);
exception
  when unique_violation then
    raise exception '同じ題名の回か、同じクラスに同じ先生が2回あります（%）', sqlerrm using errcode = '23505';
end $$;

revoke all     on function public.start_teacher_survey_round(text, jsonb, jsonb, timestamptz, timestamptz, jsonb) from public;
revoke execute on function public.start_teacher_survey_round(text, jsonb, jsonb, timestamptz, timestamptz, jsonb) from anon;
grant  execute on function public.start_teacher_survey_round(text, jsonb, jsonb, timestamptz, timestamptz, jsonb) to authenticated;

commit;

-- =====================================================================
-- 人に付ける（流したあと。ログインIDは実物に置き換える。どの束にも入っていないので、付けた人だけが使える）
--   答えを見る人：
--   insert into public.staff_caps (profile_id, cap_key, granted)
--   select id, 'teacher_survey.read', true from public.profiles where student_no = '（ログインID）' and role in ('teacher', 'master')
--   on conflict (profile_id, cap_key) do update set granted = true;
--   入れる人（回を始めるには survey.manage も要る）：上の 'teacher_survey.read' を 'teacher_survey.manage' にする
-- 外す：delete from public.staff_caps where cap_key = 'teacher_survey.read' and profile_id = (select id from public.profiles where student_no = '（ログインID）');
--
-- 回を取り消す：今のアンケートと同じ close_survey_round(回, true)。答えと写しは残る（集計から外すのは画面の側）
--
-- 巻き戻し（回を1つでも始めたあとは、答えと写しを書き出してから。始める前なら、そのまま外せる）
--   begin;
--   drop policy if exists "teacher photos replace" on storage.objects;
--   drop policy if exists "teacher photos upload"  on storage.objects;
--   drop policy if exists "teacher photos read"    on storage.objects;
--   -- bucket は、中の写真を画面（Storage）で消してから：delete from storage.buckets where id = 'teacher-photos';
--   drop function if exists public.start_teacher_survey_round(text, jsonb, jsonb, timestamptz, timestamptz, jsonb);
--   drop function if exists public.set_teacher_survey_teachers(jsonb);
--   drop function if exists public.teacher_survey_result(uuid, text);
--   drop function if exists public.submit_teacher_survey(uuid, jsonb);
--   drop function if exists public.my_teacher_survey(uuid);
--   drop function if exists app_hidden.teacher_photo_readable(text);
--   drop function if exists app_hidden.teacher_survey_def_problem(jsonb);
--   drop policy if exists "teacher eval mark only via function (update)" on public.survey_responses;
--   drop policy if exists "teacher eval mark only via function (insert)" on public.survey_responses;
--   drop table if exists public.teacher_survey_answers;   -- ★答えが消える。消す前に書き出すこと
--   drop table if exists public.teacher_survey_targets;
--   drop table if exists public.teacher_survey_slots;
--   drop table if exists public.teacher_survey_teachers;
--   delete from public.staff_caps   where cap_key in ('teacher_survey.read', 'teacher_survey.manage');
--   delete from public.capabilities where key     in ('teacher_survey.read', 'teacher_survey.manage');
--   commit;
--   ★回（survey_rounds の 'teacher_eval'）と「出した」の印（survey_responses）は残る。消さずに close_survey_round(回, true) で取り消す
-- =====================================================================
