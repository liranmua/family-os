// Family OS — נקודת כניסה: רישום Service Worker, טעינת state, חיווט UI.

import { loadState, resetAll, upsert, state, setChangeHandler, setSyncHandler } from "./state.js";
import { CATEGORY_LIST, todayStr, splitBulkText } from "./constants.js";
import {
  renderAll, renderTasks, setCategoryFilter, getCategoryFilter, setTaskSearchQuery, setRoutineToggleHandler,
  getActiveStoreType, resetShopCategoryState, resetFinanceView,
} from "./render.js";
import { openItemForm, bulkAddShoppingItems, migrateLegacyInStockShoppingItems, quickAddTask, quickAddShoppingItem } from "./forms.js";
import { initNotifications, setToastHandler, checkAll as checkNotifications } from "./notifications.js";
import { toast } from "./toast.js";
import { deviceLabel, setAccessHandler, retryListeners } from "./cloud.js";
import { initAuth, signIn, signOutUser, currentUser, currentUserName, ensureSession } from "./auth.js";
import { initCalendar } from "./calendar.js";
import { initDrive } from "./drive.js";
import { initPush } from "./push.js";
import { showScreen, setScreenEnterHandler } from "./nav.js";

const FILTER_CONTAINERS = ["filtersTasks", "filtersRoutines", "filtersProjects"];

let swRegistration = null;

async function registerSW() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    swRegistration = await navigator.serviceWorker.register("sw.js");
    return swRegistration;
  } catch (e) {
    console.warn("SW registration failed:", e);
    return null;
  }
}

// הכללים מאשרים רק חשבון מורשה. כשהגישה נדחית — חייבים לומר את זה: אחרת האפליקציה נראית תקינה (מה-cache) ושום שינוי לא נשמר.
let accessDenied = false;
function renderAccess() {
  const banner = document.getElementById("accessBanner");
  if (!banner) return;
  banner.hidden = !accessDenied;
  const signedIn = !!currentUser();
  document.getElementById("accessText").textContent = signedIn
    ? "לחשבון הזה אין גישה לנתונים. התנתקו והתחברו עם החשבון המורשה."
    : "צריך להתחבר עם Google כדי לראות ולשמור נתונים. עד אז שינויים לא נשמרים.";
  document.getElementById("accessSignIn").hidden = signedIn;
}
function setAccessDenied(denied) {
  if (denied === accessDenied) return;
  accessDenied = denied;
  renderAccess();
  updateSyncLine();
}

function updateSyncLine() {
  const el = document.getElementById("storageLine");
  if (!el) return;
  if (accessDenied) { el.textContent = "אין גישה — הנתונים לא מסתנכרנים"; return; }
  if (!state.sync.ready) { el.textContent = "טוען מהענן…"; return; }
  const n = state.tasks.length + state.routines.length + state.projects.length + state.shopping.length;
  if (state.sync.pending) el.textContent = `${n} פריטים · שומר…`;
  else if (state.sync.fromCache) el.textContent = `${n} פריטים · מקומי (אין רשת) — יסתנכרן כשתחזור`;
  else el.textContent = `${n} פריטים · מסונכרן בין המכשירים ✓`;
}

// ---- שגרות: סימון "בוצע היום" ----
async function toggleRoutineToday(routineId) {
  const today = todayStr();
  const id = `${routineId}__${today}`;
  const existing = state.routineCompletions.find((c) => c.id === id);
  const done = !(existing && existing.done);
  await upsert("routineCompletion", { id, routineId, date: today, done, by: done ? currentUserName(deviceLabel()) : null });
}

// ---- Google Sign-In (שלב 3, צעד 1 — זיהוי בלבד, לא חוסם נתונים) ----
function renderAuth(user) {
  const signInBtn = document.getElementById("signInBtn");
  const box = document.getElementById("authUser");
  if (user) {
    signInBtn.hidden = true;
    box.hidden = false;
    document.getElementById("authName").textContent = user.displayName || user.email || "מחובר";
    const av = document.getElementById("authAvatar");
    if (user.photoURL) { av.src = user.photoURL; av.hidden = false; } else { av.hidden = true; }
  } else {
    signInBtn.hidden = false;
    box.hidden = true;
  }
  renderAll(); // טאב "שוק ההון" ובלוק ההגדרות תלויים במשתמש המחובר
  renderAccess();
  retryListeners(); // משתמש התחלף — האזנות שנדחו קודם נרשמות מחדש מיד
}

