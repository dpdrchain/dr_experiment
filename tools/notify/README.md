# Save notifications and encrypted backup files

> **Already set up (notifications only)?** Go to
> [**Updating: encrypted backup files**](#updating-encrypted-backup-files)
> below. Everything else in steps 1 to 7 stays as it is.

The script does two things:

1. **Notifications** (steps 1 to 7): a log row and a short email per
   event.
2. **Encrypted backup files** (the update section): if DataPipe cannot
   save a session's file, the experiment encrypts it in the participant's
   browser with your **public** GPG key and sends it here. The script saves
   it in a Google Drive folder it created itself, emails it to you as an
   attachment, and logs it in the sheet `backups`. Neither the script nor
   Google can read it: only your private key can.

## Notifications

Neither DataPipe nor Zenodo tells you when a session's data have been
saved. With this set up, each session sends **one short message** when it
finishes saving, and a small Google Apps Script then:

- adds **one row** to a log spreadsheet, and
- sends **one short email**, for example
  `Saved: main / participant / slot 7`, or `[TEST] Saved: test / participant / slot 3`
  for a test or `dev.html` session.

There are four kinds of message (`event`):

| event | when | email subject starts with |
|---|---|---|
| `saved` | DataPipe confirmed the upload | `Saved:` |
| `received` | DataPipe received the file but will upload it to Zenodo later; **check it on Zenodo later** | `Received (Zenodo pending):` |
| `save_failed` | DataPipe failed for a minute; the encrypted copy is now sent to this script (a "Backup file received" email follows), or, if that fails too, offered to the participant as an encrypted download | `Save failed:` |
| `technical_stop` | the session stopped because the images of several trials could not be shown; **no return to SONA**, so grant credit by hand if appropriate | `Technical stop:` |

The message has **no personal data**. It carries only:
- `event`, `phase`, `group`, `slot`, `slot_source`;
- `experiment_version`, `stimulus_set`, `is_test`, `is_dev`;
- `session_start_time`, the event's time (`saved_at`, `received_at`, `failed_at` or `stopped_at`), `session_duration_s`;
- `data_filename_masked`: the file name with the participant's ID or SONA ID replaced by `*****`, for example `main_participant_*****_v5c_180_2026-12-08T14-32-05.csv`.

The time stamp, phase and group in that name are enough to find the file on Zenodo.

You do this **once**, in the Google account **dpdr.chain@gmail.com**. It
takes about 15 minutes. You need no programming: you copy, paste and
click.

---

## 1. Create the log spreadsheet

1. Sign in to Google as **dpdr.chain@gmail.com** (in a private browser
   window if you are signed in to other accounts: Apps Script can get
   confused by several accounts).
2. Go to <https://sheets.google.com> and click **Blank spreadsheet**
   (the big "+").
3. Click the title "Untitled spreadsheet" (top left) and name it, for
   example, **dpdr save log**.
4. Look at the address bar. It looks like
   `https://docs.google.com/spreadsheets/d/1AbC…xyz/edit#gid=0`.
   The long part between `/d/` and `/edit` is the **spreadsheet ID**.
   Copy it somewhere: you need it in step 3.

You do not need to type any headings: the script adds a sheet called
`log` with a header row the first time it writes.

## 2. Add the script

1. In the spreadsheet, open the menu **Extensions → Apps Script**. A new
   tab opens with a code editor and a file called `Code.gs`.
2. Click the project name ("Untitled project", top left) and call it
   **dpdr notify**.
3. In `Code.gs`, select everything (Ctrl+A, or Cmd+A on a Mac) and delete
   it.
4. Open `tools/notify/apps_script.gs` from this repository (on GitHub,
   open the file and click the **Copy raw file** button), and paste it into
   `Code.gs`.
5. Click the **Save** icon (the floppy disk), or press Ctrl+S / Cmd+S.

## 3. Set the private values (Script Properties)

The script contains no addresses or IDs. You give it them here, where
they stay private to the account:

1. In the Apps Script editor, click the **gear icon** on the left
   (**Project Settings**).
2. Scroll down to **Script Properties** and click **Add script property**.
3. Add these two (property name on the left, value on the right):

   | Property | Value |
   |---|---|
   | `NOTIFY_EMAIL` | `dpdr.chain@gmail.com` (or any address the emails should go to) |
   | `SHEET_ID` | the spreadsheet ID you copied in step 1 |

   Optional: `DAILY_CAP`, the most notification emails per day, in Japan
   time (default **60**). After that many emails in one day, rows are
   still added to the sheet (with `skipped (daily cap)` in the `email`
   column) but no more emails are sent. This stops a flood of fake
   messages from using up the account's daily email quota (100 recipients
   a day for a normal Gmail account). The backup files have their own cap
   (30), so the two together stay under 100.
