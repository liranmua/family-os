// בדיקות ללוגיקה הטהורה של גשר ה-Sheets. נתונים בדויים בלבד (הריפו ציבורי). הרצה: npm test
import test from "node:test";
import assert from "node:assert/strict";
import * as L from "./sheets-logic.mjs";
import * as app from "../app/js/constants.js";

const TODAY = "2026-12-20";
const NOW = new Date("2026-12-20T05:00:00Z"); // 07:00 בישראל (חורף, UTC+2)

// ---- שכפול מול app/js/constants.js ----
test("דחיפות ודירוג זהים לאפליקציה (שילובים)", () => {
  const dates = [null, "2026-12-10", TODAY, "2026-12-25", "2027-02-01"];
  const statuses = ["todo", "progress", "waiting", "done"];
  const prios = ["רגיל", "דחוף"];
  const tasks = [];
  for (const dueDate of dates) for (const validUntil of dates) for (const nextCheckDate of dates)
    for (const status of statuses) for (const priority of prios) tasks.push({ id: `T${tasks.length}`, dueDate, validUntil, nextCheckDate, status, priority, owner: tasks.length % 2 ? "לירן" : "מורן", dueTime: tasks.length % 3 ? "09:00" : null });
  for (const t of tasks) {
    assert.equal(L.isUrgent(t, TODAY), app.isTaskUrgent(t, TODAY));
    assert.equal(L.isSnoozed(t, TODAY), app.isTaskSnoozed(t, TODAY));
  }
  const open = tasks.filter((t) => t.status !== "done").slice(0, 300);
  const a = [...open].sort((x, y) => L.compareTasks(x, y, { today: TODAY, me: "לירן" })).map((t) => t.id);
  const b = [...open].sort((x, y) => app.compareTasks(x, y, { today: TODAY, me: "לירן" })).map((t) => t.id);
  assert.deepEqual(a, b);
});

// ---- תאריכים (לוקאל אמריקאי: M/D/YYYY; E מספרי בלבד) ----
const SERIAL_1218_1145 = 46374.489583333336; // 12/18/2026 11:45:00
const SERIAL_1218 = 46374;                  // 12/18/2026 (בלי שעה)

test("מספר סריאלי -> תאריך", () => {
  assert.equal(L.serialToIso(SERIAL_1218_1145), "2026-12-18");
  assert.equal(L.serialToIso(SERIAL_1218), "2026-12-18");
  assert.equal(L.serialToIso(46387.99998842592), "2026-12-31"); // 23:59:59 נשאר באותו יום
  assert.equal(L.serialToIso(46645), "2027-09-15");
  assert.equal(L.serialToIso(5), null);          // לא תאריך סביר
  assert.equal(L.serialToIso(9999999), null);
  assert.equal(L.serialToIso("46374"), null);    // מחרוזת אינה סריאלי
  assert.equal(L.serialToIso(NaN), null);
});

test("מספר סריאלי -> טקסט אמריקאי (למפתח שורה תואם לאחור)", () => {
  assert.equal(L.serialToUsText(SERIAL_1218_1145), "12/18/2026 11:45:00");
  assert.equal(L.serialToUsText(SERIAL_1218), "12/18/2026");
  assert.equal(L.serialToUsText(46387.99998842592), "12/31/2026 23:59:59");
  assert.equal(L.serialToUsText(46387.999999999), "1/1/2027"); // עיגול שנייה גולש ליום הבא
  assert.equal(L.serialToUsText(46374 + 9 / 24 + 5 / 1440 + 3 / 86400), "12/18/2026 9:05:03");
});

test("מחרוזת A/I: M/D/YYYY עם שעה אופציונלית, או ISO; בלי ניחושים", () => {
  assert.equal(L.parseUsDate("12/18/2026 11:45:00"), "2026-12-18");
  assert.equal(L.parseUsDate("12/18/2026 9:05"), "2026-12-18");
  assert.equal(L.parseUsDate("12/18/2026 9:05:00 PM"), "2026-12-18");
  assert.equal(L.parseUsDate("2/3/2026"), "2026-02-03");            // פברואר 3, לא 2 במרץ
  assert.equal(L.parseUsDate("3/2/2026"), "2026-03-02");            // מרץ 2
  assert.equal(L.parseUsDate("2026-12-18"), "2026-12-18");
  assert.equal(L.parseUsDate("2026-12-18T11:45:00"), "2026-12-18");
  assert.equal(L.parseUsDate("18/12/2026"), null);                  // חודש 18 — לא הופכים ל-dd/mm
  assert.equal(L.parseUsDate("2/30/2026"), null);
  assert.equal(L.parseUsDate("12/18/26"), null);
  assert.equal(L.parseUsDate("עד 12/18/2026"), null);               // לא מחפשים בתוך טקסט
  assert.equal(L.parseUsDate("בקרוב"), null);
  assert.equal(L.parseUsDate(""), null);
  assert.equal(L.parseUsDate(undefined), null);
});

