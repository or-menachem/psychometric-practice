import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Public (publishable) key: safe to ship in the browser. Profiles have no passwords by design.
const SUPABASE_URL = "https://gdvzyfmcuzvxnzkydvlp.supabase.co";
const SUPABASE_KEY = "sb_publishable_J-QI-00_HvK-B1WdsJUg7g_XHwRbqDV";
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

const $app = document.getElementById("app");
const $tabbar = document.getElementById("tabbar");
const $zoom = document.getElementById("zoom");

const CH_NAME = { verbal1: "חשיבה מילולית – פרק ראשון", verbal2: "חשיבה מילולית – פרק שני", quant1: "חשיבה כמותית – פרק ראשון", quant2: "חשיבה כמותית – פרק שני" };
const CH_ORDER = ["verbal1", "verbal2", "quant1", "quant2"];
const CH_MINUTES = 20;
const WRITING_MINUTES = 30;

let M = null;            // manifest
let QBY = {};            // question id -> question
let profile = JSON.parse(localStorage.getItem("profile") || "null");
let session = null;      // active practice session
let timerHandle = null;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const img = (f) => `img/${f}`;
const examName = (id) => M.exams.find((e) => e.id === id)?.name ?? id;
const isVerbal = (q) => q.c.startsWith("verbal");
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const fmt = (sec) => { sec = Math.max(0, Math.round(sec)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`; };
const pct = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "–");

const FOCUS = new Set(["/run", "/write", "/pick"]);
function setChrome(path) {
  document.body.classList.toggle("focus", FOCUS.has(path));
  $tabbar.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.tab === path || (path === "/" && a.dataset.tab === "/")));
}
async function refreshDueDot() {
  if (!profile) return;
  const n = await dueCount();
  const d = document.getElementById("duedot");
  d.hidden = !n; d.textContent = n;
}
const TYPE_COLOR = { analogies: "var(--c-verbal)", sentence_completion: "var(--c-verbal)", understanding: "var(--c-verbal)", reading: "var(--c-reading)", problems: "var(--c-quant)", graph: "var(--c-graph)", table: "var(--c-table)" };
const TYPE_NOTE = { analogies: "זוגות מילים", sentence_completion: "השלמת משפטים", understanding: "משפטים וטיעונים", reading: "קטעי קריאה", problems: "אלגברה, גאומטריה ועוד", graph: "קריאת תרשימים", table: "קריאת טבלאות" };
const DAYS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];

// ---------- data ----------
async function loadManifest() {
  const r = await fetch("data/manifest.json");
  M = await r.json();
  for (const q of M.questions) QBY[q.id] = q;
}

// step-by-step explanations, one file per exam, loaded on demand
const EX = {};
function loadExplain(examId) {
  return (EX[examId] ??= fetch(`data/explain/${examId}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
}
function explainHTML(q) {
  const box = `<div class="explain" data-qid="${q.id}">`;
  const p = EX[q.e];
  if (!p || typeof p.then === "function") return `${box}<p class="muted">טוען הסבר…</p></div>`;
  return box + renderExplain(p[q.id]) + "</div>";
}
function renderExplain(t) {
  if (!t) return `<h3>הסבר</h3><p class="muted">ההסבר לשאלה הזו עוד לא מוכן.</p>`;
  const out = [];
  let list = null;
  for (const raw of t.split("\n")) {
    const line = raw.trim();
    if (!line) { list = null; continue; }
    const li = line.match(/^([-•]|\d+\.)\s+(.*)$/);
    if (li) {
      const tag = /\d/.test(li[1]) ? "ol" : "ul";
      if (!list || list.tag !== tag) { list = { tag, items: [], start: parseInt(li[1], 10) || 1 }; out.push(list); }
      list.items.push(li[2]); continue;
    }
    list = null; out.push(line);
  }
  return `<h3>איך פותרים</h3>` + out.map((x) => typeof x === "object" ? `<${x.tag}${x.start > 1 ? ` start="${x.start}"` : ""}>${x.items.map((l) => `<li>${fmtEx(l)}</li>`).join("")}</${x.tag}>` : `<p>${fmtEx(x)}</p>`).join("");
}
// **bold** and `math` (kept left-to-right)
const fmtEx = (l) => esc(l).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, '<bdi dir="ltr" class="m">$1</bdi>');
function fillExplain(q) {
  const p = EX[q.e];
  const ready = p && typeof p.then !== "function";
  if (ready) return;
  loadExplain(q.e).then((data) => {
    EX[q.e] = data;
    const el = $app.querySelector(`.explain[data-qid="${q.id}"]`);
    if (el) el.innerHTML = renderExplain(data[q.id]);
  });
}

async function dueCount() {
  const { count } = await sb.from("review").select("qid", { count: "exact", head: true }).eq("profile_id", profile.id).lte("due", today());
  return count ?? 0;
}

async function recordAnswer(q, chosen, mode) {
  const correct = chosen === q.a;
  sb.from("attempts").insert({ profile_id: profile.id, qid: q.id, chosen, correct, mode }).then(() => {});
  // mistakes deck
  const { data: row } = await sb.from("review").select("streak").eq("profile_id", profile.id).eq("qid", q.id).maybeSingle();
  if (!correct) {
    await sb.from("review").upsert({ profile_id: profile.id, qid: q.id, due: addDays(1), streak: 0 });
  } else if (row) {
    const streak = row.streak + 1;
    if (streak >= 2) await sb.from("review").delete().eq("profile_id", profile.id).eq("qid", q.id);
    else await sb.from("review").update({ streak, due: addDays(3) }).eq("profile_id", profile.id).eq("qid", q.id);
  }
  return correct;
}

// ---------- score estimate (NITE tables from each booklet) ----------
function estimate(examId, rawV, rawQ) {
  const t = M.scores[examId];
  const V = t.raw[String(rawV)]?.V ?? null;
  let Q = t.raw[String(rawQ)]?.Q ?? null;
  if (Q === null) Q = 150;
  const general = (w) => {
    w = Math.round(w * 2) / 2;
    const row = t.general.find((r) => w >= r.weighted[0] && w <= r.weighted[1]) || (w < 50 ? t.general[0] : t.general[t.general.length - 1]);
    return row.general;
  };
  return {
    V, Q,
    multi: general((V + Q) / 2),
    verbalEmph: general((3 * V + Q) / 4),
    quantEmph: general((3 * Q + V) / 4),
  };
}

// ---------- views ----------
const routes = {};
function go(h) { location.hash = h; }
// true when the user already moved to another screen while this one was loading
const stale = (path) => (location.hash.slice(1) || "/").split("?")[0] !== path;
window.addEventListener("hashchange", render);

