// בדיקות ללוגיקה הטהורה של מסך הכספים. נתונים בדויים בלבד (הריפו ציבורי).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../app/js/finance-model.js";
import { fictionalTabs } from "./fake-sheets.mjs";

const NOW_YEAR = 2026;
const mi = (y, m) => M.monthIndex(y, m - 1);
function load(tabs = fictionalTabs()) {
  return M.buildModel({
    items: M.parseItems(tabs["פריטים"]),
    records: M.parseRecords(tabs["רשומות חודשיות"]),
    extra: M.parseExtra(tabs["הכנסות והוצאות נוספות"].slice(3)),
    places: M.parsePlaces(tabs["מקומות וייעודים"]),
  });
}
const item = (model, name) => model.byName.get(name);

test("עמודות לפי שם כותרת, לא לפי מיקום; כותרת חסרה = null", () => {
  const rows = M.parseRecords([["מזהה", "סכום", "פריט", "חודש", "מקור", "הערה"], ["R000001", 5, "א", M.serialOfMonth(mi(2026, 1)), "ב", "ה"]]);
  assert.deepEqual([rows.rows[0].id, rows.rows[0].amount, rows.rows[0].item, rows.rows[0].mi, rows.rows[0].row], ["R000001", 5, "א", mi(2026, 1), 2]);
  assert.equal(M.parseRecords([["חודש", "פריט", "סכום", "הערה", "מקור"]]), null);
  assert.equal(M.parseItems([["פריט", "קבוצה"]]), null);
  assert.equal(M.parseExtra([["תאריך", "סוג"]]), null);
  assert.equal(M.parseLog([["זמן"]]), null);
  assert.deepEqual(M.parsePlaces([["משהו"]]), { fixed: null, labels: null });
});

test("רשומה נספרת רק כשהתאריך הוא ה-1 לחודש", () => {
  assert.equal(M.recordMonth(M.serialOfMonth(mi(2026, 1))), mi(2026, 1));
  assert.equal(M.recordMonth(M.serialOfMonth(mi(2026, 1)) + 1), null);
  assert.equal(M.recordMonth("01/2026"), null);
});

test("חודש מוזן = יש רשומת אשראי; קבוע בלי רשומה מתמלא רק בחודש מוזן", () => {
  const model = load();
  assert.ok(model.entered.has(mi(2026, 1)));
  assert.ok(!model.entered.has(mi(2026, 4)));
  assert.equal(M.cell(model, item(model, "משכנתא"), mi(2026, 1)).value, 4444);
  assert.equal(M.cell(model, item(model, "משכנתא"), mi(2026, 3)).value, 4666); // מהחודש הזה והלאה
  assert.equal(M.cell(model, item(model, "משכנתא"), mi(2026, 4)).value, 0);
  assert.equal(M.cell(model, item(model, "משכנתא"), mi(2026, 4), { assumeEntered: true }).value, 4666);
});

test("רשומה גוברת על הסכום הקבוע, וכמה רשומות לאותו פריט וחודש מסתכמות", () => {
  const tabs = fictionalTabs();
  const m = M.serialOfMonth(mi(2026, 1));
  tabs["רשומות חודשיות"].push([m, "משכנתא", 100, "", "", "R900001"], [m, "משכנתא", 50, "", "", "R900002"]);
  const model = load(tabs);
  const c = M.cell(model, item(model, "משכנתא"), mi(2026, 1));
  assert.deepEqual([c.value, c.count, c.fixed], [150, 2, false]);
});

test("בתיקו של 'בתוקף מחודש' נלקחת השורה הראשונה, כמו בגיליון", () => {
  const model = load();
  model.fixedRows.push({ item: "מענק בדוי", amount: 999, serial: M.serialOfMonth(mi(2025, 1)) });
  assert.equal(M.fixedRowFor(model, "מענק בדוי", mi(2026, 1)).amount, 222);
});