test("תאריך יעד: I (מספר/מחרוזת) ואז E רק אם מספר סריאלי; טקסט ב-E נשאר בלי תאריך", () => {
  const row = (o) => ({ n: 2, A: "", B: "משימה", C: "", D: "", F: "", G: "", H: "", J: "", E: "", I: "", ...o });
  // I
  assert.equal(L.dueDateFromRow(row({ I: SERIAL_1218_1145 })), "2026-12-18");
  assert.equal(L.dueDateFromRow(row({ I: "12/18/2026 11:45:00" })), "2026-12-18");
  assert.equal(L.dueDateFromRow(row({ I: "2026-12-30" })), "2026-12-30");
  // E: רק מספר
  assert.equal(L.dueDateFromRow(row({ E: 46645 })), "2027-09-15");
  ["לא צוין", "בהקדם האפשרי", "בערך ספטמבר 2027", "12/18/2026", "2026-12-18", "18/12/2026", "9/2027"].forEach((t) =>
    assert.equal(L.dueDateFromRow(row({ E: t })), null, `E="${t}" לא אמור להפוך לתאריך`));
  // I קודם ל-E
  assert.equal(L.dueDateFromRow(row({ I: "12/18/2026", E: 46645 })), "2026-12-18");
  // I לא תקין -> נופלים ל-E מספרי, ואחרת null
  assert.equal(L.dueDateFromRow(row({ I: "בקרוב", E: 46645 })), "2027-09-15");
  assert.equal(L.dueDateFromRow(row({ I: "בקרוב", E: "בהקדם האפשרי" })), null);
  assert.equal(L.dueDateFromRow(row({})), null);
  // והמשימה עצמה
  assert.equal(L.buildTaskFromRow(row({ E: "לא צוין" }), "TSK-001").dueDate, null);
  assert.equal(L.buildTaskFromRow(row({ I: SERIAL_1218_1145, E: "לא צוין" }), "TSK-001").dueDate, "2026-12-18");
});

test("normalizeRows: A/E/I מספריים נשמרים כמספר, והשאר טקסט", () => {
  const rows = L.normalizeRows([["כותרות"], [SERIAL_1218_1145, "שם", 123, "", 46645, "פעיל", "https://mail.google.com/x", "TASK", "12/18/2026"]]);
  assert.equal(typeof rows[0].A, "number");
  assert.equal(typeof rows[0].E, "number");
  assert.equal(rows[0].I, "12/18/2026");
  assert.equal(rows[0].C, "123");
});

test("מפתח שורה ללא קישור זהה לפני ואחרי המעבר ל-UNFORMATTED_VALUE (בלי משימות כפולות)", () => {
  const legacy = L.rowKey({ A: "12/18/2026 11:45:00", B: "שם", G: "" }); // כך נרשם כשקראנו FORMATTED_VALUE
  const now = L.rowKey({ A: SERIAL_1218_1145, B: "שם", G: "" });
  assert.equal(now, legacy);
  assert.equal(L.hashKey(now), L.hashKey(legacy));
  const rowsNow = [{ n: 2, A: SERIAL_1218_1145, B: "שם", C: "", D: "", E: "", F: "פעיל", G: "", H: "", I: "", J: "" }];
  const p = L.planEmailSync({ rows: rowsNow, state: { keys: [L.hashKey(legacy)] }, tasks: [] });
  assert.equal(p.creates.length, 0);
  assert.equal(L.rowKey({ A: "x", B: "y", G: "https://mail.google.com/k" }), "https://mail.google.com/k");
});

