// Family OS — שורת משימה משותפת (מסך הבית + מסך המשימות המלא).
// מקור אחד לשורה, לפעולות (סטטוס / ✓ בוצע / עריכה) ולזרימת "ממתין" (חובה תאריך בדיקה).
// אין כאן לוגיקת דחיפות חדשה — הכול מ-constants.js (isTaskUrgent / isTaskSnoozed / isCheckDue / isValidityUrgent).

import { state, upsert } from "./state.js";
import {
  EMAIL_TO_NAME, STATUS_LABEL, STATUS_ORDER, formatDateDisplay, todayStr, esc,
  isTaskSnoozed, isCheckDue, isValidityUrgent, validityLabel,
} from "./constants.js";
import { currentUser } from "./auth.js";
import { openItemForm, openTaskDetail } from "./forms.js";
import { toast, showUndoToast } from "./toast.js";

let waitingFor = null; // מזהה משימה שמחכה לתאריך בדיקה (בחירת "ממתין")
let waitingDate = "";
let rerender = () => {};
export function setTaskRowRerender(fn) { rerender = fn; }
export function resetTaskWaiting() { waitingFor = null; waitingDate = ""; }
// הבית והמסך המלא מציגים קבוצות שונות של משימות — לכן לא מנקים לפי רשימה מסוימת, רק כשהמשימה נמחקה/הושלמה.
export function pruneTaskWaiting() {
  if (!waitingFor) return;
  const t = state.tasks.find((x) => x.id === waitingFor);
  if (!t || t.status === "done") resetTaskWaiting();
}

export const myName = () => {
  const u = currentUser();
  return (u && u.email && EMAIL_TO_NAME[u.email]) || null;
};
export const chip = (text, tone = "neutral") => `<span class="h-chip h-chip-${tone}">${esc(text)}</span>`;

const mailIcon = (t) => (t.source === "email" ? `<span class="h-mail" title="מהמייל" aria-label="מהמייל">📧</span> ` : "");
const EDIT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 6.5 4 4"/></svg>`;

// opts.full — מסך המשימות המלא (תגית יעד עתידי / ממתין / תתי-משימות); opts.group — "project" | "category": התגית של הקבוצה לא חוזרת בשורה.
export function taskRowHtml(t, { full = false, group = null, project = null } = {}) {
  const today = todayStr();
  const me = myName();
  const overdue = t.dueDate && t.dueDate < today;
  const checkDue = isCheckDue(t, today);
  const snoozed = isTaskSnoozed(t, today);
  const subs = t.subtasks || [];
  const chips = [
    t.priority === "דחוף" ? chip("דחוף", "danger") : "",
    overdue ? chip("באיחור", "danger") : t.dueDate === today ? chip("יעד: היום") : full && t.dueDate ? chip(`יעד: ${formatDateDisplay(t.dueDate)}`) : "",
    t.dueTime ? chip(t.dueTime) : "",
    isValidityUrgent(t, today) ? chip(validityLabel(t, today), "warn") : full && t.validUntil ? chip(`תוקף עד ${formatDateDisplay(t.validUntil)}`) : "",
    checkDue ? chip("זמן לבדוק מול הגורם", "warn") : "",
    full && snoozed ? chip(`ממתין · בדיקה ${formatDateDisplay(t.nextCheckDate)}`, "warn") : "",
    project && group !== "project" ? chip(`פרויקט: ${project.name}`) : "",
    t.category && group !== "category" ? chip(t.category) : "",
    me && t.owner && t.owner !== me ? chip(t.owner) : "",
    full && subs.length ? chip(`${subs.filter((s) => s.done).length}/${subs.length} תתי-משימות`) : "",
  ].join("");
  const dot = checkDue || snoozed ? "waiting" : t.priority === "דחוף" || overdue ? "urgent" : "normal";
  const selected = waitingFor === t.id ? "waiting" : t.status;
  return `<li class="h-task" data-task="${esc(t.id)}">
    <span class="h-dot ${dot}"></span>
    <div class="h-task-main">
      <button type="button" class="h-task-title" data-act="open">${mailIcon(t)}${esc(t.name)}</button>
      <div class="h-task-meta">${chips}</div>
    </div>
    <div class="h-task-actions">
      <select class="h-status" data-act="status" aria-label="סטטוס: ${esc(t.name)}">${STATUS_ORDER.map((s) => `<option value="${s}" ${s === selected ? "selected" : ""}>${STATUS_LABEL[s]}</option>`).join("")}</select>
      <button type="button" class="h-done" data-act="done">✓ בוצע</button>
      <button type="button" class="h-edit" data-act="edit" aria-label="עריכה: ${esc(t.name)}" title="עריכה">${EDIT_ICON}</button>
    </div>
    ${checkDue && waitingFor !== t.id ? `<div class="h-wait"><button type="button" class="icon-edit-btn" data-act="redate">תאריך בדיקה חדש</button></div>` : ""}
    ${waitingFor === t.id
      ? `<div class="h-wait"><label>תאריך בדיקה הבא <input type="date" data-act="wait-date" value="${esc(waitingDate)}"></label>
          <button type="button" class="btn-primary" data-act="wait-save">שמירה</button>
          <button type="button" class="btn-secondary" data-act="wait-cancel">ביטול</button></div>`
      : ""}
  </li>`;
}