async function render() {
  stopTimer();
  const h = location.hash.slice(1) || "/";
  if (!profile && h !== "/pick") return go("/pick");
  const [path, query] = h.split("?");
  setChrome(routes[path] ? path : "/");
  const params = new URLSearchParams(query || "");
  const view = routes[path] || routes["/"];
  try {
    await view(params);
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="err">משהו השתבש: ${esc(e.message)}</div><a class="btn ghost" href="#/">חזרה לדף הבית</a>`;
  }
  window.scrollTo(0, 0);
}

routes["/pick"] = async () => {
  const { data: people } = await sb.from("profiles").select("id,name").order("created_at");
  if (stale("/pick")) return;
  $app.innerHTML = `
    <h1>מי <em>מתרגל?</em></h1>
    <p class="sub">בוחרים שם, וההתקדמות נשמרת אונליין. אין סיסמה.</p>
    <div class="list">${(people || []).map((p) => `<button class="item" data-id="${p.id}" data-name="${esc(p.name)}">${esc(p.name)}<span class="tag">‹</span></button>`).join("")}</div>
    <div class="label">שם חדש</div>
    <input type="text" id="newname" maxlength="30" placeholder="השם שלך">
    <div style="height:12px"></div>
    <button class="primary" id="add">יוצאים לדרך</button>`;
  $app.querySelectorAll("button.item").forEach((b) => b.onclick = () => {
    profile = { id: b.dataset.id, name: b.dataset.name };
    localStorage.setItem("profile", JSON.stringify(profile));
    go("/");
  });
  $app.querySelector("#add").onclick = async () => {
    const name = $app.querySelector("#newname").value.trim();
    if (!name) return;
    const { data, error } = await sb.from("profiles").insert({ name }).select().single();
    if (error) return alertBox(error.code === "23505" ? "השם הזה כבר קיים, בחרו אותו מהרשימה." : error.message);
    profile = { id: data.id, name: data.name };
    localStorage.setItem("profile", JSON.stringify(profile));
    go("/");
  };
};

function alertBox(msg) {
  const d = document.createElement("div");
  d.className = "err";
  d.textContent = msg;
  $app.prepend(d);
}

const GOALS = [10, 20, 30, 50];
routes["/"] = async () => {
  $app.innerHTML = `<p class="loading">טוען…</p>`;
  const [due, st] = await Promise.all([dueCount(), myStats(profile.id)]);
  if (stale("/")) return;
  const d = document.getElementById("duedot"); d.hidden = !due; d.textContent = due;
  const goal = Number(localStorage.getItem("goal") || 20);
  const todayN = st.today;
  const frac = Math.min(1, todayN / goal);
  const C = 2 * Math.PI * 42;
  const goalText = todayN >= goal ? "השלמת את המטרה היומית!" : todayN ? `עוד ${goal - todayN} שאלות למטרה היומית` : "עוד לא התחלת היום";
  $app.innerHTML = `
    <div class="homebar">
      <a class="who" href="#/me"><i>${esc(profile.name.trim()[0] || "?")}</i>${esc(profile.name)}</a>
      <a class="pill ${due ? "hot" : ""}" href="#/review"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/></svg>${due}</a>
    </div>

    <button class="goal" id="goal" aria-label="שינוי המטרה היומית">
      <svg viewBox="0 0 100 100" class="ring"><circle cx="50" cy="50" r="42"/><circle cx="50" cy="50" r="42" class="fill" style="stroke-dasharray:${C};stroke-dashoffset:${C * (1 - frac)}"/></svg>
      <div class="ringnum"><b>${todayN}</b><small>/${goal}</small></div>
      <div class="goaltext"><span>היום</span><b>${goalText}</b><small>הקשה משנה את המטרה</small></div>
    </button>

    <div class="tiles">
      <button class="tile3 brass" data-area="verbal"><span class="glyph">א</span><b>מילולית</b><small>10 שאלות</small></button>
      <button class="tile3 copper" data-area="quant"><span class="glyph">%</span><b>כמותית</b><small>10 שאלות</small></button>
      <a class="tile3 wide ${due ? "coral" : "plain"}" href="#/review"><span class="glyph">↺</span><b>חזרה על טעויות</b><small>${due ? `${due} שאלות מחכות לך היום` : "אין מה לחזור היום"}</small></a>
      <a class="tile3 plain" href="#/chapter"><span class="glyph sm">20′</span><b>פרק בזמן</b><small>כמו בבחינה</small></a>
      <a class="tile3 plain" href="#/exam"><span class="glyph sm">80′</span><b>מבחן מלא</b><small>עם אומדן ציון</small></a>
      <a class="tile3 plain" href="#/writing"><span class="glyph">✎</span><b>מטלת כתיבה</b><small>30 דקות</small></a>
      <a class="tile3 plain" href="#/drill"><span class="glyph">⚙</span><b>תרגול לפי בחירה</b><small>סוג, נושא ושנה</small></a>
    </div>
    ${st.lastExam ? `<a class="card3" href="#/me"><span>מבחן מלא אחרון · ${esc(examName(st.lastExam.exam))}</span><b>${st.lastExam.general_low}–${st.lastExam.general_high}</b><small>מילולי ${st.lastExam.verbal} · כמותי ${st.lastExam.quant}</small></a>` : ""}`;
  $app.querySelectorAll("button[data-area]").forEach((bt) => bt.onclick = () => {
    Object.assign(drillPrefs, { area: bt.dataset.area, types: [], topics: [], count: 10 });
    localStorage.setItem("drillPrefs", JSON.stringify(drillPrefs));
    startDrill();
  });
  $app.querySelector("#goal").onclick = () => {
    localStorage.setItem("goal", String(GOALS[(GOALS.indexOf(goal) + 1) % GOALS.length]));
    render();
  };
};

async function myStats(pid) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await sb.from("attempts").select("qid,correct,created_at").eq("profile_id", pid).range(from, from + 999);
    if (!data?.length) break;
    all.push(...data);
    if (data.length < 1000) break;
  }
  const s = { total: all.length, correct: 0, vc: 0, vt: 0, qc: 0, qt: 0, week: 0, lastExam: null, bestExam: null, exams: 0, days: new Set(), byType: {}, lastDay: null, lastDayCount: 0, weekDays: 0 };
  const weekAgo = Date.now() - 7 * 864e5;
  const now = new Date();
  const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()).getTime();
  const perDay = {};
  for (const a of all) {
    const v = a.qid.includes("_verbal");
    if (a.correct) s.correct++;
    if (v) { s.vt++; if (a.correct) s.vc++; } else { s.qt++; if (a.correct) s.qc++; }
    const t = new Date(a.created_at);
    if (t.getTime() > weekAgo) s.week++;
    const key = t.toLocaleDateString("en-CA");
    perDay[key] = (perDay[key] || 0) + 1;
    if (t.getTime() >= sunday) s.days.add(key);
    const type = QBY[a.qid]?.t;
    if (type) { s.byType[type] ??= { c: 0, t: 0 }; s.byType[type].t++; if (a.correct) s.byType[type].c++; }
  }
  s.weekDays = s.days.size;
  s.today = perDay[new Date().toLocaleDateString("en-CA")] || 0;
  const keys = Object.keys(perDay).sort();
  if (keys.length) { s.lastDay = keys[keys.length - 1]; s.lastDayCount = perDay[s.lastDay]; }
  const { data: res } = await sb.from("results").select("*").eq("profile_id", pid).eq("kind", "full").order("created_at", { ascending: false });
  if (res?.length) {
    s.lastExam = res[0];
    s.bestExam = res.reduce((b, r) => (r.general_high > b.general_high ? r : b), res[0]);
    s.exams = res.length;
  }
  return s;
}

// ----- me -----
routes["/me"] = async () => {
  $app.innerHTML = `<p class="loading">טוען…</p>`;
  const st = await myStats(profile.id);
  if (stale("/me")) return;
  const order = ["analogies", "sentence_completion", "understanding", "reading", "problems", "graph", "table"];
  const rows = order.filter((t) => st.byType[t] || t !== "sentence_completion").map((t) => {
    const v = st.byType[t] || { c: 0, t: 0 };
    const p = v.t ? Math.round((100 * v.c) / v.t) : 0;
    return `<div class="skill" style="--c:${TYPE_COLOR[t]}">
      <div class="top"><b>${M.types[t]}</b><span>${TYPE_NOTE[t]}</span><span class="pc">${v.t ? p + "%" : "–"}</span></div>
      <div class="bar"><i style="width:${p}%"></i></div>
      <div class="note">${v.t ? `${v.c} נכונות מתוך ${v.t}` : "עוד לא תרגלת את הסוג הזה"}</div>
    </div>`;
  }).join("");
  $app.innerHTML = `
    <h1>${esc(profile.name)}, <em>${st.total ? Math.round((100 * st.correct) / st.total) + "%" : "מתחיל"}</em></h1>
    <p class="sub">${st.total ? "אחוז תשובות נכונות בסך הכול" : "ההתקדמות תופיע כאן אחרי התרגול הראשון"}</p>
    <div class="hero">
      <div><div class="cap">שאלות שנענו</div><div class="big">${st.total}</div>
        <p class="muted" style="margin:10px 0 0">${st.week} השבוע${st.bestExam ? ` · אומדן הכי טוב ${st.bestExam.general_low}–${st.bestExam.general_high}` : ""}</p></div>
      <div class="side"><a href="#/review">טעויות</a><a href="#/pick">החלפה</a></div>
    </div>
    <div class="label">לפי סוג שאלה</div>
    ${rows}`;
};

// ----- drill setup -----
const drillPrefs = JSON.parse(localStorage.getItem("drillPrefs") || '{"area":"verbal","types":[],"topics":[],"years":[],"count":10,"fresh":true}');

routes["/drill"] = async () => {
  const p = drillPrefs;
  const years = [...new Set(M.exams.map((e) => e.id.split("_")[1]))].sort().reverse();
  const verbalTypes = ["analogies", "understanding", "reading"];
  const quantTypes = ["problems", "graph", "table"];
  const draw = () => {
    const types = p.area === "verbal" ? verbalTypes : quantTypes;
    $app.innerHTML = `
      <h1>תרגול</h1>
      <p class="sub">שאלות מכל 20 המבחנים, בערבוב.</p>
      <div class="seg" id="area">
        <span class="${p.area === "verbal" ? "on" : ""}" data-v="verbal">מילולית</span>
        <span class="${p.area === "quant" ? "on" : ""}" data-v="quant">כמותית</span>
      </div>
      <div class="label">סוג שאלה<span>בלי בחירה = הכול</span></div>
      <div class="chips" id="types">${types.map((t) => `<span class="chip ${p.types.includes(t) ? "on" : ""}" data-v="${t}">${M.types[t]}</span>`).join("")}</div>
      ${p.area === "quant" ? `<div class="label">נושא<span>לשאלות ובעיות</span></div>
      <div class="chips" id="topics">${Object.entries(M.topics).map(([k, v]) => `<span class="chip ${p.topics.includes(k) ? "on" : ""}" data-v="${k}">${v}</span>`).join("")}</div>
      <p class="muted small" style="margin-top:10px">התיוג לפי נושא אוטומטי ועלול לטעות פה ושם. השאלות עצמן לא שונו.</p>` : ""}
      <div class="label">שנים</div>
      <div class="chips" id="years">${years.map((y) => `<span class="chip ${p.years.includes(y) ? "on" : ""}" data-v="${y}">${y}</span>`).join("")}</div>
      <div class="label">כמה שאלות</div>
      <div class="seg" id="count">${[10, 20, 30].map((n) => `<span class="${p.count === n ? "on" : ""}" data-v="${n}">${n}</span>`).join("")}</div>
      <label class="check"><input type="checkbox" id="fresh" ${p.fresh ? "checked" : ""}> קודם שאלות שעוד לא עניתי עליהן</label>
      <p class="avail" id="avail"></p>
      <button class="primary" id="start">התחלה</button>`;
    const pool = drillPool();
    $app.querySelector("#avail").textContent = `${pool.length} שאלות מתאימות`;
    const toggle = (id, key, single) => $app.querySelectorAll(`#${id} .chip, #${id} span[data-v]`).forEach((c) => c.onclick = () => {
      const v = c.dataset.v;
      if (single) p[key] = key === "count" ? Number(v) : v;
      else p[key] = p[key].includes(v) ? p[key].filter((x) => x !== v) : [...p[key], v];
      if (key === "area") { p.types = []; p.topics = []; }
      localStorage.setItem("drillPrefs", JSON.stringify(p));
      draw();
    });
    toggle("area", "area", true); toggle("types", "types"); toggle("topics", "topics"); toggle("years", "years"); toggle("count", "count", true);
    $app.querySelector("#fresh").onchange = (e) => { p.fresh = e.target.checked; localStorage.setItem("drillPrefs", JSON.stringify(p)); };
    $app.querySelector("#start").onclick = startDrill;
  };
  draw();
};

