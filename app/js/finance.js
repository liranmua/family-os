// Family OS — מסך "📊 תקציב": סקירה / הזנה / שנים, כל רשומות החודש וחלון עריכה (Family_OS_Finance_App_Brief.md, שלב 1). ללירן בלבד.
//
// פרטיות — כמו "שוק ההון" ו"פנסיה וביטוח":
//  • הנתונים, הטיוטות וחלון העריכה חיים רק בזיכרון (ובמסך עצמו). לא ל-Firestore, לא ל-IndexedDB/localStorage, לא ל-cache,
//    לא ל-console. נמחקים ביציאה מהטאב/מהמסך ובהתנתקות (clearBudgetData).
//  • קריאה וכתיבה ישירות מול Google (Sheets API) עם טוקן drive.file הקיים — finance-sheet.js.
//  • מה שנשמר מקומית הוא רק מזהה+שם הגיליון וכתובת הדשבורד (drive.js).
// הסתרת הטאב ממי שאינו לירן היא נוחות בלבד; ההגנה האמיתית היא ש-Google לא ייתן לחשבון אחר לגשת לקובץ.

import { esc } from "./constants.js";
import { currentUser } from "./auth.js";
import { showScreen } from "./nav.js";
import { getBudgetSheetId, getBudgetDashboardUrl, requestToken, invalidateToken } from "./drive.js";
import { classifyApiError } from "./market-parse.js";
import { createFinanceClient } from "./finance-sheet.js";
import { fundsView } from "./finance-funds-view.js";
import {
  isBudgetUser, isDashboardUrl, MONTHS, GROUP, TYPE, EXTRA_KIND, OTHER_ITEM, TABS,
  buildModel, monthSummary, previousAverage, cardAlerts, lastMonths, yearSummary, yearComparison, compareWithYearView,
  recordsOf, fixedRowFor, cell, isActive, parseAmount, amountError, noteError, labelError,
  monthIndex, yearOf, monthOf, monthLabel, serialOfIso, serialOfMonth, isoOfSerial, dmyOfSerial,
  STATUS, isFundPlace, accountPlace, balanceItems, fundPurpose, transferError, balanceError, findPlanned, lastBalance,
} from "./finance-model.js";

export const canSeeBudget = () => isBudgetUser(currentUser());

const client = createFinanceClient({
  getSheetId: getBudgetSheetId,
  fetchImpl: (...a) => fetch(...a),
  getToken: () => new Promise((resolve) => { if (!requestToken(resolve, () => resolve(null))) resolve(null); }),
  invalidateToken,
});

const freshState = () => ({ loading: false, kind: null, httpCode: 0, data: null, model: null, refreshFailed: false });
const freshUi = () => ({ view: "overview", back: "overview", mi: null, entryMi: null, step: 1, drafts: new Map(), year: null, openCat: null, notice: null, saving: false, sheet: null });
let st = freshState();
let ui = freshUi();
let generation = 0; // טעינה חדשה/ניקוי מבטלים תשובת טעינה שעוד בדרך — כדי שנתונים לא יחזרו לזיכרון אחרי שנמחקו
let session = 0; // עולה רק בניקוי: תוצאת כתיבה שמגיעה אחריו נזרקת (ריענון לא מבטל כתיבה בדרך)
let rerender = () => {};
export function setBudgetRerender(fn) { rerender = fn; }

export function clearBudgetData() {
  generation++;
  session++;
  st = freshState();
  ui = freshUi();
  const el = document.getElementById("budgetBody");
  if (el) el.innerHTML = ""; // גם ה-DOM — אחרת הנתונים נשארים בטקסט של אלמנט מוסתר
  renderSheet();
}

// ---- טעינה ----
async function load() {
  const gen = ++generation;
  st = { ...st, loading: true, kind: null };
  rerender();
  const res = await client.load();
  if (gen !== generation) return;
  if (res.status === "ok") {
    const d = res.data;
    st = { ...freshState(), data: d, model: d.items && d.records ? buildModel(d) : null };
  } else {
    const kind = classifyApiError(res.httpStatus, res.body);
    if (st.data && (kind === "network" || kind === "auth")) st = { ...st, loading: false, refreshFailed: true };
    else st = { ...freshState(), kind: kind === "auth" ? "needToken" : kind, httpCode: res.httpStatus };
  }
  rerender();
}

export function refreshBudget() {
  if (!canSeeBudget()) return;
  if (!getBudgetSheetId()) { generation++; st = { ...freshState(), kind: "noSheet" }; rerender(); return; }
  return load();
}

