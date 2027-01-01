// בדיקות לכתיבה לגיליון מול גיליון מדומה: הצלחה וכל מצבי הכשל. נתונים בדויים בלבד.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFinanceClient } from "../app/js/finance-sheet.js";
import { monthIndex, serialOfMonth, serialOfDate, parseRecords, parseExtra } from "../app/js/finance-model.js";
import { createFakeSheets } from "./fake-sheets.mjs";

const mi = (y, m) => monthIndex(y, m - 1);
function setup(hook) {
  const fake = createFakeSheets();
  fake.hook = hook || null;
  const tokens = { asked: 0, invalidated: 0, value: "t" };
  const client = createFinanceClient({
    getSheetId: () => "fake-sheet",
    fetchImpl: fake.fetch,
    getToken: async () => { tokens.asked++; return tokens.value; },
    invalidateToken: () => { tokens.invalidated++; },
    now: () => new Date(Date.UTC(2026, 3, 5, 9, 0, 0)),
  });
  const writes = () => fake.calls.filter((c) => c.method === "POST");
  const records = () => parseRecords(fake.tabs["רשומות חודשיות"]).rows;
  const log = () => fake.tabs["יומן שינויים"].slice(1);
  return { fake, client, tokens, writes, records, log };
}
const seen = (r) => ({ mi: r.mi, item: r.item, amount: r.amount, note: r.note });

test("הוספה: מזהה הבא, מספר סריאלי, RAW, מקור ורישום ביומן", async () => {
  const s = setup();
  const before = s.records().length;
  const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "אשראי דנה 1111", amount: 1234, note: "=HYPERLINK(1)" }]);
  assert.deepEqual([res.status, res.added, res.logFailed], ["ok", 1, false]);
  const row = s.records().at(-1);
  assert.equal(s.records().length, before + 1);
  assert.deepEqual([row.id, row.mi, row.amount, row.source, row.note], ["R000026", mi(2026, 4), 1234, "אפליקציה", "=HYPERLINK(1)"]);
  assert.equal(s.fake.tabs["רשומות חודשיות"].at(-1)[0], serialOfMonth(mi(2026, 4)));
  const appendCall = s.writes()[0].url;
  assert.match(appendCall, /valueInputOption=RAW/);
  assert.equal(s.log().length, 1);
  assert.deepEqual([s.log()[0][1], s.log()[0][4], s.log()[0][5], s.log()[0][7]], ["הוספה", "אשראי דנה 1111", "אפריל 2026", "1234 | =HYPERLINK(1)"]);
});

test("כמה שינויים יחד: בקשת הוספה אחת, עדכון אחד ורישום אחד", async () => {
  const s = setup();
  const target = s.records()[0];
  const res = await s.client.saveRecords([
    { type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" },
    { type: "add", mi: mi(2026, 4), item: "משכורת ב", amount: 2, note: "" },
    { type: "update", id: target.id, expected: seen(target), next: { ...seen(target), amount: 777 } },
  ]);
  assert.deepEqual([res.status, res.added, res.updated], ["ok", 2, 1]);
  assert.equal(s.writes().length, 3); // append רשומות, batchUpdate, append יומן
  assert.deepEqual(s.records().slice(-2).map((r) => r.id), ["R000026", "R000027"]);
  assert.equal(s.records()[0].amount, 777);
  assert.equal(s.log().length, 3);
});

test("כפילות פריט-חודש: לא כותבים בלי אישור; עם אישור — מוסיפים", async () => {
  const s = setup();
  const change = { type: "add", mi: mi(2026, 1), item: "משכורת א", amount: 50, note: "" };
  const res = await s.client.saveRecords([change]);
  assert.equal(res.status, "exists");
  assert.equal(res.existing.length, 1);
  assert.equal(s.writes().length, 0);
  assert.equal((await s.client.saveRecords([{ ...change, allowExisting: true }])).status, "ok");
});

test("הערך השתנה בינתיים: לא כותבים ומחזירים את הערך החדש", async () => {
  const s = setup();
  const target = s.records()[0];
  s.fake.tabs["רשומות חודשיות"][1][2] = 4321; // מישהו שינה בגיליון
  const res = await s.client.saveRecords([
    { type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" },
    { type: "update", id: target.id, expected: seen(target), next: { ...seen(target), amount: 5 } },
  ]);
  assert.equal(res.status, "conflict");
  assert.equal(res.current.amount, 4321);
  assert.equal(s.writes().length, 0); // גם ההוספה לא נכתבה
  assert.equal((await s.client.deleteRecord(target.id, seen(target))).status, "conflict");
  assert.equal(s.writes().length, 0);
});

test("עדכון לפי מזהה גם אחרי שהשורות זזו", async () => {
  const s = setup();
  const target = s.records()[3];
  s.fake.tabs["רשומות חודשיות"].splice(1, 0, [serialOfMonth(mi(2026, 1)), "גינון", 9, "", "", "R500000"]);
  const res = await s.client.saveRecords([{ type: "update", id: target.id, expected: seen(target), next: { ...seen(target), amount: 111 } }]);
  assert.equal(res.status, "ok");
  assert.equal(s.records().find((r) => r.id === target.id).amount, 111);
  assert.equal(s.records()[0].amount, 9);
});

test("מזהה חסר או כפול: לא כותבים", async () => {
  const s = setup();
  const target = s.records()[0];
  const change = (id) => [{ type: "update", id, expected: seen(target), next: { ...seen(target), amount: 5 } }];
  assert.equal((await s.client.saveRecords(change("R999999"))).status, "notFound");
  s.fake.tabs["רשומות חודשיות"].push([...s.fake.tabs["רשומות חודשיות"][1]]);
  assert.equal((await s.client.saveRecords(change(target.id))).status, "duplicate");
  assert.equal((await s.client.deleteRecord(target.id, seen(target))).status, "duplicate");
  assert.equal(s.writes().length, 0);
});

test("שני מכשירים קיבלו אותו מזהה: שלנו מוחלף", async () => {
  const s = setup();
  s.fake.hook = (req) => {
    if (req.method === "POST" && req.url.includes(":append") && req.url.includes("רשומות")) {
      s.fake.hook = null;
      s.fake.tabs["רשומות חודשיות"].push([serialOfMonth(mi(2026, 4)), "גינון", 1, "", "", "R000026"]);
    }
    return null;
  };
  const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 3, note: "" }]);
  assert.equal(res.status, "ok");
  const ids = s.records().map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.match(s.log()[0][3], /R000027/);
});

