// Family OS — פונקציות render. קוראות מ-state, לא משנות אותו.
// מבוסס family_hub_dashboard.html.

import { state, upsert, remove } from "./state.js";
import {
  CATEGORY_COLOR, PEOPLE, STATUS_LABEL, STATUS_CLASS, TYPE_META, SHOP_STORE_TYPES, DAY_NAMES,
  formatDateDisplay, todayStr, esc, isTaskSnoozed, isTaskUrgent, compareTasks,
} from "./constants.js";
import { myName, taskRowHtml, doneTaskRowHtml, wireTaskRows, pruneTaskWaiting, resetTaskWaiting, setTaskRowRerender } from "./task-row.js";
import { deviceLabel } from "./cloud.js";
import { currentUser } from "./auth.js";
import {
  PERSONAL_STORE, PERSONAL_TAB_LABEL, NO_LABEL, isPersonal, personalDefaults, ownerOf,
  linkHtml, formatPrice, formatAddedAt, labelSuggestions,
} from "./personal-list.js";
import { toast as showToast } from "./toast.js";
import {
  openItemForm, openTaskDetail, openUpdateForm, openFinanceForm,
  openProjectDetail, refreshProjectDetailIfOpen, openCalendarSettingsForm, markShoppingItemBought, openCatalogImport,
  openPriceChoice, resetPriceChoice,
} from "./forms.js";
import {
  SUPERMARKET, compareSupermarketCategories, supermarketSuggestions, findActiveDuplicate, guessCategory,
} from "./shop-text.js";
import {
  readSettings as readPriceSettings, lineTotal, cartSummary, needsChoice, priceSource, priceCarry,
} from "./shop-prices.js";
import { renderPriceSettings } from "./price-settings.js";
import { showScreen } from "./nav.js";
import {
  isConnected as calIsConnected, getEvents as calGetEvents, getLastFetchedAt as calGetLastFetchedAt, getEventType, CALENDAR_TYPES,
  getLastError as calGetLastError, connectCalendar, fetchEvents as calFetchEvents, disconnectCalendar,
} from "./calendar.js";
import { getMarketSheetId as driveGetMarketSheetId, getMarketSheetName as driveGetMarketSheetName, pickSheet as drivePickSheet } from "./drive.js";
import { getFolderId as driveGetFolderId, getFolderName as driveGetFolderName, getLastError as driveGetLastError, pickFolder as drivePickFolder } from "./drive.js";
import { canSeeMarket, renderMarket, refreshMarket, clearMarketData, setMarketRerender } from "./market.js";
import { canSeePension, renderPension, refreshPension, clearPensionData, setPensionRerender } from "./pension.js";
import { canSeeBudget, renderBudget, refreshBudget, clearBudgetData, setBudgetRerender } from "./finance.js";
import { getBudgetSheetId as driveGetBudgetSheetId, getBudgetSheetName as driveGetBudgetSheetName, pickBudgetSheet as drivePickBudgetSheet, getBudgetDashboardUrl as driveGetBudgetUrl, setBudgetDashboardUrl as driveSetBudgetUrl } from "./drive.js";
import { getPensionSheetId as driveGetPensionSheetId, getPensionSheetName as driveGetPensionSheetName, pickPensionSheet as drivePickPensionSheet } from "./drive.js";
import { isPushSupported, isPushGranted, getPushError as pushGetError, enablePush } from "./push.js";
import { renderHub, renderHomeMetrics, renderTasksCard, setHomeHandlers } from "./home.js";
export { renderHub };

let activeCategoryFilter = "";
export function setCategoryFilter(v) { activeCategoryFilter = v; }
export function getCategoryFilter() { return activeCategoryFilter; }

function byCat(list) {
  return activeCategoryFilter ? list.filter((x) => x.category === activeCategoryFilter) : list;
}

// ---- חישובים ----

export function projectProgress(p) {
  const linked = state.tasks.filter((t) => t.projectId === p.id);
  const done = linked.filter((t) => t.status === "done").length;
  const pct = linked.length ? Math.round((100 * done) / linked.length) : 0;
  return { total: linked.length, done, pct };
}

export function subtaskProgress(t) {
  const subs = t.subtasks || [];
  return { total: subs.length, done: subs.filter((s) => s.done).length };
}

export function todaysCompletion(routineId) {
  const today = todayStr();
  return state.routineCompletions.find((c) => c.routineId === routineId && c.date === today);
}

// ---- KPIs ----

// ---- Projects ----

export function renderProjects() {
  const list = byCat(state.projects);
  const el = document.getElementById("projectsCards");
  el.innerHTML =
    list
      .map((p) => {
        const prog = projectProgress(p);
        return `
      <div class="card row-click" data-open-project="${esc(p.id)}" style="border-color:${CATEGORY_COLOR[p.category] || "var(--neutral)"}">
        <div class="top-row">
          <h3>${esc(p.name)}</h3>
          <span class="badge status-pill ${STATUS_CLASS[p.status]}">${STATUS_LABEL[p.status]}</span>
        </div>
        <div class="meta">
          <span>👤 ${esc(p.owner)}</span>
          <span>📁 ${esc(p.category)}</span>
          <span>🎯 עדיפות: ${esc(p.priority)}</span>
          ${p.target ? `<span>📅 יעד: ${formatDateDisplay(p.target)}</span>` : ""}
          ${p.budget != null && p.budget !== "" ? `<span>💰 תקציב: ${esc(p.budget)}</span>` : ""}
        </div>
        <div class="progress-row">
          <div class="progress-track"><div class="progress-fill" style="width:${prog.pct}%"></div></div>
          <span class="progress-label">${prog.done}/${prog.total} משימות הושלמו · ${prog.pct}%</span>
        </div>
        <div class="card-chevron">פתיחת פרויקט ›</div>
      </div>`;
      })
      .join("") + `<div class="card add-row" id="addProjectCard">+ פרויקט חדש</div>`;

  el.querySelectorAll("[data-open-project]").forEach((card) =>
    card.addEventListener("click", () => openProjectDetail(card.dataset.openProject))
  );
  const addCard = document.getElementById("addProjectCard");
  if (addCard) addCard.addEventListener("click", () => openItemForm("project"));
}

// ---- Tasks ----

let taskSearchQuery = "";
export function setTaskSearchQuery(q) { taskSearchQuery = q; }
export function getTaskSearchQuery() { return taskSearchQuery; }

function filteredTasksList() {
  let list = byCat(state.tasks);
  const q = taskSearchQuery.trim().toLowerCase();
  if (q) list = list.filter((t) => t.name.toLowerCase().includes(q));
  return list;
}

// קבוצות accordion: ברירת מחדל פתוחות רק קבוצות עם משימה דחופה (והראשונה); לחיצה גוברת. מתאפס בכל כניסה למסך.
let taskGroupOpen = new Map();
export function resetTaskGroupState() {
  taskGroupOpen = new Map();
  resetTaskWaiting();
  renderTasks(); // המסך עמד ברקע (hidden) — חייבים לרנדר כדי שהאיפוס ייראה
}

