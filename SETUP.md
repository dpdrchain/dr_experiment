# Setup and deployment

Everything here assumes Ubuntu and a terminal. Commands are given in full.

---

## 0. Prerequisites

Check `git` is installed:

```bash
git --version
```

If not:

```bash
sudo apt update && sudo apt install git
```

Check you can reach GitHub over SSH:

```bash
ssh -T git@github.com
```

A message beginning `Hi <username>! You've successfully authenticated` means
you are set. If you get `Permission denied (publickey)`, create a key and add
it to GitHub:

```bash
ssh-keygen -t ed25519 -C "your_email@example.com"
cat ~/.ssh/id_ed25519.pub
```

Copy the printed line into GitHub → Settings → SSH and GPG keys → New SSH key.

---

## 1. Get the repository

The repository already exists on GitHub and already contains the frozen
v5c_180 package (~230 MB, see §5) — and the earlier v5b_180, no longer
used, of about the same size — so the first clone takes a little while:

```bash
git clone git@github.com:<username>/<repo-name>.git
cd <repo-name>
```

Work on a branch and merge to `main` only after testing: GitHub Pages
serves `main` (§2), so whatever is on `main` is what participants get.

---

## 2. Enable GitHub Pages

On GitHub: **Settings → Pages → Source → Deploy from a branch**, branch
`main`, folder `/ (root)`, then **Save**.

After a minute or two the site is live at:

```
https://<username>.github.io/<repo-name>/
```

Check it is serving:

```bash
curl -I https://<username>.github.io/<repo-name>/
```

`HTTP/2 200` means it is up. `404` means Pages has not finished deploying, or
the branch or folder is wrong.

---

## 3. DataPipe

`config.js` names **eight DataPipe experiments**: two test experiments and
six real ones (pilot and main: responses per group, and one contact file
experiment per phase).

```js
datapipe: {
  test:  { responses: 'VoYGtg5yKGr2', contact: 'T8mzFmXrMcjw' },
  pilot: { participant: '[PILOT PARTICIPANT RESPONSES ID]',
           control:     '[PILOT CONTROL RESPONSES ID]',
           contact:     '[PILOT CONTACT ID]' },
  main:  { participant: '[MAIN PARTICIPANT RESPONSES ID]',
           control:     '[MAIN CONTROL RESPONSES ID]',
           contact:     '[MAIN CONTACT ID]' },
  conditions: 128,
  condition_timeout_ms: 20000,
  zenodo_record: '[Zenodo record — to complete]',
}
```

**Which session uses which.** Every session saves its responses and its
contact file (name, email) to the experiments of its phase; the responses
also go by group:

| session | responses | contact file | slot of a study code (SONA) |
|---|---|---|---|
| every `dev.html` session | `test.responses` | `test.contact` | the test counter |
| a test code (individual or study) | `test.responses` | `test.contact` | the test counter |
| a pilot code | `pilot.<group>` | `pilot.contact` | the counter of `pilot.<group>` |
| a main code | `main.<group>` | `main.contact` | the counter of `main.<group>` |

A test session can therefore never reach a real experiment, nor use up a
real slot.

**`validate.js`** refuses to start `index.html` with debug off while a
real ID of a phase **in use** (`active_phases`, below) is still a
placeholder (in debug mode it warns), and always when a real ID equals a
test ID or two real IDs are equal.

### The phases in use (`active_phases`)

```js
active_phases: ['test', 'pilot'],
```

**`CONFIG.active_phases`** lists the phases that are running: `'test'`,
`'pilot'`, `'main'`. It does two things.

1. **`index.html` refuses the link codes of a phase not listed**, study
   codes and individual codes alike: the participant sees the usual
   "Invalid link" screen (with the contact address); with debug on, the
   debug box gives the reason (*"the phase of this code … is not in
   CONFIG.active_phases"*). So during the pilot, a main link cannot start
   a session, even by mistake. **`dev.html` is not affected** (the short
   test links, the short SONA test and the developer menu work whatever the
   list says).
2. **`validate.js` checks the settings of the listed phases only:** the
   real DataPipe IDs (each group's responses experiment and the contact
   experiment), the SONA completion URLs and the counter offsets. A
   placeholder of a listed phase is an **error** with debug off (a warning
   with debug on); a placeholder of a phase not listed is only a
   **warning**. A value that **is** filled in is always checked, listed or
   not (12 letters or digits, not a test ID, not the same as another real
   ID; a completion URL ending in `survey_code=`). The test experiments are
   always checked, since `dev.html` uses them.

`validate.js` also refuses an empty list or a name that is not a phase,
and warns when `'test'` is missing (test codes then stop working on
`index.html`; the short test links on `dev.html` still work).

**Two rules:**

- **Add a phase before recruiting it.** When the main study starts: fill
  in `datapipe.main` and `sona.completion_urls.main`, set
  `active_phases: ['test', 'pilot', 'main']`, run
  `node tools/check_package.js`, commit and push, wait for GitHub Pages to
  publish it, and open one main link yourself (it must not say "Invalid
  link") **before** the SONA studies go live.
- **Remove a phase only after its last session has finished.** Removing it
  takes effect at once for every link of that phase: a participant still
  in a session could not resume it after a reload, and a participant who
  reopens a finished link sees "Invalid link" instead of "already
  completed". Keeping `'pilot'` listed during the main study is fine
  (its settings are real, so they pass the checks).

### The counter offset (`slot_offsets`)

DataPipe's counter of a responses experiment cannot be reset. If you test
a real experiment before recruiting (a full session through a real SONA
link, say), the counter has moved on, and the first real participant would
not get slot 1. **`CONFIG.datapipe.slot_offsets`** fixes that: one offset
per real responses experiment, an integer from 0 to 127.

```js
slot_offsets: {
  pilot: { participant: 0, control: 0 },
  main:  { participant: 0, control: 0 },
},
```

The slot is `((number − offset) mod 128) + 1`, where *number* is the
counter's reply. With offset 0 this is the usual number + 1. Every row
records the offset used (`slot_offset`; `datapipe_condition` stays the raw
number). Test sessions (the test experiment) always use 0. `validate.js`
refuses a value outside 0 to 127 or not a whole number, and warns when an
offset is not 0, so that it is a conscious choice.

**Setting it.** After the **last** test on a real experiment, and only
once that test session is **completed** (its file is on Zenodo):

1. open the test's data file and read its `datapipe_condition`;
2. set that experiment's offset to `datapipe_condition + 1`;
3. commit and push, and wait for GitHub Pages to publish it, **before
   anyone else opens the link**.

*Example.* You ran three test sessions through the pilot participant
link; the last one's file says `datapipe_condition = 2` (the counter gave
0, 1, 2). Set `pilot: { participant: 3, control: 0 }`. The next real
participant gets number 3, and slot ((3 − 3) mod 128) + 1 = **1**.
Number 130 (the counter wraps at 128, so it replies 2) would give slot 128.

Each offset applies to one experiment only; the other three keep their own
(0 if they were never tested). Never change an offset once real
participants have started on that experiment: the slots already given
would repeat.

### Setting up the experiments on the DataPipe dashboard

Create the six real experiments, each connected to its **Zenodo record**,
and put their IDs in `config.js`. On each record, keep the files
**restricted** (the contact records hold names and email addresses).

| setting | 4 real responses experiments | 2 real contact experiments | test responses | test contact |
|---|---|---|---|---|
| **Enable data collection** | OFF until you recruit that phase; ON while recruiting | as the responses | ON | ON |
| **Enable condition assignment** | **ON, 128 conditions**, set BEFORE any real link is opened | OFF | **ON, 128 conditions** | OFF |
| **Stop after a set number of sessions** | your choice, as a guard | your choice | **OFF** | OFF |
| Enable base64 data collection | OFF | OFF | OFF | OFF |
| Validation: Allow CSV | ON | ON | ON | ON |
| Validation: Required Fields | `trial_type` (jsPsych writes it on every row) | **`participant_id`** (not `trial_type`) | `trial_type` | `participant_id` |

**Condition assignment.** Each responses experiment has ONE counter.
Every request returns the current number, 0 to 127, and moves it on; after
127 it starts again at 0. Nothing resets it, DataPipe does not record the
numbers it gave, and it answers even when the experiment is not accepting
data. Every request uses up a number: a session that stops after its
request leaves a gap. The experiment turns number *c* into slot *c* + 1,
and slot *n* uses row ((*n* − 1) mod 64) + 1 of the group's table, so 128
conditions are two rounds of the 64 rows. Set the 128 conditions before
anyone opens a real SONA link (§6a): a request to an experiment without
condition assignment fails, and the participant sees the "try again"
screen.

**Before every test round:** the test experiments must have data
collection ON and condition assignment ON (128); "Stop after a set number
of sessions" must be OFF on the test responses experiment, or test
sessions stop being able to start.

### A name collision worth knowing about

jsPsych writes its own `trial_type` column containing the *plugin* name,
and overwrites any other value we give that column. The lists also have a
`trial_type` column, containing the *design* label (`sat_only`, `conflict`,
`consistency`, `catch`). Two different things, same name.

The experiment writes the list's label as **`list_trial_type`**, next to
the list's **`pair_type`** (the type of the image pair). The lists are
never modified. When analysing, use `list_trial_type` / `pair_type`, and
ignore `trial_type` — it only tells you which plugin drew the screen.

---

## 4. Run a test session

`index.html` needs the public link-code file, `data/links/codes.json`
(§6, "Link codes"). Once it is there, open a **test code** link from your
`links_private_test.csv`, and type the superuser ID `Z_21121989` on the ID
screen:

```
https://<username>.github.io/<repo-name>/?code=<a test code>
```

A test code and the superuser ID each set `is_test = true` on every row,
so test sessions can always be filtered out. A test code is never blocked
by the completion check, so it can be run again. Repeat with a test code of
the other group, and with a few slots (each slot gives a different episode
order, set mapping and list order — `assignment.json`).

Without the file, or before it is committed, test on `dev.html`, which
keeps the old parameters:
`dev.html?group=participant&slot=1&pid=Z_21121989`.

The session runs in this order (both groups):

1. consent → 2. full screen and window check → 3. ID screen →
4. set-up screen and brightness → 5. gamma matching → 6. episode selection →
7. block 1 (reinstatement, 3 practice trials, 200 trials) → 8. 1-minute
rest → 9. block 2 (as block 1) → 10. word ratings → 11. CDS items →
12. save → 13. completion screen.

With `CONFIG.debug` on, the completion screen states whether the upload
succeeded and shows the raw DataPipe response.

Then confirm the file arrived on Zenodo (via the DataPipe experiment). The
DataPipe dashboard session counter should also increment.

For quick checks of one block, use `dev.html` instead (choose a group and
a slot first, or give a `?code=`): every preset except "Upload test" saves
locally. Its
"Shortened session" preset runs every step with each block cut to its
first 12 trials.

### If the upload fails

| Symptom | Cause |
|---|---|
| Completion screen offers an encrypted download | "Enable data collection" is off, and the Apps Script (§6b, §6d) failed too or `notify.url` is empty |
| A `Backup file received` email instead of `Saved` | "Enable data collection" is off (or DataPipe was down for over a minute): the file is in Drive, encrypted (§6d) |
| No upload attempted | the page is not on `*.github.io` (`platform: 'auto'`), or `platform` is set to `'local'` |
| Console: `jsPsychPipe is not defined` | unpkg blocked or offline |
| File arrives but is empty | check the console for an error thrown before the save node |

### Testing without uploading

Serve the folder over HTTP on your computer (`python3 -m http.server 8000`,
then open `http://localhost:8000/?code=<a test code>`, or
`http://localhost:8000/dev.html?group=participant&slot=1&pid=Z_21121989`).
Use `localhost`, not your computer's network address: the code check needs
the browser's Web Crypto, which works only on https pages and on
`localhost`. With
`platform: 'auto'` this is `local`: the CSV downloads to your Downloads
folder and nothing is sent anywhere — except the separate contact file, if
you type a name or email (see `DATA_DICTIONARY.md` §15). Useful for checking
the output columns without adding junk to the data store. Or use
`dev.html` → "Full session (local)".

---

## 5. The stimulus package (frozen)

The v5c package is already committed and in use:

```
data/sets/v5c_180/   README.txt, design.json, assignment.json, lists/ (8 lists),
                     practice/ (block1, block2: 3 trials each), items.csv
                     (406 items), preload.json (617 images), manifest.csv,
                     stimuli/ (632 images: 617 shown + 15 only on catch rows,
                     42 scenes), and a CSV copy of every JSON
```

It was verified against the package's checksums when it was committed (661
files). The earlier package `data/sets/v5b_180/` is still there, unused; it
will be removed in a separate change, and is left untouched until then. **Never edit, add, remove, re-encode, resize or rename
anything in this folder.** The experiment reads it as it is; the validator
refuses to start if its counts or structure differ from `design.json`.
Read its `README.txt` for the design.

