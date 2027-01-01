// Family OS — מודאל פירוט משימה + טופסי הוספה/עריכה/מחיקה.
// מבוסס family_hub_dashboard.html. כל שמירה עוברת דרך state.js (write-through ל-IndexedDB).

import { state, upsert, remove, applyBatch, saveFinance, saveShopPrices } from "./state.js";
import { deviceLabel } from "./cloud.js";
import { currentUser } from "./auth.js";
import { toast as showToast, showUndoToast } from "./toast.js";
import {
  CATEGORY_LIST, ASSIGNABLE_NAMES, ALL_PEOPLE_NAMES, EMAIL_TO_NAME, STATUS_LABEL, STATUS_CLASS, STATUS_ORDER,
  TYPE_META, PRIORITY_OPTIONS, FREQUENCY_OPTIONS, SHOP_STATUS_OPTIONS, SHOP_STORE_TYPES,
  DAY_NAMES, optionList, formatDateDisplay, nextId, todayStr, esc, escAttr, splitBulkText, validityLabel,
} from "./constants.js";
import {
  PERSONAL_STORE, CURRENCIES, LINK_ERROR, isPersonal, personalDefaults, ownerOf, ownerForEmail,
  safeLink, parsePrice, labelSuggestions,
} from "./personal-list.js";
import {
  SUPERMARKET, findActiveDuplicate, findCatalogMatch, categoryForNew, planAdditions, supermarketSuggestions,
  parseImportLines, planImport, guessCategory,
} from "./shop-text.js";
import {
  PRICE_CHAINS, readSettings as readPriceSettings, mainChain, needsChoice, chooseCandidate, rejectCandidates,
  setManualPrice, resetChoice, priceCarry, priceSource, clearPriceFields,
} from "./shop-prices.js";
import { planPurchases, inCart } from "./shop-list.js";
import { canSeeMarket } from "./market.js";
import { renderAll, projectProgress, subtaskProgress, groupByCategory } from "./render.js";
import { getActiveStoreType, categoryDatalistId, renderCatalog, renderStoreSeg, catalogCount, newCatalogUi, STORE_LABEL } from "./shop-screen.js";
import { showScreen } from "./nav.js";
import {
  fetchCalendarList as calFetchCalendarList, getAllCalendars as calGetAllCalendars,
  getSelectedCalendarIds as calGetSelectedCalendarIds, saveCalendarSettings as calSaveSettings,
  CALENDAR_TYPES, getCalendarType as calGetType,
  getEvents as calGetEvents, fetchEvents as calFetchEvents,
} from "./calendar.js";
import { pickFile as drivePickFile, getFolderId as driveGetFolderId } from "./drive.js";

const overlay = () => document.getElementById("modalOverlay");
const modalEl = () => document.getElementById("modal");

export function closeModal() {
  overlay().hidden = true;
  modalEl().innerHTML = "";
}
function openModal(html) {
  modalEl().innerHTML = html;
  overlay().hidden = false;
}

// ---- הוספה מרובה (הדבקת רשימה, Family_OS_Bulk_Add_Brief.md) ----
// חיווט משותף לכפתור-מתג + תיבת טקסט, בכל אחד משלושת המקומות (קניות/פריטי-קניות-
// לפרויקט/רשימת אריזה) — כל מקום מעביר את לוגיקת השמירה שלו בלבד.
function wireBulkAddToggle(ids, onSave) {
  const btn = document.getElementById(ids.btn);
  const form = document.getElementById(ids.form);
  const textarea = document.getElementById(ids.textarea);
  if (!btn || !form || !textarea) return;
  const close = () => { form.hidden = true; btn.hidden = false; textarea.value = ""; };
  btn.addEventListener("click", () => { form.hidden = false; btn.hidden = true; textarea.focus(); });
  document.getElementById(ids.cancel).addEventListener("click", close);
  document.getElementById(ids.save).addEventListener("click", async () => {
    const names = splitBulkText(textarea.value);
    if (!names.length) return;
    await onSave(names);
    close();
  });
}

// יוצר פריט קניות נפרד לכל שם, בברירות המחדל של הוספה בודדת רגילה (כמות=1,
// בלי הערות/מחיר, סטטוס "חסר"). linkedProjectId מתויג אוטומטית אם ניתן.
const newPersonalFields = () => personalDefaults(currentUser() && currentUser().email);

// ---- כפילויות בסופר (Family_OS_Supermarket_Upgrade_Brief.md) ----
const alreadyListed = (name) => `${name} כבר ברשימה`;
// פריט שנוסף מחדש מקבל מהקטלוג את המוצר שנבחר בעבר (barcode ומחיר אחרון).
const catalogPrice = (name) => priceCarry(findCatalogMatch(state.inventory, name, SUPERMARKET));

export async function bulkAddShoppingItems(names, storeType, linkedProjectId = null) {
  const smart = storeType === SUPERMARKET;
  const { toAdd, skipped } = smart ? planAdditions(names, state.shopping, storeType) : { toAdd: names, skipped: [] };
  if (smart) showToast(skipped.length ? `נוספו ${toAdd.length}, דילגתי על ${skipped.length} שכבר ברשימה` : `נוספו ${toAdd.length}`);
  for (const name of toAdd) {
    await upsert("shopping", {
      ...(storeType === PERSONAL_STORE ? newPersonalFields() : {}),
      name, storeType, category: smart ? categoryForNew(name, null, state.inventory) : null, qty: "1", price: null, notes: null, status: "חסר",
      linkedProjectId: linkedProjectId || null,
      addedBy: deviceLabel(),
      ...(smart ? catalogPrice(name) : {}),
    });
  }
}

// ---- כפתורי קיצור-דרך במסך הבית (Family_OS_Home_Shortcuts_Brief.md) ----
// אותן ברירות מחדל בדיוק כמו הוספה בודדת רגילה (taskFormBody / shoppingFormBody).
// מחזירה את ההודעה להציג אם לא נוסף (כבר ברשימה), אחרת null.
export async function quickAddShoppingItem(name, qty, storeType = "סופר") {
  const smart = storeType === SUPERMARKET;
  const dup = smart && findActiveDuplicate(state.shopping, name, storeType);
  if (dup) return alreadyListed(dup.name);
  await upsert("shopping", {
    name, storeType, category: smart ? categoryForNew(name, null, state.inventory) : null, qty: qty || "1", price: null, notes: null, status: "חסר",
    linkedProjectId: null, addedBy: deviceLabel(),
    ...(smart ? catalogPrice(name) : {}),
  });
  return null;
}

// "מוביל" חובה — ברירת מחדל: המשתמש המחובר (אם מזוהה), אחרת הראשון ברשימה, כמו בטופס הרגיל.
export async function quickAddTask(name) {
  const u = currentUser();
  const me = u && u.email ? EMAIL_TO_NAME[u.email] : null;
  await upsert("task", {
    id: nextId("TSK", state.tasks.map((t) => t.id)),
    name, category: CATEGORY_LIST[0], owner: me || ASSIGNABLE_NAMES[0], alsoRelevantTo: [],
    status: "todo", taskType: "חד-פעמית", dueDate: null, dueTime: null, frequency: "חד-פעמי",
    priority: "רגיל", next: "—", relatedPerson: null, projectId: null, subtasks: [],
  });
}

// יוצר פריט רשימת-אריזה נפרד לכל שם, לא-מסומן-כארוז (כמו הוספה בודדת).
export async function bulkAddPackingItems(projectId, names) {
  const p = state.projects.find((x) => x.id === projectId);
  if (!p) return;
  let ids = (p.packingItems || []).map((x) => x.id);
  const created = [];
  for (const name of names) {
    const id = nextId("PCK", ids);
    ids = [...ids, id];
    created.push({ id, name, packed: false });
  }
  await upsert("project", { ...p, packingItems: [...(p.packingItems || []), ...created] });
}

// ---- ייבוא שורות לקטלוג הסופר (ללירן בלבד) ----
// הטקסט חי רק בתיבה שבחלון: לא נשמר, ונעלם עם סגירתו. שום דבר לא נכנס לרשימה הפעילה.
export function openCatalogImport() {
  if (!canSeeMarket()) return;
  openModal(`
    <div class="modal-header"><h2>ייבוא לקטלוג הסופר</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body">
      <div id="importStepText">
        <p class="log-empty" style="margin:0 0 8px">שורה לפריט: <bdi>קטגוריה | שם</bdi>, או שם בלבד. שורות ריקות ושורות שמתחילות ב-# מדולגות.</p>
        <div class="form-field"><textarea id="importText" rows="10" autocomplete="off"></textarea></div>
        <div class="field-error" id="importError" hidden></div>
        <div class="form-actions"><div></div><div class="form-actions-right"><button type="button" class="btn-secondary" id="importCancel">ביטול</button><button type="button" class="btn-primary" id="importCheck">המשך</button></div></div>
      </div>
      <div id="importStepConfirm" hidden>
        <p id="importSummary"></p>
        <div class="form-actions"><div></div><div class="form-actions-right"><button type="button" class="btn-secondary" id="importBack">חזרה</button><button type="button" class="btn-primary" id="importGo">ייבוא</button></div></div>
      </div>
    </div>`);
  const $ = (id) => document.getElementById(id);
  const step = (confirm) => { $("importStepText").hidden = confirm; $("importStepConfirm").hidden = !confirm; };
  const plan = () => planImport(parseImportLines($("importText").value), state.inventory);
  $("modalCloseBtn").addEventListener("click", closeModal);
  $("importCancel").addEventListener("click", closeModal);
  $("importBack").addEventListener("click", () => step(false));
  $("importCheck").addEventListener("click", () => {
    const { toAdd, existing } = plan();
    const err = $("importError");
    err.hidden = toAdd.length + existing > 0;
    if (!err.hidden) { err.textContent = "לא נמצאו שורות לייבוא."; return; }
    $("importSummary").textContent = `ייכנסו ${toAdd.length}, כבר קיימים ${existing}`;
    $("importGo").disabled = !toAdd.length;
    step(true);
  });
  $("importGo").addEventListener("click", () => {
    if (!canSeeMarket()) return closeModal();
    const { toAdd } = plan(); // מחושב שוב: הקטלוג אולי השתנה בינתיים
    closeModal();
    // בלי await בין הפריטים: המזהה נקבע מיד, וכתיבה אופליין לא עוצרת את השאר.
    const added = toAdd.map((e) => {
      const row = { name: e.name, category: e.category, storeType: SUPERMARKET };
      upsert("inventoryItem", row);
      return row;
    });
    showUndoToast(`נוספו ${added.length} לקטלוג הסופר`, () => added.forEach((row) => remove("inventoryItem", row.id)), 12000);
  });
}

// ---- בחירת מוצר ומחיר (Family_OS_Chain_Prices_Brief.md) ----
async function savePriceChange(before, after, message) {
  await upsert("shopping", after);
  showUndoToast(message, () => upsert("shopping", before));
}