function renderTasksDashboard() {
  const dash = document.getElementById("tasksDashboard");
  if (!dash) return;
  const today = todayStr();
  // "פתוחות" לא כוללת משימות ממתינות שתאריך הבדיקה שלהן עוד לא הגיע (שקטות); הן מוצגות כמונה נפרד.
  const notDone = state.tasks.filter((t) => t.status !== "done");
  const snoozed = notDone.filter((t) => isTaskSnoozed(t, today));
  const open = notDone.filter((t) => !isTaskSnoozed(t, today));
  const urgent = open.filter((t) => isTaskUrgent(t, today));
  dash.innerHTML = `
    <div class="tasks-counter">
      <span class="tc-num">${open.length}</span>
      <span class="tc-lbl">משימות פתוחות</span>
      ${urgent.length ? `<span class="pill pill-bad">${urgent.length} דחופות</span>` : ""}
      ${snoozed.length ? `<span class="pill">⏳ ${snoozed.length} ממתינות</span>` : ""}
    </div>`;
}

function taskGroupHtml(g, isOpen) {
  const color = g.kind === "category" ? CATEGORY_COLOR[g.label] : null;
  return `
    <div class="cat-accordion tg" data-tg-wrap="${esc(g.key)}">
      <button type="button" class="cat-accordion-head ${isOpen ? "open" : ""}" data-tg="${esc(g.key)}" aria-expanded="${isOpen}" ${color ? `style="border-inline-start:3px solid ${color}"` : ""}>
        <span class="cat-arrow">▸</span>
        <span class="cat-name">${esc(g.label)}</span>
        <span class="cat-count">${g.items.length}</span>
      </button>
      <div class="cat-accordion-body tg-body ${isOpen ? "open" : ""}">
        <ul class="h-tasks">${g.rows}</ul>
      </div>
    </div>`;
}

// מסך המשימות המלא: פתוחות מקובצות לפי פרויקט (אם מקושרת) או תחום; בתוך קבוצה — הדירוג המשותף (constants.js compareTasks);
// קבוצות ממוינות לפי המשימה הדחופה ביותר שבהן. "✓ הושלמו" מקופלת בתחתית.
export function renderTasks() {
  renderTasksDashboard();
  const el = document.getElementById("tasksList");
  if (!el) return;
  const today = todayStr();
  const me = myName();
  const searching = !!taskSearchQuery.trim();
  const list = filteredTasksList();
  const open = list.filter((t) => t.status !== "done").sort((a, b) => compareTasks(a, b, { today, me }));
  const done = list.filter((t) => t.status === "done");
  pruneTaskWaiting();

  const groups = new Map();
  open.forEach((t) => {
    const p = t.projectId ? state.projects.find((x) => x.id === t.projectId) : null;
    const key = p ? `p:${p.id}` : `c:${t.category || ""}`;
    if (!groups.has(key)) groups.set(key, { key, kind: p ? "project" : "category", label: p ? `📁 ${p.name}` : t.category || "ללא תחום", items: [] });
    groups.get(key).items.push({ t, p });
  });

  const html = [...groups.values()].map((g, i) => {
    g.rows = g.items.map(({ t, p }) => taskRowHtml(t, { full: true, group: g.kind, project: p })).join("");
    const isOpen = taskGroupOpen.has(g.key) ? taskGroupOpen.get(g.key) : searching || i === 0 || g.items.some(({ t }) => isTaskUrgent(t, today));
    return taskGroupHtml(g, isOpen);
  });
  if (done.length) {
    const isOpen = taskGroupOpen.has("done") ? taskGroupOpen.get("done") : searching;
    html.push(taskGroupHtml({ key: "done", kind: "done", label: "✓ הושלמו", items: done, rows: done.map(doneTaskRowHtml).join("") }, isOpen).replace("cat-accordion tg", "cat-accordion tg tg-done"));
  }

  el.innerHTML = html.length
    ? html.join("")
    : `<div class="log-empty">${searching ? "לא נמצאו משימות תואמות לחיפוש" : `אין משימות${activeCategoryFilter ? " בתחום הזה" : ""} — הוסיפו אחת עם הכפתור למעלה`}</div>`;

  el.querySelectorAll("[data-tg]").forEach((head) =>
    head.addEventListener("click", () => {
      const next = !head.classList.contains("open");
      taskGroupOpen.set(head.dataset.tg, next);
      head.classList.toggle("open", next);
      head.setAttribute("aria-expanded", String(next));
      head.nextElementSibling.classList.toggle("open", next);
    })
  );
  wireTaskRows(el);
}

// ---- Routines ----

export function renderRoutines(onToggle) {
  const list = byCat(state.routines);
  const today = todayStr();
  const histDates = [-2, -1, 0].map((n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return todayStr(d);
  });
  const dateLabel = (d) => (d === today ? "היום" : formatDateDisplay(d));

  document.getElementById("routinesGrid").innerHTML = list.length
    ? list
        .map((r) => {
          const c = todaysCompletion(r.id);
          const isDone = !!(c && c.done);
          const historyDots = histDates
            .map((d) => {
              const rec = state.routineCompletions.find((x) => x.routineId === r.id && x.date === d);
              const cls = rec ? (rec.done ? "done" : "missed") : "";
              return `<span class="hist-dot ${cls}" title="${dateLabel(d)}${rec ? (rec.done ? " · בוצע" : " · לא בוצע") : " · אין נתון"}"></span>`;
            })
            .join("");
          return `
        <div class="routine-card" style="border-color:${CATEGORY_COLOR[r.category] || "var(--neutral)"}">
          <div class="routine-top">
            <div>
              <h3>${esc(r.name)}${r.active ? "" : ' <span class="progress-text">(לא פעילה)</span>'}</h3>
              <div class="meta" style="margin-top:4px"><span>👤 ${esc(r.assignee)}</span><span>📁 ${esc(r.category)}</span></div>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <button class="icon-edit-btn" data-edit-routine="${esc(r.id)}" aria-label="עריכה">✏️</button>
              <button class="routine-toggle ${isDone ? "done" : "pending"}" data-routine-id="${esc(r.id)}">
                ${isDone ? "✓ בוצע היום" : "סמן כבוצע"}
              </button>
            </div>
          </div>
          ${r.notes ? `<div class="log-empty" style="font-style:normal">${esc(r.notes)}</div>` : ""}
          <div class="routine-history"><span class="hist-lbl">3 ימים אחרונים:</span>${historyDots}</div>
        </div>`;
        })
        .join("")
    : `<div class="log-empty">אין שגרות${activeCategoryFilter ? " בתחום הזה" : ""} — הוסיפו אחת עם הכפתור למעלה</div>`;

  document.querySelectorAll(".routine-toggle").forEach((btn) =>
    btn.addEventListener("click", () => onToggle(btn.dataset.routineId))
  );
  document.querySelectorAll("[data-edit-routine]").forEach((btn) =>
    btn.addEventListener("click", (e) => { e.stopPropagation(); openItemForm("routine", btn.dataset.editRoutine); })
  );
}

// ---- Shopping: שלוש רשימות נפרדות לפי סוג חנות ----

let activeStoreType = SHOP_STORE_TYPES[0];
export function setActiveStoreType(v) { activeStoreType = v; }
export function getActiveStoreType() { return activeStoreType; }

function itemStoreType(s) { return s.storeType || SHOP_STORE_TYPES[0]; }
// ב"סופר" יש רשימת הצעות וסדר קבוצות משלו (לפי המעבר בסופר, shop-text.js); בשאר הרשימות בלי שינוי.
export const categoryDatalistId = (s) => (itemStoreType(s) === SUPERMARKET ? "shopSuperCategoryDatalist" : "shopCategoryDatalist");
const groupFor = (items, personal) =>
  groupByCategory(items, personal ? NO_LABEL : undefined, activeStoreType === SUPERMARKET ? compareSupermarketCategories : undefined);