function drillPool() {
  const p = drillPrefs;
  return M.questions.filter((q) =>
    (p.area === "verbal" ? isVerbal(q) : !isVerbal(q)) &&
    (!p.types.length || p.types.includes(q.t)) &&
    (!p.topics.length || p.area !== "quant" || (q.t === "problems" && p.topics.includes(q.tp))) &&
    (!p.years.length || p.years.includes(q.e.split("_")[1])) &&
    q.a);
}

async function startDrill() {
  let pool = shuffle(drillPool());
  if (!pool.length) return alertBox("אין שאלות שמתאימות לסינון.");
  if (drillPrefs.fresh) {
    const seen = new Set();
    for (let from = 0; ; from += 1000) {
      const { data } = await sb.from("attempts").select("qid").eq("profile_id", profile.id).range(from, from + 999);
      if (!data?.length) break;
      data.forEach((a) => seen.add(a.qid));
      if (data.length < 1000) break;
    }
    pool = [...pool.filter((q) => !seen.has(q.id)), ...pool.filter((q) => seen.has(q.id))];
  }
  // keep questions that share a passage/chart together
  const picked = pool.slice(0, drillPrefs.count);
  picked.sort((a, b) => (a.g || a.id).localeCompare(b.g || b.id) || a.n - b.n);
  session = { mode: "drill", ids: picked.map((q) => q.id), idx: 0, answers: {}, instant: true, started: Date.now() };
  go("/run");
}

