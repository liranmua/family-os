// Family OS — מסך "📊 תקציב" (Family_OS_Budget_Tab_Brief.md). ללירן בלבד, קריאה בלבד.
//
// פרטיות — כמו "שוק ההון" ו"פנסיה וביטוח":
//  • הנתונים נשמרים רק במשתנה המודול הזה (זיכרון). לא ל-Firestore, לא ל-IndexedDB/localStorage, לא ל-cache,
//    לא ל-console. נמחקים ביציאה מהטאב/מהמסך ובהתנתקות (clearBudgetData).
//  • נקראים ישירות מ-Google (Sheets API) עם טוקן drive.file הקיים. אין כאן שום כתיבה לגיליון.
//  • מה שנשמר מקומית הוא רק מזהה+שם הגיליון וכתובת הדשבורד (drive.js).
// הסתרת הטאב ממי שאינו לירן היא נוחות בלבד; ההגנה האמיתית היא ש-Google לא ייתן לחשבון אחר לקרוא את הקובץ.

import { esc } from "./constants.js";
import { currentUser } from "./auth.js";
import { showScreen } from "./nav.js";
import { getBudgetSheetId, getBudgetDashboardUrl, requestToken, invalidateToken } from "./drive.js";
import { classifyApiError } from "./market-parse.js";
import {
  isBudgetUser, MONTHS, EXTRA_TAB, YEAR_RANGE, EXTRA_RANGE, rangeFor, yearTabs, defaultYear, parseYearTab, parseExtraTab,
  extraForMonth, summarizeByLabel, defaultMonth, isCardRow, cardOwner, isDashboardUrl,
} from "./budget-parse.js";

export const canSeeBudget = () => isBudgetUser(currentUser());

const freshState = () => ({ loading: false, kind: null, httpCode: 0, data: null, years: [], refreshFailed: false });
let st = freshState();
let month = null; // null = ברירת מחדל לפי הנתונים
let wantedYear = null;
let openSections = new Set();
let generation = 0; // ניקוי/רענון חדש מבטלים תשובה שעוד בדרך — כדי שנתונים לא יחזרו לזיכרון אחרי שנמחקו
let rerender = () => {};
export function setBudgetRerender(fn) { rerender = fn; }

export function clearBudgetData() {
  generation++;
  st = freshState();
  month = null;
  wantedYear = null;
  openSections = new Set();
  const el = document.getElementById("budgetBody");
  if (el) el.innerHTML = ""; // גם ה-DOM — אחרת הנתונים נשארים בטקסט של אלמנט מוסתר
}

// ---- רשת ----

const API = "https://sheets.googleapis.com/v4/spreadsheets";

async function call(url, token) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  return { ok: r.ok, status: r.status, text: await r.text() };
}

