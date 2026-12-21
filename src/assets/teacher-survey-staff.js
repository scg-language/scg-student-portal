/* 講師アンケートの職員の側（2026-12-21）。DB は db/2026-12-21_teacher_survey.sql。学生の画面は assets/teacher-survey.js
 *
 *  ① 提出状況（出した／まだ）＝今のアンケートの画面がそのまま使う。ここは題名の定義（DEF）を渡すだけ。
 *     スマホ（master-phone.html）の defOf が講師アンケートの回を見つけられるように、defFor(key) を置く。
 *     「出した」の印は survey_responses（中身は空）。スマホは答えの中身を読まない作りのまま
 *  ② 結果（PC の master.html 左のメニュー「講師アンケートの結果」）＝見る権限（teacher_survey.read）を持つ人だけに出す。
 *     読むのは teacher_survey_result（開いたこと・書き出したことは DB が操作の記録に残す）
 *
 * 🔴 決めたこと（仕様 6章・12/16〜12/21 きあ・校長）
 *  ・1行に先生1人。名前の順。順位は付けない
 *  ・質問ごとの平均を主に見る。質問4は3段（5・3・1点）なので、4問の平均は目安
 *  ・「受けたことがない」は数に入れない（件数だけ別に出す）
 *  ・回答が5人未満のところは点を出さず「回答が少ない」
 *  ・クラスの平均との差を一緒に出す（点が甘い・からいクラスがあるため）。クラスの平均＝そのクラスの答え全部（ほかの先生の分を含む）。
 *    先生の差＝担当したクラスごとの差を、答えた人数で重みづけして合わせたもの
 *  ・先生本人には返さない（この画面は見る権限の人だけ）。文言はふつうの日本語（職員の画面）
 *  ・文字は textContent で入れる（innerHTML を使わない）。先生の名前・質問の文はリポに入れない（DB から来る）
 */
