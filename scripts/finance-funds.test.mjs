// בדיקות ללשונית "קופות" (Family_OS_Finance_Funds_Brief.md). נתונים בדויים בלבד (הריפו ציבורי).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../app/js/finance-model.js";
import { fictionalTabs, createFakeSheets } from "./fake-sheets.mjs";
import { createFinanceClient } from "../app/js/finance-sheet.js";

const day = (y, m, d) => M.serialOfDate(y, m - 1, d);
const TODAY = day(2026, 3, 31);
function load(tabs = fictionalTabs()) {
  return {
    lists: M.parseLists(tabs["מקומות וייעודים"]),
    moves: M.parseTransfers(tabs["תנועות כסף"])?.rows,
    updates: M.parseUpdates(tabs["עדכונים תקופתיים"])?.rows,
    status: M.parseStatusFunds(tabs["מצב כספים"]),
  };
}
const byName = (list, name) => list.find((x) => x.name === name);

test("מקומות וייעודים: רשימות לפי כותרת, ושתי עמודות 'ייעוד' לפי הסדר", () => {
  const { lists } = load();
  assert.deepEqual(lists.purposes, ["שונות", "טלסקופ", "אקווריום"]);
  assert.deepEqual(lists.statuses, ["מתוכנן", "בוצע"]);
  assert.deepEqual(byName(lists.periodic, "קופת בדיקה"), { name: "קופת בדיקה", purpose: "אקווריום", range: "ארוך", frequency: "שנתי" });
  assert.deepEqual(byName(lists.places, "קופה - טלסקופ"), { name: "קופה - טלסקופ", type: "קופה", balance: 1357 });
  assert.equal(byName(lists.places, 'עו"ש').balance, null);
  // אותה לשונית ממשיכה לשרת את מסך הכספים הקיים
  assert.equal(M.parsePlaces(fictionalTabs()["מקומות וייעודים"]).fixed.rows.filter((r) => !r.empty).length, 4);
});

test("כותרת חסרה = null (מבנה השתנה), גם כשיש רק עמודת 'ייעוד' אחת", () => {
  const tabs = fictionalTabs();
  const header = tabs["מקומות וייעודים"][2];
  header[header.lastIndexOf("ייעוד")] = "משהו";
  assert.equal(M.parseLists(tabs["מקומות וייעודים"]), null);
  assert.equal(M.parseTransfers([["תאריך", "מ־", "אל־", "סכום"]]), null);
  assert.equal(M.parseUpdates([["תאריך", "סוג", "פריט"]]), null);
  assert.equal(M.parseStatusFunds([["קופות"], ["קופה", "יתרה"]]), null);
  assert.equal(M.parseTransfers(null), null);
});

test("תנועות: עמודות לפי שם ולא לפי מיקום, מקף רגיל או עברי, ומספרי שורות של הגיליון", () => {
  const t = M.parseTransfers([["x"], ["הערה", "סטטוס", "ייעוד", "סכום", "אל-", "מ-", "תאריך"], [], ["ה", "בוצע", "כ", 5, "ב", "א", day(2026, 1, 2)]]);
  assert.equal(t.headerRow, 2);
  assert.deepEqual(t.rows, [{ row: 4, serial: day(2026, 1, 2), from: "א", to: "ב", amount: 5, purpose: "כ", status: "בוצע", note: "ה" }]);
  assert.equal(load().moves[0].row, 5);
});

test("קופות: יתרה מהגיליון, מתוכנן נטו, צפוי וסה\"כ", () => {
  const { lists, moves } = load();
  const s = M.fundsSummary(lists, moves);
  assert.deepEqual(s.funds.map((f) => [f.name, f.purpose, f.balance, f.planned, f.expected]), [
    ["קופה - טלסקופ", "טלסקופ", 1357, 264, 1621],
    ["קופה - טלסקופ (ב)", "טלסקופ", 2468, 0, 2468],
    ["קופה - אקווריום", "אקווריום", 731, 211, 942],
  ]);
  assert.deepEqual(s.total, { balance: 4556, planned: 475, expected: 5031 });
  assert.equal(s.missing, 0);
});

test("התאמה מול טבלת 'קופות' ב'מצב כספים'", () => {
  const { lists, moves, status } = load();
  const s = M.fundsSummary(lists, moves);
  assert.deepEqual(s.total, status.total);
  assert.deepEqual(status.funds, s.funds.map(({ name, balance, planned, expected }) => ({ name, balance, planned, expected })));
});