4. Click **Save script properties**.

## 4. Try it from the editor (no experiment needed)

1. Click the **Editor** icon (`< >`) on the left to go back to the code.
2. In the toolbar, choose the function **`testCheck`** in the drop-down
   menu next to **Debug**, and click **Run**.
   - The first time, Google asks for permission: click **Review
     permissions**, choose **dpdr.chain@gmail.com**, then **Advanced →
     Go to dpdr notify (unsafe)** (it says "unsafe" only because you wrote
     the script yourself and Google has not reviewed it), then **Allow**.
     It asks to see and edit your spreadsheets and to send email as you.
   - The **Execution log** at the bottom shows five lines, all `true`
     (a valid message is accepted; extra, missing or wrong fields, and
     non-JSON, are ignored). Nothing is written and nothing is sent.
3. Choose **`testNotify`** and click **Run**.
   - The log says `testNotify: ok …`.
   - The spreadsheet now has a `log` sheet with a header row and one
     row.
   - **dpdr.chain@gmail.com** receives an email
     `[TEST] Saved: test / participant / slot 7`. If it is not in the
     inbox, look in Spam and mark it "Not spam".

You can delete that test row afterwards (keep the header row).

## 5. Deploy it as a web app

Setting up from scratch? Do steps **U2, U3 and U5** of
[Updating: encrypted backup files](#updating-encrypted-backup-files)
first, then deploy here.

1. Click the blue **Deploy** button (top right) → **New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Fill in:
   - **Description:** `dpdr notify v1`
   - **Execute as:** **Me (dpdr.chain@gmail.com)**
   - **Who has access:** **Anyone** (the experiment runs in participants'
     browsers, without a Google sign-in)
4. Click **Deploy**. If Google asks for permission again, allow it as in
   step 4.
5. Copy the **Web app URL**. It looks like
   `https://script.google.com/macros/s/AKfycb…long…/exec`.
   (Not the "Library" URL, and it must end in `/exec`.)

## 6. Put the URL in the experiment

In `config.js`:

```js
notify: {
  url: 'https://script.google.com/macros/s/AKfycb…long…/exec',
},
```

Commit and push. `node tools/check_package.js` (and the page itself)
reports an error if the address is not of that form, and a warning while
it is empty (notifications off).

## 7. Test it through the experiment

Run one short test session that saves, for example a short test link
(`SETUP.md`, "Short test links"). Within a minute:
- the sheet has a new row (`is_dev TRUE`);
- you receive `[TEST] Saved: test / … / slot …`.

If nothing arrives, check these in order:
- the URL in `config.js` ends in `/exec`;
- the deployment's access is **Anyone**;
- in the Apps Script editor, **Executions** (the list icon on the left) shows a `doPost` run, with any error.

---

## Updating: encrypted backup files

Do this **once**, as **dpdr.chain@gmail.com**, in the same Apps Script
project ("dpdr notify"). It takes about 15 minutes. At the end the web-app
address is **the same**, so `config.js` does not change.

### U1. Paste the new script

1. Open the log spreadsheet, then **Extensions → Apps Script**.
2. In `Code.gs`, select everything and delete it. Paste the new
   `tools/notify/apps_script.gs` (on GitHub: **Copy raw file**). Save
   (Ctrl+S / Cmd+S).

### U2. Narrow the permissions (the manifest)

The script must save files in Google Drive. To give it access **only to
the files and folders it creates itself** (not to the rest of your
Drive), its permissions are written in a small file, the manifest:

1. Click the **gear icon** (**Project Settings**) and tick **Show
   "appsscript.json" manifest file in editor**.
2. Back in the **Editor** (`< >`), click `appsscript.json` in the file
   list. Select everything, delete it, and paste the contents of
   `tools/notify/appsscript.json`. Save.

   The line that matters is `oauthScopes`. It lists exactly four
   permissions:

   | scope | what it allows |
   |---|---|
   | `.../auth/spreadsheets` | write the log rows (as before) |
   | `.../auth/script.send_mail` | send the emails (as before) |
   | `.../auth/drive.file` | Google Drive: **only** the files and folders this script created (the backup folder and the files in it); nothing else in your Drive |
   | `.../auth/script.external_request` | call Google's Drive API (the script saves the files through it, because the simpler DriveApp would need access to your whole Drive) |

### U3. Create the backup folder and approve the new permissions

1. In the toolbar, choose the function **`setupBackupFolder`** and click
   **Run**.
2. Google asks for permission again (the permissions changed): **Review
   permissions**, choose **dpdr.chain@gmail.com**, **Advanced → Go to dpdr
   notify (unsafe)**, then **Allow**. The list now says, among others,
   "See, edit, create and delete **only the specific Google Drive files
   you use with this app**" and "Connect to an external service".
3. The **Execution log** shows
   `Backup folder: https://drive.google.com/drive/folders/… (BACKUP_FOLDER_ID = …)`.
   The script created the folder **dpdr encrypted backups** in your Drive
   and stored its ID in **Script Properties** as `BACKUP_FOLDER_ID` (you
   do not type it). You may move the folder within your Drive; if you
   delete it, the script creates a new one next time.

### U4. The caps (Script Properties, optional)

All optional; the defaults are set in the script:

| Property | Default | What it does |
|---|---|---|
| `DAILY_CAP` | 60 | notification emails per day. **If you set it to 80 earlier, change it to 60** (or delete it), so that notifications and backup emails together stay under Gmail's 100 a day. |
| `BACKUP_EMAIL_CAP` | 30 | backup-file emails per day; beyond it, files are still saved in Drive and logged (`skipped (daily cap)` in the `backups` sheet) |
| `BACKUP_SAVE_CAP` | 200 | backup files saved per day; beyond it the script refuses them and the participant gets the encrypted download instead (protects your Drive from a flood of fake files) |

### U5. Try it from the editor

1. Run **`testBackup`**. The log says `testBackup: {"ok":true,…}`, and:
   - the folder **dpdr encrypted backups** has a file
     `test_participant_*****_v5c_180_2026-12-08T14-32-05_xxxxxx.csv.asc`;
   - the spreadsheet has a sheet **`backups`** with a header and one row;
   - you receive `[TEST] Backup file received: test / participant / slot 7 (responses)`
     with the file attached.

   (This sample is a placeholder: it cannot be decrypted.) Delete the
   test file and row afterwards if you like.
2. Run **`testNotify`** once more: notifications still work.

### U6. Publish it as a NEW VERSION of the SAME deployment

1. **Deploy → Manage deployments**.
2. Select the existing deployment, click the **pencil** (Edit).
3. **Version: New version**, Description e.g. `dpdr notify v2 (backups)`.
4. **Deploy**. Allow the permissions if asked.

The **Web app URL stays the same**. Do **not** use "New deployment": that
would give a new address, which you would then have to put in
`config.js`.

### U7. Check that the experiment can read the script's reply

The experiment counts a backup as saved only when it can **read** the
script's reply (`{"ok":true,…}`). Browsers allow that for this kind of
request (a plain-text POST: Apps Script answers through a redirect that
any website may read), but check it once on your deployment:

1. Open the experiment's page on GitHub Pages (e.g.
   `https://dpdrchain.github.io/dr_experiment/dev.html`) in Chrome.