async function fetchBudget(token, gen, retried = false) {
  if (gen !== generation) return;
  const id = encodeURIComponent(getBudgetSheetId());
  const failOrRetry = (res) => {
    if (res.status === 401 && !retried) {
      invalidateToken();
      const started = requestToken((t) => fetchBudget(t, gen, true), () => applyFailure(gen, 401, ""));
      if (!started) applyFailure(gen, 401, "");
      return;
    }
    applyFailure(gen, res.status, res.text);
  };
  try {
    const meta = await call(`${API}/${id}?fields=sheets.properties.title,properties.locale`, token);
    if (gen !== generation) return;
    if (!meta.ok) { failOrRetry(meta); return; }
    const info = JSON.parse(meta.text);
    const titles = (info.sheets || []).map((s) => s.properties && s.properties.title);
    const locale = (info.properties && info.properties.locale) || "";
    const years = yearTabs(titles);
    if (!years.length) { applyState(gen, { kind: "noYears", data: null, years: [] }); return; }
    const year = wantedYear && years.includes(wantedYear) ? wantedYear : defaultYear(years);
    const hasExtra = titles.includes(EXTRA_TAB);
    const ranges = [rangeFor(year, YEAR_RANGE), ...(hasExtra ? [rangeFor(EXTRA_TAB, EXTRA_RANGE)] : [])];
    const res = await call(
      `${API}/${id}/values:batchGet?${ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&")}` +
      `&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
      token
    );
    if (gen !== generation) return;
    if (!res.ok) { failOrRetry(res); return; }
    const vr = JSON.parse(res.text).valueRanges || [];
    applyState(gen, {
      kind: null,
      years,
      data: { year, parsed: parseYearTab(vr[0]), extra: hasExtra ? parseExtraTab(vr[1], locale) : null },
    });
  } catch (_) {
    applyFailure(gen, 0, "");
  }
}

function applyState(gen, patch) {
  if (gen !== generation) return;
  st = { ...st, loading: false, refreshFailed: false, httpCode: 0, ...patch };
  rerender();
}

function applyFailure(gen, status, bodyText) {
  if (gen !== generation) return;
  const kind = classifyApiError(status, bodyText);
  if (st.data && (kind === "network" || kind === "auth")) {
    st = { ...st, loading: false, refreshFailed: true }; // הנתונים האחרונים שבזיכרון נשארים מוצגים
  } else {
    st = { ...st, data: null, loading: false, kind: kind === "auth" ? "needToken" : kind, httpCode: status }; // קוד בלבד
  }
  rerender();
}

export function refreshBudget() {
  if (!canSeeBudget()) return;
  const gen = ++generation;
  if (!getBudgetSheetId()) { st = { ...st, kind: "noSheet", loading: false }; rerender(); return; }
  st = { ...st, loading: true, kind: null };
  rerender();
  const onFail = () => {
    if (gen !== generation) return;
    st = st.data ? { ...st, loading: false, refreshFailed: true } : { ...st, loading: false, kind: "needToken" };
    rerender();
  };
  if (!requestToken((t) => fetchBudget(t, gen), onFail)) onFail();
}

// ---- עיצוב ----

const dash = "—";
const ltr = (s) => `<bdi dir="ltr">${s}</bdi>`;
function ils(n, { sign = false } = {}) {
  if (n == null) return dash;
  const body = `₪${Math.abs(n).toLocaleString("he-IL", { maximumFractionDigits: 2 })}`;
  const prefix = n < 0 ? "−" : sign && n > 0 ? "+" : "";
  return ltr(prefix + body);
}
const STRUCT = `<div class="log-empty" style="margin:0">המבנה של הגיליון השתנה — המקטע הזה לא נקרא.</div>`;
const section = (title, body) => `<section class="mk-section"><h3>${title}</h3>${body}</section>`;

// ---- מקטעים ----

function metricsSection(parsed, m) {
  const s = parsed.summary;
  if (!s.income || !s.expenses || !s.diff) return section("סיכום", STRUCT);
  const metric = (k, v, cls = "") => `<div class="mk-metric"><div class="fc-k">${k}</div><div class="mk-v ${cls}">${v}</div></div>`;
  const block = (title, pick) => {
    const diff = pick(s.diff);
    return `<div class="bd-block"><div class="bd-block-title">${title}</div><div class="bd-metrics">
      ${metric("הכנסות", ils(pick(s.income)))}
      ${metric("הוצאות", ils(pick(s.expenses)))}
      ${metric("הפרש", ils(diff, { sign: true }), diff == null ? "" : diff < 0 ? "mk-neg" : "")}
    </div></div>`;
  };
  return block(MONTHS[m], (r) => r.months[m]) + block("מצטבר לשנה", (r) => r.total);
}

function cardsSection(parsed, m) {
  const title = "💳 כרטיסי אשראי";
  if (!parsed.expenses) return section(title, STRUCT);
  const cards = parsed.expenses.filter(isCardRow);
  const byOwner = new Map();
  cards.forEach((c) => {
    const owner = cardOwner(c.name);
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push(c);
  });
  const row = (c) => {
    const v = c.months[m];
    const prev = m > 0 ? c.months[m - 1] : null;
    let change = "";
    if (v != null && prev != null) {
      const d = v - prev;
      // עלייה בהוצאה = אדום, ירידה = ירוק
      change = `<span class="bd-change ${d > 0 ? "mk-neg" : d < 0 ? "mk-pos" : ""}">${d === 0 ? "ללא שינוי" : ils(d, { sign: true })}</span>`;
    }
    return `<div class="bd-row">
      <div class="bd-row-main"><span>${esc(c.name)}</span>${v == null ? `<div class="mk-sub">אין סכום החודש (ייתכן שכלול בכרטיס אחר)</div>` : ""}</div>
      ${change}<span class="mk-strong bd-amount">${ils(v)}</span>
    </div>`;
  };
  const body = cards.length
    ? [...byOwner.entries()].map(([owner, list]) => `${owner ? `<div class="bd-owner">${esc(owner)}</div>` : ""}${list.map(row).join("")}`).join("")
    : `<div class="log-empty" style="margin:0">אין שורות אשראי בטבלת ההוצאות.</div>`;
  const total = parsed.summary.cards
    ? `<div class="bd-row bd-total"><div class="bd-row-main">סה״כ אשראי</div><span class="mk-strong bd-amount">${ils(parsed.summary.cards.months[m])}</span></div>`
    : STRUCT;
  return section(title, `<div class="mk-card">${body}${total}</div>`);
}

function accordion(key, title, items, m) {
  if (!items) return section(title, STRUCT);
  const open = openSections.has(key);
  const rows = items.length
    ? items.map((i) => `<div class="bd-row"><div class="bd-row-main">${esc(i.name)}</div><span class="bd-amount">${ils(i.months[m])}</span></div>`).join("")
    : `<div class="log-empty" style="margin:0">אין שורות.</div>`;
  return `<div class="cat-accordion">
    <button type="button" class="cat-accordion-head ${open ? "open" : ""}" data-bd-toggle="${key}" aria-expanded="${open}">
      <span class="cat-arrow">▸</span><span class="cat-name">${title}</span><span class="cat-count">${items.length}</span>
    </button>
    <div class="cat-accordion-body bd-body ${open ? "open" : ""}"><div class="mk-card bd-list">${rows}</div></div>
  </div>`;
}

function extraSection(extra, year, m) {
  const title = "➕ נוספות החודש";
  if (!extra) return section(title, `<div class="log-empty" style="margin:0">לא נמצא (לשונית או כותרות חסרות).</div>`);
  const rows = extraForMonth(extra, year, m);
  if (!rows.length) return section(title, `<div class="log-empty" style="margin:0">אין תנועות נוספות בחודש הזה.</div>`);
  const list = rows.map((r) => `<div class="bd-row">
      <div class="bd-row-main"><span>${esc(r.label || r.type || dash)}</span>
        <div class="mk-sub">${esc([`${r.date.d}/${r.date.m}`, r.type, r.note].filter(Boolean).join(" · "))}</div></div>
      <span class="bd-amount mk-strong">${ils(r.amount)}</span>
    </div>`).join("");
  const sums = summarizeByLabel(rows).map((g) => `<div class="bd-row">
      <div class="bd-row-main">${esc([g.label || dash, g.type].filter(Boolean).join(" · "))}${g.missing ? `<div class="mk-sub">${g.missing} בלי סכום</div>` : ""}</div>
      <span class="bd-amount">${ils(g.total)}</span>
    </div>`).join("");
  return section(title, `<div class="mk-card">${list}</div><div class="bd-owner">סיכום לפי תווית</div><div class="mk-card">${sums}</div>`);
}

function yearSection(parsed, m) {
  const title = "📅 השנה במבט";
  const diff = parsed.summary.diff;
  if (!diff) return section(title, STRUCT);
  const max = Math.max(1, ...diff.months.map((v) => Math.abs(v || 0)));
  const cols = MONTHS.map((name, i) => {
    const v = diff.months[i];
    const h = v == null || v === 0 ? 0 : Math.max(3, Math.round((Math.abs(v) / max) * 40));
    const up = v > 0 ? `<span class="bd-bar bd-bar-pos" style="height:${h}px"></span>` : "";
    const down = v < 0 ? `<span class="bd-bar bd-bar-neg" style="height:${h}px"></span>` : "";
    return `<button type="button" class="bd-col ${i === m ? "selected" : ""}" data-bd-month="${i}" aria-pressed="${i === m}" aria-label="${name}: ${v == null ? "אין נתון" : `${v < 0 ? "מינוס " : ""}${Math.abs(Math.round(v))} שקלים`}">
      <span class="bd-up">${up}</span><span class="bd-axis"></span><span class="bd-down">${down}</span>
      <span class="bd-col-label">${name.slice(0, 3)}</span>
    </button>`;
  }).join("");
  return section(title, `<div class="mk-card"><div class="bd-year">${cols}</div></div>`);
}

function dashboardButton() {
  const url = getBudgetDashboardUrl();
  return isDashboardUrl(url)
    ? `<a class="btn-primary bd-dash" href="${esc(url)}" target="_blank" rel="noopener noreferrer">פתיחת הדשבורד המלא ↗</a>`
    : `<button type="button" class="btn-primary bd-dash" data-bd-settings>פתיחת הדשבורד המלא ↗</button>
       <div class="mk-sub bd-dash-note">כתובת הדשבורד עדיין לא נשמרה — לחיצה תעביר להגדרות, שם מדביקים אותה.</div>`;
}

// ---- רינדור ----

export function renderBudget() {
  const el = document.getElementById("budgetBody");
  if (!el || !canSeeBudget()) return;
  const msg = (text, btn) => `<div class="log-empty" style="margin-bottom:10px">${text}</div>${btn || ""}<div class="bd-dash-wrap">${dashboardButton()}</div>`;
  const retry = `<button class="icon-edit-btn" data-bd-refresh>↻ נסה שוב</button>`;
  const toSettings = `<button class="btn-primary" data-bd-settings>למסך ההגדרות</button>`;
  let html;

  if (st.kind === "noSheet" || (!st.data && !getBudgetSheetId())) {
    html = msg("בוחרים את גיליון התקציב המשפחתי פעם אחת בהגדרות ›", toSettings);
  } else if (st.kind === "needToken") {
    html = msg("צריך להתחבר ל-Google Drive כדי לקרוא את הגיליון.", `<button class="btn-primary" data-bd-refresh>התחברות ל-Google Drive</button>`);
  } else if (st.kind === "apiDisabled") {
    html = msg("צריך להפעיל את Google Sheets API בפרויקט הענן.", retry);
  } else if (st.kind === "sheetUnreadable") {
    html = msg(`לא הצלחתי לקרוא את הגיליון${st.httpCode ? ` (${Number(st.httpCode)})` : ""}. בחרו אותו מחדש בהגדרות.`, toSettings);
  } else if (st.kind === "noYears") {
    html = msg("המבנה של הגיליון השתנה — לא נמצאה לשונית שנה.", retry);
  } else if (st.kind === "network" && !st.data) {
    html = msg("לא הצלחתי לרענן.", retry);
  } else if (!st.data) {
    html = msg(st.loading ? "טוען…" : "לחצו על רענון כדי לטעון את הנתונים.", st.loading ? "" : `<button class="icon-edit-btn" data-bd-refresh>↻ רענון</button>`);
  } else {
    const { year, parsed, extra } = st.data;
    const m = month ?? defaultMonth(parsed, year);
    const sheetUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(getBudgetSheetId() || "")}/edit`;
    const others = parsed.expenses ? parsed.expenses.filter((i) => !isCardRow(i)) : null;
    html = `
      <div class="mk-statusbar">
        <span class="mk-actions">
          ${st.years.length > 1 ? `<select class="bd-select" data-bd-year aria-label="שנה">${st.years.map((y) => `<option value="${esc(y)}" ${y === year ? "selected" : ""}>${esc(y)}</option>`).join("")}</select>` : `<span class="mk-strong">${esc(year)}</span>`}
          <select class="bd-select" data-bd-month-select aria-label="חודש">${MONTHS.map((n, i) => `<option value="${i}" ${i === m ? "selected" : ""}>${n}</option>`).join("")}</select>
        </span>
        <span class="mk-actions"><button class="icon-edit-btn" data-bd-refresh>↻ רענון</button>${st.loading ? `<span class="mk-sub">מרענן…</span>` : ""}
          <a class="icon-edit-btn" href="${sheetUrl}" target="_blank" rel="noopener noreferrer">פתיחת הגיליון</a></span>
      </div>
      ${st.refreshFailed ? `<div class="field-error" style="margin-bottom:10px">לא הצלחתי לרענן — מוצגים הנתונים האחרונים שנטענו.</div>` : ""}
      <div class="bd-dash-wrap">${dashboardButton()}</div>
      ${metricsSection(parsed, m)}
      ${cardsSection(parsed, m)}
      ${accordion("income", "הכנסות", parsed.income, m)}
      ${accordion("fixed", "הוצאות קבועות ואחרות", others, m)}
      ${extraSection(extra, year, m)}
      ${yearSection(parsed, m)}
      <p class="footer-note">קריאה בלבד — הנתונים נקראים ישירות מהגיליון ולא נשמרים באפליקציה. עדכונים והזנה בדשבורד המלא.</p>`;
  }

  el.innerHTML = html;
  el.querySelectorAll("[data-bd-refresh]").forEach((b) => b.addEventListener("click", refreshBudget));
  el.querySelectorAll("[data-bd-settings]").forEach((b) => b.addEventListener("click", () => showScreen("settings")));
  const yearSel = el.querySelector("[data-bd-year]");
  if (yearSel) yearSel.addEventListener("change", () => {
    wantedYear = yearSel.value;
    month = null;
    st = { ...st, data: null }; // נתוני השנה הקודמת לא מוצגים תחת השנה החדשה
    refreshBudget();
  });
  const monthSel = el.querySelector("[data-bd-month-select]");
  if (monthSel) monthSel.addEventListener("change", () => { month = Number(monthSel.value); renderBudget(); });
  el.querySelectorAll("[data-bd-month]").forEach((b) => b.addEventListener("click", () => { month = Number(b.dataset.bdMonth); renderBudget(); }));
  el.querySelectorAll("[data-bd-toggle]").forEach((head) =>
    head.addEventListener("click", () => {
      const key = head.dataset.bdToggle;
      const open = !openSections.has(key);
      if (open) openSections.add(key); else openSections.delete(key);
      head.classList.toggle("open", open);
      head.setAttribute("aria-expanded", String(open));
      head.nextElementSibling.classList.toggle("open", open);
    })
  );
}
