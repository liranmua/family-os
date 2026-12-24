// בדיקות לפענוח גיליון התקציב (app/js/budget-parse.js). נתונים בדויים בלבד — הריפו ציבורי.
import test from "node:test";
import assert from "node:assert/strict";
import * as B from "../app/js/budget-parse.js";

const HEAD = ["סעיף", ...B.MONTHS, 'סה"כ'];
// שורה: שם + ערכים לינואר..(length), שאר החודשים ריקים, ועמודת שנה.
const row = (name, months, total) => [name, ...Array.from({ length: 12 }, (_, i) => months[i] ?? ""), total ?? ""];

// ---- מבנה "חדש": כותרת כללית, 6 כרטיסים, סכום-ביניים של אשראי באמצע ----
const NEW = {
  values: [
    ["תקציב הכנסות והוצאות משפחתי"],
    [],
    ["הכנסות"],
    HEAD,
    row("משכורת א", [100, 110], 210),
    row("משכורת ב", [200], 200),
    ["", ""],
    row("קצבה", [0, 10], 10),
    row('סה"כ הכנסות', [300, 120], 420),
    [],
    ["הוצאות"],
    ["קטגוריה", ...B.MONTHS, 'סה"כ'],
    row("אשראי דני 0001", [10, 30], 40),
    row("אשראי דני 0002", [20], 20),
    row("אשראי דני 0003", ["", 5], 5),
    row("אשראי נועה 0004", [40, 20], 60),
    row("אשראי נועה 0005", [1, 1], 2),
    row("אשראי 0006", [2], 2),
    row('סה"כ אשראי', [73, 56], 129),
    row("דמי ניהול", [5, 5], 10),
    row("הפרשות לחיסכון", [50, 50], 100),
    row("ועד בית", [], ""),
    row('סה"כ הוצאות', [128, 111], 239),
    row("הפרש הכנסות פחות הוצאות", [172, 9], 181),
  ],
};

// ---- מבנה "ישן": שורות אחרות, 4 כרטיסים, "סה״כ" עם גרשיים עבריים, בלי כותרת כללית ----
const OLD = {
  values: [
    [""],
    ["", "הכנסות"],
    HEAD,
    row("משכורת א", [90], 90),
    row('סה״כ הכנסות', [90], 90),
    [], [], [],
    ["הוצאות חודשיות"],
    HEAD,
    row("אשראי דני 1111", [1], 1),
    row("אשראי דני 2222", [2], 2),
    row("אשראי נועה 3333", [3], 3),
    row("אשראי נועה 4444", [4], 4),
    row('סה״כ אשראי', [10], 10),
    row("שכר דירה", [20], 20),
    row('סה״כ הוצאות', [30], 30),
    [],
    row("הפרש", [60], 60),
  ],
};

test("מבנה חדש: הכנסות, הוצאות, סיכומים; שורות ריקות; הפרשות אינה שורת הפרש", () => {
  const p = B.parseYearTab(NEW);
  assert.deepEqual(p.income.map((i) => i.name), ["משכורת א", "משכורת ב", "קצבה"]);
  assert.equal(p.expenses.length, 9);
  assert.ok(p.expenses.some((i) => i.name === "הפרשות לחיסכון"));
  assert.ok(!p.expenses.some((i) => i.name.startsWith('סה"כ')));
  const vaad = p.expenses.find((i) => i.name === "ועד בית");
  assert.equal(vaad.months[0], null, "ריק = null, לא 0");
  assert.equal(p.income[2].months[0], 0, "אפס אמיתי נשאר 0");
  assert.equal(p.summary.income.months[0], 300);
  assert.equal(p.summary.income.total, 420);
  assert.equal(p.summary.cards.months[1], 56);
  assert.equal(p.summary.expenses.total, 239);
  assert.equal(p.summary.diff.months[0], 172);
});

