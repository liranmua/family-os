// Family OS — פענוח גיליון התקציב המשפחתי (Family_OS_Budget_Tab_Brief.md). פונקציות טהורות: בלי DOM, רשת או אחסון.
// הפרסור לפי מבנה (כותרות "סעיף"/"קטגוריה", שמות חודשים, "סה״כ", "הפרש") ולא לפי מספרי שורות — שורות זזות ובשנים שונות המבנה שונה.
// שום ערך אמיתי לא מוטבע כאן (הריפו ציבורי): רק מילות מבנה. כל שמות השורות מגיעים מהגיליון.

export { isMarketUser as isBudgetUser } from "./market-parse.js";

export const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
export const EXTRA_TAB = "הכנסות והוצאות נוספות";
export const YEAR_RANGE = "A1:O80";
export const EXTRA_RANGE = "A4:F2000";
export const rangeFor = (title, range) => `'${title}'!${range}`;

const norm = (v) => String(v ?? "").replace(/[״“”]/g, '"').replace(/\s+/g, " ").trim();
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

const TOTAL = 'סה"כ';
const isHeaderRow = (row) => { const a = norm(row && row[0]); return a === "סעיף" || a === "קטגוריה"; };
const isTotalRow = (row) => norm(row && row[0]).startsWith(TOTAL);
// "הפרש" כמילה שלמה — "הפרשה"/"הפרשות" (למשל בפנסיה) אינן שורת ההפרש.
const isDiffRow = (row) => /(^|[\s(])הפרש($|[\s:().–-])/.test(norm(row && row[0]));

// ---- לשוניות ----
export const yearTabs = (titles) => (titles || []).filter((t) => /^\d{4}$/.test(String(t).trim())).sort();
export function defaultYear(years, now = new Date()) {
  const cur = String(now.getFullYear());
  return years.includes(cur) ? cur : years.length ? years[years.length - 1] : null;
}

// ---- לשונית שנה ----
function columnsOf(header) {
  const months = Array(12).fill(-1);
  let total = -1;
  header.forEach((cell, i) => {
    const t = norm(cell);
    const m = t === "מרס" ? 2 : MONTHS.indexOf(t);
    if (m >= 0) months[m] = i;
    else if (i > 0 && t.startsWith(TOTAL)) total = i;
  });
  return { months, total, any: months.some((i) => i >= 0) };
}

const valuesOf = (row, cols) => ({
  months: cols.months.map((i) => (i >= 0 ? num(row[i]) : null)),
  total: cols.total >= 0 ? num(row[cols.total]) : null,
});

// לאיזה קטע שייכת טבלה: הכותרת הקרובה מעליה (עד הטבלה הקודמת) שמכילה "הכנסות" או "הוצאות" — לא שתיהן.
function sectionAbove(rows, headerIdx) {
  for (let i = headerIdx - 1; i >= 0; i--) {
    if (isHeaderRow(rows[i]) || isTotalRow(rows[i])) break;
    const text = (rows[i] || []).map(norm).join(" ");
    const inc = text.includes("הכנסות"), exp = text.includes("הוצאות");
    if (inc !== exp) return inc ? "income" : "expenses";
  }
  return null;
}

// שורות הקטע: מתחת לשורת הכותרת עד שורת הסיכום ("סה״כ …"; סכום-ביניים של אשראי באמצע הטבלה לא מסיים אותה).
function tableItems(rows, headerIdx, cols) {
  const items = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    if (isHeaderRow(row)) break;
    const name = norm(row[0]);
    if (isTotalRow(row)) {
      if (name.startsWith(`${TOTAL} אשראי`)) continue;
      return items;
    }
    if (!name || isDiffRow(row)) continue;
    items.push({ name: String(row[0]).trim(), ...valuesOf(row, cols) });
  }
  return null; // בלי שורת סיכום — המבנה לא מוכר
}

export function parseYearTab(vr) {
  const rows = vr && Array.isArray(vr.values) ? vr.values : [];
  const out = { income: null, expenses: null, summary: { income: null, cards: null, expenses: null, diff: null } };
  const headers = [];
  rows.forEach((row, i) => {
    if (!isHeaderRow(row)) return;
    const cols = columnsOf(row);
    if (!cols.any) return;
    headers.push({ i, cols });
    const section = sectionAbove(rows, i);
    if (section && !out[section]) out[section] = tableItems(rows, i, cols);
  });
  if (!headers.length) return out;

  // שורות סיכום — לפי טקסט בעמודה A, עם עמודות הטבלה שמעליהן.
  rows.forEach((row, i) => {
    const h = [...headers].reverse().find((x) => x.i < i);
    if (!h) return;
    const a = norm(row && row[0]);
    const put = (key) => { if (!out.summary[key]) out.summary[key] = valuesOf(row, h.cols); };
    if (a.startsWith(`${TOTAL} הכנסות`)) put("income");
    else if (a.startsWith(`${TOTAL} אשראי`)) put("cards");
    else if (a.startsWith(`${TOTAL} הוצאות`)) put("expenses");
    else if (isDiffRow(row)) put("diff");
  });
  return out;
}

