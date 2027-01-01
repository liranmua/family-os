// Family OS — אזור הקניות (Family_OS_Shopping_Hub_Brief.md): דף בית, "הרשימה לשבוע" (עריכה / בחנות),
// "המוצרים שלנו", "לקנות בעתיד" והגדרות קניות. תצוגה וניווט בלבד; הנתונים והפעולות כמו קודם.

import { state, upsert, remove } from "./state.js";
import { SHOP_STORE_TYPES, PEOPLE, esc } from "./constants.js";
import { myName } from "./task-row.js";
import {
  PERSONAL_STORE, NO_LABEL, isPersonal, ownerOf, linkHtml, formatPrice, formatAddedAt, labelSuggestions,
} from "./personal-list.js";
import { SUPERMARKET, compareSupermarketCategories, supermarketSuggestions } from "./shop-text.js";
import { readSettings as readPriceSettings, mainChain, lineTotal, cartSummary, needsChoice } from "./shop-prices.js";
import { numericQty, stepQty, inCart, IN_CART, MISSING } from "./shop-list.js";
import {
  openItemForm, openAddDialog, openPriceChoice, openPriceQueue, openPriceInfo, openFinishConfirm,
  markShoppingItemBought, addFromCatalog,
} from "./forms.js";
import { groupByCategory } from "./render.js";
import { canSeeMarket } from "./market.js";
import { showScreen } from "./nav.js";

export const STORE_LABEL = { "סופר": "סופר", "סופר-פארם": "סופר-פארם", "בית-אחר": "בית ואחר" };
const TITLES = { hub: "🛒 קניות", list: "הרשימה לשבוע", products: "המוצרים שלנו", future: "לקנות בעתיד", settings: "הגדרות קניות" };

// ---- מצב התצוגה (לא נשמר בין ביקורים) ----

let view = "hub";
let mode = "edit"; // "edit" | "store"
let listStore = SHOP_STORE_TYPES[0];
let closedCats = new Set(); // ברשימה השבועית הקטגוריות פתוחות; כאן מה שנסגר
let openDetails = new Set();
let qtyEdit = null; // { id, value } — עריכת כמות טקסטואלית, שורדת רינדור מחדש
let productsUi = newCatalogUi();
// "לקנות בעתיד"
let personalTab = "list"; // "list" | "bought"
let personalScope = "mine"; // "mine" | "all" — סינון תצוגה בלבד, לא פרטיות
let personalOpenCats = new Set();
let boughtUi = newCatalogUi();

export function newCatalogUi() {
  return { query: "", toggled: new Set() };
}

export function getActiveStoreType() {
  return view === "future" ? PERSONAL_STORE : listStore;
}

const itemStore = (s) => s.storeType || SHOP_STORE_TYPES[0];
const storeItems = (store) => state.shopping.filter((s) => itemStore(s) === store);
// ב"סופר" יש רשימת הצעות וסדר קבוצות משלו (לפי המעבר בסופר, shop-text.js).
export const categoryDatalistId = (s) => (itemStore(s) === SUPERMARKET ? "shopSuperCategoryDatalist" : "shopCategoryDatalist");
const groupFor = (items, store) =>
  groupByCategory(items, store === PERSONAL_STORE ? NO_LABEL : undefined, store === SUPERMARKET ? compareSupermarketCategories : undefined);

const personalList = (scope = personalScope) => {
  const me = myName() || PEOPLE[0].name;
  return state.shopping.filter((s) => isPersonal(s) && (scope === "all" || ownerOf(s) === me));
};

function fmtMoney(n) {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? `₪${r}` : `₪${r.toFixed(2)}`;
}
const when = (iso) => new Date(iso).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
const $ = (id) => document.getElementById(id);
const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

export function resetShopState() {
  view = "hub";
  mode = "edit";
  closedCats = new Set();
  openDetails = new Set();
  qtyEdit = null;
  productsUi = newCatalogUi();
  personalTab = "list";
  personalScope = "mine";
  personalOpenCats = new Set();
  boughtUi = newCatalogUi();
  renderShopping(); // המסך כבר עמד ברקע (hidden) — חייבים לרנדר מחדש כדי שהאיפוס ייראה בפועל
}

