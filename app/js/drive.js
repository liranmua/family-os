// Family OS — Google Drive, קריאה בלבד (שדרוג לקישורי הפרויקטים, Family_OS_Drive_Brief.md).
//
// הרשאה נפרדת מזו של ה-Sign-In/היומן: scope צר בכוונה — drive.file, שחל רק על
// קבצים שהמשתמש עצמו בחר דרך ה-Picker (לא כל הדרייב). דרך Google Identity
// Services, באותו OAuth Client ID שכבר קיים (ראו calendar.js). אין יצירה/עריכה/
// מחיקה של קבצים — רק בחירה וצירוף "קישור חי" לקובץ קיים.
//
// זרימה בכוונה בשני שלבים נפרדים: (1) פעם אחת, מהגדרות — בוחרים תיקייה משפחתית
// ספציפית אחת (Picker במצב בחירת-תיקייה). (2) מכל מסך פרויקט — בוחרים קובץ
// *מתוך* אותה תיקייה בלבד (Picker מוגבל ל-parent). כך התיקייה נבחרת פעם אחת,
// לא בכל צירוף קובץ.
//
// מפתח ה-API למטה הוא "browser key" ציבורי-בכוונה (בדיוק כמו מפתחות ה-Firebase
// שכבר בקוד) — מוגבל ב-Google Cloud Console ל-referrer של האתר ול-2 שירותים
// בלבד (Picker + Drive), לא סוד.

import { getMeta, setMeta } from "./state.js";
import { GOOGLE_OAUTH_CLIENT_ID } from "./constants.js";
import { isDashboardUrl } from "./finance-model.js";

const CLIENT_ID = GOOGLE_OAUTH_CLIENT_ID;
// מספר פרויקט הענן (קידומת ה-OAuth Client ID). חובה ב-Picker כדי שה-scope drive.file
// יעניק לאפליקציה גישה לקובץ שנבחר (אחרת Drive/Sheets API מחזירים 403/404).
const GOOGLE_CLOUD_PROJECT_NUMBER = "670882998874";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const PICKER_API_KEY = "AIzaSyAgBJKnrbPMDSFBoV3xouFjwxn5csiIzJI";

let tokenClient = null;
let accessToken = null;
let tokenExpiresAt = 0;
let hasGranted = false;
let lastError = null;
let onChange = () => {};
let pickerLoaded = false;
let pendingAction = null; // "folder" | "file" | null — מה לפתוח ברגע שהטוקן מגיע

let folderId = null;
let folderName = null;

// גיליון "מעקב מניות" (Family_OS_Market_Brief.md, ללירן בלבד): רק המזהה והשם נשמרים — מקומית במכשיר
// דרך setMeta (IndexedDB מקומי, לא מסתנכרן ל-Firestore), בדיוק כמו driveFolderId. נתוני התיק עצמם לא נשמרים בשום מקום.
let marketSheetId = null;
let marketSheetName = null;
// גיליון "מרשם קופות ופוליסות" (Family_OS_Pension_Tracker_Brief.md, ללירן בלבד): אותו מנגנון בדיוק — רק מזהה+שם, מקומית.
// המזהה לא מוטבע בקוד (ה-repo ציבורי) וגם לא היה עוזר: ב-drive.file הגישה ניתנת רק לקובץ שנבחר ב-Picker.
let pensionSheetId = null;
let pensionSheetName = null;
// "גיליון תקציב משפחתי" + כתובת הדשבורד המלא (Family_OS_Budget_Tab_Brief.md, ללירן בלבד): מקומית בלבד, לא מוטבעים בקוד.
let budgetSheetId = null;
let budgetSheetName = null;
let budgetDashboardUrl = null;
let tokenCb = null;   // מי מחכה לטוקן (market.js / pension.js / finance.js)
let tokenFail = null; // ומה לעשות אם לא התקבל