// ----- review -----
routes["/review"] = async () => {
  const { data } = await sb.from("review").select("qid,due,streak").eq("profile_id", profile.id).order("due");
  const due = (data || []).filter((r) => r.due <= today() && QBY[r.qid]);
  const later = (data || []).filter((r) => r.due > today());
  if (stale("/review")) return;
  const d = document.getElementById("duedot"); d.hidden = !due.length; d.textContent = due.length;
  $app.innerHTML = `
    <h1>חזרה על <em>טעויות</em></h1>
    <p class="sub">שאלה שטעית בה חוזרת למחרת. תשובה נכונה מחזירה אותה אחרי 3 ימים, ואחרי שתי תשובות נכונות היא יוצאת מהרשימה.</p>
    <div class="score">
      <div class="k">לחזרה היום</div>
      <div class="big ${due.length ? "" : "cream"}" style="${due.length ? "color:var(--c-review)" : ""}">${due.length}</div>
      <div class="d">${later.length} נוספות בימים הקרובים</div>
    </div>
    ${due.length ? `<button class="primary" id="go">התחלת חזרה</button>` : `<a class="btn ghost" href="#/drill">אין מה לחזור היום. לתרגול רגיל</a>`}`;
  if (due.length) $app.querySelector("#go").onclick = () => {
    const ids = shuffle(due.map((r) => r.qid)).slice(0, 30);
    session = { mode: "review", ids, idx: 0, answers: {}, instant: true, started: Date.now() };
    go("/run");
  };
};

// ----- chapter / exam setup -----
routes["/chapter"] = async () => {
  $app.innerHTML = `
    <h1>פרק <em>בזמן</em></h1>
    <p class="sub">${CH_MINUTES} דקות לפרק, כמו בבחינה. התשובות הנכונות מופיעות בסוף.</p>
    <div class="label">מבחן</div>
    <select id="exam">${M.exams.map((e) => `<option value="${e.id}">${e.name}</option>`).join("")}</select>
    <div class="label">פרק</div>
    <div class="list">${CH_ORDER.map((c) => `<button class="item" data-c="${c}">${CH_NAME[c]}<span class="tag">${c.startsWith("verbal") ? 23 : 20} שאלות ‹</span></button>`).join("")}</div>`;
  $app.querySelectorAll("button.item").forEach((b) => b.onclick = () => {
    const exam = $app.querySelector("#exam").value;
    startTimed("chapter", exam, [b.dataset.c]);
  });
};

routes["/exam"] = async () => {
  const { data: done } = await sb.from("results").select("exam").eq("profile_id", profile.id).eq("kind", "full");
  const doneSet = new Set((done || []).map((r) => r.exam));
  if (stale("/exam")) return;
  $app.innerHTML = `
    <h1>מבחן <em>מלא</em></h1>
    <p class="sub">4 פרקים ברצף, ${CH_MINUTES} דקות לכל פרק. בסוף מקבלים אומדן ציון לפי טבלאות המרכז הארצי מאותה חוברת. מטלת הכתיבה בנפרד.</p>
    <div class="list">${M.exams.map((e) => `<button class="item" data-e="${e.id}">${e.name}<span class="tag ${doneSet.has(e.id) ? "ok" : ""}">${doneSet.has(e.id) ? "בוצע" : "80 דק׳ ‹"}</span></button>`).join("")}</div>`;
  $app.querySelectorAll("button.item").forEach((b) => b.onclick = () => startTimed("exam", b.dataset.e, CH_ORDER));
};

function startTimed(mode, exam, chapters) {
  const ids = [];
  const bounds = [];
  for (const c of chapters) {
    const qs = M.questions.filter((q) => q.e === exam && q.c === c).sort((a, b) => a.n - b.n);
    bounds.push({ c, start: ids.length, end: ids.length + qs.length });
    ids.push(...qs.map((q) => q.id));
  }
  session = { mode, exam, chapters: bounds, chIdx: 0, ids, idx: 0, answers: {}, instant: false, end: Date.now() + CH_MINUTES * 60e3 };
  go("/run");
}

// ----- question runner -----
routes["/run"] = async () => {
  if (!session) return go("/");
  drawQuestion();
};

function chapterBounds() {
  return session.chapters ? session.chapters[session.chIdx] : { start: 0, end: session.ids.length };
}

