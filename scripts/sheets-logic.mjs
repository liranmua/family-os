// Family OS — לוגיקה טהורה לגשר Google Sheets (scripts/sheets-sync.mjs). בלי רשת, בלי Firestore, בלי תלויות —
// כדי שאפשר לבדוק אותה (scripts/sheets-logic.test.mjs) על נתונים בדויים. הריפו ציבורי: אין כאן שום נתון אמיתי.
//
// הלוגיקה של דחיפות/ממתין/דירוג משוכפלת במכוון מ-app/js/constants.js (סקריפט נפרד, לא מייבא מ-app/);
// הבדיקות משוות אותה לקובץ המקור כדי שלא תתפצל.

import { createHash } from "node:crypto";

// ---- קבועים (משוכפלים מ-app/js/constants.js) ----
export const CATEGORY_FIRST = "פיננסים וניהול עתידי"; // CATEGORY_LIST[0]
export const STATUS_LABEL = { todo: "טרם התחיל", progress: "בביצוע", waiting: "ממתין", done: "הושלם" };
export const SHOP_STORE_TYPES = ["סופר", "סופר-פארם", "בית-אחר"];
export const OWNER = "לירן";
const VALIDITY_URGENT_DAYS = 14;

export const CLOSED_STATUSES = ["בוצע", "הושלם", "סגור", "בוטל", "התעלם"];
export const isClosedStatus = (s) => CLOSED_STATUSES.includes(String(s || "").trim());

// ---- תאריכים ----
export function daysUntil(iso, fromIso) {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = iso.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

function validIso(y, m, d) {
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// ---- תאריכים בטבלת המיילים (לוקאל אמריקאי) ----
// הטבלה נקראת עם UNFORMATTED_VALUE + SERIAL_NUMBER: תא תאריך חוזר כמספר סריאלי של Sheets (ימים מ-30/12/1899, השבר = שעה),
// וטקסט חוזר כמו שהוא. אין ניחושי יום/חודש: טקסט חופשי לעולם לא הופך לתאריך.
const SHEETS_EPOCH = Date.UTC(1899, 11, 30);
const dayToIso = (days) => {
  const dt = new Date(SHEETS_EPOCH + days * 86400000);
  return validIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
};

// מספר סריאלי -> "YYYY-MM-DD" (טווח סביר 2000–2100 בלבד; כל מספר אחר אינו תאריך).
export function serialToIso(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return dayToIso(Math.floor(n));
}

// מספר סריאלי -> הטקסט כפי ש-Sheets בלוקאל אמריקאי היה מציג ("M/D/YYYY H:MM:SS", או "M/D/YYYY" בלי שעה).
// משמש לבניית אותו מפתח שורה כמו לפני המעבר ל-UNFORMATTED_VALUE (כדי לא ליצור משימות כפולות).
export function serialToUsText(n) {
  if (!serialToIso(n)) return String(n);
  let days = Math.floor(n);
  let secs = Math.round((n - days) * 86400);
  if (secs >= 86400) { days += 1; secs -= 86400; }
  const [y, m, d] = dayToIso(days).split("-").map(Number);
  const date = `${m}/${d}/${y}`;
  if (secs === 0) return date;
  const p = (x) => String(x).padStart(2, "0");
  return `${date} ${Math.floor(secs / 3600)}:${p(Math.floor((secs % 3600) / 60))}:${p(secs % 60)}`;
}

// מחרוזת תאריך מ-A/I: M/D/YYYY עם שעה אופציונלית (H:MM / H:MM:SS / AM/PM), או ISO. מעוגן לכל המחרוזת — בלי חיפוש בתוך טקסט.
export function parseUsDate(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?$/.exec(s);
  if (m) return validIso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AaPp][Mm])?)?$/.exec(s);
  if (m) return validIso(+m[3], +m[1], +m[2]); // חודש/יום/שנה. 18/12/2026 -> חודש 18 לא תקין -> null, לא מנחשים.
  return null;
}

// תא שיכול להיות תאריך (A, I): מספר = סריאלי, מחרוזת = M/D/YYYY.
export const dateFromCell = (v) => (typeof v === "number" ? serialToIso(v) : parseUsDate(v));

// תאריך יעד למשימה: I (מספר או מחרוזת), ואחרת E — אבל E רק כשהוא מספר סריאלי. טקסט ב-E ("לא צוין", "בערך ספטמבר 2027") נשאר טקסט.
export const dueDateFromRow = (row) => dateFromCell(row.I) || (typeof row.E === "number" ? serialToIso(row.E) : null) || null;

const TZ = "Asia/Jerusalem";
// תאריך/שעה בישראל, בלי תלות ב-TZ של התהליך.
export function israelParts(now) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute, label: `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}` };
}