function wireAuth() {
  document.getElementById("signInBtn").addEventListener("click", async () => {
    const btn = document.getElementById("signInBtn");
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = "מתחבר…";
    const res = await signIn();
    btn.disabled = false;
    btn.textContent = prev;
    if (!res.ok && !res.silent) {
      const map = {
        "auth/unauthorized-domain": "הדומיין של האתר עדיין לא מאושר ב-Firebase Auth — צריך להוסיף אותו ב-Console.",
        "auth/operation-not-allowed": "Google Sign-In עדיין לא הופעל ב-Firebase Auth (Console → Authentication).",
        "auth/configuration-not-found": "Firebase Authentication עדיין לא הופעל בפרויקט (Console → Authentication → Get started).",
      };
      toast(map[res.code] || ("התחברות נכשלה: " + res.code), 6000);
    }
  });
  document.getElementById("signOutBtn").addEventListener("click", () =>
    signOutUser().catch(() => toast("אי אפשר להתנתק בלי חיבור לרשת — נסו שוב.", 5000))
  );
}

// ---- ניווט: חזרה ----
function wireNav() {
  document.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", () => showScreen(b.dataset.back || "hub")));
}

// ---- סרגל ניווט צדדי: מגירה בטלפון (המבורגר) / קבוע במסך רחב — אותו רכיב ----
function wireSidebar() {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebarBackdrop");
  const menuBtn = document.getElementById("menuBtn");
  const closeBtn = document.getElementById("sidebarCloseBtn");
  const open = () => { sidebar.classList.add("open"); backdrop.hidden = false; menuBtn.setAttribute("aria-expanded", "true"); };
  const close = () => { sidebar.classList.remove("open"); backdrop.hidden = true; menuBtn.setAttribute("aria-expanded", "false"); };
  menuBtn.addEventListener("click", open);
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  sidebar.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => { showScreen(b.dataset.go); close(); }));
}

// ---- חיפוש משימות (מחווט פעם אחת — כדי לא לאבד פוקוס תוך כדי הקלדה) ----
function wireTaskSearch() {
  const input = document.getElementById("taskSearchInput");
  if (!input) return;
  input.addEventListener("input", (e) => {
    setTaskSearchQuery(e.target.value);
    renderTasks();
  });
}

// ---- פילטר תחום (מופיע בכמה אזורים, כולם על אותו מסנן משותף) ----
function wireFilters() {
  const cats = [...new Set(state.tasks.map((t) => t.category))].filter(Boolean);
  const all = [...new Set([...CATEGORY_LIST, ...cats])];
  const cur = getCategoryFilter();
  FILTER_CONTAINERS.forEach((id) => {
    const container = document.getElementById(id);
    if (!container) return;
    container.innerHTML = `
      <select aria-label="סינון לפי תחום">
        <option value="">כל התחומים</option>
        ${all.map((c) => `<option value="${c}" ${c === cur ? "selected" : ""}>${c}</option>`).join("")}
      </select>`;
    container.querySelector("select").addEventListener("change", (e) => {
      setCategoryFilter(e.target.value);
      renderAll();
      syncFilterSelects();
    });
  });
}
function syncFilterSelects() {
  const cur = getCategoryFilter();
  FILTER_CONTAINERS.forEach((id) => {
    const sel = document.querySelector(`#${id} select`);
    if (sel) sel.value = cur;
  });
}

// ---- כפתורי header + toolbar ----
function wireButtons() {
  document.getElementById("addTaskBtn").addEventListener("click", () => openItemForm("task"));
  document.getElementById("addRoutineBtn").addEventListener("click", () => openItemForm("routine"));
  document.getElementById("addShopBtn").addEventListener("click", () => openItemForm("shopping"));

  document.getElementById("resetBtn").addEventListener("click", async () => {
    const btn = document.getElementById("resetBtn");
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "לאשר? (מוחק גם אצל מורן)";
      setTimeout(() => { btn.dataset.armed = "0"; btn.textContent = "♻️ אפס הכל"; }, 4000);
      return;
    }
    btn.dataset.armed = "0";
    btn.textContent = "מאפס…";
    await resetAll();
    btn.textContent = "♻️ אפס הכל";
    setCategoryFilter("");
    wireFilters();
    renderAll();
  });

  // התקנת PWA
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    window.__deferredPrompt = e;
    document.getElementById("installBtn").hidden = false;
  });
  document.getElementById("installBtn").addEventListener("click", async () => {
    const dp = window.__deferredPrompt;
    if (!dp) return;
    dp.prompt();
    await dp.userChoice;
    window.__deferredPrompt = null;
    document.getElementById("installBtn").hidden = true;
  });
}

// ---- הוספה מרובה לקניות (הדבקת רשימה, Family_OS_Bulk_Add_Brief.md) ----
function wireShoppingBulkAdd() {
  const btn = document.getElementById("shopBulkBtn");
  const form = document.getElementById("shopBulkForm");
  const textarea = document.getElementById("shopBulkText");
  const close = () => { form.hidden = true; btn.hidden = false; textarea.value = ""; };
  btn.addEventListener("click", () => { form.hidden = false; btn.hidden = true; textarea.focus(); });
  document.getElementById("shopBulkCancel").addEventListener("click", close);
  document.getElementById("shopBulkSave").addEventListener("click", async () => {
    const names = splitBulkText(textarea.value);
    if (!names.length) return;
    await bulkAddShoppingItems(names, getActiveStoreType());
    close();
  });
}

