// Family OS — שער כניסה (Family_OS_Access_Gate_Brief.md): Cloudflare Worker שמגיש את אתר ה-GitHub Pages מאחורי סיסמה.
//
// הסיסמה נשמרת כ-secret בשם FAMILY_PASSWORD (`wrangler secret put`), לא בקוד ולא ב-git.
// במקום Basic Auth (מה שנכתב בבריף): טופס כניסה + עוגייה חתומה לשנה. באפליקציה מותקנת עם Service Worker,
// תשובת 401 של Basic Auth שעוברת דרך ה-SW לא פותחת את חלון הסיסמה, וההרשאה נמחקת בסגירת הדפדפן.
// החלפת הסיסמה מבטלת את כל העוגיות (היא מפתח החתימה).
// זו הסתרת ממשק בלבד: כתובת ה-Pages המקורית נשארת נגישה, והנתונים ב-Firestore לא עוברים דרך ה-Worker.

const COOKIE = "fos_gate";
const MAX_AGE = 60 * 60 * 24 * 365;
// בלי סיסמה: הדפדפן מושך manifest ואייקונים בלי עוגיות (נדרש להתקנה כ-PWA), ואין בהם שום מידע.
const PUBLIC_PATHS = new Set(["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png"]);
const FORWARD_HEADERS = ["accept", "accept-language", "if-none-match", "if-modified-since", "range"];

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hmacKey = (secret) => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const sign = async (secret, text) => b64url(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(text)));
async function verify(secret, text, signature) {
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(signature), enc.encode(text));
  } catch (_) {
    return false;
  }
}

async function passwordMatches(env, attempt) {
  // משווים חתימות (זמן קבוע) ולא את המחרוזות עצמן.
  return verify(env.FAMILY_PASSWORD, "password-check", await sign(attempt || "-", "password-check"));
}

async function hasValidCookie(request, env) {
  const raw = (request.headers.get("Cookie") || "").split(";").map((c) => c.trim()).find((c) => c.startsWith(COOKIE + "="));
  if (!raw) return false;
  const [exp, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!exp || !sig || !(Number(exp) > Date.now() / 1000)) return false;
  return verify(env.FAMILY_PASSWORD, `session.${exp}`, sig);
}

function loginPage(error) {
  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#2E3A46"><title>Family OS — כניסה</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F7F5F2;color:#2E3A46;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
form{width:min(320px,calc(100vw - 32px));background:#fff;border-radius:14px;padding:24px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 16px}label{display:block;font-size:13px;margin-bottom:6px}
input{box-sizing:border-box;width:100%;font-size:16px;padding:10px 12px;border:1px solid #E5E2DB;border-radius:8px}
button{width:100%;margin-top:14px;font-size:15px;font-weight:700;padding:11px;border:0;border-radius:8px;background:#2E3A46;color:#fff;cursor:pointer}
p{color:#B33A3A;font-size:13px;margin:10px 0 0}
</style></head><body>
<form method="post" action="/__login">
<h1>🏠 Family OS</h1>
<input type="text" name="username" value="family" autocomplete="username" hidden>
<label for="pw">סיסמה</label>
<input id="pw" type="password" name="password" autocomplete="current-password" required autofocus>
<button type="submit">כניסה</button>
${error ? "<p>סיסמה שגויה.</p>" : ""}
</form></body></html>`;
  // 401 — כדי שה-Service Worker של האפליקציה לא ישמור את דף הכניסה במקום האפליקציה.
  return new Response(html, { status: 401, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

async function login(request, env, url) {
  let attempt = "";
  try { attempt = String((await request.formData()).get("password") || ""); } catch (_) {}
  if (!(await passwordMatches(env, attempt))) {
    await new Promise((r) => setTimeout(r, 1000)); // מאט ניחושים; אין כאן rate limit אמיתי — לבחור סיסמה ארוכה
    return loginPage(true);
  }
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const secure = url.protocol === "https:" || url.hostname === "localhost" ? "; Secure" : "";
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/",
      "Set-Cookie": `${COOKIE}=${exp}.${await sign(env.FAMILY_PASSWORD, `session.${exp}`)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${secure}`,
      "Cache-Control": "no-store",
    },
  });
}

async function proxy(request, env, url) {
  const origin = env.ORIGIN.replace(/\/+$/, "");
  const headers = new Headers();
  for (const h of FORWARD_HEADERS) if (request.headers.has(h)) headers.set(h, request.headers.get(h));
  // העוגייה לא מועברת ל-origin.
  const upstream = await fetch(origin + url.pathname + url.search, { method: request.method, headers, redirect: "manual" });

  const out = new Headers(upstream.headers);
  out.delete("set-cookie");
  const location = out.get("location");
  if (location) {
    const basePath = new URL(origin).pathname.replace(/\/+$/, "");
    const target = new URL(location, origin + "/");
    if (target.host === new URL(origin).host && target.pathname.startsWith(basePath + "/")) {
      out.set("location", target.pathname.slice(basePath.length) + target.search);
    }
  }
  out.set("Cache-Control", "private, no-cache"); // בלי cache משותף של תוכן מוגן
  out.set("X-Robots-Tag", "noindex");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } });
    }
    if (!env.FAMILY_PASSWORD) return new Response("FAMILY_PASSWORD secret is not set", { status: 503 }); // נכשל סגור
    if (url.pathname === "/__login" && request.method === "POST") return login(request, env, url);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    if (!PUBLIC_PATHS.has(url.pathname) && !(await hasValidCookie(request, env))) return loginPage(false);
    return proxy(request, env, url);
  },
};