// onDone — נקראת אחרי בחירה (לא בסגירה ב-✕), כדי לעבור למוצר הבא; progress — "(2 מתוך 5)".
export function openPriceChoice(itemId, { onDone = null, progress = "" } = {}) {
  const item = state.shopping.find((x) => x.id === itemId);
  if (!item || !needsChoice(item)) return;
  const settings = readPriceSettings(state.shopPrices);
  const main = mainChain(settings.chains);
  const chain = main?.chain || PRICE_CHAINS[0];
  openModal(`
    <div class="modal-header"><h2>${esc(item.name)}${progress ? ` <small class="price-note">${esc(progress)}</small>` : ""}</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body">
      <div class="price-options">
        ${item.priceCandidates.map((c, i) => `
          <button type="button" class="price-option" data-candidate="${i}">
            <span class="price-option-main"><b>${esc(c.name)}</b><span>${esc([c.manufacturer, c.size].filter(Boolean).join(" · "))}</span></span>
            <span class="price-option-price">₪${esc(Number(c.price).toFixed(2))}</span>
          </button>`).join("")}
      </div>
      <div class="form-actions">
        <button type="button" class="btn-secondary" id="priceNone">אף אחד לא מתאים</button>
        <button type="button" class="btn-secondary" id="priceManualToggle">מחיר ידני</button>
      </div>
      <form id="priceManualForm" class="price-manual" hidden>
        <input type="number" id="priceManualValue" step="any" min="0" required placeholder="מחיר ב-₪" aria-label="מחיר ליחידה">
        <button type="submit" class="btn-primary">שמירה</button>
      </form>
    </div>`);
  const $ = (id) => document.getElementById(id);
  // קוראים את הפריט מחדש בלחיצה: הוא אולי השתנה בזמן שהחלון פתוח.
  const current = () => state.shopping.find((x) => x.id === itemId);
  const apply = (change, message) => {
    const before = current();
    closeModal();
    if (before) savePriceChange(before, change(before), message); // בלי await: אופליין לא עוצר את המוצר הבא
    if (onDone) onDone();
  };
  $("modalCloseBtn").addEventListener("click", closeModal);
  modalEl().querySelectorAll("[data-candidate]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const c = item.priceCandidates[Number(btn.dataset.candidate)];
      apply((it) => chooseCandidate(it, c, { chain, storeName: main?.storeName, at: settings.lastRunAt || new Date().toISOString() }), "המוצר נשמר");
    })
  );
  $("priceNone").addEventListener("click", () => apply(rejectCandidates, "לא יוצעו שוב מוצרים לפריט הזה"));
  $("priceManualToggle").addEventListener("click", () => { $("priceManualForm").hidden = false; $("priceManualValue").focus(); });
  $("priceManualForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const price = Number($("priceManualValue").value);
    apply((it) => setManualPrice(it, price), "המחיר נשמר");
  });
}

// כל המוצרים שמחכים לבחירה ברשימת הסופר, אחד אחרי השני.
export function openPriceQueue() {
  const waiting = () => state.shopping.filter((s) => (s.storeType || SUPERMARKET) === SUPERMARKET && needsChoice(s));
  const ids = waiting().map((s) => s.id);
  const show = (i) => {
    // פריט שנבחר או נמחק בינתיים (גם ממכשיר אחר) מדולג.
    while (i < ids.length && !waiting().some((s) => s.id === ids[i])) i++;
    if (i < ids.length) openPriceChoice(ids[i], { onDone: () => show(i + 1), progress: ids.length > 1 ? `(${i + 1} מתוך ${ids.length})` : "" });
  };
  show(0);
}

// נגיעה במחיר בשורת הסופר: מחיר ליחידה, מקור ותאריך, מחיר ידני ובחירה מחדש.
export function openPriceInfo(itemId) {
  const item = state.shopping.find((x) => x.id === itemId);
  if (!item) return;
  const chains = readPriceSettings(state.shopPrices).chains;
  openModal(`
    <div class="modal-header"><h2>${esc(item.name)}</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body">
      <div class="shop-detail-grid">
        <div class="shop-detail-field"><span>${item.weighted ? "מחיר לק״ג" : "מחיר ליחידה"}</span><span>${item.price != null ? `₪${esc(Number(item.price).toFixed(2))}` : "—"}</span></div>
        <div class="shop-detail-field"><span>מקור ותאריך</span><span>${esc(priceSource(item, chains))}</span></div>
      </div>
      <form id="priceManualForm" class="price-manual">
        <input type="number" id="priceManualValue" step="any" min="0" required placeholder="מחיר ידני ב-₪" aria-label="מחיר ידני ליחידה">
        <button type="submit" class="btn-primary">שמירה</button>
      </form>
      ${item.barcode || item.priceNoMatch ? `<div><button type="button" class="btn-secondary" id="priceReset">בחירה מחדש</button></div>` : ""}
    </div>`);
  const $ = (id) => document.getElementById(id);
  $("modalCloseBtn").addEventListener("click", closeModal);
  $("priceManualForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const price = Number($("priceManualValue").value);
    const before = state.shopping.find((x) => x.id === itemId);
    closeModal();
    if (!before) return;
    // למוצר שכבר נבחר: רק המחיר משתנה (כמו בטופס הפריט). בלי מוצר: כמו "מחיר ידני" בחלון הבחירה.
    const after = before.barcode ? { ...before, price, priceManual: true } : setManualPrice(before, price);
    savePriceChange(before, after, "המחיר נשמר");
  });
  $("priceReset")?.addEventListener("click", () => { closeModal(); resetPriceChoice(itemId); });
}

// ביטול בחירה: מנקה גם את הקטלוג (אחרת הבחירה הישנה תחזור בהוספה הבאה) ומבקש ריענון כדי לקבל מועמדים.
export async function resetPriceChoice(itemId) {
  const item = state.shopping.find((x) => x.id === itemId);
  if (!item) return;
  const entry = findCatalogMatch(state.inventory, item.name, SUPERMARKET);
  if (entry) await upsert("inventoryItem", clearPriceFields(entry));
  await upsert("shopping", resetChoice(item));
  await saveShopPrices({ requestedAt: new Date().toISOString() });
  showToast("הבחירה בוטלה. הצעות חדשות יופיעו בעוד כמה דקות.");
}

// ---- "מלאי כללי" (Family_OS_Shopping_Inventory_Brief.md) ----
// מחזירה פעולת ביטול לשינוי בקטלוג (או null). "✓ קניתי" מוחק את הפריט מהרשימה הפעילה (לא רק משנה סטטוס) ומעביר אותו לקטלוג
// לתוספת מהירה, נפרד לכל סוג חנות — דה-דופ לפי "אותו פריט" (כולל יחיד/רבים, shop-text.js).
// מה קורה לקטלוג מחושב ב-shop-list.js (planPurchases), באותה צורה גם ל"סיימתי" על כמה פריטים.
async function addToInventoryAndDeleteShoppingItem(item) {
  const plan = planPurchases([item], state.inventory);
  for (const row of plan.puts) await upsert("inventoryItem", row);
  await remove("shopping", item.id);
  return plan.puts.length
    ? async () => {
        for (const row of plan.restore) await upsert("inventoryItem", row);
        for (const id of plan.remove) await remove("inventoryItem", id);
      }
    : null;
}

// "סיימתי": כל מה ש"בעגלה" ברשימה של החנות, בכתיבה אחת, עם "בטל" אחד שמחזיר הכול.
export function openFinishConfirm(storeType) {
  const taken = () => state.shopping.filter((s) => (s.storeType || SUPERMARKET) === storeType && inCart(s));
  const ids = new Set(taken().map((s) => s.id));
  if (!ids.size) return;
  const label = STORE_LABEL[storeType] || storeType;
  openModal(`
    <div class="modal-header"><h2>סיימתי לקנות</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body">
      <p>${ids.size === 1 ? "להוריד פריט אחד" : `להוריד ${ids.size} פריטים`} מרשימת "${esc(label)}"? ${ids.size === 1 ? "הוא יישמר" : "הם יישמרו"} ב"המוצרים שלנו".</p>
      <div class="form-actions"><div></div><div class="form-actions-right"><button type="button" class="btn-secondary" id="finishCancel">ביטול</button><button type="button" class="btn-primary" id="finishGo">להוריד מהרשימה</button></div></div>
    </div>`);
  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("finishCancel").addEventListener("click", closeModal);
  document.getElementById("finishGo").addEventListener("click", () => {
    closeModal();
    finishShopping(taken().filter((s) => ids.has(s.id))); // לא יותר ממה שאושר
  });
}

function finishShopping(items) {
  if (!items.length) return;
  const plan = planPurchases(items, state.inventory);
  const row = (entity) => (obj) => ({ entity, obj });
  const ref = (entity) => (id) => ({ entity, id });
  // בלי await: המצב המקומי מתעדכן מיד, וכתיבה אופליין לא מעכבת את ה"בטל".
  applyBatch({ puts: plan.puts.map(row("inventoryItem")), removes: items.map((s) => ref("shopping")(s.id)) });
  showUndoToast(items.length === 1 ? "✓ ירד פריט אחד" : `✓ ירדו ${items.length} פריטים`, () =>
    applyBatch({
      puts: [...items.map(row("shopping")), ...plan.restore.map(row("inventoryItem"))],
      removes: plan.remove.map(ref("inventoryItem")),
    }), 12000);
}

// הוספה מהקטלוג ("המוצרים שלנו" / "✓ נקנו"), עם בדיקת הכפילות של הסופר.
export async function addFromCatalog(inv) {
  const smart = inv.storeType === SUPERMARKET;
  const dup = smart && findActiveDuplicate(state.shopping, inv.name, SUPERMARKET);
  if (dup) { showToast(alreadyListed(dup.name)); return; }
  upsert("shopping", {
    ...(isPersonal(inv) ? { ...personalDefaults(currentUser() && currentUser().email), link: inv.link || null, price: null, notes: null } : {}),
    name: inv.name, storeType: inv.storeType, category: inv.category || (smart ? guessCategory(inv.name) : null), qty: "1", status: "חסר", addedBy: deviceLabel(),
    ...(smart ? priceCarry(inv) : {}),
  });
  showToast(`נוסף לרשימה: ${inv.name}`);
}

// ---- "+ הוספה": להקליד / מהמוצרים שלנו / להדביק רשימה ----
export function openAddDialog() {
  let tab = "type";
  let store = getActiveStoreType();
  const catalogUi = newCatalogUi();
  openModal(`
    <div class="modal-header"><h2>+ הוספה</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body add-dialog">
      <div class="segmented seg-wide" id="addTabs" role="group" aria-label="דרך ההוספה">
        <button type="button" data-add-tab="type">להקליד</button>
        <button type="button" data-add-tab="catalog">מהמוצרים שלנו</button>
        <button type="button" data-add-tab="paste">להדביק רשימה</button>
      </div>
      <div class="segmented seg-wide" id="addStores" role="group" aria-label="רשימה"></div>
      <div id="addPanel"></div>
    </div>`);
  const $ = (id) => document.getElementById(id);
  $("modalCloseBtn").addEventListener("click", closeModal);

  const show = () => {
    $("addTabs").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.addTab === tab)));
    const stores = $("addStores");
    stores.hidden = tab === "type"; // בטופס יש כבר בורר רשימה
    renderStoreSeg(stores, store, tab === "catalog" ? catalogCount : undefined);
    const panel = $("addPanel");
    if (tab === "type") {
      panel.innerHTML = formHtml(shoppingFormBody({ storeType: store }), false);
      wireForm("shopping", null, { closeButton: false });
      panel.querySelector("#f-storeType").addEventListener("change", (e) => { store = e.target.value; });
    } else if (tab === "catalog") {
      panel.innerHTML = "<div></div>";
      renderCatalog(panel.firstElementChild, { store, ui: catalogUi });
    } else {
      panel.innerHTML = `
        <div class="form-field"><textarea id="addPasteText" rows="7" placeholder="הדביקו רשימה — שורה או פסיק לכל פריט"></textarea></div>
        <div class="form-actions"><div></div><div class="form-actions-right"><button type="button" class="btn-primary" id="addPasteSave">הוסף הכל</button></div></div>`;
      $("addPasteSave").addEventListener("click", () => {
        const names = splitBulkText($("addPasteText").value);
        if (!names.length) return;
        const target = store;
        closeModal();
        bulkAddShoppingItems(names, target); // בסופר מציגה בעצמה כמה נוספו וכמה דולגו
        if (target !== SUPERMARKET) showToast(`נוספו ${names.length}`);
      });
    }
  };
  $("addTabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-add-tab]");
    if (b) { tab = b.dataset.addTab; show(); }
  });
  $("addStores").addEventListener("click", (e) => {
    const b = e.target.closest("[data-seg-store]");
    if (b) { store = b.dataset.segStore; show(); }
  });
  show();
}

