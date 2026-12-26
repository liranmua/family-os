// בדיקות ללוגיקת הטקסט של רשימת הסופר. נתונים בדויים בלבד (הריפו ציבורי).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "../app/js/shop-text.js";

test("נרמול: רווחים, גרש/גרשיים, ניקוד ואותיות קטנות", () => {
  assert.equal(S.normalizeName("  קוטג׳   ביתי "), "קוטג' ביתי");
  for (const v of ["קוטג'", "קוטג’", "קוטג`", "קוטג׳"]) assert.equal(S.normalizeName(v), "קוטג'", v);
  for (const v of ['ק״ג', 'ק"ג', "ק”ג"]) assert.equal(S.normalizeName(v), 'ק"ג', v);
  assert.equal(S.normalizeName("חָלָב"), "חלב");
  assert.equal(S.normalizeName("Cola ZERO"), "cola zero");
  assert.equal(S.normalizeName(null), "");
});

test("יחיד ורבים של אותו פריט", () => {
  const same = [["עגבניה", "עגבניות"], ["מלפפון", "מלפפונים"], ["ביצה", "ביצים"], ["בננה", "בננות"], ["תות", "תותים"],
    ["יין", "יינות"], ["עוף", "עופות"], ["כוס חד פעמית קטנה", "כוס חד פעמית קטנות"], ["לחמניה", "לחמניות"], ["בצל", "בצלים"]];
  for (const [a, b] of same) {
    assert.ok(S.sameItem(a, b), `${a} / ${b}`);
    assert.ok(S.sameItem(b, a), `${b} / ${a}`);
  }
});

test("שמרני: אחוז, גודל, מותג או ספק — פריטים שונים", () => {
  const different = [["חלב 1%", "חלב 3%"], ["חלב", "חלב 1%"], ["תה", "תות"], ["מה", "מים"], ["שמן זית", "שמן קנולה"],
    ["גבינה לבנה 5", "גבינה לבנה 9"], ["תפוח אדמה", "תפוחי אדמה"], ["עגבניה", "עגבניות שרי"], ["פלפל", "פלפלון"], ["ספל", "ספר"], ["", ""]];
  for (const [a, b] of different) assert.ok(!S.sameItem(a, b), `${a} / ${b}`);
});

test("כפילות ברשימה ובקטלוג לפי רשימה", () => {
  const items = [{ id: "1", name: "עגבניות", storeType: "סופר" }, { id: "2", name: "סבון", storeType: "סופר-פארם" }, { id: "3", name: "אורז" }];
  assert.equal(S.findActiveDuplicate(items, "עגבניה", "סופר").id, "1");
  assert.equal(S.findActiveDuplicate(items, "סבון", "סופר"), null);
  assert.equal(S.findActiveDuplicate(items, "אורז", "סופר").id, "3"); // בלי storeType = סופר
  assert.equal(S.findCatalogMatch([{ id: "a", name: "ביצה", storeType: "סופר" }, { id: "b", name: "ביצים", storeType: "סופר" }], "ביצים", "סופר").id, "b");
});

test("ניחוש קטגוריה", () => {
  const cases = {
    "ירקות ופירות": ["עגבניות", "מלפפון", "תפוחי אדמה", "פטרוזיליה", "בננות"],
    "גבינות וחלב": ["חלב 3%", "יוגורט טבעי", "שמנת מתוקה", "גבינה צהובה", "קוטג׳", "ביצים", "חמאה"],
    "בשר ודגים": ["עוף שלם", "בשר טחון", "שניצל", "הודו", "טונה", "פילה סלמון", "דגים"],
    "מאפים ולחם": ["לחם אחיד", "פיתות", "לחמניות", "חלה", "מאפה"],
    "מזווה ויבשים": ["טונה בשמן", "אורז בסמטי", "פסטה", "קמח", "שמן זית", "קפה נמס", "תה ירוק", "פתיתים", "רסק עגבניות", "אבקת אפיה", "שקיות תה", "מרק עוף", "חמאת בוטנים", "תבלינים"],
    "קפואים": ["אפונה קפואה", "גלידה", "בורקס קפוא"],
    "משקאות": ["מים מינרליים", "סודה", "מיץ תפוחים", "בירה", "יין אדום", "לימונדה"],
    "ניקיון ובית": ["סבון ידיים", "אבקת כביסה", "נוזל כלים", "אקונומיקה", "נייר טואלט", "שקיות זבל"],
  };
  for (const [category, names] of Object.entries(cases)) for (const n of names) assert.equal(S.guessCategory(n), category, n);
});

test("בלי התאמה — null, לא 'אחר'", () => {
  for (const n of ["סוללות", "נרות", "דגני בוקר", "", "שוקו"]) assert.equal(S.guessCategory(n), null, n);
});

test("סדר הקבוצות בסופר: הקבועות, אחר כך א-ב", () => {
  const got = ["תינוקות", "משקאות", "אחר", "אפייה", "ירקות ופירות", "קפואים"].sort(S.compareSupermarketCategories);
  assert.deepEqual(got, ["ירקות ופירות", "קפואים", "משקאות", "אחר", "אפייה", "תינוקות"]);
  assert.deepEqual(S.supermarketSuggestions(["תינוקות", "משקאות", "", null, "אפייה", "תינוקות"]), [...S.SUPERMARKET_CATEGORIES, "אפייה", "תינוקות"]);
});

test("קטגוריה לפריט חדש: מה שנכתב, אחרת קטלוג, אחרת ניחוש", () => {
  const inv = [{ name: "חלב", storeType: "סופר", category: "מקרר" }, { name: "לחם", storeType: "סופר", category: null }];
  assert.equal(S.categoryForNew("חלב", "שלי", inv), "שלי");
  assert.equal(S.categoryForNew("חלב", "", inv), "מקרר");
  assert.equal(S.categoryForNew("לחם", null, inv), "מאפים ולחם");
  assert.equal(S.categoryForNew("סוללות", null, inv), null);
});

test("הוספה מרובה: מדלגים על מה שברשימה ועל כפילות בתוך ההדבקה", () => {
  const active = [{ name: "ביצים", storeType: "סופר" }];
  assert.deepEqual(S.planAdditions(["ביצה", " לחם ", "לחם", "חלב 1%", "חלב 3%", "  "], active, "סופר"), {
    toAdd: ["לחם", "חלב 1%", "חלב 3%"], skipped: ["ביצה", "לחם"],
  });
});

test("ייבוא: פורמט השורות, הערות ושורות ריקות", () => {
  const text = "# כותרת\n\nמקרר | גבינה בדויה\nעגבניות\n | אורז\nמשקאות |\r\nאבג | דהו | זחט\n";
  assert.deepEqual(S.parseImportLines(text), [
    { name: "גבינה בדויה", category: "מקרר" },
    { name: "עגבניות", category: "ירקות ופירות" },
    { name: "אורז", category: "מזווה ויבשים" },
    { name: "דהו | זחט", category: "אבג" },
  ]);
});

test("ייבוא: קיימים בקטלוג ובתוך הטקסט נספרים כקיימים", () => {
  const inv = [{ name: "עגבניה", storeType: "סופר" }, { name: "סבון", storeType: "סופר-פארם" }];
  const plan = S.planImport(S.parseImportLines("עגבניות\nסבון\nלחם\nלחם\n"), inv);
  assert.deepEqual([plan.toAdd.map((e) => e.name), plan.existing], [["סבון", "לחם"], 2]);
});

test("המודול טהור: בלי import", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../app/js/shop-text.js", import.meta.url), "utf8");
  assert.ok(!/^\s*import /m.test(src));
});
