#!/usr/bin/env node
/* =============================================================================
 * tools/notify/test_apps_script.js — tests tools/notify/apps_script.gs in
 * Node, without a Google account.
 *
 *   node tools/notify/test_apps_script.js
 *
 * The .gs file is loaded unchanged into a sandbox where Google's services
 * (ContentService, PropertiesService, LockService, SpreadsheetApp,
 * MailApp, Utilities, Logger) are small stand-ins that record what the
 * script does. Checks:
 *   - checkMessage: a valid message of each event is accepted; a missing,
 *     extra or wrongly valued field, a mismatched file name, phase null
 *     outside dev, malformed JSON or a too-long body is ignored;
 *   - doPost: a valid message appends one row (header first) and sends one
 *     email with the right subject; session_start_time and the event's time
 *     are shown in Japan time in the email and the row; a sheet with the
 *     first version's header gets its two time cells renamed (nothing else
 *     changed); an invalid one does neither and says
 *     "ignored"; no private values set: "not configured";
 *   - the daily cap: after DAILY_CAP emails in one day, rows are still
 *     added with "skipped (daily cap)"; a mail error is logged in the row;
 *   - testCheck() and testNotify() work as the README says.
 * Exit status 0 = all checks passed.
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, 'apps_script.gs'), 'utf8');

function sandbox(props) {
  const store = Object.assign({}, props || {});
  const rows = [];
  const mails = [];
  let mailError = null;
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (r) => { rows.push(r.slice()); },
    getRange: (row, col) => ({
      getValue: () => (rows[row - 1] && rows[row - 1][col - 1] !== undefined ? rows[row - 1][col - 1] : ''),
      setValue: (v) => { rows[row - 1][col - 1] = v; },
    }),
  };
  const g = {
    ContentService: { createTextOutput: (t) => ({ text: t, getContent: () => t }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in store ? store[k] : null),
      setProperty: (k, v) => { store[k] = String(v); },
      deleteProperty: (k) => { delete store[k]; },
      getProperties: () => Object.assign({}, store),
    }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    SpreadsheetApp: { openById: (id) => {
      if (id !== store.SHEET_ID) throw new Error('wrong sheet ' + id);
      return { getSheetByName: (n) => (n === 'log' ? sheet : null), insertSheet: () => sheet };
    } },
    MailApp: { sendEmail: (o) => { if (mailError) throw new Error(mailError); mails.push(o); } },
    Utilities: { formatDate: (d, tz, fmt) => {
      const j = new Date(d.getTime() + 9 * 3600 * 1000).toISOString();
      return fmt === 'yyyy-MM-dd' ? j.slice(0, 10) : j.slice(0, 19).replace('T', ' ');
    } },
    Logger: { log: () => {} },
    JSON, Object, Array, Math, Date, String, Number, parseInt, isNaN,
  };
  vm.createContext(g);
  vm.runInContext(SRC, g, { filename: 'apps_script.gs' });
  return { g, store, rows, mails, setMailError: (e) => { mailError = e; } };
}

const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '\n       ' + String(detail).slice(0, 400)));
}

const CONF = { NOTIFY_EMAIL: 'someone@example.com', SHEET_ID: 'SHEET123' };
const base = sandbox(CONF);
const sample = (ev) => JSON.parse(JSON.stringify(base.g.sampleMessage(ev)));
const ok = (m) => base.g.checkMessage(JSON.stringify(m)) !== null;

console.log('\ncheckMessage');
for (const ev of ['saved', 'received', 'save_failed']) {
  check(`a valid '${ev}' message is accepted`, ok(sample(ev)));
}
{
  const m = sample('saved'); m.phase = null; m.is_dev = true; m.data_filename_masked = 'dev_participant_*****_v5c_180_2026-12-08T14-32-05.csv';
  check('phase null with is_dev true (dev.html without a code) is accepted', ok(m));
  const n = sample('saved'); n.phase = null;
  check('phase null without is_dev is ignored', !ok(n));
  const d = sample('saved'); d.is_dev = true; d.data_filename_masked = 'dev_test_participant_*****_v5c_180_2026-12-08T14-32-05_resumed2.csv';
  check('a dev_ name with _resumed2 is accepted', ok(d));
}
const bad = [
  ['a missing field (slot)', (m) => { delete m.slot; }],
  ['an extra field (name)', (m) => { m.name = 'Taro'; }],
  ['an extra field (sona_id)', (m) => { m.sona_id = '1234567'; }],
  ['the wrong time field for the event (failed_at on saved)', (m) => { m.failed_at = m.saved_at; delete m.saved_at; }],
  ['an unknown event', (m) => { m.event = 'deleted'; }],
  ['an unknown phase', (m) => { m.phase = 'real'; }],
  ['an unknown group', (m) => { m.group = 'other'; }],
  ['slot 0', (m) => { m.slot = 0; }],
  ['slot as a string', (m) => { m.slot = '7'; }],
  ['an unknown slot_source', (m) => { m.slot_source = 'random'; }],
  ['is_test as a string', (m) => { m.is_test = 'true'; }],
  ['a bad time', (m) => { m.saved_at = 'yesterday'; }],
  ['a negative duration', (m) => { m.session_duration_s = -5; }],
  ['an unmasked file name', (m) => { m.data_filename_masked = 'test_participant_1234567_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a file name of another group', (m) => { m.data_filename_masked = 'test_control_*****_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a file name of another phase', (m) => { m.data_filename_masked = 'main_participant_*****_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a dev_ name without is_dev', (m) => { m.data_filename_masked = 'dev_test_participant_*****_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['HTML in a field', (m) => { m.stimulus_set = '<b>x</b>'; }],
];
for (const [why, change] of bad) {
  const m = sample('saved'); change(m);
  check(`ignored: ${why}`, !ok(m), JSON.stringify(m));
}
check('ignored: not JSON', base.g.checkMessage('hello') === null);
check('ignored: a JSON array', base.g.checkMessage('[1,2]') === null);
check('ignored: an empty body', base.g.checkMessage('') === null);
check('ignored: a body over 4000 characters', base.g.checkMessage(JSON.stringify(Object.assign(sample('saved'), { x: 'y'.repeat(5000) }))) === null);

console.log('\ndoPost');
{
  const s = sandbox(CONF);
  const r = s.g.doPost({ postData: { contents: JSON.stringify(s.g.sampleMessage('saved')) } });
  check('a valid message: "ok", the header then one row, one email', r.text === 'ok' && s.rows.length === 2 &&
        s.rows[0][0] === 'received_jst' && s.rows[0][14] === 'email' && s.mails.length === 1, JSON.stringify([r, s.rows, s.mails]));
  const row = s.rows[1];
  check('the header: session_start_jst and event_time_jst',
        s.rows[0][10] === 'session_start_jst' && s.rows[0][11] === 'event_time_jst', JSON.stringify(s.rows[0]));
  check('the row: receipt time, every field, the two times in Japan time (session start 14:32:05, event_time = saved_at 15:10:44), email "sent"',
        /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row[0]) && row[1] === 'saved' && row[2] === 'test' && row[4] === 7 &&
        row[10] === '2026-12-08 14:32:05' && row[11] === '2026-12-08 15:10:44' && row[13] === 'test_participant_*****_v5c_180_2026-12-08T14-32-05.csv' &&
        row[14] === 'sent' && row.length === 15, JSON.stringify(row));
  check('the email: to NOTIFY_EMAIL, subject "[TEST] Saved: test / participant / slot 7", body lists the fields incl. the masked name',
        s.mails[0].to === 'someone@example.com' && s.mails[0].subject === '[TEST] Saved: test / participant / slot 7' &&
        /data_filename_masked: test_participant_\*{5}_v5c_180_/.test(s.mails[0].body) && /session_duration_s: 2319/.test(s.mails[0].body),
        JSON.stringify(s.mails[0]));
  check('the email: the two times in Japan time only ("2026-12-08 14:32:05 JST", "2026-12-08 15:10:44 JST"), no UTC value',
        /\nsession_start_time: 2026-12-08 14:32:05 JST\n/.test(s.mails[0].body) && /\nsaved_at: 2026-12-08 15:10:44 JST\n/.test(s.mails[0].body) &&
        !/T\d\d:\d\d:\d\d|Z\b/.test(s.mails[0].body.replace(/data_filename_masked: .*/, '')),
        s.mails[0].body);
  const m2 = s.g.sampleMessage('received'); m2.is_test = false; m2.phase = 'main';
  m2.data_filename_masked = 'main_participant_*****_v5c_180_2026-12-08T14-32-05.csv';
  s.g.doPost({ postData: { contents: JSON.stringify(m2) } });
  check('"received", not a test: subject "Received (Zenodo pending): main / participant / slot 7", the body says to check Zenodo',
        s.mails[1].subject === 'Received (Zenodo pending): main / participant / slot 7' && /check it on Zenodo/.test(s.mails[1].body),
        s.mails[1].subject);
  const m3 = s.g.sampleMessage('save_failed'); m3.phase = null; m3.is_dev = true; m3.is_test = true;
  m3.data_filename_masked = 'dev_participant_*****_v5c_180_2026-12-08T14-32-05.csv';
  s.g.doPost({ postData: { contents: JSON.stringify(m3) } });
  check('"save_failed" on dev.html without a code: subject "[TEST] Save failed: dev / participant / slot 7", phase cell empty, event_time = failed_at',
        s.mails[2].subject === '[TEST] Save failed: dev / participant / slot 7' && s.rows[3][2] === '' && s.rows[3][11] === '2026-12-08 15:10:44' &&
        /\nfailed_at: 2026-12-08 15:10:44 JST\n/.test(s.mails[2].body),
        JSON.stringify([s.mails[2].subject, s.rows[3]]));
  const before = [s.rows.length, s.mails.length];
  const r2 = s.g.doPost({ postData: { contents: '{"event":"saved"}' } });
  const r3 = s.g.doPost({});
  check('an invalid message, or none: "ignored", no row, no email',
        r2.text === 'ignored' && r3.text === 'ignored' && s.rows.length === before[0] && s.mails.length === before[1]);
  const u = sandbox({});
  const r4 = u.g.doPost({ postData: { contents: JSON.stringify(u.g.sampleMessage('saved')) } });
  check('no NOTIFY_EMAIL or SHEET_ID: "not configured", no row, no email', r4.text === 'not configured' && !u.rows.length && !u.mails.length);
  check('doGet answers without doing anything', s.g.doGet().text === 'dpdr notify: POST only');
}

