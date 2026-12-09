/* =============================================================================
 * tools/notify/apps_script.gs — save notifications for the experiment.
 *
 * A Google Apps Script web app (see tools/notify/README.md for setting it
 * up). The experiment (src/notify.js) sends it ONE short message when a
 * session's responses are saved ('saved'), received by DataPipe for a later
 * Zenodo upload ('received'), or not saved ('save_failed'). For each valid
 * message this script:
 *   1. appends one row to the log sheet (the time it arrived, every field,
 *      and whether the email went out), and
 *   2. sends one short email.
 * The message's times are UTC (as in the data files). The email and the
 * sheet show session_start_time and the event's time in Japan time
 * (yyyy-MM-dd HH:mm:ss); the file name's stamp is the same Japan time.
 * Anything else is ignored: no row, no email.
 *
 * NO PRIVATE VALUES IN THIS FILE. They are Script Properties (Project
 * Settings > Script Properties):
 *   NOTIFY_EMAIL   the address the emails go to (e.g. dpdr.chain@gmail.com)
 *   SHEET_ID       the ID of the log spreadsheet (from its address)
 *   DAILY_CAP      optional: emails per day, Japan time (default 80); after
 *                  that, rows are still logged but no email is sent, so a
 *                  flood of fake messages cannot use up the account's email
 *                  quota.
 *
 * The message carries no personal data (the file name is masked), and
 * anyone who finds the web-app address can post to it: hence the strict
 * check of every field below, and the daily cap.
 *
 * Test functions to run from the Apps Script editor (Run):
 *   testCheck()    checks valid and invalid sample messages, no row, no email
 *   testNotify()   sends a [TEST] sample message through the whole path:
 *                  one row in the sheet and one email
 * tools/notify/test_apps_script.js runs this file in Node, with Google's
 * services replaced by stand-ins.
 * ========================================================================== */

var NOTIFY = {
  EVENTS: { saved: 'saved_at', received: 'received_at', save_failed: 'failed_at' },
  LABELS: { saved: 'Saved', received: 'Received (Zenodo pending)', save_failed: 'Save failed' },
  // The fields in order; TIME is saved_at, received_at or failed_at.
  FIELDS: ['event', 'phase', 'group', 'slot', 'slot_source', 'experiment_version',
           'stimulus_set', 'is_test', 'is_dev', 'session_start_time', 'TIME',
           'session_duration_s', 'data_filename_masked'],
  SHEET_NAME: 'log',
  HEADER: ['received_jst', 'event', 'phase', 'group', 'slot', 'slot_source',
           'experiment_version', 'stimulus_set', 'is_test', 'is_dev',
           'session_start_jst', 'event_time_jst', 'session_duration_s',
           'data_filename_masked', 'email'],
  // Header cells written by the first version (UTC values), renamed in
  // place the next time a row is added: { column number: [old, new] }.
  OLD_HEADER: { 11: ['session_start_time', 'session_start_jst'],
                12: ['event_time', 'event_time_jst'] },
  TZ: 'Asia/Tokyo',
  DEFAULT_CAP: 80,
  MAX_BODY: 4000,
};

var ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
var FILE_RE = /^(dev_)?(?:(test|pilot|main)_)?(participant|control)_\*{5}_[A-Za-z0-9_]{1,40}_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(_resumed\d{1,3})?\.csv$/;

