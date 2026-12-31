// בדיקות למחירי הרשתות. נתונים בדויים בלבד (הריפו ציבורי): ברקודים, מוצרים ומספרי סניף מומצאים.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import * as P from "../app/js/shop-prices.js";
import * as L from "./price-logic.mjs";
import { parsePrices, parseStores } from "./price-xml.mjs";
import { openSource, parseFileName, latest, parseHaziPage, SourceError } from "./price-sources.mjs";
import { runRefresh } from "./price-job.mjs";

const item = (code, name, price, extra = {}) => `<Item><ItemCode>${code}</ItemCode><ItemName>${name}</ItemName>
  <ManufactureName>${extra.maker || "לא ידוע"}</ManufactureName><UnitQty>${extra.unitQty || "גרם"}</UnitQty><Quantity>${extra.quantity ?? 100}</Quantity>
  <UnitOfMeasure>${extra.uom || "100 גרם"}</UnitOfMeasure><bIsWeighted>${extra.weighted ? 1 : 0}</bIsWeighted>
  <ItemPrice>${price}</ItemPrice><UnitOfMeasurePrice>${extra.unitPrice ?? price}</UnitOfMeasurePrice></Item>`;
const priceXml = (items) => `<?xml version="1.0" encoding="UTF-8"?><Root><StoreId>901</StoreId><Items>${items.join("")}</Items></Root>`;
const FILE = zlib.gzipSync(priceXml([
  item("9990000000011", "חלב בדוי 3% 1 ליטר", "7.10", { maker: "מחלבת דמה", unitQty: "ליטר", quantity: 1 }),
  item("9990000000028", "חלב בדוי 1% 1 ליטר", "6.90", { unitQty: "ליטר", quantity: 1 }),
  item("9990000000035", "שוקולד חלב בדוי", "5.00"),
  item("9990000000042", "עגבניה בדויה", "0.80", { weighted: true, uom: "100 גרם", unitPrice: "0.80" }),
  item("9990000000059", "פריט בלי מחיר", "0"),
]));
const STORES = Buffer.from("\ufeff" + `<?xml version="1.0" encoding="utf-16"?><Root><Stores>
  <Store><StoreId>901</StoreId><StoreName>סניף רחובות בדוי</StoreName><City>0</City><Address>unknown</Address></Store>
  <Store><StoreId>902</StoreId><StoreName>סניף רחוק בדוי</StoreName><City>0</City><Address>unknown</Address></Store></Stores></Root>`, "utf16le");

const file = (name) => ({ ...parseFileName(name), name, ref: name });
const fakeSource = (priceFile = FILE) => ({
  listStores: async () => [file("Stores111-000-20300101-010000.xml")],
  listPriceFull: async () => [file("PriceFull111-000-901-20300101-004000.gz"), file("PriceFull111-000-902-20300101-004000.gz")],
  download: async (e) => (e.kind === "stores" ? STORES : priceFile),
});

function memoryStore(settings, shopping = [], inventory = []) {
  const data = { settings, shopping, inventory, updates: [], writes: 0 };
  return {
    data,
    readSettings: async () => data.settings,
    writeSettings: async (p) => { data.writes++; data.settings = { ...data.settings, ...p }; },
    readItems: async () => ({ shopping: data.shopping, inventory: data.inventory }),
    updateItem: async (collection, id, { set, remove }) => {
      data.writes++;
      data.updates.push(id);
      const i = data[collection].findIndex((x) => x.id === id);
      const next = { ...data[collection][i], ...set };
      remove.forEach((k) => delete next[k]);
      data[collection][i] = next;
    },
  };
}
const CHAIN = "יוחננוף";
const chains = [{ chain: CHAIN, storeId: 901, storeName: "סניף רחובות בדוי", main: true }];
// 2030-01-03 הוא יום חמישי; בחורף ישראל = UTC+2.
const THU_17 = new Date("2030-01-03T15:00:00Z");
const run = (store, now = THU_17, source = fakeSource(), log = () => {}, extra = {}) => runRefresh({ store, openSource: () => source, now, log, ...extra });

test("פענוח: gzip, UTF-16, רשומה בלי מחיר לא נספרת", async () => {
  const got = [];
  const info = await parsePrices(FILE, (i) => got.push(i));
  assert.equal(info.count, 4);
  assert.equal(got[0].barcode, "9990000000011");
  assert.equal(got[0].price, 7.1);
  assert.equal((await parseStores(STORES)).stores.length, 2);
});

