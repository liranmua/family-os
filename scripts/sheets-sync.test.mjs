// בדיקות end-to-end ל-sheets-sync.mjs מול Firestore וטבלאות מדומים בזיכרון. נתונים בדויים בלבד.
import test from "node:test";
import assert from "node:assert/strict";
import { syncEmailSheet, writeDailySnapshot } from "./sheets-sync.mjs";

// ---- Firestore מדומה (רק מה שהמודול משתמש בו) ----
function fakeFirestore() {
  const cols = {};
  const writes = [];
  const col = (name) => (cols[name] ||= new Map());
  const snapOf = (m, id) => ({ exists: m.has(id), data: () => structuredClone(m.get(id)) });
  const famRef = {
    collection(name) {
      const m = col(name);
      return {
        doc(id) {
          return {
            async get() { return snapOf(m, id); },
            async set(data, opts) { writes.push(`${name}/${id}`); m.set(id, opts && opts.merge ? { ...(m.get(id) || {}), ...structuredClone(data) } : structuredClone(data)); },
            async create(data) {
              if (m.has(id) || (famRef.collisions && famRef.collisions.has(`${name}/${id}`))) throw Object.assign(new Error("exists"), { code: 6 });
              writes.push(`${name}/${id}`); m.set(id, structuredClone(data));
            },
            async update(data) { writes.push(`${name}/${id}`); m.set(id, { ...m.get(id), ...structuredClone(data) }); },
          };
        },
        async get() { const docs = [...m.entries()].map(([id, d]) => ({ id, data: () => structuredClone(d) })); return { size: docs.length, docs }; },
      };
    },
  };
  return { famRef, cols, writes };
}