// ---- עזרים ----
const now = () => new Date();
const thisYear = () => now().getFullYear();
const thisMonth = () => monthIndex(thisYear(), now().getMonth());
const dash = "—";
const ltr = (s) => `<bdi dir="ltr">${s}</bdi>`;
function ils(n, { sign = false } = {}) {
  if (n == null) return dash;
  const body = `₪${Math.abs(n).toLocaleString("he-IL", { maximumFractionDigits: 2 })}`;
  return ltr((n < 0 ? "−" : sign && n > 0 ? "+" : "") + body);
}
const pct = (p) => (p == null ? "" : ltr(`${(p * 100).toFixed(1).replace(/\.0$/, "")}%`));
const ownerClass = (owner) => (owner === "לירן" ? "fa-own-a" : owner === "מורן" ? "fa-own-b" : "fa-own-c");
const cardName = (item) => item.card || item.name;
const icon = `<span aria-hidden="true">✏️</span>`;
const card = (title, body, extra = "") => `<div class="mk-card fa-card ${extra}">${title ? `<div class="fa-card-head">${title}</div>` : ""}${body}</div>`;
const empty = (text) => `<div class="log-empty" style="margin:0">${text}</div>`;
const act = (name, data = {}) => `data-fa="${name}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(String(v))}"`).join(" ")}`;

function defaultOverviewMonth(model) {
  const past = [...model.entered].filter((m) => m <= thisMonth());
  return past.length ? Math.max(...past) : thisMonth();
}
function defaultEntryMonth(model) {
  const past = [...model.entered].filter((m) => m <= thisMonth());
  return past.length ? Math.min(Math.max(...past) + 1, thisMonth()) : thisMonth();
}
function monthOptions(model, selected) {
  const first = model.years.length ? monthIndex(model.years[0], 0) : thisMonth();
  const last = Math.max(thisMonth() + 1, selected);
  let html = "";
  for (let m = last; m >= Math.min(first, selected); m--) html += `<option value="${m}" ${m === selected ? "selected" : ""}>${monthLabel(m)}</option>`;
  return html;
}
const monthSelect = (model, selected, key) =>
  `<select class="fa-select" data-fa-month="${key}" data-fkey="month-${key}" aria-label="בחירת חודש">${monthOptions(model, selected)}</select>`;

// ---- סקירה ----
function overview(model) {
  const mi = ui.mi ?? (ui.mi = defaultOverviewMonth(model));
  const s = monthSummary(model, mi, thisYear());
  const prev = previousAverage(model, mi, thisYear());
  const sub = [
    prev ? `ממוצע החודשים הקודמים: ${ils(prev.average)}` : "",
    s.hasData && s.percent != null ? `נשאר ${pct(s.percent)} מההכנסה` : "",
  ].filter(Boolean).join(" · ");
  const hero = `<div class="fa-hero">
    <div class="fa-hero-top"><span>נשאר החודש</span><button type="button" class="fa-hero-link" ${act("month", { mi })}>${icon} כל הרשומות של החודש</button></div>
    <button type="button" class="fa-big ${s.hasData && s.left < 0 ? "fa-neg" : ""}" ${act("month", { mi })}>${s.hasData ? ils(s.left) : dash}</button>
    <div class="fa-hero-sub">${s.hasData ? sub : "עדיין אין רשומות לחודש הזה."}</div>
    ${s.hasData && !s.entered ? `<div class="fa-hero-sub">עוד לא הוזן כרטיס אשראי בחודש הזה, ולכן הקבועים לא נספרים.</div>` : ""}
    <div class="fa-hero-boxes">
      <button type="button" ${act("month", { mi })}><span>הכנסות</span><b>${s.hasData ? ils(s.income) : dash}</b></button>
      <button type="button" ${act("month", { mi })}><span>הוצאות</span><b>${s.hasData ? ils(s.expenses) : dash}</b></button>
    </div>
  </div>`;

  const months = lastMonths(model, mi, thisYear());
  const max = Math.max(1, ...months.map((m) => Math.max(m.hasData ? m.income : 0, m.hasData ? m.expenses : 0)));
  const bar = (v, cls) => `<span class="fa-bar ${cls}" style="height:${v > 0 ? Math.max(2, Math.round((v / max) * 64)) : 0}px"></span>`;
  const chart = card(`<span>12 חודשים אחרונים</span><span class="mk-sub">הכנסה מול הוצאה</span>`,
    `<div class="fa-chart">${months.map((m) => `<button type="button" class="fa-col ${m.mi === mi ? "selected" : ""}" ${act("pick", { mi: m.mi })}
        aria-label="${monthLabel(m.mi)}${m.hasData ? `: הכנסות ${Math.round(m.income)}, הוצאות ${Math.round(m.expenses)}` : ": אין נתונים"}">
        <span class="fa-bars">${m.hasData ? bar(m.income, "fa-in") + bar(m.expenses, "fa-out") : ""}</span><span class="fa-col-label">${monthOf(m.mi) + 1}</span></button>`).join("")}</div>
     <div class="fa-legend"><span><i class="fa-dot fa-in"></i>הכנסות</span><span><i class="fa-dot fa-out"></i>הוצאות</span></div>`);

  const active = model.items.filter((i) => i.type === TYPE.card && (isActive(i, mi) || recordsOf(model, i.name, mi).length));
  const owners = [...new Set(active.map((i) => i.owner))];
  const ownerTotal = (o) => s.owners.find((x) => x.owner === o)?.total || 0;
  const barTotal = owners.reduce((sum, o) => sum + Math.max(0, ownerTotal(o)), 0);
  const cardRow = (item) => {
    const c = cell(model, item, mi);
    return `<button type="button" class="fa-cardline" ${act("cell", { item: item.name, mi })}><span>${esc(cardName(item))}</span><span>${c.count ? ils(c.value) : `<span class="mk-sub">טרם הוזן</span>`}</span></button>`;
  };
  const cards = card(
    `<span>💳 אשראי החודש</span><span class="fa-head-end"><b>${s.cards || s.owners.length ? ils(s.cards) : dash}</b><button type="button" class="icon-edit-btn" ${act("month", { mi })} aria-label="עריכת סכומי האשראי">${icon}</button></span>`,
    active.length
      ? `<div class="fa-stack">${barTotal ? owners.map((o) => `<span class="${ownerClass(o)}" style="width:${(Math.max(0, ownerTotal(o)) / barTotal) * 100}%"></span>`).join("") : ""}</div>
         <div class="fa-owners">${owners.map((o) => `<div class="${ownerClass(o)}"><div class="fa-owner-title">${esc(o || "אחר")} · ${ils(ownerTotal(o))}</div>${active.filter((i) => i.owner === o).map(cardRow).join("")}</div>`).join("")}</div>`
      : empty("אין כרטיסים פעילים בחודש הזה."));

  const alerts = cardAlerts(model, mi).map((a) => `<div class="fa-alert">⚠️ כרטיס ${esc(cardName(a.item))} (${esc(a.item.owner)}) גבוה ב-${Math.round(a.over * 100)}% מהממוצע שלו</div>`).join("");

  return `<div class="fa-toolbar">${monthSelect(model, mi, "overview")}<button type="button" class="btn-primary" ${act("view", { view: "entry" })}>+ הזנת חודש</button></div>
    ${hero}${chart}${cards}${alerts}`;
}

// ---- הזנה ----
// טיוטות תקינות בלבד נכנסות למאזן החי; שדה ריק = בלי שינוי.
function numericDrafts() {
  const out = new Map();
  ui.drafts.forEach((raw, name) => {
    const v = parseAmount(raw);
    if (v !== null) out.set(name, v);
  });
  return out;
}
const entrySummary = (model, mi) => monthSummary(model, mi, thisYear(), { drafts: numericDrafts(), assumeEntered: true });
const entryItems = (model, mi, group) =>
  model.items.filter((i) => i.group === group && (isActive(i, mi) || recordsOf(model, i.name, mi).length) && i.name !== OTHER_ITEM.income && i.name !== OTHER_ITEM.expense)
    .sort((a, b) => a.order - b.order);

function draftValue(model, item, mi) {
  if (ui.drafts.has(item.name)) return ui.drafts.get(item.name);
  const recs = recordsOf(model, item.name, mi);
  return recs.length === 1 && recs[0].amount !== null ? String(recs[0].amount) : "";
}
function inputField(model, item, mi, label, cls = "") {
  const recs = recordsOf(model, item.name, mi);
  if (recs.length > 1) {
    return `<div class="fa-field ${cls}"><span>${label}</span><button type="button" class="fa-multi" ${act("month", { mi })}>${ils(cell(model, item, mi).value)} · ${recs.length} רשומות ${icon}</button></div>`;
  }
  const mode = item.group === GROUP.alloc ? "text" : "decimal"; // בהקצאות צריך גם מינוס
  return `<label class="fa-field ${cls}"><span>${label}</span><input type="text" inputmode="${mode}" autocomplete="off" dir="ltr" data-fa-draft="${esc(item.name)}" data-fkey="draft-${esc(item.name)}" value="${esc(draftValue(model, item, mi))}" placeholder="טרם הוזן"></label>`;
}
function fixedLine(model, item, mi) {
  const c = cell(model, item, mi, { assumeEntered: true });
  return `<div class="fa-line"><span>${esc(item.name)} <span class="fa-tag">קבוע</span></span><span class="fa-head-end">${ils(c.value)}<button type="button" class="icon-edit-btn" ${act("cell", { item: item.name, mi })} aria-label="שינוי סכום">שינוי סכום</button></span></div>`;
}

function entry(model) {
  const mi = ui.entryMi ?? (ui.entryMi = defaultEntryMonth(model));
  const s = entrySummary(model, mi);
  const balance = `<div class="fa-balance" aria-live="polite">
    <div><span>נשאר בחודש</span><b id="faLeft">${ils(s.left)}</b></div>
    <div><span>נשאר להקצות</span><b id="faToAlloc">${ils(s.toAllocate)}</b></div>
    <div class="fa-balance-note">כולל הסכומים הקבועים של החודש</div>
  </div>`;
  const steps = `<div class="fa-steps">${["הזנה", "הקצאה", "סיכום"].map((n, i) => `<button type="button" class="${ui.step === i + 1 ? "active" : ""}" ${act("step", { step: i + 1 })}>${i + 1} · ${n}</button>`).join("")}</div>`;
  const disabled = ui.saving ? "disabled" : "";
  let body = "";

  if (ui.step === 1) {
    const income = entryItems(model, mi, GROUP.income);
    const expense = entryItems(model, mi, GROUP.expense);
    const cards = expense.filter((i) => i.type === TYPE.card);
    const fixed = expense.filter((i) => i.type === TYPE.fixed);
    const other = expense.filter((i) => i.type !== TYPE.card && i.type !== TYPE.fixed);
    const filled = cards.filter((i) => recordsOf(model, i.name, mi).length || numericDrafts().has(i.name)).length;
    const extras = model.extras.filter((x) => x.mi === mi);
    body =
      card("<span>הכנסות</span>", income.map((i) => (i.type === TYPE.fixed ? fixedLine(model, i, mi) : inputField(model, i, mi, esc(i.name)))).join("") || empty("אין פריטי הכנסה פעילים.")) +
      card(`<span>כרטיסי אשראי</span><span class="mk-sub" id="faCardCount">${filled} מתוך ${cards.length} הוזנו</span>`,
        `<div class="fa-grid">${cards.map((i) => inputField(model, i, mi, `${esc(i.owner)} ${esc(cardName(i))}`, `fa-stacked ${ownerClass(i.owner)}`)).join("")}</div>`) +
      (fixed.length ? card("<span>קבועים החודש</span>", fixed.map((i) => fixedLine(model, i, mi)).join("")) : "") +
      (other.length ? card("<span>הוצאות אחרות</span>", other.map((i) => inputField(model, i, mi, esc(i.name))).join("")) : "") +
      (extras.length ? card("<span>נוספות החודש</span>", extras.map((x) => extraLine(x)).join("")) : "") +
      `<button type="button" class="fa-dashed" ${act("extra-new", { mi })}>+ הכנסה או הוצאה נוספת, עם תווית</button>
       <button type="button" class="btn-primary fa-wide" ${act("save-entry")} ${disabled}>${ui.saving ? "שומר…" : "שמירה והמשך להקצאה"}</button>`;
  } else if (ui.step === 2) {
    const alloc = entryItems(model, mi, GROUP.alloc);
    body =
      card("<span>הקצאה מהיתרה (תכנון)</span>", alloc.map((i) => inputField(model, i, mi, esc(i.name))).join("") || empty("אין פריטי הקצאה.")) +
      `<button type="button" class="btn-primary fa-wide" ${act("save-entry")} ${disabled}>${ui.saving ? "שומר…" : "שמירה והמשך לסיכום"}</button>`;
  } else {
    const real = monthSummary(model, mi, thisYear());
    const line = (k, v) => `<div class="fa-line"><span>${k}</span><b>${v}</b></div>`;
    body =
      card(`<span>סיכום ${monthLabel(mi)}</span>`,
        line("הכנסות", ils(real.income)) + line("הוצאות", ils(real.expenses)) + line("נשאר", ils(real.left)) +
        line("אחוז שנשאר", pct(real.percent) || dash) + line("הוקצה", ils(real.allocated)) + line("נשאר להקצות", ils(real.toAllocate))) +
      (ui.drafts.size ? `<div class="fa-alert">יש שינויים שעוד לא נשמרו — חזרו לשלבים הקודמים ושמרו.</div>` : "") +
      `<button type="button" class="btn-primary fa-wide" ${act("month", { mi })}>כל הרשומות של החודש</button>`;
  }
  return `<div class="fa-toolbar">${monthSelect(model, mi, "entry")}</div>${balance}${steps}${body}`;
}

function updateBalance() {
  const model = st.model;
  const s = entrySummary(model, ui.entryMi);
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.innerHTML = v; };
  set("faLeft", ils(s.left));
  set("faToAlloc", ils(s.toAllocate));
  const cards = entryItems(model, ui.entryMi, GROUP.expense).filter((i) => i.type === TYPE.card);
  set("faCardCount", `${cards.filter((i) => recordsOf(model, i.name, ui.entryMi).length || numericDrafts().has(i.name)).length} מתוך ${cards.length} הוזנו`);
}

// ---- שנים ----
function years(model) {
  const list = [...new Set([...model.years, thisYear()])].sort((a, b) => b - a);
  const year = ui.year ?? (ui.year = list.includes(thisYear()) && model.years.includes(thisYear()) ? thisYear() : list.find((y) => model.years.includes(y)) ?? thisYear());
  const y = yearSummary(model, year, thisYear());
  const cmp = yearComparison(model, y, thisYear());
  const change = (key) => {
    if (!cmp || !cmp.previous[key]) return "";
    const d = (cmp.current[key] - cmp.previous[key]) / Math.abs(cmp.previous[key]);
    return `<span class="mk-sub">${ltr(`${d > 0 ? "+" : ""}${Math.round(d * 100)}%`)} מול ${year - 1}</span>`;
  };
  const metric = (k, v, extra) => `<div class="mk-metric"><div class="fc-k">${k}</div><div class="mk-v">${v}</div>${extra}</div>`;
  const metrics = `<div class="fa-metrics">
    ${metric("הכנסות בשנה", ils(y.income), change("income"))}
    ${metric("הוצאות בשנה", ils(y.expenses), change("expenses"))}
    ${metric("נשאר בשנה", ils(y.left), `<span class="mk-sub">${y.percent == null ? "" : `${pct(y.percent)} מההכנסה`}</span>${change("left")}`)}
    ${metric("הוקצה", ils(y.allocated), `<span class="mk-sub">${y.left > 0 ? `${pct(y.allocated / y.left)} ממה שנשאר` : ""}</span>${change("allocated")}`)}
  </div>${cmp ? `<div class="mk-sub fa-cmp-note">ההשוואה היא על אותם ${cmp.months} חודשים בשתי השנים.</div>` : ""}`;

  // קו אחוז שנשאר לפי שנה — הישנה מימין.
  const points = model.years.map((yr) => ({ yr, p: (yr === year ? y : yearSummary(model, yr, thisYear())).percent })).filter((x) => x.p != null);
  let line = "";
  if (points.length > 1) {
    const lo = Math.min(0, ...points.map((x) => x.p)), hi = Math.max(0.01, ...points.map((x) => x.p));
    const X = (i) => 316 - (i * 292) / (points.length - 1);
    const Y = (p) => 72 - ((p - lo) / (hi - lo)) * 56;
    line = card(`<span>אחוז שנשאר, לפי שנה</span>`, `<svg class="fa-line-chart" viewBox="0 0 340 100" role="img" aria-label="אחוז שנשאר מההכנסה לפי שנה: ${points.map((x) => `${x.yr} ${Math.round(x.p * 100)}%`).join(", ")}">
      <line x1="0" x2="340" y1="${Y(0)}" y2="${Y(0)}" class="fa-zero"></line>
      <polyline points="${points.map((x, i) => `${X(i)},${Y(x.p)}`).join(" ")}"></polyline>
      ${points.map((x, i) => `<circle cx="${X(i)}" cy="${Y(x.p)}" r="${x.yr === year ? 5 : 3}"></circle><text x="${X(i)}" y="${Y(x.p) - 8}">${Math.round(x.p * 100)}%</text><text x="${X(i)}" y="96" class="fa-year-label">${x.yr}</text>`).join("")}
    </svg>`);
  }

  const shareBase = Math.max(1, y.expenses);
  const cats = y.categories.filter((c) => c.total !== 0).map((c) => {
    const open = ui.openCat === c.name;
    const cls = c.isCard ? ownerClass(c.owner) : "fa-own-c";
    return `<div class="fa-cat">
      <button type="button" class="fa-cat-head" aria-expanded="${open}" ${act("cat", { name: c.name })}>
        <span class="fa-cat-main"><span>${esc(c.name)}</span><span class="fa-share"><span class="${cls}" style="width:${Math.min(100, Math.max(0, (c.total / shareBase) * 100))}%"></span></span></span>
        <b>${ils(c.total)}</b><span class="cat-arrow ${open ? "open" : ""}">◂</span>
      </button>
      ${open ? `<div class="fa-cat-months">${MONTHS.map((n, m) => `<button type="button" class="fa-line" ${act("month", { mi: monthIndex(year, m) })}><span>${n}</span><span>${y.months[m].hasData ? ils(c.months[m]) : dash}</span></button>`).join("")}</div>` : ""}
    </div>`;
  }).join("");

  return `<div class="fa-chips">${list.map((v) => `<button type="button" class="store-tab ${v === year ? "active" : ""}" ${act("year", { year: v })}>${v}</button>`).join("")}</div>
    ${metrics}${line}
    ${card("<span>לאן הלך הכסף</span>", cats || empty("אין הוצאות בשנה הזו."))}
    ${reconciliation(model, year)}`;
}

// בדיקת התאמה מול "מבט שנתי" — הגיליון מציג רק את השנה שבתא B2 שלו.
function reconciliation(model, year) {
  const view = st.data.yearView;
  if (!view) return `<div class="mk-sub">לשונית "מבט שנתי" לא נקראה, ולכן אין בדיקת התאמה.</div>`;
  if (view.year !== year) return `<div class="mk-sub">בדיקת התאמה זמינה לשנה שמוצגת ב"מבט שנתי" בגיליון (${Number(view.year)}).</div>`;
  const r = compareWithYearView(model, view, thisYear());
  if (!r.diffs.length) return `<div class="mk-sub fa-ok">✓ תואם ל"מבט שנתי" בגיליון (${r.checked} תאים).</div>`;
  const list = r.diffs.slice(0, 5).map((d) => `<li>${esc(d.label)}${typeof d.month === "number" ? ` · ${MONTHS[d.month]}` : d.month === "total" ? " · סה״כ" : ""}</li>`).join("");
  return `<div class="fa-alert">⚠️ ${r.diffs.length} הבדלים מול "מבט שנתי" בגיליון:<ul>${list}</ul></div>`;
}

// ---- כל הרשומות של החודש ----
function extraLine(x) {
  return `<button type="button" class="fa-row" ${act("extra-edit", { row: x.row })}>
    <span class="fa-row-main">${esc(x.label || x.type || dash)}<span class="mk-sub">${esc([dmyOfSerial(x.serial), x.type, x.note].filter(Boolean).join(" · "))}</span></span>
    <b>${ils(x.amount)}</b>${icon}</button>`;
}
function monthView(model) {
  const mi = ui.mi ?? defaultOverviewMonth(model);
  const s = monthSummary(model, mi, thisYear());
  const recordRow = (item, r) => `<button type="button" class="fa-row" ${act("record", { id: r.id })}>
    <span class="fa-row-main">${esc(item.type === TYPE.card ? `${item.owner} ${cardName(item)}` : item.name)}${r.note ? `<span class="mk-sub">${esc(r.note)}</span>` : ""}</span>
    <b>${ils(r.amount)}</b>${icon}</button>`;
  const autoRow = (item, value) => `<button type="button" class="fa-row" ${act("cell", { item: item.name, mi })}>
    <span class="fa-row-main">${esc(item.name)}</span><span class="fa-tag">קבוע</span><b>${ils(value)}</b>${icon}</button>`;
  const rowsOf = (list) => list.flatMap((r) => [...r.records.map((rec) => recordRow(r.item, rec)), ...(r.fixed ? [autoRow(r.item, r.value)] : [])]).join("");
  const byType = (t) => s.rows.expense.filter((r) => r.item.type === t);
  const groups = [
    ["הכנסות", rowsOf(s.rows.income)],
    ["כרטיסים", rowsOf(byType(TYPE.card))],
    ["קבועים", rowsOf(byType(TYPE.fixed))],
    ["הוצאות אחרות", rowsOf(s.rows.expense.filter((r) => r.item.type !== TYPE.card && r.item.type !== TYPE.fixed))],
    ["נוספות", model.extras.filter((x) => x.mi === mi).sort((a, b) => a.serial - b.serial).map(extraLine).join("")],
    ["הקצאות", rowsOf(s.rows.alloc)],
  ].filter(([, html]) => html);
  const m = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  return `<div class="fa-toolbar"><button type="button" class="icon-edit-btn" ${act("back")}>→ חזרה</button>${monthSelect(model, mi, "month")}</div>
    <div class="fa-balance fa-three">${m("הכנסות", ils(s.income))}${m("הוצאות", ils(s.expenses))}${m("נשאר", ils(s.left))}</div>
    ${groups.map(([title, html]) => card(`<span>${title}</span>`, html)).join("") || empty("אין רשומות בחודש הזה.")}
    <div class="fa-add">
      <button type="button" class="btn-primary fa-wide" ${act("record-new", { mi })}>+ הוספת רשומה לחודש</button>
      <button type="button" class="fa-dashed" ${act("extra-new", { mi })}>+ הכנסה או הוצאה נוספת, עם תווית</button>
    </div>`;
}

// ---- רינדור ----
function dashboardButton() {
  const url = getBudgetDashboardUrl();
  return isDashboardUrl(url)
    ? `<a class="icon-edit-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">פתיחת הדשבורד המלא (חסכונות ועו״ש) ↗</a>`
    : `<button type="button" class="icon-edit-btn" ${act("settings")}>פתיחת הדשבורד המלא (חסכונות ועו״ש) ↗</button>
       <div class="mk-sub">כתובת הדשבורד עדיין לא נשמרה — לחיצה תעביר להגדרות.</div>`;
}

function warnings() {
  const d = st.data;
  const missing = [];
  if (!d.extra) missing.push(TABS.extra.title);
  if (!d.places.fixed) missing.push("טבלת הסכומים הקבועים");
  if (!d.places.labels) missing.push("רשימת התוויות");
  return (st.refreshFailed ? `<div class="field-error">לא הצלחתי לרענן — מוצגים הנתונים האחרונים שנטענו.</div>` : "") +
    (missing.length ? `<div class="fa-alert">המבנה של הגיליון השתנה — לא נקרא: ${missing.map(esc).join(", ")}. הסכומים עלולים להיות חסרים.</div>` : "") +
    (st.model?.badRows ? `<div class="fa-alert">${st.model.badRows} שורות בגיליון לא נספרות (תאריך לא תקין, או בלי פריט/סוג).</div>` : "");
}

export function renderBudget() {
  const el = document.getElementById("budgetBody");
  if (!el || !canSeeBudget()) return;
  const msg = (text, btn) => `<div class="log-empty" style="margin-bottom:10px">${text}</div>${btn || ""}<div class="fa-footer">${dashboardButton()}</div>`;
  const retry = `<button type="button" class="icon-edit-btn" ${act("refresh")}>↻ נסה שוב</button>`;
  const toSettings = `<button type="button" class="btn-primary" ${act("settings")}>למסך ההגדרות</button>`;
  let html;

  if (st.kind === "noSheet" || (!st.data && !getBudgetSheetId())) html = msg("בוחרים את גיליון התקציב המשפחתי פעם אחת בהגדרות ›", toSettings);
  else if (st.kind === "needToken") html = msg("צריך להתחבר ל-Google Drive כדי לקרוא את הגיליון.", `<button type="button" class="btn-primary" ${act("refresh")}>התחברות ל-Google Drive</button>`);
  else if (st.kind === "apiDisabled") html = msg("צריך להפעיל את Google Sheets API בפרויקט הענן.", retry);
  else if (st.kind === "sheetUnreadable") html = msg(`לא הצלחתי לקרוא את הגיליון${st.httpCode ? ` (${Number(st.httpCode)})` : ""}. בחרו אותו מחדש בהגדרות.`, toSettings);
  else if (st.kind === "network" && !st.data) html = msg("לא הצלחתי לרענן.", retry);
  else if (!st.data) html = msg(st.loading ? "טוען…" : "לחצו על רענון כדי לטעון את הנתונים.", st.loading ? "" : retry);
  else {
    const model = st.model;
    const tab = ui.view === "month" ? ui.back : ui.view;
    const sheetUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(getBudgetSheetId() || "")}/edit`;
    // "קופות" לא תלוי בלשוניות הפריטים והרשומות; שאר התצוגות כן.
    const content = ui.view === "funds" ? fundsView(st.data, { ils, card, empty, act })
      : !model ? `<div class="fa-alert">המבנה של הגיליון השתנה — לא נקראה הלשונית "${esc(!st.data.items ? TABS.items.title : TABS.records.title)}".</div>`
      : ui.view === "entry" ? entry(model) : ui.view === "years" ? years(model) : ui.view === "month" ? monthView(model) : overview(model);
    html = `<div class="mk-statusbar">
        <span class="mk-actions">${[["overview", "סקירה"], ["entry", "הזנה"], ["years", "שנים"], ["funds", "קופות"]].map(([k, n]) => `<button type="button" class="store-tab ${tab === k ? "active" : ""}" ${act("view", { view: k })}>${n}</button>`).join("")}</span>
        <span class="mk-actions"><button type="button" class="icon-edit-btn" ${act("refresh")} aria-label="רענון">↻</button>${st.loading ? `<span class="mk-sub">מרענן…</span>` : ""}
          <a class="icon-edit-btn" href="${sheetUrl}" target="_blank" rel="noopener noreferrer">פתיחת הגיליון</a></span>
      </div>
      ${ui.notice ? `<div class="${ui.notice.err ? "fa-alert" : "fa-notice"}" role="status">${esc(ui.notice.text)}</div>` : ""}
      ${ui.view === "funds" ? (st.refreshFailed ? `<div class="field-error">לא הצלחתי לרענן — מוצגים הנתונים האחרונים שנטענו.</div>` : "") : warnings()}${content}
      <div class="fa-footer">${dashboardButton()}</div>`;
  }

  // רינדור מחדש (עדכון ענן) לא מפסיק הקלדה: שומרים פוקוס ומיקום סמן.
  const focused = el.contains(document.activeElement) ? document.activeElement : null;
  const key = focused?.dataset.fkey;
  const caret = key && focused.tagName === "INPUT" ? [focused.selectionStart, focused.selectionEnd] : null;
  el.innerHTML = html;
  if (key) {
    const again = [...el.querySelectorAll("[data-fkey]")].find((x) => x.dataset.fkey === key);
    if (again) { again.focus(); if (caret) again.setSelectionRange(...caret); }
  }
  el.onclick = onClick;
  el.oninput = onInput;
  el.onchange = onChange;
}