export function isConnected() { return hasGranted; }
export function getLastError() { return lastError; }
export function getFolderId() { return folderId; }
export function getFolderName() { return folderName; }
export function getMarketSheetId() { return marketSheetId; }
export function getMarketSheetName() { return marketSheetName; }
export function getPensionSheetId() { return pensionSheetId; }
export function getPensionSheetName() { return pensionSheetName; }
export function getBudgetSheetId() { return budgetSheetId; }
export function getBudgetSheetName() { return budgetSheetName; }
export function getBudgetDashboardUrl() { return budgetDashboardUrl; }
// שומר רק כתובת תקינה של Web App (null = מחיקה). מחזיר false אם נדחתה.
export async function setBudgetDashboardUrl(url) {
  if (url !== null && !isDashboardUrl(url)) return false;
  budgetDashboardUrl = url;
  await setMeta("budgetDashboardUrl", url);
  onChange();
  return true;
}
export function isDriveReady() { return !!tokenClient; }
// טוקן תקף אם יש (בלי לבקש חדש) — null אחרת. אותו טוקן drive.file שכבר משמש את ה-Picker.
export function getValidToken() {
  return accessToken && Date.now() < tokenExpiresAt - 30000 ? accessToken : null;
}
// מבקש טוקן (חייב לבוא מלחיצת משתמש, כדי שחלון ההרשאה של Google לא ייחסם). onFail נקרא אם בוטל/נכשל.
export function requestToken(onToken, onFail) {
  const t = getValidToken();
  if (t) { onToken(t); return true; }
  if (!tokenClient) return false;
  lastError = null;
  tokenCb = onToken;
  tokenFail = onFail || null;
  pendingAction = "token";
  tokenClient.requestAccessToken({ prompt: hasGranted ? "" : "consent" });
  return true;
}
// 401 מה-API: הטוקן פג/בוטל — מוותרים עליו כדי שהבקשה הבאה תבקש חדש.
export function invalidateToken() { accessToken = null; tokenExpiresAt = 0; }
function failPendingToken() {
  const f = tokenFail;
  tokenCb = null;
  tokenFail = null;
  if (f) f();
}

function loadGis() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) { resolve(); return; }
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error("טעינת Google Identity Services נכשלה — בדקו חיבור לרשת"));
    document.head.appendChild(s);
  });
}

function loadPicker() {
  return new Promise((resolve, reject) => {
    if (pickerLoaded) { resolve(); return; }
    const afterApiLoaded = () => {
      window.gapi.load("picker", { callback: () => { pickerLoaded = true; resolve(); } });
    };
    if (window.gapi) { afterApiLoaded(); return; }
    const s = document.createElement("script");
    s.src = "https://apis.google.com/js/api.js";
    s.async = true;
    s.defer = true;
    s.onload = afterApiLoaded;
    s.onerror = () => reject(new Error("טעינת Google Picker נכשלה — בדקו חיבור לרשת"));
    document.head.appendChild(s);
  });
}

export async function initDrive(changeHandler) {
  onChange = changeHandler || (() => {});
  hasGranted = await getMeta("driveGranted", false);
  folderId = await getMeta("driveFolderId", null);
  folderName = await getMeta("driveFolderName", null);
  marketSheetId = await getMeta("marketSheetId", null);
  marketSheetName = await getMeta("marketSheetName", null);
  pensionSheetId = await getMeta("pensionSheetId", null);
  pensionSheetName = await getMeta("pensionSheetName", null);
  budgetSheetId = await getMeta("budgetSheetId", null);
  budgetSheetName = await getMeta("budgetSheetName", null);
  budgetDashboardUrl = await getMeta("budgetDashboardUrl", null);

  try {
    await loadGis();
  } catch (e) {
    lastError = e.message;
    onChange();
    return;
  }

  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPE,
    callback: handleTokenResponse,
    error_callback: (err) => {
      lastError = err && err.type === "popup_closed" ? null : "ההתחברות ל-Drive לא הושלמה.";
      pendingAction = null;
      failPendingToken();
      onChange();
    },
  });
  onChange();
}

function handleTokenResponse(resp) {
  if (resp.error) {
    lastError = "ההתחברות ל-Drive נכשלה (" + resp.error + ").";
    pendingAction = null;
    failPendingToken();
    onChange();
    return;
  }
  accessToken = resp.access_token;
  tokenExpiresAt = Date.now() + (resp.expires_in ? resp.expires_in * 1000 : 3500 * 1000);
  hasGranted = true;
  lastError = null;
  setMeta("driveGranted", true);
  onChange();
  const action = pendingAction;
  pendingAction = null;
  if (action === "folder") openFolderPicker();
  else if (action === "file") openFilePicker();
  else if (action === "sheet") openSheetPicker("market");
  else if (action === "pensionSheet") openSheetPicker("pension");
  else if (action === "budgetSheet") openSheetPicker("budget");
  else if (action === "token") {
    const cb = tokenCb;
    tokenCb = null;
    tokenFail = null;
    if (cb) cb(accessToken);
  }
}

function ensureToken(action, cb) {
  lastError = null;
  if (accessToken && Date.now() < tokenExpiresAt - 30000) { cb(); return; }
  pendingAction = action;
  tokenClient.requestAccessToken({ prompt: hasGranted ? "" : "consent" });
}

// שלב 1 — פעם אחת, מהגדרות: בחירת תיקייה משפחתית ספציפית.
export function pickFolder(onPicked) {
  if (!tokenClient) return;
  _onFolderPicked = onPicked;
  ensureToken("folder", openFolderPicker);
}

