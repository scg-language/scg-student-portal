/* scg-student-portal API層
 * ライブラリ依存ゼロ。Supabase REST を fetch で直接叩く。
 * ・ANON_KEY は「公開して良い鍵」（行単位アクセス制御=RLSが実際の門番。鍵は住所にすぎない）
 * ・全リクエストに自動再送（指数バックオフ+ジッタ）→ 教室で150台が一斉タップしても自然に分散する
 */
const SB_URL = "https://egdcbxzpgwenmfabpodd.supabase.co";
const SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVnZGNieHpwZ3dlbm1mYWJwb2RkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgzNTcwNDYsImV4cCI6MjEwMzkzMzA0Nn0.m908C67Nh4KsYnH_LWvP4wAjOtxI79hhE-BKS1MCxX0";
const MAIL_DOMAIN = "stu.scg-portal.jp"; // 学籍番号→内部メールアドレス変換（実在しない管理用ドメイン）
/* エラー文言: i18n.js（t）が読まれていればその言語、無ければ日本語の fallback */
const M = (key, fallback, vars) => {
  if (typeof t === "function") return t(key, vars);
  let s = fallback; if (vars) Object.keys(vars).forEach(k => { s = s.split("{" + k + "}").join(vars[k]); });
  return s;
};

/* ログインは localStorage で持続化する（重要）:
 * Supabaseのサインイン APIには同一IPからの回数制限がある。学校Wi-Fiで全員が
 * 同時にログインし直すと弾かれるため、「一度ログインしたら保持」が正しい運用。
 * 小テスト当日はログイン済みの状態で開くだけ → データAPIには制限がなく150同時OK（実測済）。 */
// Room displays never restore or read a teacher's browser session.
const _roomDisplayOnly = window.SCG_ROOM_DISPLAY_ONLY === true;
/* マスターの画面（master.html・master-phone.html）は、ログインをブラウザに残さない（2026-11-24 きあ）。
 * タブを閉じたら消える＝開くたびにログインする。パスワードそのものは、ブラウザの「パスワードを保存」で覚えさせてよい。
 * なぜ：マスターは名簿と全員の結果を見られる。共用の PC に残ると、次に触った人が開けてしまう。
 * 学生と先生の画面は、今までどおり残す（自分のスマホで使う・見られる範囲が狭い）。
 * 🔴 残す場所が別なので、先生の画面でログインしていても、マスターの画面は別にログインが要る（逆も同じ）。 */
const _sessionOnly = window.SCG_SESSION_ONLY === true;
let _store = { getItem() { return null; }, setItem() {}, removeItem() {} };
if (!_roomDisplayOnly) {
  if (_sessionOnly) _store = sessionStorage;
  else {
    _store = localStorage;
    try { _store.setItem("_t", "1"); _store.removeItem("_t"); } catch (e) { _store = sessionStorage; }
  }
}

