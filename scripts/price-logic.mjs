// Family OS — לוגיקה טהורה של מחירי הרשתות (Family_OS_Chain_Prices_Brief.md). בלי רשת ובלי Firestore.

import { normalizeName, sameItem } from "../app/js/shop-text.js";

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

// ---- מועד הריצה (שעון ישראל, בלי תלות ב-TZ של המכונה) ----
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RETRY_MS = 3 * 3600000;

export function israelParts(at) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(at).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, dow: DOW.indexOf(p.weekday), hour: Number(p.hour), stamp: `${date}T${p.hour}` };
}

// המועד השבועי האחרון שכבר הגיע. המפתח שלו מזהה "שבוע".
export function weekSlot(now, day, hour) {
  const t = israelParts(now);
  let back = (t.dow - day + 7) % 7;
  if (back === 0 && t.hour < hour) back = 7;
  const [y, m, d] = t.date.split("-").map(Number);
  const key = new Date(Date.UTC(y, m - 1, d - back)).toISOString().slice(0, 10);
  return { key, stamp: `${key}T${String(hour).padStart(2, "0")}` };
}

// null = לא רצים. "catch-up": כל הרצה אחרי המועד, כל עוד השבוע הזה לא הצליח (הטריגרים של GitHub מתעכבים).
// אחרי כישלון מחכים 3 שעות.
export function decideRun(settings, now) {
  const slot = weekSlot(now, settings.refreshDay, settings.refreshHour);
  if (settings.requestedAt && settings.requestedAt > (settings.lastRunAt || "")) return { reason: "requested", key: slot.key };
  if (!settings.chains.length || settings.lastRunKey === slot.key) return null;
  const last = settings.lastRunAt ? new Date(settings.lastRunAt) : null;
  if (last && israelParts(last).stamp >= slot.stamp && now - last < RETRY_MS) return null;
  return { reason: "scheduled", key: slot.key };
}

// ---- מוצרים מהקובץ ----
const round = (n) => Math.round(n * 100) / 100;

