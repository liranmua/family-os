// Family OS — "🎯 קניות אישיות" (Family_OS_Personal_List_Brief.md). פונקציות טהורות: בלי DOM, רשת או אחסון.
// עוד רשימה באותו אוסף shopping (storeType="personal"). PERSONAL_STORE בכוונה לא ב-SHOP_STORE_TYPES,
// כדי שמסך הבית, בורר הרשימה ותמונת המצב (שעוברים על הרשימות הרגילות) לא יכללו אותה.

import { EMAIL_TO_NAME, ASSIGNABLE_NAMES, esc, escAttr } from "./constants.js";

export const PERSONAL_STORE = "personal";
export const PERSONAL_TAB_LABEL = "🎯 קניות אישיות";
export const CURRENCIES = ["₪", "$", "€"];
export const DEFAULT_LABEL = "מקצועי"; // ההצעה הראשונה כשעוד אין תוויות
export const NO_LABEL = "ללא תווית";
export const LINK_ERROR = "אפשר רק קישור http או https";

export const isPersonal = (item) => !!item && item.storeType === PERSONAL_STORE;

export const ownerForEmail = (email) => (email && EMAIL_TO_NAME[email]) || ASSIGNABLE_NAMES[0];
export const ownerOf = (item) => item.owner || ASSIGNABLE_NAMES[0];

// שדות ברירת המחדל של פריט אישי חדש (לא להחיל על פריט קיים — היה דורס את addedAt).
export const personalDefaults = (email, now = Date.now()) => ({
  owner: ownerForEmail(email), currency: CURRENCIES[0], addedAt: now, link: null,
});

// רק http/https. null = ריק או לא תקין.
export function safeLink(value) {
  const s = String(value ?? "").trim();
  if (!s) return null;
  try {
    const url = new URL(s);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch (_) {
    return null;
  }
}

// הפרוטוקול נבדק שוב בזמן הרינדור (נתון ישן/ממכשיר אחר): לא תקין = טקסט, לא קישור.
export function linkHtml(value) {
  if (!value) return "";
  const safe = safeLink(value);
  if (!safe) return `<span class="pl-link-bad">${esc(value)}</span>`;
  return `<a class="pl-link" href="${escAttr(safe)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(new URL(safe).hostname)}</a>`;
}

// "" -> {price:null}; מספר אי-שלילי -> {price}; אחרת null (לא תקין).
export function parsePrice(value) {
  const s = String(value ?? "").trim();
  if (!s) return { price: null };
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? { price: n } : null;
}

export function formatPrice(item) {
  if (typeof item.price !== "number" || !Number.isFinite(item.price)) return "לא ידוע";
  const currency = CURRENCIES.includes(item.currency) ? item.currency : CURRENCIES[0];
  return `${currency}${item.price.toLocaleString("he-IL", { maximumFractionDigits: 2 })}`;
}

export function formatAddedAt(ts) {
  const d = new Date(typeof ts === "number" ? ts : NaN);
  if (Number.isNaN(d.getTime())) return "—";
  const two = (n) => String(n).padStart(2, "0");
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// תוויות להשלמה אוטומטית: רק כאלה שהיו ברשימה האישית (פעילה + "נקנו").
export function labelSuggestions(shopping, inventory) {
  const labels = [...shopping, ...inventory].filter(isPersonal).map((x) => (x.category || "").trim()).filter(Boolean);
  const unique = [...new Set(labels)].sort((a, b) => a.localeCompare(b, "he"));
  return unique.length ? unique : [DEFAULT_LABEL];
}
