// Family OS — מקורות קבצי שקיפות המחירים (Family_OS_Chain_Prices_Brief.md). כל רשת מפרסמת במקום אחר:
//   יוחננוף — פורטל Cerberus (url.publishedprices.co.il): שם משתמש ציבורי, סיסמה ריקה.
//   ויקטורי — laibcatalog.co.il (ממשק ציבורי בלי התחברות).
//   חצי חינם — shop.hazi-hinam.co.il/Prices (דף ציבורי בלי התחברות).
// אומת מול הקוד הפתוח il-supermarket-scraper ומול האתרים. אין כאן סודות.
// שגיאות נזרקות כ-SourceError עם קוד בלבד (בלי כתובות ותוכן), כדי שאפשר יהיה לכתוב אותן ללוג ציבורי.

export class SourceError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const TIMEOUT_MS = 90000;
export const MIN_GAP_MS = 1000; // השהיה בין בקשות לאותו אתר

// fetch עם השהיה בין בקשות, פסק זמן וקודי שגיאה קצרים.
function politeFetch(fetchImpl, gapMs) {
  let last = 0;
  return async (url, opts = {}) => {
    const wait = last + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    let res;
    try {
      res = await fetchImpl(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new SourceError(e?.name === "TimeoutError" ? "TIMEOUT" : `NET_${e?.cause?.code || e?.code || "ERROR"}`);
    }
    if (res.status >= 400) throw new SourceError(`HTTP_${res.status}`);
    return res;
  };
}
const bytes = async (res) => Buffer.from(await res.arrayBuffer());

// ---- שמות קבצים: <סוג><מזהה רשת>-[תת-רשת-]<סניף>-<תאריך>[-<שעה>].<סיומת> ----
export function parseFileName(fileName) {
  const m = /^(StoresFull|Stores|PriceFull|PromoFull|Price|Promo)(\d+)((?:-\d+)+)/i.exec(String(fileName));
  if (!m) return null;
  const parts = m[3].slice(1).split("-");
  const dateAt = parts.findIndex((p) => /^20\d{6}/.test(p));
  if (dateAt < 0) return null;
  const kind = m[1].toLowerCase();
  return {
    kind: kind.startsWith("stores") ? "stores" : kind,
    storeId: kind.startsWith("stores") || dateAt === 0 ? null : Number(parts[dateAt - 1]),
    stamp: parts.slice(dateAt).join("").padEnd(14, "0"),
  };
}

const toEntry = (name, ref) => {
  const p = parseFileName(name);
  return p && { ...p, name, ref };
};
// הקובץ העדכני ביותר (לפי התאריך שבשם), לסניף אם צוין.
export function latest(entries, storeId = null) {
  const list = entries.filter((e) => storeId == null || e.storeId === Number(storeId));
  return list.sort((a, b) => a.stamp.localeCompare(b.stamp)).at(-1) || null;
}

// ---- Cerberus (יוחננוף) ----
function cerberus(username, fetcher) {
  const BASE = "https://url.publishedprices.co.il";
  const jar = new Map();
  let csrf = null;
  const req = async (path, opts = {}) => {
    const res = await fetcher(BASE + path, {
      ...opts, redirect: "manual",
      headers: { ...(opts.headers || {}), Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") },
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      jar.set(kv.slice(0, i), kv.slice(i + 1));
    }
    return res;
  };
  const form = (fields, referer) => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest", Referer: BASE + referer },
    body: new URLSearchParams(fields),
  });
  const tokenOf = (html) => /name="csrftoken"\s+content="([^"]+)"/.exec(html)?.[1] || null;

  async function login() {
    if (csrf) return;
    const first = tokenOf(await (await req("/login")).text());
    if (!first) throw new SourceError("LOGIN_NO_TOKEN");
    const res = await req("/login/user", form({ username, password: "", csrftoken: first, r: "" }, "/login"));
    if (res.status !== 302 || !/\/file/.test(res.headers.get("location") || "")) throw new SourceError("LOGIN_FAILED");
    csrf = tokenOf(await (await req("/file")).text());
    if (!csrf) throw new SourceError("LOGIN_FAILED");
  }
  let listing = null;
  async function list() {
    if (listing) return listing;
    await login();
    const res = await req("/file/json/dir", form({ sEcho: "1", iColumns: "5", iDisplayStart: "0", iDisplayLength: "100000", sSearch: "", cd: "/", csrftoken: csrf }, "/file"));
    let json;
    try { json = await res.json(); } catch { throw new SourceError("LISTING_FORMAT"); }
    listing = (json.aaData || []).map((r) => toEntry(r.fname || r.name, r.fname || r.name)).filter(Boolean);
    return listing;
  }
  return {
    listStores: async () => (await list()).filter((e) => e.kind === "stores"),
    listPriceFull: async () => (await list()).filter((e) => e.kind === "pricefull"),
    download: async (entry) => { await login(); return bytes(await req(`/file/d/${encodeURIComponent(entry.ref)}`)); },
  };
}