To re-check it (for example before launch, on the deployed commit):

```bash
node tools/check_package.js
```

This runs the same checks as the browser (`src/validate.js`: every list
against `design.json`, the catch targets, the practice settings and files,
`preload.json` against the images shown, the excluded scenes, the
assignment table, the texts in both languages, the settings `index.html`
would use) and also checks that every image the package names is on disk,
that every file in `stimuli/` matches its SHA-256 in `manifest.csv`, and
that `items.csv` holds every item. It prints the image count (v5c_180: 617
shown + 15 only on catch rows = 632, 42 scenes). `node tools/check_package.js
<set>` checks another package. The practice now comes only from the
package, so the older v5b_180, whose design.json has no
`practice_feedback_trials`, no longer passes; that is expected.
It prints `PASS` or `FAIL` and exits 1 on any error. The placeholder
warning (the two `[GIVEN NAME]` markers in the English consent) remains
until they are filled in.

**One caution.** Git keeps every version of every file permanently, and PNGs
do not delta-compress. That is one more reason never to touch the package
files: any change adds its full size to history permanently.

Do **not** use Git LFS. GitHub Pages does not serve LFS files — it serves the
pointer instead, so every image would fail to load while the site itself
deploys normally. That is a difficult failure to diagnose.

---

## 6. Participant links

Each participant gets their own link, carrying **one code** and, optionally,
the language. Nothing else (the code below is an example, not a real one):

```
https://dpdrchain.github.io/dr_experiment/?code=K7Q2MXH9TRWB
https://dpdrchain.github.io/dr_experiment/?code=K7Q2MXH9TRWB&lang=ja
```

| parameter | required | value |
|---|---|---|
| `code` | **yes** | a code made by `tools/make_link_codes.py` (below). Any case; spaces around it are ignored |
| `lang` | no | `ja` for Japanese; English otherwise |

**What the code does.** The page looks the code up in the public file
`data/links/codes.json` and decrypts its entry. That gives the `link_id`
(for example `main_participant_017`), the phase (`test`, `pilot` or `main`),
the group and the slot. The group and slot are used as before: slot n uses
row ((n − 1) mod 64) + 1 of the group's table in `assignment.json`.
Participants cannot change their condition by editing the link, and the
link does not show their group.

**What is ignored.** `index.html` ignores `pid`, `group`, `slot`, `idate`
and `set` in the address, and none of them is recorded. The interview date
stays in your private table and is added to the data afterwards, joined on
`link_id`; `interview_date` is empty in the files.

**When the link does not work:**

- **"Invalid link".** The code is missing, unknown, malformed or edited.
  The screen says: "This link is not valid. Please open the link from your
  invitation email exactly as it was sent. If it still does not work,
  please contact the researcher."
- **"The link could not be checked".** `data/links/codes.json` could not be
  loaded, or the browser lacks Web Crypto. This is not the participant's
  fault, so it has its own message.

On either screen the session does not start, and nothing is recorded or
uploaded.

**What to put in the invitation email: the link AND the participant ID.**
The ID is no longer in the link, so every participant types it on the ID
screen (or gives their name and email address instead; the screen says
that all three is best). For example:

> Here is your link: https://dpdrchain.github.io/dr_experiment/?code=K7Q2MXH9TRWB&lang=ja
>
> Your participant ID (you will be asked for it): R_9rJJWk01c767jE8
>
> If the link does not work, please reply to this email.

The IDs are **case-sensitive**. `R_4EWNe48BIB50mVI` and `R_4ewne48bib50mvi`
are different identifiers, and the experiment rejects a typed ID in the
wrong format. The codes are not case-sensitive.

**Handing out codes.** Use the codes of each phase and group in slot order,
starting at 1, and never give one code to two people. Record who got which
in the private table (`pid`, `idate`, `tester`, `sent_date`, `notes`).
`tools/make_links.py` builds the links from it (commands below). Before
sending, open one participant link and one control link yourself (test
codes) and check the episode screens show the right wording (controls must
never see the word "interview").

**Completion check (same browser only).** A link that has been completed
shows only "You have already completed this study…" when it is opened
again, **except a test code**, which testers can run as often as they like.
As a second safeguard, a typed participant ID that has completed in that
browser is stopped the same way, straight after the ID screen, even on
another link, **except the superuser IDs** and **sessions started with a
test code**. A reload resumes the same link's session, test codes
included. (`README.md`, "Interruptions".)

**`dev.html`** keeps the old parameters for quick tests:
`dev.html?group=participant&slot=1&pid=Z_21121989&idate=2026-11-03`. It
also accepts `?code=`, opened the same way, so a code can be checked there;
the code wins if both are given. Every `dev.html` session is
`is_dev = true`.

### Link codes

Each link carries one random code (`?code=…`) in place of `pid`, `group`,
`slot` and `idate`. `index.html` opens it against the public file
`data/links/codes.json` (`src/link-code.js`, as described below).

`tools/make_link_codes.py` (Python 3.8+, standard library only) makes one
code per link. A link is a phase (`test`, `pilot`, `main`), a group and a
slot. Slots are numbered from 1 separately within each phase and group, and
slot n keeps its meaning (row ((n − 1) mod 64) + 1 of the group's table).
Test and pilot codes therefore reuse the first rows of the table, so that
testers see different counterbalancing orders.

Codes are 12 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0, O, 1,
I or L), with no separators. They are drawn with Python's `secrets` module
and are all different. No code consists only of digits, or of digits with a
single E, because Excel and Numbers would turn such a code into a number.
Codes are accepted case-insensitively.

#### What stays private and what is committed

| file | where | contents |
|---|---|---|
| `link_codes_private.csv` | `--private-dir`, **never committed** | `link_id, phase, group, slot, code, created_utc, pid, idate, tester, sent_date, notes` |
| `link_codes_manifest.txt` | `--private-dir`, never committed | counts per phase and group; the sha256 checksum of the public file |
| `backups/` | `--private-dir` | the three files as they were before each `--extend` |
| the public JSON | `--public-out`; a copy is committed as **`data/links/codes.json`**, which `index.html` reads | one encrypted entry per code. No codes, no participant IDs, no names, nothing about people |
| `links_private*.csv` | `--private-dir`, **never committed** (`tools/make_links.py`) | the links: `link_id, phase, group, slot, pid, tester, link` |