// ---- דחיפות (כמו app/js/constants.js) ----
export const isSnoozed = (t, today) => t.status === "waiting" && !!t.nextCheckDate && t.nextCheckDate > today;
export const isValidityUrgent = (t, today) => !!t.validUntil && daysUntil(t.validUntil, today) <= VALIDITY_URGENT_DAYS;
export const isCheckDue = (t, today) => t.status === "waiting" && !!t.nextCheckDate && t.nextCheckDate <= today;
export const isUrgent = (t, today) =>
  t.status !== "done" && !isSnoozed(t, today) &&
  ((!!t.dueDate && t.dueDate <= today) || t.priority === "דחוף" || isValidityUrgent(t, today) || isCheckDue(t, today));

export function compareTasks(a, b, { today, me = null }) {
  const tier = (t) => (isUrgent(t, today) ? 0 : isSnoozed(t, today) ? 2 : 1);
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

// ---- חלק א: טבלת המיילים ----

export const hashKey = (key) => createHash("sha256").update(String(key)).digest("hex").slice(0, 16);

// values: מערך שורות כפי שחזר מה-API (מ-A1, שורה 1 = כותרות). שורות ריקות לגמרי מדולגות.
export function normalizeRows(values) {
  const rows = [];
  (values || []).slice(1).forEach((r, i) => {
    // A, E, I נשארים כמו שהם (מספר סריאלי = תאריך); כל השאר טקסט.
    const raw = (k) => (r && r[k] != null ? r[k] : "");
    const text = (k) => String(raw(k)).trim();
    const keep = (k) => (typeof raw(k) === "number" ? raw(k) : text(k));
    const c = Array.from({ length: 10 }, (_, k) => (k === 0 || k === 4 || k === 8 ? keep(k) : text(k)));
    if (c.every((x) => x === "")) return;
    rows.push({ n: i + 2, A: c[0], B: c[1], C: c[2], D: c[3], E: c[4], F: c[5], G: c[6], H: c[7], I: c[8], J: c[9] });
  });
  return rows;
}

// מפתח שורה: קישור (G), ואם אין — A|B. A מספרי מומר לטקסט האמריקאי המקורי, כך שהמפתח זהה לזה שנרשם לפני המעבר ל-UNFORMATTED_VALUE.
export const rowKey = (row) => row.G || `${typeof row.A === "number" ? serialToUsText(row.A) : row.A}|${row.B}`;
export const mailUrlOrNull = (g) => (typeof g === "string" && g.startsWith("https://mail.google.com/") ? g : null);

export function buildTaskFromRow(row, id) {
  return {
    id,
    name: row.B,
    category: CATEGORY_FIRST,
    owner: OWNER,
    alsoRelevantTo: [],
    status: "todo",
    taskType: "חד-פעמית",
    dueDate: dueDateFromRow(row),
    dueTime: null,
    frequency: "חד-פעמי",
    priority: "רגיל",
    next: "—",
    relatedPerson: null,
    projectId: null,
    subtasks: [],
    source: "email",
    emailKey: rowKey(row),
    emailSummary: row.C || null,
    sourceUrl: mailUrlOrNull(row.G),
  };
}

const TASK_ID_RE = /^TSK-\d+$/;

// מחליט מה לעשות, בלי לבצע. state = null בהרצה הראשונה, אחרת { keys: [hash...] }.
export function planEmailSync({ rows, state, tasks }) {
  const known = new Set(state ? state.keys || [] : []);
  const newKnown = new Set(known);
  const plan = { firstRun: !state, creates: [], adoptJ: [], writeF: [], closeTasks: [], markDeleted: [], knownKeys: [], holdKeys: [] };

  if (!state) {
    rows.filter((r) => r.B).forEach((r) => newKnown.add(hashKey(rowKey(r))));
    plan.knownKeys = [...newKnown];
    return plan;
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const byEmailKey = new Map(tasks.filter((t) => t.source === "email" && t.emailKey).map((t) => [t.emailKey, t]));
  const createdKeys = new Set();
  // "ליצור" על שורה שכבר סגורה: המשימה נוצרת, ולא נסגרת מיד בחזרה — עד שהסטטוס בשורה ייפתח וייסגר שוב.
  const hold = new Set(state.hold || []);

  const closing = (row, task) => {
    if (task.source !== "email") return;
    const closed = isClosedStatus(row.F);
    const h = hashKey(rowKey(row));
    if (hold.has(h)) {
      if (!closed) hold.delete(h);
      else return;
    }
    if (task.status === "done" && !closed) plan.writeF.push({ n: row.n, taskId: task.id });
    else if (closed && task.status !== "done") plan.closeTasks.push({ n: row.n, taskId: task.id });
  };

  for (const row of rows) {
    const key = rowKey(row);
    const existing = byEmailKey.get(key);
    if (existing) {
      if (row.J !== existing.id && (row.J === "" || row.J === "ליצור")) plan.adoptJ.push({ n: row.n, taskId: existing.id });
      closing(row, existing);
    } else if (TASK_ID_RE.test(row.J)) {
      const task = byId.get(row.J);
      if (!task) plan.markDeleted.push({ n: row.n });
      else closing(row, task);
    } else if (row.J === "ליצור") {
      if (row.B && !createdKeys.has(key)) {
        createdKeys.add(key); plan.creates.push({ n: row.n, key, row });
        if (isClosedStatus(row.F)) hold.add(hashKey(key));
      }
    } else if (row.J === "" && row.B && !known.has(hashKey(key)) && !isClosedStatus(row.F) && !createdKeys.has(key)) {
      createdKeys.add(key);
      plan.creates.push({ n: row.n, key, row });
    }
    if (row.B) newKnown.add(hashKey(key));
  }
  plan.knownKeys = [...newKnown];
  plan.holdKeys = [...hold];
  return plan;
}

// מזהה TSK הבא שלא תפוס (taken = כל המזהים הידועים, כולל כאלה שהתנגשו ב-create()).
export function nextTaskId(taken) {
  let max = 0;
  taken.forEach((id) => {
    const m = /^TSK-(\d+)$/.exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `TSK-${String(max + 1).padStart(3, "0")}`;
}
export function nextUpdateId(ids) {
  let max = 0;
  ids.forEach((id) => {
    const m = /^UPD-(\d+)$/.exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `UPD-${String(max + 1).padStart(3, "0")}`;
}

// ---- חלק ב: תמונת מצב ----

const nameOf = (id, list) => (list.find((x) => x.id === id) || {}).name || "";

export function buildSnapshot({ tasks, projects, shopping, now, emailStats, lastError }) {
  const { date: today, label } = israelParts(now);
  const open = tasks.filter((t) => t.status !== "done");
  const live = open.filter((t) => !isSnoozed(t, today)); // בלי ממתינות-שקטות
  const plus7 = (() => {
    const [y, m, d] = today.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + 7));
    return dt.toISOString().slice(0, 10);
  })();

  const missing = (store) => shopping.filter((s) => (s.storeType || SHOP_STORE_TYPES[0]) === store && (s.status || "חסר") === "חסר").length;
  const emailLine = emailStats && emailStats.at
    ? `${emailStats.at} · נוצרו היום ${emailStats.date === today ? emailStats.created || 0 : 0} · נסגרו היום ${emailStats.date === today ? emailStats.closed || 0 : 0}`
    : "לא הופעל";

  const summary = [
    ["שם", "ערך"],
    ["נכתב ב", label],
    ["משימות פתוחות", open.length],
    ["באיחור", live.filter((t) => t.dueDate && t.dueDate < today).length],
    ["להיום", live.filter((t) => t.dueDate === today).length],
    ["ב-7 הימים הקרובים", live.filter((t) => t.dueDate && t.dueDate > today && t.dueDate <= plus7).length],
    ["דחופות", tasks.filter((t) => isUrgent(t, today)).length],
    ["ממתינות", open.filter((t) => t.status === "waiting").length],
    ["משימות פתוחות שהגיעו מהמייל", open.filter((t) => t.source === "email").length],
    ["פרויקטים פתוחים", projects.filter((p) => p.status !== "done").length],
    ...SHOP_STORE_TYPES.map((s) => [`קניות חסרות — ${s}`, missing(s)]),
    ["סנכרון מייל אחרון", emailLine],
    ["שגיאה אחרונה", lastError && lastError.code ? `${lastError.code}${lastError.part ? ` (${lastError.part}, ${lastError.at || ""})` : ""}` : "אין"],
  ];

  const sorted = [...open].sort((a, b) => compareTasks(a, b, { today, me: OWNER }));
  const tasksTab = [
    ["שם", "מוביל", "סטטוס", "תאריך יעד", "שעה", "עדיפות", "פרויקט", "מקור", "תאריך בדיקה הבא", "תוקף עד"],
    ...sorted.map((t) => [
      t.name || "", t.owner || "", STATUS_LABEL[t.status] || t.status || "", t.dueDate || "", t.dueTime || "", t.priority || "",
      t.projectId ? nameOf(t.projectId, projects) : "", t.source === "email" ? "מייל" : "ידני", t.nextCheckDate || "", t.validUntil || "",
    ]),
  ];

  const projectsTab = [
    ["שם", "מוביל", "סטטוס", "עדיפות", "משימות פתוחות", "סה\"כ משימות מקושרות"],
    ...projects.filter((p) => p.status !== "done").map((p) => {
      const linked = tasks.filter((t) => t.projectId === p.id);
      return [p.name || "", p.owner || "", STATUS_LABEL[p.status] || p.status || "", p.priority || "", linked.filter((t) => t.status !== "done").length, linked.length];
    }),
  ];

  return { summary, tasksTab, projectsTab };
}

// ---- קודי שגיאה בלבד (פרטיות: הודעות שגיאה עלולות להכיל מזהי טבלאות) ----
export function errorCode(e) {
  const status = e && (e.status || (e.response && e.response.status));
  if (Number.isInteger(status)) return String(status);
  const code = e && e.code;
  if (typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code)) return code;
  if (Number.isInteger(code)) return String(code);
  return "ERR";
}