function go(view, patch = {}) {
  ui = { ...ui, notice: null, ...patch, view };
  renderBudget();
  document.getElementById("budgetBody")?.scrollIntoView({ block: "start" });
}

function onClick(e) {
  const b = e.target.closest("[data-fa]");
  if (!b) return;
  const d = b.dataset, mi = d.mi === undefined ? null : Number(d.mi);
  switch (d.fa) {
    case "refresh": return void refreshBudget();
    case "settings": return void showScreen("settings");
    case "view": return go(d.view);
    case "month": return go("month", { mi, back: ui.view === "month" ? ui.back : ui.view });
    case "back": return go(ui.back);
    case "pick": ui.mi = mi; return renderBudget();
    case "step": ui.step = Number(d.step); ui.notice = null; return renderBudget();
    case "year": ui.year = Number(d.year); ui.openCat = null; return renderBudget();
    case "cat": ui.openCat = ui.openCat === d.name ? null : d.name; return renderBudget();
    case "save-entry": return void saveEntry();
    case "record": return openRecordById(d.id);
    case "record-new": return openRecord({ mi, item: "" });
    case "cell": return openCell(d.item, mi);
    case "extra-new": return openExtra(null, mi);
    case "transfer-new": return openTransfer();
    case "transfer-done": return openDone(Number(d.row));
    case "balance-new": return openBalance(d.item || "");
    case "extra-edit": return openExtra(st.model.extras.find((x) => x.row === Number(d.row)));
  }
}
function onInput(e) {
  const name = e.target.dataset.faDraft;
  if (name === undefined) return;
  ui.drafts.set(name, e.target.value);
  updateBalance();
}
function onChange(e) {
  const key = e.target.dataset.faMonth;
  if (key === undefined) return;
  const mi = Number(e.target.value);
  if (key === "entry") { ui.entryMi = mi; ui.drafts = new Map(); ui.step = 1; }
  else ui.mi = mi;
  ui.notice = null;
  renderBudget();
}

