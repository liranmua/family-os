// Family OS — קריאה וכתיבה של גיליון הכספים (Sheets API). בלי DOM ובלי אחסון; fetch והטוקן מוזרקים, כדי שאפשר לבדוק את מצבי הכשל.
// כללים (Family_OS_Finance_App_Brief.md › כתיבה לגיליון):
//  • לפני כל כתיבה קוראים מחדש; אם מה שהמשתמש ראה כבר שונה בגיליון — לא כותבים ("conflict").
//  • רשומה מאותרת לפי "מזהה", לא לפי מספר שורה. טקסט נכתב ב-RAW (לא מתפרש כנוסחה); תאריך/חודש כמספר סריאלי.
//  • כל כתיבה נרשמת ב"יומן שינויים". כישלון ברישום לא מוסתר (logFailed).
//  • שום שם, סכום או מזהה לא נכתב ל-console.

import {
  TABS, rangeOf, EXTRA_HEADER_ROW, APP_SOURCE, TYPE, EXTRA_KIND,
  parseItems, parseRecords, parseExtra, parsePlaces, parseLog, parseYearView,
  parseLists, parseTransfers, parseUpdates, parseStatusFunds,
  STATUS, UPDATE_KIND, isFundPlace, transferError, balanceError, sameTransfer, findPlanned, lastBalance,
  buildModel, recordsOf, fixedRowFor, amountError, noteError, validMonth, labelError,
  serialOfMonth, monthLabel, sheetSerialNow, colLetter, dmyOfSerial,
} from "./finance-model.js";

const API = "https://sheets.googleapis.com/v4/spreadsheets";
const PARSERS = { items: parseItems, records: parseRecords, extra: parseExtra, places: parsePlaces, log: parseLog, yearView: parseYearView,
  lists: parseLists, transfers: parseTransfers, updates: parseUpdates, status: parseStatusFunds };

class Fail extends Error {
  constructor(result) { super(result.status); this.result = result; }
}
const fail = (status, extra) => { throw new Fail({ status, ...extra }); };