- **Where the private folder may be:** both scripts refuse to put it inside
  this repository. `.gitignore` also lists the private file names
  (`link_codes_private.csv`, `link_codes_manifest.txt`,
  `links_private*.csv`), as a second safeguard. The folder is created readable only by you (700), and
  the table and manifest are 600.
- **`link_id`:** readable, with no code in it, for example
  `main_participant_017` or `test_control_003`; a SONA **study code**
  (§6a) is `main_participant_study`, with its `slot` cell empty.
- **Columns you fill in:** `pid`, `idate`, `tester` (the lab member a test
  code was given to), `sent_date` and `notes` start empty. The script never
  changes them. You may also add columns of your own; they are kept as they
  are.
- **Codes on screen:** codes are never printed unless you add `--show`. With
  `--show`, the script prints the codes made by that run (with `--verify`,
  all of them).

#### Commands

Run them from your clone of this repository. The paths are examples; use
the same two paths every time.

First run (8 test, 16 pilot and 64 main codes per group, 176 in all):

```bash
python3 tools/make_link_codes.py \
    --private-dir ~/dpdr_private/link_codes \
    --public-out  ~/dpdr_private/link_codes/codes_public.json
```

Other counts: add `--test N`, `--pilot N` and/or `--main N` (per group).
Add `--study` for the six SONA study codes too (§6a; on an existing table,
`--extend --study`).

If the private table already exists, the script refuses to run. **Codes are
never made again or changed.** To add codes, use `--extend` with the number
of **additional** codes per group. A count you leave out adds none, and
slot numbers continue where they stopped:

```bash
# 4 more test codes per group (test slots 9 to 12)
python3 tools/make_link_codes.py \
    --private-dir ~/dpdr_private/link_codes \
    --public-out  ~/dpdr_private/link_codes/codes_public.json \
    --extend --test 4

# 20 more main slots per group (main slots 65 to 84)
python3 tools/make_link_codes.py \
    --private-dir ~/dpdr_private/link_codes \
    --public-out  ~/dpdr_private/link_codes/codes_public.json \
    --extend --main 20
```

What `--extend` does:

1. **Checks first.** It runs the same checks as `--verify`. If anything
   disagrees (for example, a row deleted in a spreadsheet), it changes
   nothing and says what is wrong.
2. **Keeps a copy.** The three files as they were go into
   `<private-dir>/backups/`.
3. **Adds the new rows** at the end of the table. Every existing row and
   every column you filled in stays as it was.
4. **Rewrites** the public file from the whole table, and updates the
   manifest.

Check, writing nothing:

```bash
python3 tools/make_link_codes.py \
    --private-dir ~/dpdr_private/link_codes \
    --public-out  ~/dpdr_private/link_codes/codes_public.json \
    --verify
```

It prints `PASS` or `FAIL` with a list of problems, and exits 1 on any
problem. It checks that:

- every private row's code is well formed and has an entry in the public
  file, which decrypts to the same `link_id`, phase, group and slot;
- no code or `link_id` appears twice;
- the slots run from 1 with no gaps;
- the public file has no extra entries;
- the public file is exactly what the table gives (it is rebuilt from the
  table and compared byte for byte);
- its sha256 matches the manifest.

#### The public file in the repository

`index.html` reads the public file from **`data/links/codes.json`**. After
making the codes, and again after every `--extend`, copy it there, check
the copy, and commit it. Run these from your clone:

```bash
mkdir -p data/links
cp ~/dpdr_private/link_codes/codes_public.json data/links/codes.json

python3 tools/make_link_codes.py \
    --private-dir ~/dpdr_private/link_codes \
    --public-out  data/links/codes.json \
    --verify

git add data/links/codes.json
git commit -m "Link codes: public file"
```

`--verify` with `--public-out data/links/codes.json` checks the copy in the
repository against your private table and the manifest. It writes nothing.
`node tools/check_package.js` also reports whether the file is there and
well formed. Without it, `index.html` cannot start a session:
`validate.js` warns in a debug session, and refuses a production session
(debug off), where participants see "The link could not be checked".

#### Building the links

`tools/make_links.py` (Python 3.8+, standard library only) reads the
private table and writes the links to a **private** file in the same
folder. There is one file per combination of filters and language:

- `links_private_pilot_ja.csv` for `--phase pilot --lang ja`;
- `links_private.csv` for no filters.

Its columns are `link_id, phase, group, slot, pid, tester, link`; `pid` and
`tester` are copied from what you typed in the table.

- **Options:** `--phase` and `--group` filter, and `--lang` adds `&lang=`.
  `--public-file` first checks that every selected code opens its entry in
  that public file.
- **Safety:** the same as `make_link_codes.py`. It refuses a folder inside
  the repository, and it reads tables saved by Excel or Numbers. Links are
  printed only with `--show`.

```bash
# Test links (lab members), Japanese and English
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --phase test --lang ja --public-file data/links/codes.json
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --phase test --lang en --public-file data/links/codes.json

# Pilot links, Japanese and English
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --phase pilot --lang ja --public-file data/links/codes.json
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --phase pilot --lang en --public-file data/links/codes.json

# Main links, Japanese and English
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --phase main --lang ja --public-file data/links/codes.json
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --phase main --lang en --public-file data/links/codes.json
```

These write `links_private_test_ja.csv`, `links_private_test_en.csv`, and
so on, in `~/dpdr_private/link_codes`. Add `--group participant` or
`--group control` for one group only (for example
`links_private_main_participant_ja.csv`). For Pavlovia, use the Pavlovia
address as `--base-url` (§7).

**Self-tests:**

- `python3 tools/test_make_links.py`: the link-building script.
- `node tools/test_link_code.js`: the page's code lookup
  (`src/link-code.js`) against the test vectors.
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_link_codes_e2e.js`:
  the code links in a browser, on `localhost`, with temporary codes made
  outside the repository. Playwright is installed as described in
  `tools/test_trial_label.js`.
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_dev_short_e2e.js`:
  the short test link and the "Please return to full screen" overlay, the
  same way.
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_layout_e2e.js`:
  the layout of the consent buttons ("I agree, continue" first, "I do not
  agree" smaller below it) and of long episode names (wrapping inside the
  card), in both languages and both groups, at 1056 x 666, 1280 x 720 and
  1440 x 900.
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_fixation_line_e2e.js`:
  the sentence about the fixation cross (once, on the screen before part 1's
  practice, in both languages and both groups, and in the short test link),
  and that both practice introductions fit 1056 x 666 without scrolling.
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_notify_e2e.js`:
  the save notifications (§6b): one beacon per event with exactly the
  listed fields and the masked file name, no personal data, none when the
  URL is empty, nothing changed when the beacon fails, none again after a
  reload. Nothing is sent (intercepted).
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_image_reveal_e2e.js`:
  how the images are shown (§6c), with decoding slowed down on purpose
  (0 to 300 ms of "loading" and 0 to 300 ms of "decoding" per image): a
  full block answered as fast as allowed, the practice feedback, the short
  test link, keys pressed before the images (ignored), forced fallback, a
  reload, and Chromium without delays. On every animation frame: never
  one image without the other. On every row: the fixation exactly
  `fixation_ms`, the timestamps in order, `rt` from the images. Memory:
  one pair held at most, the heap flat. About ten minutes.