test("התאמה: מדווחת ערך שונה וקופה שקיימת רק בצד אחד", () => {
  const { lists, moves, status } = load();
  const s = M.fundsSummary(lists, moves);
  assert.deepEqual(M.compareFunds(s, status).diffs, []);
  status.funds[0].balance = 1;
  status.funds.splice(1, 1, { name: "קופה - אחרת", balance: 0, planned: 0, expected: 0 });
  assert.deepEqual(M.compareFunds(s, status).diffs.map((d) => [d.name, d.what ?? d.app]), [
    ["קופה - טלסקופ", "balance"], ["קופה - טלסקופ (ב)", true], ["קופה - אחרת", false],
  ]);
});

test("הטעינה של המסך קוראת את ארבע לשוניות הקופות, ולא את 'חסכונות'", async () => {
  const fake = createFakeSheets();
  const client = createFinanceClient({ getSheetId: () => "fake", fetchImpl: fake.fetch, getToken: async () => "t", invalidateToken() {} });
  const res = await client.load();
  assert.equal(res.status, "ok");
  assert.equal(res.data.lists.places.length, 6);
  assert.equal(res.data.transfers.rows.length, 9);
  assert.equal(res.data.updates.rows.length, 5);
  assert.equal(res.data.status.funds.length, 3);
  assert.ok(!fake.calls.some((c) => c.url.includes("חסכונות'!")));
});

test("יתרה שאינה מספר: לא מנחשים אפס, והקופה נספרת כחסרה", () => {
  const tabs = fictionalTabs();
  tabs["מקומות וייעודים"][5][9] = "#REF!";
  const { lists, moves } = load(tabs);
  const s = M.fundsSummary(lists, moves);
  assert.deepEqual([s.funds[0].balance, s.funds[0].expected, s.funds[0].planned, s.missing, s.total.balance], [null, null, 264, 1, 3199]);
});

test("ייעוד קופה: לפי השם, ואם אין התאמה — לפי ההעברה האחרונה אליה", () => {
  const { moves } = load();
  assert.equal(M.fundPurpose("קופה - טלסקופ (ב)", ["טלסקופ"], moves), "טלסקופ");
  assert.equal(M.fundPurpose("קופה - טלסקופ", ["שונות"], moves), "טלסקופ");
  assert.equal(M.fundPurpose("קופה - אחרת", ["שונות"], moves), "");
});

test("ביניים לפי ייעוד: בוצע = יש עכשיו, מתוכנן להיכנס ולצאת בנפרד", () => {
  const { lists, moves } = load();
  const s = M.interimSummary(lists, moves);
  assert.ok(s.found);
  assert.deepEqual(s.rows.map((r) => [r.purpose, r.has, r.plannedIn, r.plannedOut, r.expected]), [
    ["שונות", 0, 263, 0, 263],
    ["טלסקופ", 319, 0, 0, 319],
    ["אקווריום", 713, 0, 211, 502],
  ]);
  assert.deepEqual(s.total, { has: 1032, plannedIn: 263, plannedOut: 211, expected: 1084 });
});

test("ביניים: ייעוד שלא ברשימה לא נעלם", () => {
  const tabs = fictionalTabs();
  tabs["תנועות כסף"].push([day(2026, 3, 2), 'עו"ש', "ביניים (מעבר)", 41, "חדש", "בוצע", ""]);
  const { lists, moves } = load(tabs);
  const s = M.interimSummary(lists, moves);
  assert.equal(s.rows.at(-1).purpose, "חדש");
  assert.equal(s.total.has, 1073);
});

test("תנועות: מתוכננות בנפרד (הקרובה ראשונה), ואחריהן 10 האחרונות", () => {
  const { moves } = load();
  const v = M.transferViews(moves);
  assert.deepEqual(v.planned.map((t) => t.amount), [431, 167, 263, 211]);
  assert.deepEqual(v.recent.map((t) => t.row), [9, 8, 7, 6, 5]);
  const many = Array.from({ length: 14 }, (_, i) => ({ row: i + 5, serial: day(2026, 1, i + 1), status: "בוצע" }));
  assert.deepEqual(M.transferViews(many).recent.map((t) => t.row), [18, 17, 16, 15, 14, 13, 12, 11, 10, 9]);
});

test("עדכון יתרה אחרון מול התדירות; יעדים לא נכללים; רק שורות 'יתרה' נספרות", () => {
  const { lists, updates } = load();
  const f = M.balanceFreshness(lists, updates, TODAY);
  assert.deepEqual(f.map((x) => [x.name, x.days, x.stale]), [
    ['עו"ש', 11, false],
    ["פנקס לדוגמה א", 58, true],
    ["קרן בדויה", 85, false],
    ["קופת בדיקה", null, true],
  ]);
});