// שלב 2 — מכל מסך פרויקט: בחירת קובץ *מתוך* התיקייה שכבר נבחרה בלבד.
export function pickFile(onPicked) {
  if (!tokenClient) return;
  if (!folderId) { lastError = "קודם צריך לבחור תיקיית Drive משפחתית בהגדרות."; onChange(); return; }
  _onFilePicked = onPicked;
  ensureToken("file", openFilePicker);
}

// בחירה חד-פעמית של גיליון מעקב המניות (מההגדרות, ללירן בלבד). בלי הגבלה לתיקייה — הגיליון נמצא בתת-תיקייה.
export function pickSheet() {
  if (!tokenClient) return;
  ensureToken("sheet", () => openSheetPicker("market"));
}

// בחירה חד-פעמית של גיליון "מרשם קופות ופוליסות" (מההגדרות, ללירן בלבד).
export function pickPensionSheet() {
  if (!tokenClient) return;
  ensureToken("pensionSheet", () => openSheetPicker("pension"));
}

// בחירה חד-פעמית של גיליון התקציב המשפחתי (מההגדרות, ללירן בלבד).
export function pickBudgetSheet() {
  if (!tokenClient) return;
  ensureToken("budgetSheet", () => openSheetPicker("budget"));
}

let _onFolderPicked = null;
let _onFilePicked = null;

async function openFolderPicker() {
  try { await loadPicker(); } catch (e) { lastError = e.message; onChange(); return; }
  const view = new google.picker.DocsView(google.picker.ViewId.FOLDERS)
    .setSelectFolderEnabled(true)
    .setIncludeFolders(true);
  new google.picker.PickerBuilder()
    .addView(view)
    .setOAuthToken(accessToken)
    .setAppId(GOOGLE_CLOUD_PROJECT_NUMBER)
    .setDeveloperKey(PICKER_API_KEY)
    .setTitle("בחירת תיקייה משפחתית ב-Drive")
    .setCallback(async (data) => {
      if (data.action !== google.picker.Action.PICKED) return;
      const doc = data.docs && data.docs[0];
      if (!doc) return;
      folderId = doc.id;
      folderName = doc.name;
      await setMeta("driveFolderId", folderId);
      await setMeta("driveFolderName", folderName);
      onChange();
      if (_onFolderPicked) _onFolderPicked({ id: folderId, name: folderName });
    })
    .build()
    .setVisible(true);
}

async function openFilePicker() {
  try { await loadPicker(); } catch (e) { lastError = e.message; onChange(); return; }
  const view = new google.picker.DocsView()
    .setParent(folderId)
    .setIncludeFolders(true)
    .setSelectFolderEnabled(false);
  new google.picker.PickerBuilder()
    .addView(view)
    .setOAuthToken(accessToken)
    .setAppId(GOOGLE_CLOUD_PROJECT_NUMBER)
    .setDeveloperKey(PICKER_API_KEY)
    .setTitle(`בחירת קובץ מתוך "${folderName || "התיקייה המחוברת"}"`)
    .setCallback((data) => {
      if (data.action !== google.picker.Action.PICKED) return;
      const doc = data.docs && data.docs[0];
      if (!doc) return;
      if (_onFilePicked) _onFilePicked({ id: doc.id, name: doc.name, url: doc.url, iconUrl: doc.iconUrl, mimeType: doc.mimeType });
    })
    .build()
    .setVisible(true);
}

async function openSheetPicker(kind) {
  try { await loadPicker(); } catch (e) { lastError = e.message; onChange(); return; }
  const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setIncludeFolders(true);
  new google.picker.PickerBuilder()
    .addView(view)
    .setOAuthToken(accessToken)
    .setAppId(GOOGLE_CLOUD_PROJECT_NUMBER)
    .setDeveloperKey(PICKER_API_KEY)
    .setTitle({ pension: "בחירת גיליון מרשם קופות ופוליסות", budget: "בחירת גיליון התקציב המשפחתי" }[kind] || "בחירת גיליון מעקב המניות")
    .setCallback(async (data) => {
      if (data.action !== google.picker.Action.PICKED) return;
      const doc = data.docs && data.docs[0];
      if (!doc) return;
      if (kind === "pension") {
        pensionSheetId = doc.id;
        pensionSheetName = doc.name;
        await setMeta("pensionSheetId", pensionSheetId);
        await setMeta("pensionSheetName", pensionSheetName);
      } else if (kind === "budget") {
        budgetSheetId = doc.id;
        budgetSheetName = doc.name;
        await setMeta("budgetSheetId", budgetSheetId);
        await setMeta("budgetSheetName", budgetSheetName);
      } else {
        marketSheetId = doc.id;
        marketSheetName = doc.name;
        await setMeta("marketSheetId", marketSheetId);
        await setMeta("marketSheetName", marketSheetName);
      }
      onChange();
    })
    .build()
    .setVisible(true);
}