test("מחיר לק\"ג למוצר שקיל לפי יחידת המידה", () => {
  assert.equal(L.shelfPrice({ weighted: true, unitOfMeasure: "100 גרם", unitPrice: 0.8, price: 0.8 }), 8);
  assert.equal(L.shelfPrice({ weighted: true, unitOfMeasure: "גרם 100", unitPrice: 4.8, price: 48 }), 48);
  assert.equal(L.shelfPrice({ weighted: true, unitOfMeasure: "1קילוגרם", unitPrice: 31, price: 31 }), 31);
  assert.equal(L.shelfPrice({ weighted: false, unitOfMeasure: "100 גרם", unitPrice: 4, price: 12 }), 12);
});

test("כמות: מספר מוביל, גרמים, ברירת מחדל 1", () => {
  assert.equal(P.qtyFactor("2", false), 2);
  assert.equal(P.qtyFactor("1,5 ק״ג", true), 1.5);
  assert.equal(P.qtyFactor("500 גרם", true), 0.5);
  assert.equal(P.qtyFactor("500 גרם", false), 1);
  assert.equal(P.qtyFactor("קרטון", false), 1);
  assert.equal(P.qtyFactor("", false), 1);
});

test("דירוג מועמדים: שם העצם ראשון, בלי התאמה — ריק", async () => {
  const products = new Map();
  await parsePrices(FILE, (p) => products.set(p.barcode, L.toProduct(p)));
  const match = L.buildMatcher(products);
  const milk = match("חלב 3%");
  assert.equal(milk[0].barcode, "9990000000011");
  assert.equal(milk[0].manufacturer, "מחלבת דמה");
  assert.equal(milk[1].barcode, "9990000000028");
  assert.equal(match("עגבניות")[0].price, 8); // יחיד/רבים, לק"ג
  assert.deepEqual(match("אקונומיקה"), []);
  assert.deepEqual(match("3"), []);
  assert.ok(match("חלב").length <= 5);
});

test("ריצה: מחיר לפי barcode, מועמדים בלי בחירה אוטומטית, רק סופר", async () => {
  const store = memoryStore({ chains },
    [{ id: "S1", name: "חלב", barcode: "9990000000011", price: 1 }, { id: "S2", name: "עגבניות", storeType: "סופר" },
      { id: "S3", name: "חלב", storeType: "סופר-פארם" }, { id: "S4", name: "חלב", storeType: "personal" }],
    [{ id: "I1", name: "חלב בדוי", storeType: "סופר" }]);
  const result = await run(store);
  const [milk, tomato] = store.data.shopping;
  assert.equal(milk.price, 7.1);
  assert.deepEqual(milk.chainPrices[CHAIN], { price: 7.1, updatedAt: THU_17.toISOString(), storeName: "סניף רחובות בדוי" });
  assert.equal(tomato.barcode, undefined);
  assert.equal(tomato.price, undefined);
  assert.equal(tomato.priceCandidates[0].price, 8);
  assert.ok(store.data.inventory[0].priceCandidates.length);
  assert.deepEqual(store.data.updates.sort(), ["I1", "S1", "S2"]);
  assert.equal(result.reads, 1 + 4 + 1);
  assert.equal(store.data.settings.lastRunKey, "2030-01-03");
  assert.equal(store.data.settings.lastError, null);
  assert.deepEqual(store.data.settings.stores[CHAIN], [{ storeId: 901, storeName: "סניף רחובות בדוי" }]);
});

test("אין שינוי — אין כתיבה לפריט", async () => {
  const store = memoryStore({ chains }, [{ id: "S1", name: "חלב", barcode: "9990000000011" }, { id: "S2", name: "עגבניות" }]);
  await run(store);
  store.data.updates = [];
  store.data.settings = { ...store.data.settings, requestedAt: "2030-01-03T16:00:00.000Z" };
  await run(store, new Date("2030-01-03T16:01:00Z"));
  assert.deepEqual(store.data.updates, []);
});

test("מניעת ריצה כפולה: פעם בשבוע, ו-requestedAt חדש מריץ שוב", async () => {
  const store = memoryStore({ chains });
  assert.equal((await run(store)).ran, true);
  const again = await run(store, new Date("2030-01-03T16:00:00Z"));
  assert.deepEqual(again, { ran: false, reads: 1, writes: 0 });
  assert.equal((await run(store, new Date("2030-01-09T20:00:00Z"))).ran, false); // רביעי שאחרי
  assert.equal((await run(store, new Date("2030-01-10T15:00:00Z"))).ran, true);
  store.data.settings.requestedAt = "2030-01-10T15:30:00.000Z";
  assert.equal((await run(store, new Date("2030-01-10T15:31:00Z"))).ran, true);
});

