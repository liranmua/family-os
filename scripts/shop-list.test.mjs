// Family OS — בדיקות ללוגיקת רשימת הקניות (כמות, קנייה לקטלוג) ולתמונת המצב. נתונים בדויים בלבד.
import test from "node:test";
import assert from "node:assert/strict";
import { numericQty, stepQty, planPurchases, IN_CART, MISSING, inCart } from "../app/js/shop-list.js";
import { lineTotal } from "../app/js/shop-prices.js";
import { SHOP_STATUS_OPTIONS } from "../app/js/constants.js";
import { buildSnapshot } from "./sheets-logic.mjs";

test("numericQty: מספר בלבד; ריק = 1; טקסט = null", () => {
  assert.equal(numericQty("3"), 3);
  assert.equal(numericQty(" 1,5 "), 1.5);
  assert.equal(numericQty(""), 1);
  assert.equal(numericQty(null), 1);
  for (const text of ["קרטון", "500 גרם", "2 ק״ג", "-1", "1-2"]) assert.equal(numericQty(text), null, text);
});

test("stepQty: פריט רגיל בצעד 1 ומינימום 1", () => {
  assert.equal(stepQty("1", false, 1), "2");
  assert.equal(stepQty("3", false, -1), "2");
  assert.equal(stepQty("1", false, -1), null);
  assert.equal(stepQty("", false, 1), "2");
  assert.equal(stepQty("1.5", false, -1), "1");
});

test("stepQty: פריט שקיל בצעד 0.5; כמות קטנה מהמינימום לא קופצת למעלה", () => {
  assert.equal(stepQty("1", true, 1), "1.5");
  assert.equal(stepQty("1", true, -1), "0.5");
  assert.equal(stepQty("0.5", true, -1), null);
  assert.equal(stepQty("0.3", true, -1), null);
  assert.equal(stepQty("0.3", true, 1), "0.8");
});

test("stepQty: טקסט חופשי לא משתנה", () => {
  assert.equal(stepQty("קרטון", false, 1), null);
});

test("שינוי כמות משנה את הסה״כ ולא נוגע בשדות המחיר", () => {
  const item = { name: "מוצר בדוי", qty: "1", price: 4, barcode: "000", chainPrices: { x: { price: 4 } }, weighted: false };
  const next = { ...item, qty: stepQty(item.qty, item.weighted, 1) };
  assert.equal(lineTotal(next), 8);
  assert.deepEqual([next.barcode, next.chainPrices], [item.barcode, item.chainPrices]);
});

test("ערכי הסטטוס הם אלה הקיימים", () => {
  assert.deepEqual(SHOP_STATUS_OPTIONS, [MISSING, IN_CART]);
  assert.equal(inCart({ status: IN_CART }), true);
  assert.equal(inCart({}), false);
});

const item = (over) => ({ id: "SHP-001", storeType: "סופר", category: null, status: IN_CART, ...over });

test("planPurchases: רשומה חדשה לקטלוג, עם undo שמוחק אותה", () => {
  const plan = planPurchases([item({ name: "זעפרן בדוי" })], []);
  assert.equal(plan.puts.length, 1);
  assert.equal(plan.puts[0].id, "INV-001");
  assert.deepEqual(plan.remove, ["INV-001"]);
  assert.deepEqual(plan.restore, []);
});

test("planPurchases: כמה פריטים מקבלים מזהים שונים, ויחיד/רבים הם רשומה אחת", () => {
  const plan = planPurchases(
    [item({ id: "SHP-001", name: "מפה" }), item({ id: "SHP-002", name: "מפות" }), item({ id: "SHP-003", name: "קשתית" })],
    [{ id: "INV-004", name: "קשית", storeType: "סופר" }],
  );
  assert.deepEqual(plan.puts.map((r) => r.id), ["INV-005", "INV-006"]);
  assert.deepEqual(plan.remove, ["INV-005", "INV-006"]);
});

test("planPurchases: רשומה קיימת בלי שינוי לא נכתבת", () => {
  const plan = planPurchases([item({ name: "כוסית" })], [{ id: "INV-001", name: "כוסית", storeType: "סופר" }]);
  assert.deepEqual(plan, { puts: [], restore: [], remove: [] });
});

test("planPurchases: מוצר שנבחר מעדכן את הקטלוג, ו-undo מחזיר את המקור", () => {
  const original = { id: "INV-001", name: "כוסית", storeType: "סופר" };
  const plan = planPurchases([item({ name: "כוסית", barcode: "000", price: 5, chainPrices: {} })], [original]);
  assert.equal(plan.puts[0].barcode, "000");
  assert.deepEqual(plan.restore, [original]);
  assert.deepEqual(plan.remove, []);
});

test("planPurchases: אותו שם בחנות אחרת הוא רשומה נפרדת, בלי שדות מחיר מחוץ לסופר", () => {
  const plan = planPurchases(
    [item({ name: "כוסית", storeType: "בית-אחר", barcode: "000", price: 5 })],
    [{ id: "INV-001", name: "כוסית", storeType: "סופר" }],
  );
  assert.equal(plan.puts[0].storeType, "בית-אחר");
  assert.equal("barcode" in plan.puts[0], false);
});

test("תמונת המצב: 'חסרות' סופרת רק סטטוס 'חסר', לא מה שבעגלה ולא האישית שסוננה", () => {
  const snap = buildSnapshot({
    tasks: [], projects: [], now: new Date("2027-01-03T06:00:00Z"), emailStats: null, lastError: null,
    shopping: [
      item({ id: "SHP-001", name: "א", status: MISSING }),
      item({ id: "SHP-002", name: "ב", status: IN_CART }),
      item({ id: "SHP-003", name: "ג", status: undefined }),
    ],
  });
  const row = JSON.stringify(snap).match(/\["קניות חסרות — סופר",(\d+)\]/);
  assert.equal(row && row[1], "2");
});
