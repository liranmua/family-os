// Family OS — מסך הבית (Family_OS_Home_Dashboard_Redesign_Brief.md).
//
// סדר: רצועת מדדים (פיננסים / שוק ההון / פנסיה וביטוח / פרויקטים) ← יומן היום ← שגרות היום ← משימות דחופות ← קניות.
// תצוגת "השבוע" מחליפה את הכרטיסים ב: 7 ימים קדימה + פרויקטים בעדיפות "דחוף" והצעד הבא. המדדים קבועים בשתיהן.
// עריכה inline מהבית — למשימות בלבד (סטטוס / בוצע / עריכה) + סימון שגרות; יומן הוא תצוגה בלבד.
// אין כאן חישוב חדש: דחיפות (constants.js), מוני פנסיה (computeMetrics), שינוי יומי מהגיליון, כרטיס הפיננסים הקיים.
// שוק ההון ופנסיה נטענים מ-Google רק לזיכרון (market.js / pension.js) — שום דבר מזה לא נשמר. בלי סכומים.

import { state, upsert } from "./state.js";
import {
  EMAIL_TO_NAME, STATUS_LABEL, STATUS_ORDER, SHOP_STORE_TYPES, formatDateDisplay, todayStr, esc,
  isTaskSnoozed, isTaskUrgent, isValidityUrgent, isCheckDue, validityLabel, daysUntil,
} from "./constants.js";
import { currentUser } from "./auth.js";
import { showScreen } from "./nav.js";
import {
  isConnected as calIsConnected, getEvents as calGetEvents, getLastFetchedAt as calGetLastFetchedAt,
  getLastError as calGetLastError, connectCalendar, fetchEvents as calFetchEvents, getEventType, hasUnknownSourceEvents, CALENDAR_TYPES,
} from "./calendar.js";
import { openItemForm, openTaskDetail, openProjectDetail, quickAddTask, quickAddShoppingItem } from "./forms.js";
import { toast, showUndoToast } from "./toast.js";
import { canSeeMarket, refreshMarket, getMarketSummary } from "./market.js";
import { canSeePension, refreshPension, getPensionSummary } from "./pension.js";
import { getValidToken, requestToken, getMarketSheetId, getPensionSheetId } from "./drive.js";

let homeView = "today"; // "today" | "week"
let shopStore = SHOP_STORE_TYPES[0];
let waitingFor = null; // מזהה משימה שמחכה לתאריך בדיקה (בחירת "ממתין")
let waitingDate = "";
let handlers = { openFinanceTab: () => showScreen("finance"), toggleRoutine: () => {} };
export function setHomeHandlers(h) { handlers = { ...handlers, ...h }; }

