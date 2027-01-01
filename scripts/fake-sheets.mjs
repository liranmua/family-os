// גיליון מדומה בזיכרון (תחליף ל-Sheets API) לבדיקות של מסך הכספים. כל הנתונים בדויים (הריפו ציבורי).
// עובד גם ב-node וגם בדפדפן. hook(req) יכול להחזיר {status, body} (תשובת שגיאה), "throw" (אין רשת) או null.

import { serialOfDate } from "../app/js/finance-model.js";

const day = (y, m, d = 1) => serialOfDate(y, m - 1, d);

// לשונית "קופות": תנועות, עדכונים ו"מצב כספים" (בדוי לגמרי).
function fundTabs() {
  const jan = day(2026, 1, 1);
  const move = (from, to, amount, purpose, status, serial = jan, note = "") => [serial, from, to, amount, purpose, status, note];
  const inter = "ביניים (מעבר)";
  const outside = "מקור חיצוני";
  return {
    "תנועות כסף": [
      ["תנועות כסף"], ["הסבר"], [],
      ["תאריך", "מ־", "אל־", "סכום", "ייעוד", "סטטוס", "הערה"],
      move(outside, 'עו"ש', 9731, "שונות", "בוצע"),
      move(outside, inter, 713, "אקווריום", "בוצע"),
      move('עו"ש', inter, 537, "טלסקופ", "בוצע", day(2026, 2, 1)),
      move(inter, "קופה - טלסקופ", 537, "טלסקופ", "בוצע", day(2026, 2, 3)),
      move('עו"ש', inter, 319, "טלסקופ", "בוצע", day(2026, 3, 1)),
      move(inter, "קופה - אקווריום", 211, "אקווריום", "מתוכנן", day(2026, 4, 10)),
      move('עו"ש', "קופה - טלסקופ", 431, "טלסקופ", "מתוכנן", day(2026, 4, 1)),
      move("קופה - טלסקופ", 'עו"ש', 167, "טלסקופ", "מתוכנן", day(2026, 4, 2)),
      move('עו"ש', inter, 263, "שונות", "מתוכנן", day(2026, 4, 3)),
    ],
    "עדכונים תקופתיים": [
      ["עדכונים תקופתיים"], ["הסבר"], [],
      ["תאריך", "סוג", "פריט", "ערך", "ייעוד", "טווח", "מקור", "הערה"],
      [day(2026, 1, 5), "יתרה", "קרן בדויה", 9113, "טלסקופ", "ארוך", "בדיקה", ""],
      [day(2026, 1, 10), "יתרה", "פנקס לדוגמה א", 2517, "טלסקופ", "קצר", "בדיקה", ""],
      [day(2026, 2, 1), "יתרה", "פנקס לדוגמה א", 3119, "טלסקופ", "קצר", "בדיקה", ""],
      [day(2026, 3, 20), "יתרה", 'עו"ש', 12131, 'עו"ש', 'עו"ש', "בדיקה", ""],
      [day(2026, 3, 30), "אחר", "פנקס לדוגמה א", 1, "", "", "בדיקה", ""],
    ],
    "מצב כספים": [
      ["מצב כספים"], [], ["קופות"],
      ["קופה", "יתרה", "מתוכנן להיכנס", "צפוי אחרי התכנון"],
      ["קופה - טלסקופ", 1357, 264, 1621],
      ["קופה - טלסקופ (ב)", 2468, 0, 2468],
      ["קופה - אקווריום", 731, 211, 942],
      ['סה"כ', 4556, 475, 5031],
    ],
  };
}