// ---- כרטיסי אשראי ----
export const isCardRow = (item) => norm(item.name).includes("אשראי");
// הבעלים = המילה הראשונה אחרי "אשראי" (בלי לקודד שמות או ספרות).
export function cardOwner(name) {
  const m = /אשראי\s+([^\s\d()\-–:,]+)/.exec(norm(name));
  return m ? m[1] : "";
}

// ---- בחירת חודש ----
export const hasData = (n) => num(n) !== null && n !== 0; // נוסחאות סיכום מחזירות 0 לחודשים שעוד לא הוזנו

export function defaultMonth(parsed, year, now = new Date()) {
  const exp = parsed && parsed.summary.expenses;
  const current = String(year) === String(now.getFullYear());
  if (exp) {
    if (current && hasData(exp.months[now.getMonth()])) return now.getMonth();
    for (let i = 11; i >= 0; i--) if (hasData(exp.months[i])) return i;
  }
  return current ? now.getMonth() : 0;
}

// ---- תאריכים בלשונית התנועות הנוספות ----
function validDate(y, m, d) {
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? { y, m, d } : null;
}

// תא תאריך מגיע כמספר סריאלי (SERIAL_NUMBER) — בלי תלות בעיצוב העמודה או בלוקאל. גיבוי לתא שהוזן כטקסט: "/" לפי לוקאל הגיליון (en_US = חודש/יום); נקודה/מקף = יום.חודש. חלק > 12 מכריע.
export function parseSheetDate(v, locale = "") {
  if (typeof v === "number" && Number.isFinite(v)) { // מספר סריאלי = תא תאריך
    const dt = new Date(Math.round((v - 25569) * 86400000));
    return validDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = norm(v);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?:[ ,].*)?$/.exec(s);
  if (!m) return null;
  const a = +m[1], b = +m[3];
  const y = m[4].length === 2 ? 2000 + +m[4] : +m[4];
  const monthFirst = a > 12 ? false : b > 12 ? true : m[2] === "/" && /^en[_-]US$/i.test(locale);
  return monthFirst ? validDate(y, a, b) : validDate(y, b, a);
}

// לתצוגה: dd/mm/yyyy מהתאריך המפוענח, לא מהערך הגולמי (שיכול להיות מספר סריאלי).
const formatDate = (dt) => (dt ? `${String(dt.d).padStart(2, "0")}/${String(dt.m).padStart(2, "0")}/${dt.y}` : "");

const EXTRA_COLS = ["תאריך", "סוג", "תווית", "סכום", "הערה"];

// שורה ראשונה בטווח (שורה 4 בגיליון) = כותרות. null = חסרה לשונית/כותרת.
export function parseExtraTab(vr, locale = "") {
  if (!vr || !Array.isArray(vr.values) || !vr.values.length) return null;
  const header = vr.values[0].map(norm);
  const idx = EXTRA_COLS.map((name) => header.indexOf(name));
  if (idx.some((i) => i < 0)) return null;
  const [iDate, iType, iLabel, iAmount, iNote] = idx;
  const text = (r, i) => String(r[i] ?? "").trim();
  return vr.values.slice(1)
    .filter((r) => r.some((c) => c !== "" && c != null))
    .map((r) => {
      const date = parseSheetDate(r[iDate], locale);
      return { date, dateText: formatDate(date), type: text(r, iType), label: text(r, iLabel), amount: num(r[iAmount]), note: text(r, iNote) };
    });
}

export const extraForMonth = (rows, year, month) =>
  (rows || []).filter((r) => r.date && r.date.y === Number(year) && r.date.m === month + 1).sort((a, b) => a.date.d - b.date.d);

// סיכום לפי תווית (וסוג — כדי שהכנסה והוצאה עם אותה תווית לא יתקזזו).
export function summarizeByLabel(rows) {
  const map = new Map();
  rows.forEach((r) => {
    const key = `${r.type}\u0000${r.label}`;
    if (!map.has(key)) map.set(key, { type: r.type, label: r.label, total: 0, count: 0, missing: 0 });
    const g = map.get(key);
    g.count++;
    if (r.amount === null) g.missing++;
    else g.total += r.amount;
  });
  return [...map.values()];
}

// ---- כתובת הדשבורד ----
// רק Web App של Apps Script (/exec), אפשר עם /u/N/ של חשבון. כל דבר אחר (javascript:, http, דומיין אחר, /dev) נדחה.
export const isDashboardUrl = (url) => /^https:\/\/script\.google\.com(\/u\/\d+)?\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(url ?? ""));