console.log('\na sheet with the first version\'s header');
{
  const s = sandbox(CONF);
  const old = ['received_jst', 'event', 'phase', 'group', 'slot', 'slot_source', 'experiment_version', 'stimulus_set',
               'is_test', 'is_dev', 'session_start_time', 'event_time', 'session_duration_s', 'data_filename_masked', 'email'];
  const oldRow = ['2026-12-08 15:22:40', 'saved', 'test', 'participant', 5, 'datapipe', '1.0.0-v5c', 'v5c_180', true, true,
                  '2026-12-08T06:19:49.025Z', '2026-12-08T06:22:38.441Z', 169, 'dev_test_participant_*****_v5c_180_2026-12-08T15-19-49.csv', 'sent'];
  s.rows.push(old.slice(), oldRow.slice());
  s.g.doPost({ postData: { contents: JSON.stringify(s.g.sampleMessage('saved')) } });
  const want = old.slice(); want[10] = 'session_start_jst'; want[11] = 'event_time_jst';
  check('the two header cells renamed, the rest of the header unchanged', JSON.stringify(s.rows[0]) === JSON.stringify(want), JSON.stringify(s.rows[0]));
  check('the earlier row left as it was, the new row appended in Japan time',
        s.rows.length === 3 && JSON.stringify(s.rows[1]) === JSON.stringify(oldRow) && s.rows[2][10] === '2026-12-08 14:32:05',
        JSON.stringify(s.rows));
  const edited = sandbox(CONF);
  const mine = old.slice(); mine[10] = 'start (my label)';
  edited.rows.push(mine.slice());
  edited.g.doPost({ postData: { contents: JSON.stringify(edited.g.sampleMessage('saved')) } });
  check('a header cell you renamed yourself is left alone', edited.rows[0][10] === 'start (my label)' && edited.rows[0][11] === 'event_time_jst',
        JSON.stringify(edited.rows[0]));
}