// ---- תוצאות כתיבה ----
function message(res) {
  const http = res.httpStatus;
  const texts = {
    conflict: ui.sheet?.kind === "done" ? "התנועה השתנתה בגיליון, או שכבר סומנה — לא כתבתי." : "הערך בגיליון השתנה בינתיים — לא כתבתי.",
    exists: ui.sheet?.kind === "transfer"
      ? `כבר יש בגיליון תנועה זהה (תאריך, מ־, אל־, סכום וייעוד) בסטטוס "${res.existingStatus || ""}" — לא כתבתי.`
      : "כבר נוספה בינתיים רשומה לאותו פריט וחודש — לא כתבתי.",
    notFound: "הרשומה לא נמצאה בגיליון (נמחקה?) — לא כתבתי.",
    duplicate: "המזהה מופיע בגיליון יותר מפעם אחת — לא כתבתי. צריך לתקן בגיליון.",
    structure: `המבנה של הגיליון השתנה (${res.part || ""}) — לא כתבתי.`,
    invalid: res.reason,
    full: "אין שורה ריקה בטבלה בגיליון — לא כתבתי.",
    unknown: "לא ברור אם נשמר (הרשת נפלה). רעננו ובדקו לפני שמנסים שוב.",
  };
  let text = texts[res.status];
  if (!text) text = http === 401 ? "צריך להתחבר ל-Google Drive כדי לשמור."
    : http === 403 || http === 404 ? `אין הרשאה לכתוב לגיליון (${http}) — בחרו אותו מחדש בהגדרות.`
    : `לא הצלחתי לשמור${http ? ` (${http})` : " (בעיית רשת)"}.`;
  if (res.fixedSaved) return `הסכום הקבוע נשמר, אבל עדכון הרשומה של החודש נכשל: ${text}`;
  return res.added ? `נשמרו ${res.added} רשומות חדשות, אבל העדכונים נכשלו: ${text}` : text;
}
const okText = (res, text = "נשמר בגיליון.") =>
  res.unchanged ? "אין שינוי — לא נכתב כלום." : res.logFailed ? `${text} ⚠️ אבל הרישום ביומן השינויים נכשל.` : text;