test("מחיקה: שורה אחת בלבד, עם רישום", async () => {
  const s = setup();
  const target = s.records()[2];
  const before = s.records().length;
  const res = await s.client.deleteRecord(target.id, seen(target));
  assert.equal(res.status, "ok");
  assert.equal(s.records().length, before - 1);
  assert.ok(!s.records().some((r) => r.id === target.id));
  const del = s.writes()[0].body.requests[0].deleteDimension.range;
  assert.equal(del.endIndex - del.startIndex, 1);
  assert.deepEqual([s.log()[0][1], s.log()[0][6]], ["מחיקה", target.amount]);
});

test("ולידציה לפני כתיבה", async () => {
  const s = setup();
  const add = (patch) => s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "", ...patch }]);
  for (const patch of [{ amount: -1 }, { amount: NaN }, { item: "לא קיים" }, { mi: mi(1999, 1) }, { mi: mi(2101, 1) }, { note: "א".repeat(201) }]) {
    assert.equal((await add(patch)).status, "invalid", JSON.stringify(patch));
  }
  assert.equal(s.writes().length, 0);
  assert.equal((await add({ item: "גינון", amount: -5 })).status, "ok"); // שלילי מותר בהקצאות
});

test("401: טוקן חדש וניסיון חוזר, בלי כתיבה כפולה", async () => {
  let failed = false;
  const s = setup((req) => (req.method === "POST" && !failed ? ((failed = true), { status: 401 }) : null));
  const before = s.records().length;
  const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" }]);
  assert.equal(res.status, "ok");
  assert.equal(s.tokens.invalidated, 1);
  assert.equal(s.records().length, before + 1);
});

test("401 שנשאר, 403, ובלי טוקן: שגיאה ולא כותבים", async () => {
  for (const status of [401, 403, 404]) {
    const s = setup(() => ({ status }));
    const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" }]);
    assert.deepEqual([res.status, res.httpStatus], ["error", status]);
    assert.equal(s.writes().length, 0);
  }
  const s = setup();
  s.tokens.value = null;
  assert.equal((await s.client.load()).httpStatus, 401);
  assert.equal(s.fake.calls.length, 0);
});

test("רשת נפלה בזמן כתיבה: 'לא ברור אם נשמר'", async () => {
  const s = setup((req) => (req.method === "POST" ? "throw" : null));
  const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" }]);
  assert.equal(res.status, "unknown");
});

test("מבנה שבור: לא כותבים", async () => {
  const s = setup();
  s.fake.tabs["רשומות חודשיות"][0][5] = "שם אחר";
  const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" }]);
  assert.equal(res.status, "structure");
  delete s.fake.tabs["מקומות וייעודים"];
  const s2 = setup();
  delete s2.fake.tabs["מקומות וייעודים"];
  assert.equal((await s2.client.setFixed({ item: "משכנתא", mi: mi(2026, 4), amount: 1, expected: 4666 })).status, "structure");
  assert.equal(s.writes().length + s2.writes().length, 0);
});

