// Family OS — קבועים ומפות תצוגה + כלי עזר קטנים.
// מבוסס family_hub_dashboard.html (הסקיצה המאושרת). נערוך לפי צורך אמיתי, לא לנעול מראש.

// אותו OAuth Client ID שכבר יצר Firebase Auth (Google Sign-In) — משותף לכל בקשת
// scope נוספת דרך Google Identity Services (calendar.js, drive.js). לא Client חדש.
export const GOOGLE_OAUTH_CLIENT_ID = "670882998874-24bkovc1crf6sfdpf3mkg1nla2a0n1bf.apps.googleusercontent.com";

export const CATEGORY_COLOR = {
  "פיננסים וניהול עתידי": "var(--accent-fin)",
  "ילדים": "var(--accent-kids)",
  "קניות וציוד": "var(--accent-shop)",
  "תחזוקת הבית": "var(--accent-home)",
  "פרויקטים וחלומות": "var(--accent-proj)",
  "לוח שנה ואירועים": "var(--accent-cal)",
};
export const CATEGORY_LIST = Object.keys(CATEGORY_COLOR);

// People: לירן / מורן קבועים ואפשריים כאחראים. דור / שי — "נוגע ל" בלבד.
export const PEOPLE = [
  { name: "לירן", role: "הורה", assignable: true },
  { name: "מורן", role: "הורה", assignable: true },
  { name: "דור", role: "ילד/ה", assignable: false },
  { name: "שי", role: "ילד/ה", assignable: false },
];
export const ASSIGNABLE_NAMES = PEOPLE.filter((p) => p.assignable).map((p) => p.name);
export const ALL_PEOPLE_NAMES = PEOPLE.map((p) => p.name);

// מיפוי מייל Google -> שם מוכר במערכת, לצורך התאמה אישית במסך הבית ("שדה מוביל מול מי מחובר").
// כרגע ידוע רק המייל של לירן; מייל מורן ייתווסף כשתתחבר (ראו CLAUDE.md — עדיין מושהה במכוון).
export const EMAIL_TO_NAME = {
  "liranmua@gmail.com": "לירן",
};

export const STATUS_LABEL = { todo: "טרם התחיל", progress: "בביצוע", waiting: "ממתין", done: "הושלם" };
export const STATUS_CLASS = { todo: "status-todo", progress: "status-progress", waiting: "status-waiting", done: "status-done" };
export const STATUS_ORDER = ["todo", "progress", "waiting", "done"];

// "תוקף עד" (validUntil) + "ממתין" (waiting + nextCheckDate) — מקור יחיד להגדרת פתוחה/דחופה/שקטה,
// כדי שמסך הבית, דשבורד המשימות, ההתראות והתקציר היומי לא יסטו זה מזה. (scripts/send-push.mjs
// משכפל את אותן פונקציות — סקריפט Node נפרד שלא מייבא מ-app/.)
export const VALIDITY_URGENT_DAYS = 14; // מתחילים להציג כ"דחופה" כשנשארו עד 14 יום לתוקף (או שכבר פג)