test("סיכום חודש: הכנסות, הוצאות, אשראי, נשאר, הקצאות, נוספות", () => {
  const s = M.monthSummary(load(), mi(2026, 2), NOW_YEAR);
  // משכורות 11444+7777, מענק בדוי 222, נוספות 333
  assert.equal(s.income, 19776);
  // משכנתא 4444, אשראי 2555+3333, מנוי 888, נוספות 111
  assert.equal(s.expenses, 11331);
  assert.equal(s.cards, 5888);
  assert.equal(s.left, 8445);
  assert.equal(s.allocated, 444);
  assert.equal(s.toAllocate, 8001);
  assert.equal(s.percent, 8445 / 19776);
  assert.deepEqual(s.owners.map((o) => [o.owner, o.total]), [["לירן", 2555], ["מורן", 3333]]);
});

test("אחוז רק כשההכנסה גדולה מאפס", () => {
  assert.equal(M.percentLeft(0, -100), null);
  assert.equal(M.percentLeft(100, 25), 0.25);
});

test("פריטים שמוצגים בשנה: עם נתונים; בשנה הנוכחית גם כל פעיל", () => {
  const model = load();
  const names = (year, current) => M.shownItems(model, "הוצאה", year, current).map((i) => i.name);
  assert.ok(names(2026, 2026).includes("אשראי דנה 3333")); // פעיל, בלי נתונים, שנה נוכחית
  assert.ok(!names(2026, 2026).includes("אשראי ישן 4444"));
  // שנה שעברה: בלי רשומות לא מוצג (וגם קבוע לא נספר), כמו ב"מבט שנתי"
  assert.ok(!names(2025, 2026).includes("משכנתא"));
});

test("טיוטות בהזנה מחליפות את הרשומות", () => {
  const model = load();
  const s = M.monthSummary(model, mi(2026, 4), NOW_YEAR, { drafts: new Map([["משכורת א", 9191], ["אשראי דנה 1111", 1212]]), assumeEntered: true });
  assert.equal(s.income, 9413);
  assert.equal(s.expenses, 1212 + 4666 + 888);
});

test("ממוצע החודשים הקודמים והתראת כרטיס מעל 25%", () => {
  const model = load();
  const prev = M.previousAverage(model, mi(2026, 1), NOW_YEAR);
  assert.equal(prev.months, 2);
  assert.equal(prev.average, Math.round(((M.monthSummary(model, mi(2025, 11), NOW_YEAR).left + M.monthSummary(model, mi(2025, 12), NOW_YEAR).left) / 2) * 100) / 100);
  const alerts = M.cardAlerts(model, mi(2026, 3));
  assert.deepEqual(alerts.map((a) => [a.item.card, Math.round(a.over * 100)]), [["2222", 67]]);
  assert.deepEqual(M.cardAlerts(model, mi(2026, 1)), []); // פחות מ-3 חודשי היסטוריה
});

test("שנים: קטגוריות והשוואה על אותם חודשים", () => {
  const model = load();
  const y = M.yearSummary(model, 2026, NOW_YEAR);
  assert.deepEqual(y.categories.map((c) => c.name), ["אשראי לירן", "אשראי מורן", "דיור", "קבועים אחרים", "נוספות ואחרות"]);
  assert.equal(y.categories.find((c) => c.name === "דיור").total, 4444 + 4444 + 4666);
  const cmp = M.yearComparison(model, y, NOW_YEAR);
  assert.equal(cmp.months, 3);
  assert.equal(cmp.current.income, y.months[0].income + y.months[1].income + y.months[2].income);
  assert.equal(M.yearComparison(model, M.yearSummary(model, 2025, NOW_YEAR), NOW_YEAR), null); // אין שנה קודמת
});