export function showShopView(next, { store, startMode } = {}) {
  view = next;
  if (store) listStore = store;
  if (next === "list") mode = startMode || "edit";
  qtyEdit = null;
  renderShopping();
  window.scrollTo(0, 0);
}

// ---- דף הבית של הקניות ----

function renderHubPanel(el) {
  const superItems = storeItems(SUPERMARKET);
  const settings = readPriceSettings(state.shopPrices);
  const cart = cartSummary(superItems, settings.chains);
  const branch = mainChain(settings.chains);
  const products = state.inventory.filter((i) => SHOP_STORE_TYPES.includes(i.storeType)).length;
  const mine = personalList("mine").length;

  el.innerHTML = `
    <section class="home-card shop-card-main">
      <div class="home-card-head"><h3><button type="button" class="shop-card-title" data-go-list>הרשימה לשבוע <span aria-hidden="true">‹</span></button></h3></div>
      <div class="shop-counts">
        ${SHOP_STORE_TYPES.map((s) => `<button type="button" class="shop-count" data-go-store="${esc(s)}"><b>${storeItems(s).length}</b><span>${esc(STORE_LABEL[s])}</span></button>`).join("")}
      </div>
      <div class="shop-card-actions">
        <button type="button" class="btn-primary shop-go-btn" data-go-shopping>יוצאים לקנות</button>
        <button type="button" class="btn-secondary" data-add>+ הוספה</button>
      </div>
    </section>
    <section class="home-card">
      <div class="home-card-head"><h3>מחירים</h3><span class="home-count">רשימת הסופר</span></div>
      <div class="shop-price-total">${superItems.length ? `${cart.approx ? "~" : ""}${fmtMoney(cart.total)}` : "—"}</div>
      ${superItems.length && cart.approx ? `<div class="shop-card-note">מחיר ל-${cart.counted} מתוך ${cart.count}</div>` : ""}
      ${cart.pending ? `<button type="button" class="shop-pending" data-queue>${count(cart.pending, "מוצר אחד מחכה", "מוצרים מחכים")} ל"בחר מוצר" ‹</button>` : ""}
      <div class="shop-card-note">${branch ? `סניף: ${esc(branch.storeName)}` : "לא נבחר סניף"} · ${settings.lastRunAt ? `ריצה אחרונה: ${esc(when(settings.lastRunAt))}` : "עדיין לא רץ"}</div>
    </section>
    <div class="shop-hub-pair">
      <button type="button" class="home-card shop-card-link" data-go-view="products">
        <h3>המוצרים שלנו</h3><span>${count(products, "מוצר אחד", "מוצרים")}</span>
      </button>
      <button type="button" class="home-card shop-card-link" data-go-view="future">
        <h3>לקנות בעתיד</h3><span>${count(mine, "פריט אחד שלי", "פריטים שלי")}</span>
      </button>
    </div>`;
}

// ---- הרשימה לשבוע ----

// counter — מה סופרים ליד כל חנות: ברשימה את הפריטים, ובקטלוג את המוצרים.
export function renderStoreSeg(el, active, counter = (s) => storeItems(s).length) {
  el.innerHTML = SHOP_STORE_TYPES.map((s) => {
    const n = counter(s);
    return `<button type="button" data-seg-store="${esc(s)}" aria-pressed="${s === active}">${esc(STORE_LABEL[s])}${n ? `<span class="seg-count">${n}</span>` : ""}</button>`;
  }).join("");
}
export const catalogCount = (store) => state.inventory.filter((i) => i.storeType === store).length;

const sumOf = (items) => items.reduce((sum, s) => sum + (lineTotal(s) || 0), 0);