// ---------------------------------------------------------------------------
// checkMessage(text): the parsed message if it has EXACTLY the expected
// fields with allowed values, else null.
// ---------------------------------------------------------------------------
function checkMessage(text) {
  if (typeof text !== 'string' || !text || text.length > NOTIFY.MAX_BODY) return null;
  var m;
  try { m = JSON.parse(text); } catch (e) { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (!Object.prototype.hasOwnProperty.call(NOTIFY.EVENTS, m.event)) return null;
  var timeKey = NOTIFY.EVENTS[m.event];
  var want = NOTIFY.FIELDS.map(function (f) { return f === 'TIME' ? timeKey : f; });
  var keys = Object.keys(m);
  if (keys.length !== want.length) return null;
  for (var i = 0; i < want.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(m, want[i])) return null;
  }
  var isInt = function (v, lo, hi) {
    return typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi;
  };
  var isTime = function (v) {
    return typeof v === 'string' && ISO_RE.test(v) && !isNaN(new Date(v).getTime());
  };
  if (typeof m.is_test !== 'boolean' || typeof m.is_dev !== 'boolean') return null;
  // phase: null only on dev.html without a link code.
  if (m.phase === null) {
    if (!m.is_dev) return null;
  } else if (['test', 'pilot', 'main'].indexOf(m.phase) === -1) {
    return null;
  }
  if (['participant', 'control'].indexOf(m.group) === -1) return null;
  if (!isInt(m.slot, 1, 100000)) return null;
  if (['code', 'datapipe', 'url'].indexOf(m.slot_source) === -1) return null;
  if (typeof m.experiment_version !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(m.experiment_version)) return null;
  if (typeof m.stimulus_set !== 'string' || !/^[A-Za-z0-9_]{1,40}$/.test(m.stimulus_set)) return null;
  if (!isTime(m.session_start_time) || !isTime(m[timeKey])) return null;
  if (!isInt(m.session_duration_s, 0, 7 * 24 * 3600)) return null;
  // The masked file name: its prefix must agree with the other fields.
  var f = typeof m.data_filename_masked === 'string' && m.data_filename_masked.match(FILE_RE);
  if (!f) return null;
  if (!!f[1] !== m.is_dev) return null;
  if ((f[2] || null) !== m.phase) return null;
  if (f[3] !== m.group) return null;
  return m;
}

// The email's subject and body.
function subjectFor(m) {
  var test = (m.is_test || m.is_dev) ? '[TEST] ' : '';
  return test + NOTIFY.LABELS[m.event] + ': ' + (m.phase || 'dev') + ' / ' + m.group +
         ' / slot ' + m.slot;
}
// A UTC ISO time from the message, in Japan time: 'yyyy-MM-dd HH:mm:ss'.
function toJst(iso) {
  return Utilities.formatDate(new Date(iso), NOTIFY.TZ, 'yyyy-MM-dd HH:mm:ss');
}

