import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Public (publishable) key: safe to ship in the browser. Profiles have no passwords by design.
const SUPABASE_URL = "https://gdvzyfmcuzvxnzkydvlp.supabase.co";
const SUPABASE_KEY = "sb_publishable_J-QI-00_HvK-B1WdsJUg7g_XHwRbqDV";
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

const $app = document.getElementById("app");
const $who = document.getElementById("who");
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

function setWho() {
  $who.innerHTML = profile ? `${esc(profile.name)} · <a href="#/pick">החלפה</a>` : "";
}

// ---------- data ----------
async function loadManifest() {
  const r = await fetch("data/manifest.json");
  M = await r.json();
  for (const q of M.questions) QBY[q.id] = q;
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
window.addEventListener("hashchange", render);

async function render() {
  stopTimer();
  setWho();
  const h = location.hash.slice(1) || "/";
  if (!profile && h !== "/pick") return go("/pick");
  const [path, query] = h.split("?");
  const params = new URLSearchParams(query || "");
  const view = routes[path] || routes["/"];
  try {
    await view(params);
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="card">משהו השתבש: ${esc(e.message)}<br><a href="#/">חזרה לדף הבית</a></div>`;
  }
  window.scrollTo(0, 0);
}

routes["/pick"] = async () => {
  const { data: people } = await sb.from("profiles").select("id,name").order("created_at");
  $app.innerHTML = `
    <h1>מי מתרגל?</h1>
    <div class="list">${(people || []).map((p) => `<button class="item" data-id="${p.id}" data-name="${esc(p.name)}"><b>${esc(p.name)}</b><span class="muted">›</span></button>`).join("")}</div>
    <h2>שם חדש</h2>
    <div class="row"><input type="text" id="newname" maxlength="30" placeholder="השם שלך"><button class="primary" id="add">הוספה</button></div>
    <p class="muted small">אין סיסמה. כל אחד בוחר את השם שלו, וההתקדמות נשמרת אונליין.</p>`;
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
  d.className = "card feedback bad";
  d.textContent = msg;
  $app.prepend(d);
}

routes["/"] = async () => {
  $app.innerHTML = `<p class="muted center">טוען…</p>`;
  const [due, stats] = await Promise.all([dueCount(), myStats(profile.id)]);
  $app.innerHTML = `
    <h1>שלום ${esc(profile.name)}</h1>
    <div class="stats">
      <div><b>${stats.total}</b><span>שאלות נענו</span></div>
      <div><b>${pct(stats.vc, stats.vt)}</b><span>הצלחה במילולית</span></div>
      <div><b>${pct(stats.qc, stats.qt)}</b><span>הצלחה בכמותית</span></div>
    </div>
    <h2>תרגול</h2>
    <div class="tiles">
      <a class="tile accent wide" href="#/drill"><b>תרגול לפי סוג שאלה</b><span>שאלות מכל 20 המבחנים, עם סינון לפי שנה, סוג ונושא</span></a>
      <a class="tile" href="#/review"><b>חזרה על טעויות${due ? `<span class="badge">${due}</span>` : ""}</b><span>${due ? "שאלות שמחכות לך היום" : "אין שאלות לחזרה היום"}</span></a>
      <a class="tile" href="#/chapter"><b>פרק בזמן</b><span>פרק אחד, 20 דקות</span></a>
      <a class="tile" href="#/exam"><b>מבחן מלא</b><span>4 פרקים בזמן, עם אומדן ציון</span></a>
      <a class="tile" href="#/writing"><b>מטלת כתיבה</b><span>30 דקות וחיבורים לדוגמה</span></a>
      <a class="tile wide" href="#/compare"><b>השוואה</b><span>ההתקדמות שלכם זה לצד זה</span></a>
    </div>
    ${stats.lastExam ? `<h2>מבחן מלא אחרון</h2><div class="card">${esc(examName(stats.lastExam.exam))} · כללי (רב-תחומי) ${stats.lastExam.general_low}–${stats.lastExam.general_high} · מילולי ${stats.lastExam.verbal} · כמותי ${stats.lastExam.quant}</div>` : ""}
  `;
};

async function myStats(pid) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await sb.from("attempts").select("qid,correct,created_at").eq("profile_id", pid).range(from, from + 999);
    if (!data?.length) break;
    all.push(...data);
    if (data.length < 1000) break;
  }
  const s = { total: all.length, vc: 0, vt: 0, qc: 0, qt: 0, week: 0, lastExam: null, bestExam: null, exams: 0 };
  const weekAgo = Date.now() - 7 * 864e5;
  for (const a of all) {
    const v = a.qid.includes("_verbal");
    if (v) { s.vt++; if (a.correct) s.vc++; } else { s.qt++; if (a.correct) s.qc++; }
    if (new Date(a.created_at).getTime() > weekAgo) s.week++;
  }
  const { data: res } = await sb.from("results").select("*").eq("profile_id", pid).eq("kind", "full").order("created_at", { ascending: false });
  if (res?.length) {
    s.lastExam = res[0];
    s.bestExam = res.reduce((b, r) => (r.general_high > b.general_high ? r : b), res[0]);
    s.exams = res.length;
  }
  return s;
}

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
      <h1>תרגול לפי סוג שאלה</h1>
      <div class="card">
        <div class="chips" id="area">
          <span class="chip ${p.area === "verbal" ? "on" : ""}" data-v="verbal">חשיבה מילולית</span>
          <span class="chip ${p.area === "quant" ? "on" : ""}" data-v="quant">חשיבה כמותית</span>
        </div>
      </div>
      <h2>סוג שאלה <span class="muted small">(בלי בחירה = הכול)</span></h2>
      <div class="chips" id="types">${types.map((t) => `<span class="chip ${p.types.includes(t) ? "on" : ""}" data-v="${t}">${M.types[t]}</span>`).join("")}</div>
      ${p.area === "quant" ? `<h2>נושא <span class="muted small">(לשאלות ובעיות)</span></h2>
      <div class="chips" id="topics">${Object.entries(M.topics).map(([k, v]) => `<span class="chip ${p.topics.includes(k) ? "on" : ""}" data-v="${k}">${v}</span>`).join("")}</div>
      <p class="muted small">התיוג לפי נושא נעשה אוטומטית ועלול לטעות פה ושם. השאלות עצמן לא שונו.</p>` : ""}
      <h2>שנים</h2>
      <div class="chips" id="years">${years.map((y) => `<span class="chip ${p.years.includes(y) ? "on" : ""}" data-v="${y}">${y}</span>`).join("")}</div>
      <h2>כמה שאלות</h2>
      <div class="chips" id="count">${[10, 20, 30].map((n) => `<span class="chip ${p.count === n ? "on" : ""}" data-v="${n}">${n}</span>`).join("")}</div>
      <div class="card" style="margin-top:14px"><label class="row"><input type="checkbox" id="fresh" ${p.fresh ? "checked" : ""}> קודם שאלות שעוד לא עניתי עליהן</label></div>
      <p class="muted small" id="avail"></p>
      <button class="primary block" id="start">התחלה</button>`;
    const pool = drillPool();
    $app.querySelector("#avail").textContent = `${pool.length} שאלות מתאימות`;
    const toggle = (id, key, single) => $app.querySelectorAll(`#${id} .chip`).forEach((c) => c.onclick = () => {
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
  session = { mode: "drill", ids: picked.map((q) => q.id), idx: 0, answers: {}, instant: true };
  go("/run");
}

// ----- review -----
routes["/review"] = async () => {
  const { data } = await sb.from("review").select("qid,due,streak").eq("profile_id", profile.id).order("due");
  const due = (data || []).filter((r) => r.due <= today() && QBY[r.qid]);
  const later = (data || []).filter((r) => r.due > today());
  $app.innerHTML = `
    <h1>חזרה על טעויות</h1>
    <div class="card">
      <div class="big">${due.length}</div>
      <div class="muted">שאלות לחזרה היום · ${later.length} נוספות בימים הקרובים</div>
      <p class="small muted">כל שאלה שטעיתם בה חוזרת למחרת. כשעונים עליה נכון היא חוזרת שוב אחרי 3 ימים, ואחרי שתי תשובות נכונות היא יוצאת מהרשימה.</p>
    </div>
    ${due.length ? `<button class="primary block" id="go">התחלת חזרה</button>` : ""}`;
  if (due.length) $app.querySelector("#go").onclick = () => {
    const ids = shuffle(due.map((r) => r.qid)).slice(0, 30);
    session = { mode: "review", ids, idx: 0, answers: {}, instant: true };
    go("/run");
  };
};

// ----- chapter / exam setup -----
routes["/chapter"] = async () => {
  $app.innerHTML = `
    <h1>פרק בזמן</h1>
    <p class="muted">${CH_MINUTES} דקות לפרק, כמו בבחינה. התשובות הנכונות מופיעות בסוף.</p>
    <h2>מבחן</h2>
    <select id="exam">${M.exams.map((e) => `<option value="${e.id}">${e.name}</option>`).join("")}</select>
    <h2>פרק</h2>
    <div class="list">${CH_ORDER.map((c) => `<button class="item" data-c="${c}"><b>${CH_NAME[c]}</b><span class="muted">${c.startsWith("verbal") ? 23 : 20} שאלות ›</span></button>`).join("")}</div>`;
  $app.querySelectorAll("button.item").forEach((b) => b.onclick = () => {
    const exam = $app.querySelector("#exam").value;
    startTimed("chapter", exam, [b.dataset.c]);
  });
};

routes["/exam"] = async () => {
  const { data: done } = await sb.from("results").select("exam").eq("profile_id", profile.id).eq("kind", "full");
  const doneSet = new Set((done || []).map((r) => r.exam));
  $app.innerHTML = `
    <h1>מבחן מלא</h1>
    <p class="muted">4 פרקים ברצף, ${CH_MINUTES} דקות לכל פרק (80 דקות). בסוף תקבלו אומדן ציון לפי טבלאות המרכז הארצי מאותה חוברת. מטלת הכתיבה נמצאת בנפרד.</p>
    <div class="list">${M.exams.map((e) => `<button class="item" data-e="${e.id}"><b>${e.name}</b><span class="muted">${doneSet.has(e.id) ? "בוצע ✓" : "›"}</span></button>`).join("")}</div>`;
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
  const showFeedback = s.instant && ans !== undefined;
  const label = s.mode === "drill" || s.mode === "review" ? `${examName(q.e)} · ${CH_NAME[q.c].split(" – ")[0]}` : CH_NAME[q.c];
  const posInCh = s.idx - b.start + 1;
  const lenCh = b.end - b.start;
  $app.innerHTML = `
    <div class="qhead"><span>${esc(label)}</span><span>${s.timed !== false && s.end ? `<span class="timer" id="timer"></span>` : ""}</span></div>
    <div class="progress"><i style="width:${(100 * posInCh) / lenCh}%"></i></div>
    <div class="qhead"><span>שאלה ${posInCh} מתוך ${lenCh}</span>${!isVerbal(q) ? `<button class="small" id="formulas" style="padding:5px 10px">דף נוסחאות</button>` : ""}</div>
    ${group ? `<details class="stim" ${prevSameGroup ? "" : "open"}><summary>${group.kind === "reading" ? "קטע הקריאה" : group.kind === "instructions" ? "הנתונים לשאלות " + group.range[0] + "–" + group.range[1] : group.kind === "table" ? "הטבלה" : "התרשים"} (לחצו כדי ${prevSameGroup ? "לפתוח" : "לסגור"})</summary>${group.img.map((f) => `<div class="sheet"><img src="${img(f)}" alt="" data-zoom></div>`).join("")}</details>` : ""}
    ${q.img.map((f) => `<div class="sheet"><img src="${img(f)}" alt="שאלה ${q.n}" data-zoom></div>`).join("")}
    <p class="hint">הקישו על תמונה כדי להגדיל</p>
    <div class="answers">${[1, 2, 3, 4].map((n) => {
      let cls = "";
      if (showFeedback) { if (n === q.a) cls = "good"; else if (n === ans) cls = "bad"; }
      else if (n === ans) cls = "sel";
      return `<button data-n="${n}" class="${cls}" ${showFeedback ? "disabled" : ""}>(${n})</button>`;
    }).join("")}</div>
    ${showFeedback ? `<div class="feedback ${ans === q.a ? "good" : "bad"}">${ans === q.a ? "נכון!" : `לא נכון. התשובה הנכונה היא (${q.a}).`}</div>` : ""}
    ${!s.instant ? `<div class="grid-nav">${s.ids.slice(b.start, b.end).map((id, i) => `<button data-i="${b.start + i}" class="${s.answers[id] !== undefined ? "done" : ""} ${b.start + i === s.idx ? "cur" : ""}">${i + 1}</button>`).join("")}</div>` : ""}
    <div class="tools">
      <button id="prev" ${s.idx <= b.start ? "disabled" : ""}>הקודמת</button>
      ${s.instant
        ? `<button class="primary" id="next" ${ans === undefined ? "disabled" : ""}>${s.idx === s.ids.length - 1 ? "סיום" : "הבאה"}</button>`
        : `<button id="finish">${s.mode === "exam" && s.chIdx < s.chapters.length - 1 ? "סיום הפרק" : "הגשה"}</button><button class="primary" id="next" ${s.idx === b.end - 1 ? "disabled" : ""}>הבאה</button>`}
    </div>`;

  $app.querySelectorAll(".answers button").forEach((btn) => btn.onclick = async () => {
    const n = Number(btn.dataset.n);
    if (s.instant) {
      if (s.answers[q.id] !== undefined) return;
      s.answers[q.id] = n;
      drawQuestion();
      recordAnswer(q, n, s.mode);
    } else {
      s.answers[q.id] = n;
      drawQuestion();
    }
  });
  const prev = $app.querySelector("#prev");
  prev.onclick = () => { s.idx--; drawQuestion(); window.scrollTo(0, 0); };
  const next = $app.querySelector("#next");
  next.onclick = () => {
    if (s.instant && s.idx === s.ids.length - 1) return finishInstant();
    s.idx++; drawQuestion(); window.scrollTo(0, 0);
  };
  $app.querySelectorAll(".grid-nav button").forEach((bt) => bt.onclick = () => { s.idx = Number(bt.dataset.i); drawQuestion(); window.scrollTo(0, 0); });
  const fin = $app.querySelector("#finish");
  if (fin) fin.onclick = () => {
    const unanswered = s.ids.slice(b.start, b.end).filter((id) => s.answers[id] === undefined).length;
    if (unanswered && !confirm(`נשארו ${unanswered} שאלות בלי תשובה. לסיים בכל זאת?`)) return;
    endChapter();
  };
  const fb = $app.querySelector("#formulas");
  if (fb) fb.onclick = () => openZoom([M.exams.find((e) => e.id === q.e).formulas]);
  $app.querySelectorAll("img[data-zoom]").forEach((im) => im.onclick = () => openZoom([im.getAttribute("src").replace("img/", "")]));
  if (s.end) startTimer();
}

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
    $app.innerHTML = `<div class="card center"><h1>${timeUp ? "הזמן לפרק נגמר" : "הפרק הסתיים"}</h1><p>הפרק הבא: ${CH_NAME[s.chapters[s.chIdx].c]}</p><p class="muted">${CH_MINUTES} דקות יתחילו כשתלחצו.</p><button class="primary" id="go">התחלת הפרק הבא</button></div>`;
    $app.querySelector("#go").onclick = () => { s.end = Date.now() + CH_MINUTES * 60e3; drawQuestion(); };
    return;
  }
  finishTimed();
}

async function finishInstant() {
  const s = session;
  const ids = s.ids;
  const correct = ids.filter((id) => s.answers[id] === QBY[id].a).length;
  $app.innerHTML = `
    <div class="card center">
      <div class="big">${correct} / ${ids.length}</div>
      <div class="muted">תשובות נכונות</div>
    </div>
    <div class="row">
      <button class="primary" id="again">עוד סבב</button>
      <a class="btn" href="#/">לדף הבית</a>
    </div>`;
  $app.querySelector("#again").onclick = () => (s.mode === "review" ? go("/review") : startDrill());
  session = null;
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
  $app.innerHTML = `
    <h1>${s.mode === "exam" ? "תוצאות המבחן" : "תוצאות הפרק"} · ${esc(examName(s.exam))}</h1>
    ${est ? `
      <div class="card center">
        <div class="muted">אומדן ציון כללי (רב-תחומי)</div>
        <div class="big">${est.multi[0]}–${est.multi[1]}</div>
      </div>
      <table class="cmp">
        <tr><th>חשיבה מילולית</th><td>${est.V}</td></tr>
        <tr><th>חשיבה כמותית</th><td>${est.Q}</td></tr>
        <tr><th>אומדן בדגש מילולי</th><td>${est.verbalEmph[0]}–${est.verbalEmph[1]}</td></tr>
        <tr><th>אומדן בדגש כמותי</th><td>${est.quantEmph[0]}–${est.quantEmph[1]}</td></tr>
      </table>
      <p class="muted small">לפי טבלאות המעבר שבחוברת. האומדן לא כולל את מטלת הכתיבה.</p>` : ""}
    <h2>לפי פרק</h2>
    <table class="cmp">${Object.entries(byCh).map(([c, v]) => `<tr><th>${CH_NAME[c]}</th><td>${v.c} / ${v.t}</td></tr>`).join("")}</table>
    <h2>מעבר על התשובות</h2>
    ${s.chapters.map((b) => `<p class="small muted">${CH_NAME[b.c]}</p><div class="grid-nav">${s.ids.slice(b.start, b.end).map((id, i) => {
      const a = s.answers[id];
      const cls = a === undefined ? "" : a === QBY[id].a ? "good" : "bad";
      return `<button data-i="${b.start + i}" class="${cls}">${i + 1}</button>`;
    }).join("")}</div>`).join("")}
    <p class="muted small">ירוק = נכון, אדום = שגוי, לבן = בלי תשובה. שאלות שטעיתם בהן נוספו לחזרה על טעויות.</p>
    <a class="btn primary" href="#/">לדף הבית</a>`;
  $app.querySelectorAll(".grid-nav button").forEach((bt) => bt.onclick = () => reviewOne(Number(bt.dataset.i)));
}

function reviewOne(i) {
  const s = session;
  const q = QBY[s.ids[i]];
  const ans = s.answers[q.id];
  const group = q.g ? M.groups[q.g] : null;
  $app.innerHTML = `
    <div class="qhead"><span>${CH_NAME[q.c]} · שאלה ${q.n}</span><button id="back" class="small" style="padding:5px 10px">חזרה לתוצאות</button></div>
    ${group ? `<details class="stim"><summary>הצגת ${group.kind === "reading" ? "קטע הקריאה" : "הנתונים"}</summary>${group.img.map((f) => `<div class="sheet"><img src="${img(f)}" data-zoom></div>`).join("")}</details>` : ""}
    ${q.img.map((f) => `<div class="sheet"><img src="${img(f)}" data-zoom></div>`).join("")}
    <div class="answers">${[1, 2, 3, 4].map((n) => `<button disabled class="${n === q.a ? "good" : n === ans ? "bad" : ""}">(${n})</button>`).join("")}</div>
    <div class="feedback ${ans === q.a ? "good" : "bad"}">${ans === undefined ? `לא ענית. התשובה הנכונה: (${q.a})` : ans === q.a ? "נכון!" : `ענית (${ans}). התשובה הנכונה: (${q.a})`}</div>
    <div class="tools"><button id="p" ${i === 0 ? "disabled" : ""}>הקודמת</button><button id="n" ${i === s.ids.length - 1 ? "disabled" : ""}>הבאה</button></div>`;
  $app.querySelector("#back").onclick = () => finishTimedView();
  $app.querySelector("#p").onclick = () => reviewOne(i - 1);
  $app.querySelector("#n").onclick = () => reviewOne(i + 1);
  $app.querySelectorAll("img[data-zoom]").forEach((im) => im.onclick = () => openZoom([im.getAttribute("src").replace("img/", "")]));
  window.scrollTo(0, 0);
}

// re-show results without saving again
function finishTimedView() {
  const s = session;
  const saved = { ...s };
  // render results from memory (no DB writes)
  const qs = s.ids.map((id) => QBY[id]);
  const byCh = {};
  for (const q of qs) { byCh[q.c] ??= { c: 0, t: 0 }; byCh[q.c].t++; if (s.answers[q.id] === q.a) byCh[q.c].c++; }
  $app.innerHTML = `
    <h1>תוצאות · ${esc(examName(s.exam))}</h1>
    <table class="cmp">${Object.entries(byCh).map(([c, v]) => `<tr><th>${CH_NAME[c]}</th><td>${v.c} / ${v.t}</td></tr>`).join("")}</table>
    ${s.chapters.map((b) => `<p class="small muted">${CH_NAME[b.c]}</p><div class="grid-nav">${s.ids.slice(b.start, b.end).map((id, i) => {
      const a = s.answers[id];
      const cls = a === undefined ? "" : a === QBY[id].a ? "good" : "bad";
      return `<button data-i="${b.start + i}" class="${cls}">${i + 1}</button>`;
    }).join("")}</div>`).join("")}
    <a class="btn primary" href="#/">לדף הבית</a>`;
  $app.querySelectorAll(".grid-nav button").forEach((bt) => bt.onclick = () => reviewOne(Number(bt.dataset.i)));
  session = saved;
}

// ----- writing -----
routes["/writing"] = async () => {
  const { data: mine } = await sb.from("essays").select("exam").eq("profile_id", profile.id);
  const done = new Set((mine || []).map((r) => r.exam));
  $app.innerHTML = `
    <h1>מטלת כתיבה</h1>
    <p class="muted">${WRITING_MINUTES} דקות, לפחות 25 שורות. בסוף תראו את החיבורים לדוגמה שהמרכז הארצי פרסם לאותה מטלה.</p>
    <div class="list">${M.exams.filter((e) => M.writing[e.id]).map((e) => `<button class="item" data-e="${e.id}"><b>${e.name}</b><span class="muted">${done.has(e.id) ? "נכתב ✓" : "›"}</span></button>`).join("")}</div>`;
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
    <div class="qhead"><span>מטלת כתיבה · ${esc(examName(e))}</span><span class="timer" id="timer"></span></div>
    <div class="sheet"><img src="${img(w.prompt)}" data-zoom></div>
    <textarea id="essay" placeholder="כתבו כאן את החיבור…">${esc(localStorage.getItem(key) || "")}</textarea>
    <p class="muted small" id="wc"></p>
    <div class="row"><button class="primary" id="done">סיום והצגת חיבורים לדוגמה</button><button id="reset">התחלה מחדש</button></div>`;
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
      <h1>חיבורים לדוגמה · ${esc(examName(e))}</h1>
      <p class="muted">אלה החיבורים שפורסמו בחוברת, ברמות שונות. השוו אליהם את מה שכתבתם.</p>
      ${w.samples.map((f) => `<div class="sheet"><img src="${img(f)}" data-zoom></div>`).join("")}
      <h2>החיבור שלך</h2>
      <div class="card" style="white-space:pre-wrap">${esc(ta.value)}</div>
      <a class="btn primary" href="#/writing">חזרה</a>`;
    $app.querySelectorAll("img[data-zoom]").forEach((im) => im.onclick = () => openZoom([im.getAttribute("src").replace("img/", "")]));
    localStorage.removeItem(key);
  };
};

// ----- compare -----
routes["/compare"] = async () => {
  $app.innerHTML = `<p class="muted center">טוען…</p>`;
  const { data: people } = await sb.from("profiles").select("id,name").order("created_at");
  const stats = await Promise.all(people.map((p) => myStats(p.id)));
  const due = await Promise.all(people.map(async (p) => {
    const { count } = await sb.from("review").select("qid", { count: "exact", head: true }).eq("profile_id", p.id);
    return count ?? 0;
  }));
  const cell = (fn) => people.map((p, i) => `<td>${fn(stats[i], i)}</td>`).join("");
  $app.innerHTML = `
    <h1>השוואה</h1>
    <div style="overflow-x:auto"><table class="cmp">
      <tr><th></th>${people.map((p) => `<th>${esc(p.name)}</th>`).join("")}</tr>
      <tr><td>שאלות שנענו</td>${cell((s) => s.total)}</tr>
      <tr><td>השבוע</td>${cell((s) => s.week)}</tr>
      <tr><td>הצלחה במילולית</td>${cell((s) => pct(s.vc, s.vt))}</tr>
      <tr><td>הצלחה בכמותית</td>${cell((s) => pct(s.qc, s.qt))}</tr>
      <tr><td>מבחנים מלאים</td>${cell((s) => s.exams)}</tr>
      <tr><td>אומדן אחרון</td>${cell((s) => (s.lastExam ? `${s.lastExam.general_low}–${s.lastExam.general_high}` : "–"))}</tr>
      <tr><td>האומדן הטוב ביותר</td>${cell((s) => (s.bestExam ? `${s.bestExam.general_low}–${s.bestExam.general_high}` : "–"))}</tr>
      <tr><td>ברשימת הטעויות</td>${cell((s, i) => due[i])}</tr>
    </table></div>`;
};

// ---------- boot ----------
(async () => {
  await loadManifest();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  render();
})();
