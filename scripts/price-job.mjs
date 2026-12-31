// Family OS — הריענון עצמו, עם קלט/פלט מוזרק (כדי שאפשר לבדוק בלי Firestore ובלי רשת).
// לוג: מספרים וקודי שגיאה בלבד. אף פעם לא שמות פריטים, ברקודים או מספרי סניף.
import { PRICE_CHAINS, readSettings, mainChain } from "../app/js/shop-prices.js";
import { SUPERMARKET } from "../app/js/shop-text.js";
import { latest } from "./price-sources.mjs";
import { parseStores, parsePrices } from "./price-xml.mjs";
import { decideRun, weekSlot, storesNear, toProduct, buildMatcher, planItem } from "./price-logic.mjs";

const fail = (code) => Object.assign(new Error(code), { code });
export const errorCode = (e) => String(e?.code ?? e?.name ?? "ERROR").replace(/[^\w-]/g, "").slice(0, 40) || "ERROR";

async function fetchChain(source, wanted) {
  const storesFile = latest(await source.listStores());
  if (!storesFile) throw fail("NO_STORES_FILE");
  const { stores } = await parseStores(await source.download(storesFile));
  if (!stores.length) throw fail("EMPTY_STORES");
  const priceFiles = await source.listPriceFull();
  const withPrices = new Set(priceFiles.map((f) => f.storeId));
  const near = storesNear(stores.filter((s) => withPrices.has(s.storeId))).map(({ storeId, storeName }) => ({ storeId, storeName }));
  if (!wanted) return { near, products: null };

  const file = latest(priceFiles, wanted.storeId);
  if (!file) throw fail("NO_PRICE_FILE");
  const products = new Map();
  await parsePrices(await source.download(file), (p) => products.set(p.barcode, toProduct(p)));
  if (!products.size) throw fail("EMPTY_PRICES");
  return { near, products };
}

// store: { readSettings(), writeSettings(partial), readItems(), updateItem(collection, id, { set, remove }) }
export async function runRefresh({ store, openSource, now = new Date(), log = console.log, dryRun = false }) {
  let reads = 1;
  let writes = 0;
  const settings = readSettings(await store.readSettings());
  const run = dryRun ? { reason: "dry-run", key: weekSlot(now, settings.refreshDay, settings.refreshHour).key } : decideRun(settings, now);
  if (!run) return { ran: false, reads, writes };

  const at = now.toISOString();
  const write = async (partial) => { if (!dryRun) { await store.writeSettings(partial); writes++; } };
  await write({ lastRunAt: at }); // לפני ההורדה: ריצה שקרסה לא חוזרת כל 5 דקות

  const stores = {};
  const priceMaps = {};
  let error = null;
  for (const chain of PRICE_CHAINS) {
    const wanted = settings.chains.find((c) => c.chain === chain);
    try {
      const { near, products } = await fetchChain(openSource(chain), wanted);
      stores[chain] = near;
      if (products) priceMaps[chain] = { products, storeName: wanted.storeName || "" };
      log(`prices: ${chain} ${near.length} stores nearby`);
    } catch (e) {
      error = { code: errorCode(e), chain, at };
      log(`prices: ${chain} failed ${error.code}`);
    }
  }

  if (Object.keys(priceMaps).length) {
    const main = mainChain(settings.chains).chain;
    const matcher = priceMaps[main] ? buildMatcher(priceMaps[main].products) : null;
    const items = await store.readItems();
    reads += items.shopping.length + items.inventory.length;
    let priced = 0, offered = 0, total = 0, failed = 0;
    for (const collection of ["shopping", "inventory"]) {
      for (const item of items[collection]) {
        if ((item.storeType || SUPERMARKET) !== SUPERMARKET) continue;
        total++;
        const change = planItem(item, { priceMaps, main, matcher, at });
        if (item.barcode && priceMaps[main]?.products.has(item.barcode)) priced++;
        else if (change?.set.priceCandidates || (item.priceCandidates && !change?.remove.includes("priceCandidates"))) offered++;
        if (!change || dryRun) continue;
        try { await store.updateItem(collection, item.id, change); writes++; }
        catch (e) { failed++; error = { code: `ITEM_WRITE_${errorCode(e)}`, chain: main, at }; }
      }
    }
    log(`prices: ${main} ${priced} priced, ${offered} candidates`);
    log(`prices: ${total} items, ${failed} failed writes`);
  }

  await write({
    ...(Object.keys(stores).length ? { stores } : {}),
    ...(error ? {} : { lastRunKey: run.key }),
    lastError: error,
  });
  log(`prices: ${run.reason}, ${reads} firestore reads, ${writes} writes${dryRun ? " (dry run)" : ""}`);
  return { ran: true, reads, writes, error };
}
