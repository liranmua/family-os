// Family OS — מחירי רשתות ברשימת "סופר" (Family_OS_Chain_Prices_Brief.md): חישובים ושינויי שדות.
// מודול טהור (בלי state/cloud/DOM), משותף לאפליקציה ול-scripts/price-job.mjs.
// שדות מחיר על פריט: barcode, price, weighted, chainPrices, priceCandidates, priceNoMatch, priceManual.

import { normalizeName } from "./shop-text.js";

// ויקטורי וחצי חינם חוסמות גישה משרתי GitHub (CONNECT_TIMEOUT / HTTP_403), ולכן לא מוצעות.
export const PRICE_CHAINS = ["יוחננוף"];
export const DEFAULT_REFRESH_DAY = 4; // חמישי
export const DEFAULT_REFRESH_HOUR = 16; // שעון ישראל

const intIn = (v, min, max, fallback) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback);

export function readSettings(raw) {
  const v = raw || {};
  return {
    ...v,
    chains: (Array.isArray(v.chains) ? v.chains : []).filter((c) => c && PRICE_CHAINS.includes(c.chain) && c.storeId != null),
    stores: v.stores || {},
    refreshDay: intIn(v.refreshDay, 0, 6, DEFAULT_REFRESH_DAY),
    refreshHour: intIn(v.refreshHour, 0, 23, DEFAULT_REFRESH_HOUR),
  };
}
export const mainChain = (chains) => chains.find((c) => c.main) || chains[0] || null;

// ---- סכומים ----
// מספר מוביל בשדה הכמות (ברירת מחדל 1). "500 גרם": במוצר שקיל 0.5 ק"ג, אחרת זה גודל האריזה ולכן יחידה אחת.
export function qtyFactor(qty, weighted) {
  const m = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(normalizeName(qty));
  if (!m) return 1;
  const n = Number(m[1].replace(",", "."));
  if (/^(גרם|גר|ג'|מ"ל|מל)(?![א-ת])/.test(m[2])) return weighted ? n / 1000 : 1;
  return n > 0 ? n : 1;
}
export const lineTotal = (item) => (item.price == null ? null : item.price * qtyFactor(item.qty, item.weighted));

export const needsChoice = (item) => !item.barcode && !!item.priceCandidates?.length;

export function cartSummary(items, chains) {
  const total = items.reduce((sum, i) => sum + (lineTotal(i) || 0), 0);
  const counted = items.filter((i) => i.price != null && !needsChoice(i)).length;
  const perChain = chains.length > 1
    ? chains.map(({ chain }) => {
        const has = items.filter((i) => i.barcode && i.chainPrices?.[chain]);
        return { chain, count: has.length, total: has.reduce((s, i) => s + i.chainPrices[chain].price * qtyFactor(i.qty, i.weighted), 0) };
      })
    : [];
  return { total, counted, count: items.length, approx: counted < items.length, pending: items.filter(needsChoice).length, perChain };
}

const dayMonth = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : `${d.getDate()}/${d.getMonth() + 1}`;
};
export function priceSource(item, chains) {
  if (item.price == null) return "—";
  if (item.priceManual) return "מחיר ידני, הריענון השבועי יחליף אותו";
  if (!item.barcode) return "מחיר ידני";
  const chain = mainChain(chains)?.chain ?? Object.keys(item.chainPrices || {})[0];
  const entry = item.chainPrices?.[chain];
  if (!entry) return "מחיר שמור";
  return `${[chain, entry.storeName].filter(Boolean).join(" ")}, ${dayMonth(entry.updatedAt)}`;
}

// ---- בחירת מוצר ----
const without = (item, ...keys) => {
  const out = { ...item };
  keys.forEach((k) => delete out[k]);
  return out;
};
export function chooseCandidate(item, c, { chain, storeName, at }) {
  return {
    ...without(item, "priceCandidates", "priceNoMatch", "priceManual"),
    barcode: c.barcode,
    price: c.price,
    weighted: !!c.weighted,
    chainPrices: { ...(item.chainPrices || {}), [chain]: { price: c.price, updatedAt: at, storeName: storeName || "" } },
  };
}
// "אף אחד לא מתאים": נזכר לפי השם, כך ששינוי שם מחזיר הצעות.
export const rejectCandidates = (item) => ({ ...without(item, "priceCandidates"), priceNoMatch: normalizeName(item.name) });
export const setManualPrice = (item, price) => ({ ...rejectCandidates(item), price });
export function resetChoice(item) {
  const out = without(item, "barcode", "chainPrices", "weighted", "priceCandidates", "priceNoMatch", "priceManual");
  if (item.barcode) out.price = null;
  return out;
}

// ---- מעבר בין הרשימה לקטלוג ----
const PRICE_FIELDS = ["barcode", "price", "weighted", "chainPrices", "priceCandidates", "priceNoMatch", "priceManual"];

// מה עובר מפריט לקטלוג ובחזרה. בלי בחירה (barcode / "אף אחד") לא עוברים מחירים, רק מועמדים.
export function priceCarry(source) {
  const keys = source?.barcode ? ["barcode", "price", "weighted", "chainPrices", "priceManual"]
    : source?.priceNoMatch ? ["priceNoMatch", "price"]
    : ["priceCandidates"];
  return Object.fromEntries(keys.filter((k) => source?.[k] != null).map((k) => [k, source[k]]));
}
// רשומת קטלוג מעודכנת לפי פריט שנקנה, או null אם אין מה לעדכן.
export function catalogWithPrice(entry, item) {
  const carried = priceCarry(item);
  const chosen = item.barcode || item.priceNoMatch;
  if (!Object.keys(carried).length || (!chosen && (entry.barcode || entry.priceNoMatch))) return null;
  const next = { ...without(entry, ...PRICE_FIELDS), ...carried };
  return JSON.stringify(priceCarry(next)) === JSON.stringify(priceCarry(entry)) ? null : next;
}
export const clearPriceFields = (entry) => without(entry, ...PRICE_FIELDS);