function renderSubtotal(el, list) {
  const store = mode === "store";
  const smart = listStore === SUPERMARKET;
  el.classList.toggle("cart-total", list.length > 0 && (store || smart)); // נעוץ בראש הרשימה
  if (!list.length) { el.innerHTML = ""; return; }

  let html;
  if (smart) {
    const chains = readPriceSettings(state.shopPrices).chains;
    const c = cartSummary(list, chains);
    const notes = [c.approx ? `מחיר ל-${c.counted} מתוך ${c.count}` : "", c.pending ? `${c.pending} לבחירת מוצר` : ""].filter(Boolean).join(" · ");
    html = `
      <span class="shop-subtotal-label">סכום עגלה</span>
      <span class="shop-subtotal-value">${c.approx ? "~" : ""}${fmtMoney(c.total)}</span>
      ${notes ? `<span class="shop-subtotal-note">${notes}</span>` : ""}
      ${c.perChain.length ? `<span class="cart-chains">${c.perChain.map((x) => `${esc(x.chain)} ${fmtMoney(x.total)} (${x.count} פריטים)`).join(" · ")}</span>` : ""}`;
  } else {
    const missing = list.filter((s) => s.price == null).length;
    html = `
      <span class="shop-subtotal-label">${store ? "סכום עגלה" : "סך הכל לרשימה"}</span>
      <span class="shop-subtotal-value">${fmtMoney(sumOf(list))}</span>
      ${missing ? `<span class="shop-subtotal-note">(${missing} בלי מחיר)</span>` : ""}`;
  }
  if (store) {
    const taken = list.filter(inCart);
    html += `<span class="cart-progress">בעגלה ${taken.length} מתוך ${list.length}${taken.length ? ` · מזה בעגלה ${fmtMoney(sumOf(taken))}` : ""}</span>`;
  }
  el.innerHTML = html;
}

const projectTag = (s) => {
  const p = s.linkedProjectId ? state.projects.find((x) => x.id === s.linkedProjectId) : null;
  return p ? ` <span class="related-badge">🧩 ${esc(p.name)}</span>` : "";
};

const unitLabel = (s) => (s.weighted ? "לק״ג" : "ליח׳");
const priceLines = (s) => `<b>${fmtMoney(lineTotal(s))}</b><small>${fmtMoney(s.price)} ${unitLabel(s)}</small>`;

function priceCell(s) {
  const smart = itemStore(s) === SUPERMARKET;
  if (smart && needsChoice(s)) return `<button type="button" class="pick-tag" data-pick="${esc(s.id)}">בחר מוצר</button>`;
  if (!smart) return s.price != null ? `<span class="sl-money">${priceLines(s)}</span>` : "";
  return `<button type="button" class="sl-money sl-money-btn" data-price="${esc(s.id)}" aria-label="פרטי המחיר של ${esc(s.name)}">${s.price != null ? priceLines(s) : `<small>+ מחיר</small>`}</button>`;
}

function qtyCell(s) {
  if (qtyEdit && qtyEdit.id === s.id) {
    return `<input type="text" class="sl-qty-input" data-qty-input="${esc(s.id)}" value="${esc(qtyEdit.value)}" aria-label="כמות">`;
  }
  const n = numericQty(s.qty);
  if (n === null) return `<button type="button" class="sl-qty-text" data-qty-edit="${esc(s.id)}" aria-label="עריכת כמות">${esc(s.qty)}</button>`;
  const btn = (dir, sign, label) => `<button type="button" class="sl-step" data-step="${dir}" data-step-id="${esc(s.id)}" aria-label="${label}" ${stepQty(s.qty, s.weighted, dir) === null ? "disabled" : ""}>${sign}</button>`;
  return `<span class="sl-stepper" dir="ltr">
      ${btn(-1, "−", "פחות")}
      <span class="sl-qty-num" dir="rtl">${esc(String(n))}${s.weighted ? " ק״ג" : ""}</span>
      ${btn(1, "+", "עוד")}
    </span>`;
}

