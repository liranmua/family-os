// "קניות אישיות" — נתונים בדויים בלבד.
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../app/js/personal-list.js";
import { SHOP_STORE_TYPES } from "../app/js/constants.js";
import { buildSnapshot } from "./sheets-logic.mjs";

test("קישור: רק http/https, נשמר url.href מנורמל", () => {
  assert.equal(P.safeLink("  https://Example.com/a b "), "https://example.com/a%20b");
  assert.equal(P.safeLink("http://example.com"), "http://example.com/");
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", " java\nscript:alert(1)", "data:text/html,x", "file:///c:/x", "mailto:a@example.com", "www.example.com", "", null])
    assert.equal(P.safeLink(bad), null, String(bad));
});

test("תצוגת קישור: hostname בלבד; לא תקין = טקסט מוקף", () => {
  const ok = P.linkHtml("https://shop.example.com/path?q=1");
  assert.match(ok, /^<a [^>]*href="https:\/\/shop\.example\.com\/path\?q=1"/);
  assert.match(ok, /target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">shop\.example\.com<\/a>$/);
  const bad = P.linkHtml('javascript:alert("<x>")');
  assert.ok(!bad.includes("<a ") && !bad.includes("href") && bad.includes("&lt;x&gt;"));
  assert.equal(P.linkHtml(null), "");
});

test("מחיר: ריק = לא ידוע (לא 0), אי-שלילי בלבד, מטבע", () => {
  assert.deepEqual(P.parsePrice(""), { price: null });
  assert.deepEqual(P.parsePrice("0"), { price: 0 });
  assert.deepEqual(P.parsePrice("12.95"), { price: 12.95 });
  assert.equal(P.parsePrice("-1"), null);
  assert.equal(P.parsePrice("abc"), null);
  assert.equal(P.formatPrice({ price: null }), "לא ידוע");
  assert.equal(P.formatPrice({ price: 0 }), "₪0");
  assert.equal(P.formatPrice({ price: 1234.5, currency: "$" }), "$1,234.5");
  assert.equal(P.formatPrice({ price: 3, currency: "<b>" }), "₪3");
});

test("ברירות מחדל, תאריך הוספה ותוויות", () => {
  assert.equal(P.ownerForEmail("liranmua@gmail.com"), "לירן");
  assert.equal(P.ownerForEmail("someone@example.com"), "לירן");
  assert.equal(P.formatAddedAt(new Date(2026, 11, 1, 12).getTime()), "01/12/2026");
  assert.equal(P.formatAddedAt(undefined), "—");
  assert.deepEqual(P.labelSuggestions([{ category: "מזון" }], []), ["מקצועי"], "תוויות של רשימות רגילות לא מוצעות");
  assert.deepEqual(P.labelSuggestions([{ storeType: "personal", category: "ב" }], [{ storeType: "personal", category: "א" }]), ["א", "ב"]);
});

test("personal לא ברשימות הרגילות ולא בספירת החסרים בתמונת המצב", () => {
  assert.ok(!SHOP_STORE_TYPES.includes(P.PERSONAL_STORE));
  const shopping = [{ name: "א", storeType: "personal", status: "חסר" }];
  const snap = buildSnapshot({ tasks: [], projects: [], shopping, now: new Date("2026-12-20T07:00:00Z"), emailStats: null, lastError: null });
  const missing = snap.summary.filter((r) => String(r[0]).startsWith("קניות חסרות"));
  assert.equal(missing.length, 3);
  assert.ok(missing.every((r) => r[1] === 0));
});
