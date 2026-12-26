// בדיקות ל-firestore.rules מול אמולטור Firestore, בלי ספרייה נוספת: ה-REST של האמולטור מקבל טוקנים לא חתומים,
// כך שאפשר לבנות בדיוק את ה-claims של כל סוג התחברות. נתונים בדויים בלבד.
// הרצה: npm run test:rules (דורש Java 21) או ה-workflow "Firestore rules tests".
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = "demo-family-os";
const OWNER = "liranmua@gmail.com";
const rules = fs.readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
const FAMILY = /families\/(fam_[a-f0-9]+)\//.exec(rules)[1];

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function token({ provider, ...claims }) {
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: "u1", user_id: "u1",
    iat: now, exp: now + 3600, auth_time: now,
    ...claims, firebase: { sign_in_provider: provider, identities: {} },
  })}.`;
}

const USERS = {
  owner: token({ provider: "google.com", email: OWNER, email_verified: true }),
  // custom token שחתם Service Account עם claims בשם email / email_verified
  forged: token({ provider: "custom", email: OWNER }),
  forgedVerified: token({ provider: "custom", email: OWNER, email_verified: true }),
  unverified: token({ provider: "google.com", email: OWNER, email_verified: false }),
  password: token({ provider: "password", email: OWNER, email_verified: true }),
  anonymous: token({ provider: "anonymous" }),
  otherGoogle: token({ provider: "google.com", email: "someone@example.com", email_verified: true }),
  none: null,
};

const PATHS = [`families/${FAMILY}/tasks/x`, "families/test_rules/tasks/x"];
const url = (path) => `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`;
const headers = (user) => (USERS[user] ? { Authorization: `Bearer ${USERS[user]}` } : {});
const read = async (user, path) => (await fetch(url(path), { headers: headers(user) })).status;
const write = async (user, path) =>
  (await fetch(url(path), { method: "PATCH", headers: { ...headers(user), "Content-Type": "application/json" }, body: JSON.stringify({ fields: { n: { stringValue: "בדוי" } } }) })).status;

async function load(content) {
  const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: "PUT",
    body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content }] } }),
  });
  assert.equal(res.status, 200, await res.text());
}

before(async () => {
  assert.ok(HOST, "FIRESTORE_EMULATOR_HOST חסר — מריצים דרך npm run test:rules");
  await load(rules);
});

test("לירן ב-Google קורא וכותב בנתיב המשפחתי ובמרחב הבדיקות", async () => {
  for (const path of PATHS) {
    assert.equal(await write("owner", path), 200, path);
    assert.equal(await read("owner", path), 200, path);
  }
});

for (const [user, why] of [
  ["forged", "custom token עם email של לירן"],
  ["forgedVerified", "custom token עם email וגם email_verified"],
  ["unverified", "Google עם מייל לא מאומת"],
  ["password", "אימייל+סיסמה"],
  ["anonymous", "אנונימי"],
  ["otherGoogle", "משתמש Google אחר"],
  ["none", "בלי התחברות"],
]) {
  test(`נדחה: ${why}`, async () => {
    for (const path of PATHS) {
      assert.equal(await read(user, path), 403, `read ${path}`);
      assert.equal(await write(user, path), 403, `write ${path}`);
    }
  });
}

test("גם לירן לא ניגש לנתיבים אחרים", async () => {
  for (const path of ["families/other/tasks/x", "secrets/x"]) {
    assert.equal(await read("owner", path), 403, path);
    assert.equal(await write("owner", path), 403, path);
  }
});

// בקרה: מוודאים שהבדיקה באמת רגישה — תחת הכלל הקודם (מייל בלבד) הטוקן המזויף עובר.
test("בקרה: תחת הכלל הקודם custom token עם המייל היה עובר", async () => {
  const old = rules.replace(/function isLiran\(\) \{[\s\S]*?\n {4}\}/, `function isLiran() {
      return request.auth != null && request.auth.token.email == "${OWNER}";
    }`);
  assert.notEqual(old, rules);
  await load(old);
  try {
    assert.equal(await write("forged", PATHS[0]), 200);
  } finally {
    await load(rules);
  }
});