test("כרטיסים: 6 במבנה החדש, 4 בישן; בעלים = המילה הראשונה אחרי אשראי", () => {
  const n = B.parseYearTab(NEW).expenses.filter(B.isCardRow);
  assert.equal(n.length, 6);
  assert.deepEqual(n.map((c) => B.cardOwner(c.name)), ["דני", "דני", "דני", "נועה", "נועה", ""]);
  const o = B.parseYearTab(OLD);
  assert.equal(o.expenses.filter(B.isCardRow).length, 4);
  assert.equal(o.expenses.length, 5);
  assert.equal(o.summary.cards.months[0], 10);
  assert.equal(o.summary.expenses.months[0], 30);
  assert.equal(o.summary.diff.months[0], 60);
  assert.equal(o.income.length, 1);
  assert.equal(o.income[0].months[1], null);
});

test("מבנה שבור: כל מקטע נכשל לבדו, בלי לקרוס", () => {
  assert.deepEqual(B.parseYearTab(null).income, null);
  assert.deepEqual(B.parseYearTab({ values: [["משהו"]] }).expenses, null);
  // בלי שורת "סה״כ הוצאות" — ההוצאות לא מוכרות, ההכנסות כן
  const cut = { values: NEW.values.filter((r) => !String(r[0]).startsWith('סה"כ הוצאות')) };
  const p = B.parseYearTab(cut);
  assert.ok(p.income);
  assert.equal(p.expenses, null);
  assert.equal(p.summary.expenses, null);
  // בלי כותרת "הוצאות" מעל הטבלה
  const noTitle = { values: NEW.values.filter((r) => r[0] !== "הוצאות") };
  assert.equal(B.parseYearTab(noTitle).expenses, null);
  // בלי שורות "סעיף"/"קטגוריה"
  const noHead = { values: NEW.values.filter((r) => r[0] !== "סעיף" && r[0] !== "קטגוריה") };
  assert.equal(B.parseYearTab(noHead).income, null);
});

test("עמודות חודשים לפי שם, גם בסדר אחר ו'מרס'", () => {
  const vr = { values: [["הכנסות"], ["סעיף", "מרס", "ינואר", 'סה"כ'], ["x", 3, 1, 4], ['סה"כ הכנסות', 3, 1, 4]] };
  const p = B.parseYearTab(vr);
  assert.equal(p.income[0].months[0], 1);
  assert.equal(p.income[0].months[2], 3);
  assert.equal(p.income[0].months[1], null);
  assert.equal(p.income[0].total, 4);
});

test("בחירת שנה וחודש", () => {
  assert.deepEqual(B.yearTabs(["2026", "2024", "הוצאות", "20265", "2025 ישן", "2025"]), ["2024", "2025", "2026"]);
  assert.equal(B.defaultYear(["2024", "2026"], new Date("2026-03-01")), "2026");
  assert.equal(B.defaultYear(["2023", "2024"], new Date("2026-03-01")), "2024");
  const p = B.parseYearTab(NEW); // הוצאות: ינואר 128, פברואר 111
  assert.equal(B.defaultMonth(p, "2026", new Date("2026-01-15")), 0);
  assert.equal(B.defaultMonth(p, "2026", new Date("2026-05-15")), 1, "החודש הנוכחי ריק -> האחרון עם נתונים");
  assert.equal(B.defaultMonth(p, "2025", new Date("2026-01-15")), 1, "שנה אחרת -> האחרון עם נתונים");
  const empty = { summary: { expenses: { months: Array(12).fill(0), total: 0 } } };
  assert.equal(B.defaultMonth(empty, "2026", new Date("2026-05-15")), 4);
});

test("תאריכים מוצגים: לפי לוקאל הגיליון, בלי ניחוש כשהמספר מכריע", () => {
  const d = (s, l) => B.parseSheetDate(s, l);
  assert.deepEqual(d("2026-03-05"), { y: 2026, m: 3, d: 5 });
  assert.deepEqual(d("05/03/2026", "iw_IL"), { y: 2026, m: 3, d: 5 });
  assert.deepEqual(d("3/5/2026", "en_US"), { y: 2026, m: 3, d: 5 });
  assert.deepEqual(d("25/12/2026", "en_US"), { y: 2026, m: 12, d: 25 }, "25 לא יכול להיות חודש");
  assert.deepEqual(d("12/25/2026", "iw_IL"), { y: 2026, m: 12, d: 25 });
  assert.deepEqual(d("5.3.26", "en_US"), { y: 2026, m: 3, d: 5 }, "נקודה = יום.חודש");
  assert.deepEqual(d("12/18/2026 11:45:00", "en_US"), { y: 2026, m: 12, d: 18 });
  assert.equal(d("31/02/2026"), null);
  assert.equal(d("בקרוב"), null);
  assert.equal(d(""), null);
  assert.deepEqual(d(46374), { y: 2026, m: 12, d: 18 });
});

