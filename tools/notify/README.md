# Save notifications: a log sheet and an email

Neither DataPipe nor Zenodo tells you when a session's data have been
saved. With this set up, each session sends **one short message** when it
finishes saving, and a small Google Apps Script then:

- adds **one row** to a log spreadsheet, and
- sends **one short email**, for example
  `Saved: main / participant / slot 7`, or `[TEST] Saved: test / participant / slot 3`
  for a test or `dev.html` session.

There are three kinds of message (`event`):

| event | when | email subject starts with |
|---|---|---|
| `saved` | DataPipe confirmed the upload | `Saved:` |
| `received` | DataPipe received the file but will upload it to Zenodo later; **check it on Zenodo later** | `Received (Zenodo pending):` |
| `save_failed` | the upload failed; the participant was shown the download-and-email screen | `Save failed:` |

The message has **no personal data**. It carries only:
- `event`, `phase`, `group`, `slot`, `slot_source`;
- `experiment_version`, `stimulus_set`, `is_test`, `is_dev`;
- `session_start_time`, the event's time (`saved_at`, `received_at` or `failed_at`), `session_duration_s`;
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

   Optional: `DAILY_CAP`, the most emails per day, in Japan time (default
   **80**). After that many emails in one day, rows are still added to
   the sheet (with `skipped (daily cap)` in the `email` column) but no
   more emails are sent. This stops a flood of fake messages from using up
   the account's daily email quota (100 recipients a day for a normal
   Gmail account).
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