(function (root) {
  "use strict";
  const KEY = "teacher_eval", CAP = "teacher_survey.read", MIN_N = 5;
  const DEF = { key: KEY, teacherEval: true, title: { ja: "講師アンケート" } };   // 質問は持たない（中身は回の写し）
  const defFor = key => key === KEY ? DEF : null;
  const WD = ["日", "月", "火", "水", "木", "金", "土"];
  const plain = s => String(s == null ? "" : s).replace(/\$\{([^}]*)\}\(([^)]*)\)/g, "$1");
  const jaSort = (a, b) => String(a).localeCompare(String(b), "ja", { numeric: true });
  const mean = xs => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  const days = d => (Array.isArray(d) ? d : []).filter(x => x >= 1 && x <= 5).map(x => WD[x]).join("・");
  const fmt = x => x == null ? "" : x.toFixed(2);
  const fmtDiff = x => x == null ? "" : (x > 0.004 ? "+" : x < -0.004 ? "−" : "±") + Math.abs(x).toFixed(2);
  const r2 = x => x == null ? null : Math.round(x * 100) / 100;

  /* ── 集計（通信も画面も触らない。node の検査から直接呼ぶ） ── */
  function summarize(res) {
    res = res || {};
    const round = res.round || {}, def = round.def || {};
    const qs = (Array.isArray(def.q) ? def.q : []).map((q, i) => ({ k: q.k, no: i + 1, t: plain(q.t && q.t.ja),
      o: (q.o || []).map(o => ({ v: o.v, l: plain(o.l && o.l.ja) })) }));
    const teachers = res.teachers || [], slots = res.slots || [], targets = res.targets || [], answers = res.answers || [];
    const valid = answers.filter(a => !a.not_taken && a.vals && typeof a.vals === "object");
    const qMeans = rows => { const o = {}; qs.forEach(q => { o[q.k] = mean(rows.map(a => a.vals[q.k]).filter(v => typeof v === "number")); }); return o; };
    const avg4 = m => { const xs = qs.map(q => m[q.k]); return xs.length && xs.every(v => v != null) ? mean(xs) : null; };
    const wsum = (list, f) => { let w = 0, s = 0; list.forEach(b => { const d = f(b); if (d != null && b.n) { w += b.n; s += b.n * d; } }); return w ? s / w : null; };

    const answered = new Set(answers.map(a => a.student_id));
    const classNames = [...new Set(slots.map(s => s.class_name).concat(targets.map(t => t.class_name)))].filter(Boolean).sort(jaSort);
    const classMean = new Map(classNames.map(c => [c, qMeans(valid.filter(a => a.class_name === c))]));
    const classes = classNames.map(c => {
      const tg = targets.filter(t => t.class_name === c);
      return { class: c, targets: tg.length, done: tg.filter(t => answered.has(t.student_id)).length,
        rest: tg.filter(t => !answered.has(t.student_id)).sort((a, b) => jaSort(a.student_no, b.student_no)),
        teachers: slots.filter(s => s.class_name === c).length };
    });

    const rows = teachers.map(t => {
      const mine = answers.filter(a => a.teacher_id === t.id);
      const ok = valid.filter(a => a.teacher_id === t.id);
      const byClass = slots.filter(s => s.teacher_id === t.id).sort((a, b) => jaSort(a.class_name, b.class_name)).map(s => {
        const rs = ok.filter(a => a.class_name === s.class_name), m = qMeans(rs), cm = classMean.get(s.class_name) || {};
        const b = { class: s.class_name, days: s.days || [], n: rs.length, few: rs.length < MIN_N,
          nt: mine.filter(a => a.not_taken && a.class_name === s.class_name).length,
          avg: m, avg4: avg4(m), classAvg: cm, classAvg4: avg4(cm) };
        b.diff = {}; qs.forEach(q => { b.diff[q.k] = m[q.k] != null && cm[q.k] != null ? m[q.k] - cm[q.k] : null; });
        b.diff4 = b.avg4 != null && b.classAvg4 != null ? b.avg4 - b.classAvg4 : null;
        return b;
      });
      const m = qMeans(ok), diff = {};
      qs.forEach(q => { diff[q.k] = wsum(byClass, b => b.diff[q.k]); });
      const dist = {};
      qs.forEach(q => { dist[q.k] = q.o.map(o => ({ v: o.v, l: o.l, n: ok.filter(a => a.vals[q.k] === o.v).length })); });
      return { id: t.id, label: t.label, name: t.name || t.label || "", kana: t.kana || "", n: ok.length, nt: mine.length - ok.length,
        few: ok.length < MIN_N, avg: m, avg4: avg4(m), diff, diff4: wsum(byClass, b => b.diff4), byClass, dist };
    }).sort((a, b) => jaSort(a.kana || a.name, b.kana || b.name) || jaSort(a.name, b.name));

    const done = targets.filter(t => answered.has(t.student_id)).length;
    return { round, qs, classes, teachers: rows, targets: targets.length, done, rest: targets.length - done };
  }

  /* ── 書き出しの表（Excel のシートごとの行。値は数字のまま） ── */
  function sheets(res, sum) {
    sum = sum || summarize(res);
    const qh = sum.qs.map(q => "質問" + q.no);
    const few = "回答が少ない（" + MIN_N + "人未満）";
    const num = (x, isFew) => isFew ? "" : r2(x);
    const list = [["先生", "よみ", "担当クラス", "答えた人", "受けたことがない"].concat(qh.map(h => h + "の平均"), ["4問の平均（目安）", "クラスの平均との差（4問）", "備考"])];
    sum.teachers.forEach(t => list.push([t.name, t.kana, t.byClass.map(b => b.class).join("・"), t.n, t.nt]
      .concat(sum.qs.map(q => num(t.avg[q.k], t.few)), [num(t.avg4, t.few), num(t.diff4, t.few), t.few ? few : ""])));
    const cls = [["先生", "クラス", "曜日", "答えた人", "受けたことがない"].concat(qh.map(h => h + "の平均"), ["4問の平均（目安）", "このクラスの平均（4問）", "差", "備考"])];
    sum.teachers.forEach(t => t.byClass.forEach(b => cls.push([t.name, b.class, days(b.days), b.n, b.nt]
      .concat(sum.qs.map(q => num(b.avg[q.k], b.few)), [num(b.avg4, b.few), r2(b.classAvg4), num(b.diff4, b.few), b.few ? few : ""]))));
    const tName = new Map((res.teachers || []).map(t => [t.id, t.name || t.label || ""]));
    const stu = new Map((res.targets || []).map(s => [s.student_id, s]));
    const ans = [["クラス", "学籍番号", "氏名", "先生", "受けたことがない"].concat(qh, ["送った時刻"])];
    (res.answers || []).slice().sort((a, b) => jaSort(a.class_name, b.class_name) || jaSort((stu.get(a.student_id) || {}).student_no, (stu.get(b.student_id) || {}).student_no))
      .forEach(a => { const s = stu.get(a.student_id) || {};
        ans.push([a.class_name, s.student_no || "", s.name || "", tName.get(a.teacher_id) || "", a.not_taken ? "受けたことがない" : ""]
          .concat(sum.qs.map(q => a.not_taken || !a.vals ? "" : (a.vals[q.k] == null ? "" : a.vals[q.k])), [a.answered_at ? new Date(a.answered_at).toLocaleString("ja-JP") : ""])); });
    const rest = [["クラス", "学籍番号", "氏名"]];
    sum.classes.forEach(c => c.rest.forEach(s => rest.push([c.class, s.student_no || "", s.name || ""])));
    const qsheet = [["質問", "文", "選択肢（点：文）"]];
    sum.qs.forEach(q => qsheet.push(["質問" + q.no, q.t, q.o.map(o => o.v + "：" + o.l).join("\n")]));
    return [["先生の一覧", list], ["クラス別", cls], ["答え（名前つき）", ans], ["未提出", rest], ["質問", qsheet]];
  }
  function fileName(round) {
    const d = new Date(), p = n => String(n).padStart(2, "0");
    const safe = s => String(s || "").replace(/[\\/:*?"<>|]/g, "_");
    return "講師アンケート_" + safe(round && round.title) + "_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + ".xlsx";
  }

  /* ── DB ── */
  async function can() {   // 分からないときは出さない（案内。権限は DB が見る）
    try { const c = await api.rpc("my_caps", {}); return Array.isArray(c) && c.includes(CAP); } catch (e) { return false; }
  }
  const loadRounds = () => api.get("/rest/v1/survey_rounds?select=id,title,opens_at,closes_at,is_void&survey_key=eq." + KEY + "&is_void=eq.false&order=opens_at.desc&limit=20");
  const loadResult = (rid, purpose) => api.rpc("teacher_survey_result", { p_round_id: rid, p_purpose: purpose || "view" });

  /* ── PC（master.html）── 左のメニュー [data-view="tsresult"]（持っている人だけに出す）→ #view-tsresult を組み立てる */
  const P = { asked: false, ok: false, built: false, rounds: [], rid: null, res: null, sum: null, open: null, busy: false };
  const byId = id => document.getElementById(id);
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const md = iso => { const d = new Date(iso); return (d.getMonth() + 1) + "/" + d.getDate(); };
  function msg(text, ng) { const m = byId("ts-msg"); if (!m) return; m.textContent = text || ""; m.className = "msg" + (ng ? " err" : " info"); m.style.display = text ? "block" : "none"; }

  async function pcInit() {
    if (P.asked) return;
    P.asked = true;
    P.ok = await can();
    const b = document.querySelector('[data-view="tsresult"]');
    if (b) b.hidden = !P.ok;
  }
  async function pcOnView(v) {
    if (v !== "tsresult") return;
    pcBuild();
    if (!P.ok) { byId("ts-main").replaceChildren(mk("div", "muted", "この画面を使う権限がありません（講師アンケートの結果を見られるのは、決められた人だけです）。")); return; }
    await pcLoadRounds();
  }
  function pcBuild() {
    const pane = byId("view-tsresult");
    if (!pane || P.built) return;
    P.built = true;
    const head = mk("div", "a-head"), l = mk("div", "l");
    l.append(mk("h1", "ah1", "講師アンケートの結果"), mk("span", "muted", "見られるのは、講師アンケートを見る権限を持つ人だけです。開いたこと・書き出したことは操作の記録に残ります。"));
    const r = mk("div", "r ts-tools");
    const sel = mk("select", "ts-round"); sel.id = "ts-round"; sel.setAttribute("aria-label", "回");
    sel.onchange = () => { P.rid = sel.value || null; P.open = null; pcLoad(); };
    const re = mk("button", "abtn", "読み直す"); re.type = "button"; re.id = "ts-reload"; re.onclick = () => pcLoad();
    const ex = mk("button", "abtn pri", "Excelに書き出す"); ex.type = "button"; ex.id = "ts-export"; ex.onclick = pcExport;
    r.append(sel, re, ex);
    head.append(l, r); pane.appendChild(head);
    const m = mk("div", "msg"); m.id = "ts-msg"; m.setAttribute("role", "status"); pane.appendChild(m);
    const main = mk("div"); main.id = "ts-main"; pane.appendChild(main);
  }
  async function pcLoadRounds() {
    msg("");
    try { P.rounds = await loadRounds(); }
    catch (e) { byId("ts-main").replaceChildren(mk("div", "msg err", "回を読めませんでした（" + e.message + "）")); byId("ts-main").firstChild.style.display = "block"; return; }
    const sel = byId("ts-round"); sel.replaceChildren();
    if (!P.rounds.length) {
      sel.hidden = true; byId("ts-export").disabled = true; byId("ts-reload").disabled = true;
      byId("ts-main").replaceChildren(mk("div", "panel muted", "講師アンケートの回は、まだありません。"));
      return;
    }
    sel.hidden = false; byId("ts-reload").disabled = false;
    P.rounds.forEach(r => { const o = mk("option", "", (r.title || "（無題）") + (r.closes_at ? "（締切 " + md(r.closes_at) + "）" : "")); o.value = r.id; sel.appendChild(o); });
    if (!P.rounds.some(r => r.id === P.rid)) P.rid = P.rounds[0].id;
    sel.value = P.rid;
    await pcLoad();
  }
  async function pcLoad() {
    if (!P.rid) return;
    if (P.busy) { P.again = true; return; }   // 読み込み中に回を選び直したら、終わってから読み直す
    P.busy = true; const rid = P.rid;
    byId("ts-export").disabled = true;
    try {
      const res = await loadResult(rid, "view");
      if (rid !== P.rid) return;
      P.res = res; P.sum = summarize(res); pcDraw(); msg("");
      byId("ts-export").disabled = false;
    } catch (e) {
      byId("ts-main").replaceChildren();
      msg(/42501|権限/.test(String(e && (e.code || e.message))) ? "この画面を使う権限がありません。" : "読み込みに失敗しました（" + e.message + "）", true);
    } finally { P.busy = false; if (P.again) { P.again = false; pcLoad(); } }
  }
  function stat(v, l, s) { const d = mk("div", "stat"); d.append(mk("div", "v", String(v)), mk("div", "l", l)); if (s) d.appendChild(mk("div", "s", s)); return d; }
  function table(heads, cls) {
    const t = mk("table", "atbl ts-tbl" + (cls ? " " + cls : "")), th = mk("thead"), tr = mk("tr");
    heads.forEach(h => { const c = mk("th", h[1] || "", h[0]); if (h[2]) c.title = h[2]; tr.appendChild(c); });
    th.appendChild(tr); t.appendChild(th); const tb = mk("tbody"); t.appendChild(tb);
    return { t, tb };
  }
  const td = (text, cls, title) => { const e = mk("td", cls || "", text); if (title) e.title = title; return e; };
  function nameTd(t) { const e = mk("td", "ts-who"); e.appendChild(mk("b", "", t.name)); if (t.kana) e.appendChild(mk("span", "muted", t.kana)); return e; }
  function diffTd(x, few) { const e = td(few ? "" : fmtDiff(x), "num ts-diff" + (few || x == null ? "" : x >= 0.25 ? " up" : x <= -0.25 ? " down" : "")); return e; }
  function panel(title, id) { const p = mk("div", "panel"); if (title) p.appendChild(mk("h2", "", title)); if (id) p.id = id; return p; }

  function pcDraw() {
    const S = P.sum, r = S.round, main = byId("ts-main");
    main.replaceChildren();
    const kpi = mk("div", "kpi"); kpi.id = "ts-kpi";
    const due = r.closes_at ? md(r.closes_at) : "なし";
    const left = r.closes_at ? Math.ceil((new Date(r.closes_at).getTime() - Date.now()) / 86400000) : null;
    kpi.append(stat(S.targets + "人", "対象", "回を始めたときのクラスの学生"),
      stat(S.done + "人", "提出", S.targets ? Math.round(S.done / S.targets * 100) + "%" : ""),
      stat(S.rest + "人", "未提出", ""),
      stat(due, "締切", left == null ? "締切なし" : left > 0 ? "あと " + left + "日" : "締め切りました"));
    main.appendChild(kpi);

    // 質問の見出し
    const qp = panel("質問"); qp.id = "ts-qs";
    S.qs.forEach(q => { const d = mk("div", "ts-q"); d.append(mk("b", "", "質問" + q.no), mk("span", "", q.t)); qp.appendChild(d); });
    main.appendChild(qp);

    // 先生の一覧
    const tp = panel("先生ごと（名前の順・順位は付けません）");
    if (!S.teachers.length) tp.appendChild(mk("div", "muted", "この回には先生がいません。"));
    else {
      const heads = [["先生"], ["クラス"], ["答えた人", "num"], ["受けたことがない", "num"]]
        .concat(S.qs.map(q => ["質問" + q.no, "num", q.t]), [["4問の平均", "num", "質問4は3段（5・3・1点）なので目安"], ["クラスの平均との差", "num", "担当したクラスの答え全体の平均と比べた差（4問の平均・人数で重みづけ）"]]);
      const { t, tb } = table(heads); t.id = "ts-tbl";
      S.teachers.forEach(x => {
        const tr = mk("tr"); tr.dataset.id = x.id; if (P.open === x.id) tr.className = "on";
        tr.append(nameTd(x), td(x.byClass.map(b => b.class).join("・")), td(x.n + "人", "num"), td(x.nt ? x.nt + "人" : "", "num"));
        if (x.few) { const c = td(x.n ? "回答が少ない" : "回答なし", "muted ts-few"); c.colSpan = S.qs.length + 1; tr.appendChild(c); }
        else { S.qs.forEach(q => tr.appendChild(td(fmt(x.avg[q.k]), "num"))); tr.append(td(fmt(x.avg4), "num ts-a4")); }
        tr.appendChild(diffTd(x.diff4, x.few));
        tr.onclick = () => { P.open = P.open === x.id ? null : x.id; pcDraw(); if (P.open) { const o = byId("ts-one"); if (o && o.scrollIntoView) o.scrollIntoView({ block: "start" }); } };
        tb.appendChild(tr);
      });
      tp.appendChild(t);
      tp.appendChild(mk("div", "note", "行を押すと、その先生の答えの分かれ方とクラス別が出ます。回答が" + MIN_N + "人未満のところは点を出しません。「受けたことがない」は数に入れていません。"));
    }
    main.appendChild(tp);

    const one = S.teachers.find(x => x.id === P.open);
    if (one) main.appendChild(pcOne(one));

    // クラスごとの提出
    const cp = panel("クラスごとの提出（回を始めたときのクラス）"); cp.id = "ts-cls";
    const { t: ct, tb: cb } = table([["クラス"], ["先生", "num"], ["対象", "num"], ["提出", "num"], ["未提出", "num"], ["未提出の学生"]]);
    S.classes.forEach(c => {
      const tr = mk("tr"); tr.style.cursor = "default";
      tr.append(td(c.class), td(c.teachers + "人", "num"), td(c.targets + "人", "num"), td(c.done + "人", "num"), td(c.rest.length + "人", "num" + (c.rest.length ? " or" : "")),
        td(c.rest.map(s => (s.name || "（名前なし）") + "（" + (s.student_no || "") + "）").join("、"), "ts-rest"));
      cb.appendChild(tr);
    });
    cp.appendChild(ct);
    main.appendChild(cp);
    main.appendChild(mk("div", "note", "質問4は3段（5・3・1点）なので、4問の平均は目安です。質問ごとの平均を主に見てください。"
      + "クラスの平均との差は、そのクラスの答え全体（ほかの先生の分も含む）の平均と比べた差です。点が甘いクラス・からいクラスの分を除いて見るためのものです。"));
  }
  function pcOne(x) {
    const S = P.sum, p = panel(null, "ts-one");
    const h = mk("div", "a-head"); h.style.marginBottom = "8px";
    const hl = mk("div", "l"); hl.append(mk("h2", "", x.name), mk("span", "muted", (x.kana ? x.kana + " ・ " : "") + "答えた人 " + x.n + "人" + (x.nt ? " ・ 受けたことがない " + x.nt + "人" : "")));
    const c = mk("button", "abtn sm", "閉じる"); c.type = "button"; c.onclick = () => { P.open = null; pcDraw(); };
    h.append(hl, c); p.appendChild(h);
    if (x.few) p.appendChild(mk("div", "muted", x.n ? "回答が" + MIN_N + "人未満なので、点と分かれ方は出しません。" : "まだ答えがありません。"));
    else {
      const grid = mk("div", "ts-dist");
      S.qs.forEach(q => {
        const card = mk("div", "ts-dcard");
        card.append(mk("h3", "", "質問" + q.no + "　平均 " + fmt(x.avg[q.k]) + (x.diff[q.k] != null ? "（クラスの平均との差 " + fmtDiff(x.diff[q.k]) + "）" : "")), mk("div", "qm", q.t));
        const n = x.dist[q.k].reduce((s, o) => s + o.n, 0) || 1;
        x.dist[q.k].forEach(o => {
          const bar = mk("div", "ts-bar"), w = Math.round(o.n / n * 100);
          const bt = mk("span", "bt"), i = mk("i"); i.style.width = w + "%"; bt.appendChild(i);
          bar.append(mk("span", "bv", o.v + "点"), mk("span", "bl", o.l), bt, mk("span", "bn", o.n + "人 " + w + "%"));
          card.appendChild(bar);
        });
        grid.appendChild(card);
      });
      p.appendChild(grid);
    }
    p.appendChild(mk("div", "secttl", "クラス別"));
    const heads = [["クラス"], ["曜日"], ["答えた人", "num"], ["受けたことがない", "num"]].concat(S.qs.map(q => ["質問" + q.no, "num", q.t]), [["4問の平均", "num"], ["このクラスの平均", "num", "そのクラスの答え全体（ほかの先生の分も含む）の4問の平均"], ["差", "num"]]);
    const { t, tb } = table(heads); t.id = "ts-one-cls";
    x.byClass.forEach(b => {
      const tr = mk("tr"); tr.style.cursor = "default";
      tr.append(td(b.class), td(days(b.days)), td(b.n + "人", "num"), td(b.nt ? b.nt + "人" : "", "num"));
      if (b.few) { const c2 = td(b.n ? "回答が少ない" : "回答なし", "muted ts-few"); c2.colSpan = S.qs.length + 1; tr.appendChild(c2); }
      else { S.qs.forEach(q => tr.appendChild(td(fmt(b.avg[q.k]), "num", "このクラスの平均 " + fmt(b.classAvg[q.k]) + "・差 " + fmtDiff(b.diff[q.k])))); tr.appendChild(td(fmt(b.avg4), "num")); }
      tr.append(td(fmt(b.classAvg4), "num muted"), diffTd(b.diff4, b.few));
      tb.appendChild(tr);
    });
    p.appendChild(t);
    return p;
  }
  async function pcExport() {
    if (!P.rid || P.busy) return;
    if (typeof XLSX === "undefined") { msg("Excel を作る部品を読み込めませんでした（ネットワークを確かめて、ページを開き直してください）。", true); return; }
    P.busy = true; const btn = byId("ts-export"); btn.disabled = true; btn.textContent = "書き出し中…";
    try {
      const res = await loadResult(P.rid, "export");   // ★書き出しは毎回、操作の記録に1行（DB が書く）
      const wb = XLSX.utils.book_new();
      sheets(res, summarize(res)).forEach(([name, rows]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name));
      const fn = fileName(res.round);
      XLSX.writeFile(wb, fn);
      msg("書き出しました（" + fn + "）。学生の名前が入っています。共有の場所に置かないでください。");
    } catch (e) { msg("書き出せませんでした（" + e.message + "）", true); }
    finally { P.busy = false; btn.disabled = false; btn.textContent = "Excelに書き出す"; }
  }

  const TSS = { KEY, CAP, MIN_N, DEF, defFor, plain, summarize, sheets, fileName, fmt, fmtDiff, days,
    can, loadRounds, loadResult, pc: { init: pcInit, onView: pcOnView, _state: P } };
  if (typeof module !== "undefined" && module.exports) module.exports = TSS;
  root.TeacherSurveyStaff = TSS;
})(typeof globalThis !== "undefined" ? globalThis : this);