- `node tools/notify/test_apps_script.js`: the Apps Script
  (`tools/notify/apps_script.gs`) in Node, with Google's services replaced
  by stand-ins: which messages it accepts, the rows, the emails, the daily
  caps, and the encrypted backup files (checks, Drive, attachment, reply).
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_sona_e2e.js`:
  SONA (§6a): study codes, the slot from DataPipe's condition counter after
  the ID screen, resuming with the same slot, the "try again" screen,
  invalid SONA links, the SONA ID screen (the ID locked, name and email
  required), the uploads per phase and group, the final screen and the
  return to SONA only after a confirmed save (or after the download), the
  short SONA test link, and that test codes and dev.html never use a real
  slot. Nothing is sent: DataPipe and SONA are intercepted (it fetches the
  DataPipe plugin 0.4.0 with `npm pack` once).
- `NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_robust_saving_e2e.js`:
  §3 and §6d: the counter offset, the SONA test accounts on a real link,
  the image time limit, the technical stop (3 in a row, 5 in a block,
  catch trials, practice not counted, a reload while saving, reopening
  the link), the three-step saving (DataPipe retried every 10 s, a lost
  reply then `FILE_EXISTS`, the Apps Script copy decrypted with a
  temporary test key, the encrypted downloads, the contact file), the
  contact address on every listed screen and the Wi-Fi sentence.
  Nothing is sent (DataPipe, SONA and the Apps Script intercepted); needs
  `gpg`. About twenty minutes.
- `node tools/test_pilot_ready_e2e.js`: §3, "The phases in use": main
  codes refused on `index.html` while `'main'` is not in `active_phases`
  and accepted once it is, `dev.html` unaffected, a test code refused
  without `'test'`; the contact file's `group`, `link_phase` and `link_id`
  (two SONA sessions, an individual code, `dev.html` without a code, and
  the encrypted backup, decrypted with a temporary test key); and
  `validate.js` with debug off. About five minutes.
- `node tools/test_page_language_e2e.js`: §6e: `<html lang>`, the
  no-translation attributes and meta tag and the tab title on the consent,
  episode, image-trial, resume and end screens (index.html with a test
  study code and an individual test code; the short test link) and on the
  invalid-link, error, window-too-small and stop screens, in both
  languages; `page_translated` when a translation is forced; the new
  "imagine" and word-rating texts exactly, and their fit at 1056 x 666.
  About twenty minutes.

#### Editing the table in Excel or Numbers

The table is UTF-8 with a byte order mark, so that Excel on the Mac shows
Japanese names correctly. You can fill in the empty columns and save:

- **Excel:** save as **CSV UTF-8 (Comma delimited)**. Plain "CSV" is not
  UTF-8 and is refused, with a message.
- **Numbers:** export to CSV with **Unicode (UTF-8)** encoding.

The table may come back with or without the byte order mark, with either
kind of line ending, and with empty rows at the end. A slot may be saved as
`17.0`. All of this is fine.

- **Codes:** they are read as text and cannot be turned into numbers.
- **`created_utc`:** it is written as `2026-11-24T05:06:07Z`. If a
  spreadsheet rewrites it in another form, `--verify` names the row; restore
  that cell from `backups/` or from an earlier copy.
- **Never edit** `link_id`, `phase`, `group`, `slot` or `code`, and never
  delete or reorder rows by hand. Sorting is harmless, though, since rows
  are matched by their code.

#### The public file and how an entry is encrypted

```
{
 "codes": { "<lookup key>": "<entry>", ... },
 "created_utc": "<the latest created_utc in the table>",
 "entry": "base64 of 160 bytes: ...",
 "format": "dpdr-link-codes-v1",
 "hash": "sha256 of the upper-case code, UTF-8, lower-case hex",
 "input": "remove surrounding spaces and upper-case the code before use ..."
}
```

Keys are sorted, with one space of indentation and a final newline, so the
same table always gives exactly the same file. Each entry can be read only
with its code. Without a code, the file shows only how many codes there
are: not their phases or groups, and not their link IDs.

All of the scheme uses only **SHA-256** and **HMAC-SHA256**, both in the
browser's Web Crypto API (`crypto.subtle.digest`, `sign` and `verify`). No
library is needed. With `C` the code's bytes:

| step | definition |
|---|---|
| code `C` | the typed code with surrounding spaces removed, upper-cased, as UTF-8 bytes (12 ASCII bytes) |
| lookup key `L` | `SHA-256(C)`, 32 bytes; its lower-case hex is the key in `codes` |
| encryption key `KE` | `HMAC-SHA256(key = C, message = "dpdr-link-codes-v1 encryption key")` (ASCII), 32 bytes |
| integrity key `KM` | `HMAC-SHA256(key = C, message = "dpdr-link-codes-v1 integrity key")` (ASCII), 32 bytes |
| plaintext `P` | 128 bytes: the JSON `{"group":…,"link_id":…,"phase":…,"slot":…}` for an individual code, or `{"group":…,"kind":"study","link_id":…,"phase":…}` (no slot) for a SONA study code, with keys sorted, no spaces and ASCII only, padded at the end with spaces (0x20) to 128 bytes, so every entry has the same size. Any other set of keys is rejected |
| keystream `S` | `HMAC-SHA256(KE, 0x00000000) ‖ HMAC-SHA256(KE, 0x00000001) ‖ HMAC-SHA256(KE, 0x00000002) ‖ HMAC-SHA256(KE, 0x00000003)`: a 4-byte big-endian counter, 128 bytes in all |
| ciphertext `X` | `P XOR S`, 128 bytes |
| tag `T` | `HMAC-SHA256(KM, "dpdr-link-codes-v1" ‖ 0x00 ‖ L ‖ X)`, 32 bytes (`L` as its 32 raw bytes) |
| entry | standard base64 (with `=` padding) of `X ‖ T`: 160 bytes, 216 characters |

**No nonce or IV.** Each code has its own keys, and each code encrypts
exactly one message, which never changes. Encryption is deterministic,
which is what makes the file reproducible.

**Decrypting.** Normalise the code and compute `L`, then look up `hex(L)`
in `codes`. If there is no entry, the code is unknown.

1. Base64-decode the entry. It must be exactly 160 bytes.
2. Split it into `X` (the first 128 bytes) and `T` (the last 32).
3. Recompute the tag from `KM`, `L` and `X`, and compare it with `T` in
   constant time (`crypto.subtle.verify`). **If they differ, reject the
   code:** never use an entry that fails this check.
4. Only then compute `P = X XOR S` and parse it as JSON (the trailing
   spaces are valid JSON whitespace).

The tag covers `L`, so an entry moved to another code's key fails too.
`tools/make_link_codes.py` also rejects a decrypted entry whose `link_id`
does not match its phase, group and slot.

The experiment's implementation is `src/link-code.js`, checked against the
test vectors by `node tools/test_link_code.js`. A minimal version of the
same steps:

```js
const subtle = crypto.subtle, enc = new TextEncoder();
const FORMAT = 'dpdr-link-codes-v1';
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const hmacKey = (raw, use) => subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
const hmac = async (raw, msg) => new Uint8Array(await subtle.sign('HMAC', await hmacKey(raw, 'sign'), msg));

