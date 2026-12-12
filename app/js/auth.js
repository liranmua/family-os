// Family OS — Firebase Auth: session אנונימי לכל מכשיר + Google Sign-In אופציונלי.
//
// ה-Security Rules דורשות request.auth != null (Family_OS_Firestore_Security_Rules_Brief.md), לכן כל מכשיר מקבל
// אוטומטית session אנונימי — בלי שום פעולה של המשתמש (מורן לא מחוברת ל-Google וממשיכה לעבוד כרגיל).
// מבחינת הממשק משתמש אנונימי = "לא מחובר": currentUser() מחזיר null, בדיוק כמו קודם.

import { app, db } from "./firebase.js";
import { waitForPendingWrites } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  signInAnonymously, onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

export const auth = getAuth(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

let _currentUser = null;
export function currentUser() { return _currentUser; }

// שם להצגה / לרישום ב-"בוצע ע"י" — המשתמש המחובר, או fallback.
export function currentUserName(fallback) {
  if (_currentUser) return _currentUser.displayName || _currentUser.email || fallback;
  return fallback;
}

// ---- session (אנונימי או Google) ----

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let _anonInFlight = null;

function signInAnonIfNeeded() {
  if (!_anonInFlight) {
    _anonInFlight = (async () => {
      await auth.authStateReady(); // session שמור (אנונימי/Google) משוחזר גם אופליין
      if (auth.currentUser) return;
      // כתיבות אופליין שנעשו לפני שהיה session שמורות בתור של "לא מחובר" — שולחים אותן לפני החלפת הזהות.
      await Promise.race([waitForPendingWrites(db).catch(() => {}), sleep(4000)]);
      if (!auth.currentUser) await signInAnonymously(auth);
    })()
      .catch((e) => console.warn("anonymous sign-in failed:", e && e.code))
      .finally(() => { _anonInFlight = null; });
  }
  return _anonInFlight;
}

// נפתר כשיש session כלשהו. אם ההתחברות נכשלת (למשל אין רשת) — ממשיך לנסות.
export async function whenSession() {
  let delay = 2000;
  for (;;) {
    await signInAnonIfNeeded();
    if (auth.currentUser) return;
    await Promise.race([sleep(delay), new Promise((r) => window.addEventListener("online", r, { once: true }))]);
    delay = Math.min(delay * 2, 30000);
  }
}

// לטעינה הראשונה: ממתין ל-session, אבל לא תוקע את האפליקציה (אופליין בפתיחה ראשונה).
export function ensureSession(timeoutMs = 8000) {
  return Promise.race([whenSession(), sleep(timeoutMs)]);
}

export async function initAuth(onChange) {
  // אם חזרנו מ-redirect (מובייל) — נצרוך את התוצאה כדי לתפוס שגיאות
  try { await getRedirectResult(auth); } catch (e) { console.warn("redirect result:", e && e.code); }

  onAuthStateChanged(auth, (user) => {
    _currentUser = user && !user.isAnonymous
      ? { uid: user.uid, email: user.email, displayName: user.displayName, photoURL: user.photoURL }
      : null;
    if (!user) whenSession(); // למשל המשתמש נמחק/בוטל בשרת
    onChange(_currentUser);
  });
}

export async function signIn() {
  try {
    await signInWithPopup(auth, provider);
    return { ok: true };
  } catch (e) {
    const code = e && e.code ? e.code : String(e);
    // חלק מהדפדפנים/PWA חוסמים popup — ננסה redirect
    if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment" || code === "auth/cancelled-popup-request") {
      try { await signInWithRedirect(auth, provider); return { ok: true, redirect: true }; }
      catch (e2) { return { ok: false, code: e2 && e2.code ? e2.code : String(e2) }; }
    }
    if (code === "auth/popup-closed-by-user") return { ok: false, code, silent: true };
    return { ok: false, code };
  }
}

// "התנתקות" = חזרה ל-session אנונימי, ישירות — בלי רגע ביניים לא מאומת (שבו הכללים היו מנתקים את ההאזנות).
export async function signOutUser() {
  await signInAnonymously(auth);
}