function editRow(s) {
  const open = openDetails.has(s.id);
  return `
    <div class="sl-row sl-edit" data-id="${esc(s.id)}" tabindex="0">
      <div class="sl-name">${esc(s.name)}${projectTag(s)}</div>
      <div class="sl-price">${priceCell(s)}</div>
      <div class="sl-qty">${qtyCell(s)}</div>
      <div class="sl-actions">
        <button type="button" class="icon-edit-btn shop-detail-toggle ${open ? "open" : ""}" data-detail="${esc(s.id)}" aria-expanded="${open}" aria-label="קטגוריה והערות">⋯</button>
        <button type="button" class="btn-bought" data-buy="${esc(s.id)}">✓ קניתי</button>
      </div>
      ${open ? `
      <div class="sl-detail">
        <label class="shop-detail-field">
          <span>קטגוריה</span>
          <input type="text" class="inline-cat-input" list="${categoryDatalistId(s)}" data-cat-shop="${esc(s.id)}" value="${esc(s.category || "")}" placeholder="קטגוריה">
        </label>
        <div class="shop-detail-field"><span>הערות</span><span>${esc(s.notes || "—")}</span></div>
      </div>` : ""}
    </div>`;
}

function storeRow(s) {
  const done = inCart(s);
  const n = numericQty(s.qty);
  const qty = n === null ? s.qty : `${n}${s.weighted ? " ק״ג" : ""}`;
  const total = lineTotal(s);
  return `
    <div class="sl-row sl-store ${done ? "done" : ""}" data-id="${esc(s.id)}">
      <button type="button" class="sl-check" aria-pressed="${done}" aria-label="${esc(s.name)} בעגלה">✓</button>
      <div class="sl-main">
        <div class="sl-name">${esc(s.name)}${projectTag(s)}</div>
        <div class="sl-sub">כמות: ${esc(qty)}${s.notes ? ` · ${esc(s.notes)}` : ""}</div>
      </div>
      <div class="sl-price">${total != null ? `<span class="sl-money"><b>${fmtMoney(total)}</b></span>` : ""}</div>
    </div>`;
}

function groupHtml(key, title, items, row, extraClass = "") {
  const open = !closedCats.has(key);
  return `
    <div class="sl-group ${extraClass}">
      <button type="button" class="sl-cat ${open ? "open" : ""}" data-cat="${esc(key)}" aria-expanded="${open}">
        <span class="cat-arrow">▸</span><span class="cat-name">${esc(title)}</span><span class="cat-count">${items.length}</span>
      </button>
      ${open ? items.map(row).join("") : ""}
    </div>`;
}

function renderListPanel() {
  const list = storeItems(listStore);
  renderStoreSeg($("shopStoreSeg"), listStore);
  renderSubtotal($("shopSubtotal"), list);

  const store = mode === "store";
  const pending = store ? list.filter((s) => !inCart(s)) : list;
  const taken = store ? list.filter(inCart) : [];
  let html = groupFor(pending, listStore)
    .map(({ category, items }) => groupHtml(`${listStore}|${category}`, category, items, store ? storeRow : editRow))
    .join("");
  if (taken.length) html += groupHtml(`${listStore}|\u0000cart`, IN_CART, taken, storeRow, "sl-taken");
  if (!list.length) html = `<div class="log-empty">הרשימה "${esc(STORE_LABEL[listStore])}" ריקה — הוסיפו פריט עם "+ הוספה"</div>`;
  $("shopList").innerHTML = html;

  $("shopFinish").innerHTML = store
    ? `<button type="button" class="btn-primary shop-finish-btn" data-finish ${taken.length ? "" : "disabled"}>סיימתי, להוריד את מה שבעגלה</button>`
    : "";
}

// ---- קטלוג (המוצרים שלנו / ✓ נקנו / לשונית בחלון ההוספה) ----