// The entry for a typed code, or null (unknown code, or the entry fails the
// integrity check). atob() throws on a malformed entry: treat that as null.
async function openLinkCode(input, publicFile) {
  const code = enc.encode(input.trim().toUpperCase());
  const lookup = new Uint8Array(await subtle.digest('SHA-256', code));
  const entry = publicFile.codes[hex(lookup)];
  if (!entry) return null;                                   // unknown code
  const raw = Uint8Array.from(atob(entry), (c) => c.charCodeAt(0));
  if (raw.length !== 160) return null;
  const ct = raw.slice(0, 128), tag = raw.slice(128);
  const encKey = await hmac(code, enc.encode(FORMAT + ' encryption key'));
  const macKey = await hmac(code, enc.encode(FORMAT + ' integrity key'));
  const signed = new Uint8Array([...enc.encode(FORMAT), 0, ...lookup, ...ct]);
  if (!(await subtle.verify('HMAC', await hmacKey(macKey, 'verify'), tag, signed))) return null;
  const pt = new Uint8Array(128);
  for (let i = 0; i < 4; i++) {
    const ks = await hmac(encKey, new Uint8Array([0, 0, 0, i]));
    for (let j = 0; j < 32; j++) pt[32 * i + j] = ct[32 * i + j] ^ ks[j];
  }
  return JSON.parse(new TextDecoder('ascii').decode(pt));   // {group, link_id, phase, slot}
}
```

`crypto.subtle` exists only on secure pages: https, which covers GitHub
Pages and Pavlovia, or `localhost`.

**Test vectors:** `tools/link_codes_test_vectors.json`. Its codes
(`TESTVECTRA23`, `TESTVECTRB45`, `TESTVECTRC67`, `TESTVECTRD89`) are
reserved: the script never generates them, so they are in no real table.
Two of the inputs are lower case or have surrounding spaces, to test the
normalisation.

- **Each vector:** the input, the normalised code, `L`, `KE`, `KM`, `P`,
  `X`, `T`, the entry, and the decrypted object.
- **`must_fail`:** five entries that must be rejected. They are a flipped
  ciphertext bit, a flipped tag bit, another code's entry, a code differing
  in one character, and an entry cut short.

To regenerate the vectors, run
`python3 tools/make_link_codes.py --make-test-vectors tools/link_codes_test_vectors.json`.
The self-test checks that the file matches the script.

**What the code cannot hide.** The page has to know the group to run the
session. Anyone who opens the browser's developer tools can therefore see
the group, in the page's memory and in the progress it stores (the
`link_id` contains it). The code stops participants from changing
condition by editing the link, and keeps the link from showing their group.
It does not hide the group from someone who looks for it on purpose.

**A note on strength.** A 12-character code has about 59 bits of
randomness. Someone with the public file could, in principle, test
guessed codes against it offline. Finding any valid code among a few
hundred would take days of dedicated GPU time, far beyond what anyone
would spend to change condition.

#### Self-test

```bash
python3 tools/test_make_link_codes.py
```

It runs everything in a temporary folder outside the repository and prints
`OK` at the end:

- **Your runs:** first run, refusal to overwrite, and `--extend` with
  hand-typed columns (including Japanese text, line breaks, commas and an
  extra column) kept as they were.
- **Spreadsheet files:** tables saved with and without a byte order mark,
  and as a spreadsheet saves them.
- **`--verify`:** passing, and failing after a dozen deliberate edits.
- **The scheme:** the test vectors.
- **Safety:** the refusal inside the repository.

### Short test links (dev.html)

A short test link runs the whole session as a participant sees it, in the
chosen language, without the developer menu. It is for someone (for
example a research assistant checking the Japanese wording) who should go
through every screen and also check that uploading works:

```
https://dpdrchain.github.io/dr_experiment/dev.html?code=<test code>&lang=ja&preset=short&n=41
```

**What it runs:**

- consent, ID screen, set-up, brightness and calibration;
- the episode screens;
- the **practice of both blocks in full**;
- each block cut to its first **n** main trials. With 41, the first short
  break, after trial 40, is shown. If the cut comes before a block's first
  catch trial (n below 11 to 37, depending on the list), that catch trial
  is added after trial n.
- the one-minute rest, whose **Continue is available at once**
  (`rest_skipped` recorded);
- the word ratings and the CDS items;
- the final screen, which always shows the saving-status box, so the
  tester can see whether the upload worked.

No trial labels are shown.

**Where the data go.** The responses and the separate contact file are
uploaded like a real session, but only to the **test** DataPipe
experiments (`datapipe.test`, §3), never the real ones. File names
start with **`dev_`** (`dev_test_participant_Z_21121989_v5c_180_….csv`,
`dev_test_participant_contact_…`). Every row has `is_dev`, `is_test`,
`shortened`, `shortened_to = n`, `link_id` and `link_phase`.

**Rules:**

- **Test codes only.** A pilot or main code, a link without a code, or an
  `n` outside 1 to 200 shows a short message, *"Short test link refused"*,
  and does not start.
- **Reusable.** The link never expires and can be run any number of times,
  since dev.html has no completion check. A reload resumes the session.
- **Not on index.html.** It ignores `preset` and `n`, so test codes there
  still run the full session.

**What to tell the tester:** type the test ID `CHAIN_2026` on the ID
screen. If they fill in a name and email, those are uploaded too, to the
test contact experiment, which tests that upload as well.

**Building the links.** Japanese, 41 trials per block, one link per test
code, run from your clone:

```bash
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --dev-short 41 --lang ja --public-file data/links/codes.json
```

This writes `links_private_test_ja_short41.csv` in the private folder; add
`--show` to print the links.

- **Only test codes:** `--dev-short` selects the test rows by itself, and
  refuses `--phase pilot` or `--phase main`.
- **Other variations:** use `--lang en` for English, and `--group
  participant` or `--group control` for one group
  (`links_private_test_participant_ja_short41.csv`).

---

## 6a. Recruiting through SONA

Participants are recruited through **SONA**, for the pilot and the real
study. SONA shows every participant of a study the **same link** and adds
the participant's SONA survey code to it, so participants cannot receive
individual codes. Each SONA study therefore gets one **study code**: it
gives the phase and the group, and the **slot is assigned when the
session starts**, by DataPipe's condition counter. (This follows SONA's
jsPsych instructions, https://www.sona-systems.com/help/jspsych/, except
that the return to SONA waits for the upload; see below.)

There are **four SONA studies**: pilot/participants, pilot/controls,
main/participants and main/controls. Their SONA survey codes are probably
**different for the same person in different SONA studies**. In a SONA
session the participant ID is the SONA ID, so **name and email address are
both required** there: they are what links the same person across studies
and to the questionnaire.

### The link

```
https://dpdrchain.github.io/dr_experiment/?code=<study code>&sona_id=%SURVEY_CODE%&lang=ja
```

Paste it into the SONA study's **Study URL** field as written, with
`%SURVEY_CODE%` left as it is: SONA replaces it with each participant's
survey code. The experiment reads `sona_id` from the address (as SONA's
`jsPsych.data.urlVariables()['sona_id']`). It must be 1 to 12 letters or
digits (SONA's codes are numbers of 4 to 7 digits); a study code with no
`sona_id`, or anything else, shows the "Invalid link" screen.

### What happens in a session

1. Consent, full screen and the window check: as always. Opening the link
   uses nothing up.
   **The ID screen** of a SONA session: the participant ID field is filled
   in with the `sona_id` and cannot be edited (greyed); the ID check
   accepts it (1 to 12 letters or digits), and it is the `participant_id`
   recorded (`id_source = sona`). **Name and email address are both
   required**: the screen cannot be continued without them, and its text
   no longer offers "an ID, or a name and email". Sessions with an
   individual code keep the usual ID screen.
2. **After the ID screen**, the experiment asks the responses experiment of
   its phase and group (§3) for a condition number (never on page load).
   While it waits, *"Please wait a moment."* is shown. Slot = ((number −
   offset) mod 128) + 1 (1 to 128; the offset is 0 unless set, §3), and
   slot *n* uses row ((*n* − 1) mod 64) + 1 of the group's table, as for
   every link.
3. The slot is **stored at once with the session's progress**, so a reload
   or a resumed session uses the same slot and never asks again.
4. If the request fails (no network, DataPipe refuses, or no reply in 20
   seconds): a screen asks the participant to **try again in a few
   minutes**, with a button that asks again; from the second failure on it
   adds the researcher's contact address. There is no way past it, and
   never a random or default slot.
5. The rest of the session, as always. The responses go to the responses
   experiment of the phase and group, the contact file to the contact
   experiment of the phase.
6. **Back to SONA**, only **after DataPipe has confirmed** that the
   responses were saved. The final screen thanks the participant, says the
   responses have been saved and asks them not to close the page, because
   in a few seconds they will be returned to SONA, where the participation
   is recorded. It does so after 5 seconds, and has a button ("Return to
   SONA now") to do it at once. The address is always the study's
   completion URL with the `sona_id` added. Below the button, one line
   links to **SONA's progress page** (`CONFIG.sona.progress_url`, in a new
   tab), where participants can check their participation record
   afterwards; it is never a substitute for the completion URL. Nothing is
   said about the reward. A copy saved by the Apps Script (step 2 of the
   saving, §6d) counts as saved too. If both DataPipe and the Apps Script
   fail, the **encrypted** download screen is shown (§6d), and there is
   **no automatic return**: once the file (or both files) has been
   downloaded, the "Return to SONA" button appears below the email
   instruction, with the same progress-page line below it. After a
   **technical stop** (§6d) there is never a return to SONA.

Every row records `sona_id`, `slot`, `slot_source = datapipe` and
`datapipe_condition` (the raw number). Files are named
`<phase>_<group>_<sona_id>_v5c_180_<Japan time>.csv` and
`<phase>_<group>_contact_<sona_id>_<Japan time>.csv` (DATA_DICTIONARY §1,
§15).

**Resuming and the completion check** are keyed to the study code's
`link_id` **plus the `sona_id`**, since everyone in a SONA study shares the
code: the same SONA participant reopening the link in the same browser
resumes, or, once finished, sees only the completion message.

> **Nobody should go past the ID screen on a real SONA link before
> recruiting.** Every condition request uses up a number on the real
> counter, and nothing resets it. Opening the link and looking at the
> consent screen is harmless; the request happens only after the ID screen.
> To try the flow, use a test study link or the short SONA test link
> (below). The ID field of a SONA session cannot be edited, so a superuser
> ID cannot be typed there.

### Test sessions never touch the real counter

- **Test study codes** (test/participant, test/control) work like the real
  ones but ask the **test** responses experiment for the slot (one counter
  for both groups) and upload to the test experiments. **Only the short
  SONA test link** (below, test/participant on dev.html) returns to SONA,
  through `CONFIG.sona.completion_urls.test`. The other test study code
  (`test_control_study`) **never returns to SONA**, on `index.html` or on
  `dev.html`, even with the test URL set.
- **dev.html** with a study code (`dev.html?code=<study code>&sona_id=1234`)
  also uses the test counter, and never returns to SONA, except the short
  SONA test link (below).
- **Individual codes** keep working exactly as before (test codes, and a
  fallback for anyone recruited outside SONA). A `sona_id` in their link is
  ignored: not recorded, no return to SONA. **A fallback individual code
  uses its fixed slot and does not move DataPipe's counter, so its slot can
  repeat one the counter gave.**
- **Pavlovia** has no DataPipe: a study code there shows the "Invalid link"
  screen (the reason is in the debug box).

### SONA test accounts on the real links

**`CONFIG.sona.test_ids`** (now `['24722', '17411']`) lists SONA IDs of
the lab's own SONA test accounts. A session on a **real** SONA study link
(pilot or main) with one of these `sona_id`s runs **exactly** like a real
one: it asks the **real** counter for its slot (so it moves the real
counter, and the offset in §3 is then needed), uploads to the **real**
experiments, sends the notification and returns to SONA. The only
differences:

- `is_test = true` on every row (and in the contact file), so it can be
  excluded;
- its notification's subject starts with `[TEST] `.

Its files therefore sit in the **pilot's (or main's) Zenodo deposit**,
among the real ones. Exclude them in the analysis by `is_test` (and, to be
safe, by these SONA IDs too). `validate.js` checks that each entry is 1 to
12 letters or digits, written as a string (`'24722'`, not `24722`).

### The short SONA test link (one test study code, dev.html only)

To take part in a **SONA test study** with SONA test accounts, in a short
session, and check that the SONA ID is read and saved and that SONA marks
the participation as completed.

- **Exactly one study code** can do this: the one named by
  `CONFIG.sona.short_test_link_id` (`test_participant_study`).
- **It works only on dev.html with `preset=short`:**
  `dev.html?code=<that code>&sona_id=%SURVEY_CODE%&lang=ja&preset=short&n=N`.
  On `index.html` it shows the "Invalid link" screen, and on `dev.html`
  without `preset=short` a "Short test link refused" page, so it can never
  be mistaken for a real link.
- **The session:** the short session of the short test link (practice in
  full, `n` trials per block, a catch trial in each block, the rest
  skippable, no trial labels); the ID filled in with the `sona_id` and
  locked, name and email required, as in a real SONA session; the slot from
  the **test** counter; uploads only to the **test** experiments (every row
  `is_dev = True`, `is_test = True`; files `dev_test_participant_<sona_id>_…`).
- **At the end** it returns to SONA through the **test completion URL**
  (`CONFIG.sona.completion_urls.test`) exactly as a real SONA session
  would: only after DataPipe has confirmed the save, after 5 seconds or
  with the button. If that URL is empty, there is no return.
- **Every other code** behaves as before: the other test study code
  (`test_control_study`), all real study codes and all individual codes.

To make the link (from your clone; once the study codes exist):

```bash
cd ~/Documents/postdoctoral_research/dpdrchain/dr_experiment
python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
    --base-url https://dpdrchain.github.io/dr_experiment/ \
    --sona --dev-short 41 --lang ja --public-file data/links/codes.json