export function fictionalTabs() {
  const months = [day(2025, 11), day(2025, 12), day(2026, 1), day(2026, 2), day(2026, 3)];
  const records = [["חודש", "פריט", "סכום", "הערה", "מקור", "מזהה"]];
  let n = 0;
  const add = (m, item, amount, note = "") => records.push([m, item, amount, note, "בדיקה", `R${String(++n).padStart(6, "0")}`]);
  months.forEach((m, i) => {
    add(m, "משכורת א", 11111 + i * 111);
    add(m, "משכורת ב", 7777);
    add(m, "אשראי דנה 1111", 2222 + i * 111);
    add(m, "אשראי יואב 2222", i === 4 ? 5555 : 3333);
    add(m, "קופה בדויה", 444);
  });
  return {
    "מבט שנתי": [],
    "רשומות חודשיות": records,
    "פריטים": [
      ["פריט", "קבוצה", "סוג", "בעלים", "כרטיס", "פעיל מחודש", "פעיל עד חודש", "סדר", "הערה"],
      ["משכורת א", "הכנסה", "משכורת", "", "", "", "", 1],
      ["משכורת ב", "הכנסה", "משכורת", "", "", "", "", 2],
      ["מענק בדוי", "הכנסה", "קבוע", "", "", "", "", 3],
      ["הכנסה אחרת", "הכנסה", "אחר", "", "", "", "", 6],
      ["משכנתא", "הוצאה", "קבוע", "", "", "", "", 10],
      ["אשראי דנה 1111", "הוצאה", "אשראי", "לירן", "1111", "", "", 12],
      ["אשראי יואב 2222", "הוצאה", "אשראי", "מורן", "2222", "", "", 16],
      ["אשראי דנה 3333", "הוצאה", "אשראי", "לירן", "3333", day(2026, 3), "", 17],
      ["אשראי ישן 4444", "הוצאה", "אשראי", "לירן", "4444", "", day(2024, 12), 18],
      ["מנוי בדוי", "הוצאה", "קבוע", "", "", "", "", 21],
      ["הוצאה אחרת", "הוצאה", "אחר", "", "", "", "", 22],
      ["קופה בדויה", "הקצאה", "הקצאה", "", "", "", "", 30],
      ["גינון", "הקצאה", "הקצאה", "", "", "", "", 31],
    ],
    "הכנסות והוצאות נוספות": [
      ["הכנסות והוצאות נוספות"], ["הסבר"], ["הסבר"],
      ["תאריך", "סוג", "תווית", "סכום", "הערה", "נרשם ב"],
      [day(2026, 2, 10), "הכנסה", "מציאות", 333, "", "בדיקה"],
      [day(2026, 2, 12), "הוצאה", "תיקונים", 111, "ברז", "בדיקה"],
    ],
    "מקומות וייעודים": [
      ["מקומות וייעודים"],
      [],
      ["מקום", "", "פריט", "סכום", "בתוקף מחודש", "הערה", "", "תוויות להכנסות והוצאות נוספות",
        "סוג", "יתרה בגיליון חסכונות", "ייעוד", "סטטוס", "פריטים לעדכון תקופתי", "ייעוד", "טווח", "תדירות מומלצת"],
      ['עו"ש', "", "מענק בדוי", 222, day(2025, 1), "", "", "מציאות", 'עו"ש', "", "שונות", "מתוכנן", 'עו"ש', "", 'עו"ש', "חודשי"],
      ["ביניים (מעבר)", "", "משכנתא", 4444, day(2025, 1), "", "", "תיקונים", "ביניים", "", "טלסקופ", "בוצע", "פנקס לדוגמה א", "טלסקופ", "קצר", "חודשי"],
      ["קופה - טלסקופ", "", "מנוי בדוי", 888, day(2025, 1), "", "", "", "קופה", 1357, "אקווריום", "", "קרן בדויה", "טלסקופ", "ארוך", "רבעוני"],
      ["קופה - טלסקופ (ב)", "", "משכנתא", 4666, day(2026, 3), "", "", "", "קופה", 2468, "", "", "קופת בדיקה", "אקווריום", "ארוך", "שנתי"],
      ["קופה - אקווריום", "", "", "", "", "", "", "", "קופה", 731, "", "", "יעד: טלסקופ", "טלסקופ", "יעד", "כשמשתנה"],
      ["מקור חיצוני", "", "", "", "", "", "", "", "חיצוני"],
    ],
    ...fundTabs(),
    "יומן שינויים": [["זמן", "פעולה", "גיליון", "תא", "פריט", "חודש", "ערך קודם", "ערך חדש"]],
  };
}

