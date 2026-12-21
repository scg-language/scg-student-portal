/* 講師アンケートの学生の画面（2026-12-21）。DB は db/2026-12-21_teacher_survey.sql。
 * 学生が、自分の（回を始めた時点の）クラスの先生について答える。
 *   はじめの説明 → 先生ごとに1ページ（写真・よみ・名前・曜日 → 質問）→ さいごの たしかめ → 送る
 *
 * 🔴 決めたこと
 *  ・質問の文・はじめの説明・選択肢は、回の写し（DB の survey_rounds.def_snapshot）から来る。
 *    先生の名前・よみ・写真も DB と Storage にだけある。リポ（public）には置かない
 *  ・点数（選択肢の値 v）は画面に出さない（12/21 きあ：点をつけている気持ちになり、答えが変わる）。値は送るときだけ使う
 *  ・「この先生の授業を受けたことがない」を押した先生は、質問を飛ばす（集計に入れない）
 *  ・答えは画面のメモリだけ（端末に残さない）。ログアウトで消す（clearDrafts）
 *  ・前に出した答えは画面に戻らない。答えの表は学生も直接は読めない（読むのは見る人の関数だけ）。
 *    出し直すときは、はじめから全部こたえる（同じ先生の行が上書きされる）
 *  ・写真は Storage の非公開の置き場を、期限つきの URL（30分）で出す。無い・作れない・読めないときは、名前の1文字目
 *  ・文字は textContent か fill（ルビの記法 ${漢字}(よみ)）で入れる。innerHTML は使わない
 *
 * 読む＝my_teacher_survey(回)／出す＝submit_teacher_survey(回, 答え)。どちらも DB の側で本人とクラスを確かめる。
 * 画面の文のうち、ほかのアンケートと同じもの（まえへ・つぎへ・そうしん…）はポータルの訳（svT）を使う。
 * この画面だけの文は下の MSG（日本語・英語）。ほかの言語は addMessages で足す（訳は個人の窓で作る＝仕様 1章）。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TeacherSurvey = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (G) {
  "use strict";
  const KEY = "teacher_eval";
  const PHOTO_BUCKET = "teacher-photos", PHOTO_TTL = 1800;

  /* この画面だけの文。日本語は、やさしい日本語＋ルビの記法（ボタンに出すものは、ルビなしのひらがな） */
  const MSG = {
    ja: {
      "list.title": "せんせいの アンケート",
      "list.desc": "クラスの せんせいに ついて こたえます",
      "step": "せんせい {n} / {t}",
      "already": "もう ${送}(おく)りました。もう いちど こたえると、まえの こたえと いれかわります。",
      "nt": "この ${先生}(せんせい)の ${授業}(じゅぎょう)を ${受}(う)けた ことが ない",
      "nt.note": "この ${先生}(せんせい)の しつもんには、こたえなくて いいです。つぎへ すすんで ください。",
      "required": "1つ えらんで ください。",
      "toCheck": "さいごに たしかめる",
      "backCheck": "たしかめる ページへ もどる",
      "check.step": "さいごの たしかめ",
      "check.t": "${送}(おく)る まえに、たしかめて ください",
      "state.ok": "こたえました",
      "state.nt": "${受}(う)けた ことが ない",
      "state.todo": "まだ こたえて いません",
      "fix": "なおす",
      "check.note": "しめきり までは、もう いちど こたえて、${送}(おく)りなおせます。",
      "empty": "この アンケートの ${先生}(せんせい)が まだ いません。${先生}(せんせい)に いって ください。",
      "broken": "この アンケートは まだ じゅんび ちゅうです。${先生}(せんせい)に いって ください。",
    },
    en: {
      "list.title": "Teacher survey",
      "list.desc": "About the teachers of your class",
      "step": "Teacher {n} of {t}",
      "already": "You have already sent this survey. If you answer again, your new answers will replace the old ones.",
      "nt": "I have never had a class with this teacher",
      "nt.note": "You do not need to answer the questions about this teacher. Please go on.",
      "required": "Please choose one.",
      "toCheck": "Check my answers",
      "backCheck": "Back to the check page",
      "check.step": "Final check",
      "check.t": "Please check before you send",
      "state.ok": "Answered",
      "state.nt": "Never had a class",
      "state.todo": "Not answered yet",
      "fix": "Change",
      "check.note": "Until the deadline, you can answer again and send it again.",
      "empty": "There are no teachers in this survey yet. Please tell a teacher.",
      "broken": "This survey is not ready yet. Please tell a teacher.",
    },
  };

  /* 一覧・ホームのカード・「うけとりました」に出すための、定義の代わり（質問は持たない＝中身は回の写し） */
  const LIST_DEF = {
    key: KEY, teacherEval: true, sb: "Teacher", color: "#be185d",
    title: { ja: MSG.ja["list.title"], en: MSG.en["list.title"] },
    desc: { ja: MSG.ja["list.desc"], en: MSG.en["list.desc"] },
  };

  /* ほかの言語の文を足す（訳のファイルが読み込みのときに呼ぶ）。抜けたキーは英語 → 日本語に落ちる */
  function addMessages(lang, obj) {
    MSG[lang] = Object.assign({}, MSG[lang] || {}, obj || {});
    if (obj && obj["list.title"]) LIST_DEF.title[lang] = obj["list.title"];
    if (obj && obj["list.desc"]) LIST_DEF.desc[lang] = obj["list.desc"];
  }
  function say(lang, key, vars) {
    let s = MSG[lang] && MSG[lang][key];
    if (s == null && lang !== "ja") s = MSG.en[key];
    if (s == null) s = MSG.ja[key];
    if (s == null) s = key;
    if (vars) Object.keys(vars).forEach(k => { s = s.split("{" + k + "}").join(String(vars[k])); });
    return s;
  }
  /* 回の写しの文（{ja, en, …}）。その言語が無ければ日本語 */
  function pick(obj, lang) {
    if (obj == null) return "";
    if (typeof obj === "string") return obj;
    return obj[lang] != null ? String(obj[lang]) : (obj.ja != null ? String(obj.ja) : "");
  }
  const has = (obj, lang) => !!(obj && typeof obj === "object" && obj[lang] != null && String(obj[lang]).trim() !== "");
  const plain = s => String(s == null ? "" : s).replace(/\$\{([^}]*)\}\(([^)]*)\)/g, "$1");

  function questions(def) { return def && Array.isArray(def.q) ? def.q : []; }
  /* 画面を組み立てられる写しか（DB の teacher_survey_def_problem より ゆるい。画面が壊れないことだけ見る） */
  function usable(def) {
    const qs = questions(def);
    return qs.length > 0 && qs.every(q => q && typeof q.k === "string" && q.k && has(q.t, "ja") && Array.isArray(q.o) && q.o.length >= 2
      && q.o.every(o => o && typeof o.v === "number" && has(o.l, "ja")));
  }
  /* 選べる言語＝日本語＋写しの質問に訳が入っている言語（known の並び順） */
  function langsOf(def, known) {
    const qs = questions(def);
    return ["ja"].concat((known || []).filter(c => c !== "ja" && qs.length > 0 && qs.every(q => has(q.t, c))));
  }
  const blank = () => ({ nt: false, a: {} });
  /* その先生で、まだ答えていない質問の鍵（受けたことがない、なら無し） */
  function missing(def, entry) {
    if (entry && entry.nt) return [];
    const a = (entry && entry.a) || {};
    return questions(def).filter(q => !(q.o || []).some(o => o.v === a[q.k])).map(q => q.k);
  }
  function firstIncomplete(def, teachers, answers) {
    return (teachers || []).findIndex(t => missing(def, answers[t.id]).length > 0);
  }
  /* 送る形＝[{t: 先生の札の id, nt: true|false, a: {q1: 5, …}}]。受けたことがない先生は a を空にする。
   * 写しに無い鍵は送らない（DB は鍵の数が合わないと断る） */
  function payload(def, teachers, answers) {
    return (teachers || []).map(t => {
      const e = answers[t.id] || blank();
      if (e.nt) return { t: t.id, nt: true, a: {} };
      const a = {};
      questions(def).forEach(q => { a[q.k] = e.a[q.k]; });
      return { t: t.id, nt: false, a };
    });
  }
  /* 曜日（1＝月〜5＝金）。日本語はルビつき、ほかはポータルの曜日の訳（日〜土の7つ） */
  const JA_WD = ["${日}(にち)", "${月}(げつ)", "${火}(か)", "${水}(すい)", "${木}(もく)", "${金}(きん)", "${土}(ど)"];
  function dayNames(days, lang, wd) {
    return (Array.isArray(days) ? days : []).filter(d => Number.isInteger(d) && d >= 1 && d <= 5)
      .map(d => lang === "ja" ? JA_WD[d] : ((wd && wd[d]) || String(d)));
  }
  function initial(name) { const s = String(name || "").trim(); return s ? Array.from(s)[0] : "?"; }

  /* ---- 画面 ----
   * env = { els:{root,title,step,prog,progBar,lang,body,msg,next,prev,back}, api, who(), known[],
   *         pickLang(codes), useLang(code), setLang(code), T(lang,key,vars), wd(lang), langName(code),
   *         langSheet(codes,cur,onPick), askQuit(leave), show(), onExit(), onSubmitted(round, submittedAt) } */
  function screen(env) {
    const E = env.els, doc = E.root.ownerDocument, drafts = new Map();
    const fillText = (el, text) => {
      if (G.SurveyForm && G.SurveyForm.fill) G.SurveyForm.fill(el, text);
      else el.textContent = plain(text);
      return el;
    };
    const make = (tag, cls, text) => { const el = doc.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
    const rich = (tag, cls, text) => fillText(make(tag, cls), text);
    let st = null;   // {round, token, data, codes, lang, page, answers, fromConfirm, snap, photos, busy, done}
    const T = (key, vars) => env.T(st.lang, key, vars);   // ポータルの訳（ほかのアンケートと同じ文）
    const S = (key, vars) => say(st.lang, key, vars);     // この画面だけの文
    const def = () => st.data.def;
    const teachers = () => st.data.teachers;
    const draftKey = r => env.who() + ":" + r.round_id;

    function setMsg(kind, text) {
      E.msg.className = "msg" + (kind ? " " + kind : "");
      E.msg.replaceChildren();
      if (text) fillText(E.msg, text);
    }
    function roundLabel() { const t = st.round.title; return t && t !== "常設" ? " ・ " + t : ""; }

    async function open(round) {
      const token = {};
      st = { round, token, data: null, codes: ["ja"], lang: env.pickLang(env.known || ["ja"]), page: 0, answers: {},
             fromConfirm: false, snap: "", photos: {}, busy: false, done: false };
      env.useLang(st.lang);
      env.show();
      E.root.lang = st.lang;
      E.title.textContent = plain(pick(LIST_DEF.title, st.lang)) + roundLabel();
      E.step.textContent = ""; E.prog.hidden = true; E.lang.hidden = true; E.next.hidden = true; E.prev.hidden = true;
      E.body.replaceChildren(make("p", "ts-loading", T("q.loading")));
      setMsg("", "");
      let data;
      try { data = await env.api.rpc("my_teacher_survey", { p_round_id: round.round_id }); }
      catch (e) { if (st.token === token) fail(e.message); return; }
      if (st.token !== token) return;                     // 読んでいる間に閉じた・ほかの回を開いた
      if (!data || !usable(data.def)) { fail(S("broken")); return; }
      if (!Array.isArray(data.teachers) || !data.teachers.length) { fail(S("empty")); return; }
      st.data = data;
      st.codes = langsOf(data.def, env.known);
      st.lang = env.pickLang(st.codes);
      env.useLang(st.lang);
      const saved = drafts.get(draftKey(round));
      data.teachers.forEach(t => {
        const d = saved && saved.answers[t.id];
        st.answers[t.id] = d ? { nt: !!d.nt, a: Object.assign({}, d.a) } : blank();
      });
      st.page = saved ? Math.max(0, Math.min(saved.page, data.teachers.length + 1)) : 0;
      st.snap = JSON.stringify(st.answers);   // 下書きを戻したときは、戻した状態が基準（何も変えずに閉じれば聞かない）
      render();
      loadPhotos(token);
    }
    function fail(text) {
      E.body.replaceChildren(); E.next.hidden = true; E.prev.hidden = true; E.prog.hidden = true; E.lang.hidden = true;
      setMsg("err", text);
    }
    async function loadPhotos(token) {
      const keys = [...new Set(teachers().map(t => t.photo).filter(k => typeof k === "string" && k))];
      if (!keys.length || !env.api.signStorage) return;
      let urls = {};
      try { urls = (await env.api.signStorage(PHOTO_BUCKET, keys, PHOTO_TTL)) || {}; } catch (e) { urls = {}; }
      if (!st || st.token !== token) return;
      st.photos = urls;
      paintPhotos();
    }
    /* 写真の枠（.ts-photo[data-key]）に写真を入れる。URL がまだ無い枠は1文字目。読めなかった写真も1文字目に戻す */
    function paintPhotos() {
      E.body.querySelectorAll(".ts-photo").forEach(slot => {
        if (slot.dataset.painted === "1") return;
        const url = slot.dataset.key && st.photos[slot.dataset.key];
        if (url) {
          const img = make("img");
          img.alt = slot.dataset.name || ""; img.decoding = "async"; img.referrerPolicy = "no-referrer";
          img.addEventListener("error", () => { slot.replaceChildren(make("span", "ts-initial", initial(slot.dataset.name))); }, { once: true });
          img.src = url;
          slot.replaceChildren(img); slot.dataset.painted = "1";
        } else if (!slot.firstChild) {
          const i = make("span", "ts-initial", initial(slot.dataset.name)); i.setAttribute("aria-hidden", "true");
          slot.append(i);
        }
      });
    }
    function photoSlot(t, cls) {
      const slot = make("div", "ts-photo" + (cls ? " " + cls : ""));
      slot.dataset.key = t.photo || ""; slot.dataset.name = t.name || "";
      return slot;
    }

    function render(keepScroll) {
      const n = teachers().length, p = st.page;
      E.root.lang = st.lang;
      E.title.textContent = plain(pick(LIST_DEF.title, st.lang)) + roundLabel();
      langButton();
      E.body.replaceChildren(); setMsg("", "");
      E.next.hidden = false; E.prev.hidden = p === 0;
      E.next.disabled = false; E.prev.disabled = false;
      E.prev.textContent = T("sv.prevpage");
      if (p === 0) intro(); else if (p <= n) teacher(p - 1); else confirm();
      E.prog.hidden = false;
      E.progBar.style.width = Math.round(p / (n + 1) * 100) + "%";
      paintPhotos();
      if (!keepScroll && G.scrollTo) G.scrollTo(0, 0);
    }
    function langButton() {
      E.lang.hidden = st.codes.length < 2;
      const j = make("span", null, "ことば"), nm = make("span", null, env.langName(st.lang));
      j.lang = "ja"; nm.lang = st.lang;
      E.lang.replaceChildren(j, doc.createTextNode(" ・ Language："), nm);
    }
    function intro() {
      E.step.textContent = "";
      const text = pick(def().intro, st.lang);
      if (text) E.body.append(rich("div", "ts-intro", text));
      if (st.data.submitted_at) setMsg("info", S("already"));
      E.next.textContent = T("hero.start");
    }
    function teacher(i) {
      const n = teachers().length, t = teachers()[i], e = st.answers[t.id];
      E.step.textContent = S("step", { n: i + 1, t: n });
      const card = make("div", "ts-card");
      card.append(photoSlot(t));
      if (t.kana) card.append(make("div", "ts-kana", t.kana));
      card.append(make("div", "ts-name", t.name || ""));
      const days = dayNames(t.days, st.lang, env.wd(st.lang));
      if (days.length) { const row = make("div", "ts-days"); days.forEach(d => row.append(rich("span", "ts-day", d))); card.append(row); }
      const form = make("div", "sv-form ts-page");
      const ntRow = make("label", "sv-option ts-nt"), nt = make("input");
      nt.type = "checkbox"; nt.id = "ts-nt"; nt.checked = e.nt;
      ntRow.append(nt, rich("span", null, has(def().not_taken, st.lang) ? def().not_taken[st.lang] : S("nt")));
      const ntNote = rich("p", "sv-hint ts-nt-note", S("nt.note")); ntNote.hidden = !e.nt;
      const qs = make("div", "ts-qs"); qs.hidden = e.nt;
      questions(def()).forEach((q, qi) => {
        const field = make("div", "field sv-question"); field.dataset.question = q.k;
        const title = make("label");
        title.append(make("span", "sv-qno", (qi + 1) + ". "), rich("span", "sv-qtext", pick(q.t, st.lang)));
        field.append(title);
        const group = make("div", "sv-options sv-radio"); group.id = "ts-g-" + q.k;
        group.setAttribute("role", "radiogroup"); group.setAttribute("aria-label", plain(pick(q.t, st.lang)));
        q.o.forEach(o => {
          const opt = make("label", "sv-option"), r = make("input");
          r.type = "radio"; r.name = "ts-" + q.k; r.value = String(o.v); r.id = "ts-" + q.k + "-" + o.v;
          r.checked = e.a[q.k] === o.v;
          r.addEventListener("change", () => { if (!r.checked) return; e.a[q.k] = o.v; clearError(field); paint(form); });
          opt.append(r, rich("span", null, pick(o.l, st.lang)));
          group.append(opt);
        });
        field.append(group);
        if (q.note) field.append(rich("p", "sv-hint ts-note", pick(q.note, st.lang)));
        const er = make("p", "sv-field-error"); er.id = "ts-err-" + q.k; er.hidden = true;
        group.setAttribute("aria-describedby", er.id);
        field.append(er); qs.append(field);
      });
      nt.addEventListener("change", () => {
        e.nt = nt.checked; qs.hidden = e.nt; ntNote.hidden = !e.nt;
        form.querySelectorAll(".sv-question").forEach(clearError); setMsg("", ""); paint(form);
      });
      form.append(ntRow, ntNote, qs);
      E.body.append(card, form);
      paint(form);
      E.next.textContent = st.fromConfirm ? S("backCheck") : i === n - 1 ? S("toCheck") : T("sv.nextpage");
    }
    /* 選んだ印をクラスでも付ける（:has() が使えない古いブラウザのため。survey-form.js の paintChecked と同じ） */
    function paint(scope) {
      scope.querySelectorAll(".sv-option").forEach(opt => {
        const box = opt.querySelector("input");
        opt.classList.toggle("sv-on", !!(box && box.checked));
      });
    }
    function clearError(field) {
      const er = field.querySelector(".sv-field-error"), g = field.querySelector("[role=radiogroup]");
      if (er) { er.textContent = ""; er.hidden = true; }
      if (g) g.removeAttribute("aria-invalid");
    }
    function showErrors(keys) {
      let first = null;
      keys.forEach(k => {
        const field = E.body.querySelector('.sv-question[data-question="' + k + '"]');
        if (!field) return;
        const er = field.querySelector(".sv-field-error");
        er.textContent = S("required"); er.hidden = false;
        field.querySelector("[role=radiogroup]").setAttribute("aria-invalid", "true");
        if (!first) first = field;
      });
      if (first && first.scrollIntoView) first.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    function confirm() {
      E.step.textContent = S("check.step");
      E.body.append(rich("h2", "ts-check-t", S("check.t")));
      const list = make("div", "ts-list");
      teachers().forEach((t, i) => {
        const e = st.answers[t.id], todo = missing(def(), e).length > 0;
        const row = make("div", "ts-row" + (todo ? " todo" : ""));
        const who = make("div", "ts-who");
        who.append(make("div", "ts-row-kana", t.kana || t.name || ""));
        if (t.kana) who.append(make("div", "ts-row-name", t.name || ""));
        who.append(rich("div", "ts-state " + (todo ? "todo" : e.nt ? "nt" : "ok"), S(todo ? "state.todo" : e.nt ? "state.nt" : "state.ok")));
        const fix = make("button", "sbtn quiet ts-fix", S("fix")); fix.type = "button";
        fix.addEventListener("click", () => { if (st.busy) return; st.fromConfirm = true; go(i + 1); });
        row.append(photoSlot(t, "sm"), who, fix);
        list.append(row);
      });
      E.body.append(list, rich("p", "sv-hint ts-check-note", S("check.note")));
      E.next.textContent = st.data.submitted_at ? T("sv.resubmit") : T("sv.submit");
    }

    function go(p) { st.page = p; render(); }
    function next() {
      if (!st || !st.data || st.busy || st.done) return;
      const n = teachers().length, p = st.page;
      if (p === 0) { go(1); return; }
      if (p <= n) {
        const miss = missing(def(), st.answers[teachers()[p - 1].id]);
        if (miss.length) { showErrors(miss); setMsg("err", T("sv.pageerr")); return; }
        if (st.fromConfirm || p === n) { st.fromConfirm = false; go(n + 1); return; }
        go(p + 1); return;
      }
      submit();
    }
    function prev() {
      if (!st || !st.data || st.busy || st.page === 0) return;
      st.fromConfirm = false; go(st.page - 1);
    }
    async function submit() {
      const at = firstIncomplete(def(), teachers(), st.answers);
      if (at >= 0) {   // ふつうは起きない（「つぎへ」で止めている）。起きたら、その先生のページへ戻して見せる
        st.fromConfirm = true; go(at + 1);
        showErrors(missing(def(), st.answers[teachers()[at].id])); setMsg("err", T("sv.pageerr"));
        return;
      }
      const token = st.token, label = E.next.textContent;
      st.busy = true; E.next.disabled = true; E.prev.disabled = true; E.next.textContent = T("q.sending");
      try {
        const res = await env.api.rpc("submit_teacher_survey", { p_round_id: st.round.round_id, p_answers: payload(def(), teachers(), st.answers) });
        if (st.token !== token) return;
        drafts.delete(draftKey(st.round));
        st.done = true;
        env.onSubmitted(st.round, (res && res.submitted_at) || new Date().toISOString());
      } catch (e) {
        if (st.token === token) setMsg("err", T("q.fail", { msg: e.message }));
      } finally {
        if (st.token === token && !st.done) { st.busy = false; E.next.disabled = false; E.prev.disabled = false; E.next.textContent = label; }
      }
    }
    function keep() {
      if (st && st.data && !st.done) drafts.set(draftKey(st.round), { answers: JSON.parse(JSON.stringify(st.answers)), page: st.page });
    }
    function back() {
      if (!st) { env.onExit(); return; }
      if (st.busy) return;
      const leave = () => { keep(); st.token = {}; env.onExit(); };   // 読みかけの写真・答えを捨てる
      if (st.data && !st.done && JSON.stringify(st.answers) !== st.snap) env.askQuit(leave);
      else leave();
    }
    /* ポータルの言語（ヘッダー）を変えたとき。訳のある言語ならそれで、無ければ日本語で描き直す */
    function relang() {
      if (!st || !st.data || st.done) return;
      st.lang = env.pickLang(st.codes); env.useLang(st.lang); render();
    }
    E.next.addEventListener("click", next);
    E.prev.addEventListener("click", prev);
    E.back.addEventListener("click", back);
    E.lang.addEventListener("click", () => {
      if (!st || !st.data || st.busy) return;
      env.langSheet(st.codes, st.lang, code => { st.lang = code; env.setLang(code); render(); });
    });
    return {
      open, back, relang,
      clearDrafts() { drafts.clear(); },
      state: () => st,
      draftCount: () => drafts.size,
    };
  }

  return {
    KEY, LIST_DEF, MSG, addMessages, say, pick, plain, usable, langsOf, missing, firstIncomplete, payload, dayNames, initial, screen,
  };
});