```

This writes `links_private_sona_test_participant_ja_short41.csv` (one
link) to your private folder; add `--show` to print it. Paste the link
into the SONA **test** study's Study URL field, and that study's
client-side completion URL (without the trailing X's) into
`CONFIG.sona.completion_urls.test`. `make_links.py` refuses any other code
for this option. It is set now, for the SONA test study (`experiment_id`
427):

```js
test: 'https://bs-hokudai.sona-systems.com/webstudy_credit.aspx?experiment_id=427&credit_token=4a8b455400954c56a9afad808234ab24&survey_code=',
```

### Setting it up

1. **DataPipe** (§3): the real experiments of the phase made and their
   IDs in `config.js` (`datapipe.pilot`, later `datapipe.main`), and the
   phase in `active_phases` (§3, "The phases in use"); condition assignment
   **ON with 128 conditions** on the four real responses experiments, set
   **before any real link is opened**; OFF on the two contact experiments;
   the Zenodo records restricted; data collection OFF on the real
   experiments until you need them. The test responses experiment: condition
   assignment ON (128) and **"Stop after a set number of sessions" OFF**.
2. **The study codes**, once (they are added to your private table and the
   public file; existing codes are untouched, and a study code is never
   made again):

   ```bash
   python3 tools/make_link_codes.py --private-dir ~/dpdr_private/link_codes \
       --public-out data/links/codes.json --extend --study
   python3 tools/make_link_codes.py --private-dir ~/dpdr_private/link_codes \
       --public-out data/links/codes.json --verify
   ```

   This adds six study codes (`test_participant_study`,
   `test_control_study`, `pilot_participant_study`, `pilot_control_study`,
   `main_participant_study`, `main_control_study`), each with an empty
   slot cell. Commit `data/links/codes.json` (never the private folder).
3. **The SONA links** (written to a private file, as all links):

   ```bash
   python3 tools/make_links.py --private-dir ~/dpdr_private/link_codes \
       --base-url https://dpdrchain.github.io/dr_experiment/ \
       --sona --lang ja --public-file data/links/codes.json
   ```

   This writes `links_private_sona_ja.csv`, one link per SONA study
   (pilot and main, both groups), ready to paste into each study's **Study
   URL** field. For a SONA test study, add `--phase test`
   (`links_private_sona_test_ja.csv`). Add `--show` to print them.
4. **The completion URLs.** In each SONA study, the Study Information page
   shows two "Completion URLs": copy the **client-side** one
   (`…/webstudy_credit.aspx?experiment_id=…&credit_token=…&survey_code=XXXX`),
   remove the trailing X's so it ends in `survey_code=`, and paste it into
   `config.js`. Never use the **server-side** one
   (`…/services/SonaAPI.svc/WebstudyCredit…`); `validate.js` refuses it.

   - **Each SONA study has its own completion URL**: its own
     `experiment_id` and `credit_token`. Changing a study's Study URL in
     SONA does **not** change its completion URL.
   - **The four real ones must each be copied from their own SONA study**
     (pilot/participants, pilot/controls, main/participants,
     main/controls) before recruiting; never reuse the test study's.
   - **They are public by design** (SONA's client-side method: the browser
     must see the URL to go there), so after data collection, **check that
     every participant SONA marks as completed has a data file**, matched
     by `sona_id`.


   ```js
   sona: {
     completion_urls: {
       pilot: { participant: '…survey_code=', control: '…survey_code=' },
       main:  { participant: '…survey_code=', control: '…survey_code=' },
       test:  '…survey_code=',   // the SONA test study: the short SONA test only
     },
     redirect_delay_ms: 5000,
   },
   ```

5. Set `debug: false` before recruiting. `validate.js` then refuses to
   start while any real DataPipe ID or completion URL is a placeholder, a
   real ID equals a test ID or another real ID, or a URL does not start
   with `https://` and end in `survey_code=` (a URL still ending in X's,
   or the server-side URL, is an error at any time).

---

## 6b. Save notifications

Neither DataPipe nor Zenodo tells you when a session's data have been
saved. With **`CONFIG.notify.url`** set (in `config.js`), each session
sends **one short message** to a Google Apps Script web app run from
**dpdr.chain@gmail.com**, which adds a row to a log sheet and sends a short
email. Setting it up, step by step: **`tools/notify/README.md`**.

- **When:**
  - `saved` the moment DataPipe confirms the upload (the same moment the
    return to SONA is allowed);
  - `received` when DataPipe has received the file but will upload it to
    Zenodo later. The session counts as saved and the SONA return still
    happens, but **check that file on Zenodo later**;
  - `save_failed` when DataPipe has failed for good (after a minute of
    retries), before the encrypted copy goes to the Apps Script (§6d). An
    encrypted backup file email usually follows; if it does not, the
    participant was shown the encrypted download screen;
  - `technical_stop` when a session stops because the images did not load
    (§6d), sent before the data are saved; a `saved`, `received` or
    `save_failed` follows as usual.

  At most one of each per session, never again after a reload. On
  Pavlovia, `saved` or `save_failed` after Pavlovia's own save (nothing in
  Pavlovia's pilot mode); nothing on localhost.
- **Subjects:** `Saved: main / participant / slot 7`,
  `Received (Zenodo pending): …`, `Save failed: …`, `Technical stop: …`,
  with `[TEST] ` in front for test codes, `dev.html` and the SONA test
  accounts (§6a) (`dev` instead of the phase when a `dev.html` session has
  no code).
- **Encrypted backup files.** The same web app also receives step 2 of the
  saving (§6d): a data file encrypted in the browser, which it saves in
  Drive and emails as an attachment (`Backup file received: …`). Setting
  it up: `tools/notify/README.md`, "Updating: encrypted backup files".
- **No personal data.** The message carries only the event, phase, group,
  slot, slot source, experiment version, package, `is_test`, `is_dev`, the
  session start, the event time, the duration, and the **masked** file name
  (`main_participant_*****_v5c_180_2026-12-08T14-32-05.csv`: the SONA ID
  or participant ID replaced by `*****`). The time stamp, phase and group
  identify the file on Zenodo. No name, email, ID, SONA ID, link code or
  answers.
- **Fire and forget.** It is sent with the browser's `sendBeacon`, which
  delivers it even when the page then goes to SONA or is closed. It never
  delays or changes the end screen, the return to SONA or anything else;
  if the browser cannot send it, nothing happens. Empty `url`:
  notifications off, and nothing else changes (`validate.js` warns;
  a `url` that is not `https://script.google.com/macros/s/<id>/exec` is an
  error).
- **The URL is public** in the experiment's code, so anyone could post to
  it. The script accepts only messages with exactly the expected fields
  and values, and stops emailing (but keeps logging) after 60 notification
  emails a day (30 backup file emails and 200 Drive saves a day).
- **A missing notification does not mean missing data** (a closed laptop,
  a network drop, the daily cap), and a row could in theory be faked. So
  regularly (e.g. weekly) compare these three with each other:
  - SONA's completions;
  - the log sheet;
  - the DataPipe dashboard's "Completed sessions" count.

  After data collection, check that every participant SONA marks as
  completed has a data file, matched by `sona_id` (§6a).

---

## 6c. How the images of a trial are shown

Downloading an image does not decode it: a browser turns the file into
pixels only when it first paints it, or when asked in advance. Each trial
used to draw two new images, and a browser could paint one as soon as its
own decoding finished, so the two sometimes appeared one after the other
(seen in Chrome on macOS, most after fast responding), and `rt`, measured
from the start of the trial, included that delay.

Now (`src/phases/pair-images.js`):

1. When the **fixation cross** appears, both images of the coming trial
   are decoded in advance. Only that pair is kept; it is released after
   the trial's last screen showing it (the feedback screen in the
   practice), so memory does not grow over the 406 image-trial screens of a
   session.
2. The fixation always lasts **exactly `timing.fixation_ms`** (500 ms),
   never longer.
3. The **trial screen** shows the question and the two image frames, and
   **both images in the same instant, as soon as both are decoded**.
   Normally they are ready before the fixation ends, so they appear with
   the question, as before. If not, the frames stay empty until both are
   ready (there is no time limit).
4. Keys are accepted, and **`rt` is measured, from that instant**. Keys
   pressed before it are ignored. The time from the trial screen is kept
   as `rt_from_trial_start`.
5. The practice feedback screens re-use the same decoded images.
6. If the browser cannot decode in advance (`decode()` missing or
   failing), both images are shown together the ordinary way once both
   have loaded, and the trial is flagged `images_reveal_mode = fallback`.

Catch trials show no images and are unchanged. The image files, the
frozen lists and the trial order are unchanged.

**The new columns** (DATA_DICTIONARY.md §7, with the subtraction for
each interval): on every image-trial row, five times on the session clock
(ms since the session start): `prev_trial_end_ts`, `fixation_start_ts`,
`trial_screen_ts`, `images_shown_ts`, `response_ts`; and `rt` (from the
images), `rt_from_trial_start`, `images_ready_ms` (how long the frames
stayed empty), `images_ready_before_trial`, `images_decode_gap_ms`,
`images_reveal_mode`. On every row, per block (main image trials only):
`images_ready_median_ms_b<p>`, `images_ready_max_ms_b<p>`,
`images_fallback_n_b<p>`.

**Checking them after data collection** (thresholds to be decided after
the pilot):
- `images_fallback_n_b1` and `_b2` should be 0. A session with fallback
  trials ran on a browser that could not decode in advance; look at its
  `user_agent`.
- `images_ready_median_ms_b<p>` should be 0. Flag sessions with a median
  above 0, a long `images_ready_max_ms_b<p>`, or many trials with
  `images_ready_ms > 0`: a slow or overloaded device.
- `trial_screen_ts − fixation_start_ts` should be about 500 ms on every
  image trial.
- For the analysis, use `rt` (from the images). `rt_from_trial_start`
  minus `rt` equals `images_ready_ms`.

The browser test `tools/test_image_reveal_e2e.js` slows decoding down on
purpose and checks all of this (the self-test list below).

---