// תצוגה מסווגת לפי קטגוריה (Family_OS_Category_View_Brief.md) — כללי, לשימוש גם
// בקניות (כאן) וגם ברשימת אריזה בפרויקט (forms.js). קטגוריה היא טקסט חופשי, לא
// רשימה סגורה; פריטים בלי קטגוריה מקובצים תחת "ללא קטגוריה" בסוף, לא נעלמים.
const NO_CATEGORY = "ללא קטגוריה";
export function groupByCategory(items, emptyLabel = NO_CATEGORY, compare = (a, b) => a.localeCompare(b, "he")) {
  const groups = new Map();
  items.forEach((it) => {
    const key = (it.category || "").trim() || emptyLabel;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  });
  const keys = [...groups.keys()];
  const withCat = keys.filter((k) => k !== emptyLabel).sort(compare);
  const ordered = keys.includes(emptyLabel) ? [...withCat, emptyLabel] : withCat;
  return ordered.map((category) => ({ category, items: groups.get(category) }));
}

// "שלי / הכול" — סינון תצוגה בלבד, לא פרטיות: הנתונים נגישים לכל מי שיש לו גישה למשפחה ב-Firestore.
let personalScope = "mine"; // "mine" | "all"
function personalList() {
  const me = myName() || PEOPLE[0].name;
  return state.shopping.filter((s) => isPersonal(s) && (personalScope === "all" || ownerOf(s) === me));
}

function renderOwnerFilter() {
  const el = document.getElementById("shopOwnerFilter");
  if (!el) return;
  el.hidden = activeStoreType !== PERSONAL_STORE || activeShopView !== "list";
  if (el.hidden) { el.innerHTML = ""; return; }
  el.innerHTML = `
    <div class="store-tabs">
      <button class="store-tab ${personalScope === "mine" ? "active" : ""}" data-pl-scope="mine">שלי</button>
      <button class="store-tab ${personalScope === "all" ? "active" : ""}" data-pl-scope="all">הכול</button>
    </div>
    <p class="pl-scope-note">סינון תצוגה בלבד, לא פרטיות: מי שיש לו גישה לנתוני המשפחה רואה הכול.</p>`;
  el.querySelectorAll("[data-pl-scope]").forEach((btn) =>
    btn.addEventListener("click", () => { personalScope = btn.dataset.plScope; renderShopping(); })
  );
}

function renderStoreTabs() {
  const tabsEl = document.getElementById("storeTabs");
  if (!tabsEl) return;
  tabsEl.innerHTML = [...SHOP_STORE_TYPES, PERSONAL_STORE].map((st) => {
    const count = st === PERSONAL_STORE ? personalList().length : state.shopping.filter((s) => itemStoreType(s) === st).length;
    return `
      <button class="store-tab ${st === activeStoreType ? "active" : ""}" data-store-tab="${esc(st)}">
        ${esc(st === PERSONAL_STORE ? PERSONAL_TAB_LABEL : st)}${count ? `<span class="store-tab-count">${count}</span>` : ""}
      </button>`;
  }).join("");
  tabsEl.querySelectorAll("[data-store-tab]").forEach((btn) =>
    btn.addEventListener("click", () => { setActiveStoreType(btn.dataset.storeTab); renderShopping(); })
  );
}

// "רשימה" (הרשימה הפעילה, כמו היום) מול "מלאי" (קטלוג לתוספת מהירה, לאותו סוג
// חנות) — Family_OS_Shopping_Inventory_Brief.md. אין "זכירה" בין ביקורים; פשוט
// חוזר ל"רשימה" בכל כניסה מחדש למסך, כמו ה-accordion, דרך אותו מנגנון איפוס.
let activeShopView = "list"; // "list" | "inventory"

function renderShopViewTabs() {
  const el = document.getElementById("shopViewTabs");
  if (!el) return;
  el.innerHTML = `
    <button class="store-tab ${activeShopView === "list" ? "active" : ""}" data-shop-view="list">🛒 רשימה</button>
    <button class="store-tab ${activeShopView === "inventory" ? "active" : ""}" data-shop-view="inventory">${activeStoreType === PERSONAL_STORE ? "✓ נקנו" : "📦 מלאי"}</button>`;
  el.querySelectorAll("[data-shop-view]").forEach((btn) =>
    btn.addEventListener("click", () => { activeShopView = btn.dataset.shopView; renderShopping(); })
  );
}

function fmtMoney(n) {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? `₪${r}` : `₪${r.toFixed(2)}`;
}

function renderShopSubtotal(list) {
  const el = document.getElementById("shopSubtotal");
  if (!el) return;
  const cart = activeStoreType === SUPERMARKET && list.length > 0;
  el.classList.toggle("cart-total", cart); // ב"סופר" הסכום נעוץ בראש הרשימה
  if (!list.length) { el.innerHTML = ""; return; }
  if (cart) { el.innerHTML = cartHtml(list); return; }
  const withPrice = list.filter((s) => s.price != null);
  const total = withPrice.reduce((sum, s) => sum + (lineTotal(s) || 0), 0);
  el.innerHTML = `
    <span class="shop-subtotal-label">סך הכל לרשימה</span>
    <span class="shop-subtotal-value">${fmtMoney(total)}</span>
    ${withPrice.length < list.length ? `<span class="shop-subtotal-note">(${list.length - withPrice.length} בלי מחיר)</span>` : ""}`;
}

function cartHtml(list) {
  const c = cartSummary(list, readPriceSettings(state.shopPrices).chains);
  const notes = [
    c.approx ? `מחיר ל-${c.counted} מתוך ${c.count}` : "",
    c.pending ? `${c.pending} לבחירת מוצר` : "",
  ].filter(Boolean).join(" · ");
  return `
    <span class="shop-subtotal-label">סכום עגלה</span>
    <span class="shop-subtotal-value">${c.approx ? "~" : ""}${fmtMoney(c.total)}</span>
    ${notes ? `<span class="shop-subtotal-note">${notes}</span>` : ""}
    ${c.perChain.length ? `<span class="cart-chains">${c.perChain.map((x) => `${esc(x.chain)} ${fmtMoney(x.total)} (${x.count} פריטים)`).join(" · ")}</span>` : ""}`;
}

// קטגוריות פתוחות (accordion) — לא נשמר בין ביקורים, מתאפס בכל כניסה מחדש
// למסך הקניות (Family_OS_Category_View_Brief.md, חלק ב') — ראו nav.js.
let openShopCategories = new Set();
export function resetShopCategoryState() {
  openShopCategories = new Set();
  openShopDetails = new Set();
  activeShopView = "list"; // חזרה ל"רשימה" בכל כניסה מחדש למסך, כמו הקטגוריות
  shopInventoryQuery = "";
  openInvCategories = new Set();
  personalScope = "mine";
  renderShopping(); // המסך כבר עמד ברקע (hidden) — חייבים לרנדר מחדש כדי שהאיפוס ייראה בפועל
}

// שדות משניים (מחיר/הערות/קביעת-קטגוריה) מוסתרים כברירת מחדל כדי לצמצם עומס
// ויזואלי בזמן קנייה בפועל — נפתחים בלחיצה על "⋯" (Family_OS_Lists_UX_Brief.md).
// מצב פתוח/סגור פר-פריט, מתאפס בכל כניסה מחדש למסך כמו הקטגוריות.
let openShopDetails = new Set();