test("סף ההתיישנות: בדיוק בסף עדיין עדכני; תדירות 'כשמשתנה' לא מתיישנת", () => {
  const lists = { periodic: [{ name: "א", frequency: "חודשי", range: "" }, { name: "ב", frequency: "כשמשתנה", range: "" }] };
  const at = (d) => M.balanceFreshness(lists, [{ kind: "יתרה", item: "א", serial: TODAY - d }], TODAY);
  assert.equal(at(35)[0].stale, false);
  assert.equal(at(36)[0].stale, true);
  assert.equal(at(1)[1].stale, false);
});

// ---- כתיבה (שלב 3) — מול הגיליון המדומה בלבד ----
const MOVES = "תנועות כסף", UPDATES = "עדכונים תקופתיים", PLACES = "מקומות וייעודים", LOG = "יומן שינויים";
const april = M.serialOfDate(2026, 3, 20);
const newMove = (patch = {}) => ({ serial: april, from: 'עו"ש', to: "קופה - טלסקופ", amount: 123, purpose: "טלסקופ", status: "בוצע", note: "", ...patch });

function writer() {
  const fake = createFakeSheets();
  const client = createFinanceClient({ getSheetId: () => "fake", fetchImpl: fake.fetch, getToken: async () => "t", invalidateToken() {}, now: () => new Date(2026, 3, 20, 12) });
  return { fake, client, posts: () => fake.calls.filter((c) => c.method === "POST"), log: () => fake.tabs[LOG].slice(1) };
}
const planned = async (client, to) => (await client.load()).data.transfers.rows.find((r) => r.status === "מתוכנן" && r.to === to);
// הגיליון המדומה לא מחשב נוסחאות: כאן "הגיליון" מעדכן יתרה ברגע הכתיבה.
const sheetRecalculates = (fake, balance) => { fake.hook = (req) => { if (req.method === "POST" && req.url.includes(MOVES)) fake.tabs[PLACES][5][9] = balance; return null; }; };

test("העברה: שורה חדשה ב-RAW עם תאריך סריאלי, ורישום ביומן", async () => {
  const { fake, client, posts, log } = writer();
  sheetRecalculates(fake, 1480);
  const res = await client.addTransfer({ transfer: newMove({ note: "  בדיקה  " }) });
  assert.deepEqual([res.status, res.logFailed, res.uncounted], ["ok", false, []]);
  assert.deepEqual(fake.tabs[MOVES].at(-1), [april, 'עו"ש', "קופה - טלסקופ", 123, "טלסקופ", "בוצע", "בדיקה"]);
  assert.ok(posts()[0].url.includes("valueInputOption=RAW"));
  assert.equal(log().length, 1);
  assert.deepEqual(log()[0].slice(1, 3), ["העברה", MOVES]);
});

test("העברה 'בוצע' כשהיתרה בגיליון לא זזה: מדווחת הקופה; 'מתוכנן' לא נבדקת", async () => {
  const done = writer();
  assert.deepEqual((await done.client.addTransfer({ transfer: newMove() })).uncounted, ["קופה - טלסקופ"]);
  assert.equal(done.fake.tabs[PLACES][5][9], 1357); // לא מחשבים יתרה בעצמנו
  const future = writer();
  assert.deepEqual((await future.client.addTransfer({ transfer: newMove({ status: "מתוכנן" }) })).uncounted, []);
});

test("העברה לא תקינה: לא נכתב כלום", async () => {
  const bad = [
    { to: 'עו"ש' }, { from: "מקום שלא קיים" }, { to: "" }, { amount: 0 }, { amount: -5 }, { amount: null },
    { purpose: "ייעוד אחר" }, { status: "אולי" }, { serial: null }, { note: "א".repeat(201) },
  ];
  for (const patch of bad) {
    const { client, posts } = writer();
    const res = await client.addTransfer({ transfer: newMove(patch) });
    assert.equal(res.status, "invalid", JSON.stringify(patch));
    assert.equal(posts().length, 0);
  }
});

test("תנועה זהה כבר קיימת: לא נכתב בלי אישור", async () => {
  const { client, posts } = writer();
  await client.addTransfer({ transfer: newMove() });
  const before = posts().length;
  const res = await client.addTransfer({ transfer: newMove() });
  assert.deepEqual([res.status, res.existingStatus], ["exists", "בוצע"]);
  assert.equal(posts().length, before);
  assert.equal((await client.addTransfer({ transfer: newMove(), allowDuplicate: true })).status, "ok");
});