// לשונית "מבט שנתי" מדומה, בנויה ביד מהנתונים הבדויים (ינואר–מרץ 2026).
function fakeYearView() {
  const row = (label, a, b, c) => {
    const months = [a, b, c, ...Array(9).fill(0)];
    return [label, "", ...months, a + b + c];
  };
  return [
    ["מבט שנתי"], ["שנה", 2026], [],
    ["סעיף", "סוג", ...M.MONTHS, 'סה"כ'],
    ["חודש מוזן (יש בו כרטיס)", "", "✓", "✓", "✓"],
    ["הכנסות"],
    row("משכורת א", 11333, 11444, 11555), row("משכורת ב", 7777, 7777, 7777), row("מענק בדוי", 222, 222, 222), row("הכנסה אחרת", 0, 333, 0),
    row('סה"כ הכנסות', 19332, 19776, 19554),
    ["הוצאות"],
    row("משכנתא", 4444, 4444, 4666), row("אשראי דנה 1111", 2444, 2555, 2666), row("אשראי יואב 2222", 3333, 3333, 5555),
    row("אשראי דנה 3333", 0, 0, 0), row("מנוי בדוי", 888, 888, 888), row("הוצאה אחרת", 0, 111, 0),
    row('סה"כ אשראי', 5777, 5888, 8221), row('סה"כ הוצאות', 11109, 11331, 13775),
    row("הפרש הכנסות פחות הוצאות", 8223, 8445, 5779),
    ["אחוז שנשאר מההכנסה"],
    ["הקצאות מהיתרה (תכנון)"],
    row("קופה בדויה", 444, 444, 444), row("גינון", 0, 0, 0), row('סה"כ הקצאות', 444, 444, 444),
  ];
}

test("בדיקת התאמה: הסכומים השנתיים = 'מבט שנתי'", () => {
  const r = M.compareWithYearView(load(), M.parseYearView(fakeYearView()), NOW_YEAR);
  assert.deepEqual(r.diffs, []);
  assert.ok(r.checked > 200);
});

test("בדיקת התאמה מוצאת תא שונה ושורה חסרה", () => {
  const view = fakeYearView();
  view.find((r) => r[0] === "משכורת א")[2] = 1;
  const r = M.compareWithYearView(load(), M.parseYearView(view.filter((x) => x[0] !== "גינון")), NOW_YEAR);
  assert.deepEqual(r.diffs.map((d) => [d.label, d.month]), [["משכורת א", 0], ["גינון", null]]);
});

test("ולידציה: סכום, הערה, תווית", () => {
  assert.equal(M.parseAmount("₪1,234.5"), 1234.5);
  assert.equal(M.parseAmount("−20"), -20);
  for (const bad of ["", "abc", "1e9", "=1+1", "Infinity"]) assert.equal(M.parseAmount(bad), null, bad);
  assert.equal(M.amountError(-1, "הוצאה"), "סכום שלילי מותר רק בהקצאות");
  assert.equal(M.amountError(-1, "הקצאה"), null);
  assert.ok(M.amountError(NaN, "הוצאה"));
  assert.ok(M.noteError("א".repeat(201)));
  for (const bad of ["=x", "+x", "-x", "@x", "", "א".repeat(41), " מציאות "]) assert.ok(M.labelError(bad, ["מציאות"]), bad);
  assert.equal(M.labelError("חדשה", ["מציאות"]), null);
});

test("תאריכים וזמן ליומן לפי אזור הזמן של הגיליון", () => {
  assert.equal(M.serialOfIso("2026-02-10"), M.serialOfDate(2026, 1, 10));
  assert.equal(M.serialOfIso("2026-02-31"), null);
  assert.equal(M.dmyOfSerial(M.serialOfDate(2026, 1, 10)), "10/02/2026");
  const at = new Date(Date.UTC(2026, 0, 2, 12, 0, 0));
  assert.equal(M.sheetSerialNow(at, "UTC"), M.serialOfDate(2026, 0, 2) + 0.5);
  assert.ok(Math.abs(M.sheetSerialNow(at, "Asia/Jerusalem") - (M.serialOfDate(2026, 0, 2) + 14 / 24)) < 1e-6);
});

test("כתובת דשבורד: רק Web App של Apps Script", () => {
  assert.ok(M.isDashboardUrl("https://script.google.com/macros/s/FAKE_ID-1/exec"));
  assert.ok(M.isDashboardUrl("https://script.google.com/u/1/macros/s/FAKE/exec"));
  for (const bad of ["javascript:alert(1)", "http://script.google.com/macros/s/x/exec", "https://evil.example/macros/s/x/exec", "https://script.google.com/macros/s/x/dev", null]) {
    assert.ok(!M.isDashboardUrl(bad), String(bad));
  }
});