function shopRowHtml(s) {
  const lt = lineTotal(s);
  const proj = s.linkedProjectId ? state.projects.find((p) => p.id === s.linkedProjectId) : null;
  const isOpen = openShopDetails.has(s.id);
  const smart = itemStoreType(s) === SUPERMARKET;
  const pick = smart && needsChoice(s) ? `<button type="button" class="pick-tag" data-pick-price="${esc(s.id)}">בחר מוצר</button>` : "";
  const chains = readPriceSettings(state.shopPrices).chains;
  return `
        <tr class="row-click" data-shop-id="${esc(s.id)}" tabindex="0">
          <td>${esc(s.name)}${proj ? `<span class="related-badge" style="margin-inline-start:6px">🧩 ${esc(proj.name)}</span>` : ""}${pick}</td>
          <td>${esc(s.qty || "—")}</td>
          <td><span class="shop-pill shop-${esc(s.status)}">${esc(s.status)}</span></td>
          <td class="shop-actions-cell">
            <button type="button" class="icon-edit-btn shop-detail-toggle ${isOpen ? "open" : ""}" data-toggle-shop-detail="${esc(s.id)}" aria-label="פרטים נוספים">⋯</button>
            <button type="button" class="btn-bought" data-buy-shop="${esc(s.id)}">✓ קניתי</button>
          </td>
        </tr>
        <tr class="shop-detail-row ${isOpen ? "open" : ""}" data-shop-detail-for="${esc(s.id)}">
          <td colspan="4">
            <div class="shop-detail-grid">
              <label class="shop-detail-field">
                <span>קטגוריה</span>
                <input type="text" class="inline-cat-input" list="${categoryDatalistId(s)}" data-cat-shop="${esc(s.id)}" value="${esc(s.category || "")}" placeholder="קטגוריה">
              </label>
              <div class="shop-detail-field"><span>${s.weighted ? "מחיר לק״ג" : "מחיר"}</span><span>${s.price != null ? fmtMoney(s.price) : "—"}</span></div>
              <div class="shop-detail-field"><span>סה״כ</span><span>${lt != null ? fmtMoney(lt) : "—"}</span></div>
              ${smart ? `<div class="shop-detail-field"><span>מקור המחיר</span><span>${esc(priceSource(s, chains))}</span></div>` : ""}
              <div class="shop-detail-field"><span>הערות</span><span>${esc(s.notes || "—")}</span></div>
              ${smart && (s.barcode || s.priceNoMatch) ? `<div class="shop-detail-field"><span>מוצר</span><button type="button" class="icon-edit-btn" data-reset-price="${esc(s.id)}">בחירה מחדש</button></div>` : ""}
            </div>
          </td>
        </tr>`;
}