## 6d. Robust saving: image time limit, technical stop, three-step saving

### The image time limit

**`CONFIG.timing.image_fail_ms`** (10000). If a pair is still not ready
(decoded) 10 seconds after its trial screen, the trial is **skipped**: no
pictures, no response, the session moves on. The row stays in the data
with `images_failed = true`, `images_failed_ts` (when it was skipped),
the trial's timestamps up to then, and `response`, `rt`,
`rt_from_trial_start`, `response_ts`, `images_shown_ts` all empty
(`no_response = true`). This applies to practice and main trials (catch
trials have no pictures). A skipped practice trial gets no feedback
screen. Every row records `images_failed_n_b1` and `_b2` (main trials
only).

### The technical stop

If the pictures keep failing, the session cannot give useful data, so it
stops (**`CONFIG.technical_stop`**):

- **3 main image trials in a row** failed, or **5 in one block**;
- **practice trials never count** (a failed practice trial is still
  skipped and recorded);
- **catch trials do not break a run**: failed, catch, failed, failed is 3
  in a row. A trial whose pictures were shown resets the run;
- the run is counted within a block (it starts again at 0 in block 2).

What the participant sees: *"The study cannot continue. The study cannot
continue because of a technical problem. Your answers so far have been
saved. Please contact dpdr.chain@gmail.com and mention that the study
stopped because of a technical problem."* (and the Japanese). Nothing
else of the session runs. Before that screen:

1. every row gets `ended_early = true` and `end_reason = 'images_failed'`;
2. a `technical_stop` notification is sent (§6b);
3. the data so far are saved through the **three steps** below, as at
   the normal end. If they had to fall to step 3, the sentence "Your
   answers so far have been saved." is left out and the download
   instructions follow.

**There is never a return to SONA after a stop** (no automatic return,
no button): the participant contacts you, and you decide about the
credit. The stop is stored with the session's progress, so a reload
during the saving goes straight back to the saving (never to the task),
and **reopening the link later shows the stop screen again** (no resume,
no SONA; a test code or a SONA test account starts a new session instead).

### Three-step saving

At the end of a session (and after a technical stop) the responses are
saved in up to three steps; the first that works counts. Every row
records which one in **`save_route`** (`datapipe`, `apps_script`,
`download`; `pavlovia` or `local` on those platforms). `save_route` is
set **before** the file is made (and encrypted), so the file itself says
how it was saved.

1. **DataPipe.** One attempt may take up to **60 seconds**
   (`CONFIG.backup.attempt_timeout_ms`): DataPipe replies only once Zenodo
   has the file, and the responses file is several megabytes. After a
   failed attempt, the next starts **10 seconds** later
   (`retry_every_ms`); no attempt starts more than **90 seconds** after the
   first (`retry_for_ms`). So at worst (every attempt hanging) about 2.5
   minutes pass before step 2; attempts failing quickly are tried 9
   times. From the first failure on, the screen says *"Your responses are
   being saved. Please keep this page open."* **If DataPipe answers "a file
   with this name already exists" (`FILE_EXISTS`) on any attempt, the
   attempts stop and step 2 follows**: the encrypted backup is sent too (a
   duplicate copy is harmless, a lost file is not). Every reply DataPipe
   gave is kept in the debug box and, if step 2 or 3 is needed, in
   `datapipe_replies`.

   **Every save has its own file name** (§ below, "File names"), so
   FILE_EXISTS can only come from this same save's earlier attempt (one
   that timed out but arrived), never from an earlier session.
2. **The Apps Script.** The browser **encrypts** the file with the
   researchers' **public key** (`CONFIG.backup.public_key`, OpenPGP.js
   6.3.3, vendored in `vendor/openpgp-6.3.3/`, never fetched from a CDN)
   and posts it to `CONFIG.notify.url` (§6b), which saves it in Drive and
   emails it as an attachment. Only the encrypted text and a few labels
   (masked file name, phase, group, slot, `is_test`, `is_dev`) leave the
   browser. It counts as saved only when the script's reply says
   `"ok": true` (two attempts). A `save_failed` notification is sent
   before this step.
3. **An encrypted download.** If step 2 fails too, the file is encrypted
   again with `save_route = 'download'` and offered as
   `<file name>.csv.asc`, with *"Please download the file with the button
   below and send it by email to dpdr.chain@gmail.com. The file is
   encrypted, so that only the researchers can open it."* **There is no
   plaintext download any more** (except on localhost, below).

