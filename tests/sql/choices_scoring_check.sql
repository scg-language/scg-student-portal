-- 4択・3択の採点（submit_attempt）の検査（2026-12-21）。
-- もとは tests/test_choices.py の --live が本物の提出で見ていた。受験記録のある教材は
-- db/2026-12-12_protect_quiz_attempts.sql から消せないので、ロールバックする形へ移した。
-- ★最後に必ず例外で止める＝何も残らない（ロールバック）
--   流し方：このファイルだけを begin; … rollback; で包んで流す（Supabase MCP の execute_sql でよい）
--   結果は例外の文言 'RESULT ...' に出る。NG が1つでもあれば文言に NG が入る
--   ★値は出さない（出すのは OK/NG と件数だけ）
do $$
declare
  v_s uuid; v_set uuid; v_q4 uuid; v_q3 uuid;
  r text := ''; n int; j jsonb;
begin
  -- ★学生は既存のダミー（学籍番号が7けたの数字でない学生＝s001 など）を使う
  select id into v_s from public.profiles
   where role = 'student' and status = 'active' and student_no !~ '^\d{7}$' order by student_no limit 1;
  r := r || case when v_s is not null then ' 0a:OK' else ' 0a:NG(ダミーが足りない)' end;

  -- 下ごしらえ：公開中のダミーの教材に、4択（正解=4）と3択（正解=3）を1問ずつ
  insert into public.quiz_sets (title, lesson, is_open) values ('検査用ダミー（採点）', 'test', true) returning id into v_set;
  insert into public.questions (quiz_set_id, seq, prompt) values (v_set, 1, 'ダミー設問1') returning id into v_q4;
  insert into public.questions (quiz_set_id, seq, prompt) values (v_set, 2, 'ダミー設問2') returning id into v_q3;
  insert into public.question_choices (question_id, idx, label)
    select v_q4, i, 'えらぶ' || i from generate_series(1, 4) i;
  insert into public.question_choices (question_id, idx, label)
    select v_q3, i, 'えらぶ' || i from generate_series(1, 3) i;
  insert into public.question_answers (question_id, correct_idx) values (v_q4, 4), (v_q3, 3);

  perform set_config('request.jwt.claims', json_build_object('sub', v_s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- 1a 4択・3択が正しく採点される（両方正解=2/2）
  j := public.submit_attempt(v_set, jsonb_build_object(v_q4::text, 4, v_q3::text, 3), 1000, null);
  r := r || case when (j->>'score')::int = 2 and (j->>'total')::int = 2 then ' 1a:OK' else ' 1a:NG' end;

  -- 1b 外した分は加点されない（1/2）
  j := public.submit_attempt(v_set, jsonb_build_object(v_q4::text, 1, v_q3::text, 3), 1000, null);
  r := r || case when (j->>'score')::int = 1 and (j->>'total')::int = 2 then ' 1b:OK' else ' 1b:NG' end;

  execute 'reset role';

  -- 1c 受験記録は提出した数だけできている
  select count(*) into n from public.attempts where quiz_set_id = v_set;
  r := r || case when n = 2 then ' 1c:OK' else ' 1c:NG' end;

  raise exception 'RESULT%', r;
end $$;
