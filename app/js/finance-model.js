// Family OS — מסך הכספים (Family_OS_Finance_App_Brief.md): קריאת הגיליון וחוקי החישוב. פונקציות טהורות: בלי DOM, רשת או אחסון.
// לשוניות ועמודות מזוהות לפי שם הכותרת, לא לפי מיקום. כותרת חסרה = null לאותו חלק ("המבנה של הגיליון השתנה"), בלי כתיבה.
// שום ערך אמיתי לא מוטבע כאן (הריפו ציבורי): רק מילות מבנה. שמות פריטים, כרטיסים וסכומים מגיעים מהגיליון.
// חוקי החישוב זהים לנוסחה של לשונית "מבט שנתי".

export { isMarketUser as isBudgetUser } from "./market-parse.js";

export const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

export const TABS = {
  items: { title: "פריטים", range: "A1:Z500" },
  records: { title: "רשומות חודשיות", range: "A1:Z20000" },
  extra: { title: "הכנסות והוצאות נוספות", range: "A4:Z5000" }, // כותרות בשורה 4
  places: { title: "מקומות וייעודים", range: "A1:Z80" },
  log: { title: "יומן שינויים", range: "A1:Z1" },
  yearView: { title: "מבט שנתי", range: "A1:O200" },
};
export const EXTRA_HEADER_ROW = 4;
export const PLACES_LAST_ROW = 60; // הנוסחה של "מבט שנתי" קוראת את טבלת הסכומים הקבועים עד כאן
export const rangeOf = (tab, a1 = tab.range) => `'${tab.title}'!${a1}`;

export const GROUP = { income: "הכנסה", expense: "הוצאה", alloc: "הקצאה" };
export const TYPE = { salary: "משכורת", fixed: "קבוע", card: "אשראי", other: "אחר", alloc: "הקצאה" };
export const EXTRA_KIND = { income: "הכנסה", expense: "הוצאה" };
export const OTHER_ITEM = { income: "הכנסה אחרת", expense: "הוצאה אחרת" }; // מקבלים גם את סכומי הנוספות של החודש
export const APP_SOURCE = "אפליקציה";
export const NOTE_MAX = 200;
export const LABEL_MAX = 40;
export const AMOUNT_MAX = 10_000_000;

const norm = (v) => String(v ?? "").replace(/[״“”]/g, '"').replace(/\s+/g, " ").trim();
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v) => String(v ?? "").trim();
export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// ---- חודשים ותאריכים. חודש = מספר רץ (שנה*12+חודש) כדי שהשוואות וטווחים יהיו פשוטים ----
export const monthIndex = (year, month0) => year * 12 + month0;
export const yearOf = (mi) => Math.floor(mi / 12);
export const monthOf = (mi) => mi - yearOf(mi) * 12;
export const monthLabel = (mi) => `${MONTHS[monthOf(mi)]} ${yearOf(mi)}`;
const dateOfSerial = (serial) => new Date(Math.round((serial - 25569) * 86400000));
export const serialOfDate = (y, m0, d) => Date.UTC(y, m0, d) / 86400000 + 25569;
export const serialOfMonth = (mi) => serialOfDate(yearOf(mi), monthOf(mi), 1);
export function monthOfSerial(serial) {
  if (num(serial) === null) return null;
  const d = dateOfSerial(serial);
  return monthIndex(d.getUTCFullYear(), d.getUTCMonth());
}
// חודש של רשומה: רק ה-1 לחודש (כמו ההשוואה בנוסחה של הגיליון).
export const recordMonth = (serial) => (num(serial) !== null && Number.isInteger(serial) && dateOfSerial(serial).getUTCDate() === 1 ? monthOfSerial(serial) : null);
export function isoOfSerial(serial) {
  return num(serial) === null ? "" : dateOfSerial(serial).toISOString().slice(0, 10);
}
export function serialOfIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
  if (!m) return null;
  const y = +m[1], mo = +m[2] - 1, d = +m[3];
  if (y < 2000 || y > 2100) return null;
  const serial = serialOfDate(y, mo, d);
  return isoOfSerial(serial) === iso ? serial : null;
}
export const dmyOfSerial = (serial) => (num(serial) === null ? "" : isoOfSerial(serial).split("-").reverse().join("/"));