// הפעולה שמופעלת מכפתור "✓ קניתי" בפועל — עם toast "בטל" (רשת ביטחון, כי זו
// עכשיו מחיקה אמיתית מהרשימה הפעילה, לא סימון-סטטוס הפיך כמו קודם).
export async function markShoppingItemBought(item) {
  const undoCatalog = await addToInventoryAndDeleteShoppingItem(item);
  showUndoToast(`✓ נקנה: ${item.name}`, async () => {
    await upsert("shopping", item); // משחזר את הפריט המקורי (אותו id ושדות)
    if (undoCatalog) await undoCatalog(); // מוחק רשומה שנוצרה כרגע / משחזר רשומה שעודכנה
  });
}

// מיגרציה חד-פעמית (רצה בפועל, לא רק תיאורטית): פריטים שכבר מסומנים "במלאי"
// מהסטטוס הישן שבוטל עוברים לקטלוג באופן שקט, בלי toast "בטל" (זו לא פעולת
// משתמש בודדת) — נקראת פעם אחת אחרי הטעינה הראשונה, ר' app.js.
export async function migrateLegacyInStockShoppingItems() {
  const legacy = state.shopping.filter((s) => s.status === "במלאי" && !isPersonal(s));
  for (const s of legacy) await addToInventoryAndDeleteShoppingItem(s);
}

// ---- מודאל פירוט משימה ----

// קישור מייל מותר רק לדומיין של Gmail (גם הסקריפט שיוצר את המשימה מסנן, וכאן הגנה נוספת).
const mailLink = (u) => typeof u === "string" && u.startsWith("https://mail.google.com/");

export function openTaskDetail(taskId) {
  const t = state.tasks.find((x) => x.id === taskId);
  if (!t) return;
  const type = TYPE_META[t.taskType] || TYPE_META["חד-פעמית"];
  const project = t.projectId ? state.projects.find((p) => p.id === t.projectId) : null;
  const projProg = project ? projectProgress(project) : null;
  const log = state.updatesLog.filter((u) => u.entityType === "task" && u.entityId === t.id);
  const dateVal = [formatDateDisplay(t.dueDate), t.dueTime].filter(Boolean).join(" · ") || "—";
  const subs = t.subtasks || [];

  const metaItems = [
    ["תחום", t.category],
    ["מוביל", t.owner],
    ["גם רלוונטי ל", t.alsoRelevantTo && t.alsoRelevantTo.length ? t.alsoRelevantTo.join(", ") : "—"],
    ["סוג משימה", `${type.icon} ${t.taskType}`],
    ["סטטוס", STATUS_LABEL[t.status]],
    ["תאריך יעד", dateVal],
    ...(t.validUntil ? [["תוקף עד", `${formatDateDisplay(t.validUntil)} · ${validityLabel(t)}`]] : []),
    ...(t.status === "waiting" && t.nextCheckDate ? [["בדיקה הבאה", formatDateDisplay(t.nextCheckDate)]] : []),
    ["תדירות", t.frequency],
    ["עדיפות", t.priority],
    ["נוגע ל", t.relatedPerson || "—"],
  ];

  openModal(`
    <div class="modal-header">
      <h2>${type.icon} ${esc(t.name)}</h2>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="icon-edit-btn" id="modalEditBtn" aria-label="עריכה">✏️ עריכה</button>
        <button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button>
      </div>
    </div>
    <div class="modal-body">
      <div class="modal-meta-grid">
        ${metaItems.map(([k, v]) => `<div class="meta-item"><div class="k">${k}</div><div class="v">${esc(v)}</div></div>`).join("")}
      </div>
      ${
        t.source === "email"
          ? `<div class="modal-section"><h4>📧 מהמייל</h4>
              <div class="mail-card">
                ${t.emailSummary ? `<p class="mail-summary">${esc(t.emailSummary)}</p>` : ""}
                ${mailLink(t.sourceUrl) ? `<a class="btn-secondary mail-open" href="${escAttr(t.sourceUrl)}" target="_blank" rel="noopener">פתיחת המייל</a>` : ""}
              </div></div>`
          : ""
      }
      ${
        t.next && t.next !== "—"
          ? `<div class="modal-section"><h4>השלב הבא</h4><p style="font-size:13.5px">${esc(t.next)}</p></div>`
          : ""
      }
      ${
        project
          ? `<div class="modal-section"><h4>פרויקט מקושר</h4>
              <div class="project-link-card">
                <span class="plc-name">🧩 ${esc(project.name)}</span>
                <div class="progress-row" style="margin-top:0">
                  <div class="progress-track"><div class="progress-fill" style="width:${projProg.pct}%"></div></div>
                  <span class="progress-label">${projProg.done}/${projProg.total} משימות הושלמו · ${projProg.pct}%</span>
                </div>
              </div></div>`
          : ""
      }
      <div class="modal-section">
        <h4>תתי-משימות ${subs.length ? `(${subtaskProgress(t).done}/${subtaskProgress(t).total})` : ""}</h4>
        ${
          subs.length
            ? `<div class="subtask-list" id="modalSubtaskList">${subs
                .map(
                  (s, i) => `
              <div class="subtask-item ${s.done ? "done" : ""}">
                <input type="checkbox" data-idx="${i}" ${s.done ? "checked" : ""} id="stx-${i}">
                <label for="stx-${i}" style="flex:1;cursor:pointer">
                  <div class="stx-name">${esc(s.name)}</div>
                  ${s.notes ? `<div class="stx-note">${esc(s.notes)}</div>` : ""}
                </label>
              </div>`
                )
                .join("")}</div>`
            : `<p style="font-size:13px;color:var(--text-secondary);font-style:italic">אין תתי-משימות למשימה מסוג "${esc(t.taskType)}"</p>`
        }
      </div>
      <div class="modal-section">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px">
          <h4 style="margin:0">לוג עדכונים</h4>
          <button class="icon-edit-btn" id="addUpdateBtn">+ עדכון</button>
        </div>
        ${
          log.length
            ? `<div class="log-list">${log
                .map((l) => `<div class="log-entry">${esc(l.note)}<span class="log-meta">${esc(l.author)} · ${formatDateDisplay(l.date) || esc(l.date)}</span></div>`)
                .join("")}</div>`
            : `<div class="log-empty">אין עוד עדכונים למשימה הזו</div>`
        }
      </div>
    </div>
  `);

  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("modalEditBtn").addEventListener("click", () => openItemForm("task", taskId));
  document.getElementById("addUpdateBtn").addEventListener("click", () => openUpdateForm("task", taskId));

  const listEl = document.getElementById("modalSubtaskList");
  if (listEl) {
    listEl.querySelectorAll("input[type=checkbox]").forEach((cb) => {
      cb.addEventListener("change", async () => {
        t.subtasks[+cb.dataset.idx].done = cb.checked;
        await upsert("task", t);
        openTaskDetail(taskId); // רענון המודאל עם התקדמות מעודכנת
        renderAll();
      });
    });
  }
}

// ---- הוספת רשומה ללוג עדכונים ----

export function openUpdateForm(entityType, entityId) {
  const label = entityType === "project" ? "הפרויקט" : "המשימה";
  openModal(`
    <div class="modal-header">
      <h2>+ עדכון ל${label}</h2>
      <button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button>
    </div>
    <div class="modal-body">
      <form id="updateForm" novalidate>
        <div class="form-field">
          <label for="u-note">מה קרה / מה השתנה <span class="req-hint">*</span></label>
          <textarea id="u-note" required></textarea>
        </div>
        <div class="form-grid">
          <div class="form-field"><label for="u-author">מי מעדכן</label><select id="u-author">${optionList(ASSIGNABLE_NAMES, ASSIGNABLE_NAMES[0])}</select></div>
          <div class="form-field"><label for="u-date">תאריך</label><input type="date" id="u-date" value="${escAttr(todayStr())}"></div>
        </div>
        <div class="field-error" id="formError" hidden></div>
        <div class="form-actions">
          <div></div>
          <div class="form-actions-right">
            <button type="button" class="btn-secondary" id="cancelFormBtn">ביטול</button>
            <button type="submit" class="btn-primary">הוספה</button>
          </div>
        </div>
      </form>
    </div>
  `);

  const back = () => (entityType === "task" ? openTaskDetail(entityId) : (closeModal(), renderAll()));
  document.getElementById("modalCloseBtn").addEventListener("click", back);
  document.getElementById("cancelFormBtn").addEventListener("click", back);
  document.getElementById("updateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = document.getElementById("u-note").value.trim();
    const err = document.getElementById("formError");
    if (!note) { err.textContent = "צריך לכתוב מה השתנה."; err.hidden = false; return; }
    await upsert("update", {
      id: nextId("UPD", state.updatesLog.map((u) => u.id)),
      entityType,
      entityId,
      date: document.getElementById("u-date").value || todayStr(),
      author: document.getElementById("u-author").value,
      note,
    });
    renderAll();
    showToast("העדכון נוסף ללוג");
    if (entityType === "task") openTaskDetail(entityId);
    else closeModal();
  });
}

// ---- טופס פיננסים (מדדים מופשטים בלבד) ----

export function openFinanceForm() {
  const f = state.finance || {};
  openModal(`
    <div class="modal-header">
      <h2>💰 תמונת פיננסים</h2>
      <button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button>
    </div>
    <div class="modal-body">
      <form id="financeForm" novalidate>
        <p style="font-size:12.5px;color:var(--text-secondary);margin-bottom:6px">
          בכוונה מדדים בודדים בלבד — לא טבלת הוצאות. המספרים נשמרים במכשיר.
        </p>
        <div class="form-grid">
          <div class="form-field"><label for="fin-budget">תקציב פנוי החודש (₪)</label><input type="number" id="fin-budget" value="${f.budgetFree != null ? escAttr(f.budgetFree) : ""}" placeholder="למשל 2500"></div>
          <div class="form-field"><label for="fin-goal">התקדמות ליעד חיסכון (%)</label><input type="number" id="fin-goal" min="0" max="100" value="${f.savingsGoalPct != null ? escAttr(f.savingsGoalPct) : ""}" placeholder="0–100"></div>
        </div>
        <div class="form-field">
          <label for="fin-decisions">החלטות שדורשות את שניכם (שורה לכל החלטה)</label>
          <textarea id="fin-decisions" style="min-height:90px">${esc((f.openDecisions || []).join("\n"))}</textarea>
        </div>
        <div class="field-error" id="formError" hidden></div>
        <div class="form-actions">
          <div></div>
          <div class="form-actions-right">
            <button type="button" class="btn-secondary" id="cancelFormBtn">ביטול</button>
            <button type="submit" class="btn-primary">שמירה</button>
          </div>
        </div>
      </form>
    </div>
  `);

  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("cancelFormBtn").addEventListener("click", closeModal);
  document.getElementById("financeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = document.getElementById("fin-budget").value;
    const g = document.getElementById("fin-goal").value;
    const decisions = document.getElementById("fin-decisions").value
      .split("\n").map((s) => s.trim()).filter(Boolean);
    await saveFinance({
      budgetFree: b !== "" ? Number(b) : null,
      savingsGoalPct: g !== "" ? Math.max(0, Math.min(100, Number(g))) : null,
      openDecisions: decisions,
    });
    closeModal();
    renderAll();
    showToast("תמונת הפיננסים עודכנה");
  });
}