// שורת פריט אישי: בלי כמות/סטטוס; מחיר, תאריך והערות מאחורי "⋯". אותם data-attributes, אותו חיווט.
function personalRowHtml(s) {
  const isOpen = openShopDetails.has(s.id);
  const sub = [linkHtml(s.link), personalScope === "all" ? esc(ownerOf(s)) : ""].filter(Boolean).join(" · ");
  return `
        <tr class="row-click" data-shop-id="${esc(s.id)}" tabindex="0">
          <td class="pl-name-cell">${esc(s.name)}${sub ? `<div class="pl-sub">${sub}</div>` : ""}</td>
          <td class="pl-actions-td"><div class="shop-actions-cell">
            <button type="button" class="icon-edit-btn shop-detail-toggle ${isOpen ? "open" : ""}" data-toggle-shop-detail="${esc(s.id)}" aria-label="פרטים נוספים">⋯</button>
            <button type="button" class="btn-bought" data-buy-shop="${esc(s.id)}">✓ קניתי</button>
          </div></td>
        </tr>
        <tr class="shop-detail-row ${isOpen ? "open" : ""}" data-shop-detail-for="${esc(s.id)}">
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

// ---- "מלאי כללי" (Family_OS_Shopping_Inventory_Brief.md) — קטלוג לתוספת מהירה,
// נפרד לכל סוג חנות, ממוין א'-ב' (SORTERS.inventory ב-state.js). ----
function invRowHtml(inv) {
  return `
        <div class="subtask-item">
          <div style="flex:1">
            <div class="stx-name">${esc(inv.name)}</div>
            ${inv.category ? `<div class="stx-note">${esc(inv.category)}</div>` : ""}
            ${isPersonal(inv) && inv.link ? `<div class="pl-sub">${linkHtml(inv.link)}</div>` : ""}
          </div>
          <button type="button" class="btn-primary" data-inv-add="${esc(inv.id)}">+ הוסף לרשימה</button>
          <button class="icon-edit-btn" data-inv-del="${esc(inv.id)}" aria-label="מחיקה מהקטלוג">🗑</button>
        </div>`;
}

// חיפוש טקסט חופשי + קיבוץ-לפי-קטגוריה בקטלוג ה"מלאי" (Family_OS_Lists_UX_Brief.md,
// סעיף 3) — קשה לאתר פריט בקטלוג ארוך בלי זה. חיפוש פעיל פותח אוטומטית כל קבוצה
// שיש בה התאמה, כדי שהתוצאה תהיה גלויה בפועל גם דרך קבוצות מקופלות.
let shopInventoryQuery = "";
let openInvCategories = new Set();

function renderShopInventory() {
  const body = document.getElementById("shopInventoryBody");
  if (!body) return;

  // שימור פוקוס/מיקום סמן בתיבת החיפוש — הפונקציה הזו מחליפה את כל ה-innerHTML
  // בכל הקלדה (כדי לסנן בזמן אמת), מה שהיה הורס את הפוקוס בלי השמירה הזו.
  const activeEl = document.activeElement;
  const preserveSearch = activeEl && activeEl.id === "shopInvSearch";
  const selStart = preserveSearch ? activeEl.selectionStart : null;
  const selEnd = preserveSearch ? activeEl.selectionEnd : null;

  const all = state.inventory.filter((i) => i.storeType === activeStoreType);
  const q = shopInventoryQuery.trim().toLowerCase();
  const filtered = q ? all.filter((i) => i.name.toLowerCase().includes(q)) : all;

  const personal = activeStoreType === PERSONAL_STORE;
  const searchHtml = `<div class="shop-inv-search-wrap">
    <input type="text" id="shopInvSearch" class="shop-inv-search" placeholder="${personal ? "🔎 חיפוש בנקנו…" : "🔎 חיפוש במלאי…"}" value="${esc(shopInventoryQuery)}">
  </div>`;

  let resultsHtml;
  if (!all.length) {
    resultsHtml = personal
      ? `<div class="log-empty">אין עדיין פריטים ב"נקנו" — פריטים שסומנו "קניתי" יגיעו לכאן</div>`
      : `<div class="log-empty">אין עדיין פריטים במלאי הכללי של "${esc(activeStoreType)}" — פריטים ש"קניתם" יגיעו לכאן אוטומטית</div>`;
  } else if (q && !filtered.length) {
    resultsHtml = `<div class="log-empty">אין התאמות ל"${esc(shopInventoryQuery)}"</div>`;
  } else {
    resultsHtml = groupFor(filtered, personal)
      .map(({ category, items }) => {
        const isOpen = q ? true : openInvCategories.has(category);
        return `
          <div class="cat-accordion">
            <button type="button" class="cat-accordion-head ${isOpen ? "open" : ""}" data-inv-cat-toggle="${esc(category)}">
              <span class="cat-arrow">▸</span>
              <span class="cat-name">${esc(category)}</span>
              <span class="cat-count">${items.length}</span>
            </button>
            <div class="cat-accordion-body ${isOpen ? "open" : ""}">
              <div class="subtask-list">${items.map(invRowHtml).join("")}</div>
            </div>
          </div>`;
      })
      .join("");
  }

  body.innerHTML = searchHtml + resultsHtml;

  const searchInp = document.getElementById("shopInvSearch");
  if (searchInp) {
    searchInp.addEventListener("input", () => {
      shopInventoryQuery = searchInp.value;
      renderShopInventory();
    });
    if (preserveSearch) {
      searchInp.focus();
      try { searchInp.setSelectionRange(selStart, selEnd); } catch (_) {}
    }
  }

  body.querySelectorAll("[data-inv-add]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const inv = state.inventory.find((i) => i.id === btn.dataset.invAdd);
      if (!inv) return;
      const smart = inv.storeType === SUPERMARKET;
      const dup = smart && findActiveDuplicate(state.shopping, inv.name, SUPERMARKET);
      if (dup) { showToast(`${dup.name} כבר ברשימה`); return; }
      await upsert("shopping", {
        ...(isPersonal(inv) ? { ...personalDefaults(currentUser() && currentUser().email), link: inv.link || null, price: null, notes: null } : {}),
        name: inv.name, storeType: inv.storeType, category: inv.category || (smart ? guessCategory(inv.name) : null), qty: "1", status: "חסר", addedBy: deviceLabel(),
        ...(smart ? priceCarry(inv) : {}),
      });
      showToast(`נוסף לרשימה: ${inv.name}`);
    })
  );
  body.querySelectorAll("[data-inv-del]").forEach((btn) =>
    btn.addEventListener("click", () => remove("inventoryItem", btn.dataset.invDel))
  );
  body.querySelectorAll("[data-inv-cat-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const cat = btn.dataset.invCatToggle;
      if (openInvCategories.has(cat)) openInvCategories.delete(cat);
      else openInvCategories.add(cat);
      renderShopInventory();
    })
  );
}

export function renderShopping() {
  renderStoreTabs();
  renderShopViewTabs();
  renderOwnerFilter();
  const listSection = document.getElementById("shopListSection");
  const invSection = document.getElementById("shopInventorySection");
  if (listSection) listSection.hidden = activeShopView !== "list";
  if (invSection) invSection.hidden = activeShopView !== "inventory";

  if (activeShopView === "inventory") { renderShopInventory(); return; }

  const personal = activeStoreType === PERSONAL_STORE;
  const list = personal ? personalList() : state.shopping.filter((s) => itemStoreType(s) === activeStoreType);
  renderShopSubtotal(personal ? [] : list); // הרשימה האישית לא מסוכמת
  const cols = personal ? 2 : 4;
  const emptyText = personal
    ? (personalScope === "mine" ? "אין פריטים שלך ברשימה האישית" : "הרשימה האישית ריקה")
    : `הרשימה "${esc(activeStoreType)}" ריקה — הוסיפו פריט עם הכפתור למעלה`;
  const rows = list.length
    ? groupFor(list, personal)
        .map(({ category, items }) => {
          const isOpen = openShopCategories.has(category);
          const header = `
        <tr class="cat-header-row ${isOpen ? "open" : ""}" data-cat-toggle="${esc(category)}" tabindex="0">
          <td colspan="${cols}"><span class="cat-arrow">▸</span> <span class="cat-name">${esc(category)}</span> <span class="cat-count">${items.length}</span></td>
        </tr>`;
          return header + (isOpen ? items.map(personal ? personalRowHtml : shopRowHtml).join("") : "");
        })
        .join("")
    : `<tr class="empty-row"><td colspan="${cols}">${emptyText}</td></tr>`;

  document.getElementById("shopTable").innerHTML = `
    <thead><tr>${personal ? "<th>פריט</th><th></th>" : "<th>פריט</th><th>כמות</th><th>סטטוס</th><th></th>"}</tr></thead>
    <tbody>${rows}</tbody>`;

  const used = [...new Set(state.shopping.filter((s) => !isPersonal(s)).map((s) => s.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
  const fill = (id, cats) => {
    const dl = document.getElementById(id);
    if (dl) dl.innerHTML = cats.map((c) => `<option value="${esc(c)}">`).join("");
  };
  fill("shopCategoryDatalist", personal ? labelSuggestions(state.shopping, state.inventory) : used);
  fill("shopSuperCategoryDatalist", supermarketSuggestions(used));

  document.querySelectorAll("#shopTable tr.cat-header-row").forEach((row) => {
    const toggle = () => {
      const cat = row.dataset.catToggle;
      if (openShopCategories.has(cat)) openShopCategories.delete(cat);
      else openShopCategories.add(cat);
      renderShopping();
    };
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  });
  document.querySelectorAll("#shopTable tr.row-click").forEach((row) => {
    const open = () => openItemForm("shopping", row.dataset.shopId);
    row.addEventListener("click", (e) => { if (e.target.closest("input,select,textarea,button,a")) return; open(); });
    row.addEventListener("keydown", (e) => { if (e.target.closest("input,select,textarea,button,a")) return; if (e.key === "Enter") open(); });
  });
  document.querySelectorAll("#shopTable input[data-cat-shop]").forEach((inp) => {
    inp.addEventListener("change", async () => {
      const s = state.shopping.find((x) => x.id === inp.dataset.catShop);
      if (!s) return;
      await upsert("shopping", { ...s, category: inp.value.trim() || null });
    });
  });
  document.querySelectorAll("#shopTable [data-buy-shop]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = state.shopping.find((x) => x.id === btn.dataset.buyShop);
      if (s) markShoppingItemBought(s);
    });
  });
  document.querySelectorAll("#shopTable [data-pick-price]").forEach((btn) =>
    btn.addEventListener("click", (e) => { e.stopPropagation(); openPriceChoice(btn.dataset.pickPrice); }));
  document.querySelectorAll("#shopTable [data-reset-price]").forEach((btn) =>
    btn.addEventListener("click", (e) => { e.stopPropagation(); resetPriceChoice(btn.dataset.resetPrice); }));
  document.querySelectorAll("#shopTable [data-toggle-shop-detail]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.toggleShopDetail;
      if (openShopDetails.has(id)) openShopDetails.delete(id);
      else openShopDetails.add(id);
      renderShopping();
    });
  });
}

// ---- יומן (קריאה בלבד) ----

function fmtEventTime(ev) {
  if (ev.allDay) return "כל היום";
  const d = new Date(ev.start);
  if (isNaN(d)) return "";
  return d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}
function fmtDayLabel(dayIso) {
  const today = todayStr();
  if (dayIso === today) return "היום";
  const tmr = new Date();
  tmr.setDate(tmr.getDate() + 1);
  if (dayIso === todayStr(tmr)) return "מחר";
  const d = new Date(dayIso + "T00:00:00");
  return d.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" });
}

// שבעת התאריכים הקרובים (כולל היום), כל אחד עם ה-dayOfWeek שלו (כמו Date.getDay()) —
// כדי לדעת אילו בלוקים מהלוח השבועי הקבוע חלים על כל תאריך בפועל.
function weekDates() {
  const out = [];
  const now = new Date();
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    out.push({ iso: todayStr(d), dow: d.getDay() });
  }
  return out;
}

function calTypeTag(type) {
  const t = CALENDAR_TYPES.find((x) => x.key === type);
  return `<span class="cal-tag cal-${t ? t.key : "unknown"}">${esc(t ? t.label : "לא ידוע")}</span> `;
}

// תצוגת "השבוע" — מיזוג אירועי היומן האמיתיים עם בלוקי הלוח השבועי הפנימי, מקובץ
// לפי יום. בלוק פנימי מסומן בבירור (class + תג "פנימי") כדי שלא ייראה כמו אירוע Google.
function renderCalendarAgenda(container) {
  const groups = {};
  calGetEvents().forEach((ev) => {
    const day = (ev.start || "").slice(0, 10);
    if (!day) return;
    (groups[day] ||= []).push(ev);
  });

  const dayBlocks = weekDates()
    .map(({ iso, dow }) => {
      const realItems = (groups[iso] || []).map((ev) => ({
        time: fmtEventTime(ev), sortKey: (ev.start || "").slice(11, 16) || "00:00",
        title: ev.title, isBlock: false, type: getEventType(ev),
      }));
      const blockItems = state.weeklyBlocks
        .filter((b) => b.dayOfWeek === dow)
        .map((b) => ({
          time: [b.startTime, b.endTime].filter(Boolean).join("–") || "כל היום",
          sortKey: b.startTime || "00:00",
          title: b.title, leader: b.leader, isBlock: true,
        }));
      const items = [...realItems, ...blockItems].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
      return { iso, items };
    })
    .filter((d) => d.items.length);

  container.innerHTML = dayBlocks.length
    ? dayBlocks
        .map(
          ({ iso, items }) => `
      <div class="urgent-group">
        <div class="ug-head" style="border-color:var(--accent-cal)">${esc(fmtDayLabel(iso))}</div>
        ${items
          .map(
            (it) => `
          <div class="urgent-item ${it.isBlock ? "block-item" : ""}" style="cursor:default">
            <span class="ui-name">${it.isBlock ? "" : calTypeTag(it.type)}${esc(it.title)}${it.isBlock ? `<span class="block-badge">🏠 פנימי · ${esc(it.leader)}</span>` : ""}</span>
            <span class="ui-meta">${esc(it.time)}</span>
          </div>`
          )
          .join("")}
      </div>`
        )
        .join("")
    : `<div class="log-empty">אין אירועים או בלוקים בשבוע הקרוב</div>`;
}

// תצוגת ניהול — CRUD על בלוקי הלוח השבועי הפנימי (weeklyBlocks). לעולם לא נכתב ל-Google.
function renderCalendarManage(container) {
  const list = [...state.weeklyBlocks].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || String(a.startTime || "").localeCompare(String(b.startTime || ""))
  );
  const rows = list.length
    ? list
        .map(
          (b) => `
        <tr class="row-click" data-block-id="${esc(b.id)}" tabindex="0">
          <td>${esc(DAY_NAMES[b.dayOfWeek] ?? "—")}</td>
          <td>${esc([b.startTime, b.endTime].filter(Boolean).join("–") || "—")}</td>
          <td>${esc(b.title)}</td>
          <td>${esc(b.leader)}</td>
          <td>${esc(b.category || "—")}</td>
          <td class="chevron">›</td>
        </tr>`
        )
        .join("")
    : `<tr class="empty-row"><td colspan="6">אין עדיין בלוקים בלוח השבועי — הוסיפו אחד עם הכפתור למעלה</td></tr>`;

  container.innerHTML = `
    <div class="toolbar-row"><button class="btn-primary" id="addWeeklyBlockBtn">+ בלוק שבועי</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>יום</th><th>שעות</th><th>כותרת</th><th>מוביל</th><th>תחום</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="footer-note" style="margin-top:14px">בלוקים אלה פנימיים לאפליקציה בלבד — לעולם לא נכתבים ל-Google Calendar.</p>`;

  document.getElementById("addWeeklyBlockBtn").addEventListener("click", () => openItemForm("weeklyBlock"));
  container.querySelectorAll("tr.row-click").forEach((row) => {
    const open = () => openItemForm("weeklyBlock", row.dataset.blockId);
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
  });
}

let calendarSubView = "agenda"; // "agenda" | "manage"

export function renderCalendarScreen() {
  const body = document.getElementById("calendarBody");
  if (!body) return;
  const err = calGetLastError();

  if (!calIsConnected()) {
    body.innerHTML = `
      <div class="log-empty" style="margin-bottom:12px">
        עדיין לא מחובר. לאחר החיבור תוצג כאן תצוגת <b>קריאה בלבד</b> של היומן שלך —
        האפליקציה לא יוצרת, לא עורכת ולא מוחקת שום דבר ביומן. כרגע רק היומן של לירן;
        מורן תתחבר בנפרד בהמשך.
      </div>
      ${err ? `<div class="field-error" style="margin-bottom:10px">${esc(err)}</div>` : ""}
      <button class="btn-primary" id="calConnectBtn">חבר את יומן Google</button>`;
    document.getElementById("calConnectBtn").addEventListener("click", connectCalendar);
    return;
  }

  const last = calGetLastFetchedAt();
  body.innerHTML = `
    <div class="toolbar-row" style="justify-content:space-between;align-items:center">
      <span style="font-size:12px;color:var(--text-secondary)">
        ${last ? `עודכן ${last.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}` : "טרם נטען"}
      </span>
      <div style="display:flex;gap:6px">
        <button class="icon-edit-btn" id="calSettingsBtn">📋 יומנים</button>
        <button class="icon-edit-btn" id="calRefreshBtn">🔄 רענון</button>
        <button class="icon-edit-btn" id="calDisconnectBtn">התנתקות</button>
      </div>
    </div>
    ${err ? `<div class="field-error" style="margin-bottom:10px">${esc(err)}</div>` : ""}
    <div class="store-tabs">
      <button class="store-tab ${calendarSubView === "agenda" ? "active" : ""}" data-cal-tab="agenda">📅 השבוע</button>
      <button class="store-tab ${calendarSubView === "manage" ? "active" : ""}" data-cal-tab="manage">🗓️ ניהול הלוח</button>
    </div>
    <div id="calendarSubBody"></div>
    ${calendarSubView === "agenda" ? `<p class="footer-note" style="margin-top:14px">קריאה בלבד — לעריכה, פותחים את Google Calendar</p>` : ""}`;

  document.getElementById("calSettingsBtn").addEventListener("click", () => openCalendarSettingsForm());
  document.getElementById("calRefreshBtn").addEventListener("click", () => calFetchEvents());
  document.getElementById("calDisconnectBtn").addEventListener("click", () => disconnectCalendar());
  document.querySelectorAll("[data-cal-tab]").forEach((btn) =>
    btn.addEventListener("click", () => { calendarSubView = btn.dataset.calTab; renderCalendarScreen(); })
  );

  const sub = document.getElementById("calendarSubBody");
  if (calendarSubView === "manage") renderCalendarManage(sub);
  else renderCalendarAgenda(sub);
}

// ---- Finance (תצוגה מופשטת — לא טבלת נתונים גולמית) ----

// אזור הפיננסים: "מבט מהיר" (תמיד) + "📈 שוק ההון" (לירן בלבד — market.js). לכל משתמש אחר: בדיוק כמו קודם, בלי טאבים.
// "🛡️ פנסיה וביטוח" (pension.js) — אותו מנגנון ואותה הרשאת-צפייה (לירן בלבד), נתונים בזיכרון בלבד.
let financeSubView = "quick"; // "quick" | "market" | "pension" | "budget"
// הנתונים מוצגים גם באריחי מסך הבית; המסך המלא מרונדר רק כשהטאב שלו פתוח (לא כותבים תיק ל-DOM מוסתר).
setMarketRerender(() => { if (financeSubView === "market") renderMarket(); renderHomeMetrics(); });
setPensionRerender(() => { if (financeSubView === "pension") renderPension(); renderHomeMetrics(); });
setBudgetRerender(() => { if (financeSubView === "budget") renderBudget(); }); // תקציב לא מוצג בשום מקום אחר
setTaskRowRerender(() => { renderTasksCard(); renderTasks(); });
setHomeHandlers({ openFinanceTab, toggleRoutine: (id) => _onRoutineToggle(id) });

// כניסה לטאב בפיננסים מתוך אריח בבית.
export function openFinanceTab(tab) {
  showScreen("finance"); // מאפס את אזור הפיננסים
  financeSubView = tab;
  if (tab === "market") refreshMarket();
  else refreshPension();
  renderFinance();
}
export function resetFinanceView() {
  financeSubView = "quick";
  clearMarketData();
  clearPensionData();
  clearBudgetData();
  renderHomeMetrics(); // גם האריחים בבית לא מחזיקים ערכים אחרי שהנתונים נמחקו
  renderFinance();
}

function renderFinanceTabs() {
  const tabs = document.getElementById("financeTabs");
  const market = document.getElementById("marketBody");
  const pension = document.getElementById("pensionBody");
  const card = document.getElementById("financeCard");
  const budget = document.getElementById("budgetBody");
  if (!tabs || !market || !pension || !budget) return;
  const mk = canSeeMarket();
  if (!mk) { financeSubView = "quick"; clearMarketData(); clearPensionData(); clearBudgetData(); }
  tabs.hidden = !mk;
  tabs.innerHTML = mk
    ? `<button class="store-tab ${financeSubView === "quick" ? "active" : ""}" data-fin-tab="quick">מבט מהיר</button>
       <button class="store-tab ${financeSubView === "market" ? "active" : ""}" data-fin-tab="market">📈 שוק ההון</button>
       <button class="store-tab ${financeSubView === "pension" ? "active" : ""}" data-fin-tab="pension">🛡️ פנסיה וביטוח</button>
       <button class="store-tab ${financeSubView === "budget" ? "active" : ""}" data-fin-tab="budget">📊 תקציב</button>`
    : "";
  card.hidden = financeSubView !== "quick";
  market.hidden = financeSubView !== "market";
  pension.hidden = financeSubView !== "pension";
  budget.hidden = financeSubView !== "budget";
  tabs.querySelectorAll("[data-fin-tab]").forEach((b) =>
    b.addEventListener("click", () => {
      const to = b.dataset.finTab;
      if (to === financeSubView) return;
      financeSubView = to;
      // נתוני הטאב שעוזבים נמחקים מהזיכרון; בכניסה לטאב רענון מחדש (הקריאה מתחילה מלחיצה — חלון ההרשאה של Google לא נחסם)
      clearMarketData();
      clearPensionData();
      clearBudgetData();
      if (to === "market") refreshMarket();
      else if (to === "pension") refreshPension();
      else if (to === "budget") refreshBudget();
      renderFinance();
    })
  );
  if (mk && financeSubView === "market") renderMarket();
  if (mk && financeSubView === "pension") renderPension();
  if (mk && financeSubView === "budget") renderBudget();
}

export function renderFinance() {
  const el = document.getElementById("financeCard");
  if (!el) return;
  renderFinanceTabs();
  const f = state.finance || {};
  const decisions = Array.isArray(f.openDecisions) ? f.openDecisions.filter(Boolean) : [];
  const hasData = f.budgetFree != null || f.savingsGoalPct != null || decisions.length > 0;

  const budget = f.budgetFree != null ? `₪ ${Number(f.budgetFree).toLocaleString("he-IL")}` : "—";
  const goalPct = f.savingsGoalPct != null ? Math.max(0, Math.min(100, Number(f.savingsGoalPct))) : null;

  el.innerHTML = `
    <div class="fc-head">
      <h3>💰 תמונת פיננסים — מבט מהיר</h3>
      <button class="icon-edit-btn" id="editFinanceBtn">${hasData ? "✏️ עדכון" : "הגדרה"}</button>
    </div>
    ${
      hasData
        ? `<div class="finance-metrics">
            <div class="fc-metric"><div class="fc-k">תקציב פנוי החודש</div><div class="fc-v">${budget}</div></div>
            <div class="fc-metric">
              <div class="fc-k">התקדמות ליעד חיסכון</div>
              ${
                goalPct != null
                  ? `<div class="fc-v">${goalPct}%</div>
                     <div class="progress-track" style="margin-top:6px"><div class="progress-fill" style="width:${goalPct}%"></div></div>`
                  : `<div class="fc-v">—</div>`
              }
            </div>
            <div class="fc-metric"><div class="fc-k">החלטות שממתינות לשנינו</div><div class="fc-v">${decisions.length}</div></div>
          </div>
          ${
            decisions.length
              ? `<div class="fc-decisions"><div class="fc-k">החלטות פתוחות</div><ul>${decisions.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>`
              : ""
          }`
        : `<div class="log-empty" style="margin:0">עדיין לא הוגדר. כאן יופיעו 2–3 מדדים בלבד — תקציב פנוי, יעד חיסכון, והחלטות שדורשות את שניכם — בלי טבלאות.</div>`
    }`;

  document.getElementById("editFinanceBtn").addEventListener("click", openFinanceForm);
}

// ---- People ----

export function renderPeople() {
  document.getElementById("peopleGrid").innerHTML = PEOPLE.map(
    (p) => `
    <div class="person-card" style="border-color:${p.assignable ? "var(--accent-parent)" : "var(--accent-child)"}">
      <div class="person-avatar" style="background:${p.assignable ? "var(--accent-parent)" : "var(--accent-child)"}">${p.assignable ? "👤" : "👶"}</div>
      <div>
        <div class="person-name">${esc(p.name)}</div>
        <div class="person-role">${esc(p.role)}${p.assignable ? " · יכול/ה להיות אחראי/ת על משימות" : ' · מוזכר/ת כ"נוגע ל" במשימות'}</div>
      </div>
    </div>`
  ).join("");
}

// ---- Google Drive (הגדרות: בחירת תיקייה משפחתית ספציפית — קריאה בלבד) ----

let budgetUrlDraft = null; // טקסט שמוקלד ועוד לא נשמר — שורד רינדור מחדש

export function renderDriveSettings() {
  const el = document.getElementById("driveSettingsBody");
  if (!el) return;
  const focused = document.activeElement && document.activeElement.id === "budgetUrlInput" ? document.activeElement : null;
  const sel = focused ? [focused.selectionStart, focused.selectionEnd] : null;
  const folderId = driveGetFolderId();
  const folderName = driveGetFolderName();
  const err = driveGetLastError();

  el.innerHTML = `
    <div class="log-empty" style="margin-bottom:10px">
      תיקייה אחת ספציפית שממנה אפשר לצרף קבצים לפרויקטים — קריאה בלבד, האפליקציה
      לא יוצרת/עורכת/מוחקת כלום ב-Drive. כרגע רק חשבון לירן.
    </div>
    ${err ? `<div class="field-error" style="margin-bottom:10px">${esc(err)}</div>` : ""}
    <div class="toolbar-row" style="justify-content:space-between;align-items:center">
      <span style="font-size:13px">${folderId ? `📁 ${esc(folderName || folderId)}` : "עדיין לא נבחרה תיקייה"}</span>
      <button class="icon-edit-btn" id="drivePickFolderBtn">${folderId ? "שינוי תיקייה" : "בחירת תיקייה"}</button>
    </div>
    ${canSeeMarket() ? `
    <div class="toolbar-row" style="justify-content:space-between;align-items:center;margin-top:10px">
      <span style="font-size:13px">📈 גיליון מעקב מניות: ${driveGetMarketSheetId() ? esc(driveGetMarketSheetName() || "נבחר") : "עדיין לא נבחר"}</span>
      <button class="icon-edit-btn" id="marketPickSheetBtn">${driveGetMarketSheetId() ? "החלפת גיליון" : "בחירת גיליון"}</button>
    </div>
    <div class="toolbar-row" style="justify-content:space-between;align-items:center;margin-top:10px">
      <span style="font-size:13px">🛡️ גיליון מרשם קופות ופוליסות: ${driveGetPensionSheetId() ? esc(driveGetPensionSheetName() || "נבחר") : "עדיין לא נבחר"}</span>
      <button class="icon-edit-btn" id="pensionPickSheetBtn">${driveGetPensionSheetId() ? "החלפת גיליון" : "בחירת גיליון"}</button>
    </div>
    <div class="toolbar-row" style="justify-content:space-between;align-items:center;margin-top:10px">
      <span style="font-size:13px">📊 גיליון תקציב משפחתי: ${driveGetBudgetSheetId() ? esc(driveGetBudgetSheetName() || "נבחר") : "עדיין לא נבחר"}</span>
      <button class="icon-edit-btn" id="budgetPickSheetBtn">${driveGetBudgetSheetId() ? "החלפת גיליון" : "בחירת גיליון"}</button>
    </div>
    <form class="bd-url-form" id="budgetUrlForm">
      <label for="budgetUrlInput">כתובת הדשבורד המלא ${driveGetBudgetUrl() ? "(נשמרה)" : ""}</label>
      <input type="text" id="budgetUrlInput" dir="ltr" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(budgetUrlDraft ?? driveGetBudgetUrl() ?? "")}">
      <div class="bd-url-actions">
        <button type="submit" class="icon-edit-btn">שמירה</button>
        ${driveGetBudgetUrl() ? `<button type="button" class="icon-edit-btn" id="budgetUrlDelete">מחיקה</button>` : ""}
      </div>
      <div class="field-error" id="budgetUrlError" hidden></div>
    </form>` : ""}`;

  document.getElementById("drivePickFolderBtn").addEventListener("click", () => drivePickFolder());
  const mkBtn = document.getElementById("marketPickSheetBtn");
  if (mkBtn) mkBtn.addEventListener("click", () => drivePickSheet());
  const pnBtn = document.getElementById("pensionPickSheetBtn");
  if (pnBtn) pnBtn.addEventListener("click", () => drivePickPensionSheet());
  const bdBtn = document.getElementById("budgetPickSheetBtn");
  if (bdBtn) bdBtn.addEventListener("click", () => drivePickBudgetSheet());
  const urlForm = document.getElementById("budgetUrlForm");
  if (!urlForm) return;
  const input = document.getElementById("budgetUrlInput");
  input.addEventListener("input", () => { budgetUrlDraft = input.value; });
  urlForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const value = input.value.trim();
    budgetUrlDraft = null;
    if (await driveSetBudgetUrl(value)) showToast("כתובת הדשבורד נשמרה");
    else {
      budgetUrlDraft = value; // נשאר בשדה לתיקון
      const err = document.getElementById("budgetUrlError");
      err.textContent = "הכתובת לא נשמרה: צריך כתובת של Web App שמתחילה ב-https://script.google.com/macros/s/ ומסתיימת ב-/exec.";
      err.hidden = false;
    }
  });
  const del = document.getElementById("budgetUrlDelete");
  if (del) del.addEventListener("click", async () => { budgetUrlDraft = null; await driveSetBudgetUrl(null); showToast("כתובת הדשבורד נמחקה"); });
  if (sel) { input.focus(); input.setSelectionRange(sel[0], sel[1]); }
}

// ---- ייבוא שורות לקטלוג הסופר (הגדרות, ללירן בלבד) ----
function renderShopImportSettings() {
  const el = document.getElementById("shopImportSettings");
  if (!el) return;
  el.hidden = !canSeeMarket();
  el.innerHTML = el.hidden ? "" : `
    <h3 class="settings-sub" style="margin-top:20px">🛒 קניות</h3>
    <div class="toolbar-row" style="justify-content:space-between;align-items:center">
      <span style="font-size:13px">ייבוא לקטלוג הסופר</span>
      <button class="icon-edit-btn" id="shopImportBtn">ייבוא</button>
    </div>`;
  const btn = document.getElementById("shopImportBtn");
  if (btn) btn.addEventListener("click", openCatalogImport);
}

// ---- התראות Push (סבב 2, Family_OS_Notifications_Brief.md, מסלול ב') ----

export function renderPushSettings() {
  const el = document.getElementById("pushSettingsBody");
  if (!el) return;
  if (!isPushSupported()) {
    el.innerHTML = `<div class="log-empty" style="margin:0">הדפדפן הזה לא תומך בהתראות Push, או שהאפליקציה עדיין לא סיימה להיטען.</div>`;
    return;
  }
  const err = pushGetError();
  const granted = isPushGranted();

  el.innerHTML = `
    <div class="log-empty" style="margin-bottom:10px">
      התראת מערכת אמיתית גם כשהאפליקציה סגורה — אותם שלושה טריגרים כמו ההתראות
      הפנימיות (בלוק שבועי מתקרב, משימה עם יעד מתקרב, פריט קניות חדש). דורש חשבון
      Google מחובר; יש לאשר את הרשאת הדפדפן.
    </div>
    ${err ? `<div class="field-error" style="margin-bottom:10px">${esc(err)}</div>` : ""}
    <div class="toolbar-row" style="justify-content:space-between;align-items:center">
      <span style="font-size:13px">${granted ? "✓ הופעל במכשיר הזה" : "עדיין לא הופעל במכשיר הזה"}</span>
      <button class="icon-edit-btn" id="pushEnableBtn">${granted ? "רענון הרשמה" : "הפעלת התראות"}</button>
    </div>`;

  document.getElementById("pushEnableBtn").addEventListener("click", () => enablePush());
}

// ---- הכל ----

let _onRoutineToggle = () => {};
export function setRoutineToggleHandler(fn) { _onRoutineToggle = fn; }

export function renderAll() {
  renderHub();
  renderFinance();
  renderProjects();
  renderTasks();
  renderRoutines(_onRoutineToggle);
  renderShopping();
  renderPeople();
  renderDriveSettings();
  renderShopImportSettings();
  renderPriceSettings();
  renderPushSettings();
  renderCalendarScreen();
  refreshProjectDetailIfOpen();
}