async function saveEntry() {
  if (ui.saving) return;
  const model = st.model, mi = ui.entryMi;
  const group = ui.step === 1 ? [GROUP.income, GROUP.expense] : [GROUP.alloc];
  const changes = [];
  for (const [name, raw] of ui.drafts) {
    const item = model.byName.get(name);
    if (!item || !group.includes(item.group) || String(raw).trim() === "") continue;
    const amount = parseAmount(raw);
    const bad = amountError(amount, item.group);
    if (bad) { ui.notice = { text: `${name}: ${bad}`, err: true }; return renderBudget(); }
    const recs = recordsOf(model, name, mi);
    if (!recs.length) changes.push({ type: "add", mi, item: name, amount, note: "" });
    else if (recs.length === 1 && recs[0].amount !== amount) {
      const r = recs[0];
      changes.push({ type: "update", id: r.id, expected: seen(r), next: { ...seen(r), amount } });
    }
  }
  const next = () => {
    for (const name of [...ui.drafts.keys()]) if (group.includes(model.byName.get(name)?.group)) ui.drafts.delete(name);
    ui.step = Math.min(3, ui.step + 1);
  };
  if (!changes.length) { next(); ui.notice = null; return renderBudget(); }
  const mine = session;
  ui.saving = true;
  ui.notice = null;
  const pending = client.saveRecords(changes); // לפני רינדור — חלון ההרשאה של Google חייב להיפתח מתוך הלחיצה
  renderBudget();
  const res = await pending;
  if (mine !== session) return;
  ui.saving = false;
  if (res.status === "ok") { next(); ui.notice = { text: okText(res, `נשמרו ${changes.length} ערכים בגיליון.`), err: res.logFailed }; }
  else ui.notice = { text: message(res), err: true };
  renderBudget();
  if (res.status !== "error" || res.added) await load(); // הטיוטות שלא נשמרו נשארות בשדות
}

const seen = (r) => ({ mi: r.mi, item: r.item, amount: r.amount, note: r.note });