export function daysUntil(iso, from = todayStr()) {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = iso.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
// ממתין שתאריך הבדיקה שלו עוד לא הגיע = שקטה. ממתין בלי תאריך בדיקה (נתונים ישנים) לא נחבאת — עדיף להציג מאשר לאבד.
export function isTaskSnoozed(t, today = todayStr()) {
  return t.status === "waiting" && !!t.nextCheckDate && t.nextCheckDate > today;
}
export function isValidityUrgent(t, today = todayStr()) {
  return !!t.validUntil && daysUntil(t.validUntil, today) <= VALIDITY_URGENT_DAYS;
}
// הגיע (או עבר) תאריך הבדיקה של משימה ממתינה — היא חוזרת להופיע כדי להזכיר בפועל לבדוק מול הגורם החיצוני.
export function isCheckDue(t, today = todayStr()) {
  return t.status === "waiting" && !!t.nextCheckDate && t.nextCheckDate <= today;
}
export function isTaskUrgent(t, today = todayStr()) {
  if (t.status === "done" || isTaskSnoozed(t, today)) return false;
  return (!!t.dueDate && t.dueDate <= today) || t.priority === "דחוף" || isValidityUrgent(t, today) || isCheckDue(t, today);
}
// דירוג משולב אחד לרשימות משימות (מסך הבית + מסך המשימות): דחופות ← רגילות ← ממתינות-שקטות.
// בתוך דחופות: "שלי" קודם, אחר כך שעה, אחר כך קרבת תוקף/בדיקה — בדיוק כפי שהיה בבית. בלי בורר ידני.
export function compareTasks(a, b, { today = todayStr(), me = null } = {}) {
  const tier = (t) => (isTaskUrgent(t, today) ? 0 : isTaskSnoozed(t, today) ? 2 : 1);
  const rank = (t) => {
    const r = [isValidityUrgent(t, today) ? daysUntil(t.validUntil, today) : null, isCheckDue(t, today) ? daysUntil(t.nextCheckDate, today) : null].filter((n) => n !== null);
    return r.length ? Math.min(...r) : 9999;
  };
  const ta = tier(a), tb = tier(b);
  if (ta !== tb) return ta - tb;
  const mine = me ? (b.owner === me) - (a.owner === me) : 0;
  if (ta === 0) return mine || (a.dueTime || "00:00").localeCompare(b.dueTime || "00:00") || rank(a) - rank(b);
  return mine || (a.dueDate || "9999").localeCompare(b.dueDate || "9999");
}
export function validityLabel(t, today = todayStr()) {
  if (!t.validUntil) return "";
  const n = daysUntil(t.validUntil, today);
  if (n < 0) return "התוקף פג";
  if (n === 0) return "תוקף עד היום";
  return `תוקף עוד ${n} ימים`;
}

export const TYPE_META = {
  "חד-פעמית": { icon: "📌", cls: "type-once" },
  "תהליכית": { icon: "🧩", cls: "type-process" },
};

export const PRIORITY_OPTIONS = ["דחוף", "רגיל", "נמוך"];
export const FREQUENCY_OPTIONS = ["חד-פעמי", "שבועי", "חודשי"];
// "במלאי" בוטל לגמרי (Family_OS_Shopping_Inventory_Brief.md) — "✓ קניתי" מוחק
// את הפריט מהרשימה הפעילה ומעביר אותו ל"מלאי כללי" (state.inventory), לא סטטוס.
export const SHOP_STATUS_OPTIONS = ["חסר", "בעגלה"];
// שלוש רשימות קניות נפרדות (Family_OS_Shopping_Brief.md, סבב 1). "סופר" תקבל בהמשך
// (סבב 2) זיכרון פריטים חוזרים — לא חלק מהסבב הזה.
export const SHOP_STORE_TYPES = ["סופר", "סופר-פארם", "בית-אחר"];

// לוח שבועי משפחתי (Family_OS_Weekly_Schedule_Brief.md) — dayOfWeek הוא אינדקס במערך הזה,
// באותה מוסכמה כמו Date.getDay() (0 = ראשון).
export const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

// ---- כלי עזר ----

export function todayStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function formatDateDisplay(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-");
  return `${d}-${m}-${y.slice(2)}`;
}

export function optionList(values, selected) {
  return values
    .map((v) => `<option value="${escAttr(v)}" ${v === selected ? "selected" : ""}>${v}</option>`)
    .join("");
}

export function nextId(prefix, ids, width = 3) {
  let max = 0;
  const re = new RegExp("^" + prefix + "-(\\d+)$");
  ids.forEach((id) => {
    const m = re.exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `${prefix}-${String(max + 1).padStart(width, "0")}`;
}

// הוספה מרובה (הדבקת רשימה): מפצל גם לפי שורה וגם לפי פסיק — כי רשימות אמיתיות
// (ראו Family_OS_Bulk_Add_Brief.md) לפעמים כתובות כפסקה אחת עם פריטים מופרדים
// בפסיקים, לא רק שורה-לפריט. חותך רווחים מיותרים, מתעלם מאיברים ריקים.
export function splitBulkText(text) {
  return String(text || "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// בריחת תווים ל-HTML (הדשבורד לא עשה את זה — כאן כן, כי הנתונים נשמרים ונטענים מחדש)
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
export function escAttr(s) {
  return esc(s);
}
