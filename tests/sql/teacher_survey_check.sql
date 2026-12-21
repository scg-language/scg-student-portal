-- 講師アンケート（db/2026-12-21_teacher_survey.sql）の検査（2026-12-21）。★最後に必ず例外で止める＝何も残らない（ロールバック）
--   流し方（適用前）：db/2026-12-21_teacher_survey.sql の begin と commit の「あいだ」をこのファイルの上に貼り、
--           全体を begin; … rollback; で包んで1回で流す（Supabase MCP の execute_sql でよい）
--           🔴 貼るときに commit; の行を入れない（入れると取り消されずに残る。流す前に目で見ること）
--   流し方（適用後）：このファイルだけを begin; … rollback; で包んで流す
--   結果は例外の文言 'RESULT ...' に出る。NG が1つでもあれば文言に NG が入る
--   ★ダミーの学生（学籍番号が7けたの数字でない学生）だけのクラスを使う。値は出さない（出すのは OK/NG と件数だけ）
--   ★マスターのダミーの束・人ごとの足し算・学生の在籍を書き換えるが、全体がロールバックされるので本番の値は変わらない
do $$
declare
  v_m uuid; v_f uuid; v_t uuid;
  v_s uuid; v_no text; v_s2 uuid; v_x uuid; v_y uuid;
  v_class text; v_xclass text; v_yclass text;
  v_ta uuid; v_tb uuid; v_tc uuid;
  v_round uuid; v_round2 uuid;
  v_def jsonb;
  r text := ''; n int; n0 int; j jsonb; ok boolean;
  claims_m text; claims_f text; claims_t text; claims_s text; claims_s2 text; claims_x text; claims_y text;