test("sourceUrl רק מ-https://mail.google.com/, ומבנה המשימה כמו quickAddTask", () => {
  const row = { n: 2, A: "a", B: "שם", C: "תקציר", E: "", G: "https://mail.google.com/mail/u/0/#inbox/x", I: "", J: "" };
  const t = L.buildTaskFromRow(row, "TSK-007");
  assert.equal(t.sourceUrl, row.G);
  assert.equal(t.emailKey, row.G);
  assert.equal(t.source, "email");
  assert.equal(t.emailSummary, "תקציר");
  assert.equal(L.buildTaskFromRow({ ...row, G: "http://evil.example/x" }, "TSK-008").sourceUrl, null);
  assert.equal(L.buildTaskFromRow({ ...row, G: "javascript:alert(1)" }, "TSK-008").sourceUrl, null);
  // אותם מפתחות כמו quickAddTask + השדות החדשים, ובלי undefined
  const keys = ["id", "name", "category", "owner", "alsoRelevantTo", "status", "taskType", "dueDate", "dueTime", "frequency", "priority", "next", "relatedPerson", "projectId", "subtasks"];
  keys.forEach((k) => assert.ok(k in t, k));
  assert.equal(Object.values(t).includes(undefined), false);
  assert.equal(t.owner, "לירן");
  assert.equal(t.category, app.CATEGORY_LIST[0]);
  assert.equal(t.status, "todo");
});

// ---- בחירת שורות ליצירה ----
const mkRow = (n, o = {}) => ({ n, A: "", B: "", C: "", D: "", E: "", F: "", G: "", H: "", I: "", J: "", ...o });

test("הרצה ראשונה: רושמת מפתחות בלבד, לא יוצרת ולא כותבת", () => {
  const rows = [mkRow(2, { B: "שורה א", G: "https://mail.google.com/1" }), mkRow(3, { A: "01/12/2026", B: "שורה ב" }), mkRow(4, { J: "ליצור", B: "שורה ג", G: "https://mail.google.com/3" })];
  const p = L.planEmailSync({ rows, state: null, tasks: [] });
  assert.equal(p.firstRun, true);
  assert.equal(p.creates.length + p.adoptJ.length + p.writeF.length + p.closeTasks.length + p.markDeleted.length, 0);
  assert.equal(p.knownKeys.length, 3);
});

test("מפתח שורה: קישור, ואם אין — A|B; גיבוב קבוע", () => {
  assert.equal(L.rowKey(mkRow(2, { G: "https://x", A: "a", B: "b" })), "https://x");
  assert.equal(L.rowKey(mkRow(2, { A: "a", B: "b" })), "a|b");
  assert.equal(L.hashKey("a|b"), L.hashKey("a|b"));
  assert.notEqual(L.hashKey("a|b"), L.hashKey("a|c"));
  assert.match(L.hashKey("x"), /^[0-9a-f]{16}$/);
});

test("אחרי ההרצה הראשונה: רק שורה חדשה, בלי J, לא סגורה, עם שם", () => {
  const old = mkRow(2, { B: "ישנה", G: "https://mail.google.com/old" });
  const state = { keys: L.planEmailSync({ rows: [old], state: null, tasks: [] }).knownKeys };
  const rows = [
    old,
    mkRow(3, { B: "חדשה", G: "https://mail.google.com/new" }),
    mkRow(4, { B: "חדשה סגורה", G: "https://mail.google.com/c", F: "בוצע" }),
    mkRow(5, { B: "", G: "https://mail.google.com/noname" }),
    mkRow(6, { B: "כבר עם מזהה", G: "https://mail.google.com/j", J: "ידני" }),
    mkRow(7, { B: "ממתינה לאישור", G: "https://mail.google.com/w", F: "ממתין לאישור" }),
    mkRow(8, { B: "כפילות קישור", G: "https://mail.google.com/new" }),
  ];
  const p = L.planEmailSync({ rows, state, tasks: [] });
  assert.deepEqual(p.creates.map((c) => c.n), [3, 7]);
  // שורה בלי שם לא נרשמת כמוכרת — כשיוסיפו שם היא תיחשב חדשה
  assert.equal(p.knownKeys.includes(L.hashKey("https://mail.google.com/noname")), false);
  // וגם הרצה שנייה על אותו מצב לא מכפילה
  const state2 = { keys: p.knownKeys };
  const created = p.creates.map((c, i) => ({ id: `TSK-00${i + 1}`, source: "email", emailKey: c.key, status: "todo" }));
  const p2 = L.planEmailSync({ rows: rows.map((r) => (r.n === 3 ? { ...r, J: "TSK-001" } : r.n === 7 ? { ...r, J: "TSK-002" } : r)), state: state2, tasks: created });
  assert.equal(p2.creates.length, 0);
});