// store — הקטלוג של הרשימה; ui — חיפוש וקבוצות; אחרי הוספה נקראת onAdded.
// בקטלוג של רשימה רגילה כל שורה היא כפתור והקבוצות פתוחות; ב"✓ נקנו" (אישי) נשאר כמו שהיה.
export function renderCatalog(el, { store, ui, onAdded }) {
  const personal = store === PERSONAL_STORE;
  // החלפת ה-innerHTML בכל הקלדה (סינון בזמן אמת) הייתה מאבדת את הפוקוס בלי השמירה הזו.
  const active = document.activeElement;
  const keep = active && el.contains(active) && active.classList.contains("shop-inv-search");
  const caret = keep ? [active.selectionStart, active.selectionEnd] : null;

  const all = state.inventory.filter((i) => i.storeType === store);
  const q = ui.query.trim().toLowerCase();
  const filtered = q ? all.filter((i) => i.name.toLowerCase().includes(q)) : all;

  const row = (inv) => (personal ? `
    <div class="subtask-item">
      <div style="flex:1">
        <div class="stx-name">${esc(inv.name)}</div>
        ${inv.category ? `<div class="stx-note">${esc(inv.category)}</div>` : ""}
        ${inv.link ? `<div class="pl-sub">${linkHtml(inv.link)}</div>` : ""}
      </div>
      <button type="button" class="btn-primary" data-inv-add="${esc(inv.id)}">+ הוסף לרשימה</button>
      <button type="button" class="icon-edit-btn" data-inv-del="${esc(inv.id)}" aria-label="מחיקה מהקטלוג">🗑</button>
    </div>` : `
    <div class="cat-item">
      <button type="button" class="cat-item-add" data-inv-add="${esc(inv.id)}" aria-label="הוספה לרשימה: ${esc(inv.name)}"><span class="cat-item-plus" aria-hidden="true">+</span><span class="stx-name">${esc(inv.name)}</span></button>
      <button type="button" class="icon-edit-btn" data-inv-del="${esc(inv.id)}" aria-label="מחיקה מהקטלוג">🗑</button>
    </div>`);

  let results;
  if (!all.length) {
    results = personal
      ? `<div class="log-empty">אין עדיין פריטים ב"נקנו" — פריטים שסומנו "קניתי" יגיעו לכאן</div>`
      : `<div class="log-empty">אין עדיין מוצרים ב"${esc(STORE_LABEL[store])}" — מה ש"קניתם" יגיע לכאן אוטומטית</div>`;
  } else if (!filtered.length) {
    results = `<div class="log-empty">אין התאמות ל"${esc(ui.query)}"</div>`;
  } else {
    results = groupFor(filtered, store)
      .map(({ category, items }) => {
        const key = `${store}|${category}`;
        const open = q ? true : personal ? ui.toggled.has(key) : !ui.toggled.has(key);
        return `
          <div class="cat-accordion">
            <button type="button" class="cat-accordion-head ${open ? "open" : ""}" data-inv-cat="${esc(key)}" aria-expanded="${open}">
              <span class="cat-arrow">▸</span><span class="cat-name">${esc(category)}</span><span class="cat-count">${items.length}</span>
            </button>
            <div class="cat-accordion-body ${open ? "open" : ""}"><div class="subtask-list">${items.map(row).join("")}</div></div>
          </div>`;
      })
      .join("");
  }

  el.innerHTML = `
    <div class="shop-inv-search-wrap">
      <input type="search" class="shop-inv-search" placeholder="${personal ? "🔎 חיפוש בנקנו…" : "🔎 חיפוש במוצרים שלנו…"}" aria-label="חיפוש" value="${esc(ui.query)}">
    </div>${results}`;

  const again = () => renderCatalog(el, { store, ui, onAdded });
  const search = el.querySelector(".shop-inv-search");
  search.addEventListener("input", () => { ui.query = search.value; again(); });
  if (caret) {
    search.focus();
    try { search.setSelectionRange(...caret); } catch (_) {}
  }
  el.querySelectorAll("[data-inv-add]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const inv = state.inventory.find((i) => i.id === btn.dataset.invAdd);
      if (!inv) return;
      await addFromCatalog(inv);
      if (onAdded) onAdded();
    })
  );
  el.querySelectorAll("[data-inv-del]").forEach((btn) =>
    btn.addEventListener("click", () => { remove("inventoryItem", btn.dataset.invDel); again(); })
  );
  el.querySelectorAll("[data-inv-cat]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const key = btn.dataset.invCat;
      if (ui.toggled.has(key)) ui.toggled.delete(key);
      else ui.toggled.add(key);
      again();
    })
  );
}

// ---- לקנות בעתיד (הרשימה האישית) ----