console.log('\nthe daily cap and mail errors');
{
  const s = sandbox(Object.assign({ DAILY_CAP: '3' }, CONF));
  for (let i = 0; i < 5; i++) s.g.doPost({ postData: { contents: JSON.stringify(s.g.sampleMessage('saved')) } });
  check('DAILY_CAP 3: five messages, five rows, three emails, the last two rows "skipped (daily cap)"',
        s.rows.length === 6 && s.mails.length === 3 && s.rows[4][14] === 'skipped (daily cap)' && s.rows[5][14] === 'skipped (daily cap)',
        JSON.stringify(s.rows.map((r) => r[14])));
  const today = Object.keys(s.store).filter((k) => k.startsWith('EMAILS_'));
  check('one count kept, for today (Japan time)', today.length === 1 && s.store[today[0]] === '3', JSON.stringify(s.store));
  const d = sandbox(CONF);
  check('default cap 80', d.g.NOTIFY.DEFAULT_CAP === 80);
  d.store.EMAILS_2000_01_01 = '5';
  d.store['EMAILS_2000-01-01'] = '5';
  d.g.doPost({ postData: { contents: JSON.stringify(d.g.sampleMessage('saved')) } });
  check('older days\' counts are removed', !('EMAILS_2000-01-01' in d.store) && Object.keys(d.store).filter((k) => k.startsWith('EMAILS_')).length === 1,
        JSON.stringify(d.store));
  const e = sandbox(CONF);
  e.setMailError('Service invoked too many times for one day: email.');
  const r = e.g.doPost({ postData: { contents: JSON.stringify(e.g.sampleMessage('saved')) } });
  check('a mail error: still "ok" and a row, with the error in the email column',
        r.text === 'ok' && e.rows.length === 2 && /^error: Service invoked too many times/.test(e.rows[1][14]), JSON.stringify(e.rows[1]));
}

console.log('\nthe editor tests');
{
  const s = sandbox(CONF);
  const t = s.g.testCheck();
  check('testCheck(): all true, no row, no email', Object.values(t).every((v) => v === true) && !s.rows.length && !s.mails.length, JSON.stringify(t));
  check('testNotify(): "ok", one row, one [TEST] email', s.g.testNotify() === 'ok' && s.rows.length === 2 && s.mails.length === 1 &&
        /^\[TEST\] Saved:/.test(s.mails[0].subject));
  check('no private value in the script file', !/@gmail\.com|@example\.com/.test(SRC.replace(/e\.g\. dpdr\.chain@gmail\.com/g, '')) &&
        !/SHEET_ID\s*[:=]\s*['"][A-Za-z0-9_-]{20,}/.test(SRC));
}

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
