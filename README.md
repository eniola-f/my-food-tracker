# Food tracker

A phone app for logging what you eat and how you feel, and seeing what goes together. It installs from Chrome on Android, works without internet, and keeps its data in your own Google Sheet.

**This repository holds only the app's code.** Entries stay on your phone and in your private Sheet. Never commit your Sheet key or web app address here.

## Set up

Do steps 1 and 2 on a computer. Allow about 15 minutes.

### 1. Google Sheet

Use a personal Google account. Work accounts often block the "Anyone" setting needed below.

1. Create a blank Sheet at [sheets.new](https://sheets.new) and name it.
2. Open **Extensions > Apps Script**. Delete what is there, paste in all of [`sheet/Code.gs`](sheet/Code.gs), and save.
3. Choose **setup** in the function list at the top and press **Run**. Google asks for permission. As this is your own script, it warns that the app isn't verified: choose **Advanced**, then **Go to (project name)**, and allow it.
4. The Sheet now has the tabs Meals, Symptoms, Other and Connect.
5. Back in Apps Script, choose **Deploy > New deployment**, press the gear and pick **Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Press **Deploy** and copy the web app address, which ends in `/exec`.
6. Paste that address into cell **B1** of the **Connect** tab.

"Anyone" lets your phone reach the script without signing in. The script refuses any request without the key in B2, so don't share the Sheet or the key.

### 2. GitHub Pages

1. Create a **public** repository named `food-tracker`, without a README.
2. Open this folder in VS Code (**File > Open Folder**), then open **Terminal > New Terminal** and run these commands, using your own GitHub user name:

   ```
   git init -b main
   git add .
   git commit -m "Food tracker app"
   git remote add origin https://github.com/YOUR-USERNAME/food-tracker.git
   git push -u origin main
   ```

   To keep a work name or email out of this public repository, run these two lines after `git init`:

   ```
   git config user.name "YOUR-USERNAME"
   git config user.email "YOUR-USERNAME@users.noreply.github.com"
   ```

3. In the repository, open **Settings > Pages**. Under **Branch**, choose **main** and **/ (root)**, then **Save**.
4. After a minute or two the app is at `https://YOUR-USERNAME.github.io/food-tracker/`.

### 3. Phone

1. Open that address in Chrome on the phone. Choose **⋮ > Add to Home screen > Install**.
2. Open the app from its new icon and go to **Settings** (the sliders at the top).
3. Open the Sheet on your phone, copy B1 and B2 from the **Connect** tab into the app, and press **Save and connect**.

## Good to know

- Log meals on good days too. Without them, every food looks guilty.
- Entries are saved on the phone first and sent to the Sheet when there is internet.
- To delete an entry, use the app, or type `yes` in its `deleted` column. A row removed from the Sheet by hand stays in the app.
- You can correct entries in the Sheet. Keep the column names, and write times like `2026-12-27 18:30`. The app picks up changes the next time it syncs.
- New phone? Install the app and connect it to the same Sheet. Your entries come back.
- If someone may have seen the key, run **changeKey** in Apps Script and enter the new key in the app.

## Changing the app

- After changing any app file, raise `VERSION` in `sw.js`, or phones keep the old copy.
- After changing `Code.gs`, use **Deploy > Manage deployments > Edit > New version**. This keeps the same address.

This app is a diary, not medical advice. The font is Hanken Grotesk, under the licence in `fonts/LICENSE.txt`.