test('"ליצור" ביצירה גם לשורה ישנה וסגורה; שורה בלי שם לא', () => {
  const old = mkRow(2, { B: "ישנה סגורה", G: "https://mail.google.com/o", F: "סגור", J: "ליצור" });
  const noName = mkRow(3, { J: "ליצור", G: "https://mail.google.com/n" });
  const state = { keys: [L.hashKey("https://mail.google.com/o")] };
  const p = L.planEmailSync({ rows: [old, noName], state, tasks: [] });
  assert.deepEqual(p.creates.map((c) => c.n), [2]);
});

test("התאוששות: משימה קיימת עם אותו emailKey -> רק כותבים J, בלי כפילות", () => {
  const key = "https://mail.google.com/r";
  const task = { id: "TSK-010", source: "email", emailKey: key, status: "todo" };
  const row = mkRow(2, { B: "ש", G: key, J: "" });
  const p = L.planEmailSync({ rows: [row], state: { keys: [] }, tasks: [task] });
  assert.equal(p.creates.length, 0);
  assert.deepEqual(p.adoptJ, [{ n: 2, taskId: "TSK-010" }]);
  const p2 = L.planEmailSync({ rows: [{ ...row, J: "ליצור" }], state: { keys: [] }, tasks: [task] });
  assert.equal(p2.creates.length, 0);
  assert.equal(p2.adoptJ.length, 1);
});

// ---- סגירה ----
test("סגירה בכיוון אחד, לפי J", () => {
  const t = (id, status) => ({ id, source: "email", emailKey: "k" + id, status });
  const tasks = [t("TSK-001", "done"), t("TSK-002", "todo"), t("TSK-003", "done"), t("TSK-004", "progress"), { id: "TSK-005", status: "done" }];
  const rows = [
    mkRow(2, { B: "א", G: "ka", J: "TSK-001", F: "פעיל" }),      // done באפליקציה, F פתוח -> לכתוב בוצע
    mkRow(3, { B: "ב", G: "kb", J: "TSK-002", F: "הושלם" }),     // F נסגר, משימה פתוחה -> לסגור
    mkRow(4, { B: "ג", G: "kc", J: "TSK-003", F: "בוצע" }),      // שניהם סגורים -> כלום
    mkRow(5, { B: "ד", G: "kd", J: "TSK-004", F: "ממתין לאישור" }), // שניהם פתוחים -> כלום
    mkRow(6, { B: "ה", G: "ke", J: "TSK-099", F: "פעיל" }),      // נמחקה
    mkRow(7, { B: "ו", G: "kf", J: "TSK-005", F: "פעיל" }),      // משימה ידנית (לא מייל) -> לא נוגעים
    mkRow(8, { B: "ז", G: "kg", J: "נמחקה באפליקציה", F: "פעיל" }), // כבר סומנה -> לא נוגעים
  ];
  const state = { keys: rows.map((r) => L.hashKey(r.G)) };
  const p = L.planEmailSync({ rows, state, tasks });
  assert.deepEqual(p.writeF, [{ n: 2, taskId: "TSK-001" }]);
  assert.deepEqual(p.closeTasks, [{ n: 3, taskId: "TSK-002" }]);
  assert.deepEqual(p.markDeleted, [{ n: 6 }]);
  assert.equal(p.creates.length, 0);
  // השורה נמצאת לפי J, לא לפי מספר שורה: אותה משימה בשורה אחרת
  const moved = L.planEmailSync({ rows: [mkRow(40, { B: "א", G: "ka", J: "TSK-001", F: "פעיל" })], state, tasks });
  assert.deepEqual(moved.writeF, [{ n: 40, taskId: "TSK-001" }]);
});

test("סטטוסים סגורים/פתוחים", () => {
  ["בוצע", "הושלם", "סגור", "בוטל", "התעלם", " בוצע "].forEach((s) => assert.equal(L.isClosedStatus(s), true, s));
  ["ממתין לאישור", "פעיל", "", "בטיפול"].forEach((s) => assert.equal(L.isClosedStatus(s), false, s));
});

