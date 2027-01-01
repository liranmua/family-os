// Family OS — שכבת הנתונים מול Firestore (שלב 2).
// מחליפה את הכתיבה/קריאה הידנית ל-IndexedDB. ה-offline persistence המובנה של
// ה-SDK (מוגדר ב-firebase.js) נותן את הקאש המקומי + תור כתיבות אופליין.

import { db, familyCol, familyDoc } from "./firebase.js";
import { whenSession } from "./auth.js";
import {
  doc, getDoc, getDocs, setDoc, deleteDoc, onSnapshot, runTransaction,
  writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// אוספים "רגילים" שמסתנכרנים. finance יושב ב-meta ומטופל בנפרד.
export const COLLECTIONS = ["tasks", "routines", "routineCompletions", "projects", "shopping", "updatesLog", "weeklyBlocks", "inventory"];

const INIT_DOC = () => familyDoc("_meta", "init");

function stripUndefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) out[k] = v.map((x) => (x && typeof x === "object" && !Array.isArray(x) ? stripUndefined(x) : x));
    else if (v && typeof v === "object" && !(v instanceof Date)) out[k] = stripUndefined(v);
    else out[k] = v;
  }
  return out;
}

export function deviceLabel() {
  let d;
  try { d = localStorage.getItem("familyos.device"); } catch (_) {}
  if (!d) {
    d = "מכשיר-" + Math.random().toString(36).slice(2, 6);
    try { localStorage.setItem("familyos.device", d); } catch (_) {}
  }
  return d;
}

// ---- מיגרציה חד-פעמית, עם לוגיקת בטיחות ----
// local: { tasks:[], routines:[], routineCompletions:[], projects:[], shopping:[], updatesLog:[], finance:{} }
// מחזיר: { migrated:bool, reason:string }
export async function runMigration(local) {
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(INIT_DOC());
      if (snap.exists() && snap.data().done) {
        return { migrated: false, reason: "already-initialized" };
      }
      // הנתיב המשותף עדיין ריק — המכשיר הזה הוא הראשון. מעלים את הנתונים המקומיים.
      const counts = {};
      for (const name of COLLECTIONS) {
        const rows = local[name] || [];
        counts[name] = rows.length;
        for (const row of rows) {
          const id = String(row.id);
          tx.set(doc(familyCol(name), id), stripUndefined({ ...row, id }));
        }
      }
      if (local.finance) tx.set(familyDoc("meta", "finance"), { value: stripUndefined(local.finance) });
      tx.set(INIT_DOC(), { done: true, at: serverTimestamp(), by: deviceLabel(), counts });
      return { migrated: true, reason: "uploaded-local", counts };
    });
  } catch (e) {
    // אם המיגרציה נכשלה (למשל שני מכשירים בו-זמנית) — לא נורא, פשוט נאזין לקיים.
    return { migrated: false, reason: "tx-failed: " + (e && e.code ? e.code : e) };
  }
}

export async function isInitialized() {
  try {
    const s = await getDoc(INIT_DOC());
    return s.exists() && !!s.data().done;
  } catch (_) {
    return false;
  }
}

// ---- listeners (זמן אמת, בלי polling) ----

// Firestore מבטל listener לצמיתות אחרי permission-denied (אין session, או session שהכללים לא מאשרים).
// נרשמים מחדש בהשהיה הולכת וגדלה, ומיד כשמשתמש מתחלף (retryListeners).
const deadListeners = new Set();
let onAccess = () => {};
export function setAccessHandler(fn) { onAccess = fn; } // fn(denied) — להצגת "צריך להתחבר"
export function retryListeners() { [...deadListeners].forEach((retry) => retry()); }

function resilientSnapshot(label, ref, options, next) {
  let unsub = () => {};
  let stopped = false;
  let delay = 1000;
  let timer = null;
  const retry = () => {
    if (!deadListeners.delete(retry)) return;
    clearTimeout(timer);
    start();
  };
  const start = () => {
    if (stopped) return;
    unsub = onSnapshot(
      ref,
      options,
      (snap) => {
        if (!snap.metadata.fromCache) { delay = 1000; onAccess(false); }
        next(snap);
      },
      (err) => {
        console.warn(`listen ${label} error:`, err && err.code);
        if (err.code !== "permission-denied" && err.code !== "unauthenticated") return;
        onAccess(true);
        deadListeners.add(retry);
        timer = setTimeout(() => whenSession().then(retry), delay);
        delay = Math.min(delay * 2, 60000);
      }
    );
  };
  start();
  return () => { stopped = true; deadListeners.delete(retry); clearTimeout(timer); unsub(); };
}

export function listenCollection(name, cb, onMeta) {
  return resilientSnapshot(name, familyCol(name), { includeMetadataChanges: true }, (snap) => {
    const rows = snap.docs
      .filter((d) => d.id !== "_placeholder")
      .map((d) => ({ ...d.data(), id: d.id }));
    cb(rows);
    if (onMeta) onMeta({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
  });
}

// options.includeMetadataChanges — למי שצריך להבדיל בין "אין בענן" לבין מטמון ריק (fromCache).
export function listenMeta(key, cb, options = {}) {
  return resilientSnapshot(`meta/${key}`, familyDoc("meta", key), options, (snap) => {
    cb(snap.exists() ? snap.data().value : null, { fromCache: snap.metadata.fromCache });
  });
}

// ---- כתיבות ----

export async function writeDoc(name, obj) {
  const id = String(obj.id);
  await setDoc(doc(familyCol(name), id), stripUndefined({ ...obj, id }));
}

export async function removeDoc(name, id) {
  await deleteDoc(doc(familyCol(name), String(id)));
}

export async function writeMeta(key, value) {
  await setDoc(familyDoc("meta", key), { value: stripUndefined(value) });
}

// עדכון שדות בלבד, בלי לדרוס שדות שמישהו אחר (ה-job של המחירים) כותב באותו מסמך.
export async function mergeMeta(key, partial) {
  await setDoc(familyDoc("meta", key), { value: stripUndefined(partial) }, { merge: true });
}

// כמה כתיבות ומחיקות יחד (writeBatch, אטומי עד 400): [{ name, obj }] או [{ name, removeId }].
export async function commitBatch(ops) {
  const chunks = [];
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      if (op.obj) batch.set(doc(familyCol(op.name), String(op.obj.id)), stripUndefined({ ...op.obj, id: String(op.obj.id) }));
      else batch.delete(doc(familyCol(op.name), String(op.removeId)));
    }
    chunks.push(batch.commit());
  }
  await Promise.all(chunks);
}

// מחיקת כל תוכן אוסף (ל"אפס הכל")
export async function clearCollection(name) {
  const snap = await getDocs(familyCol(name));
  const chunks = [];
  let batch = writeBatch(db);
  let n = 0;
  for (const d of snap.docs) {
    batch.delete(d.ref);
    if (++n === 400) { chunks.push(batch.commit()); batch = writeBatch(db); n = 0; }
  }
  if (n > 0) chunks.push(batch.commit());
  await Promise.all(chunks);
}

export async function bulkWrite(name, rows) {
  const chunks = [];
  let batch = writeBatch(db);
  let n = 0;
  for (const row of rows) {
    const id = String(row.id);
    batch.set(doc(familyCol(name), id), stripUndefined({ ...row, id }));
    if (++n === 400) { chunks.push(batch.commit()); batch = writeBatch(db); n = 0; }
  }
  if (n > 0) chunks.push(batch.commit());
  await Promise.all(chunks);
}
