-- 回の「設問の写し」の取り直しの検査（2026-12-11・db/2026-12-11_survey_round_snapshot_retake.sql）。
-- ★最後に必ず例外で止める＝何も残らない（ロールバック）
--   流し方（適用前）：db/2026-12-11_survey_round_snapshot_retake.sql の begin と commit の「あいだ」をこのファイルの上に貼り、
--           全体を begin; … rollback; で包んで1回で流す（Supabase MCP の execute_sql でよい）
--   流し方（適用後）：このファイルだけを begin; … rollback; で包んで流す
--   結果は例外の文言 'RESULT ...' に出る。NG が1つでもあれば文言に NG が入る
--   ★学生はダミー（DEMO-B）から選ぶ（本物の学生は 12/8 から同じ DB にいる。並べ方しだいで本物に当たるため）。
--     職員は role ごとに student_no の若い1人。作る回・定義・回答・記録は全部ロールバックされる
do $$
declare
  v_m uuid; v_t uuid; v_s uuid;
  r text := ''; n int; j jsonb; d jsonb; ts timestamptz; ts2 timestamptz;
  v_a uuid; v_c uuid; v_key text;
  v_tag text := to_char(clock_timestamp(), 'YYYYMMDD-HH24MISS.US');
  v_def  jsonb := '{"key":"test_ui","title":{"ja":"取り直しの検査"},"q":[{"k":"q1","t":"select","l":{"ja":"質問"},"o":[{"v":"a","ja":"はい"},{"v":"b","ja":"いいえ"}]}]}';
  v_def2 jsonb := '{"title":{"ja":"直した版"},"q":[{"k":"q1","t":"select","l":{"ja":"質問"},"o":[{"v":"a","ja":"はい"},{"v":"b","ja":"いいえ"},{"v":"c","ja":"わからない"}]}]}';
  v_def3 jsonb := '{"title":{"ja":"もう一度"},"q":[{"k":"q2","t":"text","l":{"ja":"別の質問"}}]}';