function bodyFor(m) {
  var lines = [subjectFor(m), ''];
  var timeKey = NOTIFY.EVENTS[m.event];
  Object.keys(m).forEach(function (k) {
    var v = (k === 'session_start_time' || k === timeKey) ? toJst(m[k]) + ' JST' : m[k];
    lines.push(k + ': ' + v);
  });
  if (m.event === 'received') {
    lines.push('', 'DataPipe received the file and will upload it to Zenodo later: ' +
               'check it on Zenodo.');
  }
  if (m.event === 'save_failed') {
    lines.push('', 'The participant was asked to download the file and email it.');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// The web app.
// ---------------------------------------------------------------------------
function doPost(e) {
  var text = (e && e.postData && typeof e.postData.contents === 'string') ? e.postData.contents : '';
  return ContentService.createTextOutput(handle(text));
}

function doGet() {
  return ContentService.createTextOutput('dpdr notify: POST only');
}

// The whole path for one message; returns the short text response.
function handle(text) {
  var m = checkMessage(text);
  if (!m) return 'ignored';
  var props = PropertiesService.getScriptProperties();
  var to = props.getProperty('NOTIFY_EMAIL');
  var sheetId = props.getProperty('SHEET_ID');
  if (!to || !sheetId) return 'not configured';

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var now = new Date();
    // The email, within the daily cap (Japan time).
    var day = Utilities.formatDate(now, NOTIFY.TZ, 'yyyy-MM-dd');
    var capKey = 'EMAILS_' + day;
    var cap = parseInt(props.getProperty('DAILY_CAP'), 10);
    if (!(cap >= 0)) cap = NOTIFY.DEFAULT_CAP;
    var count = parseInt(props.getProperty(capKey), 10) || 0;
    var emailed;
    if (count >= cap) {
      emailed = 'skipped (daily cap)';
    } else {
      try {
        MailApp.sendEmail({ to: to, subject: subjectFor(m), body: bodyFor(m) });
        emailed = 'sent';
        props.setProperty(capKey, String(count + 1));
        _forgetOldDays(props, capKey);
      } catch (err) {
        emailed = 'error: ' + String((err && err.message) || err).slice(0, 200);
      }
    }
    // The row.
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheetByName(NOTIFY.SHEET_NAME) || ss.insertSheet(NOTIFY.SHEET_NAME);
    if (sheet.getLastRow() === 0) sheet.appendRow(NOTIFY.HEADER);
    else _renameOldHeader(sheet);
    var timeKey = NOTIFY.EVENTS[m.event];
    sheet.appendRow([Utilities.formatDate(now, NOTIFY.TZ, 'yyyy-MM-dd HH:mm:ss'),
                     m.event, m.phase === null ? '' : m.phase, m.group, m.slot,
                     m.slot_source, m.experiment_version, m.stimulus_set, m.is_test,
                     m.is_dev, toJst(m.session_start_time), toJst(m[timeKey]), m.session_duration_s,
                     m.data_filename_masked, emailed]);
    return 'ok';
  } finally {
    lock.releaseLock();
  }
}

// Keeps only today's email count.
// Renames the first version's header cells (UTC columns) to the Japan-time
// names. Only those cells, and only if they still have the old name.
function _renameOldHeader(sheet) {
  Object.keys(NOTIFY.OLD_HEADER).forEach(function (col) {
    var cell = sheet.getRange(1, Number(col));
    if (String(cell.getValue()) === NOTIFY.OLD_HEADER[col][0]) {
      cell.setValue(NOTIFY.OLD_HEADER[col][1]);
    }
  });
}

function _forgetOldDays(props, keep) {
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('EMAILS_') === 0 && k !== keep) props.deleteProperty(k);
  });
}

// ---------------------------------------------------------------------------
// Tests to run from the editor.
// ---------------------------------------------------------------------------
function sampleMessage(event) {
  var ev = event || 'saved';
  var m = {
    event: ev, phase: 'test', group: 'participant', slot: 7, slot_source: 'datapipe',
    experiment_version: '5.0', stimulus_set: 'v5c_180', is_test: true, is_dev: false,
    session_start_time: '2026-12-08T05:32:05.000Z',
  };
  m[NOTIFY.EVENTS[ev]] = '2026-12-08T06:10:44.000Z';
  m.session_duration_s = 2319;
  m.data_filename_masked = 'test_participant_*****_v5c_180_2026-12-08T14-32-05.csv';
  return m;
}

// Valid and invalid samples through checkMessage only: no row, no email.
function testCheck() {
  var ok = sampleMessage('saved');
  var extra = sampleMessage('saved'); extra.name = 'x';
  var missing = sampleMessage('saved'); delete missing.slot;
  var wrong = sampleMessage('saved'); wrong.group = 'other';
  var results = {
    valid: !!checkMessage(JSON.stringify(ok)),
    extra_field_ignored: checkMessage(JSON.stringify(extra)) === null,
    missing_field_ignored: checkMessage(JSON.stringify(missing)) === null,
    wrong_value_ignored: checkMessage(JSON.stringify(wrong)) === null,
    not_json_ignored: checkMessage('hello') === null,
  };
  Logger.log(JSON.stringify(results, null, 1));
  return results;
}

// One [TEST] sample message through the whole path: a row and an email.
function testNotify() {
  var r = handle(JSON.stringify(sampleMessage('saved')));
  Logger.log('testNotify: ' + r + ' (expect "ok": a new row in the "log" sheet and ' +
             'one email "[TEST] Saved: test / participant / slot 7")');
  return r;
}