function drawQuestion() {
  const s = session;
  const b = chapterBounds();
  const q = QBY[s.ids[s.idx]];
  const ans = s.answers[q.id];
  const group = q.g ? M.groups[q.g] : null;
  const prevSameGroup = s.idx > b.start && QBY[s.ids[s.idx - 1]].g === q.g;
  const checked = s.instant && ans !== undefined;
  const pick = s.instant ? (checked ? ans : s.pending) : ans;
  const label = s.mode === "drill" || s.mode === "review" ? `${examName(q.e)} · ${M.types[q.t] || CH_NAME[q.c]}` : `${examName(s.exam)} · ${CH_NAME[q.c]}`;
  const posInCh = s.idx - b.start + 1;
  const lenCh = b.end - b.start;
  const doneCount = s.instant ? s.ids.slice(b.start, b.end).filter((id) => s.answers[id] !== undefined).length : posInCh - 1;
  const groupTitle = group ? (group.kind === "reading" ? "קטע הקריאה" : group.kind === "instructions" ? `הנתונים לשאלות ${group.range[0]}–${group.range[1]}` : group.kind === "table" ? "הטבלה" : "התרשים") : "";
  const right = checked && ans === q.a;
  $app.innerHTML = `
    <div class="qbar">
      <button class="x" id="quit" aria-label="יציאה">✕</button>
      <div class="pbar"><i style="width:${Math.max(4, (100 * doneCount) / lenCh)}%"></i></div>
      ${s.end ? `<span class="timer" id="timer"></span>` : s.streak >= 2 ? `<span class="combo">${s.streak} ברצף</span>` : `<span class="count">${posInCh}/${lenCh}</span>`}
    </div>
    <div class="src"><span>${esc(label)}</span>${!isVerbal(q) ? `<button class="mini" id="formulas">נוסחאות</button>` : ""}${!s.instant ? `<button class="mini flagbtn ${s.flags?.has(q.id) ? "on" : ""}" id="flag" aria-pressed="${!!s.flags?.has(q.id)}">${s.flags?.has(q.id) ? "⚑ מסומנת לחזרה" : "⚐ לחזור אחר כך"}</button>` : ""}</div>
    ${s.instant && !checked && s.skipped?.has(q.id) ? `<p class="backnote">חזרת לשאלה שדילגת עליה</p>` : ""}
    ${group ? `<details class="stim" ${prevSameGroup ? "" : "open"}><summary>${groupTitle}<span>${prevSameGroup ? "פתיחה" : "סגירה"}</span></summary>${group.img.map((f) => `<div class="sheet"><img src="${img(f)}" alt="" data-zoom></div>`).join("")}</details>` : ""}
    ${q.o
      ? stemHTML(q)
      : q.img.map((f) => `<div class="sheet"><img src="${img(f)}" alt="שאלה ${q.n}" data-zoom></div>`).join("") + `<p class="hint">הקשה על השאלה מגדילה אותה</p>`}
    <div class="${q.o ? "optcards" : "answers"}">${[1, 2, 3, 4].map((n) => {
      let cls = "";
      if (checked) { if (n === q.a) cls = "good"; else if (n === ans) cls = "bad"; }
      else if (n === pick) cls = "sel";
      if (q.o) {
        return `<button data-n="${n}" class="${cls}" ${checked ? "disabled" : ""}><span class="k">${n}</span>${optHTML(q.o[n - 1], n)}</button>`;
      }
      return `<button data-n="${n}" class="${cls}" ${checked ? "disabled" : ""}>${n}</button>`;
    }).join("")}</div>
    ${checked ? explainHTML(q) : ""}
    ${!s.instant ? `<div class="grid-nav">${s.ids.slice(b.start, b.end).map((id, i) => `<button data-i="${b.start + i}" class="${s.answers[id] !== undefined ? "done" : ""} ${b.start + i === s.idx ? "cur" : ""} ${s.flags?.has(id) ? "flag" : ""}">${i + 1}</button>`).join("")}</div>
      <div class="tools">
        <button class="btn3 dim" id="prev" ${s.idx <= b.start ? "disabled" : ""}>הקודמת</button>
        <button class="btn3 dim" id="finish">${s.mode === "exam" && s.chIdx < s.chapters.length - 1 ? "סיום פרק" : "הגשה"}</button>
        <button class="btn3 primary" id="next" ${s.idx === b.end - 1 ? "disabled" : ""}>הבאה</button>
      </div>` : `<div class="dock-space"></div>`}
    ${s.instant ? `<div class="dock ${checked ? (right ? "is-good" : "is-bad") : ""}">
      ${checked ? `<div class="verdict">
          <b>${right ? PRAISE[(s.idx + s.ids.length) % PRAISE.length] : "לא הפעם"}</b>
          <span>${right ? (s.streak >= 3 ? `${s.streak} נכונות ברצף` : "התשובה הנכונה") : `התשובה הנכונה היא ${q.a}. השאלה תחזור בחזרה על טעויות.`}</span>
        </div>
        <button class="btn3 ${right ? "good" : "bad"}" id="next">${s.idx === s.ids.length - 1 ? "סיום" : "המשך"}</button>`
      : `<div class="checkrow">${s.idx < s.ids.length - 1 ? `<button class="btn3 dim" id="skip">דילוג</button>` : ""}<button class="btn3 primary" id="check" ${pick === undefined ? "disabled" : ""}>בדיקה</button></div>`}
    </div>` : ""}`;

  $app.querySelector("#quit").onclick = () => {
    const answered = Object.keys(s.answers).length;
    if (!s.instant && answered && !confirm("לצאת? התשובות בפרק הזה לא יישמרו.")) return;
    session = null; go("/");
  };
  $app.querySelectorAll(".answers button, .optcards button").forEach((btn) => btn.onclick = () => {
    const n = Number(btn.dataset.n);
    if (s.instant) { if (checked) return; s.pending = n; }
    else s.answers[q.id] = n;
    drawQuestion();
  });
  const check = $app.querySelector("#check");
  if (check) check.onclick = () => {
    const n = s.pending;
    if (n === undefined) return;
    s.answers[q.id] = n;
    s.pending = undefined;
    s.streak = n === q.a ? (s.streak || 0) + 1 : 0;
    s.best = Math.max(s.best || 0, s.streak);
    recordAnswer(q, n, s.mode);
    drawQuestion();
    if (navigator.vibrate) navigator.vibrate(n === q.a ? 15 : [30, 40, 30]);
  };
  // skip: move this question to the end of the round, so it comes back after the rest
  const skip = $app.querySelector("#skip");
  if (skip) skip.onclick = () => {
    s.pending = undefined;
    (s.skipped ??= new Set()).add(q.id);
    s.ids.splice(s.idx, 1);
    s.ids.push(q.id);
    drawQuestion(); window.scrollTo(0, 0);
  };
  const flag = $app.querySelector("#flag");
  if (flag) flag.onclick = () => {
    s.flags ??= new Set();
    if (s.flags.has(q.id)) s.flags.delete(q.id); else s.flags.add(q.id);
    drawQuestion();
  };
  const next = $app.querySelector("#next");
  if (next) next.onclick = () => {
    if (s.instant && s.idx === s.ids.length - 1) return finishInstant();
    s.idx++; drawQuestion(); window.scrollTo(0, 0);
  };
  const prev = $app.querySelector("#prev");
  if (prev) prev.onclick = () => { s.idx--; drawQuestion(); window.scrollTo(0, 0); };
  $app.querySelectorAll(".grid-nav button").forEach((bt) => bt.onclick = () => { s.idx = Number(bt.dataset.i); drawQuestion(); window.scrollTo(0, 0); });
  const fin = $app.querySelector("#finish");
  if (fin) fin.onclick = () => {
    const unanswered = s.ids.slice(b.start, b.end).filter((id) => s.answers[id] === undefined).length;
    const flagged = s.ids.slice(b.start, b.end).filter((id) => s.flags?.has(id)).length;
    const parts = [unanswered && `${unanswered} שאלות בלי תשובה`, flagged && `${flagged} שאלות שסימנת לחזרה`].filter(Boolean);
    if (parts.length && !confirm(`נשארו ${parts.join(" ו־")}. לסיים בכל זאת?`)) return;
    endChapter();
  };
  const fb = $app.querySelector("#formulas");
  if (fb) fb.onclick = () => openZoom([M.exams.find((e) => e.id === q.e).formulas]);
  $app.querySelectorAll("img[data-zoom]").forEach((im) => im.onclick = () => openZoom([im.getAttribute("src").replace("img/", "")]));
  $app.querySelectorAll(".flow[data-src]").forEach((el) => el.onclick = () => openZoom([el.dataset.src]));
  fillExplain(q); // also preloads before the answer is checked
  if (s.end) startTimer();
}

