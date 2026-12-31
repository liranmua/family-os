// Family OS — ריענון מחירי סופר (Family_OS_Chain_Prices_Brief.md). רץ מ-price-refresh.yml ומ-push-check.yml.
// PRICES_DRY_RUN=1: מחשב ומדפיס מספרים בלי לכתוב ל-Firestore.
import admin from "firebase-admin";
import { openSource } from "./price-sources.mjs";
import { runRefresh, errorCode } from "./price-job.mjs";

const FAMILY_ID = "fam_fd8a2e611ce12ff0e8bce649"; // כמו app/js/firebase.js — מזהה ניתוב, לא סוד

const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (!keyJson) {
  console.error("prices: FIREBASE_SERVICE_ACCOUNT_KEY is missing");
  process.exit(1);
}

try {
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)) });
  const family = admin.firestore().collection("families").doc(FAMILY_ID);
  const settingsRef = family.collection("meta").doc("shopPrices");
  const rows = async (name) => (await family.collection(name).get()).docs
    .filter((d) => d.id !== "_placeholder")
    .map((d) => ({ ...d.data(), id: d.id }));

  const store = {
    readSettings: async () => (await settingsRef.get()).data()?.value,
    writeSettings: (partial) => settingsRef.set({ value: partial }, { merge: true }),
    readItems: async () => ({ shopping: await rows("shopping"), inventory: await rows("inventory") }),
    // update ולא set: לא דורס עריכה מקבילה ולא מחזיר לחיים פריט שנמחק.
    updateItem: (collection, id, { set, remove }) => family.collection(collection).doc(id).update({
      ...set,
      ...Object.fromEntries(remove.map((k) => [k, admin.firestore.FieldValue.delete()])),
    }),
  };

  const result = await runRefresh({ store, openSource, dryRun: process.env.PRICES_DRY_RUN === "1" });
  process.exit(result.error ? 1 : 0);
} catch (e) {
  console.error(`prices: failed ${errorCode(e)}`); // קוד בלבד: הלוג ציבורי
  process.exit(1);
}