// משימה שהושלמה: רק שם (מחוק) ועריכה — פתיחה מחדש דרך כרטיס העריכה.
export function doneTaskRowHtml(t) {
  return `<li class="h-task h-task-done" data-task="${esc(t.id)}">
    <span class="h-dot done"></span>
    <div class="h-task-main"><button type="button" class="h-task-title" data-act="open">${mailIcon(t)}${esc(t.name)}</button></div>
    <div class="h-task-actions"><button type="button" class="h-edit" data-act="edit" aria-label="עריכה: ${esc(t.name)}" title="עריכה">${EDIT_ICON}</button></div>
  </li>`;
}

async function markDone(t) {
  const previous = { ...t };
  await upsert("task", { ...t, status: "done", nextCheckDate: null });
  showUndoToast(`✓ בוצע: ${t.name}`, () => upsert("task", previous));
}

async function changeStatus(t, status) {
  if (status === "done") { resetTaskWaiting(); await markDone(t); return; }
  if (status === "waiting") { // "ממתין" מחייב תאריך בדיקה — אחרת המשימה לא תחזור להזכיר
    waitingFor = t.id;
    waitingDate = t.nextCheckDate && t.nextCheckDate > todayStr() ? t.nextCheckDate : "";
    rerender();
    return;
  }
  resetTaskWaiting();
  await upsert("task", { ...t, status, nextCheckDate: null });
  toast(`הסטטוס עודכן: ${STATUS_LABEL[status]}`);
}

async function saveWaiting(t) {
  if (!waitingDate) { toast("צריך לבחור תאריך בדיקה"); return; }
  const date = waitingDate;
  resetTaskWaiting();
  const updated = { ...t, status: "waiting", nextCheckDate: date };
  await upsert("task", updated);
  toast(isTaskSnoozed(updated) ? `ממתין — יחזור להופיע ב-${formatDateDisplay(date)}` : "ממתין — תאריך הבדיקה הגיע");
  rerender();
}

// מחווט את כל שורות [data-task] בתוך root. state.tasks נקרא טרי בכל פעולה.
export function wireTaskRows(root) {
  root.querySelectorAll("[data-task]").forEach((li) => {
    const id = li.dataset.task;
    const task = () => state.tasks.find((x) => x.id === id);
    const on = (act, evt, fn) => li.querySelectorAll(`[data-act="${act}"]`).forEach((n) => n.addEventListener(evt, (e) => { const t = task(); if (t) fn(t, e); }));
    on("open", "click", () => openTaskDetail(id));
    on("edit", "click", () => openItemForm("task", id));
    on("done", "click", (t) => { resetTaskWaiting(); markDone(t); });
    on("status", "change", (t, e) => changeStatus(t, e.target.value));
    on("redate", "click", (t) => changeStatus(t, "waiting"));
    on("wait-date", "input", (_t, e) => { waitingDate = e.target.value; });
    on("wait-save", "click", saveWaiting);
    on("wait-cancel", "click", () => { resetTaskWaiting(); rerender(); });
  });
}

