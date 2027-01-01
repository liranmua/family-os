// Family OS — לוגיקת רשימת הקניות (Family_OS_Shopping_Hub_Brief.md): כמות, "בעגלה" וקנייה לקטלוג.
// מודול טהור (בלי state/cloud/DOM). qty נשאר טקסט, כמו בשדה הקיים.

import { nextId } from "./constants.js";
import { SUPERMARKET, findCatalogMatch } from "./shop-text.js";
import { priceCarry, catalogWithPrice } from "./shop-prices.js";
import { isPersonal } from "./personal-list.js";

export const IN_CART = "בעגלה";
export const MISSING = "חסר";
export const inCart = (item) => item.status === IN_CART;

// ---- כמות ----

const NUMBER = /^\d+(?:[.,]\d+)?$/;
// מספר, או null אם הכמות היא טקסט ("קרטון", "500 גרם"). ריק = 1, כמו בחישוב הסכום.
export function numericQty(qty) {
  const s = String(qty ?? "").trim();
  if (!s) return 1;
  return NUMBER.test(s) ? Number(s.replace(",", ".")) : null;
}

const formatQty = (n) => String(Math.round(n * 1000) / 1000);
export const qtyStep = (weighted) => (weighted ? 0.5 : 1);

// dir = 1 / -1. מחזירה את הכמות החדשה כטקסט, או null כשאין מה לשנות (טקסט חופשי, או כבר במינימום).
// המינימום הוא צעד אחד. כמות קטנה ממנו (0.3 ק"ג) לא "מתעגלת" למעלה בלחיצה על מינוס.
export function stepQty(qty, weighted, dir) {
  const n = numericQty(qty);
  if (n === null) return null;
  const step = qtyStep(weighted);
  const next = dir > 0 ? n + step : Math.min(n, Math.max(step, n - step));
  return next === n ? null : formatQty(next);
}

// ---- קנייה: מה קורה לקטלוג ----

// אותה לוגיקה ל"✓ קניתי" יחיד ול"סיימתי" על כמה פריטים. כל פריט רואה את מה שהקודמים כבר הוסיפו לקטלוג,
// כך ששני שמות של אותו פריט (יחיד/רבים) לא יוצרים שתי רשומות.
// מחזירה: puts — רשומות לכתיבה; undo — restore (רשומות לשחזור) ו-remove (מזהים של רשומות חדשות).
export function planPurchases(items, inventory) {
  const catalog = [...inventory];
  const puts = new Map();      // id -> הרשומה לכתיבה
  const originals = new Map(); // id -> הרשומה לפני השינוי
  const created = new Set();

  const write = (row) => {
    const i = catalog.findIndex((x) => x.id === row.id);
    if (i === -1) catalog.push(row);
    else {
      if (!created.has(row.id) && !originals.has(row.id)) originals.set(row.id, catalog[i]);
      catalog[i] = row;
    }
    puts.set(row.id, row);
  };

  for (const item of items) {
    const storeType = item.storeType || SUPERMARKET; // פריט ישן בלי storeType מוצג ב"סופר"
    const smart = storeType === SUPERMARKET;
    const dup = findCatalogMatch(catalog, item.name, storeType);
    if (!dup) {
      const id = nextId("INV", catalog.map((x) => x.id));
      created.add(id);
      write({
        id, name: item.name, category: item.category || null, storeType,
        ...(isPersonal(item) ? { link: item.link || null } : {}),
        ...(smart ? priceCarry(item) : {}),
      });
    } else if (isPersonal(item)) {
      // ברשימה האישית הרשומה הקיימת מתעדכנת בתווית/בקישור החדשים (לא נמחקים ערכים קיימים).
      const next = { ...dup, category: item.category || dup.category || null, link: item.link || dup.link || null };
      if (next.category !== dup.category || next.link !== dup.link) write(next);
    } else {
      const priced = smart ? catalogWithPrice(dup, item) : null;
      if (priced) write(priced);
    }
  }

  return { puts: [...puts.values()], restore: [...originals.values()], remove: [...created] };
}