// booklet crops are rendered at 2.5x; 0.6 gives roughly 16px text on a phone
const SCALE = 0.6;
// text-only stems come with word boxes, so the booklet's own words can rewrap to the phone width
const FLOW = 0.62;
const px = (v) => `${(v * FLOW).toFixed(1)}px`;
function stemHTML(q) {
  return q.s.map(([f, w, h, paras]) => paras
    ? flowHTML(f, w, h, paras, `data-src="${f}"`)
    : `<div class="stem"><img src="${img(f)}" alt="שאלה ${q.n}" style="width:${Math.round(w * SCALE)}px" data-zoom></div>`).join("");
}
function flowHTML(f, w, h, paras, extra = "") {
  return `<div class="flow" ${extra} style="--img:url(${img(f)});--bs:${px(w)} ${px(h)}">${paras.map((p) =>
    `<div class="para">${p.map(([x, y, ww, hh]) => `<i style="width:${px(ww)};height:${px(hh)};background-position:-${px(x)} -${px(y)}"></i>`).join("")}</div>`).join("")}</div>`;
}
function optHTML([f, w, h, paras], n) {
  return paras ? flowHTML(f, w, h, paras) : `<img src="${img(f)}" alt="תשובה ${n}" style="width:${Math.round(w * SCALE)}px">`;
}
const PRAISE = ["מעולה!", "יפה!", "בדיוק!", "נכון!", "אלוף!", "חזק!"];

function startTimer() {
  stopTimer();
  const tick = () => {
    const el = document.getElementById("timer");
    const left = (session.end - Date.now()) / 1000;
    if (el) { el.textContent = fmt(left); el.classList.toggle("low", left < 120); }
    if (left <= 0) { stopTimer(); endChapter(true); }
  };
  tick();
  timerHandle = setInterval(tick, 1000);
}
function stopTimer() { if (timerHandle) clearInterval(timerHandle); timerHandle = null; }

function openZoom(files) {
  $zoom.innerHTML = `<button class="close primary">סגירה</button>${files.map((f) => `<img src="${img(f)}" alt="">`).join("")}`;
  $zoom.hidden = false;
  $zoom.scrollLeft = $zoom.scrollWidth; // RTL: start at the right edge
  $zoom.querySelector(".close").onclick = () => { $zoom.hidden = true; $zoom.innerHTML = ""; };
}

function endChapter(timeUp) {
  const s = session;
  stopTimer();
  if (s.mode === "exam" && s.chIdx < s.chapters.length - 1) {
    s.chIdx++;
    s.idx = s.chapters[s.chIdx].start;
    s.end = Date.now() + CH_MINUTES * 60e3;
    $app.innerHTML = `<h1>${timeUp ? "הזמן <em>נגמר</em>" : "הפרק <em>הסתיים</em>"}</h1><p class="sub">פרק ${s.chIdx + 1} מתוך 4 הבא: ${CH_NAME[s.chapters[s.chIdx].c]}. השעון של ${CH_MINUTES} הדקות יתחיל כשתלחצו.</p><button class="primary" id="go">התחלת הפרק הבא</button>`;
    $app.querySelector("#go").onclick = () => { s.end = Date.now() + CH_MINUTES * 60e3; drawQuestion(); };
    return;
  }
  finishTimed();
}

async function finishInstant() {
  const s = session;
  const ids = s.ids;
  const correct = ids.filter((id) => s.answers[id] === QBY[id].a).length;
  const acc = Math.round((100 * correct) / ids.length);
  const secs = Math.round((Date.now() - (s.started || Date.now())) / 1000);
  document.body.classList.add("focus");
  const title = correct === ids.length ? "סבב מושלם!" : acc >= 70 ? "סבב מעולה!" : acc >= 40 ? "סבב הושלם!" : "כל סבב מקדם";
  $app.innerHTML = `
    <div class="finish">
      <div class="burst" aria-hidden="true">${Array.from({ length: 18 }, (_, i) => `<i style="--a:${i * 20}deg;--d:${60 + (i % 3) * 26}px"></i>`).join("")}</div>
      <div class="medal">${correct}<small>/${ids.length}</small></div>
      <h1>${title}</h1>
      <div class="statrow">
        <div class="stat brass"><span>נכונות</span><b>${correct}</b></div>
        <div class="stat green"><span>דיוק</span><b>${acc}%</b></div>
        <div class="stat blue"><span>ברצף, שיא</span><b>${s.best || 0}</b></div>
      </div>
      <p class="muted center">${ids.length - correct ? `${ids.length - correct} שאלות נכנסו לחזרה על טעויות` : "אף שאלה לא נכנסה לחזרה על טעויות"}${secs > 20 ? ` · ${fmt(secs)} דקות` : ""}</p>
    </div>
    <div class="dock is-end">
      <button class="btn3 primary" id="again">עוד סבב</button>
      <a class="btn3 dim" href="#/">סיום</a>
    </div>`;
  $app.querySelector("#again").onclick = () => (s.mode === "review" ? go("/review") : startDrill());
  $app.querySelector('a.btn3').onclick = () => document.body.classList.remove("focus");
  session = null;
  refreshDueDot();
}

async function finishTimed() {
  const s = session;
  // save attempts + review updates
  const qs = s.ids.map((id) => QBY[id]);
  const rows = [];
  for (const q of qs) {
    const ch = s.answers[q.id];
    if (ch === undefined) continue;
    rows.push({ profile_id: profile.id, qid: q.id, chosen: ch, correct: ch === q.a, mode: s.mode });
  }
  if (rows.length) await sb.from("attempts").insert(rows);
  const wrong = qs.filter((q) => s.answers[q.id] !== undefined && s.answers[q.id] !== q.a);
  if (wrong.length) await sb.from("review").upsert(wrong.map((q) => ({ profile_id: profile.id, qid: q.id, due: addDays(1), streak: 0 })));

  const byCh = {};
  for (const q of qs) {
    byCh[q.c] ??= { c: 0, t: 0 };
    byCh[q.c].t++;
    if (s.answers[q.id] === q.a) byCh[q.c].c++;
  }
  const correct = Object.values(byCh).reduce((a, b) => a + b.c, 0);
  const total = qs.length;
  let est = null;
  if (s.mode === "exam") {
    const rawV = (byCh.verbal1?.c || 0) + (byCh.verbal2?.c || 0);
    const rawQ = (byCh.quant1?.c || 0) + (byCh.quant2?.c || 0);
    est = estimate(s.exam, rawV, rawQ);
    await sb.from("results").insert({ profile_id: profile.id, kind: "full", exam: s.exam, correct, total, verbal: est.V, quant: est.Q, general_low: est.multi[0], general_high: est.multi[1] });
  } else {
    await sb.from("results").insert({ profile_id: profile.id, kind: "chapter", exam: s.exam, chapter: s.chapters[0].c, correct, total });
  }
  s.review = true;
  s.est = est;
  finishTimedView();
}