// ---- טבלאות מדומות ----
function fakeSheets(initial = {}) {
  const tabs = new Map(Object.entries(initial));
  const log = { writes: 0, clears: 0 };
  const cellRe = /^'?([^'!]+)'?!([A-Z]+)(\d+)$/;
  return {
    tabs, log, failWrite: null,
    async getValues(_id, range) { const tab = /^'?([^'!]+)'?!/.exec(range)[1]; return structuredClone(tabs.get(tab) || []); },
    async writeValues(_id, data) {
      if (this.failWrite) { const e = this.failWrite; this.failWrite = null; throw e; }
      for (const { range, values } of data) {
        log.writes++;
        const m = cellRe.exec(range); const tab = m[1]; const col = m[2].charCodeAt(0) - 65; const row = +m[3] - 1;
        const rows = tabs.get(tab) || []; tabs.set(tab, rows);
        values.forEach((vals, i) => { const r = (rows[row + i] ||= []); vals.forEach((v, j) => { r[col + j] = v; }); });
      }
    },
    async clear(_id, range) { log.clears++; tabs.set(range.replace(/'/g, ""), []); },
    async ensureTabs(_id, titles) { titles.forEach((t) => { if (!tabs.has(t)) tabs.set(t, []); }); },
  };
}

const HEAD = ["נקלט", "שם", "תקציר", "תפקידים", "יעד", "סטטוס", "קישור", "סוג", "תאריך"];
const SECRET_ID = "SECRET-SHEET-ID-123";
const NOW = new Date("2026-12-20T05:00:00Z"); // 07:00 בישראל

function capture(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  return fn().finally(() => { console.log = orig; }).then((r) => ({ r, lines }));
}

const mkCtx = (fs, sheets, tasks = [], extra = {}) => ({ famRef: fs.famRef, sheets, tasks, shopping: [], now: NOW, env: { EMAIL_SHEET_ID: SECRET_ID, SNAPSHOT_SHEET_ID: SECRET_ID + "2" }, ...extra });

test("לא מוגדר: דילוג שקט, בלי כשל", async () => {
  const fs = fakeFirestore();
  const { r, lines } = await capture(async () => [await syncEmailSheet({ famRef: fs.famRef, tasks: [], env: {}, now: NOW }), await writeDailySnapshot({ famRef: fs.famRef, tasks: [], shopping: [], env: {}, now: NOW })]);
  assert.deepEqual(lines, ["email sync: not configured", "snapshot: not configured"]);
  assert.equal(fs.writes.length, 0);
  assert.equal(r[0].configured, false);
});

test("זרימה מלאה: הרצה ראשונה, יצירה, J, סגירה בשני הכיוונים, מחיקה, פרטיות הלוג", async () => {
  const fs = fakeFirestore();
  const rowsA = [
    ["01/12/2026", "שורה ישנה א", "תקציר סודי א", "", "", "פעיל", "https://mail.google.com/mail/#old1", "TASK", ""],
    ["02/12/2026", "שורה ישנה ב", "תקציר סודי ב", "", "", "בוצע", "https://mail.google.com/mail/#old2", "TASK", ""],
  ];
  const sheets = fakeSheets({ Projects: [HEAD, ...rowsA] });
  const tasks = [{ id: "TSK-001", name: "משימה ידנית", status: "todo" }];
  const allLogs = [];

  // 1) הרצה ראשונה: רק רישום
  let { r, lines } = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  allLogs.push(...lines);
  assert.equal(r.firstRun, true);
  assert.equal(fs.cols.tasks, undefined);
  assert.equal(sheets.log.writes, 0);
  assert.equal(fs.cols.meta.get("emailSync").keys.length, 2);
  assert.ok(!JSON.stringify(fs.cols.meta.get("emailSync")).includes("mail.google"), "קישורי מייל לא נשמרים ב-Firestore בגיבוב");

  // 2) שורה חדשה + "ליצור" על שורה ישנה
  sheets.tabs.get("Projects").push(["19/12/2026", "שורה חדשה", "תקציר סודי ג", "", "25/12/2026", "פעיל", "https://mail.google.com/mail/#new1", "TASK", "2026-12-30"]);
  sheets.tabs.get("Projects")[2][9] = "ליצור"; // שורה ישנה ב (סגורה) — מפורש
  ({ r, lines } = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks))));
  allLogs.push(...lines);
  assert.equal(r.created, 2);
  const created = [...fs.cols.tasks.values()];
  assert.deepEqual(created.map((t) => t.id).sort(), ["TSK-002", "TSK-003"]);
  const newTask = created.find((t) => t.name === "שורה חדשה");
  assert.equal(newTask.dueDate, "2026-12-30");
  assert.equal(newTask.source, "email");
  assert.equal(newTask.sourceUrl, "https://mail.google.com/mail/#new1");
  assert.equal(newTask.emailSummary, "תקציר סודי ג");
  assert.equal(sheets.tabs.get("Projects")[0][9], "Family OS", "כותרת J נכתבת");
  assert.deepEqual([sheets.tabs.get("Projects")[2][9], sheets.tabs.get("Projects")[3][9]], [created.find((t) => t.name === "שורה ישנה ב").id, newTask.id]);
  assert.equal(tasks.length, 3, "המשימות החדשות נוספו גם למערך שנטען");

  // 3) הרצה חוזרת: אין כפילות ואין כתיבות
  const w0 = sheets.log.writes;
  ({ r, lines } = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks))));
  allLogs.push(...lines);
  assert.equal(r.created, 0);
  assert.equal(fs.cols.tasks.size, 2);
  assert.equal(sheets.log.writes, w0);

  // 4) סגירה: המשימה החדשה סומנה done באפליקציה -> F "בוצע"; השורה הישנה א' נסגרה בטבלה ויש לה משימה (נוצרה ע"י "ליצור")
  tasks.find((t) => t.id === newTask.id).status = "done";
  const oldB = created.find((t) => t.name === "שורה ישנה ב");
  sheets.tabs.get("Projects")[1][5] = "הושלם"; // שורה ישנה א' — אין לה משימה, לא קורה כלום
  sheets.tabs.get("Projects")[2][5] = "פעיל";  // שורה ב' — נפתחה מחדש בטבלה, אבל המשימה פתוחה -> לא נוגעים
  ({ r, lines } = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks))));
  allLogs.push(...lines);
  assert.equal(r.sheetClosed, 1);
  assert.equal(sheets.tabs.get("Projects")[3][5], "בוצע");
  assert.equal(r.closedTasks, 0);
  // עכשיו: F בשורה ב' נסגר בטבלה והמשימה פתוחה -> done + updatesLog
  sheets.tabs.get("Projects")[2][5] = "סגור";
  ({ r, lines } = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks))));
  allLogs.push(...lines);
  assert.equal(r.closedTasks, 1);
  assert.equal(fs.cols.tasks.get(oldB.id).status, "done");
  const upd = [...fs.cols.updatesLog.values()][0];
  assert.deepEqual([upd.entityType, upd.entityId, upd.note], ["task", oldB.id, "נסגר בטבלת המיילים"]);
  // אין פתיחה מחדש: משימה done ושורה שחזרה ל"פעיל" -> F נכתב "בוצע" (כיוון פתוח->סגור בלבד), המשימה נשארת done
  sheets.tabs.get("Projects")[2][5] = "פעיל";
  await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  assert.equal(fs.cols.tasks.get(oldB.id).status, "done");
  assert.equal(sheets.tabs.get("Projects")[2][5], "בוצע");

  // 5) משימה שנמחקה באפליקציה
  fs.cols.tasks.delete(newTask.id);
  tasks.splice(tasks.findIndex((t) => t.id === newTask.id), 1);
  ({ r, lines } = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks))));
  allLogs.push(...lines);
  assert.equal(r.deleted, 1);
  assert.equal(sheets.tabs.get("Projects")[3][9], "נמחקה באפליקציה");
  const w1 = sheets.log.writes;
  await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  assert.equal(sheets.log.writes, w1, "לא נוגעים יותר בשורה");

  // פרטיות: הלוגים מכילים רק מספרים/קודים
  const all = allLogs.join("\n");
  ["שורה", "תקציר", "mail.google", SECRET_ID, "TSK-", "@"].forEach((s) => assert.equal(all.includes(s), false, `הלוג מכיל "${s}"`));
  assert.ok(allLogs.every((l) => /^email sync: [a-z0-9 ,()-]+$/.test(l)), allLogs.join(" | "));
});

