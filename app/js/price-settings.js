// Family OS — הגדרות › "מחירי סופר" (ללירן בלבד, Family_OS_Chain_Prices_Brief.md).
// האפליקציה רק כותבת הגדרות ובקשת ריענון; את המחירים מביא scripts/price-refresh.mjs.

import { state, saveShopPrices } from "./state.js";
import { canSeeMarket } from "./market.js";
import { PRICE_CHAINS, readSettings, mainChain } from "./shop-prices.js";
import { DAY_NAMES, esc } from "./constants.js";
import { toast } from "./toast.js";

const CHAIN = PRICE_CHAINS[0];

const when = (iso) => new Date(iso).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
const hourLabel = (h) => `${String(h).padStart(2, "0")}:00`;

function statusText(s) {
  if (s.requestedAt && s.requestedAt > (s.lastRunAt || "")) return "בקשת ריענון ממתינה (בדרך כלל כמה דקות)";
  return s.lastRunAt ? `ריצה אחרונה: ${when(s.lastRunAt)}` : "עדיין לא רץ";
}

export function renderPriceSettings() {
  const el = document.getElementById("shopPriceSettings");
  if (!el) return;
  el.hidden = !canSeeMarket();
  if (el.hidden) { el.innerHTML = ""; return; }

  const s = readSettings(state.shopPrices);
  const chosen = mainChain(s.chains);
  const stores = s.stores[CHAIN] || [];
  // הסניף שנבחר נשאר ברשימה גם אם לא הופיע בריצה האחרונה.
  const options = chosen && !stores.some((x) => x.storeId === chosen.storeId) ? [chosen, ...stores] : stores;

  el.innerHTML = `
    <h3 class="settings-sub" style="margin-top:20px">🏷️ מחירי סופר</h3>
    <div class="log-empty" style="margin:0 0 10px">
      רשת: <b>${esc(CHAIN)}</b>. ויקטורי וחצי חינם חוסמות גישה מהשרתים שמריצים את הריענון.
      מחירי מדף, בלי מבצעים.
    </div>
    ${s.lastError ? `<div class="field-error" style="margin-bottom:10px">הריענון האחרון נכשל: ${esc(s.lastError.chain)} ${esc(s.lastError.code)}, ${esc(when(s.lastError.at))}. המחירים הקודמים נשארו.</div>` : ""}
    ${options.length ? `
    <div class="form-grid">
      <div class="form-field"><label for="priceStore">סניף</label><select id="priceStore">
        ${chosen ? "" : `<option value="">בחרו סניף</option>`}
        ${options.map((x) => `<option value="${esc(String(x.storeId))}" ${chosen && x.storeId === chosen.storeId ? "selected" : ""}>${esc(x.storeName)}</option>`).join("")}
      </select></div>
      <div class="form-field"><label for="priceDay">יום ריענון</label><select id="priceDay">
        ${DAY_NAMES.map((d, i) => `<option value="${i}" ${i === s.refreshDay ? "selected" : ""}>${esc(d)}</option>`).join("")}
      </select></div>
      <div class="form-field"><label for="priceHour">שעה</label><select id="priceHour">
        ${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === s.refreshHour ? "selected" : ""}>${hourLabel(h)}</option>`).join("")}
      </select></div>
    </div>` : ""}
    <div class="toolbar-row" style="justify-content:space-between;align-items:center">
      <span style="font-size:13px">${esc(statusText(s))}</span>
      <button class="icon-edit-btn" id="priceRefreshBtn">${options.length ? "רענן עכשיו" : "טעינת רשימת סניפים"}</button>
    </div>`;

  const save = (partial, message) => { saveShopPrices(partial); if (message) toast(message); };
  const request = () => new Date().toISOString();

  document.getElementById("priceRefreshBtn").addEventListener("click", () =>
    save({ requestedAt: request() }, "נשלחה בקשה. זה לוקח בדרך כלל כמה דקות."));
  document.getElementById("priceStore")?.addEventListener("change", (e) => {
    const store = options.find((x) => String(x.storeId) === e.target.value);
    if (!store) return;
    // בחירת סניף מבקשת ריענון מיד.
    save({ chains: [{ chain: CHAIN, storeId: store.storeId, storeName: store.storeName, main: true }], requestedAt: request() },
      "הסניף נשמר. המחירים יתעדכנו בעוד כמה דקות.");
  });
  document.getElementById("priceDay")?.addEventListener("change", (e) => save({ refreshDay: Number(e.target.value) }, "נשמר"));
  document.getElementById("priceHour")?.addEventListener("change", (e) => save({ refreshHour: Number(e.target.value) }, "נשמר"));
}