test("תנועות נוספות: כותרות לפי שם, סינון לחודש, סיכום לפי תווית", () => {
  const vr = { values: [
    ["הערה", "תאריך", "סוג", "תווית", "סכום"],
    ["מתנה", "03/02/2026", "הוצאה", "חג", 100],
    ["", "20/02/2026", "הוצאה", "חג", 50],
    ["", "21/02/2026", "הכנסה", "חג", 30],
    ["", "01/03/2026", "הוצאה", "אחר", 7],
    ["", "22/02/2026", "הוצאה", "", ""],
    ["", "", "", "", ""],
  ] };
  const rows = B.parseExtraTab(vr, "iw_IL");
  assert.equal(rows.length, 5);
  const feb = B.extraForMonth(rows, "2026", 1);
  assert.deepEqual(feb.map((r) => r.date.d), [3, 20, 21, 22]);
  assert.deepEqual(B.summarizeByLabel(feb), [
    { type: "הוצאה", label: "חג", total: 150, count: 2, missing: 0 },
    { type: "הכנסה", label: "חג", total: 30, count: 1, missing: 0 },
    { type: "הוצאה", label: "", total: 0, count: 1, missing: 1 },
  ]);
  assert.equal(B.extraForMonth(rows, "2025", 1).length, 0);
  assert.equal(B.parseExtraTab({ values: [["תאריך", "סוג", "תווית", "סכום"]] }), null, "חסרה כותרת");
  assert.equal(B.parseExtraTab(null), null);
});

test("כתובת הדשבורד: רק /exec של Apps Script", () => {
  const ok = ["https://script.google.com/macros/s/AKfy_fake-ID123/exec", "https://script.google.com/u/2/macros/s/AKfy_fake/exec"];
  ok.forEach((u) => assert.equal(B.isDashboardUrl(u), true, u));
  const bad = [
    "javascript:alert(1)", "http://script.google.com/macros/s/x/exec", "https://script.google.com/macros/s/x/dev",
    "https://script.google.com.evil.example/macros/s/x/exec", "https://evil.example/https://script.google.com/macros/s/x/exec",
    "https://script.google.com/macros/s/x/exec?x=1", "https://script.google.com/macros/s//exec", "https://script.google.com/macros/s/x/y/exec",
    " https://script.google.com/macros/s/x/exec", "", null, undefined,
  ];
  bad.forEach((u) => assert.equal(B.isDashboardUrl(u), false, String(u)));
});

test("תא תאריך כמספר סריאלי: לא תלוי בלוקאל; טקסט נשאר גיבוי לפי לוקאל", () => {
  const serial = Date.UTC(2026, 11, 1) / 86400000 + 25569; // 1 בדצמבר 2026
  const vr = { values: [["תאריך", "סוג", "תווית", "סכום", "הערה"], [serial, "הוצאה", "בדוי א", 10, ""], ["01/12/2026", "הוצאה", "בדוי ב", 20, ""]] };
  const rows = B.parseExtraTab(vr, "en_US");
  assert.deepEqual(rows[0].date, { y: 2026, m: 12, d: 1 });
  assert.equal(rows[0].dateText, "01/12/2026");
  assert.deepEqual(B.extraForMonth(rows, "2026", 11).map((r) => r.label), ["בדוי א"]);
  assert.deepEqual(rows[1].date, { y: 2026, m: 1, d: 12 }, "טקסט ב-en_US: חודש/יום כמו קודם");
  assert.equal(rows[1].dateText, "12/01/2026");
});
