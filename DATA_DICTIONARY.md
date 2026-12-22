# Output data: what a full session saves

What a session CSV from the derealization experiment contains, in the order
the participant produces it, and how to get from the raw file to an
analysable table.

Experiment: two-alternative forced choice between two edits of the same
photograph (local contrast and/or colour saturation), in **two blocks**
about two different episodes, plus episode questions, word ratings and
four CDS items. Stimulus package **v5c_180** (frozen; v5b_180 before it). On GitHub
Pages uploaded via DataPipe (experiment `VoYGtg5yKGr2`, a **test**
experiment until data collection — see README.md) to Zenodo
(`[Zenodo record — to complete]`); on Pavlovia stored in the private
Pavlovia project's `data/` folder.

---

## 1. One file per session

Each completed session uploads one CSV, named:

```
<phase>_<group>_<sona_id or participant_id>_<stimulus_set>_<session start>_saved<save time>.csv
e.g. main_participant_1234567_v5c_180_2026-11-30T14-10-40_saved2026-11-30T14-58-03.csv      (SONA)
     pilot_control_R_4EWNe48BIB50mVI_v5c_180_2026-11-30T15-02-11_saved2026-11-30T15-49-30.csv  (individual code)
```

(both times in Japan time). **Every save has its own name**: the save time
is when the saving step began on that page, the same for every DataPipe
attempt and the backup of that save, and new if the page saves again (a
reload on the encrypted download screen). So no upload ever reuses an
earlier file's name. Files saved **before 22 December 2026** have no
`_saved<save time>` (`…_<session start>.csv`), and a session resumed at
the saving step then added `_resumed<n>`.

The **phase and group come first**, so the phases and groups can be told
apart without opening the files. Then the participant's **SONA ID** for a
session recruited through SONA (a study code, `sona_id`), else the
participant ID (an individual code). **`dev.html` sessions** (test runs,
including the short test link) start with **`dev_`**, on every platform
(`dev_test_participant_Z_21121989_v5c_180_….csv`), and have no
`<phase>_` when they were started without a code (`?group=` and `?slot=`).

Each phase has its own DataPipe experiments (responses per group, one for
the contact files; SETUP.md, §3): a pilot or main session uploads only to
the experiments of its phase. **Every `dev.html` session and every test
code** upload only to the **test** experiments (`datapipe_route = test`),
never to the real ones.

The stamp is the **start of the session** (when the consent screen
appeared) in **Japan time** (UTC+9, whatever time zone the participant's
computer uses), written `YYYY-MM-DDTHH-MM-SS`. It is **the same stamp as in
that session's contact file** (`<phase>_<group>_contact_<sona_id or participant_id>_<stamp>_saved<upload time>.csv`, §15),
and in the file a participant downloads if the upload fails, so the files
of one session can be matched by name (the session start; the `_saved`
times differ). A file that did not reach DataPipe
arrives **encrypted** (§18): as `<name>.csv.asc` from a participant, or as
`<masked name>_<6 random characters>.csv.asc` in Drive and in the backup
email (the masked name has `*****` in place of the SONA ID or participant
ID; the SONA ID is inside, in the rows). The stamp equals `session_start_time`
(which is in UTC) plus 9 hours.

Times **inside** the file are UTC (ISO 8601, ending in `Z`).

**On Pavlovia** (`platform = pavlovia`) the file is stored in the Pavlovia
project's `data/` folder. Pavlovia builds the name itself (its plugin is
left unchanged): it adds the project name in front, so the phase comes
**second**, and `_SESSION_` and its own date at the end (study codes, and
so SONA, are not used on Pavlovia):

```
<project>_<phase>_<group>_<participant_id>_v5c_180_<session start, Japan time>_SESSION_<YYYY-MM-DD_HHhMM.SS.mmm>.csv
```