begin
  select id into v_m from public.profiles where role = 'master'  order by student_no limit 1;
  select id into v_t from public.profiles where role = 'teacher' order by student_no limit 1;
  select id into v_s from public.profiles where role = 'student' and class_name = 'DEMO-B' order by student_no limit 1;
  if v_s is null then raise exception 'RESULT NG ダミーの学生（DEMO-B）が見つからない'; end if;

  update public.profiles set bundle = null where id in (v_m, v_t);     -- マスター＝常勤／先生＝先生、の素の形で試す

  -- 1 常勤：コードの定義の回をはじめて、写しを保存（ここまでは 11/24 のまま）
  perform set_config('request.jwt.claims', json_build_object('sub', v_m, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  j := public.start_survey_round('test_ui', '取り直しの検査A ' || v_tag, '{}', array[v_s], now() + interval '20 minutes');
  v_a := (j->>'round_id')::uuid;
  j := public.save_survey_round_def(v_a, v_def);
  select def_snapshot, def_snapshot_at into d, ts from public.survey_rounds where id = v_a;
  r := r || case when (j->>'saved')::boolean and d = v_def - 'key' then ' 1:OK' else ' 1:NG' end;

  -- 2 常勤：回答0件なら取り直せる（中身が変わる・changed=true）
  j := public.retake_survey_round_def(v_a, v_def2);
  select def_snapshot, def_snapshot_at into d, ts2 from public.survey_rounds where id = v_a;
  r := r || case when (j->>'changed')::boolean and d = v_def2 and ts2 is not null then ' 2:OK' else ' 2:NG' end;

  -- 3 常勤：同じ中身なら何もしない（changed=false）
  j := public.retake_survey_round_def(v_a, v_def2);
  r := r || case when (j->>'changed')::boolean = false then ' 3:OK' else ' 3:NG' end;

  -- 4 常勤：取り直しの口を通さず、表へ直接は今までどおり変えられない
  begin update public.survey_rounds set def_snapshot = v_def3 where id = v_a; r := r || ' 4:NG';
  exception when sqlstate '23514' or sqlstate '42501' then r := r || ' 4:OK'; end;

  -- 5 常勤：壊れた形は断る
  begin perform public.retake_survey_round_def(v_a, '{"title":{"ja":"x"},"q":[]}'::jsonb); r := r || ' 5:NG';
  exception when sqlstate '22023' then r := r || ' 5:OK'; end;
  execute 'reset role';

  -- 6 学生・先生（非常勤）：取り直せない
  perform set_config('request.jwt.claims', json_build_object('sub', v_s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.retake_survey_round_def(v_a, v_def3); r := r || ' 6a:NG';
  exception when sqlstate '42501' then r := r || ' 6a:OK'; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_t, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.retake_survey_round_def(v_a, v_def3); r := r || ' 6b:NG';
  exception when sqlstate '42501' then r := r || ' 6b:OK'; end;
  execute 'reset role';
  select def_snapshot into d from public.survey_rounds where id = v_a;
  r := r || case when d = v_def2 then ' 6c:OK' else ' 6c:NG' end;

  -- 7 管理者の権限（SQL エディタ）でも、合図なしでは変えられない
  begin update public.survey_rounds set def_snapshot = v_def3 where id = v_a; r := r || ' 7:NG';
  exception when sqlstate '23514' then r := r || ' 7:OK'; end;

  -- 8 取り直しが操作の記録に1行
  select count(*) into n from public.audit_log where action = 'survey.round.retake_def' and target_id = v_a::text;
  r := r || case when n = 1 then ' 8:OK' else ' 8:NG(' || n || ')' end;

  -- 9 回答が1件入ったら、取り直せない（写しはそのまま）
  insert into public.survey_responses (student_id, round_id, survey_key, answers)
  values (v_s, v_a, 'test_ui', '{"q1":"c"}'::jsonb);
  perform set_config('request.jwt.claims', json_build_object('sub', v_m, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform public.retake_survey_round_def(v_a, v_def3); r := r || ' 9a:NG';
  exception when sqlstate '23514' then r := r || ' 9a:OK'; end;
  execute 'reset role';
  select def_snapshot into d from public.survey_rounds where id = v_a;
  r := r || case when d = v_def2 then ' 9b:OK' else ' 9b:NG' end;
  -- 9c 合図を自分で立てても（SQL エディタ）、回答があれば通らない
  perform set_config('app.retake_survey_round', v_a::text, true);
  begin update public.survey_rounds set def_snapshot = v_def3 where id = v_a; r := r || ' 9c:NG';
  exception when sqlstate '23514' then r := r || ' 9c:OK'; end;
  perform set_config('app.retake_survey_round', '', true);

  -- 10 取り消した回は取り直せない（回答を消して0件にしてから試す）
  delete from public.survey_responses where round_id = v_a;
  update public.survey_rounds set opens_at = opens_at - interval '1 hour' where id = v_a;
  perform set_config('request.jwt.claims', json_build_object('sub', v_m, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.close_survey_round(v_a, true);
  begin perform public.retake_survey_round_def(v_a, v_def3); r := r || ' 10:NG';
  exception when sqlstate '22023' then r := r || ' 10:OK'; end;

  -- 11 画面で作った定義の回：送った中身は使わず survey_defs から写し直す（同じなので changed=false）
  j := public.save_survey_def(null, v_def);
  v_key := j->>'survey_key';
  perform public.set_survey_def_status(v_key, 'published');
  j := public.start_survey_round(v_key, '取り直しの検査C ' || v_tag, '{}', array[v_s], now() + interval '20 minutes');
  v_c := (j->>'round_id')::uuid;
  j := public.retake_survey_round_def(v_c, v_def3);
  select def_snapshot into d from public.survey_rounds where id = v_c;
  r := r || case when (j->>'changed')::boolean = false and d = (select def from public.survey_defs where survey_key = v_key)
                 then ' 11:OK' else ' 11:NG' end;

  -- 12 無い回は断る
  begin perform public.retake_survey_round_def(gen_random_uuid(), v_def2); r := r || ' 12:NG';
  exception when sqlstate '22023' then r := r || ' 12:OK'; end;
  execute 'reset role';

  raise exception 'RESULT%', r;
end $$;