test("לפני השעה לא רצים; הרצה מאוחרת משלימה את המועד (catch-up)", () => {
  const s = P.readSettings({ chains, lastRunKey: "2029-12-27", lastRunAt: "2029-12-27T14:00:00.000Z" });
  assert.equal(L.decideRun(s, new Date("2030-01-03T13:30:00Z")), null); // חמישי 15:30
  assert.equal(L.decideRun(s, new Date("2030-01-03T14:00:00Z")).key, "2030-01-03"); // 16:00
  assert.equal(L.decideRun(s, new Date("2030-01-04T05:00:00Z")).key, "2030-01-03"); // למחרת
  assert.deepEqual(L.weekSlot(new Date("2030-07-04T13:00:00Z"), 4, 16).key, "2030-07-04"); // שעון קיץ: UTC+3
  assert.equal(L.decideRun(P.readSettings({}), THU_17), null); // לא הוגדר כלום
  assert.equal(L.decideRun(P.readSettings({ requestedAt: "2030-01-03T10:00:00.000Z" }), THU_17).reason, "requested");
});

test("כשל רשת: המחיר הקודם נשאר, נרשם קוד בלבד, ניסיון חוזר רק אחרי 3 שעות", async () => {
  const before = { id: "S1", name: "חלב", barcode: "9990000000011", price: 6, chainPrices: { [CHAIN]: { price: 6, updatedAt: "2029-12-27T00:00:00.000Z" } } };
  const store = memoryStore({ chains }, [{ ...before }]);
  const broken = { listStores: async () => { throw new SourceError("HTTP_403"); } };
  const result = await run(store, THU_17, broken);
  assert.equal(result.error.code, "HTTP_403");
  assert.deepEqual(store.data.shopping[0], before);
  assert.deepEqual(store.data.settings.lastError, { code: "HTTP_403", chain: CHAIN, at: THU_17.toISOString() });
  assert.equal(store.data.settings.lastRunKey, undefined);
  assert.equal(store.data.settings.stores, undefined); // רשימת הסניפים הקודמת לא נמחקת
  assert.equal((await run(store, new Date("2030-01-03T15:05:00Z"))).ran, false);
  assert.equal((await run(store, new Date("2030-01-03T18:05:00Z"))).ran, true);
});

test("מוצר שנעלם מהקובץ: המחיר נשאר; מחיר ידני מוחלף בריענון", async () => {
  const store = memoryStore({ chains }, [
    { id: "S1", name: "ישן", barcode: "9990000009999", price: 3 },
    { id: "S2", name: "חלב", barcode: "9990000000011", price: 99, priceManual: true },
  ]);
  await run(store);
  assert.equal(store.data.shopping[0].price, 3);
  assert.equal(store.data.shopping[1].price, 7.1);
  assert.equal(store.data.shopping[1].priceManual, undefined);
});

test("\"אף אחד לא מתאים\" לא מוצע שוב, ושינוי שם מחזיר הצעות", async () => {
  const rejected = P.rejectCandidates({ id: "S1", name: "חלב", priceCandidates: [{}] });
  const store = memoryStore({ chains }, [rejected]);
  await run(store);
  assert.equal(store.data.shopping[0].priceCandidates, undefined);
  store.data.shopping[0].name = "עגבניות";
  store.data.settings.requestedAt = "2030-01-03T16:00:00.000Z";
  await run(store, new Date("2030-01-03T16:01:00Z"));
  assert.ok(store.data.shopping[0].priceCandidates.length);
});

test("DRY RUN: מחשב בלי לכתוב; בלוג אין שמות, ברקודים או מספרי סניף", async () => {
  const store = memoryStore({ chains }, [{ id: "S1", name: "חלב", barcode: "9990000000011" }, { id: "S2", name: "עגבניות" }]);
  const lines = [];
  await run(store, THU_17, fakeSource(), (l) => lines.push(l), { dryRun: true });
  assert.equal(store.data.writes, 0);
  const out = lines.join("\n");
  assert.match(out, /1 priced, 1 candidates/);
  for (const secret of ["חלב", "עגבני", "999000", "901", "רחובות"]) assert.ok(!out.includes(secret), secret);
});