The middle part is the GitHub file name without `.csv`. Pavlovia's date at
the end is the time of saving on the participant's computer clock, in its
own time zone — use the stamp in the middle (or `session_start_time`), not
that. A pilot run
(Pavlovia's **Pilot** button) is not stored on Pavlovia: the same file is
downloaded to the computer that ran it.

A full session produces **1254 rows** (1255 on Pavlovia, one or two more
if ID entry needed a retry; a SONA session one more, the
`condition_request` row, and one more per "try again" screen) and about
**205 columns** (206 for participants, 200 for controls, `link_id`, `link_phase`,
the SONA and slot columns, the full-screen totals and the short-link
columns included; a SONA session 4 more, the columns of its
`condition_request` row, and one more, `condition_failures`, after a "try
again" screen; two more, `fullscreen_exit` and
`fullscreen_exit_ms`, when the page left full screen at least once). Each interruption that was resumed adds about six rows
(the `resume` row, full screen, the window check, the download start, and
inside a block its preload gate and reinstatement screen) and, once, the 12
`resume` columns (§16). The columns differ slightly between the
groups: the episode answers are `ep_derealization_*` and `ep_ordinary_*`
for participants, `ep_ordinary_*` only for controls (§6).

**Nothing is uploaded until the very end.** The upload happens after the
last screen. A participant who closes the tab before then leaves no file
**unless they open the link again in the same browser**: the page keeps
its progress and every response in that browser's storage and continues
the session where it stopped (README, "Interruptions"). Such a session is
still **one file**, with every response once; `segment` says which rows
came before and after each interruption, and a `resume` row records each
interruption (§16). Two
early exits also leave no file, by design:

- **"I do not agree"** on the consent screen ends the session at once;
- the **window check** stops a session whose full-screen window cannot show
  the trial layout whole. It runs before the ID screen, so not even a
  name or email has been uploaded.

A link without a valid code never starts, so it leaves no file either.
There are two screens: **"Invalid link"** for a missing, unknown,
malformed or edited code (or a SONA study link without a valid `sona_id`),
and **"The link could not be checked"** when the
public file `data/links/codes.json` could not be loaded or the browser
lacks Web Crypto. A link that has already been completed in that browser
shows only the completion message and leaves no file (except a test code;
for a SONA study link, the same study and the same `sona_id`; README,
"Interruptions").

If the upload itself fails (network problem, "Enable data collection"
switched off on DataPipe, or Pavlovia not Running / out of credits), the
final screen offers the participant a button to download the CSV and email
it to you, so that session is not lost.

**Returning to SONA** (pilot and main study-code sessions on `index.html`,
and the short SONA test link on `dev.html`; never the other test study
code). Only after DataPipe has confirmed that the
responses were saved, the final screen asks the participant not to close
the page, says that they will be returned to SONA, and does so after 5
seconds (a button does it at once), to the SONA study's completion URL
with the `sona_id` added; a line below the button links to SONA's progress
page (new tab) for checking the record afterwards. After a failed upload
there is no automatic return: the button (and the same line) appear below
the email instruction once the file has been downloaded. Nothing is
written to the data by the return itself.

**Save notifications** (`CONFIG.notify.url`, SETUP §6b). When set, each
session also sends one short message (`saved`, `received` or
`save_failed`) to a log sheet and an email. It writes nothing to the data
and carries no personal data: its `data_filename_masked` is the file name
above with the `sona_id` or participant ID replaced by `*****`.

Name and email, if given, are **not** in this file on GitHub Pages
(`contact_storage = datapipe`). They go to a separate file in a separate
DataPipe experiment, uploaded as soon as they are entered — see §15. **On
Pavlovia** (`contact_storage = results_file`) they **are** in this file, as
`contact_name` and `contact_email` on the `participant_id` row only, and
there is no separate file; the file stays in the private Pavlovia project.
Remove those two columns before sharing Pavlovia data.

**`null` in the file.** jsPsych writes a missing value as the literal text
`null`. `pandas.read_csv` treats it as missing by default; other tools may
not.

---

## 2. The single most important thing

**One row is one SCREEN, not one experimental trial.**

jsPsych writes a row for every screen it shows: fixations, blanks,
instructions, calibration, breaks, the image download steps. Only 406 of
the rows are image-pair trials (2 × (3 practice + 200 main)), and **360**
of those (180 per block) are analysed.

Always filter first:

```python
import pandas as pd
d = pd.read_csv(path)
trials   = d[d.block == 'pairs']                         # 406 rows
main     = trials[trials.phase == 'main']                # 400 rows (200 per block)
analysed = main[main.analysed == True]                   # 360 rows (180 per block)
```

Never analyse the raw file without filtering. Averaging `rt` across all
rows, for example, mixes in fixation crosses and instruction pages.

---

## 3. What happens in a session, and what each step writes

The session order is **the same for both groups**. What differs is which
two episodes the blocks are about (`group`, and `b1_episode` /
`b2_episode`, §5). Steps are listed in the order the participant sees
them. The `block` column is how you find each step's rows; rows of a block
of trials also carry `block_position` (1 or 2).

| # | step | `block` | rows | what it saves |
|---|---|---|---|---|
| — | session stamps | *(empty)* | 1 | experiment, `group`, `slot`, the assignment row, `interview_date`, display (§5) |
| 1 | Consent | `consent` | 1 | `consent_given` (also stamped on every row). Declining ends the session; no file |
| 2 | Full screen | `fullscreen` | 1 | — |
| 3 | Window check | `window_check` | 1 | `viewport_*_fs`, `viewport_ok`, `images_fit` (session-level). A window that is too small stops the session here (`screen_stop`, never saved) |
| — | Pavlovia session opened | `pavlovia_init` | 1 | **Pavlovia only.** Nothing recorded |
| 4 | Size check | `size_check` | 0 | **developer screen, off for participants** (dev preset only) |
| 5 | Participant details (ID + optional name and email; SONA: the SONA ID, locked, with name and email required) | `participant_id` | 1 | the ID, how it arrived, and **whether** a name / email was given (§5); on Pavlovia also `contact_name`, `contact_email` |
| — | ID stamp | *(empty)* | 1 | — |
| 5a | **SONA only:** the slot from DataPipe | `condition_request`, `condition_retry` | 1 + … | one `condition_request` row per request (`condition_ok`, `condition_error`, `condition_experiment`, `condition_attempt`); a `condition_retry` row (`condition_failures`) per "try again" screen. The slot is then on every row (`slot`, `slot_source = datapipe`, `datapipe_condition`, §5) |
| — | Background download start | *(empty)* | 1 | — |
| 6a | Set-up screen: position of the computer, no phone or other devices | `setup` | 1 | nothing but its `rt` (time on the screen). No checkbox |
| 6b | Brightness (charger, automatic features, lighting) | `calibration_brightness` | 1 | `brightness_confirmed`, `lighting_confirmed` (session-level) |
| 7 | Gamma match | *(empty)* | 3 | `gamma_*` (session-level, §5) |
| 8 | Episode selection | `episode` | 2 | one row per screen, with `episode`; the answers as `ep_*` columns on every row (§6) |
| 9 | **Block 1** | `preload`, `block_start`, `reinstate`, `practice_intro`, `pairs`, `fixation`, `practice_feedback`, `blank`, `practice_end`, `catch_lockout`, `break`, `block_end` | 617 | **the data** (§7). 3 practice + 200 main `pairs` rows |
| 10 | Rest | `rest` | 1 | `rest_ms`, `rest_extra_ms`, `rest_actual_ms` (how long the rest screen was shown), `rest_skipped`, `rest_resumed_left_ms` (only when the rest was resumed after an interruption: the ms that remained; empty otherwise); `rest_start`, `rest_end`, `rest_skipped` session-level |
| 11 | **Block 2** | as block 1 | 617 | as block 1 |
| 12 | Word ratings | `word_instructions`, `word_ratings` | 1 + 1 | the ten ratings (§9); `rating_foggy`, `rating_faded` session-level |
| 13 | CDS items | `cds` | 1 | `cds_q02_freq` … `cds_q29_score` (§10) |
| 14 | Save | *(empty)* | 2 | end-of-session stamps (§5), including `data_filename`; the upload or download step |
| — | **Only after an interruption:** the resume screen, then full screen and the window check again, the background download, and inside a block its preload gate (and the reinstatement screen) | `resume`, then as listed | 1 + … | the interruption (§16). Each resumed session also repeats the screen that was interrupted, from the point in the README's table |

Within a block, in order:

| `block` | rows | what it is |
|---|---|---|
| `preload` | 0–1 | waits for any of the block's images that the background download has not fetched yet (`success`, `failed_images`) |
| `block_start` | 1 | stamps `block<p>_start` |
| `reinstate` | 1 | names the block's episode and shows the participant's own words (§6) |
| `practice_intro` | 1 | the task, keyed by the block's episode (block 1, with the arrow keys and the sentence asking participants to look at the fixation cross); before block 2, that the second part works the same way, that the question has changed, the new question and the task |
| `pairs` + `fixation` + `practice_feedback` + `blank` | 3 × 4 | the 3 practice trials, each followed by its feedback screen. **First practice trial:** arrows under the images while choosing; then only the chosen image stays, with a message confirming the participant's choice, for 3 s (`feedback_display = 'chosen_only'`). **Second and third:** the chosen image outlined for 0.9 s (`feedback_display = 'outline'`) |
| `practice_end` | 1 | breaks and attention-check screens explained; no trial count or duration |
| `pairs`, `fixation`, `blank`, `catch_lockout` | 200 + 195 + 195 + 5 | the 200 main trials, in the list's order. Catch trials have no fixation or blank: a `catch_lockout` row (750 ms, keys disabled), then the `pairs` row with the response |
| `break` | 4 | after main trials 40, 80, 120 and 160 of the block (design.json `timing.breaks_after_trial`) |
| `block_end` | 1 | stamps `block<p>_end`, `catch_fail_b<p>` and the image timing summary (`images_ready_median_ms_b<p>`, `images_ready_max_ms_b<p>`, `images_fallback_n_b<p>`, §5) |

Each step has its own switch in `config.js` (`CONFIG.blocks`,
`CONFIG.calibration`). A step switched off writes no rows.

Rows with an empty `block` are internal steps: recording session
properties, starting the background image download, and the gamma screens.
Everything they measure is copied into the session-level columns, so you
never need those rows directly.

---

## 4. Three columns about the trial type

| column | written by | contains |
|---|---|---|
| `trial_type` | jsPsych, automatically | the **plugin** name: `pair-choice` (the image-trial screens, our own plugin), `html-keyboard-response`, `call-function`, `fullscreen`, … jsPsych overwrites any other value, so the list's own `trial_type` cannot be stored under this name |
| `list_trial_type` | this experiment | the list's `trial_type`: `sat_only`, `fog_only`, `together`, `conflict`, `consistency`, `catch`, or `practice` |
| `pair_type` | this experiment | the list's `pair_type`: the type of the **image pair** (`sat_only`, `fog_only`, `together`, `conflict`). It equals `list_trial_type` on analysed rows; on a consistency row it is the type of the repeated pair, on a catch row the type of the (unshown) pair, on a practice row the practice pair's type |

`trial_type` exists because DataPipe's validation requires it. It tells you
nothing about the design. **Use `list_trial_type` to select trials, and
`pair_type` for the pair.** (In the v4 files, `pair_type` held what is now
`list_trial_type`.)

---

## 5. Session-level columns

These repeat identically on every row, so read them from any row with
`.iloc[0]`.

### Identity, link and exclusion flags

| column | example | notes |
|---|---|---|
| `participant_id` | `R_9rJJWk01c767jE8` | links to the CDS-29 record. Case-sensitive. **`NOID_DRCHAIN26_…`** (prefix + 8 random characters) when the participant gave a name and email but no ID — see below. **In a SONA session it is the SONA ID** (`= sona_id`, `id_source = sona`): the ID field is filled in and read-only, and name and email are both required, so the contact file links the person to the questionnaire |
| `link_id` | `main_participant_017` | the link, from its code (`?code=`): `<phase>_<group>_<slot, 3 digits or more>`, or for a SONA study code `<phase>_<group>_study` (everyone in that SONA study shares it; `sona_id` tells them apart). The same `link_id` is in the researcher's private code table, so a session joins to it (and to the `pid`, `idate` and `tester` typed there) without the code. **Never the code itself**: the code, its lookup key and its encrypted entry are never recorded. Empty for a `dev.html` session run with the old parameters |
| `link_phase` | `test` / `pilot` / `main` | the code's phase. **`test` codes set `is_test = True`**. Empty for a `dev.html` session run with the old parameters |
| `group` | `participant` / `control` | from the link's code (`dev.html`: also `?group=`). A link without a valid code does not start, so this is never empty in a saved file |
| `slot` | `37` | a whole number, 1 or more. **SONA (a study code):** ((DataPipe's condition − `slot_offset`) mod 128) + 1 (1–128), given after the ID screen and stamped on every row, the earlier ones included. **An individual code:** from the code (`dev.html`: also `?slot=`). Slots are numbered from 1 within each phase and group, so pilot slot 3 and main slot 3 use the same row; `link_phase` tells them apart. A fallback individual code uses its fixed slot and does not move DataPipe's counter, so its slot can repeat one the counter gave |
| `slot_source` | `datapipe` | where the slot came from: **`datapipe`** (a study code: DataPipe's condition assignment), **`code`** (an individual code), **`url`** (`dev.html` `?slot=`) |
| `datapipe_condition` | `36` | DataPipe's number for a study-code session (0–127), as DataPipe gave it; `slot = ((datapipe_condition − slot_offset) mod 128) + 1`. Empty otherwise |
| `slot_offset` | `0` | the counter offset used (`CONFIG.datapipe.slot_offsets`, 0–127, SETUP.md §3) for a study-code session: 0 unless the real experiment was tested before recruiting; always 0 for the test experiment. Empty when the slot did not come from DataPipe |
| `sona_id` | `1234567` | the participant's SONA survey code, from the link (`?sona_id=`), for a study-code (SONA) session; also the `participant_id` and in the file names. Empty for an individual code (its `sona_id`, if any, is ignored). Probably different for the same person in different SONA studies: name and email (the contact file) link them |
| `datapipe_route` | `main` | whose DataPipe experiments the session used: `pilot`, `main`, or `test` (every `dev.html` session, or a test code) |
| `interview_date` | empty | **always empty for `index.html` sessions**: the link carries only a code, and the interview date stays in the researcher's private table, to be added afterwards (join on `link_id`). `dev.html` still fills it from `?idate=YYYY-MM-DD` |
| `consent_given` | `True` | always `True` in a saved file (declining saves nothing): the one checkbox, the approved consent sentence ("I have understood the explanation above and, of my own free will, agree to participate in this study."), was ticked and "I agree, continue" pressed. The checkbox does not ask about age. Empty only for dev sessions run with the consent screen off |
| `is_test` | `False` | `True` when a test ID was used (`Z_21121989`, yours, or `CHAIN_2026`, colleagues), **or** the session was started with a test code (`link_phase = test`), **or** a SONA test account (`CONFIG.sona.test_ids`: `24722`, `17411`) used a real SONA link. Those last sessions ran exactly like real ones (real counter, real experiments): **their files are in the pilot's or main's Zenodo deposit**, among the real ones. Exclude them by `is_test`, and also by `sona_id` |
| `is_dev` | `False` | `True` when the session started from `dev.html`, or was shortened |
| `shortened` | `False` | `True` when a dev run cut each block to its first `shortened_to` trials (`CONFIG.limits`, dev.html only). Such a session is never valid data |
| `shortened_to`, `shortened_practice_to` | empty | the limits of a shortened run; empty otherwise. The short test link (`dev.html?code=…&preset=short&n=N`) sets `shortened_to = N` and leaves `shortened_practice_to` empty: its practice is complete |
| `short_catch_added_b1`, `short_catch_added_b2` | `False` | `True` when the short test link cut a block before its first catch trial and added that catch trial right after trial N (it keeps its own `block_trial`, e.g. 31, and the block's first catch target). Always `False` in a full session |
| `rest_skipped` | `False` | `True` when Continue was pressed before the 60-second rest was over: possible only on the short test link (dev.html), whose rest screen shows Continue at once. Always `False` on index.html |
| `fullscreen_exit_count` | `0` | how many times the page left full screen during the session (from the full-screen screen until the saving step). §17 |
| `fullscreen_exit_total_ms` | `0` | their total duration (ms) |
| `fullscreen_reentry_failures` | `0` | clicks on "Return to full screen" that the browser refused |
| `fullscreen_exit_log` | `[]` | JSON list, one object per exit (§17) |
| `positions_run` | `1,2` | which block positions ran. Always `1,2` outside dev.html |
| `id_source` | `typed` / `no_id` / `url` / `sona` | on the `participant_id` row only. `typed` = typed on the ID screen (an individual code: links carry no ID); `no_id` = no ID given, name and email instead; `url` = from `?pid=` unchanged (`dev.html` only); `sona` = the SONA ID (a SONA session) |
| `id_entered`, `id_valid` | | on the `participant_id` row only |
| `contact_name_given`, `contact_email_given` | `True` / `False` | whether the participant filled in the optional field |
| `contact_saved` | `True` / `False` / empty | whether DataPipe received the separate contact file. Empty if nothing was given, and always empty on Pavlovia (no separate file) |
| `contact_name`, `contact_email` | as typed | **Pavlovia only** (`contact_storage = results_file`), on the `participant_id` row only; empty if not given. Absent from GitHub files |

**Exclude any session where `is_test`, `is_dev` or `shortened` is `True`**,
and any whose `sona_id` is one of the SONA test accounts (`24722`, `17411`).
A session with `ended_early = True` (§18) stopped before the end.

**Sessions without an ID.** Links carry no ID, so the participant had to
give either an ID or both a name and an email address.
Those who gave only a name and email have `participant_id` =
`NOID_DRCHAIN26_` + 8 random characters (unique per session) and
`id_source = no_id`. They are real sessions (`is_test = False`). The same
`participant_id` is in the contact file (§15), which is the **only** way
to tell who they are — so check `contact_saved` on these sessions. On
Pavlovia the name and email are in the same file instead (`contact_name`,
`contact_email`). To find them: `d.participant_id.str.startswith('NOID_')`.

### The assignment

Slot n uses row ((n − 1) mod 64) + 1 of the group's table in the
package's `assignment.json`: slots 1–64 use rows 1–64, slot 65 row 1,
slot 130 row 2, and so on.

| column | example | meaning |
|---|---|---|
| `assignment_row` | `37` | the row of the group's table used (1–64) |
| `assign_block_order` | `0` / `1` | 0 = the group's first-listed episode first (participants: derealization; controls: ordinary), 1 = second-listed first |
| `assign_set_mapping` | `0` / `1` | 0 = set A with the group's first-listed episode, 1 = set B with it |
| `assign_order` | `1`–`4` | the order index, the same in both blocks |
| `b1_episode`, `b2_episode` | `derealization` | the episode of block position 1 / 2: `derealization`, `ordinary` or `expectation` |
| `b1_set`, `b2_set` | `A` / `B` | the item set of each block |
| `b1_list`, `b2_list` | `A_o4` | the list file (`lists/<list>.json`) |
| `b1_practice`, `b2_practice` | `practice/block1.json` | the practice file; it follows the block position, not the episode |
| `practice_trials_b1`, `practice_trials_b2` | `3`, `3` | practice trials run before each block, from the package's design.json (`practice_by_block`) |
| `practice_feedback_b1`, `practice_feedback_b2` | `True`, `True` | whether those practice trials had feedback, from design.json (`practice_feedback_by_block_position`; `practice_feedback_trials` = 3 of them) |
| `stimulus_set` | `v5c_180` | the package |
| `design_version` | `v5c` | `design.json`'s version |

### Block, rest and catch summary

| column | meaning |
|---|---|
| `block1_start`, `block2_start` | UTC. The block began: after its image-download gate, as its reinstatement screen appeared |
| `block1_end`, `block2_end` | UTC. After the answer to the block's last main trial |
| `rest_start`, `rest_end` | UTC. The rest screen appeared / Continue was pressed. At least 60 s apart, except on the short test link (`rest_skipped = True`) |
| `catch_fail_b1`, `catch_fail_b2` | catch trials of that block answered with a key other than the target, 0–5. Empty if the block did not run |
| `catch_fail_total` | the sum. **Exclusion rule (applied in the analysis): 3 or more** (design.json `catch.exclude_at_or_above`, over the session) |
| `images_ready_median_ms_b1`, `images_ready_median_ms_b2` | over the block's **main image trials** (catch and practice trials left out): the median of `images_ready_ms` (§7: `images_shown_ts − trial_screen_ts`, 0 when both images were ready before the trial screen). Empty if the block had no main image trials |
| `images_ready_max_ms_b1`, `images_ready_max_ms_b2` | the same trials: the longest `images_ready_ms` |
| `images_fallback_n_b1`, `images_fallback_n_b2` | the same trials: how many showed the images the ordinary way (`images_reveal_mode = fallback`, §7). Normally 0 |
| `images_failed_n_b1`, `images_failed_n_b2` | the block's **main** image trials skipped because the images were not ready in time (`images_failed = True`, §7). Normally 0. Practice trials are not counted. The three columns above leave these trials out. 3 in a row or 5 in a block stop the session (§18) |

### Experiment

| column | example |
|---|---|
| `experiment_name` | `derealization_v5c` |
| `experiment_version` | `1.0.0-v5c` |
| `platform` | `github` / `pavlovia` / `local` — where the session actually ran (with `platform: 'auto'`, worked out from the address) |
| `contact_storage` | `datapipe` (separate contact file, §15) / `results_file` (name and email in this file, Pavlovia) |
| `libraries` | `bundled` (our `vendor/` copy of jsPsych 7.1.2 + jQuery 2.2.0) / `pavlovia` (Pavlovia's own `lib/vendors/` copy) |
| `language` | `en` / `ja` |
| `session_start_time` | UTC, ISO 8601. When the consent screen appeared. The file names carry this moment in Japan time |
| `session_end_time` | UTC. When the save step started (after the last screen, before the upload) |
| `session_duration_s` | whole seconds from `session_start_time` to `session_end_time` |
| `task_start_time` | UTC. Onset of the first image trial (block 1's first practice trial) |
| `task_end_time` | UTC. When the last trial of block 2 was answered |
| `task_duration_s` | whole seconds from `task_start_time` to `task_end_time`: both blocks with their practice, breaks, the reinstatement screens and the rest |

### Display

| column | meaning |
|---|---|
| `screen_width`, `screen_height` | the physical screen, in device pixels |
| `viewport_width`, `viewport_height` | usable area **before** full screen |
| `viewport_width_fs`, `viewport_height_fs` | usable area **in** full screen — the one that matters |
| `viewport_width_end`, `viewport_height_end` | usable area at the end. Differs from `_fs` if they left full screen |
| `device_pixel_ratio` | 1 on a standard display, 2 on Retina/HiDPI |
| `viewport_ok` | whether the full-screen area met the *recommended* minimum (1120 × 680) |
| `images_fit` | whether the real trial layout (each of the session's two questions + two 512 px images) fitted the window whole. Always `True` in a saved file: a window where it did not fit was stopped |
| `allow_scaling` | `False`: images were a fixed 512 px for everyone |
| `user_agent` | browser and operating system |
| `page_translated` | `True` if the browser **translated the page** although the page asks it not to (a participant can still force a translation by hand). Detected when the browser marks the page as translated (Chrome adds the class `translated-ltr` to `<html>` and changes its `lang`); once `True`, it stays `True` on every row, also after a reload. `False` otherwise. A browser that translates without marking the page (possibly Safari) is not detected. **A session with `True` saw machine-translated text instead of ours: check it, and consider excluding it.** Added December 2026: earlier files do not have it |
| `page_translated_ts` | when the translation was first seen (the session clock, §7); empty when `page_translated` is `False` |

### Calibration

| column | meaning |
|---|---|
| `brightness_confirmed` | ticked "My screen brightness is set to maximum." Required, so always `True` for a completed session |
| `lighting_confirmed` | ticked "The room I am in has good, steady lighting." Required, so always `True` for a completed session |
| `gamma_estimate` | **the one to use**: the median of the three matches |
| `gamma_estimate_1` … `_3` | the estimate from each match |
| `gamma_grey_match_1` … `_3` | the grey level (0–255) chosen in each match |
| `gamma_density_1` … `_3` | checkerboard density. Always `0.5` |
| `gamma_arrangement_used` | `split_field` or `centre_surround` |

### Target word ratings

| column | meaning |
|---|---|
| `rating_foggy` | 0–6 rating of *foggy* (= `word_foggy`) |
| `rating_faded` | 0–6 rating of *faded* (= `word_faded`) |

Copied to every row (including the trial rows recorded before the
ratings), so a participant can be modelled without joining in another table.

---

## 6. The episodes

### Episode selection (`block == 'episode'`)

After calibration, before block 1: one screen per episode of the group, in
the order design.json lists them (not the block order).

| group | screen 1 | screen 2 |
|---|---|---|
| participant | `derealization`: the episode they described in the interview | `ordinary`: one in a similar setting (similar place, time of day and lighting), from about as long ago, in which the surroundings looked as usual. Their own words for the derealization episode are shown as a reference |
| control | `ordinary`: an episode from the last six months | `expectation`: the short description of derealization; no questions |

Each **recalled** episode (not the expectation) asks for a few identifying
words and five questions that only help bring it back. **Required:** the
identifying words, the emotional tone and the intensity; the scales have
no default, and Continue stays disabled until all three are answered.
**Optional** (marked "(optional)"): when, how long and where; a question
left blank is saved as an **empty cell** (an empty string, not `null`).
There is no "Prefer not to say". Nothing is asked about clarity, vividness
or colour.

The answers are stamped on **every row** as `ep_<episode>_<question>`
(e.g. `ep_derealization_words`, `ep_ordinary_tone`), and also on that
screen's own row.

| column | question on screen | values |
|---|---|---|
| `ep_<episode>_words` | A few words to identify this episode (hint: *e.g. walking home after work*) | the typed text, trimmed. **Required** |
| `ep_<episode>_when` | When was it? (optional) (hint: *e.g. last week, about two months ago*) | the typed text, trimmed, or empty if left blank |
| `ep_<episode>_duration` | How long did it last? (optional) (hint: *e.g. a few seconds, about an hour*) | the typed text, trimmed, or empty if left blank |
| `ep_<episode>_where` | Where were you? (optional) (hint: *e.g. at home, on a train, in a shop*) | the typed text, trimmed, or empty if left blank |
| `ep_<episode>_tone` | How did it feel emotionally? | `-3` (very unpleasant) … `3` (very pleasant). **Required** |
| `ep_<episode>_intensity` | How emotionally intense was it? | `0` (not at all intense) … `6` (extremely intense). **Required** |

Participants have `ep_derealization_*` and `ep_ordinary_*`; controls have
`ep_ordinary_*` only. The tone and intensity columns are always numeric.
pandas reads an empty optional answer as `NaN`; use
`keep_default_na=False` (or `.fillna('')`) if you want it as an empty
string. Sessions run before this version could contain `prefer_not` in
any of these columns; this version never writes it.

The free-text answers (up to 200 characters) are in the participant's own
words and language, so they need coding before analysis. They are stored
**with the responses**. The episode screen asks participants not to
include names or other identifying details (the last sentence of
`episodes.questions_intro`, just above the fields; the approved consent
text does not say this), but check them before any data are shared.

The v4 columns `episode_when`, `episode_duration`, `episode_where` and
`episode_clarity` no longer exist.

### Reinstatement (`block == 'reinstate'`)

The first screen of each block (`block_position` 1 or 2, with `episode`):
it names the block's episode and shows the participant's own identifying
words; the expectation block repeats the description of derealization.
Nothing is recorded but the row.

---

## 7. The image-pair trials (`block == 'pairs'`)

406 rows: per block, 3 practice + 200 main, each block in the frozen order
of its list (`b<p>_list`), with the sides the list gives.

| `list_trial_type` | per block | analysed | what differs between the two images |
|---|---|---|---|
| `practice` | 3 | no | — (`phase == 'practice'`) |
| `sat_only` | 54 | **yes** | colour saturation only |
| `fog_only` | 54 | **yes** | local contrast ("fog") only |
| `together` | 36 | **yes** | both, in the same direction |
| `conflict` | 36 | **yes** | both, in opposite directions |
| `consistency` | 15 | no | an earlier pair of the same block repeated, sides swapped (5 sat_only, 4 fog_only, 3 together, 3 conflict) |
| `catch` | 5 | no | no images; an attention check |

The question above the images depends on the block's **episode**:

| `episode` | question |
|---|---|
| `derealization` | Which looks more like how your surroundings looked during that episode? |
| `ordinary` | Which looks more like how your surroundings looked during the ordinary episode you described? |
| `expectation` | Which looks more like how you think the surroundings look to someone experiencing derealization? |

### Identifying the trial

| column | meaning |
|---|---|
| `block_position` | `1` or `2` |
| `episode` | the block's episode |
| `phase` | `practice` or `main` |
| `block_trial` | the trial number **within the block**: the list's `trial` (1–200), or the practice file's (1–3) |
| `item_id` | **essential**: the item, e.g. `A016`, `Ac13` (consistency), `Ax02` (catch), `P1_01` (practice). **Join to the package's `items.csv` on `item_id`** for every image-level and edit parameter |
| `list_id`, `set`, `order` | the list (`A_o4`), its item set (`A` / `B`, `practice`) and order index |
| `list_trial_type`, `pair_type` | see §4 |
| `analysed` | `True` for the 180 analysed trials of each block |
| `scene_id`, `category` | e.g. `waiting_room_00002953`, `waiting_room`. Both images are always the same scene |

`slot`, `group` and `assignment_row` are session-level, so they are on
every trial row too.

### The stimuli

| column | meaning |
|---|---|
| `left_path`, `right_path` | image files, e.g. `stimuli/dining_hall_00001273__cp2__sp3.png`. On catch rows these are the list's paths, **not shown** |
| `a_is_left` | **essential**: whether image A appeared on the left (fixed by the list; part of the side balance and the side term in the analysis) |
| `file_a`, `file_b` | which file is A and which is B |
| `images_shown` | `False` on catch rows (`catch_mode = no_images`), `True` otherwise |
| `couple` | the list's `couple` column, copied |

### The predictors and normality terms

Copied unchanged from the list into every row. See the package's
`README.txt` for their definitions; `items.csv` has every other column.

| column | meaning |
|---|---|
| `pred_sat`, `pred_fog` | **the predictors**, `pred_sat = -d_sat / 39.182`, `pred_fog = d_fog / 9.348`, always A minus B. **Positive = image A is the predicted choice** |
| `d_sat`, `d_fog` | raw signed differences, A − B (for reference) |
| `z_sat`, `z_fog` | the pair's differences in SD units (for reference) |
| `mag_bin` | magnitude bin |
| `N_corpus`, `N_orig` | normality terms, dist(B) − dist(A); positive = A is the more typical |
| `includes_original` | whether one image is the unedited photograph |
| `catch_mode` | `no_images` on catch rows, empty elsewhere |
| `repeat_of` | consistency rows only: the **block-local** trial number (`block_trial`) of the original |
| `repeat_of_item` | consistency rows only: the original's `item_id` |

### The response

| column | meaning |
|---|---|
| `response` | the key as jsPsych recorded it, **lowercased**: `arrowleft`, `arrowright` |
| `response_key` | the same value, stored separately |
| `response_side` | `left` or `right` (catch rows: the side if ← or → was pressed, else empty) |
| `chosen` | **`A` or `B`**: the image chosen, from `response_side` and `a_is_left`. Empty on catch rows |
| `rt` | **ms** from the moment **both images were shown** (`images_shown_ts`) to the keypress; keys pressed before that are ignored (catch rows: from the end of the 750 ms lockout). No time limit and no minimum response time: responses under 300 ms are part of the attention check, applied in the analysis |
| `rt_from_trial_start` | **ms** from the trial screen appearing (`trial_screen_ts`: the question and the two frames) to the keypress = `rt` + `images_ready_ms`. Image trials only |
| `no_response` | `False` on every answered trial. `True` on a trial skipped because its images were not ready in time (`images_failed = True`, below); otherwise `True` means key handling failed and the row needs checking |
| `practice_feedback` | `True` on practice rows followed by a feedback screen; `False` on main and catch rows |
| `feedback_display` | the feedback screen after this practice trial: `chosen_only` (first practice trial of a block: only the chosen image stays, with the message, for `timing.first_feedback_ms`, 3000 ms), `outline` (the chosen image outlined for `timing.practice_feedback_ms`, 900 ms), or empty (no feedback: main and catch rows). The `practice_feedback` rows carry the same value |
| `arrows_shown` | `True` when ← and → were shown under the images while choosing (the first practice trial of each block), else `False` |

### How the images are prepared and shown, and the timestamps

The two images of a trial are prepared while the fixation cross is shown:
when the fixation appears, both files (already downloaded by the block's
preload gate) are **decoded** (turned into pixels ready to paint). The
fixation always lasts `timing.fixation_ms` (500 ms). Then the trial screen
appears: the question and the two image frames. **Both images are made
visible in the same instant, as soon as both are decoded**: normally they
are ready before the fixation ends and appear together with the question,
as before. If not, the frames stay empty until both are ready. Keys are
accepted, and `rt` runs, only from that moment. The practice feedback
screens re-use the same decoded images. If the browser cannot decode in
advance (`decode()` missing or failing), both images are shown together
the ordinary way once both have loaded, and the row says
`images_reveal_mode = fallback` (in that case a browser may still paint
one image slightly before the other).

**The session clock.** Every `*_ts` column is in **milliseconds since the
session start** (`session_start_time`), to 0.1 ms, from the browser's
high-resolution clock (`performance.timeOrigin + performance.now()`). It
is the same clock on every row of the file, also after a reload (the
session start is restored, so the times continue). Each time is when the
page was changed; the browser paints the change at its next frame (within
about 17 ms on a 60 Hz screen).

| column | meaning |
|---|---|
| `prev_trial_end_ts` | the previous trial's last screen ended (its blank, or a catch trial's keypress). **Empty** on the first trial of a block's practice, on its first main trial, and on the first trial after a reload |
| `fixation_start_ts` | the fixation cross appeared (and the images started to be decoded) |
| `trial_screen_ts` | the trial screen appeared: the question and the two frames |
| `images_shown_ts` | both images visible. Equal to `trial_screen_ts` when they were ready before it |
| `response_ts` | the keypress |
| `images_ready_ms` | `images_shown_ts − trial_screen_ts`: how long the frames stayed empty. 0 when the images were ready before the trial screen (normal) |
| `images_ready_before_trial` | `True` when both images were ready before the trial screen (`images_ready_ms = 0`) |
| `images_decode_gap_ms` | ms between the two images finishing decoding. Empty in fallback. It never reaches the screen (both are shown together); a large value shows a slow device |
| `images_reveal_mode` | `decoded` (normal) or `fallback` (see above) |

The intervals, by subtraction on the same row:

| interval | subtraction | expected |
|---|---|---|
| gap before the fixation (the blank is 250 ms, inside the previous trial) | `fixation_start_ts − prev_trial_end_ts` | a few ms; longer across a break screen |
| fixation duration | `trial_screen_ts − fixation_start_ts` | `timing.fixation_ms` (500), a few ms more at most |
| frames empty | `images_shown_ts − trial_screen_ts` (= `images_ready_ms`) | 0 |
| response time from the images | `response_ts − images_shown_ts` (= `rt`, rounded to 1 ms) | |
| response time from the trial screen | `response_ts − trial_screen_ts` (= `rt_from_trial_start`) | = `rt` when `images_ready_ms` is 0 |
| previous answer to this trial's fixation | `fixation_start_ts − response_ts` of the previous row | feedback (if any) + blank + a few ms |

These columns are on image-trial rows only (`block == 'pairs'` with
`images_shown == True`, practice included). Catch rows do not have them.

**The time limit.** If both images are still not ready
`timing.image_fail_ms` (10 000 ms) after the trial screen, the trial is
**skipped**: the images are never shown, no key is accepted, and the
session goes on (a skipped practice trial gets no feedback screen). The
row is kept:

| column | on a skipped trial | on every other image trial |
|---|---|---|
| `images_failed` | `True` | `False` |
| `images_failed_ts` | when it was skipped (session clock); `images_failed_ts − trial_screen_ts` ≈ 10 000 | empty |
| `response`, `response_key`, `response_side`, `chosen`, `rt`, `rt_from_trial_start`, `response_ts`, `images_shown_ts`, `images_ready_ms`, `images_decode_gap_ms`, `images_reveal_mode` | empty | as above |
| `no_response` | `True` | `False` |
| `images_ready_before_trial` | `False` | as above |
| `prev_trial_end_ts`, `fixation_start_ts`, `trial_screen_ts` | kept | as above |

**Drop these rows** from the analysis of choices and response times
(`images_failed == True`). Main trials only are counted for the
technical stop (§18).

### Display verification

| column | meaning |
|---|---|
| `display_px` | configured image size (512) |
| `panel_rendered_px` | measured on-screen size, e.g. `512x512`. Should match |

### Catch trials

| column | meaning |
|---|---|
| `is_catch` | `True` on the 5 catch rows of each block |
| `catch_target` | `ArrowUp` or `ArrowDown`: the k-th catch row of a block gets target k of design.json `catch.targets_by_block_position[<block_position>]`, **restarting at the first target in each block** |
| `catch_correct` | whether the single keypress matched the target. Empty on other rows |
| `catch_pressed_side` | `True` if ← or → was pressed instead |

Pressing ← or → means they answered as if it were an image trial, without
reading. Pressing some other key suggests they weren't paying attention at
all.

### Consistency trials

The repeat shows the **same pair with the sides swapped**. Use `chosen`
(A/B), not `response_side`, to compare it with the original.

---

## 8. (Removed) The grid blocks

The v4 episode grid, normal-appearance grid and "None of these" follow-up
are gone, with their columns (`set_code`, `scene_set`, `screen`,
`chosen_level_index`, `chose_none`, `none_detail`, `cell_px`, …). Neither
the v5b nor the v5c package has a grid.

---

## 9. The word ratings (`block == 'word_ratings'`)

One row, holding all ten ratings, 0 = not at all … 6 = exactly. Taken
once, after block 2. Participants rate the **derealization** episode (the
screen names "the episode you described in the interview" and shows their
own words), whichever block came last; controls rate how the surroundings
might look to someone experiencing derealization.

| column | meaning |
|---|---|
| `word_foggy`, `word_faded` | **the two targets**, 0–6 (also session-level as `rating_foggy`, `rating_faded`) |
| `word_veiled`, `word_lifeless`, `word_unreal`, `word_dreamlike`, `word_distant`, `word_like_a_picture`, `word_oppressive`, `word_threatening` | the other eight, 0–6 |
| `word_order` | the order the words appeared on screen (shuffled per participant) |
| `word_range` | highest rating minus lowest |
| `word_mean` | mean of all ten |
| `rt` | ms from the grid appearing to pressing Continue |

A `word_range` of 0 or 1 (every word rated the same) suggests the
participant was not discriminating between the words.

The `word_instructions` row before it is the instruction screen. It holds
no responses.

---

## 10. The CDS items (`block == 'cds'`)

One row, after the word ratings. Items 2, 13, 19 and 29 of the Cambridge
Depersonalisation Scale in the **trait format** (over the last six
months), in that order, with the published instructions and wording
(only "circle" replaced by "select"). They replace the earlier state
items ("Right now, at this moment"), which are no longer asked.

Each item asks for the **frequency** first (no default). The **duration**
options appear only when the frequency is not 0, and are then required;
setting the frequency back to 0 clears and hides them. Continue stays
disabled until every item is complete.

| column (for `q02`, `q13`, `q19`, `q29`) | meaning |
|---|---|
| `cds_<q>_freq` | 0 never, 1 rarely, 2 often, 3 very often, 4 all the time |
| `cds_<q>_dur` | 1 few seconds, 2 few minutes, 3 few hours, 4 about a day, 5 more than a day, 6 more than a week; **0 when not asked** (frequency 0), as in the CDS scoring |
| `cds_<q>_score` | frequency + duration, 0–10 |
| `rt` | ms from the screen appearing to pressing Continue |

Sessions from before this version have `state_q02` … `state_q29` (0–6,
"right now") instead; the two are not comparable.

---

## 11. Getting to an analysable table

```python
import pandas as pd, numpy as np

d = pd.read_csv(path)

# Exclude test, dev and shortened sessions
s = d.iloc[0]
if s.is_test or s.get('is_dev', False) or s.get('shortened', False):
    raise ValueError('test or dev session')

items = pd.read_csv('data/sets/v5c_180/items.csv')

trials   = d[d.block == 'pairs'].copy()
main     = trials[trials.phase == 'main'].copy()
analysed = main[main.analysed == True].copy()             # 360 rows, 180 per block

analysed['chose_A'] = (analysed.chosen == 'A')            # the outcome
analysed = analysed.merge(items, on='item_id', how='left',
                          suffixes=('', '_item'))         # every item column
```

`chose_A` is the outcome; `pred_sat` and `pred_fog` are the predictors
(positive = A is the predicted choice); `episode` (or `block_position`)
says which block a trial belongs to, and `a_is_left` gives the side term.

### Attention and quality checks

```python
# Catch trials: failures per block and over the session (exclude at >= 3)
catch = main[main.is_catch == True]
fails = (~catch.catch_correct.astype(bool)).groupby(catch.block_position).sum()
total = s.catch_fail_total                         # = fails.sum()

# Fast responses (< 300 ms) — part of the attention check
fast = (main[~main.is_catch.astype(bool)].rt < 300).groupby(main.block_position).mean()

# Consistency: compare the chosen IMAGE with the original's, within the block
cons = main[main.list_trial_type == 'consistency']
orig = main.set_index(['block_position', 'item_id']).chosen
agree = [r.chosen == orig[(r.block_position, r.repeat_of_item)] for r in cons.itertuples()]
consistency_rate = np.mean(agree)                   # of 15 per block

# Side bias
side_bias = (analysed.response_side == 'left').groupby(analysed.block_position).mean()

# Image timing: trials whose images were not ready when the trial screen
# appeared, the longest wait, and fallback trials (thresholds: after the pilot)
img = main[main.images_shown == True]
waited   = (img.images_ready_ms > 0).groupby(img.block_position).mean()
longest  = img.images_ready_ms.max()                # = max of images_ready_max_ms_b1/_b2
fallback = (img.images_reveal_mode == 'fallback').sum()
fixation = (img.trial_screen_ts - img.fixation_start_ts).describe()   # about 500 ms
```

A participant pressing arrows at random has a 1/4 chance on each catch
trial; someone pressing only ← or → fails every one.

---

## 12. Combining sessions

```python
import glob
frames = []
for f in glob.glob('data/*.csv'):
    d = pd.read_csv(f)
    s = d.iloc[0]
    if s.is_test or s.get('is_dev', False) or s.get('shortened', False):
        continue
    frames.append(d[(d.block == 'pairs') & (d.phase == 'main')])
all_trials = pd.concat(frames, ignore_index=True)
```

Group by `participant_id`, and **split by `group` and `episode`** before
comparing. Check `stimulus_set == 'v5c_180'` and `experiment_version` on
every file: sessions from older packages are not comparable — v5b_180 had
the same two-block design and columns but different lists, items and scenes
(and 6 + 3 practice in its design.json); v4 had different lists, one
block and different column meanings (§4).

---

## 13. Quick integrity check

For a complete, usable session:

| check | expected |
|---|---|
| `is_test`, `is_dev`, `shortened` | all `False` |
| `rest_skipped`, `short_catch_added_b1`, `short_catch_added_b2` | all `False` |
| `link_id`, `link_phase` | `link_phase` `pilot` or `main`; `link_id` = `<link_phase>_<group>_<slot, 3 digits>` (individual code) or `<link_phase>_<group>_study` (SONA) |
| `datapipe_route` | = `link_phase` |
| `slot_source`, `datapipe_condition`, `sona_id` | SONA: `datapipe`, `slot - 1`, not empty; individual code: `code`, empty, empty |
| `participant_id` | a real ID, or `NOID_…` with `contact_saved = True`; in a SONA session `= sona_id`, with `contact_saved = True` |
| `group` | `participant` or `control`, and the first part of the file name |
| `slot`, `assignment_row` | a whole number; `assignment_row == (slot - 1) % 64 + 1` |
| `b1_episode`, `b2_episode` | participants: derealization + ordinary; controls: ordinary + expectation (either order) |
| `consent_given` | `True` |
| `stimulus_set` | `v5c_180` |
| rows where `block == 'pairs'` | 406 (203 per `block_position`) |
| rows where `phase == 'main'` and `analysed == True` | 360 (180 per block) |
| `list_trial_type` counts per block | 54 sat_only, 54 fog_only, 36 together, 36 conflict, 15 consistency, 5 catch, 3 practice |
| main rows per block, in `block_trial` order | identical to `b<p>_list`'s `item_id` order |
| `break` rows | 4 per block |
| `practice_feedback` rows | 3 per block: `feedback_display` `chosen_only`, `outline`, `outline` |
| `arrows_shown` true | 2 rows (the first practice trial of each block) |
| a `setup` row | present, before `calibration_brightness` |
| `brightness_confirmed`, `lighting_confirmed` | both `True` |
| a `rest` row | present; `rest_end` − `rest_start` ≥ 60 s |
| `catch_fail_b1`, `catch_fail_b2`, `catch_fail_total` | 0–5, 0–5, their sum |
| `ep_*_words` | not empty for each recalled episode |
| a `word_ratings` row | present, all ten `word_*` filled |
| `rating_foggy`, `rating_faded` | not empty |
| a `cds` row | present; every `cds_*_freq` 0–4, `cds_*_dur` 1–6 (0 where the frequency is 0), `cds_*_score` their sum |
| `resume_count` | 0 for an uninterrupted session; otherwise that many `resume` rows (§16) |
| rows where `block == 'pairs'`, per `block_position`, `phase` and `block_trial` | each exactly once, interrupted or not |
| `gamma_estimate` | not empty |
| `chosen` missing (image trials) | 0 |
| `no_response` true | 0 |
| `panel_rendered_px` | all `512x512` |
| `images_reveal_mode` (image trials) | all `decoded`; `images_fallback_n_b1`, `images_fallback_n_b2` 0 |
| `images_ready_ms` (image trials) | mostly 0; `images_ready_median_ms_b1` and `_b2` 0. A long `images_ready_max_ms_b<p>`, or many trials above 0, points to a slow device (check `user_agent`) |
| `trial_screen_ts − fixation_start_ts` | about 500 ms on every image trial |
| `images_fit` | `True` |
| `failed_images` (on the `preload` rows) | `[]` |

---

## 14. Columns you can ignore

These are written by jsPsych or its plugins rather than by the experiment:

`trial_index` (row counter; it continues across interruptions, so it is
unique and increasing in every file), `internal_node_id` (timeline
address), `time_elapsed` (ms since the page was opened: it **starts again
at 0 in each segment** after an interruption, so use the UTC stamps, or the
`*_ts` columns of the image trials (§7), for times across segments),
`stimulus` (the screen's raw
HTML), `value`, `success` and `timeout` (download step), `failed_audio`,
`failed_video`, `calibration_step`, `gamma_matches`, `gamma_arrangement`,
`button_pressed` (button screens).

`failed_images` is the exception. Glance at it on the `preload` rows:
anything other than `[]` means some images did not load for that
participant.

---

## 15. The separate contact file

**GitHub Pages and local runs only** (`contact_storage = datapipe`). On
Pavlovia there is no contact file: name and email are in the response file
(§1, §5).

If a participant gives a name or email on the ID screen, those values are
uploaded **straight away**, as a separate one-row CSV, to a separate
DataPipe experiment, the contact experiment of the session's phase
(`CONFIG.datapipe.<phase>.contact`; the test one, `T8mzFmXrMcjw`, for
`datapipe_route = test`), and its own Zenodo record — even if the session
is never finished.
They are removed from the response data before anything else happens, so
the response files stay pseudonymised. (The ID screen tells
participants that their name and email are stored separately from their
answers; neither it nor the approved consent text says that they are
uploaded straight away.)

```
<phase>_<group>_contact_<sona_id or participant_id>_<session start>_saved<upload time>.csv
e.g. main_participant_contact_1234567_2026-11-30T14-10-40_saved2026-11-30T14-12-02.csv
     pilot_control_contact_R_4EWNe48BIB50mVI_2026-11-30T15-02-11_saved2026-11-30T15-03-30.csv
```

The session start is the **same** as in the session's response file name
(§1); the upload time (Japan time) is when this contact file was made (the
ID screen), so a second upload never reuses a name. (Before 22 December
2026: no `_saved…`.)

| column | meaning |
|---|---|
| `participant_id` | the link to the response file and to the CDS-29 record. For a participant who gave no ID, the generated `NOID_DRCHAIN26_…` ID — the same as in their response file, and the only link between the two |
| `sona_id` | the SONA survey code of a SONA session; empty otherwise |
| `name`, `email` | as typed. Either may be empty |
| `is_test`, `is_dev` | same meaning as in the response data (`is_test` is also `True` for a test code) |
| `stimulus_set`, `language` | for convenience |
| `session_start_time` | UTC — the same value as in the response file, for matching |
| `saved_at` | UTC time of upload |
| `group` | `participant` or `control`, as `group` in the response file. Needed because both groups share one contact experiment per phase |
| `link_phase` | `test`, `pilot` or `main`: the phase of the link code, as `link_phase` in the response file. Empty for a `dev.html` session without a code |
| `link_id` | the link code's ID (e.g. `pilot_participant_study`, `main_control_017`), as `link_id` in the response file. Empty for a `dev.html` session without a code |

The last three columns (`group`, `link_phase`, `link_id`) were added after
`saved_at` in December 2026; contact files saved before then end at
`saved_at`. They are the same in every copy of the contact file: the
DataPipe upload, the encrypted Apps Script backup and the encrypted
download (§18). (On Pavlovia there is no contact file; the response file,
which holds the name and email there, already has these columns.)

No file is written if both fields were left blank, and none for a session
that was declined at consent or stopped by the window check (both come
before the ID screen). It **is** written in local and dev runs, so the
upload can be tested quickly; those rows carry `is_test` / `is_dev` =
`true` and should be deleted or ignored. Restrict access to the contact
record, and delete it when your ethics approval requires, independently of
the response data.

---

## 16. Interruptions and resuming

A session interrupted by a reload or a closed tab, and opened again with
the same link in the same browser, continues where it stopped (README,
"Interruptions"). It is still one file. No time limit is enforced: the
columns below record each interruption, and the analysis decides.

**On every row**

| column | meaning |
|---|---|
| `segment` | 0 for rows before any interruption, 1 after the first resumption, and so on |
| `resume_available` | `True` if the browser's storage worked (the session could have been resumed); `False` if it was unavailable (blocked, or a write failed) |
| `resume_count` | the number of interruptions resumed; 0 if never interrupted |
| `resume_gap_total_s` | the sum of `gap_seconds` over the interruptions; 0 if none |
| `resume_storage_error` | UTC, only if a write to the browser's storage failed during the session: from then on the session could not be resumed. Empty otherwise |
| `data_filename` | the file name the responses were saved under: `…_<session start>_saved<save time>.csv` (§1). Every save has its own name, so an upload never clashes with an earlier file. (Before 22 December 2026: no `_saved…`, and a session resumed at the saving step added `_resumed<n>`) |
| `previous_session_start` | only when this session **replaced an old stored one** (below): that session's `session_start_time`. Empty otherwise |
| `previous_session_last_active` | the same: when the old session was last active (UTC) |
| `previous_session_partial_backup` | the same: `sent` (its rows reached the Apps Script as a partial backup), `sending` (no answer yet when this row was written), or `not sent (...)` with the reason (the encrypted copy is kept in that browser and sent again at the next saving) |

**An old session is not resumed.** If the stored, unsaved session was last
active more than `CONFIG.progress.max_resume_hours` (24) hours ago, opening
the link again does **not** resume it:

- its rows so far are sent first as an **encrypted backup marked partial**
  (Drive and the "Backup file received (PARTIAL)" email):
  `<phase>_<group>_*****_<set>_<its session start>_partial<time>.csv.asc`.
  Decrypted, every row says `partial = True` and `partial_last_active`
  (when it was last active), with its own `session_start_time`;
- a **new session** starts from the consent screen, with a new
  `session_start_time` and file names. A study code (SONA) **keeps the old
  session's slot** (no new slot request: counterbalancing holds);
- the new session's rows carry the three `previous_session_*` columns.

**A saved session is never resumed.** As soon as the responses are
confirmed saved (DataPipe, or the Apps Script), the stored copy is deleted
and the completion recorded, before the end screen. Opening the link again
shows "already completed"; for a test code or a SONA test account it starts
a **new** session (new start time, new file names; a study code asks for a
new slot). If the saving fell to the encrypted download, the stored copy
stays until every file has been downloaded, so a reload saves again under
a new name.

**One tab.** If the link is opened in a second tab of the same browser
while the session runs, that tab shows only "already open in another tab"
and records nothing.

**The `resume` row** (one per interruption, the first row of its segment;
times are UTC, ISO 8601, like every other time stamp — the Japan-time stamp
in the file name stays the session's start)

| column | meaning |
|---|---|
| `resume_n` | 1 for the first interruption, 2 for the second, … (= its `segment`) |
| `interrupted_at` | the time of the last saved response or screen before the interruption |
| `left_page_at` | when the page was closed or reloaded, if the browser reported it (`pagehide`); empty after a crash or a forced quit |
| `resumed_at` | when Continue was pressed on the resume screen |
| `gap_seconds` | whole seconds from `interrupted_at` to `resumed_at` |
| `interrupted_phase` | the part of the session that was on screen: `consent`, `screen`, `id`, `setup`, `brightness`, `gamma`, `episodes`, `reinstate`, `gate` (a block's image download), `block_start`, `reinstate`, `practice`, `practice_end`, `main`, `tail` (the blank after a trial), `break`, `block_end`, `rest`, `words`, `cds`, `save` |
| `interrupted_block` | that screen's `block` value (e.g. `pairs`, `fixation`, `break`) |
| `interrupted_block_position`, `interrupted_trial` | the block (1 or 2) and the trial (`block_trial`), where they apply |
| `resumed_from` | where the session continued: the restart point (same values as `interrupted_phase`). `reinstate` = the block's practice from its start; `main` = the exact trial |
| `restarted_screens` | the screens whose rows were dropped because they were started again, separated by `\|`, e.g. `episode:derealization`, `practice_intro\|fixation\|pairs:P1_01\|…`. Empty if nothing was dropped |
| `contact_saved_before_resume` | whether the name/email upload had already succeeded before the interruption (it is then **not** repeated); empty if no name or email had been given |

**On the `participant_id` row** of a resumed segment, `contact_upload_skipped
= True` when the name/email upload was not repeated.

**The rest,** when interrupted, resumes with the time that remained
(saved every second): `rest_resumed_left_ms` on the `rest` row, and
`rest_start` keeps the time the rest first began.

**Durations.** `session_duration_s` and `task_duration_s` run from the
first segment's start to the end, so they **include** the gaps; subtract
`resume_gap_total_s` for an estimate of the time actually spent.

**What is kept.** Trials and screens completed before the interruption
are kept, once. Rows of a screen that is started again (for example the
first episode screen when the second was interrupted, or the practice
trials already done) are dropped and listed in `restarted_screens`. A
trial that was shown but not answered leaves no row; the same trial is
shown again. The assignment, lists, order, catch targets and breaks are
those of the first segment.

**After a resumption,** the resumed segment begins with the `resume` row,
`fullscreen` and `window_check` (the full-screen size is measured again:
`viewport_*_fs` hold the latest values), then, inside a block, `preload`
and (before a practice-end screen or a main trial) `reinstate`. These are
extra rows; `block1_start` and the other session stamps keep their first
values.

---

## 17. Leaving full screen

Full screen is requested once, before the brightness screen. From the
moment the page is actually in full screen until the saving step (where
the experiment leaves full screen itself; the final screens are exempt),
every exit, for example by pressing Esc, brings up an overlay: *"Please
return to full screen"*, with a button that returns to it. While the
overlay is shown, key presses and clicks do not reach the screen
underneath. **Timers are not paused** ("run and flag"):

- a fixation, blank, catch lockout or feedback screen runs out under the
  overlay;
- the next response screen then waits under it;
- the rest countdown keeps counting, so time behind the overlay counts as
  rest.

If the browser refuses to return to full screen, the overlay stays and
says so; there is no way past it. A session in a browser that never
entered full screen at all is never guarded, so it cannot get stuck.

**On each row whose screen was on while the page was out of full screen:**

| column | meaning |
|---|---|
| `fullscreen_exit` | `True`; empty on every other row |
| `fullscreen_exit_ms` | how long, during that screen, the page was out of full screen (ms) |

- **Image-pair rows:** on a flagged row, **`rt` includes the time outside
  full screen**. Use `rt − fullscreen_exit_ms` with care, or exclude the
  trial.
- **The first teaching feedback** (3 s, practice) can be hidden behind the
  overlay if the exit happens during it. Its row is flagged.

**On every row (session totals):** `fullscreen_exit_count`,
`fullscreen_exit_total_ms`, `fullscreen_reentry_failures`, and
`fullscreen_exit_log`. The log is a JSON list with one object per exit:

| key | meaning |
|---|---|
| `start`, `end` | UTC, ISO 8601. `end` is `null` when a reload interrupted the exit |
| `ms` | its duration; `null` with `end` |
| `block`, `phase`, `block_position`, `block_trial` | the screen on display when the page left full screen |
| `segment` | the session segment (0 before any interruption; §16) |

`fullscreen_exit_total_ms` is the sum of the `ms` values. Exits are kept
across a reload. After a resumption, the guard starts again only once the
page is back in full screen, so it never covers the resume screen.

---

## 18. Saving, and sessions that ended early

**Which step saved the file** is on every row, set before the file is
made (and before it is encrypted), so the file says how it was saved
(SETUP.md §6d):

| column | meaning |
|---|---|
| `save_route` | `datapipe` (step 1: DataPipe, possibly after retries), `apps_script` (step 2: encrypted in the browser, saved by the Apps Script in Drive and emailed), `download` (step 3: the participant downloaded the encrypted file and emailed it), `pavlovia` (Pavlovia's own save), `local` (localhost, plaintext download). Empty only in a file that was never saved (does not happen) |
| `datapipe_replies` | **only in files saved by step 2 or 3**: DataPipe's reply to each attempt (or the network error), separated by ` \| `, at most 2000 characters. Absent otherwise. A reply `exists: … FILE_EXISTS …` means DataPipe said a file with this name already exists: the attempts stopped and the encrypted backup was sent (a duplicate copy is harmless, a lost file is not); with every save under its own name, that file is almost certainly this save's own earlier attempt |
| `partial`, `partial_last_active` | **only in a partial backup** (§16): `True`, and when the old session was last active. Absent otherwise |
| `apps_script_reply` | **only in files saved by step 3**: the Apps Script's last reply (or the error), at most 500 characters |
| `ended_early` | `True` when the session was stopped before its end (a technical stop); `False` on every row of a session that ran to its end |
| `end_reason` | why it stopped: `images_failed` (the images of 3 main trials in a row, or 5 in one block, were not ready in time, §7). Empty when `ended_early` is `False` |

**A technical stop** (`end_reason = images_failed`): the session stopped
right after the trial that reached the limit, and was saved at once (the
three steps, as at the end). Every row of the file says
`ended_early = True`; the rows up to the stop are complete, with
`images_failed_n_b<p>` counting the failures, and nothing after it (no
later trials, word ratings or CDS). Such a session cannot give a complete
data set; the participant was asked to write to the researcher, and was
**not** returned to SONA. A reload during the saving saved it again under a
new name (a new `_saved<save time>`, §1).

**Counting failures.** Practice trials are never counted; a catch trial
neither counts nor resets the run of failures; a trial whose images were
shown resets it; the run starts at 0 in each block.

**Decrypting** a `.csv.asc` file: `tools/notify/README.md`, "Decrypting a
backup file" (the researchers' private key is needed). The decrypted file
is the same CSV as any other.

**`contact_saved`** (§5) is stamped before the contact file's steps 2 and
3: it says whether DataPipe received the contact file. If it is `False`,
look for the contact file among the backup emails (`..._contact_*****_<stamp>.csv`
masked name) or the participant's second download.