test("מזהה משימה הבא לא דורס תפוס, ומדלג על מזהים שהתנגשו", () => {
  assert.equal(L.nextTaskId(new Set(["TSK-001", "TSK-009", "משהו"])), "TSK-010");
  assert.equal(L.nextTaskId(new Set()), "TSK-001");
  assert.equal(L.nextUpdateId(["UPD-004", "UPD-002"]), "UPD-005");
});

test("normalizeRows: מדלג על ריקות, משלים עמודות חסרות ושומר מספרי שורה", () => {
  const rows = L.normalizeRows([["כותרות"], ["a", "b"], [], ["", "", "", "", "", "", "", "", "", ""], ["x", "y", "z", "", "", "", "", "", "", "TSK-001"]]);
  assert.deepEqual(rows.map((r) => r.n), [2, 5]);
  assert.equal(rows[1].J, "TSK-001");
  assert.equal(rows[0].C, "");
});

// ---- תמונת מצב ----
test("בניית תמונת מצב", () => {
  const tasks = [
    { id: "T1", name: "באיחור", owner: "לירן", status: "todo", dueDate: "2026-12-18", priority: "רגיל" },
    { id: "T2", name: "היום", owner: "לירן", status: "progress", dueDate: TODAY, dueTime: "10:00", priority: "רגיל" },
    { id: "T3", name: "בעוד 7", owner: "מורן", status: "todo", dueDate: "2026-12-27", priority: "רגיל" },
    { id: "T4", name: "בעוד 8", owner: "מורן", status: "todo", dueDate: "2026-12-28", priority: "רגיל" },
    { id: "T5", name: "ממתינה שקטה באיחור", owner: "לירן", status: "waiting", dueDate: "2026-12-01", nextCheckDate: "2026-12-30", priority: "רגיל" },
    { id: "T6", name: "הושלמה", owner: "לירן", status: "done", dueDate: "2026-12-01" },
    { id: "T7", name: "מהמייל", owner: "לירן", status: "todo", source: "email", priority: "דחוף", projectId: "P1" },
  ];
  const projects = [{ id: "P1", name: "פרויקט", owner: "לירן", status: "progress", priority: "רגיל" }, { id: "P2", name: "גמור", status: "done" }];
  const shopping = [{ name: "x", storeType: "סופר", status: "חסר" }, { name: "y", status: "חסר" }, { name: "z", storeType: "סופר-פארם", status: "בעגלה" }, { name: "w", storeType: "בית-אחר", status: "חסר" }];
  const snap = L.buildSnapshot({ tasks, projects, shopping, now: NOW, emailStats: { date: TODAY, created: 2, closed: 1, at: "20/12/2026 06:55" }, lastError: null });
  const s = Object.fromEntries(snap.summary.slice(1).map(([k, v]) => [k, v]));
  assert.equal(s["נכתב ב"], "20/12/2026 07:00");
  assert.equal(s["משימות פתוחות"], 6);
  assert.equal(s["באיחור"], 1);            // T1 (T5 שקטה לא נספרת)
  assert.equal(s["להיום"], 1);
  assert.equal(s["ב-7 הימים הקרובים"], 1); // T3 בלבד
  assert.equal(s["דחופות"], 3);            // T1 (איחור), T2 (היום), T7 (דחוף)
  assert.equal(s["ממתינות"], 1);
  assert.equal(s["משימות פתוחות שהגיעו מהמייל"], 1);
  assert.equal(s["פרויקטים פתוחים"], 1);
  assert.equal(s["קניות חסרות — סופר"], 2);      // כולל פריט בלי storeType
  assert.equal(s["קניות חסרות — סופר-פארם"], 0);
  assert.equal(s["קניות חסרות — בית-אחר"], 1);
  assert.match(s["סנכרון מייל אחרון"], /נוצרו היום 2 · נסגרו היום 1/);
  assert.equal(s["שגיאה אחרונה"], "אין");
  assert.equal(snap.tasksTab.length - 1, 6);                 // כל מה שאינו done
  assert.deepEqual(snap.tasksTab.slice(1, 4).map((r) => r[0]), ["באיחור", "מהמייל", "היום"]); // דחופות קודם: בלי שעה לפני 10:00 (כמו compareTasks)
  assert.equal(snap.tasksTab.at(-1)[0], "ממתינה שקטה באיחור"); // שקטה אחרונה
  assert.equal(snap.tasksTab.find((r) => r[0] === "מהמייל")[7], "מייל");
  assert.equal(snap.tasksTab.find((r) => r[0] === "מהמייל")[6], "פרויקט");
  assert.deepEqual(snap.projectsTab[1], ["פרויקט", "לירן", "בביצוע", "רגיל", 1, 1]);
  assert.equal(snap.projectsTab.length, 2);                  // הפרויקט הגמור לא נכנס
  // אין בתמונה שום נתון שלא אושר: אף שורה לא מכילה שם פריט קניות
  const flat = JSON.stringify(snap);
  ["\"x\"", "\"y\"", "\"z\"", "\"w\""].forEach((n) => assert.equal(flat.includes(n), false));
});

