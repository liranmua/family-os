// Family OS — לשונית "🏦 קופות" במסך הכספים (Family_OS_Finance_Funds_Brief.md). רק HTML מנתונים שכבר בזיכרון: בלי רשת ובלי אחסון.
// העזרים (עיצוב סכום, כרטיס) מגיעים מ-finance.js. כל טקסט מהגיליון עובר esc.

import { esc } from "./constants.js";
import {
  TABS, fundsSummary, interimSummary, transferViews, balanceFreshness, compareFunds, serialOfDate, dmyOfSerial,
} from "./finance-model.js";

const structure = (title) => `<div class="fa-alert">המבנה של הגיליון השתנה — לא נקראה הלשונית "${esc(title)}".</div>`;

export function fundsView(data, { ils, card, empty, act, today = new Date() }) {
  const lists = data.lists;
  if (!lists) return structure(TABS.lists.title);
  const moves = data.transfers?.rows || null; // null: לא ידוע, ולכן לא מציגים מתוכנן כאפס
  const summary = fundsSummary(lists, moves || []);
  const planned = (n) => (moves ? ils(n) : "—");

  const hero = `<div class="fa-hero">
    <div class="fa-hero-top"><span>סה״כ בקופות</span></div>
    <div class="fa-big">${summary.funds.length ? ils(summary.total.balance) : "—"}</div>
    <div class="fa-hero-boxes fa-static">
      <div><span>מתוכנן להיכנס</span><b>${planned(summary.total.planned)}</b></div>
      <div><span>צפוי אחרי התכנון</span><b>${planned(summary.total.expected)}</b></div>
    </div>
  </div>`;
  const missing = summary.missing
    ? `<div class="fa-alert">ל-${summary.missing} קופות אין יתרה קריאה בגיליון, והן לא נכללות בסה״כ.</div>` : "";

  const fundRow = (f) => `<div class="fa-line">
    <div class="fa-line-main"><b>${esc(f.name)}</b>${f.purpose ? `<span class="mk-sub">${esc(f.purpose)}</span>` : ""}
      <span class="mk-sub">מתוכנן להיכנס ${planned(f.planned)} · צפוי ${planned(f.expected)}</span></div>
    <b class="fa-amount">${ils(f.balance)}</b></div>`;
  const funds = card(`<span>🏦 הקופות</span>`, summary.funds.map(fundRow).join("") || empty("אין מקומות מסוג קופה בגיליון."));

  const buttons = [
    moves ? `<button type="button" class="btn-primary" ${act("transfer-new")}>+ העברת כסף</button>` : "",
    data.updates ? `<button type="button" class="icon-edit-btn" ${act("balance-new")}>+ עדכון יתרה</button>` : "",
  ].join("");
  return hero + (buttons ? `<div class="fa-writes">${buttons}</div>` : "") + matchLine(summary, data, moves, ils) + missing + (moves ? "" : structure(TABS.transfers.title)) +
    funds + (moves ? interimCard(lists, moves, { ils, card }) + transferCards(moves, { ils, card, empty, act }) : "") +
    freshnessCard(lists, data.updates?.rows || null, today, { card, empty, act });
}

function matchLine(summary, data, moves, ils) {
  if (!moves) return "";
  const title = TABS.status.title;
  const res = data.status ? compareFunds(summary, data.status) : null;
  if (!res) return `<div class="fa-alert">לא ניתן לבדוק התאמה: טבלת הקופות ב"${esc(title)}" לא נמצאה.</div>`;
  if (!res.diffs.length) return `<div class="fa-notice">✓ תואם לטבלת "קופות" בגיליון "${esc(title)}".</div>`;
  const what = { balance: "יתרה", planned: "מתוכנן להיכנס", expected: "צפוי אחרי התכנון" };
  const line = (d) => (d.what
    ? `<li>${esc(d.name || "סה״כ")} · ${what[d.what]}: כאן ${ils(d.app)}, בגיליון ${ils(d.sheet)}</li>`
    : `<li>${esc(d.name)}: ${d.app ? "חסרה בטבלה שבגיליון" : "מופיעה רק בטבלה שבגיליון"}</li>`);
  return `<div class="fa-alert">⚠️ לא תואם ל"${esc(title)}":<ul>${res.diffs.map(line).join("")}</ul></div>`;
}