export function createFinanceClient({ getSheetId, fetchImpl, getToken, invalidateToken, now = () => new Date() }) {
  let info = null; // {timeZone, sheetIds: Map title->gid}

  // בקשה אחת; 401 → טוקן חדש וניסיון חוזר לאותה בקשה בלבד (בקשה שנדחתה ב-401 לא בוצעה, ולכן אין כפילות).
  async function request(path, { method = "GET", body } = {}) {
    const id = encodeURIComponent(getSheetId());
    for (let attempt = 0; ; attempt++) {
      const token = await getToken();
      if (!token) return { ok: false, status: 401, text: "" };
      let res, text;
      try {
        res = await fetchImpl(`${API}/${id}${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        text = await res.text();
      } catch (_) {
        return { ok: false, status: 0, text: "" };
      }
      if (res.status === 401 && attempt === 0) { invalidateToken(); continue; }
      let json = null;
      try { json = JSON.parse(text); } catch (_) { /* גוף לא-JSON */ }
      return { ok: res.ok && json !== null, status: res.status, text, json };
    }
  }

  async function get(path) {
    const r = await request(path);
    if (!r.ok) fail("error", { httpStatus: r.status, body: r.text });
    return r.json;
  }
  // כתיבה: בלי תשובה מהשרת לא יודעים אם בוצעה.
  async function send(path, body) {
    const r = await request(path, { method: "POST", body });
    if (!r.ok) fail(r.status === 0 ? "unknown" : "error", { httpStatus: r.status });
    return r.json;
  }

  async function loadInfo() {
    const meta = await get("?fields=properties.timeZone,sheets.properties(title,sheetId)");
    info = {
      timeZone: meta.properties?.timeZone || "",
      sheetIds: new Map((meta.sheets || []).map((s) => [s.properties.title, s.properties.sheetId])),
    };
    return info;
  }

  // קורא כמה לשוניות יחד. לשונית חסרה / כותרות חסרות → null לאותו חלק בלבד.
  async function readTabs(keys) {
    if (!info || keys.some((k) => !info.sheetIds.has(TABS[k].title))) await loadInfo();
    const present = keys.filter((k) => info.sheetIds.has(TABS[k].title));
    const out = Object.fromEntries(keys.map((k) => [k, k === "places" ? { fixed: null, labels: null } : null]));
    if (!present.length) return out;
    const json = await get(`/values:batchGet?${present.map((k) => `ranges=${encodeURIComponent(rangeOf(TABS[k]))}`).join("&")}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
    present.forEach((k, i) => { out[k] = PARSERS[k](json.valueRanges?.[i]?.values || []); });
    return out;
  }

  // כל כתיבה עוברת כאן: שגיאה מוגדרת → תוצאה, לא חריגה.
  async function run(op) {
    try {
      return await op();
    } catch (e) {
      if (e instanceof Fail) return e.result;
      return { status: "error", httpStatus: 0 };
    }
  }

  const append = (tab, a1, rows) =>
    send(`/values/${encodeURIComponent(rangeOf(tab, a1))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: rows });
  const writeCells = (data) => send("/values:batchUpdate", { valueInputOption: "RAW", data });
  const deleteRow = (title, row) =>
    send(":batchUpdate", { requests: [{ deleteDimension: { range: { sheetId: info.sheetIds.get(title), dimension: "ROWS", startIndex: row - 1, endIndex: row } } }] });
  const rowFromRange = (updatedRange) => Number(/![A-Z]+(\d+)/.exec(updatedRange || "")?.[1]) || null;

  // ---- יומן ----
  // entries: {action, tab, cell, item, month, before, after}. מחזיר false אם הרישום לא הצליח.
  async function writeLog(logInfo, entries) {
    try {
      if (!logInfo) return false;
      const c = logInfo.cols;
      const width = Math.max(...Object.values(c)) + 1;
      const time = sheetSerialNow(now(), info.timeZone);
      const rows = entries.map((e) => {
        const row = Array(width).fill("");
        row[c.time] = time;
        row[c.action] = e.action;
        row[c.sheet] = e.tab.title;
        row[c.cell] = e.cell || "";
        row[c.item] = e.item || "";
        row[c.month] = e.month || "";
        row[c.before] = e.before ?? "";
        row[c.after] = e.after ?? "";
        return row;
      });
      await append(TABS.log, "A1", rows);
      return true;
    } catch (_) {
      return false;
    }
  }
  const done = async (logInfo, entries, extra = {}) => ({ status: "ok", logFailed: !(await writeLog(logInfo, entries)), ...extra });

  const logValue = (amount, note) => (note ? `${amount} | ${note}` : amount);

  async function fresh(keys) {
    const data = await readTabs([...keys, "log"]);
    for (const k of keys) if (k !== "places" && !data[k]) fail("structure", { part: TABS[k].title });
    return data;
  }

  function findById(records, id) {
    const found = records.rows.filter((r) => r.id === id);
    if (!found.length) fail("notFound");
    if (found.length > 1) fail("duplicate");
    return found[0];
  }
  const sameRecord = (row, x) => row.mi === x.mi && row.item === x.item && row.amount === x.amount && row.note === x.note;

  function checkValues(items, c) {
    const item = items.find((i) => i.name === c.item);
    if (!item) fail("invalid", { reason: "הפריט לא קיים בלשונית פריטים" });
    if (!validMonth(c.mi)) fail("invalid", { reason: "חודש לא תקין" });
    const bad = amountError(c.amount, item.group) || noteError(c.note);
    if (bad) fail("invalid", { reason: bad });
  }

  // ---- רשומות חודשיות ----
  // changes: {type:"add", mi, item, amount, note, allowExisting?} | {type:"update", id, expected:{mi,item,amount,note}, next:{mi,item,amount,note}, allowExisting?}
  // הכול נבדק מול קריאה טרייה לפני שכותבים משהו; אם משהו לא תקין — לא נכתב כלום.
  function saveRecords(changes) {
    return run(async () => {
      const data = await fresh(["items", "records"]);
      const { cols, rows } = data.records;
      const model = buildModel(data);
      const adds = [], updates = [];
      for (const c of changes) {
        if (c.type === "add") {
          checkValues(data.items, c);
          const existing = recordsOf(model, c.item, c.mi);
          if (existing.length && !c.allowExisting) fail("exists", { item: c.item, mi: c.mi, existing });
          adds.push(c);
        } else {
          checkValues(data.items, c.next);
          const row = findById(data.records, c.id);
          if (!sameRecord(row, c.expected)) fail("conflict", { current: row });
          const moved = c.next.mi !== row.mi || c.next.item !== row.item;
          const existing = moved ? recordsOf(model, c.next.item, c.next.mi) : [];
          if (existing.length && !c.allowExisting) fail("exists", { item: c.next.item, mi: c.next.mi, existing });
          if (sameRecord(row, c.next)) continue;
          updates.push({ ...c, row });
        }
      }
      if (!adds.length && !updates.length) return { status: "ok", unchanged: true, logFailed: false };

      const log = [];
      let added = 0;
      if (adds.length) {
        let max = rows.reduce((m, r) => Math.max(m, Number(/^R(\d+)$/.exec(r.id)?.[1]) || 0), 0);
        const width = Math.max(...Object.values(cols)) + 1;
        const ids = [];
        const values = adds.map((c) => {
          const id = `R${String(++max).padStart(6, "0")}`;
          ids.push(id);
          const row = Array(width).fill("");
          row[cols.month] = serialOfMonth(c.mi);
          row[cols.item] = c.item;
          row[cols.amount] = c.amount;
          row[cols.note] = c.note || "";
          row[cols.source] = APP_SOURCE;
          row[cols.id] = id;
          return row;
        });
        const res = await append(TABS.records, "A1", values);
        added = adds.length;
        const first = rowFromRange(res.updates?.updatedRange);
        const finalIds = await ensureUniqueIds(cols, ids, max).catch(() => ids);
        adds.forEach((c, i) => log.push({
          action: "הוספה", tab: TABS.records, cell: `${first ? colLetter(cols.amount) + (first + i) : ""} (${finalIds[i]})`.trim(),
          item: c.item, month: monthLabel(c.mi), before: "", after: logValue(c.amount, c.note),
        }));
      }
      if (updates.length) {
        const cellData = [];
        for (const u of updates) {
          const put = (col, v) => cellData.push({ range: rangeOf(TABS.records, `${colLetter(col)}${u.row.row}`), values: [[v]] });
          if (u.next.mi !== u.row.mi) put(cols.month, serialOfMonth(u.next.mi));
          if (u.next.item !== u.row.item) put(cols.item, u.next.item);
          if (u.next.amount !== u.row.amount) put(cols.amount, u.next.amount);
          if (u.next.note !== u.row.note) put(cols.note, u.next.note);
        }
        try {
          await writeCells(cellData);
        } catch (e) {
          if (!added || !(e instanceof Fail)) throw e;
          await writeLog(data.log, log); // ההוספות כבר בגיליון — נרשמות ביומן גם כשהעדכון נכשל
          return { ...e.result, added };
        }
        for (const u of updates) {
          const moved = u.next.mi !== u.row.mi || u.next.item !== u.row.item;
          const noteChanged = u.next.note !== u.row.note;
          log.push({
            action: "עריכה", tab: TABS.records, cell: `${colLetter(cols.amount)}${u.row.row} (${u.id})`,
            item: u.next.item, month: monthLabel(u.next.mi),
            before: moved ? `${u.row.item} · ${monthLabel(u.row.mi)} · ${u.row.amount}` : noteChanged ? logValue(u.row.amount, u.row.note) : u.row.amount,
            after: noteChanged ? logValue(u.next.amount, u.next.note) : u.next.amount,
          });
        }
      }
      return done(data.log, log, { added, updated: updates.length });
    });
  }

  // שני מכשירים שהוסיפו באותו רגע עלולים לקבל אותו מזהה: קוראים את עמודת המזהה, ומחליפים את שלנו אם נוצרה כפילות.
  async function ensureUniqueIds(cols, ids, max) {
    const col = colLetter(cols.id);
    const json = await get(`/values/${encodeURIComponent(rangeOf(TABS.records, `${col}1:${col}20000`))}`);
    const all = (json.values || []).map((r) => String(r[0] ?? ""));
    const out = [...ids], fixes = [];
    let next = all.reduce((m, v) => Math.max(m, Number(/^R(\d+)$/.exec(v)?.[1]) || 0), max);
    ids.forEach((id, i) => {
      if (all.indexOf(id) === all.lastIndexOf(id)) return;
      out[i] = `R${String(++next).padStart(6, "0")}`;
      fixes.push({ range: rangeOf(TABS.records, `${col}${all.lastIndexOf(id) + 1}`), values: [[out[i]]] });
    });
    if (fixes.length) await writeCells(fixes);
    return out;
  }

  function deleteRecord(id, expected) {
    return run(async () => {
      await loadInfo();
      const data = await fresh(["records"]);
      const row = findById(data.records, id);
      if (!sameRecord(row, expected)) fail("conflict", { current: row });
      // בדיקה חוזרת רגע לפני המחיקה: באותה שורה עדיין אותו מזהה.
      const col = colLetter(data.records.cols.id);
      const check = await get(`/values/${encodeURIComponent(rangeOf(TABS.records, `${col}${row.row}`))}`);
      if (String(check.values?.[0]?.[0] ?? "") !== id) fail("conflict", {});
      await deleteRow(TABS.records.title, row.row);
      return done(data.log, [{ action: "מחיקה", tab: TABS.records, cell: `שורה ${row.row} (${id})`, item: row.item, month: monthLabel(row.mi), before: logValue(row.amount, row.note), after: "" }]);
    });
  }

  // ---- סכום קבוע מהחודש הזה והלאה ----
  // expected = הסכום הקבוע התקף שהמשתמש ראה לחודש (null = לא היה).
  function setFixed({ item, mi, amount, note = "", expected }) {
    return run(async () => {
      const data = await fresh(["items", "places"]);
      const table = data.places.fixed;
      if (!table) fail("structure", { part: TABS.places.title });
      const def = data.items.find((i) => i.name === item);
      if (!def || def.type !== TYPE.fixed) fail("invalid", { reason: "אפשר לקבוע סכום קבוע רק לפריט מסוג קבוע" });
      if (!validMonth(mi)) fail("invalid", { reason: "חודש לא תקין" });
      const bad = amountError(amount, def.group) || noteError(note);
      if (bad) fail("invalid", { reason: bad });
      const current = fixedRowFor({ fixedRows: table.rows }, item, mi);
      if ((current ? current.amount : null) !== expected) fail("conflict", { current: current || null });

      // שורה קיימת עם אותו "בתוקף מחודש" מתעדכנת: הגיליון לוקח את הראשונה, כך ששורה נוספת לא הייתה משפיעה.
      const same = table.rows.find((r) => r.item === item && r.serial === serialOfMonth(mi));
      const target = same || table.rows.find((r) => r.empty);
      if (!target) fail("full");
      const at = (k) => colLetter(table.col + k);
      if (same) {
        if (same.amount === amount && (!note || note === same.note)) return { status: "ok", unchanged: true, logFailed: false };
        const cells = [{ range: rangeOf(TABS.places, `${at(1)}${same.row}`), values: [[amount]] }];
        if (note) cells.push({ range: rangeOf(TABS.places, `${at(3)}${same.row}`), values: [[note]] });
        await writeCells(cells);
      } else {
        await writeCells([{ range: rangeOf(TABS.places, `${at(0)}${target.row}:${at(3)}${target.row}`), values: [[item, amount, serialOfMonth(mi), note]] }]);
      }
      return done(data.log, [{ action: "סכום קבוע", tab: TABS.places, cell: `${at(1)}${target.row}`, item, month: monthLabel(mi), before: current ? current.amount : "", after: amount }]);
    });
  }

  // ---- הכנסות והוצאות נוספות ----
  // לשורות כאן אין מזהה: מאתרים לפי כל התוכן (אותה שורה אם לא זזה; אחרת שורה יחידה זהה).
  const sameExtra = (r, x) => r.serial === x.serial && r.type === x.type && r.label === x.label && r.amount === x.amount && r.note === x.note;
  function findExtra(extra, expected) {
    const inPlace = extra.rows.find((r) => r.row === expected.row && sameExtra(r, expected));
    if (inPlace) return inPlace;
    const same = extra.rows.filter((r) => sameExtra(r, expected));
    if (same.length !== 1) fail("conflict", {});
    return same[0];
  }
  const extraText = (x) => [dmyOfSerial(x.serial), x.type, x.label, x.amount, x.note].filter((v) => v !== "" && v != null).join(" | ");

  // entry = {serial, type, label, amount, note}; newLabel=true → התווית נוספת לרשימה. expected (עם row) = עריכה.
  function saveExtra({ entry, newLabel = false, expected = null }) {
    return run(async () => {
      const data = await fresh(["extra", "places"]);
      const labels = data.places.labels;
      if (!labels) fail("structure", { part: TABS.places.title });
      if (entry.type !== EXTRA_KIND.income && entry.type !== EXTRA_KIND.expense) fail("invalid", { reason: "סוג לא תקין" });
      if (typeof entry.serial !== "number" || !Number.isFinite(entry.serial)) fail("invalid", { reason: "תאריך לא תקין" });
      const bad = amountError(entry.amount, null) || noteError(entry.note);
      if (bad) fail("invalid", { reason: bad });
      const label = String(entry.label || "").trim();
      let labelRow = null;
      if (newLabel) {
        const badLabel = labelError(label, labels.list);
        if (badLabel) fail("invalid", { reason: badLabel });
        labelRow = labels.rows.find((r) => !r.label);
        if (!labelRow) fail("full");
      } else if (!labels.list.includes(label) && label !== expected?.label) fail("invalid", { reason: "התווית לא ברשימה" });

      const { cols } = data.extra;
      const row = expected ? findExtra(data.extra, expected) : null;
      const next = { ...entry, label };
      if (row && sameExtra(row, next)) return { status: "ok", unchanged: true, logFailed: false };

      const log = [];
      if (labelRow) {
        const cellName = `${colLetter(labels.col)}${labelRow.row}`;
        await writeCells([{ range: rangeOf(TABS.places, cellName), values: [[label]] }]);
        log.push({ action: "תווית חדשה", tab: TABS.places, cell: cellName, after: label });
      }
      if (row) {
        const cells = [];
        const put = (col, v) => cells.push({ range: rangeOf(TABS.extra, `${colLetter(col)}${row.row}`), values: [[v]] });
        for (const [key, col] of [["serial", cols.date], ["type", cols.type], ["label", cols.label], ["amount", cols.amount], ["note", cols.note]]) {
          if (next[key] !== row[key]) put(col, next[key]);
        }
        await writeCells(cells);
        log.push({ action: "עריכה", tab: TABS.extra, cell: `שורה ${row.row}`, item: label, month: dmyOfSerial(next.serial).slice(3), before: extraText(row), after: extraText(next) });
      } else {
        const width = Math.max(...Object.values(cols)) + 1;
        const values = Array(width).fill("");
        values[cols.date] = next.serial;
        values[cols.type] = next.type;
        values[cols.label] = next.label;
        values[cols.amount] = next.amount;
        values[cols.note] = next.note || "";
        values[cols.by] = `${APP_SOURCE} ${dmyOfSerial(Math.floor(sheetSerialNow(now(), info.timeZone)))}`;
        const res = await append(TABS.extra, `A${EXTRA_HEADER_ROW}`, [values]);
        const at = rowFromRange(res.updates?.updatedRange);
        log.push({ action: "הוספה", tab: TABS.extra, cell: at ? `שורה ${at}` : "", item: label, month: dmyOfSerial(next.serial).slice(3), before: "", after: extraText(next) });
      }
      return done(data.log, log);
    });
  }

  function deleteExtra(expected) {
    return run(async () => {
      await loadInfo();
      const data = await fresh(["extra"]);
      const row = findExtra(data.extra, expected);
      await deleteRow(TABS.extra.title, row.row);
      return done(data.log, [{ action: "מחיקה", tab: TABS.extra, cell: `שורה ${row.row}`, item: row.label, month: dmyOfSerial(row.serial).slice(3), before: extraText(row), after: "" }]);
    });
  }

  // ---- קופות: העברה, סימון "בוצע", עדכון יתרה. בלי מחיקה ----
  // היתרה של קופה מחושבת בגיליון: קוראים שוב אחרי הכתיבה, ומחזירים את הקופות שהיתרה שלהן לא זזה. לא מחשבים בעצמנו.
  async function uncountedFunds(before, names) {
    try {
      const { lists } = await readTabs(["lists"]);
      if (!lists) return [];
      const balance = (l, name) => l.places.find((p) => p.name === name)?.balance ?? null;
      return names.filter((n) => isFundPlace(before, n) && balance(before, n) !== null && balance(before, n) === balance(lists, n));
    } catch (_) {
      return []; // הכתיבה הצליחה; הטעינה שאחריה תציג את מה שיש
    }
  }
  const moveText = (t) => `${t.from} ← ${t.to}`;
  const monthOfDate = (serial) => dmyOfSerial(serial).slice(3);

  // transfer = {serial, from, to, amount, purpose, status, note}
  function addTransfer({ transfer, allowDuplicate = false }) {
    return run(async () => {
      const data = await fresh(["transfers", "lists"]);
      const t = { ...transfer, note: String(transfer.note || "").trim() };
      const bad = transferError(data.lists, t);
      if (bad) fail("invalid", { reason: bad });
      const twin = data.transfers.rows.find((r) => sameTransfer(r, t));
      if (twin && !allowDuplicate) fail("exists", { existingStatus: twin.status });

      const { cols, headerRow } = data.transfers;
      const row = Array(Math.max(...Object.values(cols)) + 1).fill(null);
      row[cols.date] = t.serial;
      row[cols.from] = t.from;
      row[cols.to] = t.to;
      row[cols.amount] = t.amount;
      row[cols.purpose] = t.purpose;
      row[cols.status] = t.status;
      row[cols.note] = t.note || null;
      const res = await append(TABS.transfers, `A${headerRow}`, [row]);
      const at = rowFromRange(res.updates?.updatedRange);
      const uncounted = t.status === STATUS.done ? await uncountedFunds(data.lists, [t.from, t.to]) : [];
      return done(data.log, [{
        action: "העברה", tab: TABS.transfers, cell: at ? `${colLetter(cols.amount)}${at}` : "", item: moveText(t), month: monthOfDate(t.serial),
        before: "", after: [t.amount, t.purpose, t.status, t.note].filter(Boolean).join(" | "),
      }], { uncounted });
    });
  }

  // expected = השורה המתוכננת כפי שהמשתמש ראה אותה. משתנה רק תא הסטטוס.
  function markTransferDone(expected) {
    return run(async () => {
      const data = await fresh(["transfers", "lists"]);
      if (!data.lists.statuses.includes(STATUS.done)) fail("structure", { part: TABS.lists.title });
      const row = findPlanned(data.transfers.rows, expected);
      if (!row) fail("conflict", {});
      const cell = `${colLetter(data.transfers.cols.status)}${row.row}`;
      await writeCells([{ range: rangeOf(TABS.transfers, cell), values: [[STATUS.done]] }]);
      const uncounted = await uncountedFunds(data.lists, [row.from, row.to]);
      return done(data.log, [{ action: "סימון בוצע", tab: TABS.transfers, cell, item: moveText(row), month: monthOfDate(row.serial), before: STATUS.planned, after: STATUS.done }], { uncounted });
    });
  }

  // update = {serial, item, value, note}. עמודות ייעוד וטווח לא נכתבות (null): הגיליון ממלא אותן בנוסחה.
  function addBalanceUpdate(update) {
    return run(async () => {
      const data = await fresh(["updates", "lists"]);
      const u = { ...update, note: String(update.note || "").trim() };
      const bad = balanceError(data.lists, u);
      if (bad) fail("invalid", { reason: bad });
      const previous = lastBalance(data.updates.rows, u.item);

      const { cols, headerRow } = data.updates;
      const row = Array(Math.max(...Object.values(cols)) + 1).fill(null);
      row[cols.date] = u.serial;
      row[cols.kind] = UPDATE_KIND.balance;
      row[cols.item] = u.item;
      row[cols.value] = u.value;
      row[cols.source] = APP_SOURCE;
      row[cols.note] = u.note || null;
      const res = await append(TABS.updates, `A${headerRow}`, [row]);
      const at = rowFromRange(res.updates?.updatedRange);
      return done(data.log, [{
        action: "עדכון יתרה", tab: TABS.updates, cell: at ? `${colLetter(cols.value)}${at}` : "", item: u.item, month: monthOfDate(u.serial),
        before: previous?.value ?? "", after: logValue(u.value, u.note),
      }]);
    });
  }

  // ---- טעינה למסך ----
  async function load() {
    return run(async () => {
      await loadInfo();
      const data = await readTabs(["items", "records", "extra", "places", "yearView", "lists", "transfers", "updates", "status"]);
      return { status: "ok", data };
    });
  }

  return { load, saveRecords, deleteRecord, setFixed, saveExtra, deleteExtra, addTransfer, markTransferDone, addBalanceUpdate };
}