// ---- הגדרות יומן: אילו יומני גוגל מוצגים ----

export async function openCalendarSettingsForm() {
  openModal(`
    <div class="modal-header"><h2>📋 יומנים מוצגים</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body"><div class="log-empty">טוען רשימת יומנים…</div></div>
  `);
  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  if (await calFetchCalendarList()) { renderCalendarSettingsBody(); return; }
  // בלי התחברות בתוקף אין רשימה — לא מציגים טופס ריק (שמירה שלו הייתה מוחקת את הבחירה).
  modalEl().querySelector(".modal-body").innerHTML = `
    <div class="log-empty">לא הצלחתי לטעון את רשימת היומנים. התחברו מחדש ופתחו שוב את "📋 יומנים".</div>
    <div class="form-actions"><div></div><div class="form-actions-right"><button type="button" class="btn-primary" id="calReconnect">התחברות מחדש</button></div></div>`;
  document.getElementById("calReconnect").addEventListener("click", () => { calFetchEvents(); closeModal(); });
}

function calEventCount(calendarId) {
  const n = calGetEvents().filter((ev) => ev.calendarId === calendarId).length;
  return n ? ` <small style="color:var(--text-secondary)">· ${n === 1 ? "אירוע אחד" : `${n} אירועים`} השבוע</small>` : "";
}

function renderCalendarSettingsBody() {
  const cals = calGetAllCalendars();
  const selected = new Set(calGetSelectedCalendarIds());
  modalEl().innerHTML = `
    <div class="modal-header"><h2>📋 יומנים מוצגים</h2><button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button></div>
    <div class="modal-body">
      <p style="font-size:12.5px;color:var(--text-secondary)">רק אירועים מהיומנים המסומנים יוצגו באפליקציה (קריאה בלבד — לא משפיע על היומן עצמו). הסוג קובע את צבע התגית. הבחירה והסוגים מסתנכרנים בין המכשירים.</p>
      ${
        cals.length
          ? `<div class="checkbox-group cal-select-list">
              ${cals
                .map(
                  (c) => `
                <div class="cal-select-row">
                  <label><input type="checkbox" class="cal-select-cb" value="${escAttr(c.id)}" ${selected.has(c.id) ? "checked" : ""}> ${esc(c.summary)}${c.primary ? " (ראשי)" : ""}${selected.has(c.id) ? calEventCount(c.id) : ""}</label>
                  <select class="cal-type-select" data-cal-id="${escAttr(c.id)}" aria-label="סוג היומן ${escAttr(c.summary)}">
                    ${CALENDAR_TYPES.map((t) => `<option value="${t.key}" ${calGetType(c.id) === t.key ? "selected" : ""}>${t.label}</option>`).join("")}
                  </select>
                </div>`
                )
                .join("")}
            </div>`
          : `<div class="log-empty">לא נמצאו יומנים בחשבון.</div>`
      }
      <div class="form-actions">
        <div></div>
        <div class="form-actions-right">
          <button type="button" class="btn-secondary" id="calSettingsCancel">ביטול</button>
          <button type="button" class="btn-primary" id="calSettingsSave">שמירה</button>
        </div>
      </div>
    </div>`;
  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("calSettingsCancel").addEventListener("click", closeModal);
  document.getElementById("calSettingsSave").addEventListener("click", async () => {
    const ids = [...document.querySelectorAll(".cal-select-cb:checked")].map((cb) => cb.value);
    const types = {};
    document.querySelectorAll(".cal-type-select").forEach((s) => { types[s.dataset.calId] = s.value; });
    await calSaveSettings(ids, types);
    closeModal();
    showToast("רשימת היומנים נשמרה");
  });
}

// ---- מסך פרויקט מלא (drill-in) ----

let _openProjectId = null;
// קטגוריות פתוחות ברשימת האריזה (accordion) — לא נשמר בין ביקורים, מתאפס
// בכל כניסה מחדש לפרטי פרויקט (Family_OS_Category_View_Brief.md, חלק ב').
let openPackCategories = new Set();
// אותו דפוס עבור "פריטי קניות לפרויקט" (Family_OS_Lists_UX_Brief.md) — קיבוץ לפי
// קטגוריה + שדה "קביעה מהירה" נגיש בלחיצה, בעקביות עם שאר הרשימות.
let openShopProjCategories = new Set();
let openShopProjDetails = new Set();

export function openProjectDetail(projectId) {
  _openProjectId = projectId;
  openPackCategories = new Set();
  openShopProjCategories = new Set();
  openShopProjDetails = new Set();
  showScreen("project-detail");
  renderProjectDetailBody();
}

// נקרא מ-renderAll() כדי לרענן את מסך הפרויקט אם הוא פתוח (למשל אחרי סימון V על משימה)
export function refreshProjectDetailIfOpen() {
  if (_openProjectId && state.projects.some((p) => p.id === _openProjectId)) renderProjectDetailBody();
}

// ---- "פריטי קניות לפרויקט" — מקובץ לפי קטגוריה, שדה "קביעה מהירה" נגיש בלחיצה
// (Family_OS_Lists_UX_Brief.md, סעיף 1+2) ----
function shopProjRowHtml(s) {
  const isOpen = openShopProjDetails.has(s.id);
  return `
    <div class="subtask-item">
      <div style="flex:1;min-width:0">
        <div class="stx-name">${esc(s.name)}</div>
        <div class="stx-note">${esc(s.storeType)}${s.qty ? " · " + esc(s.qty) : ""}</div>
      </div>
      <button type="button" class="icon-edit-btn shop-detail-toggle ${isOpen ? "open" : ""}" data-toggle-shopproj-detail="${esc(s.id)}" aria-label="פרטים נוספים">⋯</button>
      <button type="button" class="btn-bought" data-buy-shop="${esc(s.id)}">✓ קניתי</button>
      <button class="icon-edit-btn" data-open-shop="${esc(s.id)}" aria-label="פתיחת הפריט">↗</button>
    </div>
    <div class="shop-detail-inline ${isOpen ? "open" : ""}">
      <input type="text" class="inline-cat-input" list="${categoryDatalistId(s)}" data-cat-shop="${esc(s.id)}" value="${escAttr(s.category || "")}" placeholder="קטגוריה">
    </div>`;
}

function shopProjCategoryGroupHtml(category, items) {
  const isOpen = openShopProjCategories.has(category);
  return `
    <div class="cat-accordion">
      <button type="button" class="cat-accordion-head ${isOpen ? "open" : ""}" data-shopproj-cat-toggle="${escAttr(category)}">
        <span class="cat-arrow">▸</span>
        <span class="cat-name">${esc(category)}</span>
        <span class="cat-count">${items.length}</span>
      </button>
      <div class="cat-accordion-body ${isOpen ? "open" : ""}">
        <div class="subtask-list">${items.map(shopProjRowHtml).join("")}</div>
      </div>
    </div>`;
}

// ---- רשימת אריזה — "ארוז" מקפל לקבוצה משותפת אחת בתחתית הרשימה, לא נמחק
// ולא משנה רק סטטוס (Family_OS_Lists_UX_Brief.md, סעיף 4). "צריך לקנות" נשאר
// לגמרי בלתי-תלוי — ראו wireProjectDetailEvents. ----
const PACKED_GROUP_KEY = "__packed__";

function packRowHtml(it) {
  return `
    <div class="subtask-item ${it.packed ? "done" : ""}">
      <input type="checkbox" data-pack-id="${esc(it.id)}" ${it.packed ? "checked" : ""} id="pdp-${esc(it.id)}">
      <label for="pdp-${esc(it.id)}" style="flex:1;cursor:pointer">
        <div class="stx-name">${esc(it.name)}</div>
      </label>
      <input type="text" class="inline-cat-input" list="packCategoryDatalist" data-cat-pack="${esc(it.id)}" value="${escAttr(it.category || "")}" placeholder="קטגוריה" style="max-width:110px">
      <label class="pack-needbuy" style="display:flex;align-items:center;gap:4px;font-size:11.5px;color:var(--text-secondary);cursor:pointer">
        <input type="checkbox" data-needbuy-pack="${esc(it.id)}" ${it.needsBuy ? "checked" : ""}> צריך לקנות
      </label>
      <button class="icon-edit-btn" data-del-pack="${esc(it.id)}" aria-label="הסרה">✕</button>
    </div>`;
}

function packCategoryGroupHtml(label, items, toggleKey = label) {
  const isOpen = openPackCategories.has(toggleKey);
  return `
    <div class="cat-accordion">
      <button type="button" class="cat-accordion-head ${isOpen ? "open" : ""}" data-pack-cat-toggle="${escAttr(toggleKey)}">
        <span class="cat-arrow">▸</span>
        <span class="cat-name">${esc(label)}</span>
        <span class="cat-count">${items.length}</span>
      </button>
      <div class="cat-accordion-body ${isOpen ? "open" : ""}">
        <div class="subtask-list">${items.map(packRowHtml).join("")}</div>
      </div>
    </div>`;
}