test("כתיבת J נכשלה אחרי יצירה: ההרצה הבאה לא מכפילה, רק כותבת J; הכשל לא נזרק", async () => {
  const fs = fakeFirestore();
  const sheets = fakeSheets({ Projects: [HEAD, ["01/12/2026", "ישנה", "", "", "", "פעיל", "https://mail.google.com/#o", "TASK", ""]] });
  const tasks = [];
  await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  sheets.tabs.get("Projects").push(["19/12/2026", "חדשה", "", "", "", "פעיל", "https://mail.google.com/#n", "TASK", ""]);
  sheets.failWrite = Object.assign(new Error("boom SECRET-SHEET-ID-123"), { status: 403 });
  let out = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  assert.equal(out.r.error, true);
  assert.deepEqual(out.lines, ["email sync: failed (403)"]);
  assert.equal(fs.cols.tasks.size, 1);
  const err = fs.cols.meta.get("sheetsSync").lastError;
  assert.deepEqual([err.code, err.part], ["403", "email"]);
  assert.equal(Object.keys(err).sort().join(), "at,code,part", "קוד וזמן בלבד");
  out = await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  assert.equal(fs.cols.tasks.size, 1, "אין כפילות");
  assert.equal(out.r.adopted, 1);
  assert.equal(sheets.tabs.get("Projects")[2][9], "TSK-001");
  assert.equal(fs.cols.meta.get("sheetsSync").lastError, null, "שגיאה נמחקת אחרי הצלחה");
});

test("התנגשות מזהה ב-create(): עוברים למזהה הבא ולא דורסים", async () => {
  const fs = fakeFirestore();
  fs.famRef.collisions = new Set(["tasks/TSK-001"]); // האפליקציה תפסה אותו באותו רגע
  const sheets = fakeSheets({ Projects: [HEAD, ["01/12/2026", "ישנה", "", "", "", "פעיל", "https://mail.google.com/#o", "TASK", ""]] });
  const tasks = [];
  await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  sheets.tabs.get("Projects")[1][9] = "ליצור";
  await capture(() => syncEmailSheet(mkCtx(fs, sheets, tasks)));
  assert.deepEqual([...fs.cols.tasks.keys()], ["TSK-002"]);
});