// ---- קיצורי-דרך במסך הבית (Family_OS_Home_Shortcuts_Brief.md): תיבת הזנה במקום, בלי ניווט ----
function wireHomeShortcuts() {
  const form = document.getElementById("quickAddForm");
  const nameInp = document.getElementById("quickAddName");
  const qtyInp = document.getElementById("quickAddQty");
  let mode = null; // "task" | "shop"
  const close = () => { form.hidden = true; mode = null; nameInp.value = ""; qtyInp.value = "1"; };
  const open = (m) => {
    mode = m;
    nameInp.placeholder = m === "task" ? "שם המשימה" : "שם הפריט (לרשימת סופר)";
    qtyInp.hidden = m !== "shop";
    form.hidden = false;
    nameInp.focus();
  };
  document.getElementById("quickTaskBtn").addEventListener("click", () => open("task"));
  document.getElementById("quickShopBtn").addEventListener("click", () => open("shop"));
  document.getElementById("quickAddCancel").addEventListener("click", close);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = nameInp.value.trim();
    if (!name || !mode) return;
    if (mode === "task") await quickAddTask(name);
    else await quickAddShoppingItem(name, qtyInp.value.trim());
    toast(mode === "task" ? `נוספה משימה: ${name}` : `נוסף לרשימת סופר: ${name}`);
    close();
  });
}

// ---- Overlay: סגירה בלחיצה על הרקע / Escape ----
function wireOverlay() {
  const overlay = document.getElementById("modalOverlay");
  overlay.addEventListener("click", (e) => { if (e.target === overlay) { overlay.hidden = true; overlay.querySelector("#modal").innerHTML = ""; } });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !overlay.hidden) { overlay.hidden = true; overlay.querySelector("#modal").innerHTML = ""; }
  });
}

function announceMigration() {
  const m = state.sync.migration;
  if (!m) return;
  if (m.migrated) {
    const n = Object.values(m.counts || {}).reduce((a, b) => a + b, 0);
    toast(`סנכרון בין המכשירים הופעל ✓ — הועלו ${n} פריטים לענן`, 6000);
  } else if (m.reason === "already-initialized") {
    toast("מחובר לנתונים המשותפים ✓", 3000);
  }
}

let _lastCats = "";
let _migratedLegacyStock = false;
function onStateChange() {
  renderAll();
  updateSyncLine();
  checkNotifications();
  // רענון רשימת הפילטר אם נוספו/נעלמו תחומים
  const cats = [...new Set(state.tasks.map((t) => t.category))].filter(Boolean).sort().join("|");
  if (cats !== _lastCats) { _lastCats = cats; wireFilters(); }
  // מיגרציה חד-פעמית: פריטים "במלאי" מהסטטוס הישן שבוטל -> מלאי כללי (Family_OS_Shopping_Inventory_Brief.md)
  if (!_migratedLegacyStock && state.sync.ready) {
    _migratedLegacyStock = true;
    migrateLegacyInStockShoppingItems().catch((e) => console.warn("legacy stock migration failed:", e));
  }
}

async function main() {
  await registerSW();

  setChangeHandler(onStateChange);
  setSyncHandler(updateSyncLine);
  setRoutineToggleHandler(toggleRoutineToday);
  setToastHandler((title, body) => toast(body ? `${title} — ${body}` : title, 6000));
  setScreenEnterHandler((name) => {
    if (name === "shopping") resetShopCategoryState();
    resetFinanceView(); // נתוני שוק ההון נמחקים מהזיכרון בכל מעבר מסך (וחוזרים ל"מבט מהיר") — לא נשמרים בין ביקורים
  });

  wireNav();
  wireSidebar();
  wireButtons();
  wireShoppingBulkAdd();
  wireHomeShortcuts();
  wireTaskSearch();
  wireOverlay();
  wireAuth();
  setAccessHandler(setAccessDenied);
  document.getElementById("accessSignIn").addEventListener("click", () => document.getElementById("signInBtn").click());
  initAuth(renderAuth).catch((e) => console.warn("initAuth failed:", e));

  await ensureSession(); // ה-Security Rules דורשות session (אנונימי או Google) לפני גישה ל-Firestore
  await loadState();
  wireFilters();
  onStateChange();
  announceMigration();

  await initNotifications();

  initCalendar(onStateChange).catch((e) => console.warn("initCalendar failed:", e));
  initDrive(onStateChange).catch((e) => console.warn("initDrive failed:", e));
  initPush(swRegistration, onStateChange).catch((e) => console.warn("initPush failed:", e));
}

main();