function renderProjectDetailBody() {
  const p = state.projects.find((x) => x.id === _openProjectId);
  if (!p) return;
  const prog = projectProgress(p);
  const linkedTasks = state.tasks.filter((t) => t.projectId === p.id);
  const linkedShopping = state.shopping.filter((s) => s.linkedProjectId === p.id && !isPersonal(s));
  const packingItems = p.packingItems || [];
  // "ארוז" מקפל פריט לקבוצה משותפת אחת בתחתית הרשימה, לא מוחק/מסתיר אותו
  // (Family_OS_Lists_UX_Brief.md, סעיף 4) — פיצול לפני הקיבוץ-לפי-קטגוריה כדי
  // שפריט ארוז לא יופיע גם בקבוצת הקטגוריה שלו וגם בקבוצת "✓ ארוז".
  const unpackedPackingItems = packingItems.filter((it) => !it.packed);
  const packedPackingItems = packingItems.filter((it) => it.packed);
  const places = p.places || [];
  const log = state.updatesLog.filter((u) => u.entityType === "project" && u.entityId === p.id);
  const links = p.links || [];

  document.getElementById("pdTitle").textContent = `🧩 ${p.name}`;
  document.getElementById("projectDetailBody").innerHTML = `
    <div class="toolbar-row" style="justify-content:space-between;align-items:center">
      <span class="badge status-pill ${STATUS_CLASS[p.status]}">${STATUS_LABEL[p.status]}</span>
      <button class="icon-edit-btn" id="pdEditBtn">✏️ עריכה</button>
    </div>
    <div class="modal-meta-grid" style="margin:14px 0">
      <div class="meta-item"><div class="k">מוביל</div><div class="v">${esc(p.owner)}</div></div>
      <div class="meta-item"><div class="k">תחום</div><div class="v">${esc(p.category)}</div></div>
      <div class="meta-item"><div class="k">עדיפות</div><div class="v">${esc(p.priority)}</div></div>
      ${p.target ? `<div class="meta-item"><div class="k">יעד</div><div class="v">${formatDateDisplay(p.target)}</div></div>` : ""}
      ${p.budget != null && p.budget !== "" ? `<div class="meta-item"><div class="k">תקציב</div><div class="v">₪${esc(p.budget)}</div></div>` : ""}
    </div>
    <div class="progress-row">
      <div class="progress-track"><div class="progress-fill" style="width:${prog.pct}%"></div></div>
      <span class="progress-label">${prog.done}/${prog.total} משימות הושלמו · ${prog.pct}%</span>
    </div>

    <div class="modal-section">
      <h4>משימות בפרויקט</h4>
      ${
        linkedTasks.length
          ? `<div class="subtask-list" id="pdTaskList">${linkedTasks
              .map(
                (t) => `
            <div class="subtask-item ${t.status === "done" ? "done" : ""}">
              <input type="checkbox" data-task-id="${esc(t.id)}" ${t.status === "done" ? "checked" : ""} id="pdt-${esc(t.id)}">
              <label for="pdt-${esc(t.id)}" style="flex:1;cursor:pointer">
                <div class="stx-name">${esc(t.name)}</div>
                <div class="stx-note">${esc(t.owner)} · ${STATUS_LABEL[t.status]}</div>
              </label>
              <button class="icon-edit-btn" data-open-task="${esc(t.id)}" aria-label="פתיחת המשימה">↗</button>
            </div>`
              )
              .join("")}</div>`
          : `<p style="font-size:13px;color:var(--text-secondary);font-style:italic">אין עדיין משימות מקושרות לפרויקט הזה</p>`
      }
    </div>

    <div class="modal-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px">
        <h4 style="margin:0">פריטי קניות לפרויקט</h4>
        <button class="icon-edit-btn" id="pdShopBulkBtn">+ הוספה מרובה</button>
      </div>
      <div id="pdShopBulkForm" hidden>
        <div class="form-field"><textarea id="pd-shop-bulk-text" placeholder="הדביקו רשימה — שורה או פסיק לכל פריט"></textarea></div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-secondary" id="pdShopBulkCancel">ביטול</button>
          <button type="button" class="btn-primary" id="pdShopBulkSave">הוסף הכל</button>
        </div>
      </div>
      ${
        linkedShopping.length
          ? `<div id="pdShopList">${groupByCategory(linkedShopping)
              .map(({ category, items }) => shopProjCategoryGroupHtml(category, items))
              .join("")}</div>`
          : `<p style="font-size:13px;color:var(--text-secondary);font-style:italic">אין עדיין פריטי קניות מתויגים לפרויקט הזה</p>`
      }
    </div>

    <div class="modal-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px">
        <h4 style="margin:0">רשימת אריזה</h4>
        <div style="display:flex;gap:6px">
          <button class="icon-edit-btn" id="pdPackBulkBtn">+ הוספה מרובה</button>
          <button class="icon-edit-btn" id="pdAddPackBtn">+ פריט</button>
        </div>
      </div>
      <div id="pdPackForm" hidden>
        <div class="form-grid">
          <div class="form-field"><input type="text" id="pd-pack-name" placeholder="שם הפריט"></div>
          <div class="form-field"><input type="text" id="pd-pack-category" list="packCategoryDatalist" placeholder="קטגוריה (לא חובה)"></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-secondary" id="pdPackCancel">ביטול</button>
          <button type="button" class="btn-primary" id="pdPackSave">הוספה</button>
        </div>
      </div>
      <div id="pdPackBulkForm" hidden>
        <div class="form-field"><textarea id="pd-pack-bulk-text" placeholder="הדביקו רשימה — שורה או פסיק לכל פריט"></textarea></div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-secondary" id="pdPackBulkCancel">ביטול</button>
          <button type="button" class="btn-primary" id="pdPackBulkSave">הוסף הכל</button>
        </div>
      </div>
      <datalist id="packCategoryDatalist">${packingCategoryOptions().map((c) => `<option value="${escAttr(c)}">`).join("")}</datalist>
      ${
        packingItems.length
          ? `<div id="pdPackList">${groupByCategory(unpackedPackingItems)
              .map(({ category, items }) => packCategoryGroupHtml(category, items))
              .join("")}${packedPackingItems.length ? packCategoryGroupHtml("✓ ארוז", packedPackingItems, PACKED_GROUP_KEY) : ""}</div>`
          : `<div class="log-empty" id="pdNoPack">אין עדיין פריטים ברשימת האריזה</div>`
      }
    </div>

    <div class="modal-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px">
        <h4 style="margin:0">מקומות מומלצים</h4>
        <button class="icon-edit-btn" id="pdAddPlaceBtn">+ מקום</button>
      </div>
      <div id="pdPlaceForm" hidden>
        <div class="form-field"><label for="pd-place-name">שם המקום <span class="req-hint">*</span></label><input type="text" id="pd-place-name" placeholder="למשל: מעיין חרוד"></div>
        <div class="form-field"><label for="pd-place-url">קישור (לא חובה)</label><input type="text" id="pd-place-url" placeholder="https://..."></div>
        <div class="form-field"><label for="pd-place-notes">הערות (לא חובה)</label><textarea id="pd-place-notes" placeholder="למה מומלץ, מתי היינו, מה לזכור..."></textarea></div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-secondary" id="pdPlaceCancel">ביטול</button>
          <button type="button" class="btn-primary" id="pdPlaceSave">שמירה</button>
        </div>
      </div>
      ${
        places.length
          ? `<div id="pdPlacesList">${places
              .map(
                (pl) => `
            <div class="linkrow" style="align-items:flex-start">
              <div style="flex:1">
                <div style="font-weight:600;font-size:13px">📍 ${esc(pl.name)}${pl.url ? ` · <a href="${escAttr(pl.url)}" target="_blank" rel="noopener noreferrer">🔗 קישור</a>` : ""}</div>
                ${pl.notes ? `<div style="font-size:12px;color:var(--text-secondary);margin-top:3px;white-space:pre-wrap">${esc(pl.notes)}</div>` : ""}
              </div>
              <button class="icon-edit-btn" data-edit-place="${esc(pl.id)}" aria-label="עריכת מקום">✏️</button>
              <button class="icon-edit-btn" data-del-place="${esc(pl.id)}" aria-label="הסרת מקום">✕</button>
            </div>`
              )
              .join("")}</div>`
          : `<div class="log-empty" id="pdNoPlaces">אין עדיין מקומות מומלצים</div>`
      }
    </div>

    <div class="modal-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px">
        <h4 style="margin:0">קבצים מצורפים</h4>
        <div style="display:flex;gap:6px">
          <button class="icon-edit-btn" id="pdAddDriveBtn">📎 מ-Drive</button>
          <button class="icon-edit-btn" id="pdAddLinkBtn">+ קישור</button>
        </div>
      </div>
      <div id="pdLinkForm" hidden>
        <div class="form-grid">
          <div class="form-field"><label for="pd-link-title">כותרת</label><input type="text" id="pd-link-title" placeholder="למשל: לוח השראה"></div>
          <div class="form-field"><label for="pd-link-url">כתובת</label><input type="text" id="pd-link-url" placeholder="https://..."></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-secondary" id="pdLinkCancel">ביטול</button>
          <button type="button" class="btn-primary" id="pdLinkSave">הוספה</button>
        </div>
      </div>
      ${
        links.length
          ? `<div id="pdLinksList">${links
              .map(
                (l) => `
            <div class="linkrow">
              <a href="${escAttr(l.url)}" target="_blank" rel="noopener noreferrer">${
                  l.source === "drive"
                    ? `<img src="${escAttr(l.iconUrl || "")}" alt="" class="linkrow-icon">`
                    : "🔗"
                } ${esc(l.title || l.url)}</a>
              <button class="icon-edit-btn" data-del-link="${esc(l.id)}" aria-label="הסרת קישור">✕</button>
            </div>`
              )
              .join("")}</div>`
          : `<div class="log-empty" id="pdNoLinks">אין עדיין קבצים מצורפים</div>`
      }
    </div>

    <div class="modal-section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px">
        <h4 style="margin:0">לוג עדכונים</h4>
        <button class="icon-edit-btn" id="pdAddUpdateBtn">+ עדכון</button>
      </div>
      ${
        log.length
          ? `<div class="log-list">${log
              .map((l) => `<div class="log-entry">${esc(l.note)}<span class="log-meta">${esc(l.author)} · ${formatDateDisplay(l.date) || esc(l.date)}</span></div>`)
              .join("")}</div>`
          : `<div class="log-empty">אין עוד עדכונים לפרויקט הזה</div>`
      }
    </div>
  `;

  wireProjectDetailEvents(p);
}