test("dry run: מחשב ומדפיס מספרים, לא כותב לשום מקום", async () => {
  const fs = fakeFirestore();
  const sheets = fakeSheets({ Projects: [HEAD, ["01/12/2026", "ישנה", "", "", "", "פעיל", "https://mail.google.com/#o", "TASK", "ליצור"]] });
  const ctx = mkCtx(fs, sheets, [], { dryRun: true });
  const a = await capture(() => syncEmailSheet(ctx));
  assert.match(a.lines[0], /first run, recorded 1 existing rows \(dry run\)/);
  // גם עם מצב קיים: לא נוצרות משימות
  fs.cols.meta = new Map([["emailSync", { keys: [] }]]);
  const b = await capture(() => syncEmailSheet(mkCtx(fs, sheets, [], { dryRun: true })));
  assert.equal(b.r.created, 1);
  assert.equal(fs.cols.tasks, undefined);
  assert.equal(sheets.log.writes, 0);
  const snap = await capture(() => writeDailySnapshot(mkCtx(fs, sheets, [], { dryRun: true })));
  assert.match(snap.lines[0], /would write .*dry run/);
  assert.equal(sheets.log.clears, 0);
  assert.equal(fs.writes.length, 0, "אפילו לא meta");
});

// ---- תמונת מצב ----
test("תמונת מצב: לא לפני 06:30; כותבת פעם ביום; נסגרת רק אחרי הצלחה; כשל -> ניסיון בהרצה הבאה", async () => {
  const fs = fakeFirestore();
  fs.cols.projects = new Map([["P1", { name: "פרויקט סודי", status: "progress", owner: "לירן", priority: "רגיל" }]]);
  const sheets = fakeSheets();
  const tasks = [{ id: "TSK-001", name: "משימה סודית", owner: "לירן", status: "todo", dueDate: "2026-12-20", priority: "רגיל", projectId: "P1" }];
  const mk = (now) => mkCtx(fs, sheets, tasks, { now, shopping: [{ name: "חלב סודי", storeType: "סופר", status: "חסר" }] });

  let o = await capture(() => writeDailySnapshot(mk(new Date("2026-12-20T04:29:00Z")))); // 06:29
  assert.equal(o.r.due, false);
  assert.equal(sheets.tabs.size, 0);

  // כשל: ההרצה לא נסגרת
  const real = sheets.clear.bind(sheets);
  sheets.clear = async () => { throw Object.assign(new Error("SECRET-SHEET-ID-1232"), { status: 500 }); };
  o = await capture(() => writeDailySnapshot(mk(new Date("2026-12-20T04:30:00Z")))); // 06:30
  assert.deepEqual(o.lines, ["snapshot: failed (500)"]);
  assert.equal(fs.cols.meta.get("sheetsSync").snapshotDate, undefined);

  sheets.clear = real;
  o = await capture(() => writeDailySnapshot(mk(new Date("2026-12-20T04:35:00Z"))));
  assert.equal(o.r.written, true);
  assert.deepEqual(o.lines, ["snapshot: written (tasks 1, projects 1)"]);
  assert.deepEqual([...sheets.tabs.keys()].sort(), ["סיכום", "פרויקטים", "משימות"].sort());
  const summary = Object.fromEntries(sheets.tabs.get("סיכום").slice(1));
  assert.equal(summary["משימות פתוחות"], 1);
  assert.equal(summary["להיום"], 1);
  assert.equal(summary["קניות חסרות — סופר"], 1);
  assert.equal(summary["שגיאה אחרונה"], "אין", "כשל קודם של תמונת המצב עצמה לא מוצג בה");
  assert.equal(fs.cols.meta.get("sheetsSync").snapshotDate, "2026-12-20");
  assert.equal(fs.cols.meta.get("sheetsSync").lastError, null);
  assert.ok(!JSON.stringify([...sheets.tabs.values()]).includes("חלב סודי"), "שמות פריטי קניות לא בתמונה");

  const before = sheets.log.writes;
  o = await capture(() => writeDailySnapshot(mk(new Date("2026-12-20T08:00:00Z"))));
  assert.equal(o.r.due, false);
  assert.equal(sheets.log.writes, before, "פעם ביום");
  // יום חדש -> כותבת שוב
  o = await capture(() => writeDailySnapshot(mk(new Date("2026-12-21T05:00:00Z"))));
  assert.equal(o.r.written, true);
});