// "פעיל מחודש/עד": תא תאריך; גם טקסט MM/YYYY.
function monthCell(v) {
  if (num(v) !== null) return monthOfSerial(v);
  const m = /^(\d{1,2})\/(\d{4})$/.exec(text(v));
  return m && +m[1] >= 1 && +m[1] <= 12 ? monthIndex(+m[2], +m[1] - 1) : null;
}

// זמן ל"יומן שינויים" — מספר סריאלי באזור הזמן של הגיליון (כמו שהגיליון עצמו כותב).
export function sheetSerialNow(date, timeZone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(date);
  } catch (_) {
    return sheetSerialNow(date, "Asia/Jerusalem");
  }
  const p = Object.fromEntries(parts.map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 86400000 + 25569;
}

export function colLetter(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// ---- פרסור ----
function columns(header, names) {
  const h = (header || []).map(norm);
  const cols = {};
  for (const [key, name] of Object.entries(names)) {
    const i = h.indexOf(norm(name));
    if (i < 0) return null;
    cols[key] = i;
  }
  return cols;
}
const blank = (row) => !row || row.every((c) => c === "" || c == null);

const ITEM_COLS = { name: "פריט", group: "קבוצה", type: "סוג", owner: "בעלים", card: "כרטיס", from: "פעיל מחודש", to: "פעיל עד חודש", order: "סדר", note: "הערה" };
export function parseItems(values) {
  const cols = values && columns(values[0], ITEM_COLS);
  if (!cols) return null;
  return values.slice(1).filter((r) => text(r[cols.name])).map((r) => ({
    name: text(r[cols.name]),
    group: text(r[cols.group]),
    type: text(r[cols.type]),
    owner: text(r[cols.owner]),
    card: text(r[cols.card]),
    from: monthCell(r[cols.from]),
    to: monthCell(r[cols.to]),
    order: num(Number(r[cols.order])) ?? 0,
    note: text(r[cols.note]),
  }));
}

const RECORD_COLS = { month: "חודש", item: "פריט", amount: "סכום", note: "הערה", source: "מקור", id: "מזהה" };
export function parseRecords(values) {
  const cols = values && columns(values[0], RECORD_COLS);
  if (!cols) return null;
  const rows = [];
  values.slice(1).forEach((r, i) => {
    if (blank(r)) return;
    rows.push({
      row: i + 2,
      mi: recordMonth(r[cols.month]),
      item: text(r[cols.item]),
      amount: num(r[cols.amount]),
      note: text(r[cols.note]),
      source: text(r[cols.source]),
      id: text(r[cols.id]),
    });
  });
  return { cols, rows };
}

const EXTRA_COLS = { date: "תאריך", type: "סוג", label: "תווית", amount: "סכום", note: "הערה", by: "נרשם ב" };
export function parseExtra(values) {
  const cols = values && columns(values[0], EXTRA_COLS);
  if (!cols) return null;
  const rows = [];
  values.slice(1).forEach((r, i) => {
    if (blank(r)) return;
    const serial = num(r[cols.date]); // כמו הנוסחה: רק תא תאריך אמיתי נספר
    rows.push({
      row: EXTRA_HEADER_ROW + 1 + i,
      serial,
      mi: serial === null ? null : monthOfSerial(serial),
      type: text(r[cols.type]),
      label: text(r[cols.label]),
      amount: num(r[cols.amount]),
      note: text(r[cols.note]),
    });
  });
  return { cols, rows };
}

export const LABELS_HEADER = "תוויות להכנסות והוצאות נוספות";
const FIXED_HEADERS = ["פריט", "סכום", "בתוקף מחודש", "הערה"];
export function parsePlaces(values) {
  const out = { fixed: null, labels: null };
  if (!values) return out;
  const cell = (r, c) => (values[r] ? values[r][c] : "");
  for (let r = 0; r < values.length; r++) {
    const header = (values[r] || []).map(norm);
    if (!out.fixed) {
      const c = header.findIndex((_, i) => FIXED_HEADERS.every((h, k) => header[i + k] === h));
      if (c >= 0) {
        const rows = [];
        for (let i = r + 1; i < PLACES_LAST_ROW; i++) {
          const item = text(cell(i, c)), amount = num(cell(i, c + 1)), serial = num(cell(i, c + 2)), note = text(cell(i, c + 3));
          const empty = [0, 1, 2, 3].every((k) => text(cell(i, c + k)) === "");
          rows.push({ row: i + 1, item, amount, serial, mi: serial === null ? null : monthOfSerial(serial), note, empty });
        }
        out.fixed = { col: c, headerRow: r + 1, rows };
      }
    }
    if (!out.labels) {
      const c = header.indexOf(LABELS_HEADER);
      if (c >= 0) {
        const rows = [];
        for (let i = r + 1; i < PLACES_LAST_ROW; i++) rows.push({ row: i + 1, label: text(cell(i, c)) });
        out.labels = { col: c, headerRow: r + 1, rows, list: rows.map((x) => x.label).filter(Boolean) };
      }
    }
  }
  return out;
}

const LOG_COLS = { time: "זמן", action: "פעולה", sheet: "גיליון", cell: "תא", item: "פריט", month: "חודש", before: "ערך קודם", after: "ערך חדש" };
export function parseLog(values) {
  const cols = values && columns(values[0], LOG_COLS);
  return cols ? { cols } : null;
}

// ---- המודל ----
// parsed = { items, records, extra, places } — תוצאות הפרסורים למעלה (כל אחד יכול להיות null).
export function buildModel(parsed) {
  const items = parsed.items || [];
  const byName = new Map(items.map((i) => [i.name, i]));
  const byKey = new Map();
  const entered = new Set(); // חודש מוזן = יש בו לפחות רשומה אחת של פריט אשראי
  const years = new Set();
  let badRows = 0;
  for (const r of parsed.records?.rows || []) {
    if (r.mi === null || !r.item) { badRows++; continue; }
    const key = `${r.mi}|${r.item}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(r);
    years.add(yearOf(r.mi));
    if (byName.get(r.item)?.type === TYPE.card) entered.add(r.mi);
  }
  const extraSums = new Map();
  for (const x of parsed.extra?.rows || []) {
    const name = x.type === EXTRA_KIND.income ? OTHER_ITEM.income : x.type === EXTRA_KIND.expense ? OTHER_ITEM.expense : null;
    if (x.mi === null || !name) { badRows++; continue; }
    const key = `${x.mi}|${name}`;
    extraSums.set(key, (extraSums.get(key) || 0) + (x.amount || 0));
    years.add(yearOf(x.mi));
  }
  return {
    items, byName, byKey, entered, extraSums, badRows,
    fixedRows: parsed.places?.fixed?.rows || [],
    records: parsed.records?.rows || [],
    extras: parsed.extra?.rows || [],
    years: [...years].sort((a, b) => a - b),
  };
}

export const recordsOf = (model, item, mi) => model.byKey.get(`${mi}|${item}`) || [];

// הסכום הקבוע התקף לחודש: התאריך המאוחר ביותר שאינו אחרי החודש; בתיקו — השורה הראשונה (כמו SORT בגיליון).
export function fixedRowFor(model, item, mi) {
  const limit = serialOfMonth(mi);
  let best = null;
  for (const f of model.fixedRows) {
    if (f.item !== item || f.serial === null || f.serial > limit) continue;
    if (!best || f.serial > best.serial) best = f;
  }
  return best;
}

// ערך פריט בחודש. opts.drafts (Map פריט->סכום|null) מחליף את סכום הרשומות (מאזן חי בהזנה); opts.assumeEntered כולל קבועים מראש.
export function cell(model, item, mi, opts = {}) {
  const records = recordsOf(model, item.name, mi);
  const draft = opts.drafts?.has(item.name) ? opts.drafts.get(item.name) : undefined;
  const count = draft === undefined ? records.length : draft === null ? 0 : 1;
  const base = draft === undefined ? records.reduce((s, r) => s + (r.amount || 0), 0) : draft || 0;
  const entered = opts.assumeEntered || model.entered.has(mi);
  const fixed = count === 0 && item.type === TYPE.fixed && entered ? fixedRowFor(model, item.name, mi) : null;
  const extra = model.extraSums.get(`${mi}|${item.name}`) || 0;
  return {
    value: round2(base + (fixed ? fixed.amount || 0 : 0) + extra),
    records, count, extra,
    fixed: !!fixed,
    has: count > 0 || !!fixed || extra !== 0,
  };
}

export const isActive = (item, mi) => (item.from === null || item.from <= mi) && (item.to === null || item.to >= mi);

// הפריטים שמוצגים בשנה: שיש להם נתונים בשנה, ובשנה הנוכחית ואילך גם כל פריט פעיל.
export function shownItems(model, group, year, currentYear) {
  const first = monthIndex(year, 0), last = monthIndex(year, 11);
  return model.items
    .filter((it) => it.group === group)
    .filter((it) => {
      let n = 0;
      for (let mi = first; mi <= last; mi++) n += recordsOf(model, it.name, mi).length + (model.extraSums.get(`${mi}|${it.name}`) || 0);
      const active = (it.from === null || it.from <= last) && (it.to === null || it.to >= first);
      return n !== 0 || (active && year >= currentYear);
    })
    .sort((a, b) => a.order - b.order);
}

export const percentLeft = (income, left) => (income > 0 ? left / income : null);

export function monthSummary(model, mi, currentYear, opts = {}) {
  const year = yearOf(mi);
  const rowsOfGroup = (group) => {
    let list = shownItems(model, group, year, currentYear);
    // בהזנה: גם פריט פעיל שעוד אין לו נתונים בשנה (למשל בתחילת שנה שעברה), ופריט עם טיוטה.
    if (opts.drafts) {
      const extra = model.items.filter((it) => it.group === group && opts.drafts.has(it.name) && !list.includes(it));
      list = [...list, ...extra];
    }
    return list.map((item) => ({ item, ...cell(model, item, mi, opts) }));
  };
  const income = rowsOfGroup(GROUP.income), expense = rowsOfGroup(GROUP.expense), alloc = rowsOfGroup(GROUP.alloc);
  const sum = (rows) => round2(rows.reduce((s, r) => s + r.value, 0));
  const cardRows = expense.filter((r) => r.item.type === TYPE.card);
  const owners = new Map();
  for (const r of cardRows) {
    if (!r.has) continue;
    const key = r.item.owner || "";
    if (!owners.has(key)) owners.set(key, { owner: key, total: 0, rows: [] });
    const o = owners.get(key);
    o.total = round2(o.total + r.value);
    o.rows.push(r);
  }
  const totalIncome = sum(income), totalExpenses = sum(expense), allocated = sum(alloc);
  const left = round2(totalIncome - totalExpenses);
  return {
    mi,
    entered: model.entered.has(mi),
    hasData: [...income, ...expense, ...alloc].some((r) => r.count > 0 || r.extra !== 0),
    income: totalIncome, expenses: totalExpenses, cards: sum(cardRows), left,
    allocated, toAllocate: round2(left - allocated),
    percent: percentLeft(totalIncome, left),
    owners: [...owners.values()],
    rows: { income, expense, alloc },
  };
}

// ממוצע "נשאר" של החודשים המוזנים שקדמו לחודש (עד 12 אחרונים).
export function previousAverage(model, mi, currentYear, count = 12) {
  const months = [...model.entered].filter((m) => m < mi).sort((a, b) => b - a).slice(0, count);
  if (!months.length) return null;
  return { average: round2(months.reduce((s, m) => s + monthSummary(model, m, currentYear).left, 0) / months.length), months: months.length };
}

// כרטיס גבוה ביותר מ-25% מהממוצע שלו (לפי עד 12 חודשים מוזנים קודמים שבהם היה לו סכום; צריך לפחות 3).
export const CARD_ALERT_OVER = 0.25;
export function cardAlerts(model, mi) {
  const prev = [...model.entered].filter((m) => m < mi).sort((a, b) => b - a).slice(0, 12);
  const out = [];
  for (const item of model.items.filter((i) => i.type === TYPE.card)) {
    const now = cell(model, item, mi);
    if (!now.count || now.value <= 0) continue;
    const history = prev.map((m) => cell(model, item, m)).filter((c) => c.count && c.value > 0).map((c) => c.value);
    if (history.length < 3) continue;
    const average = history.reduce((s, v) => s + v, 0) / history.length;
    if (now.value > average * (1 + CARD_ALERT_OVER)) out.push({ item, value: now.value, over: now.value / average - 1 });
  }
  return out;
}

export function lastMonths(model, mi, currentYear, count = 12) {
  return Array.from({ length: count }, (_, k) => {
    const m = mi - (count - 1 - k);
    const s = monthSummary(model, m, currentYear);
    return { mi: m, income: s.income, expenses: s.expenses, hasData: s.hasData };
  });
}

// ---- שנים ----
export const CATEGORY = { housing: "דיור", fixed: "קבועים אחרים", other: "נוספות ואחרות" };
const HOUSING = /שכר דירה|שכירות|משכנתא|דיור/;
export function categoryOf(item) {
  if (item.type === TYPE.card) return `אשראי ${item.owner}`.trim();
  if (HOUSING.test(item.name)) return CATEGORY.housing;
  return item.type === TYPE.fixed ? CATEGORY.fixed : CATEGORY.other;
}

// months = 12 סיכומים; totals על כל השנה (או רק על onlyMonths).
export function yearSummary(model, year, currentYear) {
  const months = Array.from({ length: 12 }, (_, m) => monthSummary(model, monthIndex(year, m), currentYear));
  const categories = new Map();
  months.forEach((s, m) => s.rows.expense.forEach((r) => {
    const name = categoryOf(r.item);
    if (!categories.has(name)) categories.set(name, { name, isCard: r.item.type === TYPE.card, owner: r.item.owner, months: Array(12).fill(0), total: 0 });
    const c = categories.get(name);
    c.months[m] = round2(c.months[m] + r.value);
    c.total = round2(c.total + r.value);
  }));
  const rank = (c) => (c.isCard ? 0 : c.name === CATEGORY.housing ? 1 : c.name === CATEGORY.fixed ? 2 : 3);
  return {
    year, months,
    ...totalsOf(months),
    categories: [...categories.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "he")),
  };
}

export function totalsOf(months) {
  const sum = (k) => round2(months.reduce((s, x) => s + x[k], 0));
  const income = sum("income"), expenses = sum("expenses"), allocated = sum("allocated");
  const left = round2(income - expenses);
  return { income, expenses, cards: sum("cards"), left, allocated, percent: percentLeft(income, left) };
}

// השוואה לשנה הקודמת — על אותם חודשים בדיוק (החודשים המוזנים בשנה הנבחרת), כדי ששנה חלקית לא תושווה לשנה מלאה.
export function yearComparison(model, summary, currentYear) {
  const which = summary.months.map((s, m) => (s.entered ? m : -1)).filter((m) => m >= 0);
  const prevYear = summary.year - 1;
  if (!which.length || !model.years.includes(prevYear)) return null;
  const prev = yearSummary(model, prevYear, currentYear);
  return { months: which.length, current: totalsOf(which.map((m) => summary.months[m])), previous: totalsOf(which.map((m) => prev.months[m])) };
}

// ---- בדיקת התאמה מול "מבט שנתי" ----
const TOTAL_ROWS = {
  'סה"כ הכנסות': (s) => s.income,
  'סה"כ אשראי': (s) => s.cards,
  'סה"כ הוצאות': (s) => s.expenses,
  "הפרש הכנסות פחות הוצאות": (s) => s.left,
  'סה"כ הקצאות': (s) => s.allocated,
};
const SECTION_ROWS = new Set(["הכנסות", "הוצאות", "הקצאות מהיתרה (תכנון)", "אחוז שנשאר מההכנסה", "חודש מוזן (יש בו כרטיס)"]);

export function parseYearView(values) {
  if (!values) return null;
  const year = Number(values.find((r) => norm(r && r[0]) === "שנה")?.[1]);
  const headerIdx = values.findIndex((r) => norm(r && r[0]) === "סעיף");
  if (!year || headerIdx < 0) return null;
  const header = values[headerIdx].map(norm);
  const monthCols = MONTHS.map((m) => header.indexOf(m));
  const totalCol = header.indexOf('סה"כ');
  if (monthCols.some((i) => i < 0) || totalCol < 0) return null;
  const rows = [];
  for (const r of values.slice(headerIdx + 1)) {
    const label = norm(r && r[0]);
    if (!label) continue;
    rows.push({ label, months: monthCols.map((i) => r[i] ?? ""), total: r[totalCol] ?? "" });
  }
  return { year, rows };
}

// מחזיר את כל התאים שבהם החישוב כאן שונה מהגיליון (וגם שורות שחסרות באחד הצדדים).
export function compareWithYearView(model, view, currentYear) {
  const summary = yearSummary(model, view.year, currentYear);
  const diffs = [];
  let checked = 0;
  const same = (a, b) => Math.abs(a - b) < 0.005;
  const check = (label, pick) => {
    const row = view.rows.find((r) => r.label === norm(label));
    if (!row) { diffs.push({ label, month: null, sheet: "חסרה", app: "קיימת" }); return; }
    summary.months.forEach((s, m) => {
      const app = pick(s, m), sheet = num(row.months[m]) ?? 0;
      checked++;
      if (!same(app, sheet)) diffs.push({ label, month: m, sheet, app });
    });
    const app = round2(summary.months.reduce((a, s, m) => a + pick(s, m), 0)), sheet = num(row.total) ?? 0;
    checked++;
    if (!same(app, sheet)) diffs.push({ label, month: "total", sheet, app });
  };
  const names = new Set();
  for (const key of ["income", "expense", "alloc"]) {
    summary.months[0].rows[key].forEach((r, i) => {
      names.add(norm(r.item.name));
      check(r.item.name, (s) => s.rows[key][i].value);
    });
  }
  for (const [label, pick] of Object.entries(TOTAL_ROWS)) check(label, pick);
  for (const r of view.rows) {
    if (!names.has(r.label) && !SECTION_ROWS.has(r.label) && !(r.label in TOTAL_ROWS)) diffs.push({ label: r.label, month: null, sheet: "קיימת", app: "חסרה" });
  }
  const marks = view.rows.find((r) => r.label === "חודש מוזן (יש בו כרטיס)");
  if (marks) summary.months.forEach((s, m) => {
    checked++;
    if (s.entered !== (norm(marks.months[m]) !== "")) diffs.push({ label: marks.label, month: m, sheet: marks.months[m], app: s.entered });
  });
  return { year: view.year, checked, diffs };
}

// ---- בדיקות קלט ----
export function parseAmount(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? round2(raw) : null;
  const s = String(raw ?? "").replace(/[₪,\s‎‏]/g, "").replace(/−/g, "-");
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
  return round2(Number(s));
}
export function amountError(amount, group) {
  if (amount === null || !Number.isFinite(amount) || Math.abs(amount) > AMOUNT_MAX) return "סכום לא תקין";
  if (amount < 0 && group !== GROUP.alloc) return "סכום שלילי מותר רק בהקצאות";
  return null;
}
export const noteError = (note) => (String(note ?? "").length > NOTE_MAX ? `הערה עד ${NOTE_MAX} תווים` : null);
export const validMonth = (mi) => Number.isInteger(mi) && yearOf(mi) >= 2000 && yearOf(mi) <= 2100;
export function labelError(label, existing) {
  const s = text(label);
  if (!s) return "צריך תווית";
  if (s.length > LABEL_MAX) return `תווית עד ${LABEL_MAX} תווים`;
  if (/^[=+\-@]/.test(s)) return "תווית לא יכולה להתחיל ב- = + - @";
  if ((existing || []).some((x) => norm(x).toLowerCase() === norm(s).toLowerCase())) return "התווית כבר קיימת";
  return null;
}

// ---- כתובת הדשבורד המלא ----
// רק Web App של Apps Script (/exec), אפשר עם /u/N/ של חשבון. כל דבר אחר (javascript:, http, דומיין אחר, /dev) נדחה.
export const isDashboardUrl = (url) => /^https:\/\/script\.google\.com(\/u\/\d+)?\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(url ?? ""));