// שורת פריט אישי: בלי כמות/סטטוס; מחיר, תאריך והערות מאחורי "⋯".
function personalRow(s) {
  const open = openDetails.has(s.id);
  const sub = [linkHtml(s.link), personalScope === "all" ? esc(ownerOf(s)) : ""].filter(Boolean).join(" · ");
  return `
        <tr class="row-click" data-shop-id="${esc(s.id)}" tabindex="0">
          <td class="pl-name-cell">${esc(s.name)}${sub ? `<div class="pl-sub">${sub}</div>` : ""}</td>
          <td class="pl-actions-td"><div class="shop-actions-cell">
            <button type="button" class="icon-edit-btn shop-detail-toggle ${open ? "open" : ""}" data-detail="${esc(s.id)}" aria-label="פרטים נוספים">⋯</button>
            <button type="button" class="btn-bought" data-buy="${esc(s.id)}">✓ קניתי</button>
          </div></td>
        </tr>
        <tr class="shop-detail-row ${open ? "open" : ""}">
          <td colspan="2">
            <div class="shop-detail-grid">
              <label class="shop-detail-field">
                <span>תווית</span>
                <input type="text" class="inline-cat-input" list="shopCategoryDatalist" data-cat-shop="${esc(s.id)}" value="${esc(s.category || "")}" placeholder="תווית">
              </label>
              <div class="shop-detail-field"><span>מחיר</span><span>${esc(formatPrice(s))}</span></div>
              <div class="shop-detail-field"><span>נוסף בתאריך</span><span>${formatAddedAt(s.addedAt)}</span></div>
              <div class="shop-detail-field"><span>הערות</span><span>${esc(s.notes || "—")}</span></div>
            </div>
          </td>
        </tr>`;
}

function renderFuturePanel() {
  const tabs = $("shopViewTabs");
  tabs.innerHTML = `
    <button type="button" class="store-tab ${personalTab === "list" ? "active" : ""}" data-pl-tab="list">🛒 רשימה</button>
    <button type="button" class="store-tab ${personalTab === "bought" ? "active" : ""}" data-pl-tab="bought">✓ נקנו</button>`;

  const filter = $("shopOwnerFilter");
  filter.hidden = personalTab !== "list";
  filter.innerHTML = filter.hidden ? "" : `
    <div class="store-tabs">
      <button type="button" class="store-tab ${personalScope === "mine" ? "active" : ""}" data-pl-scope="mine">שלי</button>
      <button type="button" class="store-tab ${personalScope === "all" ? "active" : ""}" data-pl-scope="all">הכול</button>
    </div>
    <p class="pl-scope-note">סינון תצוגה בלבד, לא פרטיות: מי שיש לו גישה לנתוני המשפחה רואה הכול.</p>`;

  $("shopListSection").hidden = personalTab !== "list";
  $("shopInventorySection").hidden = personalTab !== "bought";
  if (personalTab === "bought") {
    $("shopTable").innerHTML = "";
    renderCatalog($("shopInventoryBody"), { store: PERSONAL_STORE, ui: boughtUi });
    return;
  }
  $("shopInventoryBody").innerHTML = "";

  const list = personalList();
  const rows = list.length
    ? groupFor(list, PERSONAL_STORE)
        .map(({ category, items }) => {
          const open = personalOpenCats.has(category);
          return `
        <tr class="cat-header-row ${open ? "open" : ""}" data-pl-cat="${esc(category)}" tabindex="0">
          <td colspan="2"><span class="cat-arrow">▸</span> <span class="cat-name">${esc(category)}</span> <span class="cat-count">${items.length}</span></td>
        </tr>` + (open ? items.map(personalRow).join("") : "");
        })
        .join("")
    : `<tr class="empty-row"><td colspan="2">${personalScope === "mine" ? "אין פריטים שלך ברשימה האישית" : "הרשימה האישית ריקה"}</td></tr>`;
  $("shopTable").innerHTML = `<thead><tr><th>פריט</th><th></th></tr></thead><tbody>${rows}</tbody>`;
}

// ---- רינדור ----

