-- 教材の削除から受験記録を守る（db/2026-12-12_protect_quiz_attempts.sql）の検査（2026-12-21）。
-- ★最後に必ず例外で止める＝何も残らない（ロールバック）
--   流し方（適用前）：db/2026-12-12_protect_quiz_attempts.sql の、begin と commit の「あいだ」を
--           このファイルの上に貼り、全体を begin; … rollback; で包んで1回で流す
--           🔴 貼るときに commit; の行を入れない（入れると取り消されずに残る。流す前に目で見ること）
--   流し方（適用後）：このファイルだけを begin; … rollback; で包んで流す
--   結果は例外の文言 'RESULT ...' に出る。NG が1つでもあれば文言に NG が入る
--   ★値は出さない（出すのは OK/NG と件数だけ）
--   ★同時の提出と削除（2つの接続で試すもの）は、ここでは見られない。見るのは権限・制約・関数の順だけ
do $$
declare
  v_m uuid; v_s uuid;
  v_used uuid; v_empty uuid; v_new uuid;
  r text := ''; n int; j jsonb;
  claims_m text; claims_s text;
begin
  select id into v_m from public.profiles where role = 'master' order by student_no limit 1;
  -- ★学生は既存のダミー（学籍番号が7けたの数字でない学生＝s001 など）を使う
  select id into v_s from public.profiles
   where role = 'student' and status = 'active' and student_no !~ '^\d{7}$' order by student_no limit 1;
  update public.profiles set bundle = null where id = v_m;            -- マスター＝常勤の束で試す
  -- 人ごとの足し引き（staff_caps）は見ない。消す権限が無ければ 3a が NG になって分かる
  r := r || case when v_m is not null and v_s is not null then ' 0a:OK' else ' 0a:NG(ダミーが足りない)' end;
  claims_m := json_build_object('sub', v_m, 'role', 'authenticated')::text;
  claims_s := json_build_object('sub', v_s, 'role', 'authenticated')::text;

  -- 下ごしらえ：受験記録が1件ある教材と、0件の教材
  insert into public.quiz_sets (title) values ('検査用 受験あり') returning id into v_used;
  insert into public.quiz_sets (title) values ('検査用 受験なし') returning id into v_empty;
  insert into public.attempts (student_id, quiz_set_id, score, total) values (v_s, v_used, 1, 1);

  -- 0b 外部キーは「消させない・後回しにしない」になっている
  select count(*) into n from pg_constraint
   where conname = 'attempts_quiz_set_id_fkey' and conrelid = 'public.attempts'::regclass
     and confdeltype = 'r' and not condeferrable;
  r := r || case when n = 1 then ' 0b:OK' else ' 0b:NG' end;

  -- 1 編集できる人（常勤のマスター）：表を直接消せない。足す・直すは今までどおり
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  begin delete from public.quiz_sets where id = v_empty; r := r || ' 1a:NG';
  exception when sqlstate '42501' then r := r || ' 1a:OK'; end;
  begin delete from public.quiz_sets where id = v_used; r := r || ' 1b:NG';
  exception when sqlstate '42501' then r := r || ' 1b:OK'; end;
  update public.quiz_sets set title = '検査用 受験なし（直した）' where id = v_empty;
  get diagnostics n = row_count;
  r := r || case when n = 1 then ' 1c:OK' else ' 1c:NG' end;
  begin
    insert into public.quiz_sets (title) values ('検査用 画面から足す') returning id into v_new;
    r := r || case when v_new is not null then ' 1d:OK' else ' 1d:NG' end;
  exception when others then r := r || ' 1d:NG'; end;

  -- 2 決まった口（delete_quiz_set）：受験記録があれば断る。記録は残る
  begin perform public.delete_quiz_set(v_used); r := r || ' 2a:NG';
  exception when sqlstate '23503' then r := r || ' 2a:OK'; end;
  execute 'reset role';
  select count(*) into n from public.attempts where quiz_set_id = v_used;
  r := r || case when n = 1 then ' 2b:OK' else ' 2b:NG' end;

  -- 3 決まった口：受験記録が0件なら消せる。戻り値の形は今までどおり
  perform set_config('request.jwt.claims', claims_m, true);
  execute 'set local role authenticated';
  j := public.delete_quiz_set(v_empty);
  r := r || case when (j->>'ok')::boolean and j ? 'title' and j ? 'questions' then ' 3a:OK' else ' 3a:NG' end;
  begin perform public.delete_quiz_set(v_empty); r := r || ' 3b:NG';
  exception when sqlstate '22023' then r := r || ' 3b:OK'; end;        -- もう無い
  execute 'reset role';
  select count(*) into n from public.quiz_sets where id = v_empty;
  r := r || case when n = 0 then ' 3c:OK' else ' 3c:NG' end;

  -- 4 学生：直接も、決まった口も使えない
  perform set_config('request.jwt.claims', claims_s, true);
  execute 'set local role authenticated';
  begin delete from public.quiz_sets where id = v_new; r := r || ' 4a:NG';
  exception when sqlstate '42501' then r := r || ' 4a:OK'; end;
  begin perform public.delete_quiz_set(v_new); r := r || ' 4b:NG';
  exception when sqlstate '42501' then r := r || ' 4b:OK'; end;
  execute 'reset role';

  -- 5 未ログイン（anon）：直接も、決まった口も使えない
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin delete from public.quiz_sets where id = v_new; r := r || ' 5a:NG';
  exception when sqlstate '42501' then r := r || ' 5a:OK'; end;
  begin perform public.delete_quiz_set(v_new); r := r || ' 5b:NG';
  exception when sqlstate '42501' then r := r || ' 5b:OK'; end;
  execute 'reset role';

  -- 6 強い権限（SQL を直接流す人）でも、受験記録がある教材は外部キーが断る
  --   （断り方の番号は Postgres の版で 23503 か 23001 のどちらか）
  begin delete from public.quiz_sets where id = v_used; r := r || ' 6a:NG';
  exception when foreign_key_violation or restrict_violation then r := r || ' 6a:OK'; end;
  select count(*) into n from public.attempts where quiz_set_id = v_used;
  r := r || case when n = 1 then ' 6b:OK' else ' 6b:NG' end;

  raise exception 'RESULT%', r;
end $$;
