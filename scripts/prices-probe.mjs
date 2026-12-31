// Family OS — שלב 0: האם אפשר להוריד את קבצי המחירים מ-GitHub Actions (Family_OS_Chain_Prices_Brief.md).
// מדפיס מספרים וקודי שגיאה בלבד (בלי שמות, ברקודים או מספרי סניף). לא נוגע ב-Firestore.
// שורות "::notice" מופיעות בעמוד ההרצה גם בלי לפתוח את הלוג.
import { CHAIN_NAMES, openSource, latest } from "./price-sources.mjs";
import { parseStores, parsePrices } from "./price-xml.mjs";
import { storesNear } from "./price-logic.mjs";

const kb = (n) => Math.round(n / 1024);
let failed = 0;

for (const chain of CHAIN_NAMES) {
  const started = Date.now();
  let step = "stores-list";
  try {
    const source = openSource(chain);
    const storesEntry = latest(await source.listStores());
    if (!storesEntry) throw Object.assign(new Error(), { code: "NO_FILE" });
    step = "stores-download";
    const storesBuf = await source.download(storesEntry);
    const { stores } = await parseStores(storesBuf);
    const near = storesNear(stores);

    step = "price-list";
    const priceFiles = await source.listPriceFull();
    const withFile = new Set(priceFiles.map((e) => e.storeId));
    const entry = latest(priceFiles, near.find((s) => withFile.has(s.storeId))?.storeId ?? priceFiles[0]?.storeId);
    if (!entry) throw Object.assign(new Error(), { code: "NO_FILE" });
    step = "price-download";
    const priceBuf = await source.download(entry);
    step = "price-parse";
    let weighted = 0;
    const prices = await parsePrices(priceBuf, (i) => { if (i.weighted) weighted++; });
    if (!stores.length || !prices.count) throw Object.assign(new Error(), { code: "EMPTY" });

    console.log(`::notice title=prices-probe::${chain}: OK, stores ${stores.length}, near ${near.length}, pricefull files ${priceFiles.length}, ` +
      `products ${prices.count}, weighted ${weighted}, stores file ${kb(storesBuf.length)}KB, price file ${kb(priceBuf.length)}KB (xml ${kb(prices.size)}KB), ` +
      `${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (e) {
    failed++;
    console.log(`::error title=prices-probe::${chain}: FAILED at ${step}, code ${e?.code || "ERROR"}, ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }
}

process.exit(failed ? 1 : 0);