test("תמונת מצב: שגיאה אחרונה מוצגת, וסטטיסטיקה של יום אחר מתאפסת", () => {
  const snap = L.buildSnapshot({ tasks: [], projects: [], shopping: [], now: NOW, emailStats: { date: "2026-12-19", created: 5, closed: 5, at: "19/12/2026 10:00" }, lastError: { code: "403", part: "email", at: "t" } });
  const s = Object.fromEntries(snap.summary.slice(1));
  assert.match(s["שגיאה אחרונה"], /^403/);
  assert.match(s["סנכרון מייל אחרון"], /נוצרו היום 0 · נסגרו היום 0/);
});

test("שעה ותאריך לפי ישראל גם ליד חצות UTC", () => {
  assert.deepEqual(L.israelParts(new Date("2026-12-19T22:45:00Z")).date, "2026-12-20");
  assert.equal(L.israelParts(new Date("2026-12-20T04:29:00Z")).minutes, 6 * 60 + 29);
  assert.equal(L.israelParts(new Date("2026-12-20T04:30:00Z")).minutes, 6 * 60 + 30);
  assert.equal(L.israelParts(new Date("2026-07-01T03:30:00Z")).minutes, 6 * 60 + 30); // קיץ UTC+3
});

test("קוד שגיאה בלבד — בלי הודעה", () => {
  assert.equal(L.errorCode({ status: 403, message: "secret-sheet-id" }), "403");
  assert.equal(L.errorCode({ response: { status: 404 }, message: "x" }), "404");
  assert.equal(L.errorCode({ code: "ENOTFOUND", message: "host" }), "ENOTFOUND");
  assert.equal(L.errorCode({ code: 6 }), "6");
  assert.equal(L.errorCode(new Error("with secret/https://x")), "ERR");
  assert.equal(L.errorCode({ code: "has spaces and /slashes" }), "ERR");
});

test("\"ליצור\" על שורה סגורה: המשימה לא נסגרת מיד בחזרה; נסגרת רק אחרי שנפתחה בשורה וננסגרה שוב", () => {
  const key = "https://mail.google.com/h";
  const row = mkRow(2, { B: "ש", G: key, F: "בוצע", J: "ליצור" });
  const p1 = L.planEmailSync({ rows: [row], state: { keys: [] }, tasks: [] });
  assert.equal(p1.creates.length, 1);
  assert.deepEqual(p1.holdKeys, [L.hashKey(key)]);
  const task = { id: "TSK-001", source: "email", emailKey: key, status: "todo" };
  const closedRow = { ...row, J: "TSK-001" };
  const p2 = L.planEmailSync({ rows: [closedRow], state: { keys: p1.knownKeys, hold: p1.holdKeys }, tasks: [task] });
  assert.equal(p2.closeTasks.length, 0);
  assert.deepEqual(p2.holdKeys, [L.hashKey(key)]);
  const p3 = L.planEmailSync({ rows: [{ ...closedRow, F: "פעיל" }], state: { keys: p1.knownKeys, hold: p2.holdKeys }, tasks: [task] });
  assert.deepEqual(p3.holdKeys, []);
  const p4 = L.planEmailSync({ rows: [closedRow], state: { keys: p1.knownKeys, hold: p3.holdKeys }, tasks: [task] });
  assert.equal(p4.closeTasks.length, 1);
});