function wireProjectDetailEvents(p) {
  document.getElementById("pdEditBtn").addEventListener("click", () => openItemForm("project", p.id));
  document.getElementById("pdAddUpdateBtn").addEventListener("click", () => openUpdateForm("project", p.id));

  document.querySelectorAll("[data-open-task]").forEach((btn) =>
    btn.addEventListener("click", () => openTaskDetail(btn.dataset.openTask))
  );
  document.querySelectorAll("#pdTaskList input[type=checkbox]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      const t = state.tasks.find((x) => x.id === cb.dataset.taskId);
      if (!t) return;
      await upsert("task", { ...t, status: cb.checked ? "done" : "todo" });
    })
  );

  wireBulkAddToggle(
    { btn: "pdShopBulkBtn", form: "pdShopBulkForm", textarea: "pd-shop-bulk-text", cancel: "pdShopBulkCancel", save: "pdShopBulkSave" },
    (names) => bulkAddShoppingItems(names, "בית-אחר", p.id)
  );
  wireBulkAddToggle(
    { btn: "pdPackBulkBtn", form: "pdPackBulkForm", textarea: "pd-pack-bulk-text", cancel: "pdPackBulkCancel", save: "pdPackBulkSave" },
    (names) => bulkAddPackingItems(p.id, names)
  );

  document.querySelectorAll("[data-open-shop]").forEach((btn) =>
    btn.addEventListener("click", () => openItemForm("shopping", btn.dataset.openShop))
  );
  document.querySelectorAll("#pdShopList [data-buy-shop]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const s = state.shopping.find((x) => x.id === btn.dataset.buyShop);
      if (s) await markShoppingItemBought(s);
    })
  );
  document.querySelectorAll("#pdShopList input[data-cat-shop]").forEach((inp) =>
    inp.addEventListener("change", async () => {
      const s = state.shopping.find((x) => x.id === inp.dataset.catShop);
      if (!s) return;
      await upsert("shopping", { ...s, category: inp.value.trim() || null });
    })
  );
  document.querySelectorAll("#pdShopList [data-toggle-shopproj-detail]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleShopprojDetail;
      if (openShopProjDetails.has(id)) openShopProjDetails.delete(id);
      else openShopProjDetails.add(id);
      renderProjectDetailBody();
    })
  );
  document.querySelectorAll("#pdShopList [data-shopproj-cat-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const cat = btn.dataset.shopprojCatToggle;
      if (openShopProjCategories.has(cat)) openShopProjCategories.delete(cat);
      else openShopProjCategories.add(cat);
      renderProjectDetailBody();
    })
  );

  const addPackBtn = document.getElementById("pdAddPackBtn");
  const packForm = document.getElementById("pdPackForm");
  addPackBtn.addEventListener("click", () => { packForm.hidden = false; addPackBtn.hidden = true; });
  document.getElementById("pdPackCancel").addEventListener("click", () => { packForm.hidden = true; addPackBtn.hidden = false; });
  document.getElementById("pdPackSave").addEventListener("click", async () => {
    const name = document.getElementById("pd-pack-name").value.trim();
    if (!name) return;
    const category = document.getElementById("pd-pack-category").value.trim() || null;
    const packingItems = [...(p.packingItems || []), { id: nextId("PCK", (p.packingItems || []).map((x) => x.id)), name, packed: false, category }];
    await upsert("project", { ...p, packingItems });
  });
  document.querySelectorAll("#pdPackList input[data-pack-id]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      const packingItems = (p.packingItems || []).map((it) => (it.id === cb.dataset.packId ? { ...it, packed: cb.checked } : it));
      await upsert("project", { ...p, packingItems });
    })
  );
  document.querySelectorAll("#pdPackList input[data-cat-pack]").forEach((inp) =>
    inp.addEventListener("change", async () => {
      const packingItems = (p.packingItems || []).map((it) => (it.id === inp.dataset.catPack ? { ...it, category: inp.value.trim() || null } : it));
      await upsert("project", { ...p, packingItems });
    })
  );
  document.querySelectorAll("[data-del-pack]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const packingItems = (p.packingItems || []).filter((it) => it.id !== btn.dataset.delPack);
      await upsert("project", { ...p, packingItems });
    })
  );
  // Accordion קטגוריות ברשימת אריזה — מצב פתוח/סגור לא נשמר ב-state, רק ב-JS
  // (מתאפס בכניסה הבאה ל-openProjectDetail), אז מספיק לרנדר מחדש רק את המסך הזה.
  document.querySelectorAll("[data-pack-cat-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const cat = btn.dataset.packCatToggle;
      if (openPackCategories.has(cat)) openPackCategories.delete(cat);
      else openPackCategories.add(cat);
      renderProjectDetailBody();
    })
  );
  // "צריך לקנות" על פריט אריזה: יוצר/מוחק אוטומטית פריט קניות מקושר (ראו חלק ג'
  // ב-Family_OS_Shopping_Project_Tag_Brief.md) — שימוש חוזר מלא במנגנון התיוג של חלק א'.
  document.querySelectorAll("#pdPackList input[data-needbuy-pack]").forEach((cb) =>
    cb.addEventListener("change", async () => {
      const items = p.packingItems || [];
      const it = items.find((x) => x.id === cb.dataset.needbuyPack);
      if (!it) return;
      if (cb.checked) {
        if (it.linkedShoppingId) return; // כבר קיים קישור — לא משכפלים
        const shopItem = await upsert("shopping", {
          name: it.name,
          storeType: "בית-אחר",
          category: it.category || null,
          qty: "",
          status: "חסר",
          linkedProjectId: p.id,
          addedBy: deviceLabel(),
        });
        const packingItems = items.map((x) => (x.id === it.id ? { ...x, needsBuy: true, linkedShoppingId: shopItem.id } : x));
        await upsert("project", { ...p, packingItems });
      } else {
        // עדיין קיים ברשימת הקניות = עדיין לא נקנה בפועל (אחרי "✓ קניתי" הפריט נמחק
        // משם לגמרי, לא רק משנה סטטוס — ראו Family_OS_Shopping_Inventory_Brief.md).
        const linked = it.linkedShoppingId ? state.shopping.find((s) => s.id === it.linkedShoppingId) : null;
        if (linked) await remove("shopping", linked.id);
        const packingItems = items.map((x) => (x.id === it.id ? { ...x, needsBuy: false, linkedShoppingId: null } : x));
        await upsert("project", { ...p, packingItems });
      }
    })
  );

  // ---- מקומות מומלצים ----
  const addPlaceBtn = document.getElementById("pdAddPlaceBtn");
  const placeForm = document.getElementById("pdPlaceForm");
  const placeNameInput = document.getElementById("pd-place-name");
  const placeUrlInput = document.getElementById("pd-place-url");
  const placeNotesInput = document.getElementById("pd-place-notes");
  let editingPlaceId = null;

  const openPlaceForm = (place) => {
    editingPlaceId = place ? place.id : null;
    placeNameInput.value = place ? place.name || "" : "";
    placeUrlInput.value = place ? place.url || "" : "";
    placeNotesInput.value = place ? place.notes || "" : "";
    placeForm.hidden = false;
    addPlaceBtn.hidden = true;
  };
  const closePlaceForm = () => { placeForm.hidden = true; addPlaceBtn.hidden = false; editingPlaceId = null; };

  addPlaceBtn.addEventListener("click", () => openPlaceForm(null));
  document.getElementById("pdPlaceCancel").addEventListener("click", closePlaceForm);
  document.getElementById("pdPlaceSave").addEventListener("click", async () => {
    const name = placeNameInput.value.trim();
    if (!name) return;
    let url = placeUrlInput.value.trim();
    if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
    const notes = placeNotesInput.value.trim();
    const existingPlaces = p.places || [];
    const places = editingPlaceId
      ? existingPlaces.map((pl) => (pl.id === editingPlaceId ? { ...pl, name, url: url || null, notes: notes || null } : pl))
      : [...existingPlaces, { id: nextId("PLC", existingPlaces.map((pl) => pl.id)), name, url: url || null, notes: notes || null }];
    await upsert("project", { ...p, places });
  });
  document.querySelectorAll("[data-edit-place]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const place = (p.places || []).find((pl) => pl.id === btn.dataset.editPlace);
      if (place) openPlaceForm(place);
    })
  );
  document.querySelectorAll("[data-del-place]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const places = (p.places || []).filter((pl) => pl.id !== btn.dataset.delPlace);
      await upsert("project", { ...p, places });
    })
  );

  document.getElementById("pdAddDriveBtn").addEventListener("click", () => {
    if (!driveGetFolderId()) { showToast("קודם לבחור תיקיית Drive בהגדרות"); return; }
    drivePickFile(async (file) => {
      const links = [
        ...(p.links || []),
        { id: nextId("LNK", (p.links || []).map((l) => l.id)), title: file.name, url: file.url, source: "drive", iconUrl: file.iconUrl },
      ];
      await upsert("project", { ...p, links });
    });
  });

  const addBtn = document.getElementById("pdAddLinkBtn");
  const linkForm = document.getElementById("pdLinkForm");
  addBtn.addEventListener("click", () => { linkForm.hidden = false; addBtn.hidden = true; });
  document.getElementById("pdLinkCancel").addEventListener("click", () => { linkForm.hidden = true; addBtn.hidden = false; });
  document.getElementById("pdLinkSave").addEventListener("click", async () => {
    const title = document.getElementById("pd-link-title").value.trim();
    let url = document.getElementById("pd-link-url").value.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    const links = [...(p.links || []), { id: nextId("LNK", (p.links || []).map((l) => l.id)), title: title || url, url }];
    await upsert("project", { ...p, links });
  });
  document.querySelectorAll("[data-del-link]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const links = (p.links || []).filter((l) => l.id !== btn.dataset.delLink);
      await upsert("project", { ...p, links });
    })
  );
}

// ---- טופסי הוספה/עריכה ----

function subtaskRowHtml(id, name, notes) {
  return `
    <div class="subtask-row" data-existing-id="${escAttr(id || "")}">
      <input type="text" class="stx-name-input" placeholder="שם תת-משימה" value="${escAttr(name || "")}">
      <input type="text" class="stx-notes-input" placeholder="הערה (לא חובה)" value="${escAttr(notes || "")}">
      <button type="button" class="remove-subtask-row" aria-label="הסרה">✕</button>
    </div>`;
}

function formShell(title, bodyHtml, isEdit) {
  return `
    <div class="modal-header">
      <h2>${title}</h2>
      <button class="modal-close" id="modalCloseBtn" aria-label="סגירה">✕</button>
    </div>
    <div class="modal-body">${formHtml(bodyHtml, isEdit)}</div>`;
}

function formHtml(bodyHtml, isEdit) {
  return `
      <form id="itemForm" novalidate>
        ${bodyHtml}
        <div class="field-error" id="formError" hidden></div>
        <div class="form-actions">
          <div>${isEdit ? `<button type="button" class="btn-danger-text" id="deleteItemBtn">מחיקה</button>` : ""}</div>
          <div class="form-actions-right">
            <button type="button" class="btn-secondary" id="cancelFormBtn">ביטול</button>
            <button type="submit" class="btn-primary">${isEdit ? "שמירה" : "הוספה"}</button>
          </div>
        </div>
      </form>`;
}

