/**
 * Family OS — טריגר חיצוני להתראות Push (Google Apps Script).
 *
 * למה: GitHub מפעיל את ה-schedule הפנימי רק 1–3 פעמים ביממה. כאן טריגר-זמן של Google קורא כל 5 דקות
 * ל-workflow_dispatch של push-check.yml. ה-schedule הישן נשאר ב-YAML כגיבוי; דה-דופ (firedKeys) וה-concurrency
 * group מונעים שליחה כפולה.
 *
 * הטוקן: Personal Access Token מסוג fine-grained, רק לריפו family-os, הרשאה Actions: Read and write בלבד.
 * הוא נשמר ב-Script Properties בשם GITHUB_TOKEN — אף פעם לא בקוד ולא ב-git.
 *
 * התקנה: להדביק את הקובץ בפרויקט חדש ב-script.google.com, להוסיף את ה-Script Property, ולהריץ פעם אחת את install().
 * אם הקריאה נכשלת (למשל הטוקן פג) הפונקציה זורקת שגיאה, ו-Google שולח מייל על כשל בטריגר.
 */

var OWNER = "liranmua";
var REPO = "family-os";
var WORKFLOW = "push-check.yml";
var EVERY_MINUTES = 5; // ערכים חוקיים ב-Apps Script: 1, 5, 10, 15, 30

function triggerPushCheck() {
  var token = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  if (!token) throw new Error("חסר Script Property בשם GITHUB_TOKEN");

  var res = UrlFetchApp.fetch(
    "https://api.github.com/repos/" + OWNER + "/" + REPO + "/actions/workflows/" + WORKFLOW + "/dispatches",
    {
      method: "post",
      contentType: "application/json",
      headers: {
        Authorization: "Bearer " + token.trim(),
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      payload: JSON.stringify({ ref: "main" }),
      muteHttpExceptions: true,
    }
  );

  var code = res.getResponseCode();
  if (code !== 204 && code !== 200) {
    throw new Error("GitHub דחה את ההפעלה: " + code + " " + res.getContentText().slice(0, 200));
  }
}

// מריצים פעם אחת: מסיר טריגרים קודמים, יוצר טריגר כל 5 דקות, ומפעיל מיד לבדיקה.
function install() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === "triggerPushCheck"; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  triggerPushCheck(); // נכשל כאן = הטוקן/ההרשאה לא תקינים, ולא נוצר טריגר
  ScriptApp.newTrigger("triggerPushCheck").timeBased().everyMinutes(EVERY_MINUTES).create();
}