test("שגיאת מייל אחרונה מופיעה בתמונת המצב (קוד בלבד)", async () => {
  const fs = fakeFirestore();
  const sheets = fakeSheets({ Projects: [HEAD] });
  const ctx = mkCtx(fs, sheets, []);
  sheets.getValues = async () => { throw Object.assign(new Error("x"), { status: 404 }); };
  await capture(() => syncEmailSheet(ctx));
  await capture(() => writeDailySnapshot(ctx));
  const summary = Object.fromEntries(sheets.tabs.get("סיכום").slice(1));
  assert.match(summary["שגיאה אחרונה"], /^404 \(email/);
  assert.equal(JSON.stringify(summary).includes("SECRET"), false);
});

test("קריאות Firestore שהמודול מוסיף: 2 להרצה רגילה; בתמונת מצב + פרויקטים", async () => {
  const fs = fakeFirestore();
  fs.cols.projects = new Map([["P1", { name: "א" }], ["P2", { name: "ב" }], ["P3", { name: "ג" }]]);
  const sheets = fakeSheets({ Projects: [HEAD] });
  const ctx = mkCtx(fs, sheets, [], { now: new Date("2026-12-20T03:00:00Z") }); // 05:00 — לפני התמונה
  await capture(async () => { await syncEmailSheet(ctx); await writeDailySnapshot(ctx); });
  assert.equal(ctx.reads, 2, "meta/emailSync + meta/sheetsSync");
  const ctx2 = mkCtx(fs, sheets, [], { now: new Date("2026-12-20T05:00:00Z") });
  await capture(async () => { await syncEmailSheet(ctx2); await writeDailySnapshot(ctx2); });
  assert.equal(ctx2.reads, 2 + 3, "ביום תמונת המצב: + פרויקט אחד לכל קריאה");
});

test("הקריאה לטבלה שולחת UNFORMATTED_VALUE + SERIAL_NUMBER, ותאריכים מספריים מפוענחים (לוקאל אמריקאי)", async () => {
  const fs = fakeFirestore();
  const calls = [];
  const SERIAL = 46374.489583333336; // 12/18/2026 11:45:00
  const values = [
    HEAD,
    [SERIAL, "שורה ישנה", "", "", "לא צוין", "פעיל", "", "TASK", SERIAL],
  ];
  const request = async ({ method, url, data, params }) => {
    calls.push({ method, url: String(url).replace(/spreadsheets\/[^/]+/, "spreadsheets/ID"), params, data });
    return { data: method === "GET" && /\/values\//.test(url) ? { values: structuredClone(values) } : {} };
  };
  const ctxFor = () => ({ famRef: fs.famRef, request, tasks: [], shopping: [], now: NOW, env: { EMAIL_SHEET_ID: SECRET_ID } });
  // הרצה ראשונה: רושמת (מפתח שורה ללא קישור נבנה מ-A כטקסט אמריקאי)
  await capture(() => syncEmailSheet(ctxFor()));
  const get = calls.find((c) => c.method === "GET");
  assert.equal(get.params.valueRenderOption, "UNFORMATTED_VALUE");
  assert.equal(get.params.dateTimeRenderOption, "SERIAL_NUMBER");
  assert.equal(get.params.majorDimension, "ROWS");
  const { hashKey } = await import("./sheets-logic.mjs");
  assert.deepEqual(fs.cols.meta.get("emailSync").keys, [hashKey("12/18/2026 11:45:00|שורה ישנה")]);
  // "ליצור": E טקסט לא הופך לתאריך, I סריאלי כן
  values[1][9] = "ליצור";
  const tasks = [];
  await capture(() => syncEmailSheet({ ...ctxFor(), tasks }));
  const t = [...fs.cols.tasks.values()][0];
  assert.equal(t.dueDate, "2026-12-18");
  assert.equal(t.emailKey, "12/18/2026 11:45:00|שורה ישנה");
  // בלי I: E טקסט -> אין תאריך; E סריאלי -> תאריך
  const mk = (e, i) => [HEAD, ["12/01/2026 8:00:00", "שורה", "", "", e, "פעיל", "", "TASK", i, "ליצור"]];
  for (const [e, i, want] of [["בהקדם האפשרי", "", null], ["בערך ספטמבר 2027", "", null], [46645, "", "2027-09-15"], ["12/18/2026", "", null]]) {
    const fsx = fakeFirestore();
    fsx.cols.meta = new Map([["emailSync", { keys: [] }]]);
    const vals = mk(e, i);
    const req = async ({ method, url }) => ({ data: method === "GET" && /\/values\//.test(url) ? { values: structuredClone(vals) } : {} });
    await capture(() => syncEmailSheet({ famRef: fsx.famRef, request: req, tasks: [], shopping: [], now: NOW, env: { EMAIL_SHEET_ID: SECRET_ID } }));
    assert.equal([...fsx.cols.tasks.values()][0].dueDate, want, `E=${JSON.stringify(e)}`);
  }
});
