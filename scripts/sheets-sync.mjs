// Family OS — גשר ל-Google Sheets (Family_OS_Email_Snapshot_Brief.md). נקרא מסוף main() ב-send-push.mjs.
//
// שתי פונקציות מיוצאות:
//   syncEmailSheet(ctx)    — חלק א: שורות מייל למעקב -> משימות, וסגירה בכיוון אחד.
//   writeDailySnapshot(ctx) — חלק ב: תמונת מצב יומית (קריאה בלבד) לטבלה נפרדת.
// ctx = { famRef, keyJson, tasks, shopping, now, env, dryRun, [sheets] }  — אותו אובייקט לשתיהן (מטמון קריאות meta).
//
// פרטיות (הריפו ציבורי, לוגים של Actions גלויים): בלוג רק מספרים וקודי שגיאה. אף פעם לא שמות משימות, תוכן שורות,
// קישורי מייל, מזהי טבלאות או כתובות מייל. כשל כאן אף פעם לא נזרק החוצה — לא מפיל את הפוש ולא את ה-job.
// לוגיקה טהורה: sheets-logic.mjs (נבדקת ב-npm test).

import * as L from "./sheets-logic.mjs";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const EMAIL_TAB = "Projects";
const SNAPSHOT_TABS = ["סיכום", "משימות", "פרויקטים"];
const SNAPSHOT_FROM_MIN = 6 * 60 + 30; // ההרצה הראשונה אחרי 06:30 שעון ישראל
const HEARTBEAT_MS = 60 * 60 * 1000; // "סנכרון אחרון" מתעדכן לכל היותר פעם בשעה כשאין שינוי (חוסך כתיבות)