function taskFormBody(t) {
  const taskType = t.taskType || "חד-פעמית";
  const subtasksHtml = (t.subtasks || []).map((s) => subtaskRowHtml(s.id, s.name, s.notes)).join("");
  // שדות משניים — מוצנעים מאחורי "עוד פרטים", לא נמחקים. המונה מראה כמה מהם מלאים.
  const moreFilled = [t.relatedPerson, (t.alsoRelevantTo || []).length, t.projectId, t.next && t.next !== "—", t.frequency && t.frequency !== "חד-פעמי"].filter(Boolean).length;
  return `
    ${t.id && t.status !== "done" ? `<button type="button" class="big-done-btn" id="markDoneBtn">✓ סמן כבוצע</button>` : ""}
    <div class="type-toggle">
      <label class="type-option ${taskType === "חד-פעמית" ? "selected" : ""}">
        <input type="radio" name="taskType" value="חד-פעמית" ${taskType === "חד-פעמית" ? "checked" : ""}> 📌 חד-פעמית
      </label>
      <label class="type-option ${taskType === "תהליכית" ? "selected" : ""}">
        <input type="radio" name="taskType" value="תהליכית" ${taskType === "תהליכית" ? "checked" : ""}> 🧩 תהליכית (עם תתי-משימות)
      </label>
    </div>
    <div class="form-field">
      <label for="f-name">שם המשימה <span class="req-hint">*</span></label>
      <input type="text" id="f-name" required value="${escAttr(t.name || "")}">
    </div>
    <div class="form-row2">
      <div class="form-field"><label for="f-status">סטטוס</label><select id="f-status">${STATUS_ORDER.map((s) => `<option value="${s}" ${s === t.status ? "selected" : ""}>${STATUS_LABEL[s]}</option>`).join("")}</select></div>
      <div class="form-field"><label for="f-priority">עדיפות</label><select id="f-priority">${optionList(PRIORITY_OPTIONS, t.priority || "רגיל")}</select></div>
    </div>
    <div class="form-field" id="nextCheckField" style="display:${t.status === "waiting" ? "block" : "none"}"><label for="f-nextCheck">תאריך בדיקה הבא <span class="req-hint">*</span></label><input type="date" id="f-nextCheck" value="${escAttr(t.nextCheckDate || "")}"></div>
    <div class="form-row2">
      <div class="form-field"><label for="f-category">תחום</label><select id="f-category">${optionList(CATEGORY_LIST, t.category)}</select></div>
      <div class="form-field"><label for="f-owner">מוביל <span class="req-hint">*</span></label><select id="f-owner">${optionList(ASSIGNABLE_NAMES, t.owner || ASSIGNABLE_NAMES[0])}</select></div>
    </div>
    <div class="form-row2">
      <div class="form-field"><label for="f-dueDate">תאריך יעד</label><input type="date" id="f-dueDate" value="${escAttr(t.dueDate || "")}"></div>
      <div class="form-field"><label for="f-validUntil">תוקף עד (לא חובה)</label><input type="date" id="f-validUntil" value="${escAttr(t.validUntil || "")}"></div>
    </div>
    <div class="form-field form-field-narrow"><label for="f-dueTime">שעת יעד (לא חובה)</label><input type="time" id="f-dueTime" value="${escAttr(t.dueTime || "")}"></div>
    <div class="modal-section" id="subtaskSection" style="display:${taskType === "תהליכית" ? "block" : "none"}">
      <h4>תתי-משימות</h4>
      <div class="subtask-builder" id="subtaskBuilder">${subtasksHtml}</div>
      <button type="button" class="btn-secondary" id="addSubtaskRowBtn" style="margin-top:8px">+ הוסף תת-משימה</button>
    </div>
    <button type="button" class="more-toggle" id="moreToggle" aria-expanded="false">
      <span class="cat-arrow">▸</span> עוד פרטים${moreFilled ? ` <span class="cat-count">${moreFilled}</span>` : ""}
    </button>
    <div class="more-fields" id="moreFields">
      <div class="form-grid">
        <div class="form-field"><label for="f-relatedPerson">נוגע ל (לא חובה)</label><select id="f-relatedPerson"><option value="">—</option>${optionList(ALL_PEOPLE_NAMES, t.relatedPerson)}</select></div>
        <div class="form-field"><label for="f-projectId">פרויקט מקושר (לא חובה)</label><select id="f-projectId"><option value="">—</option>${state.projects.map((p) => `<option value="${escAttr(p.id)}" ${p.id === t.projectId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
        <div class="form-field"><label for="f-frequency">תדירות</label><select id="f-frequency">${optionList(FREQUENCY_OPTIONS, t.frequency || "חד-פעמי")}</select></div>
      </div>
      <div class="form-field">
        <label>גם רלוונטי ל (לא חובה, אפשר יותר מאחד)</label>
        <div class="checkbox-group">
          ${ASSIGNABLE_NAMES.map((name) => `
            <label><input type="checkbox" class="also-relevant-cb" value="${escAttr(name)}" ${(t.alsoRelevantTo || []).includes(name) ? "checked" : ""}> ${esc(name)}</label>
          `).join("")}
        </div>
      </div>
      <div class="form-field"><label for="f-next">השלב הבא (לא חובה)</label><input type="text" id="f-next" value="${escAttr(t.next && t.next !== "—" ? t.next : "")}"></div>
    </div>`;
}

function routineFormBody(r) {
  return `
    <div class="form-field"><label for="f-name">שם השגרה <span class="req-hint">*</span></label><input type="text" id="f-name" required value="${escAttr(r.name || "")}"></div>
    <div class="form-grid">
      <div class="form-field"><label for="f-category">תחום</label><select id="f-category">${optionList(CATEGORY_LIST, r.category)}</select></div>
      <div class="form-field"><label for="f-assignee">מוביל <span class="req-hint">*</span></label><select id="f-assignee">${optionList(ASSIGNABLE_NAMES, r.assignee || ASSIGNABLE_NAMES[0])}</select></div>
      <div class="form-field"><label for="f-active">פעילה</label><select id="f-active"><option value="true" ${r.active !== false ? "selected" : ""}>כן</option><option value="false" ${r.active === false ? "selected" : ""}>לא</option></select></div>
    </div>
    <div class="form-field"><label for="f-notes">הערות (לא חובה)</label><input type="text" id="f-notes" value="${escAttr(r.notes || "")}"></div>`;
}

function projectFormBody(p) {
  return `
    <div class="form-field"><label for="f-name">שם הפרויקט <span class="req-hint">*</span></label><input type="text" id="f-name" required value="${escAttr(p.name || "")}"></div>
    <div class="form-grid">
      <div class="form-field"><label for="f-category">תחום</label><select id="f-category">${optionList(CATEGORY_LIST, p.category)}</select></div>
      <div class="form-field"><label for="f-owner">מוביל <span class="req-hint">*</span></label><select id="f-owner">${optionList(ASSIGNABLE_NAMES, p.owner || ASSIGNABLE_NAMES[0])}</select></div>
      <div class="form-field"><label for="f-status">סטטוס</label><select id="f-status">${STATUS_ORDER.map((s) => `<option value="${s}" ${s === p.status ? "selected" : ""}>${STATUS_LABEL[s]}</option>`).join("")}</select></div>
      <div class="form-field"><label for="f-priority">עדיפות</label><select id="f-priority">${optionList(PRIORITY_OPTIONS, p.priority || "רגיל")}</select></div>
      <div class="form-field"><label for="f-target">יעד לסיום (לא חובה)</label><input type="date" id="f-target" value="${escAttr(p.target || "")}"></div>
      <div class="form-field"><label for="f-budget">תקציב (לא חובה)</label><input type="number" id="f-budget" value="${p.budget != null ? escAttr(p.budget) : ""}"></div>
    </div>
    <div class="form-field"><label for="f-notes">הערות (לא חובה)</label><input type="text" id="f-notes" value="${escAttr(p.notes || "")}"></div>`;
}

// קטגוריה: טקסט חופשי עם השלמה אוטומטית מתוך קטגוריות שכבר הוזנו בעבר — לא
// רשימה סגורה (Family_OS_Category_View_Brief.md). קניות ואריזה נשארות נפרדות
// (הצעות של סוג אחד לא "מזהמות" את השני).
function shoppingCategoryOptions(storeType) {
  const used = [...new Set(state.shopping.filter((s) => !isPersonal(s)).map((s) => s.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
  return storeType === SUPERMARKET ? supermarketSuggestions(used) : used;
}
const categoryOptionsHtml = (storeType) => shoppingCategoryOptions(storeType).map((c) => `<option value="${escAttr(c)}">`).join("");
function packingCategoryOptions() {
  const all = state.projects.flatMap((p) => (p.packingItems || []).map((it) => it.category));
  return [...new Set(all.filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
}

// פריט אישי: בלי כמות/סטטוס/פרויקט/בורר רשימה (הערכים נשמרים מאחורי הקלעים).
function personalFormBody(s) {
  const owner = s.id ? ownerOf(s) : ownerForEmail(currentUser() && currentUser().email);
  return `
    <div class="form-field"><label for="f-name">שם הפריט <span class="req-hint">*</span></label><input type="text" id="f-name" required value="${escAttr(s.name || "")}"></div>
    <input type="hidden" id="f-storeType" value="${PERSONAL_STORE}">
    <div class="form-grid">
      <div class="form-field"><label for="f-category">תווית (לא חובה)</label><input type="text" id="f-category" list="shopCategoryDatalistModal" value="${escAttr(s.category || "")}" placeholder="תווית"></div>
      <div class="form-field"><label for="f-owner">מוביל</label><select id="f-owner">${optionList(ASSIGNABLE_NAMES, owner)}</select></div>
      <div class="form-field"><label for="f-price">מחיר (לא חובה)</label><div class="pl-price-row"><input type="number" id="f-price" step="any" min="0" value="${s.price != null ? escAttr(s.price) : ""}"><select id="f-currency" aria-label="מטבע">${optionList(CURRENCIES, s.currency || CURRENCIES[0])}</select></div></div>
    </div>
    <datalist id="shopCategoryDatalistModal">${labelSuggestions(state.shopping, state.inventory).map((c) => `<option value="${escAttr(c)}">`).join("")}</datalist>
    <div class="form-field"><label for="f-link">קישור (לא חובה)</label><input type="text" id="f-link" inputmode="url" dir="ltr" autocomplete="off" value="${escAttr(s.link || "")}" placeholder="https://…"></div>
    <div class="form-field"><label for="f-notes">הערות (לא חובה)</label><input type="text" id="f-notes" value="${escAttr(s.notes || "")}"></div>`;
}

function shoppingFormBody(s) {
  // פריט קיים בלי storeType שייך ל"סופר" — לא לטאב שפתוח כרגע.
  const storeType = s.storeType || (s.id ? SHOP_STORE_TYPES[0] : getActiveStoreType());
  if (storeType === PERSONAL_STORE) return personalFormBody(s);
  return `
    <div class="form-field"><label for="f-name">שם הפריט <span class="req-hint">*</span></label><input type="text" id="f-name" required value="${escAttr(s.name || "")}"></div>
    <div class="form-grid">
      <div class="form-field"><label for="f-storeType">רשימה</label><select id="f-storeType">${optionList(SHOP_STORE_TYPES, storeType)}</select></div>
      <div class="form-field"><label for="f-category">קטגוריה (לא חובה)</label><input type="text" id="f-category" list="shopCategoryDatalistModal" value="${escAttr(s.category || "")}" placeholder="למשל: מטבח ובישול"></div>
      <div class="form-field"><label for="f-qty">כמות</label><input type="text" id="f-qty" value="${escAttr(s.qty || "")}" placeholder="למשל 2 / קרטון"></div>
      <div class="form-field"><label for="f-price">מחיר ליחידה (₪, לא חובה)</label><input type="number" id="f-price" step="any" min="0" value="${s.price != null ? escAttr(s.price) : ""}" placeholder="למשל 12.90">${s.barcode ? `<small class="price-note">מחיר ידני יוחלף בריענון השבועי</small>` : ""}</div>
      <div class="form-field"><label for="f-status">סטטוס</label><select id="f-status">${optionList(SHOP_STATUS_OPTIONS, s.status || "חסר")}</select></div>
    </div>
    <datalist id="shopCategoryDatalistModal">${categoryOptionsHtml(storeType)}</datalist>
    <div class="form-field"><label for="f-linkedProjectId">שייך לפרויקט (לא חובה)</label><select id="f-linkedProjectId"><option value="">—</option>${state.projects.map((p) => `<option value="${escAttr(p.id)}" ${p.id === s.linkedProjectId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
    <div class="form-field"><label for="f-notes">הערות (לא חובה)</label><input type="text" id="f-notes" value="${escAttr(s.notes || "")}" placeholder="למשל: הסוג האורגני"></div>`;
}

function weeklyBlockFormBody(b) {
  return `
    <div class="form-field"><label for="f-name">כותרת <span class="req-hint">*</span></label><input type="text" id="f-name" required value="${escAttr(b.title || "")}"></div>
    <div class="form-grid">
      <div class="form-field"><label for="f-day">יום בשבוע</label><select id="f-day">${DAY_NAMES.map((d, i) => `<option value="${i}" ${i === (b.dayOfWeek ?? 0) ? "selected" : ""}>${d}</option>`).join("")}</select></div>
      <div class="form-field"><label for="f-leader">מוביל <span class="req-hint">*</span></label><select id="f-leader">${optionList(ASSIGNABLE_NAMES, b.leader || ASSIGNABLE_NAMES[0])}</select></div>
      <div class="form-field"><label for="f-start">שעת התחלה</label><input type="time" id="f-start" value="${escAttr(b.startTime || "")}"></div>
      <div class="form-field"><label for="f-end">שעת סיום</label><input type="time" id="f-end" value="${escAttr(b.endTime || "")}"></div>
      <div class="form-field"><label for="f-category">תחום (לא חובה)</label><select id="f-category"><option value="">—</option>${optionList(CATEGORY_LIST, b.category)}</select></div>
    </div>
    <div class="form-field"><label for="f-notes">הערות (לא חובה)</label><input type="text" id="f-notes" value="${escAttr(b.notes || "")}"></div>
    <p style="font-size:11.5px;color:var(--text-secondary)">בלוק פנימי בלבד — לא נכתב ל-Google Calendar, רק מוצג יחד עם היומן האמיתי.</p>`;
}

const TITLES = {
  task: ["✏️ עריכת משימה", "+ משימה חדשה"],
  routine: ["✏️ עריכת שגרה", "+ שגרה יומית חדשה"],
  weeklyBlock: ["✏️ עריכת בלוק שבועי", "+ בלוק שבועי"],
  project: ["✏️ עריכת פרויקט", "+ פרויקט חדש"],
  shopping: ["✏️ עריכת פריט קניות", "+ פריט קניות"],
};

export function openItemForm(kind, id = null) {
  let existing = null;
  if (id != null) {
    const store = { task: "tasks", routine: "routines", project: "projects", shopping: "shopping", weeklyBlock: "weeklyBlocks" }[kind];
    existing = state[store].find((x) => String(x.id) === String(id)) || null;
  }
  const src = existing || {};
  const body =
    kind === "task" ? taskFormBody(src)
    : kind === "routine" ? routineFormBody(src)
    : kind === "project" ? projectFormBody(src)
    : kind === "weeklyBlock" ? weeklyBlockFormBody(src)
    : shoppingFormBody(src);

  openModal(formShell(TITLES[kind][existing ? 0 : 1], body, !!existing));
  wireForm(kind, existing);
}

function wireSubtaskRemoveButtons() {
  document.querySelectorAll(".remove-subtask-row").forEach((btn) => {
    btn.onclick = () => btn.closest(".subtask-row").remove();
  });
}

function wireForm(kind, existing, { closeButton = true } = {}) {
  if (closeButton) document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("cancelFormBtn").addEventListener("click", closeModal);

  if (kind === "task") {
    const sync = () => {
      const val = document.querySelector('input[name="taskType"]:checked').value;
      document.getElementById("subtaskSection").style.display = val === "תהליכית" ? "block" : "none";
      document.querySelectorAll(".type-option").forEach((el) =>
        el.classList.toggle("selected", el.querySelector("input").value === val)
      );
    };
    document.querySelectorAll('input[name="taskType"]').forEach((r) => r.addEventListener("change", sync));
    // שדה "תאריך בדיקה הבא" מתגלה רק כשהסטטוס "ממתין".
    document.getElementById("f-status").addEventListener("change", (e) => {
      document.getElementById("nextCheckField").style.display = e.target.value === "waiting" ? "block" : "none";
    });
    // "עוד פרטים": שדות משניים מוצנעים (לא נמחקים — נשארים בטופס ונשמרים כרגיל).
    const moreBtn = document.getElementById("moreToggle");
    moreBtn.addEventListener("click", () => {
      const open = moreBtn.getAttribute("aria-expanded") !== "true";
      moreBtn.setAttribute("aria-expanded", String(open));
      moreBtn.classList.toggle("open", open);
      document.getElementById("moreFields").classList.toggle("open", open);
    });
    // "✓ סמן כבוצע": מסמן סטטוס "הושלם" ושומר את הטופס כמו שהוא (כולל עריכות שכבר נעשו).
    const doneBtn = document.getElementById("markDoneBtn");
    if (doneBtn) doneBtn.addEventListener("click", () => {
      document.getElementById("f-status").value = "done";
      document.getElementById("nextCheckField").style.display = "none";
      document.getElementById("itemForm").requestSubmit();
    });
    document.getElementById("addSubtaskRowBtn").addEventListener("click", () => {
      document.getElementById("subtaskBuilder").insertAdjacentHTML("beforeend", subtaskRowHtml(null, "", ""));
      wireSubtaskRemoveButtons();
    });
    wireSubtaskRemoveButtons();
  }

  // הצעות הקטגוריה תלויות ברשימה: ב"סופר" הקבועות קודם.
  const storeSelect = kind === "shopping" ? document.querySelector("select#f-storeType") : null;
  if (storeSelect) storeSelect.addEventListener("change", () => {
    document.getElementById("shopCategoryDatalistModal").innerHTML = categoryOptionsHtml(storeSelect.value);
  });

  if (existing) {
    const delBtn = document.getElementById("deleteItemBtn");
    if (delBtn) wireDeleteButton(delBtn, kind, existing.id);
  }

  document.getElementById("itemForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = document.getElementById("formError");
    err.hidden = true;
    try {
      const ok = await saveFromForm(kind, existing); // מחרוזת = נסגר בלי להוסיף, עם ההודעה הזו
      if (!ok) return;
      closeModal();
      renderAll();
      showToast(typeof ok === "string" ? ok : existing ? "העדכון נשמר" : "נוסף בהצלחה");
    } catch (ex) {
      err.textContent = "שגיאה בשמירה: " + (ex && ex.message ? ex.message : ex);
      err.hidden = false;
    }
  });
}

function wireDeleteButton(btn, kind, id) {
  let armed = false;
  let timer = null;
  btn.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      btn.textContent = "לאשר מחיקה?";
      timer = setTimeout(() => { armed = false; btn.textContent = "מחיקה"; }, 3000);
    } else {
      clearTimeout(timer);
      await remove(kind, id); // kind כבר תואם למפתחות ה-entity ב-state.js (task/routine/project/shopping/weeklyBlock)
      closeModal();
      renderAll();
      showToast("נמחק");
    }
  });
}

