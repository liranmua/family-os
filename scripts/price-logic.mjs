// Family OS — לוגיקה טהורה של מחירי הרשתות (Family_OS_Chain_Prices_Brief.md). בלי רשת ובלי Firestore.

// "רחובות והסביבה". חלק מהרשתות כותבות שם עיר, חלק קוד יישוב, ויוחננוף כותבת 0 — ואז נשארים שם הסניף והכתובת.
// הסדר = עדיפות בתצוגה.
const AREA = [
  { codes: [8400], words: ["רחובות"] },
  { codes: [7200], words: ["נס ציונה"] },
  { codes: [469], words: ["עקרון"] },
  { codes: [], words: ["בילו", 'ביל"ו', "ביל״ו"] },
  { codes: [28], words: ["מזכרת בתיה"] },
  { codes: [2660, 166], words: ["יבנה"] },
  { codes: [2550], words: ["גדרה"] },
  { codes: [2530], words: ["באר יעקב"] },
  { codes: [8300], words: ["ראשון לציון", "ראשלצ", 'ראשל"צ', "ראשל״צ"] },
  { codes: [8500], words: ["רמלה"] },
];
export const MAX_STORES = 30;

function areaRank(store) {
  const city = String(store.city || "").trim();
  if (/^\d+$/.test(city) && Number(city) > 0) return AREA.findIndex((a) => a.codes.includes(Number(city)));
  // עיר כתובה קובעת; בלי עיר — לפי שם הסניף והכתובת.
  const text = city && city !== "0" ? city : `${store.storeName} ${store.address}`;
  return AREA.findIndex((a) => a.words.some((w) => text.replace(/-/g, " ").includes(w)));
}

export function storesNear(stores) {
  return stores
    .map((s) => ({ s, rank: areaRank(s) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.s.storeName.localeCompare(b.s.storeName, "he"))
    .slice(0, MAX_STORES)
    .map((x) => x.s);
}