// ---- לקוח Sheets REST (JWT של google-auth-library) ----
// קריאת ערכים: תאריכים חוזרים כמספר סריאלי (UNFORMATTED_VALUE + SERIAL_NUMBER) — הלוקאל של הטבלה אמריקאי, ופענוח טקסט היה מנחש יום/חודש.
const READ_PARAMS = { majorDimension: "ROWS", valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" };

// request — להזרקה בבדיקות (ctx.request); בייצור: לקוח JWT של google-auth-library.
async function createSheetsClient(keyJson, request) {
  let client = { request };
  if (!request) {
    const { GoogleAuth } = await import("google-auth-library");
    const auth = new GoogleAuth({ credentials: JSON.parse(keyJson), scopes: [SCOPE] });
    client = await auth.getClient();
  }
  const call = async (method, url, data, params) => (await client.request({ method, url, data, params })).data;
  const q = (range) => encodeURIComponent(range);
  return {
    async getValues(id, range) {
      const d = await call("GET", `${BASE}/${id}/values/${q(range)}`, undefined, READ_PARAMS);
      return d.values || [];
    },
    async writeValues(id, data) {
      if (data.length) await call("POST", `${BASE}/${id}/values:batchUpdate`, { valueInputOption: "RAW", data });
    },
    async clear(id, range) { await call("POST", `${BASE}/${id}/values/${q(range)}:clear`, {}); },
    async ensureTabs(id, titles) {
      const meta = await call("GET", `${BASE}/${id}`, undefined, { fields: "sheets.properties.title" });
      const have = new Set((meta.sheets || []).map((s) => s.properties.title));
      const missing = titles.filter((t) => !have.has(t));
      if (missing.length) await call("POST", `${BASE}/${id}:batchUpdate`, { requests: missing.map((title) => ({ addSheet: { properties: { title } } })) });
    },
  };
}

async function getSheets(ctx) {
  if (!ctx.sheets) ctx.sheets = await createSheetsClient(ctx.keyJson, ctx.request);
  return ctx.sheets;
}

// ---- meta ב-Firestore (נקרא פעם אחת להרצה; ספירת קריאות לדיווח) ----
const metaDoc = (ctx, name) => ctx.famRef.collection("meta").doc(name);
function countRead(ctx, n = 1) { ctx.reads = (ctx.reads || 0) + n; }

async function loadSheetsMeta(ctx) {
  if (!ctx.sheetsMeta) {
    const snap = await metaDoc(ctx, "sheetsSync").get();
    countRead(ctx);
    ctx.sheetsMeta = snap.exists ? snap.data() : {};
  }
  return ctx.sheetsMeta;
}

// כתיבה רק כשיש שינוי; lastError נכתב גם כשהקוד זהה אם עבר יותר משעה (כדי שהזמן יישאר עדכני).
async function patchSheetsMeta(ctx, patch) {
  const cur = await loadSheetsMeta(ctx);
  const changed = Object.keys(patch).some((k) => JSON.stringify(patch[k]) !== JSON.stringify(cur[k]));
  if (!changed || ctx.dryRun) return;
  await metaDoc(ctx, "sheetsSync").set(patch, { merge: true });
  Object.assign(cur, patch);
}

async function setError(ctx, part, e) {
  const code = L.errorCode(e);
  console.log(`${part === "email" ? "email sync" : "snapshot"}: failed (${code})`);
  try {
    const cur = await loadSheetsMeta(ctx);
    const prev = cur.lastError;
    const fresh = !prev || prev.code !== code || prev.part !== part || ctx.now.getTime() - Date.parse(prev.at || 0) > HEARTBEAT_MS;
    if (fresh) await patchSheetsMeta(ctx, { lastError: { code, part, at: ctx.now.toISOString() } });
  } catch { /* שגיאת כתיבת meta לא מפילה כלום */ }
  return code;
}

async function clearError(ctx, part) {
  const cur = await loadSheetsMeta(ctx);
  if (cur.lastError && cur.lastError.part === part) await patchSheetsMeta(ctx, { lastError: null });
}

const q = (tab) => `'${tab}'`;

// ---- חלק א ----
export async function syncEmailSheet(ctx) {
  const sheetId = (ctx.env || {}).EMAIL_SHEET_ID;
  if (!sheetId) { console.log("email sync: not configured"); return { configured: false }; }
  try {
    const sheets = await getSheets(ctx);
    const values = await sheets.getValues(sheetId, `${q(EMAIL_TAB)}!A1:J`);
    const rows = L.normalizeRows(values);
    const headerJ = String((values[0] || [])[9] || "").trim();

    const stateSnap = await metaDoc(ctx, "emailSync").get();
    countRead(ctx);
    const state = stateSnap.exists ? stateSnap.data() : null;
    const plan = L.planEmailSync({ rows, state, tasks: ctx.tasks });

    if (plan.firstRun) {
      if (!ctx.dryRun) await metaDoc(ctx, "emailSync").set({ keys: plan.knownKeys, initializedAt: ctx.now.toISOString(), updatedAt: ctx.now.toISOString() });
      console.log(`email sync: first run, recorded ${plan.knownKeys.length} existing rows${ctx.dryRun ? " (dry run)" : ""}`);
      await clearError(ctx, "email");
      return { configured: true, firstRun: true, recorded: plan.knownKeys.length };
    }

    const counts = { created: plan.creates.length, closedTasks: plan.closeTasks.length, sheetClosed: plan.writeF.length, deleted: plan.markDeleted.length, adopted: plan.adoptJ.length };
    const writes = []; // { range, values }
    const cell = (col, n, v) => writes.push({ range: `${q(EMAIL_TAB)}!${col}${n}`, values: [[v]] });

    if (!ctx.dryRun) {
      // 1) יצירת משימות: create() — לא דורס מזהה שהאפליקציה תפסה באותו רגע; התנגשות -> המזהה הבא.
      const taken = new Set(ctx.tasks.map((t) => t.id));
      for (const c of plan.creates) {
        let done = false;
        for (let attempt = 0; attempt < 25 && !done; attempt++) {
          const id = L.nextTaskId(taken);
          taken.add(id);
          try {
            await ctx.famRef.collection("tasks").doc(id).create(L.buildTaskFromRow(c.row, id));
            ctx.tasks.push(L.buildTaskFromRow(c.row, id));
            cell("J", c.n, id);
            done = true;
          } catch (e) {
            if (!(e && (e.code === 6 || /ALREADY_EXISTS/.test(String(e.code))))) throw e;
          }
        }
        if (!done) throw Object.assign(new Error("id"), { code: "ID_EXHAUSTED" });
      }
      // 2) מפתחות מוכרים — אחרי היצירה (אם נפל כאן, ההרצה הבאה מוצאת את המשימה לפי emailKey ולא מכפילה).
      await metaDoc(ctx, "emailSync").set({ keys: plan.knownKeys, hold: plan.holdKeys, updatedAt: ctx.now.toISOString() }, { merge: true });
      // 3) סגירת משימות שנסגרו בטבלה
      if (plan.closeTasks.length) {
        const logSnap = await ctx.famRef.collection("updatesLog").get();
        countRead(ctx, logSnap.size);
        const logIds = logSnap.docs.map((d) => d.id);
        const today = L.israelParts(ctx.now).date;
        for (const c of plan.closeTasks) {
          await ctx.famRef.collection("tasks").doc(c.taskId).update({ status: "done", nextCheckDate: null });
          const t = ctx.tasks.find((x) => x.id === c.taskId);
          if (t) { t.status = "done"; t.nextCheckDate = null; }
          const id = L.nextUpdateId(logIds);
          logIds.push(id);
          await ctx.famRef.collection("updatesLog").doc(id).create({ id, entityType: "task", entityId: c.taskId, date: today, author: "מערכת", note: "נסגר בטבלת המיילים" });
        }
      }
      // 4) כתיבה לטבלה (לפי מספר שורה מאותה קריאה; השורה נמצאת בהרצות הבאות לפי J)
      plan.adoptJ.forEach((a) => cell("J", a.n, a.taskId));
      plan.writeF.forEach((w) => cell("F", w.n, "בוצע"));
      plan.markDeleted.forEach((m) => cell("J", m.n, "נמחקה באפליקציה"));
      if (!headerJ) writes.push({ range: `${q(EMAIL_TAB)}!J1`, values: [["Family OS"]] });
      await sheets.writeValues(sheetId, writes);
    }

    // סטטיסטיקה יומית לתמונת המצב
    const today = L.israelParts(ctx.now).date;
    const meta = await loadSheetsMeta(ctx);
    const prevStats = meta.emailStats && meta.emailStats.date === today ? meta.emailStats : { date: today, created: 0, closed: 0 };
    const closedNow = counts.closedTasks + counts.sheetClosed;
    const stats = { date: today, created: prevStats.created + counts.created, closed: prevStats.closed + closedNow, at: L.israelParts(ctx.now).label };
    const stale = !meta.emailStats || ctx.now.getTime() - Date.parse(meta.emailLastRunAt || 0) > HEARTBEAT_MS;
    if (counts.created || closedNow || stale || !meta.emailStats || meta.emailStats.date !== today) {
      await patchSheetsMeta(ctx, { emailStats: stats, emailLastRunAt: ctx.now.toISOString() });
    }
    await clearError(ctx, "email");

    console.log(`email sync: ${counts.created} created, ${counts.closedTasks} closed in app, ${counts.sheetClosed} closed in sheet, ${counts.adopted} linked, ${counts.deleted} deleted${ctx.dryRun ? " (dry run)" : ""}`);
    return { configured: true, ...counts };
  } catch (e) {
    await setError(ctx, "email", e);
    return { configured: true, error: true };
  }
}

// ---- חלק ב ----
export async function writeDailySnapshot(ctx) {
  const sheetId = (ctx.env || {}).SNAPSHOT_SHEET_ID;
  if (!sheetId) { console.log("snapshot: not configured"); return { configured: false }; }
  try {
    const meta = await loadSheetsMeta(ctx);
    const { date: today, minutes } = L.israelParts(ctx.now);
    if (minutes < SNAPSHOT_FROM_MIN || meta.snapshotDate === today) return { configured: true, due: false };

    // projects נטענים רק ביום הכתיבה; tasks ו-shopping כבר נטענו ב-send-push.
    const projSnap = await ctx.famRef.collection("projects").get();
    countRead(ctx, projSnap.size);
    const projects = projSnap.docs.filter((d) => d.id !== "_placeholder").map((d) => ({ ...d.data(), id: d.id }));

    const snap = L.buildSnapshot({
      tasks: ctx.tasks, projects, shopping: ctx.shopping, now: ctx.now, emailStats: meta.emailStats,
      // כשל קודם של תמונת המצב עצמה לא מוצג בה (היא עומדת להצליח); כשל של סנכרון המייל כן.
      lastError: meta.lastError && meta.lastError.part !== "snapshot" ? meta.lastError : null,
    });
    const counts = `tasks ${snap.tasksTab.length - 1}, projects ${snap.projectsTab.length - 1}`;
    if (ctx.dryRun) { console.log(`snapshot: would write (${counts}) (dry run)`); return { configured: true, due: true, dryRun: true }; }

    const sheets = await getSheets(ctx);
    await sheets.ensureTabs(sheetId, SNAPSHOT_TABS);
    const tabs = [[SNAPSHOT_TABS[0], snap.summary], [SNAPSHOT_TABS[1], snap.tasksTab], [SNAPSHOT_TABS[2], snap.projectsTab]];
    for (const [tab, rows] of tabs) {
      await sheets.clear(sheetId, q(tab));
      await sheets.writeValues(sheetId, [{ range: `${q(tab)}!A1`, values: rows }]);
    }
    await patchSheetsMeta(ctx, { snapshotDate: today, lastSnapshotAt: ctx.now.toISOString() });
    await clearError(ctx, "snapshot");
    console.log(`snapshot: written (${counts})`);
    return { configured: true, due: true, written: true };
  } catch (e) {
    await setError(ctx, "snapshot", e);
    return { configured: true, error: true };
  }
}
