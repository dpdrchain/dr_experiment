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
 *   - testCheck() and testNotify() work as the README says;
 *   - 'technical_stop' is accepted (subject "Technical stop: ...");
 *   - DATA FILES (type 'data_file'): checkDataFile accepts a responses and
 *     a contact file (and a real gpg-made armored message), and ignores a
 *     missing or extra field, a wrong type, an unmasked or mismatched
 *     name, a payload that is not one armored PGP message, a plaintext
 *     CSV, two messages, and a body over 10 MB; doPost saves the file in
 *     the script's own Drive folder (created once, then reused) through
 *     the Drive API, emails it as an attachment ("[TEST] Backup file
 *     received: ..."), adds a 'backups' row and replies {"ok":true} as
 *     JSON; the backup emails have their own cap (30) apart from the
 *     notifications (60); beyond 200 saves a day the reply is not ok; a
 *     Drive error replies not ok; setupBackupFolder() and testBackup().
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
  const backups = [];
  const mails = [];
  const drive = { folders: {}, files: [], requests: [], fail: false };
  let mailError = null;
  function makeSheet(list) {
    return {
      getLastRow: () => list.length,
      appendRow: (r) => { list.push(r.slice()); },
      getRange: (row, col) => ({
        getValue: () => (list[row - 1] && list[row - 1][col - 1] !== undefined ? list[row - 1][col - 1] : ''),
        setValue: (v) => { list[row - 1][col - 1] = v; },
      }),
    };
  }
  const sheet = makeSheet(rows), backupSheet = makeSheet(backups);
  // The Drive API, as the script calls it through UrlFetchApp.
  function fetch(url, opts) {
    drive.requests.push({ url, method: opts.method, auth: opts.headers && opts.headers.Authorization });
    const reply = (code, obj) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(obj) });
    if (drive.fail) return reply(500, { error: 'backend' });
    let m = url.match(/drive\/v3\/files\/([^?]+)\?fields=id,trashed$/);
    if (m && opts.method === 'get') {
      const f = drive.folders[decodeURIComponent(m[1])];
      return f ? reply(200, { id: f.id, trashed: !!f.trashed }) : reply(404, { error: 'notFound' });
    }
    if (/drive\/v3\/files\?fields=id$/.test(url) && opts.method === 'post') {
      const meta = JSON.parse(opts.payload);
      const id = 'FOLDER' + (Object.keys(drive.folders).length + 1);
      drive.folders[id] = { id, name: meta.name, mimeType: meta.mimeType };
      return reply(200, { id });
    }
    if (/upload\/drive\/v3\/files\?uploadType=multipart/.test(url) && opts.method === 'post') {
      const b = opts.contentType.match(/boundary=(.+)$/)[1];
      const parts = opts.payload.split('--' + b);
      const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
      const content = parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const id = 'FILE' + (drive.files.length + 1);
      drive.files.push({ id, name: meta.name, parents: meta.parents, mimeType: meta.mimeType, content });
      return reply(200, { id, name: meta.name });
    }
    return reply(400, { error: 'unexpected ' + url });
  }
  const g = {
    ContentService: { MimeType: { JSON: 'application/json' },
                      createTextOutput: (t) => { const o = { text: t, mime: 'text/plain', getContent: () => t };
                                                 o.setMimeType = (m) => { o.mime = m; return o; }; return o; } },
    UrlFetchApp: { fetch },
    ScriptApp: { getOAuthToken: () => 'TOKEN123' },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in store ? store[k] : null),
      setProperty: (k, v) => { store[k] = String(v); },
      deleteProperty: (k) => { delete store[k]; },
      getProperties: () => Object.assign({}, store),
    }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    SpreadsheetApp: { openById: (id) => {
      if (id !== store.SHEET_ID) throw new Error('wrong sheet ' + id);
      return { getSheetByName: (n) => (n === 'log' ? sheet : n === 'backups' ? backupSheet : null),
               insertSheet: (n) => (n === 'backups' ? backupSheet : sheet) };
    } },
    MailApp: { sendEmail: (o) => { if (mailError) throw new Error(mailError); mails.push(o); } },
    Utilities: { formatDate: (d, tz, fmt) => {
      const j = new Date(d.getTime() + 9 * 3600 * 1000).toISOString();
      return fmt === 'yyyy-MM-dd' ? j.slice(0, 10) : j.slice(0, 19).replace('T', ' ');
    },
    getUuid: () => require('crypto').randomUUID(),
    newBlob: (data, type, name) => ({ data, type, name }) },
    Logger: { log: () => {} },
    JSON, Object, Array, Math, Date, String, Number, parseInt, isNaN, encodeURIComponent,
  };
  vm.createContext(g);
  vm.runInContext(SRC, g, { filename: 'apps_script.gs' });
  return { g, store, rows, backups, mails, drive, setMailError: (e) => { mailError = e; } };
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
for (const ev of ['saved', 'received', 'save_failed', 'technical_stop']) {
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
  check('default cap 60', d.g.NOTIFY.DEFAULT_CAP === 60);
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

console.log('\ntechnical_stop');
{
  const s = sandbox(CONF);
  const m = s.g.sampleMessage('technical_stop'); m.is_test = false; m.phase = 'pilot';
  m.data_filename_masked = 'pilot_participant_*****_v5c_180_2026-12-08T14-32-05.csv';
  const r = s.g.doPost({ postData: { contents: JSON.stringify(m) } });
  check('"technical_stop": "ok", a row, subject "Technical stop: pilot / participant / slot 7", stopped_at in Japan time, the body says no SONA return',
        r.text === 'ok' && s.rows[1][1] === 'technical_stop' && s.mails[0].subject === 'Technical stop: pilot / participant / slot 7' &&
        /\nstopped_at: 2026-12-08 15:10:44 JST\n/.test(s.mails[0].body) && /NO\s+return to SONA/.test(s.mails[0].body),
        JSON.stringify([r, s.rows[1], s.mails[0]]));
}

console.log('\ndata files: checkDataFile');
const { execFileSync } = require('child_process');
const os = require('os');
let realPgp = null;
try {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'g'));
  execFileSync('gpg', ['--homedir', home, '--batch', '--pinentry-mode', 'loopback', '--passphrase', '',
                       '--quick-generate-key', 'T <t@example.com>', 'future-default', 'default', 'never'], { stdio: 'pipe' });
  realPgp = execFileSync('gpg', ['--homedir', home, '--batch', '--armor', '--trust-model', 'always',
                                 '--encrypt', '--recipient', 't@example.com'], { input: 'a,b\n1,2\n' }).toString();
  try { execFileSync('gpgconf', ['--homedir', home, '--kill', 'all'], { stdio: 'pipe' }); } catch (e) { /* ok */ }
  fs.rmSync(home, { recursive: true, force: true });
} catch (e) { realPgp = null; }
const dsample = () => JSON.parse(JSON.stringify(base.g.sampleDataFile()));
const dok = (m) => base.g.checkDataFile(JSON.stringify(m)) !== null;
check('a valid data file (responses) is accepted, kind "responses"', base.g.checkDataFile(JSON.stringify(dsample())).kind === 'responses');
{
  const c = dsample(); c.data_filename_masked = 'test_participant_contact_*****_2026-12-08T14-32-05.csv';
  check('a contact file is accepted, kind "contact"', (base.g.checkDataFile(JSON.stringify(c)) || {}).kind === 'contact');
  const d = dsample(); d.phase = null; d.is_dev = true; d.slot = null; d.data_filename_masked = 'dev_participant_*****_v5c_180_2026-12-08T14-32-05_resumed2.csv';
  check('dev.html without a code: phase null, slot null, dev_ ... _resumed2 accepted', dok(d));
  if (realPgp) {
    const r = dsample(); r.ciphertext = realPgp;
    check('a real armored message made by gpg is accepted', dok(r), realPgp.slice(0, 80));
  }
}
const dbad = [
  ['a missing field (slot)', (m) => { delete m.slot; }],
  ['an extra field (sona_id)', (m) => { m.sona_id = '1234567'; }],
  ['an extra field (event)', (m) => { m.event = 'saved'; }],
  ['the wrong type', (m) => { m.type = 'notify'; }],
  ['an unmasked name', (m) => { m.data_filename_masked = 'test_participant_1234567_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a name of another group', (m) => { m.data_filename_masked = 'test_control_*****_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a name of another phase', (m) => { m.data_filename_masked = 'main_participant_*****_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a dev_ name without is_dev', (m) => { m.data_filename_masked = 'dev_test_participant_*****_v5c_180_2026-12-08T14-32-05.csv'; }],
  ['a name ending in .exe', (m) => { m.data_filename_masked = 'test_participant_*****_v5c_180_2026-12-08T14-32-05.exe'; }],
  ['phase null without is_dev', (m) => { m.phase = null; }],
  ['slot 0', (m) => { m.slot = 0; }],
  ['is_test as a string', (m) => { m.is_test = 'true'; }],
  ['a plaintext CSV instead of the ciphertext', (m) => { m.ciphertext = 'participant_id,name\nR_1,Taro\n'; }],
  ['a PGP PUBLIC KEY block', (m) => { m.ciphertext = m.ciphertext.replace(/MESSAGE/g, 'PUBLIC KEY BLOCK'); }],
  ['text around the message', (m) => { m.ciphertext = 'hello\n' + m.ciphertext; }],
  ['two messages', (m) => { m.ciphertext = m.ciphertext + m.ciphertext; }],
  ['HTML inside the armor', (m) => { m.ciphertext = m.ciphertext.replace('VGhp', '<b>x</b>'); }],
  ['the ciphertext as a number', (m) => { m.ciphertext = 42; }],
];
for (const [why, change] of dbad) {
  const m = dsample(); change(m);
  check(`data file ignored: ${why}`, !dok(m), JSON.stringify(m).slice(0, 200));
}
{
  const big = dsample(); big.ciphertext = '-----BEGIN PGP MESSAGE-----\n\n' + 'QUFB\n'.repeat(2200000) + '-----END PGP MESSAGE-----\n';
  check('data file ignored: a body over 10 MB', base.g.checkDataFile(JSON.stringify(big)) === null);
  check('data file ignored: not JSON, an array, empty', base.g.checkDataFile('hello') === null &&
        base.g.checkDataFile('[]') === null && base.g.checkDataFile('') === null);
  check('a data file is never accepted as a notification', base.g.checkMessage(JSON.stringify(dsample())) === null);
}

console.log('\ndata files: doPost');
{
  const s = sandbox(CONF);
  const body = JSON.stringify(dsample());
  const r = s.g.doPost({ postData: { contents: body } });
  const reply = JSON.parse(r.text);
  check('reply: JSON {"ok":true,"type":"data_file","file":...}, MIME application/json',
        r.mime === 'application/json' && reply.ok === true && reply.type === 'data_file' &&
        /^test_participant_\*{5}_v5c_180_2026-12-08T14-32-05_[0-9a-f]{6}\.csv\.asc$/.test(reply.file), r.text);
  check('Drive: one folder "dpdr encrypted backups" created by the script, BACKUP_FOLDER_ID stored',
        Object.keys(s.drive.folders).length === 1 && s.drive.folders.FOLDER1.name === 'dpdr encrypted backups' &&
        s.drive.folders.FOLDER1.mimeType === 'application/vnd.google-apps.folder' && s.store.BACKUP_FOLDER_ID === 'FOLDER1',
        JSON.stringify([s.drive.folders, s.store]));
  check('Drive: the file saved in that folder, named as the reply, content = the armored message exactly',
        s.drive.files.length === 1 && s.drive.files[0].parents[0] === 'FOLDER1' && s.drive.files[0].name === reply.file &&
        s.drive.files[0].content === dsample().ciphertext && s.drive.files[0].mimeType === 'application/pgp-encrypted',
        JSON.stringify(s.drive.files));
  check('Drive: every request carries the script\'s own OAuth token, through the Drive API only',
        s.drive.requests.every((q) => q.auth === 'Bearer TOKEN123' && /^https:\/\/www\.googleapis\.com\/(upload\/)?drive\/v3\//.test(q.url)),
        JSON.stringify(s.drive.requests));
  check('email: to NOTIFY_EMAIL, subject "[TEST] Backup file received: test / participant / slot 7 (responses)", the file attached',
        s.mails.length === 1 && s.mails[0].to === 'someone@example.com' &&
        s.mails[0].subject === '[TEST] Backup file received: test / participant / slot 7 (responses)' &&
        s.mails[0].attachments.length === 1 && s.mails[0].attachments[0].name === reply.file &&
        s.mails[0].attachments[0].data === dsample().ciphertext && /gpg --output/.test(s.mails[0].body), JSON.stringify(s.mails[0]).slice(0, 400));
  check('sheet "backups": header then one row (kind, phase, group, slot, file, id, size, email "sent"); nothing in "log"',
        s.backups.length === 2 && s.backups[0][0] === 'received_jst' && s.backups[1][1] === 'responses' &&
        s.backups[1][8] === reply.file && s.backups[1][9] === 'FILE1' && s.backups[1][11] === 'sent' && s.rows.length === 0,
        JSON.stringify(s.backups));
  s.g.doPost({ postData: { contents: body } });
  check('a second file: the same folder is reused (checked, not created again), a new random suffix',
        Object.keys(s.drive.folders).length === 1 && s.drive.files.length === 2 && s.drive.files[1].name !== s.drive.files[0].name &&
        s.drive.files[1].parents[0] === 'FOLDER1');
  s.drive.folders.FOLDER1.trashed = true;
  s.g.doPost({ postData: { contents: body } });
  check('the folder in the bin: a new folder is created and used', s.store.BACKUP_FOLDER_ID === 'FOLDER2' && s.drive.files[2].parents[0] === 'FOLDER2');
  const bad = s.g.doPost({ postData: { contents: JSON.stringify(Object.assign(dsample(), { ciphertext: 'a,b\n1,2' })) } });
  check('an invalid data file: {"ok":false,"error":"ignored"}, nothing saved or sent',
        JSON.parse(bad.text).ok === false && JSON.parse(bad.text).error === 'ignored' && s.drive.files.length === 3 && s.mails.length === 3);
  const u = sandbox({});
  const nc = JSON.parse(u.g.doPost({ postData: { contents: body } }).text);
  check('not configured: {"ok":false,"error":"not configured"}', nc.ok === false && nc.error === 'not configured' && !u.drive.files.length);
  const f = sandbox(CONF); f.drive.fail = true;
  const fr = JSON.parse(f.g.doPost({ postData: { contents: body } }).text);
  check('a Drive error: {"ok":false} (the participant then gets the encrypted download), no email, no row',
        fr.ok === false && /Drive API 500/.test(fr.error) && !f.mails.length && !f.backups.length, JSON.stringify(fr));
}

console.log('\ndata files: caps');
{
  const s = sandbox(Object.assign({ BACKUP_EMAIL_CAP: '2', BACKUP_SAVE_CAP: '4', DAILY_CAP: '1' }, CONF));
  const body = JSON.stringify(dsample());
  const replies = [];
  for (let i = 0; i < 5; i++) replies.push(JSON.parse(s.g.doPost({ postData: { contents: body } }).text));
  check('BACKUP_EMAIL_CAP 2: four files saved, two emails, then "skipped (daily cap)" in the backups sheet',
        s.drive.files.length === 4 && s.mails.length === 2 && s.backups[3][11] === 'skipped (daily cap)' &&
        s.backups[4][11] === 'skipped (daily cap)', JSON.stringify(s.backups.map((r) => r[11])));
  check('BACKUP_SAVE_CAP 4: the fifth file is refused ({"ok":false,"error":"daily limit"}), nothing saved',
        replies.slice(0, 4).every((r) => r.ok) && replies[4].ok === false && replies[4].error === 'daily limit' && s.drive.files.length === 4);
  s.g.doPost({ postData: { contents: JSON.stringify(s.g.sampleMessage('saved')) } });
  check('the backup emails do not count towards the notifications\' cap (DAILY_CAP 1: one notification email still sent)',
        s.mails.length === 3 && /^\[TEST\] Saved:/.test(s.mails[2].subject));
  const keys = Object.keys(s.store).filter((k) => /\d{4}-\d\d-\d\d$/.test(k)).sort();
  check('three separate daily counts: notifications, backup emails, Drive saves',
        keys.length === 3 && keys.some((k) => /^EMAILS_/.test(k)) && keys.some((k) => /^BACKUP_EMAILS_/.test(k)) &&
        keys.some((k) => /^SAVES_/.test(k)), JSON.stringify(keys));
  const d = sandbox(CONF);
  check('defaults: 30 backup emails and 200 saves a day', d.g.BACKUP.DEFAULT_EMAIL_CAP === 30 && d.g.BACKUP.DEFAULT_SAVE_CAP === 200);
  d.store['SAVES_2000-01-01'] = '9'; d.store['BACKUP_EMAILS_2000-01-01'] = '9'; d.store['EMAILS_2000-01-01'] = '9';
  d.g.doPost({ postData: { contents: body } });
  check('older days\' backup counts are removed, the notification count of that day only by a notification',
        !('SAVES_2000-01-01' in d.store) && !('BACKUP_EMAILS_2000-01-01' in d.store) && ('EMAILS_2000-01-01' in d.store), JSON.stringify(d.store));
}

console.log('\nfile names: old and new (save time, partial)');
{
  const N = 'pilot_control_*****_v5c_180_2026-12-21T15-25-12';
  const nm = (name) => { const m = sample('saved'); m.phase = 'pilot'; m.group = 'control'; m.is_test = true;
                         m.data_filename_masked = name; return ok(m); };
  check('notification: the old names are still accepted (plain, _resumed<n>)', nm(N + '.csv') && nm(N + '_resumed3.csv'));
  check('notification: the new name with _saved<save time> is accepted', nm(N + '_saved2026-12-22T13-02-51.csv'));
  check('notification: _saved and _resumed together, or a malformed save time, are refused',
        !nm(N + '_saved2026-12-22T13-02-51_resumed1.csv') && !nm(N + '_saved2026-12-22.csv') && !nm(N + '_saved.csv'));
  const df = (name) => { const d = dsample(); d.phase = 'pilot'; d.group = 'control';
                         d.data_filename_masked = name; return base.g.checkDataFile(JSON.stringify(d)); };
  check('data file: old and new responses names accepted, kind "responses"',
        (df(N + '.csv') || {}).kind === 'responses' && (df(N + '_saved2026-12-22T13-02-51.csv') || {}).kind === 'responses');
  check('data file: a partial file (_partial<time>) accepted, kind "partial"',
        (df(N + '_partial2026-12-23T09-00-00.csv') || {}).kind === 'partial');
  check('data file: the contact file, old and new (_saved<upload time>), kind "contact"',
        (df('pilot_control_contact_*****_2026-12-21T15-25-12.csv') || {}).kind === 'contact' &&
        (df('pilot_control_contact_*****_2026-12-21T15-25-12_saved2026-12-21T15-26-30.csv') || {}).kind === 'contact');
  check('data file: a contact name with _resumed or _partial is refused',
        df('pilot_control_contact_*****_2026-12-21T15-25-12_resumed1.csv') === null &&
        df('pilot_control_contact_*****_2026-12-21T15-25-12_partial2026-12-23T09-00-00.csv') === null);
  const s = sandbox(CONF);
  const d = dsample(); d.data_filename_masked = 'test_participant_*****_v5c_180_2026-12-08T14-32-05_partial2026-12-23T09-00-00.csv';
  const r = JSON.parse(s.g.doPost({ postData: { contents: JSON.stringify(d) } }).text);
  check('a partial backup: saved, emailed as "[TEST] Backup file received (PARTIAL): test / participant / slot 7 (partial)", the body says why',
        r.ok === true && s.mails.length === 1 &&
        s.mails[0].subject === '[TEST] Backup file received (PARTIAL): test / participant / slot 7 (partial)' &&
        /PARTIAL: an unfinished session/.test(s.mails[0].body) && s.backups[1][1] === 'partial' &&
        /_partial2026-12-23T09-00-00_[A-Za-z0-9]{6}\.csv\.asc$/.test(s.drive.files[0].name),
        JSON.stringify([s.mails[0] && s.mails[0].subject, s.backups[1], s.drive.files[0] && s.drive.files[0].name]));
}

console.log('\ndata files: editor helpers');
{
  const s = sandbox(CONF);
  const link = s.g.setupBackupFolder();
  check('setupBackupFolder(): creates the folder, stores its ID, returns its link; run again, the same folder',
        link === 'https://drive.google.com/drive/folders/FOLDER1' && s.store.BACKUP_FOLDER_ID === 'FOLDER1' &&
        s.g.setupBackupFolder() === link && Object.keys(s.drive.folders).length === 1);
  const t = s.g.testBackup();
  check('testBackup(): ok, one file, one [TEST] email, one row', t.ok === true && s.drive.files.length === 1 &&
        s.mails.length === 1 && /^\[TEST\] Backup file received:/.test(s.mails[0].subject) && s.backups.length === 2);
}
{
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, 'appsscript.json'), 'utf8'));
  check('appsscript.json: exactly the four scopes (spreadsheets, send mail, drive.file, external request), no full Drive',
        JSON.stringify(m.oauthScopes.slice().sort()) === JSON.stringify([
          'https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/script.external_request',
          'https://www.googleapis.com/auth/script.send_mail', 'https://www.googleapis.com/auth/spreadsheets']) &&
        !/DriveApp\./.test(SRC), JSON.stringify(m.oauthScopes));
}

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
