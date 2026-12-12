# Family OS — צעדים ידניים (טריגר ההתראות + שער הכניסה)

את כל הצעדים כאן לירן מבצע: הם כוללים טוקן, סיסמה וחשבונות. אין להדביק טוקן או סיסמה בצ'אט או בקובץ בריפו.

## א. טריגר להתראות (כ-5 דקות)

1. **טוקן GitHub** — https://github.com/settings/personal-access-tokens/new
   - Token name: `family-os-push-trigger`
   - Expiration: הארוך ביותר שמוצע (כשיפוג יגיע מייל כשל, ומנפיקים חדש)
   - Repository access: **Only select repositories** → `liranmua/family-os`
   - Permissions → Repository permissions → **Actions: Read and write** (Metadata: Read-only נוסף אוטומטית). שום דבר אחר.
   - Generate token, ולהעתיק.
2. **Apps Script** — https://script.google.com/home → New project, בשם `Family OS push trigger`.
3. להחליף את תוכן `Code.gs` בכל התוכן של `scripts/push-trigger.gs`, ולשמור.
4. ⚙️ Project Settings → Script Properties → Add script property: שם `GITHUB_TOKEN`, ערך: הטוקן.
5. לחזור ל-Editor, לבחור למעלה את הפונקציה `install` → Run → לאשר הרשאות (חיבור לשירות חיצוני + הרצה כשאינך מחובר).
   Google יציג "לא אומת" כי זה סקריפט פרטי שלך: Advanced → Go to Family OS push trigger.
6. **בדיקה**: https://github.com/liranmua/family-os/actions/workflows/push-check.yml — צריכה להופיע הרצה מסוג `workflow_dispatch` מיד, ואחריה כל 5 דקות.

לביטול: ב-Apps Script → Triggers → מחיקת הטריגר, ובגיטהאב מחיקת הטוקן.

## ב. שער הכניסה (Cloudflare Worker)

1. חשבון חינמי: https://dash.cloudflare.com/sign-up
2. התחברות (נפתח דפדפן לאישור), מתוך תיקיית הפרויקט:

```bash
cd gate && npx wrangler login
```

3. פריסה — מדפיסה את הכתובת `https://family-os-gate.<sub>.workers.dev` (בפעם הראשונה ייתכן שתתבקש לבחור `<sub>`):

```bash
npx wrangler deploy
```

4. סיסמה (ארוכה — אין הגבלת ניסיונות אמיתית). מקלידים אותה רק בחלון הזה:

```bash
npx wrangler secret put FAMILY_PASSWORD
```

### ערכים להוסיף בקונסולות (להחליף `<sub>` בערך האמיתי)

| איפה | מה להוסיף |
|---|---|
| [Firebase → Authentication → Settings → Authorized domains](https://console.firebase.google.com/project/family-os-poc/authentication/settings) | `family-os-gate.<sub>.workers.dev` |
| [Google Cloud → Credentials](https://console.cloud.google.com/apis/credentials?project=family-os-poc) → OAuth Client `670882998874-24bkov…` → Authorized JavaScript origins | `https://family-os-gate.<sub>.workers.dev` (בלי `/` בסוף) |
| אותו מסך → Authorized redirect URIs | **לא משנים** (ההתחברות חוזרת דרך `firebaseapp.com`) |
| אותו מסך → API key של ה-Picker (`AIzaSyAgB…`) → Website restrictions, אם מוגדרות | `https://family-os-gate.<sub>.workers.dev/*` |
| אותו מסך → API key של Firebase (`AIzaSyBV0…`) → Website restrictions, **רק אם כבר מוגדרות** | `https://family-os-gate.<sub>.workers.dev/*` |

### אחרי המעבר (כתובת חדשה = אחסון מקומי חדש)

1. לפתוח את הכתובת החדשה, להקליד סיסמה, להתחבר עם Google, "הוספה למסך הבית".
2. בהגדרות: לבחור מחדש תיקיית Drive, גיליון מניות, גיליון קופות ופוליסות; לחבר מחדש את היומן; להפעיל מחדש התראות.
3. להסיר את האפליקציה הישנה **ולמחוק את נתוני האתר** של `liranmua.github.io` בדפדפן — אחרת כל התראה תגיע פעמיים.