// מוצג רק כשיש בחשבון הביניים כסף.
function interimCard(lists, moves, { ils, card }) {
  const s = interimSummary(lists, moves);
  if (!s.found) return `<div class="fa-alert">לא נמצא חשבון ביניים ב"${esc(TABS.lists.title)}".</div>`;
  const rows = s.rows.filter((r) => r.has > 0);
  if (!rows.length) return "";
  const row = (r) => `<div class="fa-line">
    <div class="fa-line-main"><span>${esc(r.purpose || "בלי ייעוד")}</span>${r.plannedOut ? `<span class="mk-sub">מתוכנן לצאת ${ils(r.plannedOut)}</span>` : ""}</div>
    <b class="fa-amount">${ils(r.has)}</b></div>`;
  const total = rows.reduce((sum, r) => sum + r.has, 0);
  return card(`<span>⏳ בחשבון הביניים</span><b>${ils(total)}</b>`, `<div class="mk-sub">כסף שמחכה להעברה לקופה</div>${rows.map(row).join("")}`);
}

function transferCards(moves, { ils, card, empty, act }) {
  const views = transferViews(moves);
  const row = (t, action = "") => `<div class="fa-line">
    <div class="fa-line-main"><span><bdi>${esc(t.from)}</bdi> ← <bdi>${esc(t.to)}</bdi></span>
      <span class="mk-sub">${[dmyOfSerial(t.serial), esc(t.purpose), esc(t.status)].filter(Boolean).join(" · ")}</span></div>
    <div class="fa-line-end"><b class="fa-amount">${ils(t.amount)}</b>${action}</div></div>`;
  const doneButton = (t) => `<button type="button" class="icon-edit-btn fa-small" ${act("transfer-done", { row: t.row })}>✓ בוצע</button>`;
  return (views.planned.length ? card(`<span>🗓️ תנועות מתוכננות</span>`, views.planned.map((t) => row(t, doneButton(t))).join("")) : "") +
    card(`<span>↔️ תנועות אחרונות</span>`, views.recent.map((t) => row(t)).join("") || empty("אין תנועות."));
}

function freshnessCard(lists, updates, today, { card, empty, act }) {
  const title = `<span>🕒 מתי עודכנה כל יתרה</span>`;
  if (!updates) return card(title, structure(TABS.updates.title));
  const todaySerial = serialOfDate(today.getFullYear(), today.getMonth(), today.getDate());
  // ישנים בראש, ובתוכם הישן ביותר (ומי שלא עודכן אף פעם) ראשון.
  const age = (x) => (x.days === null ? Infinity : x.days);
  const items = balanceFreshness(lists, updates, todaySerial).sort((a, b) => b.stale - a.stale || (a.stale ? age(b) - age(a) : 0));
  const stale = items.filter((x) => x.stale).length;
  const row = (x) => `<div class="fa-line">
    <div class="fa-line-main"><span>${esc(x.name)}</span><span class="mk-sub">${[esc(x.frequency), x.last === null ? "לא עודכן" : `עודכן ${dmyOfSerial(x.last)}`].filter(Boolean).join(" · ")}</span></div>
    <div class="fa-line-end">${x.stale ? `<span class="fa-tag fa-stale">לא עדכני</span>` : `<span class="mk-sub">✓</span>`}
      <button type="button" class="icon-edit-btn fa-small" ${act("balance-new", { item: x.name })} aria-label="עדכון יתרה: ${esc(x.name)}">✏️</button></div></div>`;
  return card(`${title}${stale ? `<span class="fa-tag fa-stale">${stale} לעדכון</span>` : ""}`, items.map(row).join("") || empty("אין פריטים לעדכון."));
}
