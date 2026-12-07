/* Your chess program: daily tasks, ticked and saved to Supabase. */
(function () {
  "use strict";

  const CFG = window.CHESS_CLOUD;
  const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const STAGES = [
    ["opening", "Opening"],
    ["middlegame", "Middlegame"],
    ["endgame", "Endgame"],
    ["combination", "A combination"],
  ];

  const app = document.getElementById("app");
  const tabs = document.getElementById("tabs");
  const signoutBtn = document.getElementById("signout");

  const client = window.supabase.createClient(CFG.url, CFG.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "chess-program-auth" },
  });

  const state = {
    days: [],
    byDate: new Map(),
    user: null,
    profile: null,
    ticks: new Map(), // "YYYY-MM-DD|i" -> {done, ticked_at}
    reports: new Map(), // "YYYY-MM-DD" -> report row
    view: "today",
    openDay: null,
    weekStart: null,
    savedMarks: new Map(),
  };

  // ---------- helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toDate = (iso) => new Date(iso + "T12:00:00");
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const addDays = (isoDate, n) => { const d = toDate(isoDate); d.setDate(d.getDate() + n); return iso(d); };
  const longDate = (isoDate) => toDate(isoDate).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const shortDate = (isoDate) => toDate(isoDate).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const weekStartOf = (isoDate) => addDays(isoDate, -toDate(isoDate).getDay()); // Sunday

  function today() {
    if (LOCAL) {
      const q = new URLSearchParams(location.search).get("date");
      if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return q;
    }
    return iso(new Date());
  }

  const isScoreTask = (t) => t.kind === "puzzles" && /core puzzles|test/i.test(t.text);
  const dayHasScore = (day) => day.tasks.some(isScoreTask);
  const tickKey = (date, i) => `${date}|${i}`;

  function doneCount(date, ticks = state.ticks) {
    const day = state.byDate.get(date);
    if (!day) return 0;
    let n = 0;
    day.tasks.forEach((_, i) => { if (ticks.get(tickKey(date, i))?.done) n++; });
    return n;
  }

  // ---------- data ----------
  async function loadDays() {
    const res = await fetch("data/days.json", { cache: "no-cache" });
    const json = await res.json();
    state.days = json.days.slice().sort((a, b) => a.date.localeCompare(b.date));
    state.byDate = new Map(state.days.map((d) => [d.date, d]));
  }

  async function loadOwn() {
    const uid = state.user.id;
    const [t, r] = await Promise.all([
      client.from("task_ticks").select("day,task_index,done,ticked_at").eq("user_id", uid),
      client.from("day_reports").select("*").eq("user_id", uid),
    ]);
    if (t.error) throw t.error;
    if (r.error) throw r.error;
    state.ticks = new Map(t.data.map((x) => [tickKey(x.day, x.task_index), x]));
    state.reports = new Map(r.data.map((x) => [x.day, x]));
    applyPending();
  }

  // Ticks that could not be saved (offline) are kept on this device and sent again later.
  const pendingKey = () => `chess-pending-${state.user.id}`;
  const readPending = () => { try { return JSON.parse(localStorage.getItem(pendingKey()) || "{}"); } catch { return {}; } };
  const writePending = (p) => localStorage.setItem(pendingKey(), JSON.stringify(p));
  function applyPending() {
    const p = readPending();
    for (const [k, v] of Object.entries(p.ticks || {})) state.ticks.set(k, { ...(state.ticks.get(k) || {}), done: v });
    for (const [d, v] of Object.entries(p.reports || {})) state.reports.set(d, { ...(state.reports.get(d) || {}), ...v });
  }
  async function flushPending() {
    if (!state.user || state.profile?.role !== "player") return;
    const p = readPending();
    const ticks = Object.entries(p.ticks || {});
    const reps = Object.entries(p.reports || {});
    if (!ticks.length && !reps.length) return;
    for (const [k, done] of ticks) {
      const [day, i] = k.split("|");
      const { error } = await client.from("task_ticks").upsert({ user_id: state.user.id, day, task_index: Number(i), done }, { onConflict: "user_id,day,task_index" });
      if (!error) { const q = readPending(); delete q.ticks[k]; writePending(q); }
    }
    for (const [day, rep] of reps) {
      const { error } = await client.from("day_reports").upsert(reportRow(day, rep), { onConflict: "user_id,day" });
      if (!error) { const q = readPending(); delete q.reports[day]; writePending(q); }
    }
  }

  function reportRow(day, r) {
    return {
      user_id: state.user.id, day,
      puzzles_right: r.puzzles_right ?? null, puzzles_total: r.puzzles_total ?? null,
      where_stage: r.where_stage ?? null, where_note: r.where_note ?? null, note: r.note ?? null,
    };
  }

  function mark(id, ok) {
    state.savedMarks.set(id, ok);
    const el = document.querySelector(`[data-mark="${id}"]`);
    if (el) { el.textContent = ok ? "✓ saved" : "Not saved yet: it will try again"; el.className = ok ? "saved" : "saved err"; }
    if (ok) setTimeout(() => {
      if (state.savedMarks.get(id) === true) { state.savedMarks.delete(id); const e = document.querySelector(`[data-mark="${id}"]`); if (e) e.textContent = ""; }
    }, 2500);
  }

  async function saveTick(date, i, done) {
    const k = tickKey(date, i);
    state.ticks.set(k, { ...(state.ticks.get(k) || {}), done });
    const { data, error } = await client.from("task_ticks")
      .upsert({ user_id: state.user.id, day: date, task_index: i, done }, { onConflict: "user_id,day,task_index" })
      .select("ticked_at").single();
    if (error) {
      const p = readPending(); p.ticks = p.ticks || {}; p.ticks[k] = done; writePending(p);
      mark(`t-${k}`, false);
    } else {
      state.ticks.set(k, { done, ticked_at: data.ticked_at });
      mark(`t-${k}`, true);
    }
  }

  const reportTimers = new Map();
  function saveReport(date, patch, delay = 0) {
    const r = { ...(state.reports.get(date) || {}), ...patch };
    state.reports.set(date, r);
    clearTimeout(reportTimers.get(date));
    reportTimers.set(date, setTimeout(async () => {
      const cur = state.reports.get(date);
      const { error } = await client.from("day_reports").upsert(reportRow(date, cur), { onConflict: "user_id,day" });
      if (error) {
        const p = readPending(); p.reports = p.reports || {}; p.reports[date] = cur; writePending(p);
        mark(`r-${date}`, false);
      } else mark(`r-${date}`, true);
    }, delay));
  }

  // ---------- views ----------
  function setView(view, opts = {}) {
    state.view = view;
    if (opts.day) state.openDay = opts.day;
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    if (!state.user) return renderSignIn();
    signoutBtn.hidden = false;
    if (state.profile?.role === "parent") { tabs.hidden = true; return renderParent(); }
    tabs.hidden = false;
    tabs.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.view === state.view || (state.view === "day" && b.dataset.view === "week");
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    if (state.view === "week") return renderWeek();
    if (state.view === "day") return renderDay(state.openDay);
    return renderToday();
  }

  function renderSignIn(message) {
    signoutBtn.hidden = true;
    tabs.hidden = true;
    app.innerHTML = `
      <form class="card auth" id="signin" novalidate>
        <h1>Sign in</h1>
        <p class="muted">Use the email and password you were given.</p>
        <label for="email">Email</label>
        <input class="text-in" id="email" type="email" autocomplete="username" inputmode="email" required>
        <label for="password">Password</label>
        <div class="pw-wrap">
          <input class="text-in" id="password" type="password" autocomplete="current-password" required>
          <button type="button" id="showpw" aria-pressed="false">Show</button>
        </div>
        <p class="error" id="autherr" role="alert">${esc(message || "")}</p>
        <button class="btn wide" type="submit" id="signinbtn">Sign in</button>
      </form>`;
    const pw = document.getElementById("password");
    document.getElementById("showpw").onclick = (e) => {
      const show = pw.type === "password"; pw.type = show ? "text" : "password";
      e.target.textContent = show ? "Hide" : "Show"; e.target.setAttribute("aria-pressed", String(show));
    };
    document.getElementById("signin").onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById("signinbtn");
      const err = document.getElementById("autherr");
      const email = document.getElementById("email").value.trim();
      if (!email || !pw.value) { err.textContent = "Type your email and your password."; return; }
      btn.disabled = true; btn.textContent = "Signing in…"; err.textContent = "";
      const { error } = await client.auth.signInWithPassword({ email, password: pw.value });
      if (error) {
        btn.disabled = false; btn.textContent = "Sign in";
        err.textContent = /invalid/i.test(error.message) ? "That email and password don't match. Check them and try again." : "Could not sign in. Check your internet and try again.";
      }
    };
  }

  function renderToday() {
    const t = today();
    const day = state.byDate.get(t);
    if (day) { app.innerHTML = dayHtml(day, { editable: true, isToday: true }); bindDay(day); return; }
    const next = state.days.find((d) => d.date > t);
    if (!next) {
      app.innerHTML = `<section class="card notice"><h1>No session today.</h1><p>You have reached the end of the program. Well done!</p></section>`;
      return;
    }
    app.innerHTML = `
      <section class="card notice">
        <p class="eyebrow">${esc(longDate(t))}</p>
        <h1>No session today.</h1>
        <p>Next: <strong>${esc(next.title)}</strong> on ${esc(longDate(next.date))}.</p>
      </section>
      ${dayHtml(next, { editable: false })}`;
  }

  function renderDay(date) {
    const day = state.byDate.get(date);
    if (!day) return renderWeek();
    const t = today();
    const editable = date <= t;
    const back = `<button type="button" class="link-btn" id="back">‹ Back to the week</button>`;
    let note = "";
    if (date < t) note = `<p class="muted small">You can still tick this day. The app keeps the date you tick it.</p>`;
    if (date > t) note = `<p class="muted small">This day is still to come. You can look, and tick it on the day.</p>`;
    app.innerHTML = back + note + dayHtml(day, { editable, isToday: date === t });
    document.getElementById("back").onclick = () => setView("week");
    bindDay(day);
  }

  function dayHtml(day, { editable, isToday }) {
    const meta = [`Pass ${day.pass}`, day.week ? `Week ${day.week}` : "", day.label].filter(Boolean).join(" · ");
    const total = day.tasks.reduce((s, t) => s + (t.minutes || 0), 0);
    const tasks = day.tasks.map((t, i) => {
      const k = tickKey(day.date, i);
      const done = !!state.ticks.get(k)?.done;
      const links = (t.links || []).map((l) => `<a class="chip" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("");
      const m = state.savedMarks.get(`t-${k}`);
      return `
        <li class="task${done ? " done" : ""}">
          <label class="tick">
            <input type="checkbox" data-i="${i}" ${done ? "checked" : ""} ${editable ? "" : "disabled"} aria-label="Done: ${esc(t.text)}">
            <span class="box" aria-hidden="true"></span>
          </label>
          <div class="task-body">
            <p class="task-text">${esc(t.text)}</p>
            <div class="meta">
              ${t.minutes ? `<span class="minutes">${t.minutes} min</span>` : ""}
              ${links}
              <span data-mark="t-${esc(k)}" class="${m === false ? "saved err" : "saved"}">${m === false ? "Not saved yet: it will try again" : m ? "✓ saved" : ""}</span>
            </div>
          </div>
        </li>`;
    }).join("");

    let extras = "";
    if (editable && (dayHasScore(day) || day.gameDay)) {
      const r = state.reports.get(day.date) || {};
      const score = dayHasScore(day) ? `
        <h2>Core puzzles right first time</h2>
        <div class="field-row">
          <input class="num" id="pz-right" type="number" inputmode="numeric" min="0" max="500" value="${r.puzzles_right ?? ""}" aria-label="Puzzles right first time">
          <span>of</span>
          <input class="num" id="pz-total" type="number" inputmode="numeric" min="0" max="500" value="${r.puzzles_total ?? ""}" aria-label="Puzzles done">
        </div>` : "";
      const where = day.gameDay ? `
        <h2 ${score ? 'style="margin-top:18px"' : ""}>Your “where” answer</h2>
        <p class="muted small">Where was your game decided?</p>
        <div class="where-grid">
          ${STAGES.map(([v, l]) => `<button type="button" class="where-btn" data-stage="${v}" aria-pressed="${r.where_stage === v}">${l}</button>`).join("")}
        </div>
        <input class="text-in" id="where-note" type="text" maxlength="300" placeholder="One line: what happened?" value="${esc(r.where_note || "")}" aria-label="Your note">` : "";
      extras = `<section class="card"><p class="eyebrow">Optional</p>${score}${where}<p><span data-mark="r-${day.date}" class="saved"></span></p></section>`;
    }

    return `
      <section class="card day-head">
        <p class="eyebrow">${esc(isToday ? "Today · " : "")}${esc(longDate(day.date))}</p>
        <h1>${esc(day.title)}</h1>
        <p class="muted small">${esc(meta)} · about ${total} min</p>
        ${day.planChapter ? `<a class="btn wide" href="${esc(day.planChapter)}" target="_blank" rel="noopener">Open ${isToday ? "today's" : "this day's"} chapter on Lichess</a>` : ""}
      </section>
      <section class="card"><ol class="tasks">${tasks}</ol></section>
      ${extras}`;
  }

  function bindDay(day) {
    app.querySelectorAll('.tick input[type="checkbox"]:not(:disabled)').forEach((cb) => {
      cb.addEventListener("change", () => {
        cb.closest(".task").classList.toggle("done", cb.checked);
        saveTick(day.date, Number(cb.dataset.i), cb.checked);
      });
    });
    const right = document.getElementById("pz-right");
    const total = document.getElementById("pz-total");
    const num = (el) => (el.value === "" ? null : Math.max(0, Math.min(500, Math.round(Number(el.value)))));
    if (right && total) {
      const onScore = () => {
        const a = num(right), b = num(total);
        if (a != null && b != null && a > b) { mark(`r-${day.date}`, false); document.querySelector(`[data-mark="r-${day.date}"]`).textContent = "The first number can't be bigger than the second."; return; }
        saveReport(day.date, { puzzles_right: a, puzzles_total: b }, 700);
      };
      right.addEventListener("input", onScore);
      total.addEventListener("input", onScore);
    }
    app.querySelectorAll(".where-btn").forEach((b) => b.addEventListener("click", () => {
      const cur = state.reports.get(day.date)?.where_stage;
      const next = cur === b.dataset.stage ? null : b.dataset.stage;
      app.querySelectorAll(".where-btn").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.stage === next)));
      saveReport(day.date, { where_stage: next });
    }));
    const wn = document.getElementById("where-note");
    if (wn) wn.addEventListener("input", () => saveReport(day.date, { where_note: wn.value.trim() || null }, 800));
  }

  function ring(done, total, size = 52) {
    const r = size / 2 - 5, c = 2 * Math.PI * r, f = total ? done / total : 0;
    const col = total && done === total ? "var(--green)" : done ? "var(--purple)" : "var(--grey)";
    return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--purple-soft)" stroke-width="6"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="6" stroke-linecap="round"
        stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
      <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central">${done}/${total}</text></svg>`;
  }

  function renderWeek() {
    const t = today();
    if (!state.weekStart) state.weekStart = weekStartOf(t);
    const ws = state.weekStart, we = addDays(ws, 6);
    const days = state.days.filter((d) => d.date >= ws && d.date <= we);
    const first = state.days[0].date, last = state.days[state.days.length - 1].date;
    const canPrev = ws > first, canNext = we < last;
    const list = days.length ? days.map((d) => {
      const done = doneCount(d.date), total = d.tasks.length;
      const cls = ["week-day", d.date === t ? "is-today" : "", d.date > t ? "future" : ""].join(" ");
      return `<li><button type="button" class="${cls}" data-date="${d.date}">
        ${ring(done, total)}
        <span><strong>${esc(shortDate(d.date))}${d.date === t ? " · today" : ""}</strong><br>
        <span class="muted">${esc(d.title)}</span><br>
        <span class="small muted">${done} of ${total} tasks done</span></span></button></li>`;
    }).join("") : `<li class="card notice">No sessions this week.</li>`;
    app.innerHTML = `
      <section class="card day-head">
        <div class="week-nav">
          <button type="button" class="btn" id="prev" ${canPrev ? "" : "disabled"} aria-label="Previous week">‹</button>
          <div style="text-align:center"><p class="eyebrow">${ws === weekStartOf(t) ? "This week" : "Week of"}</p>
          <h1 style="margin:0;font-size:20px">${esc(shortDate(ws))} – ${esc(shortDate(addDays(ws, 4)))}</h1></div>
          <button type="button" class="btn" id="next" ${canNext ? "" : "disabled"} aria-label="Next week">›</button>
        </div>
      </section>
      <ul class="week-list">${list}</ul>
      <p class="muted small" style="text-align:center">Tap a day to open it. You can catch up on a missed day.</p>`;
    document.getElementById("prev").onclick = () => { state.weekStart = addDays(ws, -7); renderWeek(); };
    document.getElementById("next").onclick = () => { state.weekStart = addDays(ws, 7); renderWeek(); };
    app.querySelectorAll(".week-day").forEach((b) => b.addEventListener("click", () => setView("day", { day: b.dataset.date })));
  }

  // ---------- parent ----------
  async function renderParent() {
    app.innerHTML = `<p class="loading">Loading both players…</p>`;
    const [p, t, r] = await Promise.all([
      client.from("profiles").select("id,display_name,role").eq("role", "player").order("display_name"),
      client.from("task_ticks").select("user_id,day,task_index,done,ticked_at"),
      client.from("day_reports").select("*"),
    ]);
    if (p.error || t.error || r.error) { app.innerHTML = `<section class="card"><p class="error">Could not load the data. Check the internet and reload.</p></section>`; return; }
    const players = p.data;
    const tickMaps = new Map(players.map((g) => [g.id, new Map()]));
    t.data.forEach((x) => tickMaps.get(x.user_id)?.set(tickKey(x.day, x.task_index), x));
    const repsBy = new Map(players.map((g) => [g.id, r.data.filter((x) => x.user_id === g.id)]));

    const tday = today();
    const past = state.days.filter((d) => d.date <= tday);
    const last14 = past.slice(-14).reverse();
    const ws = weekStartOf(tday), thisWeek = past.filter((d) => d.date >= ws);
    const cellFor = (g, d) => {
      const n = doneCount(d.date, tickMaps.get(g.id)), tot = d.tasks.length;
      const cls = n === tot ? "all" : n ? "some" : "none";
      return `<span class="cell ${cls}" title="${esc(g.display_name)}: ${n} of ${tot}">${n}/${tot}</span>`;
    };
    const complete = (g, list) => list.filter((d) => doneCount(d.date, tickMaps.get(g.id)) === d.tasks.length).length;

    const grid = last14.length ? `
      <table class="grid-table">
        <thead><tr><th>Plan day</th>${players.map((g) => `<th>${esc(g.display_name)}</th>`).join("")}</tr></thead>
        <tbody>${last14.map((d) => `<tr><td><strong>${esc(shortDate(d.date))}</strong><br><span class="small muted">${esc(d.title)}</span></td>
          ${players.map((g) => `<td>${cellFor(g, d)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>` : `<p class="muted">The program has not started yet.</p>`;

    const girlCard = (g) => {
      const reps = repsBy.get(g.id).slice().sort((a, b) => b.day.localeCompare(a.day));
      const scores = reps.filter((x) => x.puzzles_total != null || x.puzzles_right != null).slice(0, 5);
      const counts = Object.fromEntries(STAGES.map(([v]) => [v, 0]));
      reps.forEach((x) => { if (x.where_stage) counts[x.where_stage]++; });
      const notes = [];
      reps.forEach((x) => {
        if (x.where_note) notes.push({ day: x.day, text: x.where_note, tag: x.where_stage ? STAGES.find(([v]) => v === x.where_stage)[1] : "" });
        if (x.note) notes.push({ day: x.day, text: x.note, tag: "" });
      });
      return `<section class="card girl">
        <h2>${esc(g.display_name)}</h2>
        <p class="stat"><b>${complete(g, thisWeek)}</b> of ${thisWeek.length} ${thisWeek.length === 1 ? "day" : "days"} complete this week</p>
        <p class="stat"><b>${complete(g, past)}</b> of ${past.length} ${past.length === 1 ? "day" : "days"} complete since the start</p>
        <h3>Latest puzzle scores</h3>
        ${scores.length ? `<ul>${scores.map((x) => `<li>${x.puzzles_right ?? "?"} of ${x.puzzles_total ?? "?"} · ${esc(shortDate(x.day))}</li>`).join("")}</ul>` : `<p class="muted small">None yet.</p>`}
        <h3>“Where” answers</h3>
        <ul>${STAGES.map(([v, l]) => `<li>${l}: <strong>${counts[v]}</strong></li>`).join("")}</ul>
        <h3>Notes, newest first</h3>
        ${notes.length ? `<ul>${notes.map((n) => `<li><span class="small muted">${esc(shortDate(n.day))}${n.tag ? " · " + esc(n.tag) : ""}</span><br>${esc(n.text)}</li>`).join("")}</ul>` : `<p class="muted small">None yet.</p>`}
      </section>`;
    };

    app.innerHTML = `
      <section class="card day-head">
        <p class="eyebrow">Parent view · ${esc(longDate(tday))}</p>
        <h1>How the week is going</h1>
        <button type="button" class="btn" id="refresh">Refresh</button>
      </section>
      <div class="cols">${players.map(girlCard).join("")}</div>
      <section class="card">
        <h2>The last 14 plan days</h2>
        <p class="legend"><span style="--c:var(--green)">All done</span><span style="--c:var(--amber)">Some</span><span style="--c:var(--grey)">None</span></p>
        ${grid}
      </section>`;
    document.getElementById("refresh").onclick = renderParent;
  }

  // ---------- session ----------
  async function onSession(session) {
    const uid = session?.user?.id || null;
    if (uid === state.user?.id && state.profile) return;
    state.user = session?.user || null;
    state.profile = null;
    state.ticks = new Map(); state.reports = new Map(); state.weekStart = null; state.view = "today";
    if (!state.user) return render();
    app.innerHTML = `<p class="loading">Loading your tasks…</p>`;
    try {
      const { data, error } = await client.from("profiles").select("id,display_name,role").eq("id", uid).maybeSingle();
      if (error) throw error;
      if (!data) { await client.auth.signOut({ scope: "local" }); return renderSignIn("This account is not set up for the chess program yet."); }
      state.profile = data;
      if (data.role === "player") { await loadOwn(); flushPending(); }
      render();
    } catch (e) {
      console.error(e);
      app.innerHTML = `<section class="card"><p class="error">Could not load your tasks. Check the internet and reload the page.</p></section>`;
    }
  }

  tabs.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-view]");
    if (!b) return;
    if (b.dataset.view === "week") state.weekStart = weekStartOf(today());
    setView(b.dataset.view);
  });
  signoutBtn.addEventListener("click", async () => {
    await client.auth.signOut({ scope: "local" });
  });
  window.addEventListener("online", flushPending);

  // Service worker: production only. On localhost, remove any that is registered.
  if ("serviceWorker" in navigator) {
    if (LOCAL) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
    else window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  (async function start() {
    try { await loadDays(); } catch { app.innerHTML = `<section class="card"><p class="error">Could not load the plan. Check the internet and reload.</p></section>`; return; }
    client.auth.onAuthStateChange((_event, session) => { setTimeout(() => onSession(session), 0); });
  })();
})();