function reviewOne(i) {
  const s = session;
  const q = QBY[s.ids[i]];
  const ans = s.answers[q.id];
  const group = q.g ? M.groups[q.g] : null;
  $app.innerHTML = `
    <div class="qtop"><div class="pos">${q.n}<small> · ${CH_NAME[q.c].split(" – ")[1] ?? ""}</small></div><button class="quit" id="back">לתוצאות</button></div>
    <div class="src"><span>${esc(CH_NAME[q.c])}</span></div>
    ${group ? `<details class="stim"><summary>הצגת ${group.kind === "reading" ? "קטע הקריאה" : "הנתונים"}</summary>${group.img.map((f) => `<div class="sheet"><img src="${img(f)}" data-zoom></div>`).join("")}</details>` : ""}
    ${q.o ? stemHTML(q) : q.img.map((f) => `<div class="sheet"><img src="${img(f)}" data-zoom></div>`).join("")}
    ${q.o
      ? `<div class="optcards">${[1, 2, 3, 4].map((n) => `<button disabled class="${n === q.a ? "good" : n === ans ? "bad" : ""}"><span class="k">${n}</span>${optHTML(q.o[n - 1], n)}</button>`).join("")}</div>`
      : `<div class="answers">${[1, 2, 3, 4].map((n) => `<button disabled class="${n === q.a ? "good" : n === ans ? "bad" : ""}">${n}</button>`).join("")}</div>`}
    <div class="feedback ${ans === q.a ? "good" : "bad"}">${ans === undefined ? `<b>לא ענית.</b> התשובה הרשמית היא <b>${q.a}</b>.` : ans === q.a ? "<b>נכון.</b>" : `<b>ענית ${ans}.</b> התשובה הרשמית היא <b>${q.a}</b>.`}</div>
    ${explainHTML(q)}
    <div class="tools"><button class="btn3 dim" id="p" ${i === 0 ? "disabled" : ""}>הקודמת</button><button class="btn3 primary" id="n" ${i === s.ids.length - 1 ? "disabled" : ""}>הבאה</button></div>`;
  $app.querySelector("#back").onclick = () => finishTimedView();
  $app.querySelector("#p").onclick = () => reviewOne(i - 1);
  $app.querySelector("#n").onclick = () => reviewOne(i + 1);
  fillExplain(q);
  $app.querySelectorAll("img[data-zoom]").forEach((im) => im.onclick = () => openZoom([im.getAttribute("src").replace("img/", "")]));
  $app.querySelectorAll(".flow[data-src]").forEach((el) => el.onclick = () => openZoom([el.dataset.src]));
  window.scrollTo(0, 0);
}

// results view (no DB writes; used right after saving and when coming back from a question)
function finishTimedView() {
  const s = session;
  const est = s.est;
  document.body.classList.remove("focus");
  const qs = s.ids.map((id) => QBY[id]);
  const byCh = {};
  for (const q of qs) { byCh[q.c] ??= { c: 0, t: 0 }; byCh[q.c].t++; if (s.answers[q.id] === q.a) byCh[q.c].c++; }
  $app.innerHTML = `
    <h1>${s.mode === "exam" ? "תוצאות <em>המבחן</em>" : "תוצאות <em>הפרק</em>"}</h1>
    <p class="sub">${esc(examName(s.exam))}</p>
    ${est ? `
      <div class="score">
        <div class="k">אומדן ציון רב־תחומי</div>
        <div class="big">${est.multi[0]}–${est.multi[1]}</div>
        <div class="d">לפי טבלאות המעבר שבחוברת, בלי מטלת הכתיבה</div>
      </div>
      <div class="rows">
        <div><span>חשיבה מילולית</span><b>${est.V}</b></div>
        <div><span>חשיבה כמותית</span><b>${est.Q}</b></div>
        <div><span>אומדן בדגש מילולי</span><b>${est.verbalEmph[0]}–${est.verbalEmph[1]}</b></div>
        <div><span>אומדן בדגש כמותי</span><b>${est.quantEmph[0]}–${est.quantEmph[1]}</b></div>
      </div>` : ""}
    <div class="label">לפי פרק</div>
    <div class="rows">${Object.entries(byCh).map(([c, v]) => `<div><span>${CH_NAME[c]}</span><b>${v.c} / ${v.t}</b></div>`).join("")}</div>
    <div class="label">מעבר על התשובות<span>פליז = נכון · אדום = שגוי</span></div>
    ${s.chapters.map((b) => `<p class="small muted" style="margin:14px 0 0">${CH_NAME[b.c]}</p><div class="grid-nav">${s.ids.slice(b.start, b.end).map((id, i) => {
      const a = s.answers[id];
      const cls = a === undefined ? "" : a === QBY[id].a ? "good" : "bad";
      return `<button data-i="${b.start + i}" class="${cls}">${i + 1}</button>`;
    }).join("")}</div>`).join("")}
    <p class="muted small">שאלות שטעיתם בהן נוספו לחזרה על טעויות.</p>
    <a class="btn primary" href="#/">לדף הבית</a>`;
  $app.querySelectorAll(".grid-nav button").forEach((bt) => bt.onclick = () => reviewOne(Number(bt.dataset.i)));
  window.scrollTo(0, 0);
}

// ----- writing -----
routes["/writing"] = async () => {
  const { data: mine } = await sb.from("essays").select("exam").eq("profile_id", profile.id);
  const done = new Set((mine || []).map((r) => r.exam));
  if (stale("/writing")) return;
  $app.innerHTML = `
    <h1>מטלת <em>כתיבה</em></h1>
    <p class="sub">${WRITING_MINUTES} דקות, לפחות 25 שורות. בסוף מופיעים החיבורים לדוגמה שהמרכז הארצי פרסם לאותה מטלה.</p>
    <div class="list">${M.exams.filter((e) => M.writing[e.id]).map((e) => `<button class="item" data-e="${e.id}">${e.name}<span class="tag ${done.has(e.id) ? "ok" : ""}">${done.has(e.id) ? "נכתב" : "30 דק׳ ‹"}</span></button>`).join("")}</div>`;
  $app.querySelectorAll("button.item").forEach((b) => b.onclick = () => go(`/write?e=${b.dataset.e}`));
};