const api = {
  token: _store.getItem("sp_token") || null,
  profile: JSON.parse(_store.getItem("sp_profile") || "null"),

  /* 再送つきfetch: 429/5xx/ネットワーク断は最大4回リトライ */
  async _fetch(path, opts = {}, tries = 4) {
    const headers = Object.assign({
      "apikey": SB_ANON,
      "Content-Type": "application/json",
    }, opts.headers || {});
    if (this.token) headers["Authorization"] = "Bearer " + this.token;
    let lastErr = null;
    for (let i = 0; i < tries; i++) {
      try {
        const res = await fetch(SB_URL + path, Object.assign({}, opts, { headers }));
        if (res.status === 429 || res.status >= 500) {
          lastErr = new Error("server busy: " + res.status);
        } else {
          return res; // 4xx（認証エラー等）は再送しない
        }
      } catch (e) {
        lastErr = e; // ネットワーク断
      }
      // 指数バックオフ + ジッタ: 0.6s→1.2s→2.4s（±50%乱数）
      const wait = 600 * Math.pow(2, i) * (0.5 + Math.random());
      await new Promise(r => setTimeout(r, wait));
    }
    throw lastErr;
  },

  async login(studentNo, password) {
    const email = studentNo.trim().toLowerCase() + "@" + MAIL_DOMAIN;
    let res;
    try {
      res = await this._fetch("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
    } catch (e) {   // 混んでいて（429）やり直しても通らなかった・通信が切れた＝英文を見せない
      throw new Error(M("err.busy", "いま こんでいます。すこし まってから、もういちど おしてください"));
    }
    /* はじめのパスワード（scg＋学籍番号）を、SCG… や Scg… と打った人を通す（2026-11-24 きあ）。
     * スマホが頭を大文字にしてしまうことがある。断られたときだけ、「scg＋数字7けた」の形なら小文字に直して1回だけ試す。
     * ★この形にしか効かない＝自分で決めたパスワードの大文字・小文字は、今までどおり区別する */
    if (!res.ok && res.status !== 429 && /^scg[0-9]{7}$/i.test(password) && password !== password.toLowerCase()) {
      try {
        const again = await this._fetch("/auth/v1/token?grant_type=password", {
          method: "POST", body: JSON.stringify({ email, password: password.toLowerCase() }),
        });
        if (again.ok) res = again;
      } catch (e) { /* 通らなければ、はじめの返事で断る */ }
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) throw new Error(M("err.busy", "いま こんでいます。すこし まってから、もういちど おしてください"));
      if (body.error_code === "invalid_credentials" || res.status === 400)
        throw new Error(M("err.badlogin", "番号かパスワードがちがいます"));
      throw new Error(M("err.login", "ログインできませんでした（{s}）", { s: res.status }));
    }
    const data = await res.json();
    this.token = data.access_token;
    _store.setItem("sp_token", this.token);
    if (data.refresh_token) _store.setItem("sp_refresh", data.refresh_token);
    // プロフィール取得
    const p = await this._fetch("/rest/v1/profiles?select=student_no,display_name,role,class_name&id=eq." + data.user.id);
    const rows = await p.json();
    if (!rows.length) throw new Error(M("err.noprofile", "プロフィールが見つかりません"));
    this.profile = rows[0];
    _store.setItem("sp_profile", JSON.stringify(this.profile));
    return this.profile;
  },

  /* パスワードが初期（scg＋学籍番号）のままか（2026-11-20・RPC my_password_is_initial）。
   * ★RPC がまだ無い DB（適用前）や通信の失敗では false＝今までどおりホームへ進む（ログインを止めない） */
  async passwordIsInitial() {
    try {
      const res = await this._authed("/rest/v1/rpc/my_password_is_initial", { method: "POST", body: "{}" });
      if (!res.ok) return false;
      return (await res.json()) === true;
    } catch (e) { return false; }
  },

  /* はじめのお知らせ（個人情報のあつかい）を読んだか（2026-11-22・RPC my_notice_status）。
   * 返す形＝{ key, version, read, read_at, read_before, required }。
   * ★RPC がまだ無い DB や通信の失敗では null＝今までどおりホームへ進む（ログインを止めない） */
  async noticeStatus(key) {
    try {
      const res = await this._authed("/rest/v1/rpc/my_notice_status", { method: "POST", body: JSON.stringify({ p_key: key }) });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) { return null; }
  },

  /* 「よみました」（RPC ack_notice）。断られたら code を持つ Error を投げる（PT409＝文が新しくなった） */
  async ackNotice(key, version, lang) {
    const res = await this._authed("/rest/v1/rpc/ack_notice", {
      method: "POST", body: JSON.stringify({ p_key: key, p_version: version, p_lang: lang }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const e = new Error("ack_notice " + res.status); e.code = body.code || String(res.status); throw e;
    }
    return res.json();
  },

  /* 自分のパスワードを変える（Supabase Auth の PUT /auth/v1/user）。
   * 断られたら { code, reasons } を持つ Error を投げる＝画面が学生の言葉に置き換える（サーバーの英文を見せない） */
  async changePassword(newPw) {
    const res = await this._authed("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password: newPw }) });
    if (res.ok) return true;
    const b = await res.json().catch(() => ({}));
    const e = new Error("password change failed: " + res.status);
    e.code = b.error_code || b.code || String(res.status);
    e.reasons = (b.weak_password && b.weak_password.reasons) || b.reasons || [];
    throw e;
  },

  logout() {
    this.token = null; this.profile = null;
    _store.removeItem("sp_token");
    _store.removeItem("sp_profile");
    _store.removeItem("sp_refresh");
  },

  /* トークン失効時: リフレッシュトークンで静かにログインし直す（2026-11-24 に作り直し）。
   * 返すのは3つ： "ok"＝新しいトークンになった／"denied"＝サーバーが断った（ログインし直しが要る）／
   *              "busy"＝混んでいる・通信が切れた（ログインは生きているかもしれない）
   * 🔴 "busy" でログアウトしない。この更新には「同じ場所から何回まで」の制限があり、教室で全員が一斉に開くと
   *    断られることがある（429）。そこでログイン画面に戻すと、全員がパスワードを入れ直して、今度はログインの制限に当たる。
   * ★1人の画面から同時に2本送らない（_refreshing）。画面は読み込みを何本も並べて送るので、
   *   そのままだと1人で何回も更新を送り、制限を自分たちで食いつぶす。 */
  _refreshing: null,
  _refresh() {
    if (!this._refreshing) {
      this._refreshing = this._refreshOnce().finally(() => { this._refreshing = null; });
    }
    return this._refreshing;
  },
  async _refreshOnce() {
    const rt = _store.getItem("sp_refresh");
    if (!rt) return "denied";
    try {
      // 6回まで（待ちは およそ 0.6→1.2→2.4→4.8→9.6 秒。合わせて20秒ほど）
      const res = await this._fetch("/auth/v1/token?grant_type=refresh_token", {
        method: "POST", body: JSON.stringify({ refresh_token: rt }),
      }, 6);
      if (!res.ok) return "denied";
      const data = await res.json();
      this.token = data.access_token;
      _store.setItem("sp_token", this.token);
      if (data.refresh_token) _store.setItem("sp_refresh", data.refresh_token);
      return "ok";
    } catch (e) { return "busy"; }
  },

  async _authed(path, opts) {
    let res = await this._fetch(path, opts);
    if (res.status === 401) {
      const r = await this._refresh();
      if (r === "ok") res = await this._fetch(path, opts); // 新トークンで1回だけやり直す
      else if (r === "busy") throw new Error(M("err.busy", "いま こんでいます。すこし まってから、もういちど おしてください"));
    }
    if (res.status === 401) { this.logout(); location.reload(); throw new Error(M("err.relogin", "再ログインしてください")); }
    return res;
  },

  async get(path) {
    const res = await this._authed(path);
    if (!res.ok) throw new Error(M("err.read", "読み込みに失敗しました（{s}）", { s: res.status }));
    return res.json();
  },

  /* upsert: 同じキーの行があれば上書き（アンケートの再提出用） */
  async upsert(table, conflictCols, body) {
    const res = await this._authed("/rest/v1/" + table + "?on_conflict=" + conflictCols, {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      throw new Error(b.message || M("err.send", "送信に失敗しました（{s}）", { s: res.status }));
    }
    return res.json();
  },

  async rpc(name, args) {
    const res = await this._authed("/rest/v1/rpc/" + name, {
      method: "POST", body: JSON.stringify(args || {}),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message || M("err.send", "送信に失敗しました（{s}）", { s: res.status }));
    }
    return res.json();
  },

  /* 非公開の置き場（Storage）の写真に、期限つきの URL を作る（2026-12-21・講師アンケートの先生の写真）。
   * 作れるかどうかは Storage の決まり（storage.objects の select）が決める＝見てよい写真の分だけ返る。
   * 返す形＝{ 写真の鍵: URL }。作れなかった鍵は入らない（画面は名前だけで出す） */
  async signStorage(bucket, paths, expiresIn) {
    const res = await this._authed("/storage/v1/object/sign/" + encodeURIComponent(bucket), {
      method: "POST", body: JSON.stringify({ expiresIn: expiresIn || 1800, paths: paths || [] }),
    });
    if (!res.ok) throw new Error(M("err.read", "読み込みに失敗しました（{s}）", { s: res.status }));
    const out = {};
    ((await res.json()) || []).forEach(r => {
      if (r && !r.error && typeof r.signedURL === "string" && r.signedURL) out[r.path] = encodeURI(SB_URL + "/storage/v1" + r.signedURL);
    });
    return out;
  },

  /* Supabase の Edge Function を、ログイン中の人の資格で呼ぶ（2026-11-24・アカウントの発行）。
   * ★やり直しをしない（tries=1）。作る系の呼び出しを、こちらの判断で2回送らないため。
   *   断られたら status を持つ Error を投げる（404＝まだ置かれていない） */
  async fn(name, body) {
    const path = "/functions/v1/" + name, opts = { method: "POST", body: JSON.stringify(body || {}) };
    let res = await this._fetch(path, opts, 1);
    if (res.status === 401 && (await this._refresh()) === "ok") res = await this._fetch(path, opts, 1);
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      const e = new Error((b && b.message) || M("err.send", "送信に失敗しました（{s}）", { s: res.status }));
      e.status = res.status; throw e;
    }
    return res.json();
  },

  /* Display-only RPC: always use the anonymous role, never this.token. */
  async publicRpc(name, args) {
    if (name !== "get_teacher_demo_display") throw new Error("表示用の接続先ではありません。");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(SB_URL + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers: { "apikey": SB_ANON, "Authorization": "Bearer " + SB_ANON, "Content-Type": "application/json" },
        body: JSON.stringify(args || {}),
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
      if (!res.ok) throw new Error("教室画面に接続できませんでした。");
      return await res.json();
    } finally { clearTimeout(timeout); }
  },
};