**The contact file** (name and email) follows the same steps. If its
upload fails during the session, the browser encrypts it at once and
keeps only the encrypted copy in its stored progress (the plain text stays
only in the open page's memory). At the end, DataPipe is tried again
(with the plain text if the page still has it), then it is sent as its
own encrypted message to the Apps Script, then offered as a second
download button ("Download file 2 of 2"). On SONA, the "Return to SONA"
button appears once every offered file has been downloaded.

**Pavlovia:** Pavlovia's own save comes first; if it fails, steps 2 and 3.
On success `save_route = 'pavlovia'`. After a technical stop on Pavlovia
the data go straight to steps 2 and 3 (Pavlovia's upload needs the
experiment's timeline, which has ended). **Localhost** keeps the
**plaintext** download (`save_route = 'local'`), for checking files
during development.

The progress stored in the browser (to resume after a reload) stays
plaintext, as before, and is deleted **as soon as the responses are
confirmed saved** (DataPipe or the Apps Script), together with the
completion record being written, **before** the end screen and the return
to SONA. If the saving fell to the encrypted download, it stays until
every file has been downloaded: a reload on the download screen saves
again (all three steps, under a new file name).

### File names

```
<phase>_<group>_<sona_id or participant ID>_<set>_<session start>_saved<save time>.csv
<phase>_<group>_contact_<sona_id or participant ID>_<session start>_saved<upload time>.csv
```

Both times in Japan time. The save time is when the page's saving began
(one name for every attempt and the backup of that save); a page that
saves again (a reload on the download screen) uses a new one. The masked
name in the notifications and backups is the same with `*****` in place of
the ID. `_resumed<n>` is no longer used: `resume_count` records resumes.
The Apps Script accepts the old names and the new ones (it must be updated
first: `tools/notify/README.md`, U9).

### Reopening a link, old sessions, two tabs

- **A saved session is never resumed.** Opening the link again shows "This
  study has already been completed". **Test codes and the SONA test
  accounts** (`CONFIG.sona.test_ids`) record no completion: they start a
  **new** session (new start time, new file names; a study code asks the
  counter for a **new slot**, as any test-account session does).
- **An old unsaved session is started again**, not resumed, when it was
  last active more than **`CONFIG.progress.max_resume_hours`** (24) hours
  ago. Its rows so far go out first as an **encrypted backup marked
  partial** (`…_partial<time>.csv.asc`; the email says "Backup file
  received (PARTIAL)"); if the Apps Script cannot be reached, that
  encrypted copy is kept in the browser and sent at the next saving. The
  new session **keeps a study code's slot** and records
  `previous_session_start`, `previous_session_last_active` and
  `previous_session_partial_backup`.
- **One tab per session.** If the same link is opened in a second tab or
  window of the same browser while the session runs there, the second shows
  only *"The study is already open in another tab or window of this
  browser. Please continue there, and close this page."* and records
  nothing. Closing the first and reopening the link resumes as usual. (The
  check needs `BroadcastChannel`, which every current browser has.)

### The public key

`CONFIG.backup.public_key` holds the researchers' OpenPGP **public** key
(fingerprint `5450 7DFD EE4D 809B 3EF6 5366 0FB8 492D 24AA B71D`), pasted
as armored text, one line per array entry. Only the public key goes in
the repository; the private key stays on the lab machine (the Zenodo
backup tools use the same pair). To replace it:

```bash
gpg --armor --export <fingerprint> > dpdr-public-key.asc
```

then paste the lines of `dpdr-public-key.asc` into `public_key` (keeping
the `[ ... ].join('\n')` form), and run `node tools/check_package.js`.
`validate.js` checks the armor, the checksum and that it is a public key:
an **empty or invalid key is an error with debug off** (the experiment
does not start), a warning with debug on; **a private key is always an
error**.

Decrypting a backup file (an email attachment, a Drive file or a file a
participant sent): `tools/notify/README.md`, "Decrypting a backup file".

### Testing it

`tools/test_robust_saving_e2e.js` (the self-test list below) runs all of
this in a browser with DataPipe, SONA and the Apps Script intercepted:
nothing is sent for real. It makes a temporary gpg key pair, serves the
experiment with its public key, and decrypts what the browser sent or
offered. It never touches the real key.

To try the real Apps Script once it is updated: run a short SONA test
link session (§6a) with DataPipe failing (for example, switch off "Enable
data collection" on the **test** responses experiment for a minute): the
`Save failed` email, then a `Backup file received` email with the
`.csv.asc` attachment, should arrive. Switch data collection back on
afterwards.

---

## 6e. Browser translation

Participants must see exactly our text. A browser that translates pages
decides from the page's language, and once took a Japanese session for
English and machine-translated it into garbled Japanese. So:

- **The page tells browsers not to translate it.** `index.html` and
  `dev.html` have `<meta name="google" content="notranslate">`, and
  `translate="no"` and the class `notranslate` on `<html>`. Everything
  shown is inside `<html>`, so every screen is covered.
- **The page's language is the session's.** `src/page-language.js` sets
  `<html lang>` to `ja` or `en` (from `?lang=`, or `CONFIG.language`)
  before anything is shown, and again after a reload; the static `lang`
  in the two HTML files is the default language, `CONFIG.language`
  (`node tools/check_package.js` reports a mismatch). The browser tab's
  title follows the language too: 「視覚体験に関する研究」 or "Visual
  Experience Study".
- **A translation that happens anyway is recorded:** `page_translated`
  and `page_translated_ts` on every row (`DATA_DICTIONARY.md`).

**Testers: still make sure browser translation is off** (in Chrome:
Settings → Languages → "Use Google Translate", or "Never translate"
for the language), and that no translation extension is active. The
automatic tests check the attributes and the meta tag on every screen,
but their browser has no translation service, so they cannot show that a
real browser actually stops translating.

---

## 7. Pavlovia

The same files run on GitHub Pages and on Pavlovia. With `platform: 'auto'`
(the default in `config.js`) the experiment sees where it is served from
and saves accordingly:

| Served from | `platform` | Responses saved to | Name and email (if given) |
|---|---|---|---|
| `*.github.io` | `github` | DataPipe → Zenodo | separate file, separate DataPipe experiment → Zenodo, straight away |
| `run.pavlovia.org` | `pavlovia` | the Pavlovia project's `data/` folder | in the response file (`contact_name`, `contact_email`), at the end |
| your computer | `local` | downloaded CSV | separate DataPipe file, as on GitHub |

The name/email rule is `participant.contact_storage: 'auto'`. On Pavlovia
the ID screen uses its `*_results_file` wording, which says the name and
email are stored with the responses (see `text/*/instructions.js`). The
consent text is the approved one on both platforms (`consent.body` and
`consent.body_results_file` are the same text). Note that it says the
list linking names to participant numbers is kept separately from the
data, which holds on GitHub Pages but not on Pavlovia, where the name and
email are in the response file. Nothing is sent to DataPipe from
Pavlovia.

Libraries: `libraries: 'bundled'` (default) loads our copy of jsPsych
7.1.2, its plugins and jQuery 2.2.0 from `vendor/` — byte-identical to the
official releases. `libraries: 'pavlovia'` loads the copy Pavlovia serves
itself under `lib/vendors/` instead, as in the earlier Pavlovia experiment;
it exists only on Pavlovia (anywhere else `vendor/` is used). The Pavlovia
plugin `jspsych-7-pavlovia-2021.12.js` is always our copy, in the top
folder. Every row records `platform`, `libraries` and `contact_storage`.

### Two folders, never mixed

Pavlovia stores each result file **as a commit in the project's GitLab
repository** (`data/` folder). The GitHub repository is public. So:

- **Folder A** — this GitHub repository. You edit and commit here.
- **Folder B** — a separate clone of the Pavlovia project. You never edit
  it by hand, never add GitHub as a remote, and never copy anything from
  it back into A. Results stay in B (and on Pavlovia).

`tools/sync_to_pavlovia.sh` copies a committed version of A into B.

### First time

1. On pavlovia.org: **Dashboard → Experiments → New** (or create the
   project on gitlab.pavlovia.org). Set its visibility to **Private**.
   Its default branch is `master`.
2. Clone it next to (not inside) folder A. Pavlovia's GitLab asks for your
   Pavlovia user name and password (or an access token):

   ```bash
   mkdir -p ~/pavlovia && cd ~/pavlovia
   git clone https://gitlab.pavlovia.org/<user>/<project>.git
   ```

3. From folder A, copy the committed experiment across, then commit and
   push in folder B (the script prints the two commands):

   ```bash
   cd ~/<path-to>/dpdr_experiment            # folder A
   tools/sync_to_pavlovia.sh ~/pavlovia/<project>
   cd ~/pavlovia/<project>
   git commit -m "Deploy <commit>"
   git push
   ```

   The sync copies every package committed in `data/sets/`: v5c_180 (in
   use) and, until it is removed here, v5b_180. A first push after this
   change adds ~230 MB (the v5c images). If it fails part-way, run
   `git config http.postBuffer 524288000` in folder B and push again. A
   Pavlovia project that held the v4 experiment loses `data/sets/v4/` in
   this sync (it no longer exists here); the results in `data/` are kept.

4. On the Pavlovia experiment page: keep the saving format **CSV** (if
   the page offers a choice), leave **Save incomplete results OFF** (so that,
   as with DataPipe, only finished sessions are saved), and assign credits
   or a licence. Pavlovia opens `index.html`.

### Piloting, then Running

- **Piloting**: open the experiment with the **Pilot** button. Each pilot
  run counts as a session, but the CSV is **downloaded to your computer**,
  not stored on Pavlovia. With `debug: true` the last screen says
  "PILOTING — file downloaded to this computer".
- **Running**: results go to the project's `data/` folder, one file per
  session, named

  ```
  <project>_<phase>_<group>_<participant_id>_v5c_180_<Japan-time stamp>_SESSION_<YYYY-MM-DD_HHhMM.SS.mmm>.csv
  ```

  Pavlovia builds this name itself, and its plugin is left unchanged.

  - **What Pavlovia adds:** its project name at the start (so the phase
    comes second, not first), and `_SESSION_` and the date and time at the
    end, in the participant's **local** time rather than Japan time, to the
    millisecond.
  - **What is ours:** the middle part, which is the same as the GitHub file
    name without `.csv`: `<phase>_<group>_<participant_id>_v5c_180_<Japan-time stamp>`.
  - **No SONA:** study codes need DataPipe for the slot, so on Pavlovia a
    study code shows the invalid-link screen. Use individual codes there.
  - **No contact file:** there is none on Pavlovia, because name and email
    are kept in the response file.

  Download the files from the experiment page (**Download results**) or
  with `git pull` in folder B.

The Pavlovia session is opened only after the consent screen and the window
check, so a participant who declines or whose window is too small never
opens one (and never sees the browser's "leave this page?" warning).

### Links

```
https://run.pavlovia.org/<user>/<project>/?code=<code>
https://run.pavlovia.org/<user>/<project>/?code=<code>&lang=ja
```

The same code links as on GitHub (§6), and the same public file,
`data/links/codes.json`, which `tools/sync_to_pavlovia.sh` copies with the
rest. Build them with `tools/make_links.py --base-url
https://run.pavlovia.org/<user>/<project>/`. Pavlovia's own parameters (such
as `__pilotToken`) are left alone. `dev.html` works there too:
`https://run.pavlovia.org/<user>/<project>/dev.html?group=participant&slot=1`; its
"Upload test" saves to Pavlovia.

**dev.html on Pavlovia, including the short test links.** Everything works,
except that Pavlovia has no separate test destination: it has no DataPipe,
so the test experiments (`datapipe.test`) do not apply there.

- **Where the files go:** dev.html sessions are saved by Pavlovia to the
  **same `data/` folder** as real sessions, with name and email kept in the
  response file. They are told apart by their rows (`is_dev`, `is_test`,
  `shortened`) and by their name: `dev_` is put at the start of the part
  we set, so Pavlovia's name reads
  `<project>_dev_<phase>_<group>_<participant_id>_v5c_180_<Japan-time stamp>_SESSION_<…>.csv`.
  Pavlovia puts its project name in front, so `dev_` comes second.
- **Credits and piloting:** in **Running** mode each dev session (each run
  of a short test link) uses a credit, like a real one. In **Piloting**
  mode nothing is saved to Pavlovia; the file is downloaded on the tester's
  computer instead.
- **The recommendation:** send short test links for the GitHub Pages site,
  where the data go to the test DataPipe experiments.

### Updating

Commit in folder A, then run `tools/sync_to_pavlovia.sh` and push from B
again. The script pulls B first (Pavlovia's result commits), never touches
`data/*.csv`, `config.json` or `lib/`, and writes `DEPLOYED_COMMIT.txt`
— the commit that is live — for the launch checklist. To deploy another
branch: `tools/sync_to_pavlovia.sh ~/pavlovia/<project> v5c-switch`.

### If saving fails on Pavlovia

| Symptom (debug box on the last screen) | Cause |
|---|---|
| Pavlovia session: NOT opened | experiment not activated (no `config.json`), set to Inactive, or no credits/licence |
| Saving to Pavlovia FAILED | as above, or the network dropped at the end; the encrypted copy goes to the Apps Script (§6d), or, if that fails too, the participant gets the encrypted download screen |
| PILOTING — file downloaded | you used the Pilot button, or the experiment is not Running |
| Page blank, console `initJsPsych is not defined` | `libraries: 'pavlovia'` but Pavlovia did not serve `lib/vendors/`; use `'bundled'` |

---

## 8. Checklist before recruiting

The launch checklist is in `README.md` ("Launch checklist — do not recruit
unless every item passes"). It is a list of hard gates: do not send a single
invitation while any item fails. In addition, for deployment:

- [ ] A test session per group with `Z_21121989` arrives on Zenodo through
      the (new, v5c) DataPipe experiment
- [ ] SONA (§6a): the six real DataPipe IDs and the four completion URLs
      in `config.js`; condition assignment ON (128) on the four real
      responses experiments, OFF on the contact ones; the four SONA links
      (`make_links.py --sona`) pasted into the Study URL fields; one SONA
      test study run through with the short SONA test link (or a test
      study link) returns to SONA and is marked completed; nobody has gone
      past the ID screen on a real SONA link
- [ ] All images load (no grey boxes, no console 404s; `failed_images` is
      `[]` on both `preload` rows)
- [ ] `data/links/codes.json` committed, and `make_link_codes.py --verify`
      with `--public-out data/links/codes.json` passes; participant links
      built with `tools/make_links.py --public-file data/links/codes.json`,
      codes handed out in slot order per phase and group (none reused), and
      the private table records who got which code (`pid`, `idate`,
      `sent_date`)
- [ ] A full session run start to finish on a small laptop screen (and the
      window check tried on a window that is too small: it must stop)