function val(id) { return document.getElementById(id).value; }
function trimVal(id) { return val(id).trim(); }

async function saveFromForm(kind, existing) {
  const name = trimVal("f-name");
  if (!name) {
    const err = document.getElementById("formError");
    err.textContent = "צריך למלא שם.";
    err.hidden = false;
    return false;
  }

  if (kind === "task") {
    const taskType = document.querySelector('input[name="taskType"]:checked').value;
    let subtasks = [];
    if (taskType === "תהליכית") {
      const prev = existing ? existing.subtasks || [] : [];
      document.querySelectorAll("#subtaskBuilder .subtask-row").forEach((row) => {
        const sName = row.querySelector(".stx-name-input").value.trim();
        if (!sName) return;
        const sNotes = row.querySelector(".stx-notes-input").value.trim();
        const existingId = row.dataset.existingId;
        let sub = existingId ? prev.find((s) => s.id === existingId) : null;
        if (sub) {
          sub = { ...sub, name: sName };
          if (sNotes) sub.notes = sNotes; else delete sub.notes;
        } else {
          sub = { id: nextId("SUB", [...prev.map((s) => s.id), ...subtasks.map((s) => s.id)]), name: sName, done: false };
          if (sNotes) sub.notes = sNotes;
        }
        subtasks.push(sub);
      });
    }
    const statusVal = val("f-status");
    const nextCheckDate = statusVal === "waiting" ? val("f-nextCheck") || null : null; // מתנקה כשיוצאים מ"ממתין"
    if (statusVal === "waiting" && !nextCheckDate) {
      const err = document.getElementById("formError");
      err.textContent = 'במשימה ב"ממתין" צריך למלא תאריך בדיקה הבא (אחרת היא לא תחזור להזכיר).';
      err.hidden = false;
      return false;
    }
    const owner = val("f-owner"); // select מוגבל ל-לירן/מורן — שדה "מוביל" יחיד וחובה, נאכף מבנית
    const alsoRelevantTo = [...document.querySelectorAll(".also-relevant-cb:checked")].map((cb) => cb.value);
    const obj = {
      ...(existing || {}),
      id: existing ? existing.id : nextId("TSK", state.tasks.map((t) => t.id)),
      name,
      category: val("f-category"),
      owner,
      alsoRelevantTo,
      status: val("f-status"),
      taskType,
      dueDate: val("f-dueDate") || null,
      dueTime: val("f-dueTime") || null,
      validUntil: val("f-validUntil") || null,
      nextCheckDate,
      frequency: val("f-frequency"),
      priority: val("f-priority"),
      next: trimVal("f-next") || "—",
      relatedPerson: val("f-relatedPerson") || null,
      projectId: val("f-projectId") || null,
      subtasks,
    };
    await upsert("task", obj);
  } else if (kind === "routine") {
    const obj = {
      ...(existing || {}),
      id: existing ? existing.id : nextId("ROU", state.routines.map((r) => r.id)),
      name,
      category: val("f-category"),
      assignee: val("f-assignee"),
      active: val("f-active") === "true",
      notes: trimVal("f-notes") || null,
    };
    await upsert("routine", obj);
  } else if (kind === "project") {
    const budgetVal = val("f-budget");
    const obj = {
      ...(existing || {}),
      id: existing ? existing.id : nextId("PRJ", state.projects.map((p) => p.id)),
      name,
      category: val("f-category"),
      owner: val("f-owner"),
      status: val("f-status"),
      priority: val("f-priority"),
      target: val("f-target") || null,
      budget: budgetVal !== "" ? Number(budgetVal) : null,
      notes: trimVal("f-notes") || null,
    };
    await upsert("project", obj);
  } else if (kind === "shopping" && val("f-storeType") === PERSONAL_STORE) {
    const fail = (msg) => {
      const err = document.getElementById("formError");
      err.textContent = msg;
      err.hidden = false;
      return false;
    };
    const rawLink = trimVal("f-link");
    const link = safeLink(rawLink);
    if (rawLink && !link) return fail(LINK_ERROR);
    const parsed = document.getElementById("f-price").validity.badInput ? null : parsePrice(val("f-price"));
    if (!parsed) return fail("המחיר צריך להיות מספר, 0 ומעלה.");
    const obj = {
      ...(existing || { ...newPersonalFields(), qty: "1", status: "חסר", linkedProjectId: null, addedBy: deviceLabel() }),
      name,
      storeType: PERSONAL_STORE,
      category: trimVal("f-category") || null,
      price: parsed.price,
      currency: val("f-currency"),
      owner: val("f-owner"),
      link,
      notes: trimVal("f-notes") || null,
    };
    await upsert("shopping", obj);
  } else if (kind === "shopping") {
    const priceVal = val("f-price");
    const obj = {
      ...(existing || {}),
      name,
      storeType: val("f-storeType"),
      category: trimVal("f-category") || null,
      qty: trimVal("f-qty"),
      price: priceVal !== "" ? Number(priceVal) : null,
      notes: trimVal("f-notes") || null,
      status: val("f-status"),
      linkedProjectId: val("f-linkedProjectId") || null,
    };
    if (existing) {
      obj.id = existing.id;
      if (existing.barcode && obj.price !== (existing.price ?? null)) obj.priceManual = true;
    } else {
      if (obj.storeType === SUPERMARKET) {
        const dup = findActiveDuplicate(state.shopping, name, SUPERMARKET);
        if (dup) return alreadyListed(dup.name);
        obj.category = categoryForNew(name, obj.category, state.inventory);
        const carried = catalogPrice(name);
        const typed = obj.price;
        Object.assign(obj, carried);
        if (typed != null) Object.assign(obj, { price: typed }, obj.barcode ? { priceManual: true } : {});
      }
      obj.addedBy = deviceLabel(); // לזיהוי "מכשיר אחר הוסיף" בהתראות (ראו notifications.js) — לא שדה בטופס
    }
    await upsert("shopping", obj);
  } else if (kind === "weeklyBlock") {
    const obj = {
      ...(existing || {}),
      id: existing ? existing.id : nextId("WKB", state.weeklyBlocks.map((b) => b.id)),
      title: name,
      dayOfWeek: Number(val("f-day")),
      startTime: val("f-start") || null,
      endTime: val("f-end") || null,
      leader: val("f-leader"),
      category: val("f-category") || null,
      notes: trimVal("f-notes") || null,
    };
    await upsert("weeklyBlock", obj);
  }
  return true;
}