const colIndex = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function parseRange(a1) {
  const m = /^'(.+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(a1);
  if (!m) throw new Error("bad range");
  return { title: m[1], c1: colIndex(m[2]), r1: +m[3] - 1, c2: colIndex(m[4] || m[2]), r2: +(m[5] || m[3]) - 1 };
}
const isEmpty = (v) => v === "" || v === null || v === undefined;

export function createFakeSheets(tabs = fictionalTabs()) {
  const fake = { tabs, calls: [], hook: null };
  const titles = () => Object.keys(fake.tabs);

  function read(a1) {
    const { title, c1, r1, c2, r2 } = parseRange(a1);
    const rows = fake.tabs[title].slice(r1, r2 + 1).map((row) => {
      const out = row.slice(c1, c2 + 1).map((v) => (v === undefined || v === null ? "" : v));
      while (out.length && isEmpty(out[out.length - 1])) out.pop();
      return out;
    });
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    return { range: a1, values: rows };
  }
  function write(a1, values) {
    const { title, c1, r1 } = parseRange(a1);
    const sheet = fake.tabs[title];
    values.forEach((row, i) => {
      while (sheet.length <= r1 + i) sheet.push([]);
      row.forEach((v, j) => {
        if (v === null) return;
        const target = sheet[r1 + i];
        while (target.length < c1 + j) target.push("");
        target[c1 + j] = v;
      });
    });
  }
  function append(a1, values) {
    const { title, r1 } = parseRange(a1);
    const sheet = fake.tabs[title];
    let last = r1;
    for (let i = r1; i < sheet.length; i++) if (sheet[i].some((v) => !isEmpty(v))) last = i;
    sheet.splice(last + 1, 0, ...values.map((r) => [...r]));
    return { updates: { updatedRange: `'${title}'!A${last + 2}:H${last + 1 + values.length}` } };
  }

  function handle(method, url, body) {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname.replace(/^\/v4\/spreadsheets\/[^/:]+/, ""));
    if (method === "GET" && path === "") {
      return { properties: { timeZone: "Asia/Jerusalem" }, sheets: titles().map((title, i) => ({ properties: { title, sheetId: 100 + i } })) };
    }
    if (method === "GET" && path === "/values:batchGet") return { valueRanges: u.searchParams.getAll("ranges").map(read) };
    if (method === "GET" && path.startsWith("/values/")) return read(path.slice("/values/".length));
    if (method === "POST" && path === "/values:batchUpdate") {
      body.data.forEach((d) => write(d.range, d.values));
      return {};
    }
    if (method === "POST" && path.startsWith("/values/") && path.endsWith(":append")) return append(path.slice("/values/".length, -":append".length), body.values);
    if (method === "POST" && path === ":batchUpdate") {
      for (const req of body.requests) {
        const { sheetId, startIndex, endIndex } = req.deleteDimension.range;
        fake.tabs[titles()[sheetId - 100]].splice(startIndex, endIndex - startIndex);
      }
      return {};
    }
    throw new Error("unsupported request");
  }

  fake.fetch = async (url, opts = {}) => {
    const req = { method: opts.method || "GET", url: decodeURIComponent(String(url)), body: opts.body ? JSON.parse(opts.body) : undefined };
    fake.calls.push(req);
    const forced = fake.hook ? fake.hook(req) : null;
    if (forced === "throw") throw new TypeError("network");
    if (forced) return { ok: false, status: forced.status, text: async () => forced.body || "{}" };
    const json = handle(req.method, String(url), req.body);
    return { ok: true, status: 200, text: async () => JSON.stringify(json) };
  };
  return fake;
}
