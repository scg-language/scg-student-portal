-- staff_initial_password の検査（2026-12-03）。★最後に必ず例外で止める＝何も残らない（ロールバック）
--   流し方（適用前）：db/2026-12-03_staff_initial_password.sql の begin と commit の「あいだ」をこのファイルの上に貼り、
--           全体を begin; … rollback; で包んで1回で流す（Supabase MCP の execute_sql でよい）
--   流し方（適用後）：このファイルだけを begin; … rollback; で包んで流す
--   結果は例外の文言 'RESULT ...' に出る。NG が1つでもあれば文言に NG が入る
--   ★既存のデモ（m001・t001・student_no の若い学生1人）のパスワードのハッシュを、この中だけで書き換えて試す。
--     全体がロールバックされるので本番の値は変わらない
do $$
declare
  v_m uuid; v_mno text; v_t uuid; v_tno text; v_s uuid; v_sno text;
  r text := ''; b boolean;
begin
  select id, student_no into v_m, v_mno from public.profiles where role = 'master'  order by student_no limit 1;
  select id, student_no into v_t, v_tno from public.profiles where role = 'teacher' order by student_no limit 1;
  select id, student_no into v_s, v_sno from public.profiles where role = 'student' order by student_no limit 1;

  -- はじめのパスワード（scg＋ID）にしておく
  update auth.users set encrypted_password = extensions.crypt('scg' || lower(v_mno), extensions.gen_salt('bf')) where id = v_m;
  update auth.users set encrypted_password = extensions.crypt('scg' || lower(v_tno), extensions.gen_salt('bf')) where id = v_t;
  update auth.users set encrypted_password = extensions.crypt('scg' || lower(v_sno), extensions.gen_salt('bf')) where id = v_s;

  -- 1 マスター：はじめのパスワードなら true（今回足したところ）
  perform set_config('request.jwt.claims', json_build_object('sub', v_m, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  b := public.my_password_is_initial();
  r := r || case when b then ' 1:OK' else ' 1:NG' end;
  execute 'reset role';

  -- 2 先生も同じ
  perform set_config('request.jwt.claims', json_build_object('sub', v_t, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  b := public.my_password_is_initial();
  r := r || case when b then ' 2:OK' else ' 2:NG' end;
  execute 'reset role';

  -- 3 学生は今までどおり true
  perform set_config('request.jwt.claims', json_build_object('sub', v_s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  b := public.my_password_is_initial();
  r := r || case when b then ' 3:OK' else ' 3:NG' end;
  execute 'reset role';

  -- 4 マスターが決め直したら false
  update auth.users set encrypted_password = extensions.crypt('Kotoba2026x', extensions.gen_salt('bf')) where id = v_m;
  perform set_config('request.jwt.claims', json_build_object('sub', v_m, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  b := public.my_password_is_initial();
  r := r || case when b = false then ' 4:OK' else ' 4:NG' end;
  execute 'reset role';

  -- 5 ほかの人の ID の形（scg＋別の ID）では true にならない
  update auth.users set encrypted_password = extensions.crypt('scg' || lower(v_tno), extensions.gen_salt('bf')) where id = v_m;
  perform set_config('request.jwt.claims', json_build_object('sub', v_m, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  b := public.my_password_is_initial();
  r := r || case when b = false then ' 5:OK' else ' 5:NG' end;
  execute 'reset role';

  -- 6 未ログイン（anon）は呼べない
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin perform public.my_password_is_initial(); r := r || ' 6:NG';
  exception when sqlstate '42501' then r := r || ' 6:OK'; end;
  execute 'reset role';

  raise exception 'RESULT%', r;
end $$;
