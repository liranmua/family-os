// Family OS — טקסט של רשימת הסופר: נרמול שמות, זיהוי כפילויות, קטגוריות וייבוא (Family_OS_Supermarket_Upgrade_Brief.md).
// מודול טהור בכוונה: בלי import מ-state/cloud/firebase/DOM, כדי שגם קוד Node/Worker יוכל לייבא אותו.

export const SUPERMARKET = "סופר";

// סדר המעבר בסופר.
export const SUPERMARKET_CATEGORIES = [
  "ירקות ופירות", "גבינות וחלב", "בשר ודגים", "מאפים ולחם", "מזווה ויבשים", "קפואים", "משקאות", "ניקיון ובית", "אחר",
];

const NIQQUD = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g;
const GERESH = /[\u05F3\u2018\u2019\u00B4`']/g;
const GERSHAYIM = /[\u05F4\u201C\u201D\u201E"]/g;

export function normalizeName(s) {
  return String(s ?? "")
    .replace(NIQQUD, "")
    .replace(GERESH, "'")
    .replace(GERSHAYIM, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// ---- יחיד/רבים ----
const FINALS = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
const unfinal = (w) => w.replace(/[ךםןףץ]/g, (c) => FINALS[c]);
const HEBREW_WORD = /^[א-ת']+$/;

// האם plural הוא רבים פשוטים של single: תוספת ים/ות, או ה סופית שמתחלפת ב-ים/ות (כולל יה↔יות).
// גזע של אות אחת לא נחשב ("תה" ≠ "תות").
function isPluralOf(single, plural) {
  const stems = [single];
  if (single.endsWith("ה")) stems.push(single.slice(0, -1));
  return stems.some((stem) => stem.length >= 2 && ["ים", "ות"].some((suffix) => plural === stem + unfinal(suffix)));
}

export function sameItem(a, b) {
  const x = normalizeName(a), y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.split(" "), ys = y.split(" ");
  if (xs.length !== ys.length) return false;
  if (xs.slice(0, -1).join(" ") !== ys.slice(0, -1).join(" ")) return false;
  const p = xs[xs.length - 1], q = ys[ys.length - 1];
  if (!HEBREW_WORD.test(p) || !HEBREW_WORD.test(q)) return false;
  const u = unfinal(p), v = unfinal(q);
  return u === v || isPluralOf(u, v) || isPluralOf(v, u);
}

// התאמה מדויקת קודמת להתאמת יחיד/רבים. פריט בלי storeType שייך ל"סופר".
function findSame(list, name, storeType) {
  const inStore = list.filter((x) => (x.storeType || SUPERMARKET) === storeType);
  const exact = normalizeName(name);
  return inStore.find((x) => normalizeName(x.name) === exact) || inStore.find((x) => sameItem(x.name, name)) || null;
}
export const findActiveDuplicate = (items, name, storeType) => findSame(items, name, storeType);
export const findCatalogMatch = (inventory, name, storeType) => findSame(inventory, name, storeType);

// ---- ניחוש קטגוריה ----
// הכלל הראשון שמתאים קובע, ולכן החריגים קודמים. "=מילה" = מילה מדויקת, "מילה" = תחילת מילה, "שתי מילים" = רצף בשם.
const [PRODUCE, DAIRY, MEAT, BAKERY, PANTRY, FROZEN, DRINKS, CLEANING] = SUPERMARKET_CATEGORIES;
const RULES = [
  [FROZEN, ["קפוא", "גליד"]],
  [PANTRY, [
    "טונה בשמן", "טונה במים", "שימור", "=רסק", "מרוסק", "=מרק", "=תבלין", "תבלינ", "ממרח", "שוקולד", "חמאת בוטנים", "חלבה",
    "אבקת אפי", "אבקת מרק", "אבקת קקאו", "אבקת סוכר", "אבקת שום", "שקיות תה", "סודה לשתי",
  ]],
  [CLEANING, ["סבון", "=סבונים", "אקונומיקה", "אבקת", "=נוזל", "=נייר", "=שקיות", "=שקית"]],
  [DRINKS, ["=מים", "=סודה", "=מיץ", "=מיצים", "=בירה", "=בירות", "=יין", "=יינות", "לימונדה"]],
  [DAIRY, ["=חלב", "יוגורט", "שמנת", "גבינ", "קוטג", "=ביצה", "=ביצים", "=חמאה"]],
  [MEAT, ["=עוף", "=עופות", "בשר", "שניצל", "=הודו", "=דג", "=דגים", "טונה", "סלמון"]],
  [BAKERY, ["=לחם", "=לחמים", "=פיתה", "=פיתות", "לחמני", "=חלה", "=חלות", "=מאפה", "=מאפים"]],
  [PRODUCE, ["עגבני", "מלפפ", "=בצל", "=בצלים", "=תפוח", "=תפוחים", "=תפוחי", "=בננה", "=בננות", "=לימון", "=לימונים", "=חסה", "=גזר", "=גזרים", "פטרוזיל"]],
  [PANTRY, ["=אורז", "פסטה", "=קמח", "=סוכר", "=שמן", "=שמנים", "=קפה", "=תה", "פתיתים"]],
];

export function guessCategory(name) {
  const text = normalizeName(name);
  const words = text.split(/[\s\-–/().,+]+/).filter(Boolean);
  const hit = (key) => {
    if (key.startsWith("=")) return words.includes(key.slice(1));
    if (key.includes(" ")) return ` ${words.join(" ")}`.includes(` ${key}`);
    return words.some((w) => w.startsWith(key));
  };
  return RULES.find(([, keys]) => keys.some(hit))?.[0] ?? null;
}

// ---- סדר קבוצות והצעות ב"סופר" ----
export function compareSupermarketCategories(a, b) {
  const rank = (c) => { const i = SUPERMARKET_CATEGORIES.indexOf(c); return i < 0 ? SUPERMARKET_CATEGORIES.length : i; };
  return rank(a) - rank(b) || a.localeCompare(b, "he");
}
export function supermarketSuggestions(used) {
  const extra = [...new Set(used.map((c) => String(c || "").trim()).filter((c) => c && !SUPERMARKET_CATEGORIES.includes(c)))];
  return [...SUPERMARKET_CATEGORIES, ...extra.sort((a, b) => a.localeCompare(b, "he"))];
}

// ---- הוספה לרשימה ----
const cleanName = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// קטגוריה לפריט חדש בסופר: מה שנכתב ביד, אחרת מהקטלוג, אחרת ניחוש.
export function categoryForNew(name, typed, inventory) {
  return cleanName(typed) || findCatalogMatch(inventory, name, SUPERMARKET)?.category || guessCategory(name);
}

// מפצל רשימת שמות לאלה שייווספו ולאלה שכבר ברשימה (כולל כפילות בתוך ההדבקה עצמה).
export function planAdditions(names, activeItems, storeType) {
  const toAdd = [], skipped = [];
  for (const raw of names) {
    const name = cleanName(raw);
    if (!name) continue;
    if (findActiveDuplicate(activeItems, name, storeType) || toAdd.some((n) => sameItem(n, name))) skipped.push(name);
    else toAdd.push(name);
  }
  return { toAdd, skipped };
}

// ---- ייבוא לקטלוג הסופר: שורה לפריט, "קטגוריה | שם" או "שם" ----
export function parseImportLines(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const bar = t.indexOf("|");
    const name = cleanName(bar < 0 ? t : t.slice(bar + 1));
    if (!name) continue;
    const category = (bar < 0 ? "" : cleanName(t.slice(0, bar))) || guessCategory(name);
    out.push({ name, category });
  }
  return out;
}

export function planImport(entries, inventory) {
  const toAdd = [];
  let existing = 0;
  for (const e of entries) {
    if (findCatalogMatch(inventory, e.name, SUPERMARKET) || toAdd.some((x) => sameItem(x.name, e.name))) existing++;
    else toAdd.push(e);
  }
  return { toAdd, existing };
}