routes["/write"] = async (params) => {
  const e = params.get("e");
  const w = M.writing[e];
  const key = `essay_${profile.id}_${e}`;
  const startKey = key + "_start";
  if (!localStorage.getItem(startKey)) localStorage.setItem(startKey, String(Date.now()));
  const end = Number(localStorage.getItem(startKey)) + WRITING_MINUTES * 60e3;
  $app.innerHTML = `
    <div class="qtop"><div class="pos" style="font-size:26px">מטלת כתיבה</div><span class="timer" id="timer"></span><a class="quit" href="#/writing">יציאה</a></div>
    <div class="src"><span>${esc(examName(e))} · הטיוטה נשמרת במכשיר</span></div>
    <div class="sheet"><img src="${img(w.prompt)}" data-zoom></div>
    <textarea id="essay" placeholder="כתבו כאן את החיבור…">${esc(localStorage.getItem(key) || "")}</textarea>
    <p class="muted small" id="wc"></p>
    <div class="tools"><button class="btn3 dim" id="reset">התחלה מחדש</button><button class="btn3 primary" id="done">סיום וחיבורים</button></div>`;
  const ta = $app.querySelector("#essay");
  const wc = () => { $app.querySelector("#wc").textContent = `${ta.value.trim().split(/\s+/).filter(Boolean).length} מילים`; };
  ta.oninput = () => { localStorage.setItem(key, ta.value); wc(); };
  wc();
  session = { end };
  const tick = () => {
    const el = document.getElementById("timer");
    if (!el) return stopTimer();
    const left = (end - Date.now()) / 1000;
    el.textContent = left > 0 ? fmt(left) : "הזמן נגמר";
    el.classList.toggle("low", left < 300);
  };
  tick(); timerHandle = setInterval(tick, 1000);
  $app.querySelector("img[data-zoom]").onclick = () => openZoom([w.prompt]);
  $app.querySelector("#reset").onclick = () => { localStorage.removeItem(startKey); localStorage.removeItem(key); render(); };
  $app.querySelector("#done").onclick = async () => {
    stopTimer();
    if (ta.value.trim()) await sb.from("essays").insert({ profile_id: profile.id, exam: e, body: ta.value });
    localStorage.removeItem(startKey);
    $app.innerHTML = `
      <h1>חיבורים <em>לדוגמה</em></h1>
      <p class="sub">${esc(examName(e))}. אלה החיבורים שפורסמו בחוברת, ברמות שונות. השוו אליהם את מה שכתבתם.</p>
      ${w.samples.map((f) => `<div class="sheet"><img src="${img(f)}" data-zoom></div>`).join("")}
      <div class="label">החיבור שלך</div>
      <div class="panel" style="white-space:pre-wrap;line-height:1.75">${esc(ta.value) || "<span class='muted'>לא נכתב טקסט</span>"}</div>
      <a class="btn primary" href="#/writing">חזרה</a>`;
    document.body.classList.remove("focus");
    $app.querySelectorAll("img[data-zoom]").forEach((im) => im.onclick = () => openZoom([im.getAttribute("src").replace("img/", "")]));
    localStorage.removeItem(key);
  };
};

// ----- compare -----
routes["/compare"] = async () => {
  $app.innerHTML = `<p class="loading">טוען…</p>`;
  const { data: people } = await sb.from("profiles").select("id,name").order("created_at");
  const stats = await Promise.all(people.map((p) => myStats(p.id)));
  const due = await Promise.all(people.map(async (p) => {
    const { count } = await sb.from("review").select("qid", { count: "exact", head: true }).eq("profile_id", p.id);
    return count ?? 0;
  }));
  if (stale("/compare")) return;
  // me first
  const order = people.map((p, i) => i).sort((x, y) => (people[y].id === profile.id) - (people[x].id === profile.id));
  const P = order.map((i) => ({ ...people[i], st: stats[i], due: due[i], me: people[i].id === profile.id }));
  const acc = (c, t) => (t ? Math.round((100 * c) / t) : 0);
  const duel = (title, color, fn) => `<div class="duel" style="--c:${color}">
      <div class="t"><b>${title}</b></div>
      ${P.map((p) => { const [c, t] = fn(p.st); const v = acc(c, t); return `<div class="line ${p.me ? "me" : ""}"><span>${esc(p.name)}</span><div class="bar"><i style="width:${v}%;${p.me ? "" : "background:var(--muted)"}"></i></div><b>${t ? v + "%" : "–"}</b></div>`; }).join("")}
    </div>`;
  const types = ["analogies", "understanding", "reading", "problems", "graph", "table"];
  $app.innerHTML = `
    <h1>השוואה</h1>
    <p class="sub">אחוז תשובות נכונות, זה לצד זה.</p>
    <div class="vs">${P.slice(0, 2).map((p) => `<div class="p ${p.me ? "me" : ""}">
      <div class="n">${esc(p.name)}</div>
      <div class="s">${p.st.lastExam ? p.st.lastExam.general_high : "–"}</div>
      <div class="d">${p.st.lastExam ? `אומדן אחרון ${p.st.lastExam.general_low}–${p.st.lastExam.general_high}` : "עוד אין מבחן מלא"}</div>
      <div class="d">${p.st.total} שאלות · ${p.st.week} השבוע</div>
    </div>`).join("")}</div>
    ${P.length > 2 ? `<p class="muted small">${P.slice(2).map((p) => esc(p.name)).join(", ")} מופיעים בפסים למטה.</p>` : ""}
    <div class="label">כללי</div>
    ${duel("מילולית", "var(--c-verbal)", (s) => [s.vc, s.vt])}
    ${duel("כמותית", "var(--c-quant)", (s) => [s.qc, s.qt])}
    <div class="label">לפי סוג שאלה</div>
    ${types.map((t) => duel(M.types[t], TYPE_COLOR[t], (s) => [s.byType[t]?.c || 0, s.byType[t]?.t || 0])).join("")}
    <div class="label">עוד</div>
    <div class="rows">
      <div><span>מבחנים מלאים</span><b>${P.map((p) => p.st.exams).join(" · ")}</b></div>
      <div><span>האומדן הכי טוב</span><b>${P.map((p) => (p.st.bestExam ? p.st.bestExam.general_high : "–")).join(" · ")}</b></div>
      <div><span>ברשימת הטעויות</span><b>${P.map((p) => p.due).join(" · ")}</b></div>
    </div>
    <p class="muted small">הסדר בשורות: ${P.map((p) => esc(p.name)).join(" · ")}</p>`;
};

// ---------- boot ----------
(async () => {
  await loadManifest();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  render();
  refreshDueDot();
})();
