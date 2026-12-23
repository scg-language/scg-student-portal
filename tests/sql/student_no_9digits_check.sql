-- 学籍番号に9桁を足したあとの検査（2026-12-23）。★読むだけ＝何も書かない。学生の値は出さない（OK/NG だけ）
--   流し方：db/2026-12-23_student_no_9digits.sql を適用したあとに、このまま流す。1行で全部 OK なら合格
--   適用前に流すと N3・N4 だけ NG になる
select
  case when app_hidden.normalize_student_no('2604999')      = '2604999'
        and app_hidden.normalize_student_no('26-04999')     = '2604999'
        and app_hidden.normalize_student_no('２６－０４９９９') = '2604999'   then 'OK' else 'NG' end as n1_7digits,
  case when app_hidden.normalize_student_no('26049990')   is null
        and app_hidden.normalize_student_no('260499')     is null
        and app_hidden.normalize_student_no('2504019990') is null
        and app_hidden.normalize_student_no('s001')       is null
        and app_hidden.normalize_student_no('m001')       is null
        and app_hidden.normalize_student_no('')           is null
        and app_hidden.normalize_student_no(null)         is null            then 'OK' else 'NG' end as n2_rejected,
  case when app_hidden.normalize_student_no('250401999')    = '250401999'
        and app_hidden.normalize_student_no('25-0401999')   = '250401999'    then 'OK' else 'NG' end as n3_9digits,
  case when app_hidden.normalize_student_no('２５－０４０１９９９') = '250401999'
        and app_hidden.normalize_student_no(' 25 0401999 ') = '250401999'    then 'OK' else 'NG' end as n4_9digits_fullwidth,
  -- いまいる学生の番号は、直しても1人も変わらない（ダミーは null のまま）
  case when not exists (select 1 from public.profiles p
                         where p.role = 'student' and p.student_no ~ '^[0-9]+$'
                           and app_hidden.normalize_student_no(p.student_no) is distinct from p.student_no)
                                                                             then 'OK' else 'NG' end as a1_existing_same,
  case when not has_function_privilege('anon', 'app_hidden.normalize_student_no(text)', 'execute')
        and has_function_privilege('authenticated', 'app_hidden.normalize_student_no(text)', 'execute')
                                                                             then 'OK' else 'NG' end as p1_grants;