// ---- laibcatalog (ויקטורי) ----
function laibcatalog(chainId, fetcher) {
  const BASE = "https://laibcatalog.co.il";
  let listing = null;
  async function list() {
    if (listing) return listing;
    const res = await fetcher(`${BASE}/webapi/api/getfiles?edi=${chainId}`);
    let json;
    try { json = await res.json(); } catch { throw new SourceError("LISTING_FORMAT"); }
    if (!Array.isArray(json)) throw new SourceError("LISTING_FORMAT");
    listing = json.map((f) => toEntry(f.fileName, f.fileName)).filter(Boolean);
    return listing;
  }
  return {
    listStores: async () => (await list()).filter((e) => e.kind === "stores"),
    listPriceFull: async () => (await list()).filter((e) => e.kind === "pricefull"),
    download: async (entry) => bytes(await fetcher(`${BASE}/webapi/${chainId}/${encodeURIComponent(entry.ref)}`)),
  };
}

// ---- חצי חינם: טבלת HTML עם עמודים; הקבצים עצמם ב-Azure ----
export function israelDate(at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
export function parseHaziPage(html) {
  const entries = [...html.matchAll(/<a href="(https:\/\/[^"]+\/([^"/]+\.(?:gz|xml|zip)))"/g)].map((m) => toEntry(m[2], m[1])).filter(Boolean);
  const pages = Math.max(1, ...[...html.matchAll(/href="\?p=(\d+)/g)].map((m) => Number(m[1])));
  return { entries, pages };
}
function haziHinam(fetcher, now) {
  const BASE = "https://shop.hazi-hinam.co.il/Prices";
  const cache = new Map();
  // type: 1 = מחירים (כולל PriceFull), 3 = חנויות. היום ואתמול (PriceFull מתפרסם פעם ביום).
  async function list(type) {
    if (cache.has(type)) return cache.get(type);
    const out = [];
    for (const back of [0, 1]) {
      const day = israelDate(new Date(now().getTime() - back * 86400000));
      for (let page = 1, pages = 1; page <= pages && page <= 20; page++) {
        const parsed = parseHaziPage(await (await fetcher(`${BASE}?p=${page}&s=&f=null&t=${type}&d=${day}`)).text());
        out.push(...parsed.entries);
        pages = parsed.pages;
      }
    }
    cache.set(type, out);
    return out;
  }
  return {
    listStores: async () => (await list(3)).filter((e) => e.kind === "stores"),
    listPriceFull: async () => (await list(1)).filter((e) => e.kind === "pricefull"),
    download: async (entry) => bytes(await fetcher(entry.ref)),
  };
}

export const CHAIN_NAMES = ["ויקטורי", "יוחננוף", "חצי חינם"];

export function openSource(chain, { fetchImpl = fetch, gapMs = MIN_GAP_MS, now = () => new Date() } = {}) {
  const fetcher = politeFetch(fetchImpl, gapMs);
  if (chain === "יוחננוף") return cerberus("yohananof", fetcher);
  if (chain === "ויקטורי") return laibcatalog("7290696200003", fetcher);
  if (chain === "חצי חינם") return haziHinam(fetcher, now);
  throw new SourceError("UNKNOWN_CHAIN");
}