const $ = (id) => document.getElementById(id);
const myName = () => {
  const u = currentUser();
  return (u && u.email && EMAIL_TO_NAME[u.email]) || null;
};
const chip = (text, tone = "neutral") => `<span class="h-chip h-chip-${tone}">${esc(text)}</span>`;
const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`); // "פריט אחד" ולא "1 פריטים"
const emptyMsg = (text) => `<div class="home-empty">${text}</div>`;
// לפני הסנכרון הראשון: שלד טעינה, או הסבר כשאין גישה (אחרת השלד נשאר לנצח).
const skeleton = () => (state.sync.denied ? emptyMsg("יופיע כאן אחרי התחברות עם Google") : `<div class="home-skel"></div><div class="home-skel"></div>`);

// כל כרטיס מוגן בנפרד — כשל באחד לא מפיל את המסך.
function card(id, fn) {
  const el = $(id);
  if (!el) return;
  try {
    fn(el);
  } catch (e) {
    console.warn("home card failed:", id, e);
    el.innerHTML = `<div class="home-error">לא הצלחתי להציג את החלק הזה. <button type="button" class="icon-edit-btn">לנסות שוב</button></div>`;
    el.querySelector("button").addEventListener("click", renderHub);
  }
}

// ---- מדדים ----

function financeTile() {
  const f = state.finance || {};
  const decisions = Array.isArray(f.openDecisions) ? f.openDecisions.filter(Boolean).length : 0;
  const goal = f.savingsGoalPct != null ? Math.max(0, Math.min(100, Number(f.savingsGoalPct))) : null;
  // "תקציב פנוי" הוא סכום — לא מוצג בבית.
  const value = goal != null ? `${goal}% מיעד החיסכון` : f.budgetFree != null || decisions ? "מוגדר" : "לא הוגדר";
  return { key: "finance", label: "פיננסים", value, chip: decisions ? chip(`${decisions} החלטות פתוחות`, "warn") : chip("אין החלטות פתוחות") };
}

// אריח שמקורו גיליון Google: כל המצבים לפני שיש נתונים.
function sheetTile(key, label, s, sheetId) {
  if (s.loaded) return null;
  let value = "לחצו לטעינה";
  let tag = chip("מ-Google");
  if (!sheetId) { value = "לא נבחר גיליון"; tag = chip("להגדרות ›"); }
  else if (s.loading) value = "טוען…";
  else if (s.kind) { value = "לא נטען"; tag = chip("לחצו לנסות שוב", "warn"); }
  return { key, label, value, chip: tag };
}

function marketTile() {
  const s = getMarketSummary();
  const pre = sheetTile("market", "שוק ההון", s, getMarketSheetId());
  if (pre) return pre;
  const p = s.dayPct;
  const value = p == null ? "—" : `<bdi dir="ltr">${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p * 100).toFixed(1)}%</bdi> היום`;
  const tag = p == null ? chip("אין נתון") : p > 0 ? chip("עלייה", "good") : p < 0 ? chip("ירידה", "danger") : chip("ללא שינוי");
  return { key: "market", label: "שוק ההון", value, chip: s.failed ? chip("לא עודכן", "warn") : tag, raw: true };
}

function pensionTile() {
  const s = getPensionSummary();
  const pre = sheetTile("pension", "פנסיה וביטוח", s, getPensionSheetId());
  if (pre) return pre;
  if (s.open == null) return { key: "pension", label: "פנסיה וביטוח", value: "—", chip: chip("מבנה הגיליון השתנה", "warn") };
  return {
    key: "pension", label: "פנסיה וביטוח", value: `${s.open} פתוחים`,
    chip: s.urgentOpen ? chip(`${s.urgentOpen} דחופים`, "warn") : chip("אין דחופים", "good"),
  };
}

function projectsTile() {
  const open = state.projects.filter((p) => p.status !== "done");
  const urgent = open.filter((p) => p.priority === "דחוף");
  return {
    key: "projects", label: "פרויקטים", value: count(open.length, "פרויקט פתוח אחד", "פתוחים"),
    chip: urgent.length ? chip(`${urgent[0].name} דחוף${urgent.length > 1 ? ` +${urgent.length - 1}` : ""}`, "danger") : chip("אין דחופים"),
  };
}

export function renderHomeMetrics() {
  card("homeMetrics", (el) => {
    if (!state.sync.ready) { el.innerHTML = skeleton(); return; }
    const tiles = [financeTile(), canSeeMarket() ? marketTile() : null, canSeePension() ? pensionTile() : null, projectsTile()].filter(Boolean);
    el.innerHTML = tiles
      .map((t) => `<button type="button" class="h-metric" data-metric="${t.key}">
          <span class="h-metric-label">${esc(t.label)}</span>
          <span class="h-metric-value">${t.raw ? t.value : esc(t.value)}</span>
          ${t.chip}
        </button>`)
      .join("");
    el.querySelectorAll("[data-metric]").forEach((b) => b.addEventListener("click", () => openMetric(b.dataset.metric)));
  });
}

// טוען את שני הגיליונות בלחיצה אחת (טוקן אחד). הקריאה מתחילה מלחיצת משתמש, כדי שחלון Google לא ייחסם.
function loadSheets() {
  const go = () => {
    if (canSeeMarket() && getMarketSheetId()) refreshMarket();
    if (canSeePension() && getPensionSheetId()) refreshPension();
    renderHomeMetrics();
  };
  if (getValidToken()) { go(); return; }
  if (!requestToken(go, () => { toast("לא הצלחתי להתחבר ל-Google Drive"); renderHomeMetrics(); })) toast("Google Drive עדיין נטען — נסו שוב");
}

function openMetric(key) {
  if (key === "finance") { showScreen("finance"); return; }
  if (key === "projects") { showScreen("projects"); return; }
  const loaded = key === "market" ? getMarketSummary().loaded : getPensionSummary().loaded;
  const sheetId = key === "market" ? getMarketSheetId() : getPensionSheetId();
  if (loaded) handlers.openFinanceTab(key);
  else if (!sheetId) showScreen("settings");
  else loadSheets();
}

// ---- יומן (תצוגה בלבד) ----

const typeLabel = (key) => (key === "routine" ? "🏠 שגרות" : (CALENDAR_TYPES.find((t) => t.key === key) || {}).label || "לא ידוע");

function eventTime(ev) {
  if (ev.allDay) return "כל היום";
  const d = new Date(ev.start);
  return isNaN(d) ? "" : d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

// אירועי Google של התאריך + בלוקים שבועיים פנימיים של אותו יום בשבוע.
function dayItems(iso, dow) {
  const events = calIsConnected()
    ? calGetEvents()
        .filter((ev) => (ev.start || "").slice(0, 10) === iso)
        .map((ev) => ({ time: eventTime(ev), sortKey: ev.allDay ? "" : eventTime(ev), title: ev.title, type: getEventType(ev) || "unknown" }))
    : [];
  const blocks = state.weeklyBlocks
    .filter((b) => b.dayOfWeek === dow)
    .map((b) => ({ time: b.startTime || "כל היום", sortKey: b.startTime || "", title: b.title, type: "routine" }));
  return [...events, ...blocks].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
}

const legend = () =>
  `<div class="cal-legend">${[...CALENDAR_TYPES.map((t) => t.key), "routine"]
    .map((k) => `<span><i class="cal-dot cal-${k}"></i>${esc(typeLabel(k))}</span>`)
    .join("")}</div>`;

// שורת מצב ליומן: לא מחובר / שגיאה / טעינה.
function calendarStatus() {
  if (!calIsConnected()) return `<div class="home-note">יומן Google לא מחובר. <button type="button" class="icon-edit-btn" data-cal-connect>חיבור</button></div>`;
  if (calGetLastError()) return `<div class="home-note home-note-err">${esc(calGetLastError())} <button type="button" class="icon-edit-btn" data-cal-refresh>לנסות שוב</button></div>`;
  if (!calGetLastFetchedAt()) return `<div class="home-note">טוען אירועים…</div>`;
  if (hasUnknownSourceEvents()) return `<div class="home-note">אירועים שנשמרו לפני העדכון מוצגים בלי סוג. <button type="button" class="icon-edit-btn" data-cal-refresh>רענון</button></div>`;
  const last = calGetLastFetchedAt();
  const stale = todayStr(last) !== todayStr();
  return stale ? `<div class="home-note">מוצגים אירועים מ-${esc(formatDateDisplay(todayStr(last)))}. <button type="button" class="icon-edit-btn" data-cal-refresh>רענון</button></div>` : "";
}

function wireCalendarButtons(el) {
  el.querySelectorAll("[data-cal-connect]").forEach((b) => b.addEventListener("click", connectCalendar));
  el.querySelectorAll("[data-cal-refresh]").forEach((b) => b.addEventListener("click", calFetchEvents));
}

function renderTodayCalendar() {
  card("hcCal", (el) => {
    const now = new Date();
    const items = dayItems(todayStr(), now.getDay());
    $("hcCalCount").textContent = items.length ? count(items.length, "אירוע אחד", "אירועים") : "";
    el.innerHTML = `${calendarStatus()}${legend()}${
      items.length
        ? items.map((it) => `<div class="cal-row"><span class="cal-time">${esc(it.time)}</span><span class="cal-tag cal-${it.type}">${esc(typeLabel(it.type))}</span><span class="cal-title">${esc(it.title)}</span></div>`).join("")
        : emptyMsg("אין אירועים היום")
    }`;
    wireCalendarButtons(el);
  });
}

function renderWeekCalendar() {
  card("hcWeek", (el) => {
    const now = new Date();
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      days.push({ d, iso: todayStr(d), items: dayItems(todayStr(d), d.getDay()) });
    }
    el.innerHTML = `${calendarStatus()}${legend()}${days
      .map(({ d, items }, i) => `<div class="week-day">
          <div class="week-head"><strong>${i === 0 ? "היום" : i === 1 ? "מחר" : esc(d.toLocaleDateString("he-IL", { weekday: "long" }))}</strong><span>${d.getDate()}.${d.getMonth() + 1}</span></div>
          <div class="week-chips">${
            items.length
              ? items.map((it) => `<span class="week-chip cal-${it.type}" title="${esc(typeLabel(it.type))}"><i class="cal-dot cal-${it.type}"></i><bdi>${esc(it.time)}</bdi> ${esc(it.title)}</span>`).join("")
              : `<span class="week-empty">אין אירועים</span>`
          }</div>
        </div>`)
      .join("")}`;
    wireCalendarButtons(el);
  });
}

// ---- שגרות היום ----

function renderRoutinesCard() {
  card("hcRoutines", (el) => {
    if (!state.sync.ready) { el.innerHTML = skeleton(); return; }
    const today = todayStr();
    const list = state.routines.filter((r) => r.active !== false);
    const isDone = (r) => state.routineCompletions.some((c) => c.routineId === r.id && c.date === today && c.done);
    $("hcRoutinesCount").textContent = list.length ? `${list.filter(isDone).length}/${list.length} הושלמו` : "";
    el.innerHTML = list.length
      ? list.map((r) => `<label class="h-routine ${isDone(r) ? "done" : ""}"><input type="checkbox" data-routine="${esc(r.id)}" ${isDone(r) ? "checked" : ""}><span>${esc(r.name)}</span></label>`).join("")
      : emptyMsg("אין שגרות פעילות");
    el.querySelectorAll("[data-routine]").forEach((c) => c.addEventListener("change", () => handlers.toggleRoutine(c.dataset.routine)));
  });
}

// ---- משימות דחופות (אינטראקטיבי) ----

// אותה הגדרת דחיפות כמו בדשבורד המשימות ובתקציר היומי (isTaskUrgent). "שלי" קודם, אחר כך שעה, ואז קרבת תוקף/בדיקה.
function urgentTasks() {
  const today = todayStr();
  const me = myName();
  const rank = (t) => {
    const r = [isValidityUrgent(t, today) ? daysUntil(t.validUntil, today) : null, isCheckDue(t, today) ? daysUntil(t.nextCheckDate, today) : null].filter((n) => n !== null);
    return r.length ? Math.min(...r) : 9999;
  };
  return state.tasks
    .filter((t) => isTaskUrgent(t, today))
    .sort((a, b) => (me ? (b.owner === me) - (a.owner === me) : 0) || (a.dueTime || "00:00").localeCompare(b.dueTime || "00:00") || rank(a) - rank(b));
}

function taskRow(t) {
  const today = todayStr();
  const me = myName();
  const project = t.projectId ? state.projects.find((p) => p.id === t.projectId) : null;
  const overdue = t.dueDate && t.dueDate < today;
  const checkDue = isCheckDue(t, today);
  const chips = [
    t.priority === "דחוף" ? chip("דחוף", "danger") : "",
    overdue ? chip("באיחור", "danger") : t.dueDate === today ? chip("יעד: היום") : "",
    t.dueTime ? chip(t.dueTime) : "",
    isValidityUrgent(t, today) ? chip(validityLabel(t, today), "warn") : "",
    checkDue ? chip("זמן לבדוק מול הגורם", "warn") : "",
    project ? chip(`פרויקט: ${project.name}`) : "",
    t.category ? chip(t.category) : "",
    me && t.owner && t.owner !== me ? chip(t.owner) : "",
  ].join("");
  const dot = checkDue ? "waiting" : t.priority === "דחוף" || overdue ? "urgent" : "normal";
  const selected = waitingFor === t.id ? "waiting" : t.status;
  return `<li class="h-task" data-task="${esc(t.id)}">
    <span class="h-dot ${dot}"></span>
    <div class="h-task-main">
      <button type="button" class="h-task-title" data-act="open">${esc(t.name)}</button>
      <div class="h-task-meta">${chips}</div>
    </div>
    <div class="h-task-actions">
      <select class="h-status" data-act="status" aria-label="סטטוס: ${esc(t.name)}">${STATUS_ORDER.map((s) => `<option value="${s}" ${s === selected ? "selected" : ""}>${STATUS_LABEL[s]}</option>`).join("")}</select>
      <button type="button" class="h-done" data-act="done">✓ בוצע</button>
      <button type="button" class="h-edit" data-act="edit" aria-label="עריכה: ${esc(t.name)}" title="עריכה"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 6.5 4 4"/></svg></button>
    </div>
    ${checkDue && waitingFor !== t.id ? `<div class="h-wait"><button type="button" class="icon-edit-btn" data-act="redate">תאריך בדיקה חדש</button></div>` : ""}
    ${waitingFor === t.id
      ? `<div class="h-wait"><label>תאריך בדיקה הבא <input type="date" data-act="wait-date" value="${esc(waitingDate)}"></label>
          <button type="button" class="btn-primary" data-act="wait-save">שמירה</button>
          <button type="button" class="btn-secondary" data-act="wait-cancel">ביטול</button></div>`
      : ""}
  </li>`;
}

async function markDone(t) {
  const previous = { ...t };
  await upsert("task", { ...t, status: "done", nextCheckDate: null });
  showUndoToast(`✓ בוצע: ${t.name}`, () => upsert("task", previous));
}

async function changeStatus(t, status) {
  if (status === "done") { waitingFor = null; await markDone(t); return; }
  if (status === "waiting") { // "ממתין" מחייב תאריך בדיקה — אחרת המשימה לא תחזור להזכיר
    waitingFor = t.id;
    waitingDate = t.nextCheckDate && t.nextCheckDate > todayStr() ? t.nextCheckDate : "";
    renderTasksCard();
    return;
  }
  waitingFor = null;
  await upsert("task", { ...t, status, nextCheckDate: null });
  toast(`הסטטוס עודכן: ${STATUS_LABEL[status]}`);
}

async function saveWaiting(t) {
  if (!waitingDate) { toast("צריך לבחור תאריך בדיקה"); return; }
  const date = waitingDate;
  waitingFor = null;
  waitingDate = "";
  const updated = { ...t, status: "waiting", nextCheckDate: date };
  await upsert("task", updated);
  toast(isTaskSnoozed(updated) ? `ממתין — יחזור להופיע ב-${formatDateDisplay(date)}` : "ממתין — תאריך הבדיקה הגיע");
  renderTasksCard();
}

function renderTasksCard() {
  card("hcTasks", (el) => {
    if (!state.sync.ready) { el.innerHTML = skeleton(); $("hcTasksCount").textContent = ""; return; }
    const list = urgentTasks();
    if (waitingFor && !list.some((t) => t.id === waitingFor)) waitingFor = null;
    $("hcTasksCount").textContent = list.length ? count(list.length, "דחופה אחת", "דחופות") : "";
    el.innerHTML = list.length ? `<ul class="h-tasks">${list.map(taskRow).join("")}</ul>` : emptyMsg("אין משימות דחופות כרגע 🎉");
    el.querySelectorAll("[data-task]").forEach((li) => {
      const id = li.dataset.task;
      const task = () => state.tasks.find((x) => x.id === id);
      const on = (act, evt, fn) => li.querySelectorAll(`[data-act="${act}"]`).forEach((n) => n.addEventListener(evt, (e) => { const t = task(); if (t) fn(t, e); }));
      on("open", "click", () => openTaskDetail(id));
      on("edit", "click", () => openItemForm("task", id));
      on("done", "click", (t) => { waitingFor = null; markDone(t); });
      on("status", "change", (t, e) => changeStatus(t, e.target.value));
      on("redate", "click", (t) => changeStatus(t, "waiting"));
      on("wait-date", "input", (_t, e) => { waitingDate = e.target.value; });
      on("wait-save", "click", saveWaiting);
      on("wait-cancel", "click", () => { waitingFor = null; waitingDate = ""; renderTasksCard(); });
    });
  });
}

// ---- קניות ----

function renderShopCounts() {
  card("hcShopCounts", (el) => {
    if (!state.sync.ready) { el.innerHTML = ""; return; }
    el.innerHTML = SHOP_STORE_TYPES.map((s) => {
      const n = state.shopping.filter((x) => (x.storeType || SHOP_STORE_TYPES[0]) === s).length;
      return chip(`${s} · ${count(n, "פריט אחד", "פריטים")}`);
    }).join("");
  });
}

// ---- פרויקטים בעדיפות דחוף (תצוגת השבוע) ----

function nextStep(p) {
  if (p.next && p.next !== "—") return p.next;
  const today = todayStr();
  const open = state.tasks.filter((t) => t.projectId === p.id && t.status !== "done");
  const t = open.find((x) => isTaskUrgent(x, today)) || open.find((x) => !isTaskSnoozed(x, today)) || open[0];
  return t ? (isTaskSnoozed(t, today) ? `ממתין — ${t.name}` : t.name) : null;
}

function renderWeekProjects() {
  card("hcProjects", (el) => {
    if (!state.sync.ready) { el.innerHTML = skeleton(); return; }
    const list = state.projects.filter((p) => p.priority === "דחוף" && p.status !== "done");
    el.innerHTML = list.length
      ? list.map((p) => {
          const next = nextStep(p);
          return `<button type="button" class="h-project" data-project="${esc(p.id)}">
            <span><span class="h-project-name">${esc(p.name)}</span><span class="h-project-next">${next ? `הצעד הבא: ${esc(next)}` : "אין משימה פתוחה"}</span></span>
            ${chip(STATUS_LABEL[p.status] || p.status, p.status === "waiting" ? "warn" : "neutral")}
          </button>`;
        }).join("")
      : emptyMsg("אין פרויקטים בעדיפות דחוף");
    el.querySelectorAll("[data-project]").forEach((b) => b.addEventListener("click", () => openProjectDetail(b.dataset.project)));
  });
}

// ---- רינדור + חיווט ----

function renderHeader() {
  const now = new Date();
  const h = now.getHours();
  const hello = h >= 5 && h < 12 ? "בוקר טוב" : h >= 12 && h < 17 ? "צהריים טובים" : h >= 17 && h < 22 ? "ערב טוב" : "לילה טוב";
  const me = myName();
  $("homeGreeting").textContent = me ? `${hello}, ${me}` : hello;
  $("homeDate").textContent = now.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" });
}

export function renderHub() {
  if (!$("screen-hub")) return;
  renderHeader();
  renderHomeMetrics();
  document.querySelectorAll("[data-home-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.homeView === homeView)));
  document.querySelectorAll("[data-home-panel]").forEach((p) => { p.hidden = p.dataset.homePanel !== homeView; });
  if (homeView === "week") {
    renderWeekCalendar();
    renderWeekProjects();
    return;
  }
  renderTodayCalendar();
  renderRoutinesCard();
  renderTasksCard();
  renderShopCounts();
}

// בכניסה למסך: "היום" כברירת מחדל; אם כבר יש טוקן Drive תקף — טוענים את המדדים בלי לחיצה.
export function onHomeEnter() {
  homeView = "today";
  waitingFor = null;
  renderHub();
  if (getValidToken()) loadSheets();
}

export function wireHome() {
  document.querySelectorAll("[data-home-view]").forEach((b) =>
    b.addEventListener("click", () => { homeView = b.dataset.homeView; renderHub(); })
  );

  // הוספת משימה מהירה (מהכרטיס). הטפסים סטטיים ב-index.html, כך שרינדור לא מוחק טקסט שמוקלד.
  const form = $("quickAddForm");
  const name = $("quickAddName");
  const close = () => { form.hidden = true; name.value = ""; };
  $("quickTaskBtn").addEventListener("click", () => { form.hidden = false; name.focus(); });
  $("quickAddCancel").addEventListener("click", close);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const value = name.value.trim();
    if (!value) return;
    close();
    await quickAddTask(value);
    toast(`נוספה משימה: ${value}`);
  });

  document.querySelectorAll("[data-store]").forEach((b) =>
    b.addEventListener("click", () => {
      shopStore = b.dataset.store;
      document.querySelectorAll("[data-store]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    })
  );
  const shopName = $("homeShopName");
  const shopQty = $("homeShopQty");
  $("homeShopForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const value = shopName.value.trim();
    if (!value) { shopName.focus(); return; }
    const qty = shopQty.value.trim();
    const store = shopStore;
    shopName.value = "";
    shopQty.value = "1";
    await quickAddShoppingItem(value, qty, store);
    toast(`נוסף לרשימת ${store}: ${value}`);
  });
}