// מחיר מדף; מוצר שקיל — לק"ג.
export function shelfPrice(p) {
  if (p.weighted && p.unitPrice > 0) {
    if (/100\s*(גרם|ג')|גרם\s*100/.test(p.unitOfMeasure)) return round(p.unitPrice * 10);
    if (/קילו|ק"ג/.test(p.unitOfMeasure)) return round(p.unitPrice);
  }
  return round(p.price);
}
function sizeLabel(p) {
  if (p.weighted) return 'לק"ג';
  if (!(p.quantity > 0) || !p.unitQty || (p.unitQty === "יחידות" && p.quantity === 1)) return "";
  return `${p.quantity} ${p.unitQty}`;
}
export function toProduct(p) {
  const maker = /^(לא ידוע|כללי|-)?$/.test(p.manufacturer.trim()) ? "" : p.manufacturer.trim();
  return { barcode: p.barcode, name: p.name.trim(), manufacturer: maker, size: sizeLabel(p), quantity: p.quantity, weighted: p.weighted, price: shelfPrice(p) };
}

// ---- מועמדים לפי שם ----
const UNIT_WORDS = new Set(["גרם", "גר", "ג", "ג'", "קג", 'ק"ג', "קילו", "קילוגרם", "מל", 'מ"ל', "מיליליטר", "ליטר", "ל", "יח", "יחידות", "של"]);
const MAX_CANDIDATES = 5;

export function words(s) {
  return normalizeName(s)
    .replace(/(\d)([א-ת])/g, "$1 $2").replace(/([א-ת])(\d)/g, "$1 $2")
    .split(/[^\p{L}\p{N}'".]+/u)
    .map((w) => w.replace(/^['".]+|['".]+$/g, ""))
    .filter((w) => w && !UNIT_WORDS.has(w));
}

// אינדקס מילה→מוצרים, כדי שהתאמת יחיד/רבים תחושב פעם אחת לכל מילה ולא לכל מוצר.
export function buildMatcher(products) {
  const list = [...products.values()].filter((p) => p.name);
  const index = new Map();
  const nameWords = list.map((p, i) => {
    const own = words(p.name);
    for (const w of new Set([...own, ...words(p.manufacturer), ...(p.quantity > 1 ? [String(p.quantity)] : [])])) {
      if (!index.has(w)) index.set(w, []);
      index.get(w).push(i);
    }
    return own;
  });
  const vocabulary = [...index.keys()];
  const cache = new Map();
  const forms = (word) => {
    if (!cache.has(word)) cache.set(word, new Set(/^[\d.]+$/.test(word) ? [word] : vocabulary.filter((v) => sameItem(v, word))));
    return cache.get(word);
  };

  return function candidates(name, limit = MAX_CANDIDATES) {
    const query = [...new Set(words(name))];
    if (!query.length) return [];
    const hits = new Map(); // מוצר → אילו מילות שאילתה נמצאו
    query.forEach((word, qi) => {
      for (const form of forms(word)) for (const i of index.get(form) || []) {
        if (!hits.has(i)) hits.set(i, new Set());
        hits.get(i).add(qi);
      }
    });
    const scored = [];
    for (const [i, found] of hits) {
      const coverage = found.size / query.length;
      // לפחות חצי מהמילים, לפחות אחת שאינה מספר, ובהתאמה חלקית חייבת להימצא המילה הראשונה (שם העצם).
      if (coverage < 0.5 || (coverage < 1 && !found.has(0))) continue;
      if (![...found].some((qi) => !/^[\d.]+$/.test(query[qi]))) continue;
      const own = nameWords[i];
      const head = own.length && forms(query[0]).has(own[0]);
      const extra = own.filter((w) => !query.some((q) => forms(q).has(w))).length;
      const exact = normalizeName(list[i].name) === normalizeName(name);
      // מילה שנמצאה רק אצל היצרן שווה פחות מאשר בשם המוצר ("חזה עוף" ≠ חזה הודו של "עוף טוב").
      const elsewhere = [...found].filter((qi) => !own.some((w) => forms(query[qi]).has(w))).length;
      scored.push({ p: list[i], score: coverage * 10 + (head ? 4 : 0) + (exact ? 5 : 0) - elsewhere * 1.5 - Math.min(extra, 8) * 0.3 });
    }
    scored.sort((a, b) => b.score - a.score || a.p.name.length - b.p.name.length || a.p.barcode.localeCompare(b.p.barcode));
    const seen = new Set();
    const out = [];
    for (const { p } of scored) {
      const key = `${p.name}|${p.price}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ barcode: p.barcode, name: p.name, manufacturer: p.manufacturer, size: p.size, price: p.price, weighted: p.weighted });
      if (out.length === limit) break;
    }
    return out;
  };
}

// ---- מה משתנה בפריט ----
// priceMaps: { רשת: { products: Map<barcode, מוצר>, storeName } }, רק לרשתות שהצליחו. מחזיר { set, remove } או null.
export function planItem(item, { priceMaps, main, matcher, at }) {
  const set = {};
  const remove = [];
  if (item.barcode) {
    const chainPrices = { ...(item.chainPrices || {}) };
    let changed = false;
    for (const [chain, { products, storeName }] of Object.entries(priceMaps)) {
      const product = products.get(item.barcode);
      if (!product) continue; // לא נמצא בקובץ: המחיר הקודם נשאר
      const prev = chainPrices[chain];
      if (!prev || prev.price !== product.price || prev.storeName !== storeName) {
        chainPrices[chain] = { price: product.price, updatedAt: at, storeName };
        changed = true;
      }
      if (chain !== main) continue;
      if (item.price !== product.price) set.price = product.price;
      if (!!item.weighted !== product.weighted) set.weighted = product.weighted;
      if (item.priceManual) remove.push("priceManual");
    }
    if (changed) set.chainPrices = chainPrices;
    if (item.priceCandidates) remove.push("priceCandidates");
  } else if (matcher) {
    const found = item.priceNoMatch === normalizeName(item.name) ? [] : matcher(item.name);
    const signature = (list) => JSON.stringify((list || []).map((c) => [c.barcode, c.price]));
    if (!found.length) { if (item.priceCandidates) remove.push("priceCandidates"); }
    else if (signature(found) !== signature(item.priceCandidates)) set.priceCandidates = found;
  }
  return Object.keys(set).length || remove.length ? { set, remove } : null;
}