2. Open the console: **View → Developer → JavaScript Console** (Mac) or
   F12.
3. Paste this (with your web-app URL, the one in `config.js`), press
   Enter:

   ```js
   fetch(CONFIG.notify.url, { method: 'POST', body: JSON.stringify({ type: 'data_file' }) })
     .then(r => r.text()).then(t => console.log('READABLE:', t), e => console.log('NOT READABLE:', e));
   ```

4. Expected: `READABLE: {"ok":false,"error":"ignored"}` (the test message
   is deliberately incomplete, so nothing is saved). If you see
   `NOT READABLE: TypeError: Failed to fetch`, the reply cannot be read:
   then step 2 always ends in the encrypted download, so tell us.

### U8. Decrypting a backup file (on the lab computer)

A backup file arrives as an email attachment (and in the Drive folder)
named `…_xxxxxx.csv.asc`. A participant who downloaded the encrypted file
(save step 3) emails you a `….csv.asc` too. Both open the same way, with
your **private** key (the one whose public key is in
`CONFIG.backup.public_key`, fingerprint `5450 7DFD EE4D 809B 3EF6 5366
0FB8 492D 24AA B71D`):

1. Copy the `.asc` file to the lab computer (e.g. `scp` from your Mac, or
   download it there).
2. Decrypt (over SSH, gpg asks for your passphrase in the terminal; see
   the backup tools' README, step 1a, for the prompt):

   ```
   $ mkdir -p ~/analysis/backup_plain && chmod 700 ~/analysis/backup_plain
   $ gpg --output ~/analysis/backup_plain/<name>.csv --decrypt <name>.csv.asc
   ```

3. The `.csv` is the session's data, with `save_route` = `apps_script`
   (sent to this script) or `download` (emailed by the participant), and
   `datapipe_replies` (what DataPipe answered). A contact file (`…_contact_…`)
   holds the name and email: keep it apart from the responses.
4. **The decrypted file is plaintext.** Delete it after use
   (`rm ~/analysis/backup_plain/<name>.csv`). Keep the `.asc` file with
   your encrypted backup (e.g. in `~/dpdr_backup/`).


---

## Updating: new file names (save-fixes, December 2026)

From this version on, every save has its own file name: the experiment
adds the save time (`…_<session start>_saved<save time>.csv`, the contact
file `…_contact_*****_<session start>_saved<upload time>.csv`), drops
`_resumed<n>`, and may send an old session's rows as a **partial** backup
(`…_partial<time>.csv`). The script checks the masked names strictly, so
an old script would **ignore** the notifications and **refuse** the
backups with the new names. **Publish the new script BEFORE the new
experiment goes live** (before the branch GitHub Pages serves gets the new
version). The new script accepts the old names and the new ones, so it
can go first.

### U9. Paste the new script and publish a new version

1. Open the Apps Script project (from the log spreadsheet: **Extensions →
   Apps Script**).
2. Open **`Code.gs`**, select all, delete, and paste the whole of
   `tools/notify/apps_script.gs` from this version. **Save**.
3. `appsscript.json` is unchanged; nothing to do there.
4. Run **`testCheck`** (no row, no email; the log says it passed) and
   **`testBackup`** (one `[TEST] Backup file received: …` email, as in U5).
5. **Deploy → Manage deployments** → select the existing deployment → the
   **pencil** (Edit) → **Version: New version**, Description e.g.
   `dpdr notify v3 (file names)` → **Deploy**. The Web app URL stays the
   same (do **not** use "New deployment").
6. Optional check from the experiment's page (as in U7), in the browser
   console of the live site:
   ```js
   fetch(CONFIG.notify.url, { method: 'POST', body: JSON.stringify({ type: 'data_file' }) })
     .then((r) => r.text()).then((t) => console.log('READABLE:', t));
   ```
   It prints `READABLE: {"ok":false,"error":"ignored"}`.
7. Only now let GitHub Pages serve the new experiment version (merge the
   pull request into the branch Pages serves).

A partial backup arrives as **`Backup file received (PARTIAL): …`**, with
`partial` in the `kind` column of the `backups` sheet: the rows of an
unfinished session that was older than `CONFIG.progress.max_resume_hours`
(24 h) when its link was opened again. Decrypt it as in U8.


## Good to know

- **Changing the script later:** after editing `Code.gs`, use **Deploy →
  Manage deployments → (pencil) Edit → Version: New version → Deploy**.
  This keeps the same URL. A *new* deployment would get a new URL, which
  you would then have to put in `config.js`.
- **The URL is public.** It is in the experiment's code, so anyone can
  find it and post to it. That is why the script accepts only messages
  with exactly the expected fields and values (anything else gets no row
  and no email), and why there is the daily cap. A fake message can at
  worst add a row that looks real; compare with SONA and DataPipe (below).
- **A missing notification does not mean missing data.** A message can be
  lost: a closed laptop, a network drop, or the daily cap. Every so often
  (e.g. weekly), compare these three with each other:
  - SONA's completions;
  - the log sheet;
  - the DataPipe dashboard's "Completed sessions" count.
- **The `email` column** in the sheet says `sent`, `skipped (daily
  cap)`, or the error if Gmail refused to send.
- **Tests without Google:** `node tools/notify/test_apps_script.js` runs
  this script in Node with Google's services replaced by stand-ins, and
  checks which messages are accepted, the rows, the emails and the daily
  cap.