function fillDatalists() {
  const used = [...new Set(state.shopping.filter((s) => !isPersonal(s)).map((s) => s.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
  const fill = (id, cats) => {
    const dl = $(id);
    if (dl) dl.innerHTML = cats.map((c) => `<option value="${esc(c)}">`).join("");
  };
  fill("shopCategoryDatalist", view === "future" ? labelSuggestions(state.shopping, state.inventory) : used);
  fill("shopSuperCategoryDatalist", supermarketSuggestions(used));
}

function renderHead() {
  $("shopTitle").textContent = TITLES[view];
  const extra = $("shopHeadExtra");
  if (view === "hub") {
    // כפתור מוסתר למי שאינו לירן: נוחות בלבד. ההגנה על הנתונים היא firestore.rules.
    extra.innerHTML = canSeeMarket() ? `<button type="button" class="icon-edit-btn" data-go-view="settings">⚙️ הגדרות קניות</button>` : "";
  } else if (view === "list") {
    extra.innerHTML = `
      <div class="segmented" role="group" aria-label="מצב הרשימה">
        <button type="button" data-mode="edit" aria-pressed="${mode === "edit"}">עריכה</button>
        <button type="button" data-mode="store" aria-pressed="${mode === "store"}">בחנות</button>
      </div>`;
  } else {
    extra.innerHTML = "";
  }
}

// ההגדרות הכלליות: שורה שמפנה לאזור הקניות (למי שיש לו שם מה לעשות).
function renderSettingsPointer() {
  const el = $("shopSettingsPointer");
  if (el) el.hidden = !canSeeMarket();
}

let rendering = false; // החלפת DOM מפעילה blur על שדה בעריכה; לא לשמור בגלל זה

export function renderShopping() {
  if (!$("screen-shopping")) return;
  renderSettingsPointer();
  if (view === "settings" && !canSeeMarket()) view = "hub";
  rendering = true;
  try {
    fillDatalists();
    renderHead();
    document.querySelectorAll("[data-shop-panel]").forEach((p) => { p.hidden = p.dataset.shopPanel !== view; });
    // תוכן של תת-מסך לא פעיל מנוקה, כדי שלא יישארו כפתורים ומזהים כפולים ברקע.
    if (view !== "hub") $("shopHub").innerHTML = "";
    if (view !== "list") ["shopStoreSeg", "shopSubtotal", "shopList", "shopFinish"].forEach((id) => { $(id).innerHTML = ""; });
    if (view !== "products") ["shopProductsSeg", "shopProductsBody"].forEach((id) => { $(id).innerHTML = ""; });
    if (view !== "future") ["shopTable", "shopInventoryBody"].forEach((id) => { $(id).innerHTML = ""; });

    if (view === "hub") renderHubPanel($("shopHub"));
    else if (view === "list") renderListPanel();
    else if (view === "products") {
      renderStoreSeg($("shopProductsSeg"), listStore, catalogCount);
      renderCatalog($("shopProductsBody"), { store: listStore, ui: productsUi });
    } else if (view === "future") renderFuturePanel();

    const input = document.querySelector("[data-qty-input]");
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  } finally {
    rendering = false;
  }
}

// ---- חיווט (פעם אחת; האירועים מואצלים מהמסך) ----

const findItem = (id) => state.shopping.find((x) => x.id === id);

function saveQtyEdit() {
  if (!qtyEdit) return;
  const { id, value } = qtyEdit;
  qtyEdit = null;
  const s = findItem(id);
  const qty = value.trim();
  if (s && qty !== (s.qty || "")) upsert("shopping", { ...s, qty });
  else renderShopping();
}

function toggle(set, key) {
  if (set.has(key)) set.delete(key);
  else set.add(key);
  renderShopping();
}

const toggleInCart = (id) => {
  const s = findItem(id);
  if (s) upsert("shopping", { ...s, status: inCart(s) ? MISSING : IN_CART });
};

function onClick(e) {
  const hit = (attr) => e.target.closest(`[${attr}]`);
  let el;
  if ((el = hit("data-go-list"))) return showShopView("list");
  if ((el = hit("data-go-store"))) return showShopView("list", { store: el.dataset.goStore });
  if ((el = hit("data-go-shopping"))) return showShopView("list", { startMode: "store" });
  if ((el = hit("data-go-view"))) return showShopView(el.dataset.goView);
  if ((el = hit("data-add"))) return openAddDialog();
  if ((el = hit("data-queue"))) return openPriceQueue();
  if ((el = hit("data-seg-store"))) { listStore = el.dataset.segStore; qtyEdit = null; return renderShopping(); }
  if ((el = hit("data-mode"))) { mode = el.dataset.mode; qtyEdit = null; return renderShopping(); }
  if ((el = hit("data-pl-tab"))) { personalTab = el.dataset.plTab; return renderShopping(); }
  if ((el = hit("data-pl-scope"))) { personalScope = el.dataset.plScope; return renderShopping(); }
  if ((el = hit("data-pl-cat"))) return toggle(personalOpenCats, el.dataset.plCat);
  if ((el = hit("data-cat"))) return toggle(closedCats, el.dataset.cat);
  if ((el = hit("data-finish"))) return openFinishConfirm(listStore);
  if ((el = hit("data-step"))) {
    const s = findItem(el.dataset.stepId);
    const qty = s && stepQty(s.qty, s.weighted, Number(el.dataset.step));
    if (qty != null) upsert("shopping", { ...s, qty });
    return;
  }
  if ((el = hit("data-qty-edit"))) {
    const s = findItem(el.dataset.qtyEdit);
    if (s) { qtyEdit = { id: s.id, value: s.qty || "" }; renderShopping(); }
    return;
  }
  if ((el = hit("data-pick"))) return openPriceChoice(el.dataset.pick);
  if ((el = hit("data-price"))) return openPriceInfo(el.dataset.price);
  if ((el = hit("data-detail"))) return toggle(openDetails, el.dataset.detail);
  if ((el = hit("data-buy"))) {
    const s = findItem(el.dataset.buy);
    if (s) markShoppingItemBought(s);
    return;
  }
  // לחיצה על השורה עצמה: בחנות — לעגלה וחזרה; אחרת פתיחת הפריט.
  const storeRowEl = e.target.closest(".sl-store");
  if (storeRowEl) { if (!e.target.closest("a")) toggleInCart(storeRowEl.dataset.id); return; }
  if (e.target.closest("input,select,textarea,button,a,label,.sl-detail")) return;
  const row = e.target.closest(".sl-edit, #shopTable tr.row-click");
  if (row) openItemForm("shopping", row.dataset.id || row.dataset.shopId);
}

function onKeydown(e) {
  if (e.target.matches("[data-qty-input]")) {
    if (e.key === "Enter") { e.preventDefault(); saveQtyEdit(); }
    if (e.key === "Escape") { qtyEdit = null; renderShopping(); }
    return;
  }
  if (e.target.matches("[data-pl-cat]") && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    toggle(personalOpenCats, e.target.dataset.plCat);
    return;
  }
  if (e.key === "Enter" && e.target.matches(".sl-edit, #shopTable tr.row-click")) {
    openItemForm("shopping", e.target.dataset.id || e.target.dataset.shopId);
  }
}

export function wireShopping() {
  const screen = $("screen-shopping");
  screen.addEventListener("click", onClick);
  screen.addEventListener("keydown", onKeydown);
  screen.addEventListener("input", (e) => {
    if (qtyEdit && e.target.matches("[data-qty-input]")) qtyEdit.value = e.target.value;
  });
  screen.addEventListener("focusout", (e) => {
    if (!rendering && e.target.matches("[data-qty-input]")) saveQtyEdit();
  });
  screen.addEventListener("change", (e) => {
    const inp = e.target.closest("input[data-cat-shop]");
    const s = inp && findItem(inp.dataset.catShop);
    if (s) upsert("shopping", { ...s, category: inp.value.trim() || null });
  });
  $("shopBackBtn").addEventListener("click", () => (view === "hub" ? showScreen("hub") : showShopView("hub")));
  $("goShopSettings").addEventListener("click", () => { showScreen("shopping"); showShopView("settings"); });
}