test("רישום ביומן נכשל: הכתיבה נשמרת והכשל מדווח", async () => {
  const s = setup((req) => (req.method === "POST" && req.url.includes("יומן") ? { status: 500 } : null));
  const res = await s.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" }]);
  assert.deepEqual([res.status, res.logFailed], ["ok", true]);
  const s2 = setup();
  s2.fake.tabs["יומן שינויים"][0][0] = "משהו";
  assert.equal((await s2.client.saveRecords([{ type: "add", mi: mi(2026, 4), item: "משכורת א", amount: 1, note: "" }])).logFailed, true);
});

test("סכום קבוע מהחודש והלאה: שורה חדשה בשורה הריקה הראשונה", async () => {
  const s = setup();
  const res = await s.client.setFixed({ item: "משכנתא", mi: mi(2026, 5), amount: 4999, expected: 4666 });
  assert.equal(res.status, "ok");
  assert.deepEqual(s.fake.tabs["מקומות וייעודים"][7].slice(2, 5), ["משכנתא", 4999, serialOfMonth(mi(2026, 5))]);
  assert.equal(s.log()[0][1], "סכום קבוע");
});

test("סכום קבוע: אותו חודש מעדכן את השורה הקיימת; ערך שהשתנה — לא כותבים", async () => {
  const s = setup();
  const rows = s.fake.tabs["מקומות וייעודים"].length;
  assert.equal((await s.client.setFixed({ item: "משכנתא", mi: mi(2026, 3), amount: 4888, expected: 4666 })).status, "ok");
  assert.equal(s.fake.tabs["מקומות וייעודים"].length, rows); // לא נוספה שורה
  assert.equal(s.fake.tabs["מקומות וייעודים"][6][3], 4888);
  assert.equal((await s.client.setFixed({ item: "משכנתא", mi: mi(2026, 3), amount: 1, expected: 4666 })).status, "conflict");
  assert.equal((await s.client.setFixed({ item: "משכורת א", mi: mi(2026, 3), amount: 1, expected: null })).status, "invalid");
});

test("סכום קבוע: טבלה מלאה", async () => {
  const s = setup();
  const t = s.fake.tabs["מקומות וייעודים"];
  while (t.length < 60) t.push([]);
  // כל שורה בטבלת הסכומים הקבועים (עמודות C–E) תפוסה
  for (const row of t.slice(3)) if (!row[2]) { row[0] ??= ""; row[1] ??= ""; row[2] = "אחר"; row[3] = 1; row[4] = 1; }
  assert.equal((await s.client.setFixed({ item: "משכנתא", mi: mi(2026, 5), amount: 1, expected: 4666 })).status, "full");
});

test("נוספות: הוספה, תווית חדשה, ונוסחה כתווית נדחית", async () => {
  const s = setup();
  const entry = { serial: serialOfDate(2026, 3, 3), type: "הוצאה", label: "אופניים", amount: 80, note: "" };
  assert.equal((await s.client.saveExtra({ entry: { ...entry, label: "=1" }, newLabel: true })).status, "invalid");
  assert.equal((await s.client.saveExtra({ entry: { ...entry, label: "מציאות" }, newLabel: true })).status, "invalid");
  assert.equal((await s.client.saveExtra({ entry })).status, "invalid"); // לא ברשימה
  assert.equal(s.writes().length, 0);
  assert.equal((await s.client.saveExtra({ entry, newLabel: true })).status, "ok");
  assert.equal(s.fake.tabs["מקומות וייעודים"][5][7], "אופניים");
  assert.deepEqual(s.fake.tabs["הכנסות והוצאות נוספות"].at(-1), [entry.serial, "הוצאה", "אופניים", 80, "", "אפליקציה 05/04/2026"]);
});

test("נוספות: עריכה ומחיקה לפי התוכן; שורה שהשתנתה — לא כותבים", async () => {
  const s = setup();
  const rows = () => parseExtra(s.fake.tabs["הכנסות והוצאות נוספות"].slice(3)).rows;
  const first = rows()[0];
  const entry = { serial: first.serial, type: first.type, label: first.label, amount: 350, note: "עודכן" };
  assert.equal((await s.client.saveExtra({ entry, expected: first })).status, "ok");
  assert.equal(rows()[0].amount, 350);
  assert.equal((await s.client.saveExtra({ entry, expected: first })).status, "conflict");
  assert.equal((await s.client.deleteExtra(first)).status, "conflict");
  assert.equal((await s.client.deleteExtra(rows()[0])).status, "ok");
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].label, "תיקונים");
});

test("load: כל החלקים, וחלק שבור בלבד הוא null", async () => {
  const s = setup();
  s.fake.tabs["פריטים"][0][0] = "x";
  const res = await s.client.load();
  assert.equal(res.status, "ok");
  assert.equal(res.data.items, null);
  assert.ok(res.data.records.rows.length);
  assert.equal(s.writes().length, 0);
});