test("בחירה, מחיר ידני, איפוס, ומעבר לקטלוג ובחזרה", () => {
  const offered = { id: "S1", name: "חלב", qty: "2", priceCandidates: [{ barcode: "9990000000011", price: 7.1 }] };
  assert.ok(P.needsChoice(offered));
  const chosen = P.chooseCandidate(offered, offered.priceCandidates[0], { chain: CHAIN, storeName: "בדוי", at: "2030-01-03T10:00:00.000Z" });
  assert.equal(chosen.priceCandidates, undefined);
  assert.equal(P.lineTotal(chosen), 14.2);
  assert.equal(P.priceSource(chosen, chains), "יוחננוף בדוי, 3/1");

  const entry = P.catalogWithPrice({ id: "I1", name: "חלב", category: "גבינות וחלב" }, chosen);
  assert.equal(entry.barcode, "9990000000011");
  assert.equal(entry.category, "גבינות וחלב");
  assert.equal(P.priceCarry(entry).price, 7.1);
  assert.equal(P.catalogWithPrice(entry, chosen), null); // אין שינוי — אין כתיבה
  assert.equal(P.catalogWithPrice(entry, { name: "חלב" }), null); // פריט בלי בחירה לא מוחק את הבחירה שבקטלוג

  const manual = P.setManualPrice(offered, 5);
  assert.equal(manual.price, 5);
  assert.equal(P.priceSource(manual, chains), "מחיר ידני");
  assert.deepEqual(P.priceCarry(manual), { priceNoMatch: "חלב", price: 5 });

  const reset = P.resetChoice(chosen);
  assert.equal(reset.barcode, undefined);
  assert.equal(reset.price, null);
  assert.equal(P.clearPriceFields(entry).barcode, undefined);
});

test("סכום עגלה: ~ כשחסר מחיר, והשוואה רק עם כמה רשתות", () => {
  const items = [
    { price: 7, qty: "2", barcode: "a", chainPrices: { א: { price: 7 }, ב: { price: 6 } } },
    { price: 10, qty: "500 גרם", weighted: true, barcode: "b", chainPrices: { א: { price: 10 } } },
    { name: "בלי", priceCandidates: [{}] },
  ];
  const one = P.cartSummary(items, [{ chain: "א" }]);
  assert.deepEqual([one.total, one.counted, one.count, one.approx, one.pending, one.perChain], [19, 2, 3, true, 1, []]);
  const two = P.cartSummary(items, [{ chain: "א" }, { chain: "ב" }]);
  assert.deepEqual(two.perChain, [{ chain: "א", count: 2, total: 19 }, { chain: "ב", count: 1, total: 12 }]);
  assert.equal(P.cartSummary([items[0]], []).approx, false);
});

test("ויקטורי וחצי חינם לא מוצעות ולא מעובדות", () => {
  assert.deepEqual(P.PRICE_CHAINS, [CHAIN]);
  assert.deepEqual(P.readSettings({ chains: [{ chain: "ויקטורי", storeId: 1 }] }).chains, []);
});

test("שמות קבצים, ודף חצי חינם", () => {
  assert.deepEqual(parseFileName("PriceFull111-000-007-20300101-004101.gz"), { kind: "pricefull", storeId: 7, stamp: "20300101004101" });
  assert.equal(parseFileName("PriceFull111-001-083-20300101-091325.gz").storeId, 83);
  assert.equal(parseFileName("Stores111-000-20300101060100-060100.gz").storeId, null);
  assert.equal(latest([file("PriceFull1-0-5-20300101-010000.gz"), file("PriceFull1-0-5-20300102-010000.gz")], 5).stamp, "20300102010000");
  const page = parseHaziPage('<a href="https://x.example/PriceFull111-000-204-20300101-194825.gz">הורדה</a><a href="?p=3&s=">3</a>');
  assert.equal(page.entries[0].storeId, 204);
  assert.equal(page.pages, 3);
});

test("כניסה ל-Cerberus: טוקן, עוגייה, רשימה; חסימה מחזירה קוד בלבד", async () => {
  const calls = [];
  const reply = (status, body, headers = {}) => new Response(body, { status, headers });
  const fetchImpl = async (url, opts) => {
    calls.push([new URL(url).pathname, opts.body ? String(opts.body) : "", opts.headers?.Cookie || ""]);
    if (url.endsWith("/login")) return reply(200, '<meta name="csrftoken" content="T1"/>', { "set-cookie": "cftpSID=abc; path=/" });
    if (url.endsWith("/login/user")) return reply(302, "", { location: "/file" });
    if (url.endsWith("/file")) return reply(200, '<meta name="csrftoken" content="T2"/>');
    return reply(200, JSON.stringify({ aaData: [{ fname: "PriceFull111-000-901-20300101-004000.gz" }] }), { "content-type": "application/json" });
  };
  const list = await openSource(CHAIN, { fetchImpl, gapMs: 0 }).listPriceFull();
  assert.equal(list[0].storeId, 901);
  assert.match(calls[1][1], /username=yohananof&password=&csrftoken=T1/);
  assert.match(calls[3][1], /csrftoken=T2/);
  assert.match(calls[3][2], /cftpSID=abc/);
  const blocked = openSource(CHAIN, { fetchImpl: async () => reply(403, "secret body"), gapMs: 0 });
  await assert.rejects(blocked.listStores(), (e) => e.code === "HTTP_403" && !e.message.includes("secret"));
});