test("סימון בוצע: משתנה רק תא הסטטוס, ונרשם ביומן", async () => {
  const { fake, client, posts, log } = writer();
  const row = await planned(client, "קופה - טלסקופ");
  const before = fake.tabs[MOVES].map((r) => [...r]);
  assert.equal((await client.markTransferDone(row)).status, "ok");
  assert.deepEqual(posts()[0].body.data, [{ range: `'${MOVES}'!F${row.row}`, values: [["בוצע"]] }]);
  before[row.row - 1][5] = "בוצע";
  assert.deepEqual(fake.tabs[MOVES], before);
  assert.deepEqual(log()[0].slice(1, 4), ["סימון בוצע", MOVES, `F${row.row}`]);
});

test("סימון בוצע: שורה שזזה נמצאת לפי התוכן; שורה שהשתנתה או כבר סומנה — לא כותבים", async () => {
  const moved = writer();
  const row = await planned(moved.client, "קופה - טלסקופ");
  moved.fake.tabs[MOVES].splice(4, 0, [april, 'עו"ש', "ביניים (מעבר)", 9, "שונות", "בוצע", ""]);
  assert.equal((await moved.client.markTransferDone(row)).status, "ok");
  assert.equal(moved.fake.tabs[MOVES][row.row][5], "בוצע"); // שורה אחת למטה

  for (const change of [(r) => { r[3] = 999; }, (r) => { r[5] = "בוצע"; }]) {
    const { fake, client, posts } = writer();
    const seenRow = await planned(client, "קופה - טלסקופ");
    change(fake.tabs[MOVES][seenRow.row - 1]);
    assert.equal((await client.markTransferDone(seenRow)).status, "conflict");
    assert.equal(posts().length, 0);
  }

  const twins = writer();
  const one = await planned(twins.client, "קופה - טלסקופ");
  const copy = [...twins.fake.tabs[MOVES][one.row - 1]];
  twins.fake.tabs[MOVES].splice(4, 0, [...copy], []); // שתי זהות, ושתיהן זזו ממקומן
  assert.equal((await twins.client.markTransferDone(one)).status, "conflict");
});

test("עדכון יתרה: שורה חדשה בלי ייעוד וטווח, והערך הקודם ביומן", async () => {
  const { fake, client, posts, log } = writer();
  const res = await client.addBalanceUpdate({ serial: april, item: "פנקס לדוגמה א", value: -50, note: "" });
  assert.equal(res.status, "ok");
  assert.deepEqual(posts()[0].body.values, [[april, "יתרה", "פנקס לדוגמה א", -50, null, null, "אפליקציה", null]]);
  assert.deepEqual(log()[0].slice(6), [3119, -50]);
  assert.equal(M.lastBalance((await client.load()).data.updates.rows, "פנקס לדוגמה א").value, -50);
});

test("עדכון יתרה: יעד, פריט לא מוכר או סכום ריק — לא נכתב", async () => {
  for (const patch of [{ item: "יעד: טלסקופ" }, { item: "משהו" }, { value: null }, { serial: null }]) {
    const { client, posts } = writer();
    const res = await client.addBalanceUpdate({ serial: april, item: "קרן בדויה", value: 5, note: "", ...patch });
    assert.equal(res.status, "invalid", JSON.stringify(patch));
    assert.equal(posts().length, 0);
  }
});

test("כשלים: רשת, הרשאה, מבנה, ויומן שנכשל", async () => {
  const net = writer();
  net.fake.hook = (req) => (req.method === "POST" && req.url.includes(MOVES) ? "throw" : null);
  assert.equal((await net.client.addTransfer({ transfer: newMove() })).status, "unknown");

  const forbidden = writer();
  forbidden.fake.hook = (req) => (req.method === "POST" ? { status: 403 } : null);
  const res = await forbidden.client.addBalanceUpdate({ serial: april, item: "קרן בדויה", value: 5, note: "" });
  assert.deepEqual([res.status, res.httpStatus], ["error", 403]);

  const broken = writer();
  broken.fake.tabs[MOVES][3][5] = "מצב";
  assert.equal((await broken.client.addTransfer({ transfer: newMove() })).status, "structure");
  assert.equal(broken.posts().length, 0);

  const noLog = writer();
  noLog.fake.hook = (req) => (req.method === "POST" && req.url.includes(LOG) ? { status: 500 } : null);
  const ok = await noLog.client.addTransfer({ transfer: newMove() });
  assert.deepEqual([ok.status, ok.logFailed], ["ok", true]);
});

test("אף כתיבה לא מוחקת שורות", async () => {
  const { fake, client, posts } = writer();
  await client.addTransfer({ transfer: newMove() });
  await client.markTransferDone(await planned(client, "קופה - טלסקופ"));
  await client.addBalanceUpdate({ serial: april, item: "קרן בדויה", value: 5, note: "" });
  assert.ok(posts().length >= 6);
  assert.ok(posts().every((c) => !c.body.requests));
  assert.ok(!fake.calls.some((c) => c.url.includes("חסכונות'!")));
});