begin
  -- ダミーだけのクラス（7けたの番号の学生が1人もいないクラス・在籍2人以上）を3つ
  select jsonb_agg(class_name order by class_name) into v_def
    from (select class_name from public.profiles
           where role = 'student' and class_name is not null
           group by class_name
          having bool_and(student_no !~ '^\d{7}$') and count(*) filter (where status = 'active') >= 2
           order by class_name limit 3) x;
  v_class  := v_def->>0;
  v_xclass := v_def->>1;
  v_yclass := v_def->>2;

  select id into v_m from public.profiles where role = 'master'  order by student_no limit 1;
  select id into v_f from public.profiles where role = 'master'  and id <> v_m order by student_no limit 1;
  select id into v_t from public.profiles where role = 'teacher' order by student_no limit 1;
  select id, student_no into v_s, v_no from public.profiles
   where role = 'student' and status = 'active' and class_name = v_class order by student_no limit 1;
  select id into v_s2 from public.profiles
   where role = 'student' and status = 'active' and class_name = v_class and id <> v_s order by student_no limit 1;
  select id into v_x from public.profiles
   where role = 'student' and status = 'active' and class_name = v_xclass order by student_no limit 1;
  select id into v_y from public.profiles
   where role = 'student' and status = 'active' and class_name = v_yclass order by student_no limit 1;
  claims_m  := json_build_object('sub', v_m,  'role', 'authenticated')::text;
  claims_f  := json_build_object('sub', v_f,  'role', 'authenticated')::text;
  claims_t  := json_build_object('sub', v_t,  'role', 'authenticated')::text;
  claims_s  := json_build_object('sub', v_s,  'role', 'authenticated')::text;
  claims_s2 := json_build_object('sub', v_s2, 'role', 'authenticated')::text;
  claims_x  := json_build_object('sub', v_x,  'role', 'authenticated')::text;
  claims_y  := json_build_object('sub', v_y,  'role', 'authenticated')::text;
  r := r || case when v_m is not null and v_f is not null and v_t is not null and v_s is not null
                  and v_s2 is not null and v_x is not null and v_y is not null
                 then ' 0a:OK' else ' 0a:NG(ダミーが足りない)' end;

  -- 準備：v_m＝情報管理者／v_f＝常勤（束 null）
  update public.profiles set bundle = 'info_admin' where id = v_m;
  update public.profiles set bundle = null         where id = v_f;
  delete from public.staff_caps where profile_id in (v_m, v_f, v_t) and cap_key like 'teacher_survey.%';

  -- 1 できることは2つ増え、どの束にも入っていない（情報管理者にも自動では付かない）
  select count(*) into n  from public.capabilities where key in ('teacher_survey.read', 'teacher_survey.manage');
  select count(*) into n0 from public.cap_bundles  where cap_key in ('teacher_survey.read', 'teacher_survey.manage');
  r := r || case when n = 2 and n0 = 0 then ' 1a:OK' else ' 1a:NG' end;

  -- 2 付けていない情報管理者は、見る・入れる・始める のどれもできない
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  r := r || case when not ('teacher_survey.read' = any(public.my_caps())) then ' 2a:OK' else ' 2a:NG' end;
  begin perform public.set_teacher_survey_teachers('[{"label":"検査A","name":"検査A先生"}]'); r := r || ' 2b:NG';
  exception when sqlstate '42501' then r := r || ' 2b:OK'; end;
  begin perform public.teacher_survey_result(gen_random_uuid(), 'view'); r := r || ' 2c:NG';
  exception when sqlstate '42501' then r := r || ' 2c:OK'; end;
  execute 'reset role';

  -- ここから v_m に2つとも付ける（ロールバックで元に戻る）
  insert into public.staff_caps (profile_id, cap_key, granted) values
    (v_m, 'teacher_survey.read', true), (v_m, 'teacher_survey.manage', true)
  on conflict (profile_id, cap_key) do update set granted = true;

  -- 3 先生の札を入れる（3人。2人は写真あり）
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  j := public.set_teacher_survey_teachers(
         '[{"label":"検査A","name":"検査A先生","kana":"けんさA せんせい","photo":"chk/a.jpg"},
           {"label":"検査B","name":"検査B先生","photo":"chk/b.jpg"},
           {"label":"検査C","name":"検査C先生","photo":null}]');
  r := r || case when (j->>'teachers')::int = 3 and (j->>'with_photo')::int = 2 then ' 3a:OK' else ' 3a:NG' end;
  -- 同じ label をもう一度＝上書き（行は増えない）
  j := public.set_teacher_survey_teachers('[{"label":"検査C","name":"検査C先生","photo":"chk/c.png"}]');
  execute 'reset role';
  select count(*) into n from public.teacher_survey_teachers where label in ('検査A', '検査B', '検査C');
  r := r || case when n = 3 and exists (select 1 from public.teacher_survey_teachers where label = '検査C' and photo_key = 'chk/c.png')
                 then ' 3b:OK' else ' 3b:NG' end;
  select id into v_ta from public.teacher_survey_teachers where label = '検査A';
  select id into v_tb from public.teacher_survey_teachers where label = '検査B';
  select id into v_tc from public.teacher_survey_teachers where label = '検査C';
  -- 写真の鍵に日本語やパスの上り（..）は入らない
  begin update public.teacher_survey_teachers set photo_key = '検査.jpg' where id = v_ta; r := r || ' 3c:NG';
  exception when sqlstate '23514' then r := r || ' 3c:OK'; end;

  -- 質問の写し（2問。q2 は 5・3・1 だけ）
  v_def := '{"intro":{"ja":"検査"},"not_taken":{"ja":"受けたことがない"},
             "q":[{"k":"q1","t":{"ja":"質問1"},"o":[{"v":5,"l":{"ja":"5"}},{"v":4,"l":{"ja":"4"}},{"v":3,"l":{"ja":"3"}},{"v":2,"l":{"ja":"2"}},{"v":1,"l":{"ja":"1"}}]},
                  {"k":"q2","t":{"ja":"質問2"},"note":{"ja":"注"},"o":[{"v":5,"l":{"ja":"5"}},{"v":3,"l":{"ja":"3"}},{"v":1,"l":{"ja":"1"}}]}]}';

  -- 4 回を始める：始められない形
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  begin perform public.start_teacher_survey_round('検査 回0', '{"q":[]}'::jsonb,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[1]'::jsonb)));
        r := r || ' 4a:NG';
  exception when sqlstate '22023' then r := r || ' 4a:OK'; end;
  -- 項目が無い写し（q が無い・選択肢の値が無い）も断る
  begin perform public.start_teacher_survey_round('検査 回0', '{"intro":{"ja":"x"}}'::jsonb,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[1]'::jsonb)));
        r := r || ' 4a2:NG';
  exception when sqlstate '22023' then r := r || ' 4a2:OK'; end;
  begin perform public.start_teacher_survey_round('検査 回0',
          '{"q":[{"k":"q1","t":{"ja":"x"},"o":[{"l":{"ja":"a"}},{"v":1,"l":{"ja":"b"}}]}]}'::jsonb,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[1]'::jsonb)));
        r := r || ' 4a3:NG';
  exception when sqlstate '22023' then r := r || ' 4a3:OK'; end;
  begin perform public.start_teacher_survey_round('検査 回0', v_def,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A')));
        r := r || ' 4a4:NG';     -- 曜日が無い
  exception when sqlstate '22023' then r := r || ' 4a4:OK'; end;
  begin perform public.start_teacher_survey_round('検査 回0', v_def,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '札の無い先生', 'days', '[1]'::jsonb)));
        r := r || ' 4b:NG';
  exception when sqlstate '22023' then r := r || ' 4b:OK'; end;
  begin perform public.start_teacher_survey_round('検査 回0', v_def,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[6]'::jsonb)));
        r := r || ' 4c:NG';
  exception when sqlstate '23514' then r := r || ' 4c:OK'; end;

  -- 4d 始める：v_class＝A（月）・B（火・木）／v_xclass＝C（水）。受付は1時間前から（同じ取引の中で閉じられるように）
  j := public.start_teacher_survey_round('検査 回1', v_def,
         jsonb_build_array(
           jsonb_build_object('class', v_class,  'label', '検査A', 'days', '[1]'::jsonb),
           jsonb_build_object('class', v_class,  'label', '検査B', 'days', '[4, 2]'::jsonb),
           jsonb_build_object('class', v_xclass, 'label', '検査C', 'days', '[3]'::jsonb)),
         now() - interval '1 hour', now() + interval '1 day');
  v_round := (j->>'round_id')::uuid;
  execute 'reset role';
  select count(*) into n0 from public.profiles
   where role = 'student' and status = 'active' and class_name in (v_class, v_xclass);
  r := r || case when v_round is not null and (j->>'classes')::int = 2 and (j->>'slots')::int = 3 and (j->>'students')::int = n0
                 then ' 4d:OK' else ' 4d:NG' end;
  -- 回は今のアンケートの回に乗っている（対象＝学生の一覧・質問の写しつき）・曜日は並べ直して入る
  r := r || case when exists (select 1 from public.survey_rounds where id = v_round and survey_key = 'teacher_eval'
                                and cardinality(class_names) = 0 and cardinality(student_ids) = n0
                                and def_snapshot = v_def and def_snapshot_at is not null)
                  and exists (select 1 from public.teacher_survey_slots where round_id = v_round and teacher_id = v_tb and days = '{2,4}')
                 then ' 4e:OK' else ' 4e:NG' end;
  select count(*) into n from public.audit_log where action = 'teacher_survey.round.start' and target_id = v_round::text;
  r := r || case when n = 1 then ' 4f:OK' else ' 4f:NG' end;

  -- 5 学生：自分の（写しの）クラスの先生だけ。順番は担当の順
  perform set_config('request.jwt.claims', claims_s, true);
  execute 'set local role authenticated';
  j := public.my_teacher_survey(v_round);
  r := r || case when j->>'class_name' = v_class and jsonb_array_length(j->'teachers') = 2
                  and j->'teachers'->0->>'id' = v_ta::text and j->'teachers'->1->>'id' = v_tb::text
                  and j->'teachers'->1->'days' = '[2, 4]'::jsonb and j->'def' = v_def and j->'submitted_at' = 'null'::jsonb
                  and j->'teachers'->0->>'name' = '検査A先生' and j->'teachers'->0->>'kana' = 'けんさA せんせい'
                  and j->'teachers'->1->'kana' = 'null'::jsonb
                 then ' 5a:OK' else ' 5a:NG' end;
  -- 開いている回の一覧（今の関数）にも出る
  r := r || case when exists (select 1 from jsonb_array_elements(public.my_open_survey_rounds()) e where e->>'round_id' = v_round::text)
                 then ' 5b:OK' else ' 5b:NG' end;
  -- 表を直接は読めない（答えは権限なし・札と担当は0行）
  begin select count(*) into n from public.teacher_survey_answers; r := r || ' 5c:NG';
  exception when sqlstate '42501' then r := r || ' 5c:OK'; end;
  select count(*) into n  from public.teacher_survey_slots;
  select count(*) into n0 from public.teacher_survey_teachers;
  r := r || case when n = 0 and n0 = 0 then ' 5d:OK' else ' 5d:NG' end;
  -- 写真：自分のクラスの先生の分だけ
  r := r || case when app_hidden.teacher_photo_readable('chk/a.jpg') and app_hidden.teacher_photo_readable('chk/b.jpg')
                  and not app_hidden.teacher_photo_readable('chk/c.png') then ' 5e:OK' else ' 5e:NG' end;
  -- 見る・入れる・始める はできない
  begin perform public.teacher_survey_result(v_round, 'view'); r := r || ' 5f:NG';
  exception when sqlstate '42501' then r := r || ' 5f:OK'; end;
  begin perform public.set_teacher_survey_teachers('[{"label":"検査A","name":"x"}]'); r := r || ' 5g:NG';
  exception when sqlstate '42501' then r := r || ' 5g:OK'; end;

  -- 6 出す：断る形
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'a', '{"q1":5,"q2":3}'::jsonb)));
        r := r || ' 6a:NG';     -- 先生が足りない
  exception when sqlstate '22023' then r := r || ' 6a:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'a', '{"q1":5,"q2":3}'::jsonb),
          jsonb_build_object('t', v_tb, 'nt', true),
          jsonb_build_object('t', v_tc, 'nt', true)));
        r := r || ' 6b:NG';     -- ほかのクラスの先生が入っている
  exception when sqlstate '22023' then r := r || ' 6b:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'a', '{"q1":5,"q2":4}'::jsonb),
          jsonb_build_object('t', v_tb, 'nt', true)));
        r := r || ' 6c:NG';     -- q2 に無い値（4）
  exception when sqlstate '22023' then r := r || ' 6c:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'a', '{"q1":5}'::jsonb),
          jsonb_build_object('t', v_tb, 'nt', true)));
        r := r || ' 6d:NG';     -- 答えていない質問がある
  exception when sqlstate '22023' then r := r || ' 6d:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'a', '{"q1":5,"q2":3,"q9":1}'::jsonb),
          jsonb_build_object('t', v_tb, 'nt', true)));
        r := r || ' 6e:NG';     -- 写しに無い質問
  exception when sqlstate '22023' then r := r || ' 6e:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'a', '{"q1":5,"q2":3}'::jsonb),
          jsonb_build_object('t', v_ta, 'a', '{"q1":5,"q2":3}'::jsonb)));
        r := r || ' 6f:NG';     -- 同じ先生を2回（B が無い）
  exception when sqlstate '22023' then r := r || ' 6f:OK'; end;
  begin perform public.submit_teacher_survey(v_round, '{"t":1}'::jsonb); r := r || ' 6g:NG';
  exception when sqlstate '22023' then r := r || ' 6g:OK'; end;
  -- 「出した」の印を表へ直接は書けない（ほかのアンケートと同じ「本人のみ」でも、teacher_eval は断る）
  begin insert into public.survey_responses (student_id, survey_key, answers, round_id)
        values (v_s, 'teacher_eval', '{}'::jsonb, v_round);
        r := r || ' 6h:NG';
  exception when sqlstate '42501' then r := r || ' 6h:OK'; end;

  -- 7 出す：A は答える・B は受けたことがない
  j := public.submit_teacher_survey(v_round, jsonb_build_array(
         jsonb_build_object('t', v_ta, 'nt', false, 'a', '{"q1":5,"q2":3}'::jsonb),
         jsonb_build_object('t', v_tb, 'nt', true)));
  r := r || case when (j->>'ok')::boolean and (j->>'teachers')::int = 2 then ' 7a:OK' else ' 7a:NG' end;
  r := r || case when public.my_teacher_survey(v_round)->>'submitted_at' is not null then ' 7b:OK' else ' 7b:NG' end;
  -- 出し直し：A の答えが変わる（行は増えない）
  j := public.submit_teacher_survey(v_round, jsonb_build_array(
         jsonb_build_object('t', v_tb, 'a', '{"q1":2,"q2":1}'::jsonb),
         jsonb_build_object('t', v_ta, 'a', '{"q1":4,"q2":5}'::jsonb)));
  execute 'reset role';
  select count(*) into n from public.teacher_survey_answers where round_id = v_round and student_id = v_s;
  r := r || case when n = 2
                  and exists (select 1 from public.teacher_survey_answers where round_id = v_round and student_id = v_s
                                 and teacher_id = v_ta and not not_taken and vals = '{"q1":4,"q2":5}'::jsonb and class_name = v_class)
                  and exists (select 1 from public.teacher_survey_answers where round_id = v_round and student_id = v_s
                                 and teacher_id = v_tb and not not_taken and vals = '{"q1":2,"q2":1}'::jsonb)
                 then ' 7c:OK' else ' 7c:NG' end;
  -- 「出した」の印は1行・中身は空
  select count(*) into n from public.survey_responses where round_id = v_round and student_id = v_s;
  r := r || case when n = 1 and exists (select 1 from public.survey_responses where round_id = v_round and student_id = v_s
                                          and survey_key = 'teacher_eval' and answers = '{}'::jsonb)
                 then ' 7d:OK' else ' 7d:NG' end;

  -- 8 ほかのクラスの学生：C だけ／写真も C だけ
  perform set_config('request.jwt.claims', claims_x, true);
  execute 'set local role authenticated';
  j := public.my_teacher_survey(v_round);
  r := r || case when jsonb_array_length(j->'teachers') = 1 and j->'teachers'->0->>'id' = v_tc::text then ' 8a:OK' else ' 8a:NG' end;
  r := r || case when app_hidden.teacher_photo_readable('chk/c.png') and not app_hidden.teacher_photo_readable('chk/a.jpg')
                 then ' 8b:OK' else ' 8b:NG' end;
  -- 他人の答えを出させることはできない（自分の id で入る）
  j := public.submit_teacher_survey(v_round, jsonb_build_array(jsonb_build_object('t', v_tc, 'a', '{"q1":3,"q2":1}'::jsonb)));
  execute 'reset role';
  r := r || case when exists (select 1 from public.teacher_survey_answers where round_id = v_round and student_id = v_x and teacher_id = v_tc)
                 then ' 8c:OK' else ' 8c:NG' end;

  -- 9 対象でない学生（3つ目のクラス）：開けない・出せない・写真も見えない・一覧にも出ない
  perform set_config('request.jwt.claims', claims_y, true);
  execute 'set local role authenticated';
  begin perform public.my_teacher_survey(v_round); r := r || ' 9a:NG';
  exception when sqlstate '42501' then r := r || ' 9a:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(jsonb_build_object('t', v_tc, 'nt', true))); r := r || ' 9b:NG';
  exception when sqlstate '42501' then r := r || ' 9b:OK'; end;
  r := r || case when not app_hidden.teacher_photo_readable('chk/a.jpg') and not app_hidden.teacher_photo_readable('chk/c.png')
                 then ' 9c:OK' else ' 9c:NG' end;
  r := r || case when not exists (select 1 from jsonb_array_elements(public.my_open_survey_rounds()) e where e->>'round_id' = v_round::text)
                 then ' 9d:OK' else ' 9d:NG' end;
  execute 'reset role';

  -- 10 先生（非常勤）：答えは読めない。「出した」の印（時刻）は見える。写真・札・担当は見えない
  perform set_config('request.jwt.claims', claims_t, true);
  execute 'set local role authenticated';
  begin select count(*) into n from public.teacher_survey_answers; r := r || ' 10a:NG';
  exception when sqlstate '42501' then r := r || ' 10a:OK'; end;
  begin perform public.teacher_survey_result(v_round, 'view'); r := r || ' 10b:NG';
  exception when sqlstate '42501' then r := r || ' 10b:OK'; end;
  select count(*) into n from public.survey_responses where round_id = v_round;
  select count(*) into n0 from public.teacher_survey_slots;
  r := r || case when n = 2 and n0 = 0 and not app_hidden.teacher_photo_readable('chk/a.jpg') then ' 10c:OK' else ' 10c:NG' end;
  begin perform public.my_teacher_survey(v_round); r := r || ' 10d:NG';
  exception when sqlstate '42501' then r := r || ' 10d:OK'; end;
  execute 'reset role';

  -- 11 常勤（束 null＝fulltime）：提出の状況は見える・答えは見えない
  perform set_config('request.jwt.claims', claims_f, true);
  execute 'set local role authenticated';
  begin perform public.teacher_survey_result(v_round, 'view'); r := r || ' 11a:NG';
  exception when sqlstate '42501' then r := r || ' 11a:OK'; end;
  begin select count(*) into n from public.teacher_survey_answers; r := r || ' 11b:NG';
  exception when sqlstate '42501' then r := r || ' 11b:OK'; end;
  select count(*) into n from public.survey_responses where round_id = v_round;
  r := r || case when n = 2 then ' 11c:OK' else ' 11c:NG' end;
  execute 'reset role';

  -- 12 見る人（v_m）：名前つきの答え。開いた記録は10分に1行・書き出しは毎回1行・記録に中身は入らない
  select count(*) into n0 from public.audit_log where target_id = v_round::text and action in ('view.teacher_survey_result', 'export.teacher_survey');
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  j := public.teacher_survey_result(v_round, 'view');
  r := r || case when jsonb_array_length(j->'answers') = 3 and jsonb_array_length(j->'teachers') = 3
                  and jsonb_array_length(j->'slots') = 3 and j->'round'->'def' = v_def
                  and exists (select 1 from jsonb_array_elements(j->'targets') e where e->>'student_id' = v_s::text and e->>'student_no' = v_no)
                 then ' 12a:OK' else ' 12a:NG' end;
  perform public.teacher_survey_result(v_round, 'view');
  perform public.teacher_survey_result(v_round, 'export');
  begin perform public.teacher_survey_result(v_round, 'print'); r := r || ' 12b:NG';
  exception when sqlstate '22023' then r := r || ' 12b:OK'; end;
  -- 見る人は札・担当・対象を直接読める（答えの表は読めない）
  select count(*) into n from public.teacher_survey_slots where round_id = v_round;
  r := r || case when n = 3 and app_hidden.teacher_photo_readable('chk/c.png') then ' 12c:OK' else ' 12c:NG' end;
  begin select count(*) into n from public.teacher_survey_answers; r := r || ' 12d:NG';
  exception when sqlstate '42501' then r := r || ' 12d:OK'; end;
  execute 'reset role';
  select count(*) into n from public.audit_log where target_id = v_round::text and action = 'view.teacher_survey_result';
  select count(*) into n0 from public.audit_log where target_id = v_round::text and action = 'export.teacher_survey';
  r := r || case when n = 1 and n0 = 1 then ' 12e:OK' else ' 12e:NG' end;
  r := r || case when not exists (select 1 from public.audit_log
                                   where target_id = v_round::text and action like '%teacher_survey%'
                                     and exists (select 1 from jsonb_object_keys(detail) k
                                                  where k not in ('answers', 'students', 'classes', 'slots')))
                 then ' 12f:OK' else ' 12f:NG' end;

  -- 13 在籍でない学生は開けない・出せない
  update public.profiles set status = 'withdrawn' where id = v_s2;
  perform set_config('request.jwt.claims', claims_s2, true);
  execute 'set local role authenticated';
  begin perform public.my_teacher_survey(v_round); r := r || ' 13a:NG';
  exception when sqlstate '42501' then r := r || ' 13a:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'nt', true), jsonb_build_object('t', v_tb, 'nt', true)));
        r := r || ' 13b:NG';
  exception when sqlstate '42501' then r := r || ' 13b:OK'; end;
  execute 'reset role';

  -- 14 学生の一覧を渡して始める（クラス替えのあと）。番号の無い学生・担当に無いクラスは断る
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  begin perform public.start_teacher_survey_round('検査 回2', v_def,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[1]'::jsonb)),
          null, null, '[{"student_no":"2604999","class":"どこにもないクラス"}]'::jsonb);
        r := r || ' 14a:NG';
  exception when sqlstate '22023' then r := r || ' 14a:OK'; end;
  j := public.start_teacher_survey_round('検査 回2', v_def,
         jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[1]'::jsonb)),
         null, null, jsonb_build_array(jsonb_build_object('student_no', v_no, 'class', v_class)));
  v_round2 := (j->>'round_id')::uuid;
  r := r || case when (j->>'students')::int = 1 then ' 14b:OK' else ' 14b:NG' end;
  -- 同じ題名はもう作れない／同じクラスに同じ先生を2回は入れられない
  begin perform public.start_teacher_survey_round('検査 回3', v_def,
          jsonb_build_array(jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[1]'::jsonb),
                            jsonb_build_object('class', v_class, 'label', '検査A', 'days', '[2]'::jsonb)));
        r := r || ' 14c:NG';
  exception when sqlstate '23505' then r := r || ' 14c:OK'; end;
  execute 'reset role';

  -- 15 閉じたあと：開けない・出せない・学生は写真も見えない。答えは残る
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  perform public.close_survey_round(v_round, false);
  execute 'reset role';
  perform set_config('request.jwt.claims', claims_s, true);
  execute 'set local role authenticated';
  begin perform public.my_teacher_survey(v_round); r := r || ' 15a:NG';
  exception when sqlstate '22023' then r := r || ' 15a:OK'; end;
  begin perform public.submit_teacher_survey(v_round, jsonb_build_array(
          jsonb_build_object('t', v_ta, 'nt', true), jsonb_build_object('t', v_tb, 'nt', true)));
        r := r || ' 15b:NG';
  exception when sqlstate '22023' then r := r || ' 15b:OK'; end;
  -- ★検査A は上の「回2」（14b で始めた・締切なし＝開いたまま）にも出るので、学生から見えたままになる（仕様どおり）。回1 にしか出ない検査B で確かめる
  r := r || case when not app_hidden.teacher_photo_readable('chk/b.jpg') then ' 15c:OK' else ' 15c:NG' end;
  execute 'reset role';
  select count(*) into n from public.teacher_survey_answers where round_id = v_round;
  r := r || case when n = 3 then ' 15d:OK' else ' 15d:NG' end;

  -- 16 未ログイン（anon）は何も呼べない
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin perform public.my_teacher_survey(v_round2); r := r || ' 16a:NG';
  exception when sqlstate '42501' then r := r || ' 16a:OK'; end;
  begin perform public.teacher_survey_result(v_round2, 'view'); r := r || ' 16b:NG';
  exception when sqlstate '42501' then r := r || ' 16b:OK'; end;
  begin select count(*) into n from public.teacher_survey_teachers; r := r || ' 16c:NG';
  exception when sqlstate '42501' then r := r || ' 16c:OK'; end;
  execute 'reset role';

  -- 17 写真の置き場は非公開・決まり3つ
  r := r || case when exists (select 1 from storage.buckets where id = 'teacher-photos' and not public)
                  and (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
                         and policyname in ('teacher photos read', 'teacher photos upload', 'teacher photos replace')) = 3
                 then ' 17:OK' else ' 17:NG' end;

  raise exception 'RESULT%', r;
end $$;