// ---- חלון העריכה (bottom sheet) ----
function openRecordById(id) {
  const r = st.model.records.find((x) => x.id === id);
  if (r) openRecord({ mi: r.mi, item: r.item, record: r });
}
// לחיצה על ערך של פריט בחודש: רשומה יחידה → עריכה; כמה → מסך החודש; אין → הוספה (בקבוע: עם הסכום התקף).
function openCell(name, mi) {
  const recs = recordsOf(st.model, name, mi);
  if (recs.length === 1) return openRecord({ mi, item: name, record: recs[0] });
  if (recs.length > 1) return go("month", { mi, back: ui.view === "month" ? ui.back : ui.view });
  openRecord({ mi, item: name });
}
function openRecord({ mi, item, record = null }) {
  const fixed = item ? fixedRowFor(st.model, item, mi) : null;
  const isFixed = st.model.byName.get(item)?.type === TYPE.fixed;
  const amount = record ? record.amount : isFixed && fixed ? fixed.amount : null;
  ui.sheet = { kind: "record", record, mi, item, amount: amount === null ? "" : String(amount), note: record?.note || "", scope: "month", error: "", choose: false, confirmDelete: false };
  ui.notice = null; // הודעה מפעולה קודמת לא נשארת מאחורי החלון
  renderBudget();
  renderSheet(true);
}
function openExtra(x, mi) {
  const today = new Date(now().getTime() - now().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const first = x ? null : isoOfSerial(serialOfMonth(mi));
  ui.sheet = x
    ? { kind: "extra", row: x, date: isoOfSerial(x.serial), type: x.type, label: x.label, newLabel: false, labelText: "", amount: x.amount === null ? "" : String(x.amount), note: x.note, error: "", confirmDelete: false }
    : { kind: "extra", row: null, date: today.slice(0, 7) === first.slice(0, 7) ? today : first, type: EXTRA_KIND.expense, label: "", newLabel: false, labelText: "", amount: "", note: "", error: "", confirmDelete: false };
  ui.notice = null; // הודעה מפעולה קודמת לא נשארת מאחורי החלון
  renderBudget();
  renderSheet(true);
}
function closeSheet() {
  if (ui.saving) return;
  ui.sheet = null;
  renderSheet();
}

// ---- קופות: העברה, סימון "בוצע", עדכון יתרה ----
const todayIso = () => new Date(now().getTime() - now().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function openFundSheet(sheet) {
  ui.sheet = { amount: "", note: "", error: "", choose: false, ...sheet };
  ui.notice = null;
  renderBudget();
  renderSheet(true);
}
function openTransfer() {
  const lists = st.data?.lists;
  if (!lists || !st.data.transfers) return;
  openFundSheet({ kind: "transfer", from: accountPlace(lists), to: "", purpose: "", purposeChosen: false, status: STATUS.done, date: todayIso() });
}
function openDone(row) {
  const t = st.data?.transfers?.rows.find((r) => r.row === row);
  if (t) openFundSheet({ kind: "done", row: t });
}
function openBalance(item) {
  const lists = st.data?.lists;
  if (!lists || !st.data.updates) return;
  openFundSheet({ kind: "balance", item: balanceItems(lists).some((p) => p.name === item) ? item : "", date: todayIso() });
}

const options = (list, selected, placeholder) =>
  `<option value="" ${selected ? "" : "selected"} disabled>${placeholder}</option>${list.map((x) => `<option value="${esc(x)}" ${x === selected ? "selected" : ""}>${esc(x)}</option>`).join("")}`;
const dateField = (sh) => field("תאריך", `<input type="date" data-sh="date" min="2000-01-01" max="2100-12-31" value="${esc(sh.date)}">`);
const amountField = (label, sh) => field(label, `<input class="fa-amount" type="text" inputmode="decimal" dir="ltr" autocomplete="off" data-sh="amount" value="${esc(sh.amount)}">`);
const noteField = (sh) => field("הערה", `<input type="text" maxlength="200" autocomplete="off" data-sh="note" value="${esc(sh.note)}">`);
const errorLine = (sh) => (sh.error ? `<div class="field-error" role="alert">${esc(sh.error)}</div>` : "");
const actions = (main, action = "save") =>
  `<div class="fa-sheet-actions"><button type="button" class="btn-primary" data-sh-act="${action}" ${ui.saving ? "disabled" : ""}>${ui.saving ? "שומר…" : main}</button><button type="button" class="icon-edit-btn" data-sh-act="cancel">ביטול</button></div>`;

function transferSheet(sh) {
  const lists = st.data.lists;
  const places = lists.places.map((p) => p.name);
  const statuses = Object.values(STATUS).filter((s) => lists.statuses.includes(s));
  return `<h2>העברת כסף</h2>
    <div class="fa-sheet-two">
      ${field("מ־", `<select data-sh="from">${options(places, sh.from, "בחרו")}</select>`)}
      ${field("אל־", `<select data-sh="to">${options(places, sh.to, "בחרו")}</select>`)}
    </div>
    ${amountField("סכום", sh)}
    <div class="fa-sheet-two">
      ${field("ייעוד", `<select data-sh="purpose">${options(lists.purposes, sh.purpose, "בחרו ייעוד")}</select>`)}
      ${dateField(sh)}
    </div>
    <div class="fa-radios">${statuses.map((s) => radio("status", s, sh.status, esc(s))).join("")}</div>
    ${noteField(sh)}
    <div class="fa-prev">נרשם כתנועה בגיליון. אין מחיקה מהאפליקציה: טעות מתקנים בתנועה הפוכה או בגיליון.</div>
    ${errorLine(sh)}
    ${sh.choose ? actions("להוסיף בכל זאת", "add") : actions("שמירה")}`;
}

function doneSheet(sh) {
  const t = sh.row;
  return `<h2>לסמן כ"בוצע"?</h2>
    <p><bdi>${esc(t.from)}</bdi> ← <bdi>${esc(t.to)}</bdi> · <b>${ils(t.amount)}</b></p>
    <div class="mk-sub">${[dmyOfSerial(t.serial), esc(t.purpose)].filter(Boolean).join(" · ")}</div>
    <div class="fa-prev">בגיליון ישתנה רק תא הסטטוס. אין ביטול מהאפליקציה.</div>
    ${errorLine(sh)}
    ${actions("כן, בוצע")}`;
}

function balanceSheet(sh) {
  const names = balanceItems(st.data.lists).map((p) => p.name);
  const previous = sh.item ? lastBalance(st.data.updates.rows, sh.item) : null;
  return `<h2>עדכון יתרה</h2>
    ${field("פריט", `<select data-sh="item">${options(names, sh.item, "בחרו פריט")}</select>`)}
    ${previous ? `<div class="fa-prev">עדכון אחרון: ${ils(previous.value)} ב-${dmyOfSerial(previous.serial)}</div>` : ""}
    ${amountField("יתרה", sh)}
    ${dateField(sh)}
    ${noteField(sh)}
    ${errorLine(sh)}
    ${actions("שמירה")}`;
}

function saveFundSheet(action) {
  const sh = ui.sheet;
  if (sh.kind === "done") {
    // כבר לא ברשימה המתוכננת (נמחקה או סומנה בינתיים) — הבדיקה מול הגיליון תסרב.
    const expected = findPlanned(st.data.transfers?.rows || [], sh.row) || sh.row;
    return void write(() => client.markTransferDone(expected), "סומן כבוצע.");
  }
  const amount = parseAmount(sh.amount);
  const serial = serialOfIso(sh.date);
  if (sh.kind === "transfer") {
    const transfer = { serial, from: sh.from, to: sh.to, amount, purpose: sh.purpose, status: sh.status, note: sh.note.trim() };
    const bad = transferError(st.data.lists, transfer);
    if (bad) return sheetError(bad);
    return void write(() => client.addTransfer({ transfer, allowDuplicate: action === "add" }), "התנועה נרשמה בגיליון.");
  }
  const update = { serial, item: sh.item, value: amount, note: sh.note.trim() };
  const bad = balanceError(st.data.lists, update);
  if (bad) return sheetError(bad);
  write(() => client.addBalanceUpdate(update), "היתרה נרשמה בגיליון.");
}

const field = (label, html) => `<label class="fa-sheet-field"><span>${label}</span>${html}</label>`;
const radio = (name, value, current, label) => `<label class="fa-radio"><input type="radio" name="${name}" value="${value}" data-sh="${name}" ${current === value ? "checked" : ""}> ${label}</label>`;

function recordSheet(sh) {
  const model = st.model;
  const item = model.byName.get(sh.item);
  const options = [["הכנסות", GROUP.income], ["הוצאות", GROUP.expense], ["הקצאות", GROUP.alloc]].map(([title, group]) => {
    const list = model.items.filter((i) => i.group === group && (isActive(i, sh.mi) || i.name === sh.item));
    return `<optgroup label="${title}">${list.map((i) => `<option value="${esc(i.name)}" ${i.name === sh.item ? "selected" : ""}>${esc(i.name)}</option>`).join("")}</optgroup>`;
  }).join("");
  const fixed = item?.type === TYPE.fixed ? fixedRowFor(model, sh.item, sh.mi) : null;
  const later = item?.type === TYPE.fixed ? model.fixedRows.filter((f) => f.item === sh.item && f.serial > serialOfMonth(sh.mi)).sort((a, b) => a.serial - b.serial)[0] : null;
  const previous = sh.record
    ? `ערך קודם: ${ils(sh.record.amount)}`
    : fixed ? `הסכום הקבוע כרגע: ${ils(fixed.amount)}` : "";
  const existing = recordsOf(model, sh.item, sh.mi);
  const title = sh.record ? "עריכת רשומה" : "הוספת רשומה";
  if (sh.confirmDelete) {
    return `<h2>למחוק את ${esc(sh.record.item)} בחודש ${monthLabel(sh.record.mi)}?</h2>
      <p>הסכום: ${ils(sh.record.amount)}. המחיקה נרשמת ביומן השינויים.</p>
      <div class="fa-sheet-actions"><button type="button" class="btn-primary fa-danger" data-sh-act="delete-yes">מחיקה</button><button type="button" class="icon-edit-btn" data-sh-act="delete-no">ביטול</button></div>`;
  }
  return `<h2>${title}</h2>
    <div class="fa-sheet-two">
      ${field("פריט", `<select data-sh="item">${sh.item ? "" : `<option value="" selected disabled>בחרו פריט</option>`}${options}</select>`)}
      ${field("חודש", `<select data-sh="mi">${monthOptions(model, sh.mi)}</select>`)}
    </div>
    ${field("סכום", `<input class="fa-amount" type="text" inputmode="${item?.group === GROUP.alloc ? "text" : "decimal"}" dir="ltr" autocomplete="off" data-sh="amount" value="${esc(sh.amount)}">`)}
    ${field("הערה", `<input type="text" maxlength="200" autocomplete="off" data-sh="note" value="${esc(sh.note)}">`)}
    ${item?.type === TYPE.fixed ? `<div class="fa-radios">${radio("scope", "month", sh.scope, "רק בחודש הזה")}${radio("scope", "onward", sh.scope, "מהחודש הזה והלאה")}</div>
      ${sh.scope === "onward" && later ? `<div class="mk-sub">יש כבר סכום חדש יותר מ-${monthLabel(later.mi)}, והוא ימשיך לחול ממנו.</div>` : ""}` : ""}
    ${previous ? `<div class="fa-prev">${previous}<br>השינוי נשמר בגיליון ונרשם ביומן השינויים.</div>` : ""}
    ${sh.error ? `<div class="field-error" role="alert">${esc(sh.error)}</div>` : ""}
    ${sh.choose && existing.length
      ? `<div class="fa-alert">כבר יש ${existing.length === 1 ? `רשומה לפריט הזה בחודש הזה: ${ils(existing[0].amount)}` : `${existing.length} רשומות לפריט הזה בחודש הזה`}.</div>
         <div class="fa-sheet-actions">${existing.length === 1 && !sh.record ? `<button type="button" class="btn-primary" data-sh-act="replace">להחליף את הקיים</button>` : ""}<button type="button" class="${existing.length === 1 && !sh.record ? "icon-edit-btn" : "btn-primary"}" data-sh-act="add">להוסיף לו</button><button type="button" class="icon-edit-btn" data-sh-act="cancel">ביטול</button></div>`
      : `<div class="fa-sheet-actions"><button type="button" class="btn-primary" data-sh-act="save" ${ui.saving ? "disabled" : ""}>${ui.saving ? "שומר…" : "שמירה"}</button><button type="button" class="icon-edit-btn" data-sh-act="cancel">ביטול</button></div>`}
    ${sh.record ? `<button type="button" class="fa-delete" data-sh-act="delete">מחיקת הרשומה</button>` : ""}`;
}

function extraSheet(sh) {
  const labels = st.data.places.labels?.list || [];
  const list = sh.label && !labels.includes(sh.label) ? [sh.label, ...labels] : labels;
  if (sh.confirmDelete) {
    return `<h2>למחוק את ${esc(sh.row.label)} מ-${esc(dmyOfSerial(sh.row.serial))}?</h2>
      <p>הסכום: ${ils(sh.row.amount)}. המחיקה נרשמת ביומן השינויים.</p>
      <div class="fa-sheet-actions"><button type="button" class="btn-primary fa-danger" data-sh-act="delete-yes">מחיקה</button><button type="button" class="icon-edit-btn" data-sh-act="delete-no">ביטול</button></div>`;
  }
  return `<h2>${sh.row ? "עריכת" : "הוספת"} הכנסה או הוצאה נוספת</h2>
    <div class="fa-radios">${radio("type", EXTRA_KIND.expense, sh.type, "הוצאה")}${radio("type", EXTRA_KIND.income, sh.type, "הכנסה")}</div>
    ${sh.type === EXTRA_KIND.expense ? `<div class="mk-sub">הוצאה ששולמה בכרטיס אשראי כבר נספרת בכרטיס — לא רושמים אותה כאן.</div>` : ""}
    <div class="fa-sheet-two">
      ${field("תאריך", `<input type="date" data-sh="date" min="2000-01-01" max="2100-12-31" value="${esc(sh.date)}">`)}
      ${field("תווית", `<select data-sh="label"><option value="" ${!sh.label && !sh.newLabel ? "selected" : ""} disabled>בחרו תווית</option>${list.map((l) => `<option value="${esc(l)}" ${!sh.newLabel && l === sh.label ? "selected" : ""}>${esc(l)}</option>`).join("")}<option value="__new" ${sh.newLabel ? "selected" : ""}>תווית חדשה…</option></select>`)}
    </div>
    ${sh.newLabel ? field("שם התווית החדשה", `<input type="text" maxlength="40" autocomplete="off" data-sh="labelText" value="${esc(sh.labelText)}">`) : ""}
    ${field("סכום", `<input class="fa-amount" type="text" inputmode="decimal" dir="ltr" autocomplete="off" data-sh="amount" value="${esc(sh.amount)}">`)}
    ${field("הערה", `<input type="text" maxlength="200" autocomplete="off" data-sh="note" value="${esc(sh.note)}">`)}
    ${sh.error ? `<div class="field-error" role="alert">${esc(sh.error)}</div>` : ""}
    <div class="fa-sheet-actions"><button type="button" class="btn-primary" data-sh-act="save" ${ui.saving ? "disabled" : ""}>${ui.saving ? "שומר…" : "שמירה"}</button><button type="button" class="icon-edit-btn" data-sh-act="cancel">ביטול</button></div>
    ${sh.row ? `<button type="button" class="fa-delete" data-sh-act="delete">מחיקה</button>` : ""}`;
}

function renderSheet(opening = false) {
  const host = document.getElementById("financeSheet");
  if (!host) return;
  const sh = ui.sheet;
  // לרשומות ולנוספות צריך את המודל; לקופות מספיקות הלשוניות שלהן.
  const ready = !sh ? false : sh.kind === "record" || sh.kind === "extra" ? !!st.model : !!st.data?.lists;
  if (!ready || !canSeeBudget()) { host.hidden = true; host.innerHTML = ""; return; }
  const views = { record: recordSheet, extra: extraSheet, transfer: transferSheet, done: doneSheet, balance: balanceSheet };
  host.innerHTML = `<div class="fa-sheet" role="dialog" aria-modal="true" aria-label="עריכה" tabindex="-1">${views[sh.kind](sh)}</div>`;
  host.hidden = false;
  host.onclick = onSheetClick;
  host.oninput = onSheetInput;
  host.onchange = onSheetChange;
  host.onkeydown = (e) => { if (e.key === "Escape") closeSheet(); };
  if (opening) host.firstElementChild.focus();
}
function onSheetInput(e) {
  const key = e.target.dataset.sh;
  if (key === "amount" || key === "note" || key === "labelText") ui.sheet[key] = e.target.value;
}
// שדות שמשנים את מבנה החלון מרנדרים אותו מחדש.
function onSheetChange(e) {
  const key = e.target.dataset.sh, v = e.target.value, sh = ui.sheet;
  if (!key || key === "amount" || key === "note" || key === "labelText") return;
  if (key === "mi") sh.mi = Number(v);
  else if (key === "label") { sh.newLabel = v === "__new"; sh.label = sh.newLabel ? "" : v; }
  else sh[key] = v;
  if (sh.kind === "transfer") {
    // ייעוד ברירת מחדל לפי הקופה שנבחרה, עד שבוחרים ידנית.
    if (key === "purpose") sh.purposeChosen = true;
    else if ((key === "to" || key === "from") && !sh.purposeChosen) {
      const lists = st.data.lists;
      const fund = [sh.to, sh.from].find((n) => n && isFundPlace(lists, n));
      const guess = fund ? fundPurpose(fund, lists.purposes, st.data.transfers?.rows || []) : "";
      sh.purpose = lists.purposes.includes(guess) ? guess : "";
    }
  }
  sh.choose = false;
  sh.error = "";
  if (key !== "date") renderSheet();
}
function onSheetClick(e) {
  if (e.target === e.currentTarget) return closeSheet();
  const action = e.target.closest("[data-sh-act]")?.dataset.shAct;
  const sh = ui.sheet;
  if (!action || !sh) return;
  if (action === "cancel") return closeSheet();
  if (action === "delete" || action === "delete-no") { sh.confirmDelete = action === "delete"; return renderSheet(); }
  if (ui.saving) return;
  if (action === "delete-yes") return void write(sh.kind === "record" ? () => client.deleteRecord(sh.record.id, seen(sh.record)) : () => client.deleteExtra(sh.row), "נמחק מהגיליון.");
  if (sh.kind === "record") saveRecordSheet(action);
  else if (sh.kind === "extra") saveExtraSheet();
  else saveFundSheet(action);
}

function sheetError(text) {
  ui.sheet.error = text;
  renderSheet();
}

function saveRecordSheet(action) {
  const sh = ui.sheet, model = st.model;
  const item = model.byName.get(sh.item);
  if (!item) return sheetError("צריך לבחור פריט");
  const amount = parseAmount(sh.amount);
  const bad = amountError(amount, item.group) || noteError(sh.note);
  if (bad) return sheetError(bad);
  const next = { mi: sh.mi, item: sh.item, amount, note: sh.note.trim() };
  const existing = recordsOf(model, sh.item, sh.mi);
  const update = (record, allowExisting) => ({ type: "update", id: record.id, expected: seen(record), next, allowExisting });

  if (sh.scope === "onward" && item.type === TYPE.fixed) {
    const current = fixedRowFor(model, sh.item, sh.mi);
    const target = sh.record || (existing.length === 1 ? existing[0] : null); // רשומה בחודש הזה גוברת על הקבוע — מעדכנים גם אותה
    if (sh.record && (sh.record.mi !== sh.mi || sh.record.item !== sh.item) && existing.length) return sheetError("בחודש הזה כבר יש רשומה לפריט. ערכו אותה במסך החודש.");
    return void write(async () => {
      const res = await client.setFixed({ item: sh.item, mi: sh.mi, amount, note: next.note, expected: current ? current.amount : null });
      if (res.status !== "ok" || !target) return res;
      const rec = await client.saveRecords([update(target, false)]);
      return rec.status === "ok" ? { ...res, unchanged: res.unchanged && rec.unchanged, logFailed: res.logFailed || rec.logFailed } : { ...rec, fixedSaved: true };
    }, existing.length > 1 ? "הסכום הקבוע נשמר. בחודש הזה יש כמה רשומות, והן גוברות עליו." : "הסכום הקבוע נשמר.");
  }

  const moved = sh.record && (sh.record.mi !== sh.mi || sh.record.item !== sh.item);
  const clash = existing.length && (!sh.record || moved);
  if (clash && action !== "add" && action !== "replace") { sh.choose = true; sh.error = ""; return renderSheet(); }
  if (sh.record) return void write(() => client.saveRecords([update(sh.record, clash)]));
  if (action === "replace") return void write(() => client.saveRecords([update(existing[0], false)]));
  write(() => client.saveRecords([{ type: "add", ...next, allowExisting: action === "add" }]));
}

function saveExtraSheet() {
  const sh = ui.sheet;
  const serial = serialOfIso(sh.date);
  if (serial === null) return sheetError("תאריך לא תקין");
  const amount = parseAmount(sh.amount);
  const labels = st.data.places.labels?.list || [];
  const label = sh.newLabel ? sh.labelText.trim() : sh.label;
  const bad = amountError(amount, null) || noteError(sh.note) || (sh.newLabel ? labelError(label, labels) : label ? null : "צריך לבחור תווית");
  if (bad) return sheetError(bad);
  write(() => client.saveExtra({ entry: { serial, type: sh.type, label, amount, note: sh.note.trim() }, newLabel: sh.newLabel, expected: sh.row }));
}

async function write(op, successText) {
  if (ui.saving) return;
  const mine = session;
  ui.saving = true;
  ui.sheet.error = "";
  const pending = op(); // לפני רינדור — חלון ההרשאה של Google חייב להיפתח מתוך הלחיצה
  renderSheet();
  const res = await pending;
  if (mine !== session) return;
  ui.saving = false;
  if (res.status === "ok") {
    ui.sheet = null;
    const uncounted = res.uncounted?.length ? ` ⚠️ הגיליון עוד לא סופר את התנועה הזו: היתרה לא השתנתה ב${res.uncounted.join(", ")}.` : "";
    ui.notice = { text: okText(res, successText) + uncounted, err: res.logFailed || !!uncounted };
    renderSheet();
    renderBudget();
    return load();
  }
  // לא ברור אם נשמר: סוגרים ומציגים את מה שיש בגיליון, כדי שלא יישמר פעמיים.
  if (res.status === "unknown") {
    ui.sheet = null;
    ui.notice = { text: message(res), err: true };
    renderSheet();
    renderBudget();
    return load();
  }
  // נכשל: החלון נשאר פתוח עם ההסבר. אם הגיליון השתנה — טוענים מחדש, והשמירה הבאה תיבדק מול הערך החדש.
  ui.sheet.confirmDelete = false;
  if (["conflict", "exists", "notFound"].includes(res.status) || ui.sheet.newLabel || res.fixedSaved) {
    await load();
    if (mine !== session || !ui.sheet) return; // נוקה בינתיים
    const sh = ui.sheet;
    if ((sh.kind === "record" || sh.kind === "extra") && !st.model) return;
    if (sh.kind === "done") {
      ui.sheet = null;
      ui.notice = { text: "התנועה השתנתה בגיליון, או שכבר סומנה — לא כתבתי.", err: true };
      renderSheet();
      return renderBudget();
    }
    if (sh.kind === "record" && sh.record) {
      const fresh = st.model.records.find((r) => r.id === sh.record.id) || null;
      const changed = !fresh || fresh.amount !== sh.record.amount || fresh.note !== sh.record.note || fresh.mi !== sh.record.mi || fresh.item !== sh.record.item;
      sh.record = fresh;
      if (fresh && changed) return sheetError(`הערך בגיליון השתנה בינתיים ל-${fresh.amount}. לא כתבתי — לחצו שמירה שוב כדי להחליף אותו.`);
    }
    if (sh.kind === "extra" && sh.row && res.status === "conflict") {
      ui.sheet = null;
      ui.notice = { text: "השורה השתנתה בגיליון — לא כתבתי. פתחו אותה מחדש.", err: true };
      renderSheet();
      return renderBudget();
    }
    // התווית כבר נוספה לרשימה לפני הכשל — בניסיון הבא היא תיבחר כקיימת.
    if (sh.kind === "extra" && sh.newLabel && st.data.places.labels?.list.includes(sh.labelText.trim())) { sh.label = sh.labelText.trim(); sh.newLabel = false; }
    if (res.status === "exists") sh.choose = true;
    return sheetError(message(res));
  }
  sheetError(message(res));
}
