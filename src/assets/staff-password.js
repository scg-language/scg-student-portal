/* 職員（マスター）のパスワードの決め直し — スマホ（master-phone.html）と PC（master.html）で同じものを使う（2026-12-03）
 *
 * ■ なぜ
 *   ・常勤の先生にマスターのアカウントを配る（2026-12-04）。はじめのパスワードは「scg＋ID」（例 scgm002）で紙に刷る
 *   ・はじめてログインしたら、決め直すまで先へ進ませない（学生と同じ）。あとから自分で変えることもできる
 *   ・判定はサーバー（RPC my_password_is_initial。db/2026-12-03_staff_initial_password.sql で職員にも広げた）
 *     ★RPC が古い（学生だけ）・通信の失敗では false＝今までどおり先へ進む（ログインを止めない）
 *
 * ■ 決まり（学生の画面・Supabase の Password requirements と同じ）
 *   8文字以上・英字と数字をまぜる・全角や空白は使えない・はじめのパスワードと同じにしない
 *
 * ■ 文言はふつうの日本語（社員が使う画面）
 *
 * ■ 使い方
 *   StaffPassword.render(親要素, { forced, onDone, onCancel, onLogout })
 *   StaffPassword.problem(pw, pw2, loginId) … 手元の検査（null＝問題なし）。検査から直接呼ぶ
 *   StaffPassword.serverMessage(err)        … サーバーに断られたときの文
 */
(function () {
  "use strict";

  const MSG = {
    empty:   "新しいパスワードを入れてください。",
    ascii:   "全角の文字や空白は使えません。半角の英字と数字で入れてください。",
    len:     "8文字以上にしてください。",
    chars:   "英字と数字をまぜてください。",
    initial: "はじめのパスワード（scg＋ID）とは別のものにしてください。",
    match:   "2つの欄が同じになっていません。",
    pwned:   "このパスワードはよく使われていて、外に知られています。別のものにしてください。",
    weak:    "このパスワードは使えません。別のものにしてください。",
    same:    "いまのパスワードと同じです。別のものにしてください。",
    reauth:  "時間がたったので、いちどログアウトして、入り直してから変えてください。",
    other:   "変えられませんでした。通信を確かめて、もう一度押してください。",
  };

  /* ログイン中の ID（m001 など）。トークンの中のメールの @ より前 */
  function loginId() {
    try {
      const tok = (window.api && api.token) || "";
      const part = tok.split(".")[1];
      if (!part) return "";
      const json = JSON.parse(decodeURIComponent(escape(atob(part.replace(/-/g, "+").replace(/_/g, "/")))));
      return String(json.email || "").split("@")[0].toLowerCase();
    } catch (e) { return ""; }
  }

  /* 送る前に手元で見る。null＝問題なし／文字列＝MSG のキー */
  function problem(pw, pw2, id) {
    if (!pw) return "empty";
    if (/[^\x21-\x7E]/.test(pw)) return "ascii";
    if (pw.length < 8) return "len";
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "chars";
    const no = String(id || "").trim().toLowerCase();
    if (no && pw.toLowerCase() === "scg" + no) return "initial";
    if (pw !== pw2) return "match";
    return null;
  }

  /* サーバーに断られたとき → MSG のキー */
  function serverKey(e) {
    const rs = (e && e.reasons) || [];
    if ((e && e.code === "weak_password") || rs.length) {
      if (rs.includes("pwned")) return "pwned";
      if (rs.includes("length")) return "len";
      if (rs.includes("characters")) return "chars";
      return "weak";
    }
    if (e && e.code === "same_password") return "same";
    if (e && (e.code === "reauthentication_needed" || e.code === "reauthentication_not_valid")) return "reauth";
    return "other";
  }

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  /* 画面を描く。forced＝はじめのパスワードのまま（戻れない・ログアウトだけ） */
  function render(parent, opts) {
    opts = opts || {};
    const box = el("div", "spw");
    box.appendChild(el("h1", "spw-title", opts.forced ? "はじめに、パスワードを決めてください" : "パスワードを変える"));
    if (opts.forced) box.appendChild(el("p", "spw-lead", "いまは配られたパスワード（scg＋ID）のままです。ほかの人に知られないように、自分だけのパスワードに変えてから使ってください。"));
    box.appendChild(el("p", "spw-rule", "8文字以上・英字と数字をまぜる"));

    const mk = (id, label) => {
      const f = el("div", "spw-f"), l = el("label", null, label), i = el("input");
      l.htmlFor = id; i.id = id; i.type = "password"; i.autocomplete = "new-password";
      i.autocapitalize = "none"; i.setAttribute("autocorrect", "off"); i.spellcheck = false;
      f.appendChild(l); f.appendChild(i); box.appendChild(f); return i;
    };
    /* ブラウザのパスワード保存が「どの ID のパスワードか」を分かるように、隠した ID 欄を置く */
    const u = el("input"); u.type = "text"; u.autocomplete = "username"; u.value = loginId(); u.hidden = true; u.id = "spw-user"; box.appendChild(u);
    const p1 = mk("spw-new", "新しいパスワード");
    const p2 = mk("spw-new2", "もう一度");
    const save = el("button", "spw-save", "このパスワードにする"); save.type = "button"; save.id = "spw-save";
    box.appendChild(save);
    const msg = el("div", "spw-msg"); msg.id = "spw-msg"; msg.setAttribute("role", "alert"); box.appendChild(msg);
    if (opts.forced) {
      const out = el("button", "spw-sub", "ログアウト"); out.type = "button"; out.id = "spw-logout";
      out.onclick = () => { if (opts.onLogout) opts.onLogout(); };
      box.appendChild(out);
    } else {
      const back = el("button", "spw-sub", "変えずに戻る"); back.type = "button"; back.id = "spw-back";
      back.onclick = () => { if (opts.onCancel) opts.onCancel(); };
      box.appendChild(back);
    }
    box.appendChild(el("p", "spw-note", "忘れたときは、情報管理者（佐々木）に言ってください。はじめのパスワードに戻せます。"));
    parent.appendChild(box);
    if (window.attachPasswordEye) window.attachPasswordEye(box);

    save.onclick = async () => {
      msg.textContent = ""; msg.className = "spw-msg";
      const bad = problem(p1.value, p2.value, loginId());
      if (bad) { msg.textContent = MSG[bad]; msg.className = "spw-msg err"; return; }
      save.disabled = true; const label = save.textContent; save.textContent = "変えています…";
      try {
        await api.changePassword(p1.value);
        p1.value = ""; p2.value = "";
        if (opts.onDone) await opts.onDone();
      } catch (e) {
        msg.textContent = MSG[serverKey(e)]; msg.className = "spw-msg err";
      } finally { save.disabled = false; save.textContent = label; }
    };
    p2.addEventListener("keydown", e => { if (e.key === "Enter") save.click(); });
    return box;
  }

  window.StaffPassword = {
    render, problem, loginId,
    message: k => MSG[k] || MSG.other,
    serverMessage: e => MSG[serverKey(e)],
    DONE: "パスワードを変えました。次からは新しいパスワードでログインしてください。",
  };
})();
