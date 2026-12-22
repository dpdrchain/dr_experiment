/* =============================================================================
 * tools/notify/apps_script.gs: save notifications and encrypted backup files
 * for the experiment.
 *
 * A Google Apps Script web app (see tools/notify/README.md for setting it
 * up). It accepts two kinds of message.
 *
 * 1. NOTIFICATIONS. The experiment (src/notify.js) sends ONE short message
 * when a session's responses are saved ('saved'), received by DataPipe for
 * a later Zenodo upload ('received'), not saved by DataPipe ('save_failed',
 * when the encrypted copy is sent instead), or when the session stopped
 * because images could not be shown ('technical_stop'). For each valid
 * message this script:
 *   1. appends one row to the log sheet (the time it arrived, every field,
 *      and whether the email went out), and
 *   2. sends one short email.
 * The message's times are UTC (as in the data files). The email and the
 * sheet show session_start_time and the event's time in Japan time
 * (yyyy-MM-dd HH:mm:ss); the file name's stamp is the same Japan time.
 * The reply is the text 'ok' (nobody reads it: the experiment sends these
 * with sendBeacon).
 *
 * 2. DATA FILES ({ type: 'data_file', ... }, src/save.js, step 2): when
 * DataPipe could not save a session's file, the experiment encrypts it IN
 * THE BROWSER with the researcher's public key and sends it here. For each
 * valid message this script:
 *   1. saves the encrypted file (an armored PGP message, .csv.asc) in a
 *      Google Drive folder this script created itself (setupBackupFolder;
 *      its ID is the Script Property BACKUP_FOLDER_ID), named after the
 *      masked file name plus a short random suffix;
 *   2. emails it to NOTIFY_EMAIL as an attachment, subject "Backup file
 *      received: ..." ("[TEST] " in front for test or dev sessions);
 *   3. adds a row to the sheet 'backups';
 *   4. replies with JSON the experiment reads: {"ok":true,...} only when
 *      the file was saved in Drive. Otherwise {"ok":false,"error":...}, and
 *      the experiment offers the encrypted download instead.
 * The script never sees the data: it cannot decrypt the file.
 *
 * Anything else is ignored: no row, no email.
 *
 * NO PRIVATE VALUES IN THIS FILE. They are Script Properties (Project
 * Settings > Script Properties):
 *   NOTIFY_EMAIL   the address the emails go to (e.g. dpdr.chain@gmail.com)
 *   SHEET_ID       the ID of the log spreadsheet (from its address)
 *   DAILY_CAP      optional: notification emails per day, Japan time
 *                  (default 60); after that, rows are still logged but no
 *                  email is sent, so a flood of fake messages cannot use up
 *                  the account's email quota (about 100 a day).
 *   BACKUP_FOLDER_ID   set by setupBackupFolder() (run it once from the
 *                  editor): the Drive folder it created for the backups.
 *   BACKUP_EMAIL_CAP   optional: backup-file emails per day (default 30),
 *                  counted apart from the notifications; beyond it the file
 *                  is still saved in Drive and logged, without an email.
 *   BACKUP_SAVE_CAP    optional: backup files saved per day (default 200);
 *                  beyond it the reply is not ok and the participant gets
 *                  the encrypted download.
 *
 * PERMISSIONS (appsscript.json, tools/notify/appsscript.json): the
 * spreadsheet, sending email, Drive access ONLY to the files and folders
 * this script created (drive.file), and connecting to Google's Drive API
 * (script.external_request: the files are saved through the Drive API, which
 * honours drive.file; DriveApp would need access to the whole Drive).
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
  EVENTS: { saved: 'saved_at', received: 'received_at', save_failed: 'failed_at',
            technical_stop: 'stopped_at' },
  LABELS: { saved: 'Saved', received: 'Received (Zenodo pending)', save_failed: 'Save failed',
            technical_stop: 'Technical stop' },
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
  DEFAULT_CAP: 60,
  MAX_BODY: 4000,
};

var BACKUP = {
  FIELDS: ['type', 'data_filename_masked', 'phase', 'group', 'slot', 'is_test', 'is_dev',
           'ciphertext'],
  SHEET_NAME: 'backups',
  HEADER: ['received_jst', 'kind', 'phase', 'group', 'slot', 'is_test', 'is_dev',
           'data_filename_masked', 'drive_file', 'drive_file_id', 'size_chars', 'email'],
  FOLDER_NAME: 'dpdr encrypted backups',
  MAX_BODY: 10 * 1024 * 1024,           // 10 MB
  DEFAULT_EMAIL_CAP: 30,
  DEFAULT_SAVE_CAP: 200,
};

var ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
// File names, old and new (both accepted, so the experiment can be updated
// after this script): <session start>, then
//   (old)  nothing, or _resumed<n>
//   (new)  _saved<save time>       every save has its own name
//          _partial<time>          the rows of an old session started again
var FILE_RE = /^(dev_)?(?:(test|pilot|main)_)?(participant|control)_\*{5}_[A-Za-z0-9_]{1,40}_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(_resumed\d{1,3}|_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d|_partial\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d)?\.csv$/;
var PARTIAL_RE = /_partial\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/;
// The contact file's masked name: <dev_><phase_><group>_contact_*****_<stamp>.csv
var CONTACT_RE = /^(dev_)?(?:(test|pilot|main)_)?(participant|control)_contact_\*{5}_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d)?\.csv$/;
// One armored PGP message and nothing else.
var PGP_RE = /^-----BEGIN PGP MESSAGE-----\r?\n(?:[A-Za-z0-9-]+: [^\r\n]*\r?\n)*\r?\n[A-Za-z0-9+\/=\r\n]+\r?\n-----END PGP MESSAGE-----\r?\n?$/;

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
    lines.push('', 'DataPipe could not save the file. The experiment now sends it ENCRYPTED ' +
               'to this script ("Backup file received" email); if that fails too, the ' +
               'participant is asked to download the encrypted file and email it.');
  }
  if (m.event === 'technical_stop') {
    lines.push('', 'The session stopped because the images of several trials could not be ' +
               'shown. The data so far are being saved (ended_early = true). There was NO ' +
               'return to SONA: grant credit by hand if appropriate.');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// The web app. A message with "type": "data_file" is a backup file (JSON
// reply); anything else is treated as a notification (text reply).
// ---------------------------------------------------------------------------
function doPost(e) {
  var text = (e && e.postData && typeof e.postData.contents === 'string') ? e.postData.contents : '';
  if (/^\s*\{\s*"type"\s*:\s*"data_file"/.test(text.slice(0, 200))) {
    var r;
    try { r = handleDataFile(text); } catch (err) {
      r = { ok: false, error: 'error: ' + String((err && err.message) || err).slice(0, 200) };
    }
    return ContentService.createTextOutput(JSON.stringify(r))
                         .setMimeType(ContentService.MimeType.JSON);
  }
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

// Keeps only today's count of one kind (EMAILS_, BACKUP_EMAILS_, SAVES_).
function _forgetOldDays(props, keep) {
  var prefix = keep.replace(/\d{4}-\d\d-\d\d$/, '');
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(prefix) === 0 && k !== keep) props.deleteProperty(k);
  });
}

// ---------------------------------------------------------------------------
// DATA FILES (src/save.js, step 2).
// checkDataFile(text): the parsed message if it has EXACTLY the expected
// fields with allowed values and one armored PGP message, else null.
// ---------------------------------------------------------------------------
function checkDataFile(text) {
  if (typeof text !== 'string' || !text || text.length > BACKUP.MAX_BODY) return null;
  var m;
  try { m = JSON.parse(text); } catch (e) { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  var keys = Object.keys(m);
  if (keys.length !== BACKUP.FIELDS.length) return null;
  for (var i = 0; i < BACKUP.FIELDS.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(m, BACKUP.FIELDS[i])) return null;
  }
  if (m.type !== 'data_file') return null;
  if (typeof m.is_test !== 'boolean' || typeof m.is_dev !== 'boolean') return null;
  if (m.phase === null) {
    if (!m.is_dev) return null;
  } else if (['test', 'pilot', 'main'].indexOf(m.phase) === -1) {
    return null;
  }
  if (['participant', 'control'].indexOf(m.group) === -1) return null;
  if (!(m.slot === null || (typeof m.slot === 'number' && Math.floor(m.slot) === m.slot &&
                             m.slot >= 1 && m.slot <= 100000))) return null;
  var name = m.data_filename_masked;
  if (typeof name !== 'string') return null;
  var f = name.match(FILE_RE) || name.match(CONTACT_RE);
  if (!f) return null;
  if (!!f[1] !== m.is_dev) return null;
  if ((f[2] || null) !== m.phase) return null;
  if (f[3] !== m.group) return null;
  if (typeof m.ciphertext !== 'string' || !PGP_RE.test(m.ciphertext)) return null;
  if (m.ciphertext.indexOf('-----BEGIN PGP MESSAGE-----', 1) !== -1) return null;
  m.kind = CONTACT_RE.test(name) ? 'contact' : (PARTIAL_RE.test(name) ? 'partial' : 'responses');
  return m;
}

function backupSubject(m) {
  var test = (m.is_test || m.is_dev) ? '[TEST] ' : '';
  return test + 'Backup file received' + (m.kind === 'partial' ? ' (PARTIAL)' : '') + ': ' +
         (m.phase || 'dev') + ' / ' + m.group +
         ' / slot ' + (m.slot === null ? '?' : m.slot) + ' (' + m.kind + ')';
}

function backupBody(m, fileName, fileId, now) {
  var why = (m.kind === 'partial')
    ? ['PARTIAL: an unfinished session stored in the participant\'s browser was older than',
       'CONFIG.progress.max_resume_hours, so it was not resumed and a new session started.',
       'These are its rows so far (every row says partial = true), encrypted in the browser.']
    : ['DataPipe could not save this file (or answered that the name already exists), so',
       'the experiment encrypted it in the participant\'s browser and sent it here.'];
  return [backupSubject(m), ''].concat(why).concat([
    'It is attached, and saved in Google Drive (folder "' + BACKUP.FOLDER_NAME + '").', '',
    'received: ' + Utilities.formatDate(now, NOTIFY.TZ, 'yyyy-MM-dd HH:mm:ss') + ' JST',
    'kind: ' + m.kind, 'phase: ' + m.phase, 'group: ' + m.group, 'slot: ' + m.slot,
    'is_test: ' + m.is_test, 'is_dev: ' + m.is_dev,
    'data_filename_masked: ' + m.data_filename_masked,
    'drive file: ' + fileName + ' (id ' + fileId + ')', '',
    'Decrypt it on the lab computer (tools/notify/README.md, "Decrypting a backup file"):',
    '  gpg --output <name>.csv --decrypt "' + fileName + '"',
    'The decrypted file is plaintext: delete it after use.']).join('\n');
}

// The Drive API (drive.file: only what this script created).
function _drive(method, url, payload, contentType) {
  var opts = { method: method, muteHttpExceptions: true,
               headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (payload !== undefined) { opts.payload = payload; opts.contentType = contentType; }
  var r = UrlFetchApp.fetch(url, opts);
  var code = r.getResponseCode();
  var body = r.getContentText();
  if (code < 200 || code >= 300) throw new Error('Drive API ' + code + ': ' + body.slice(0, 200));
  return body ? JSON.parse(body) : {};
}

// The backup folder: created by this script (so drive.file covers it).
function _backupFolderId(props) {
  var id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) {
    try {
      var f = _drive('get', 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) +
                     '?fields=id,trashed');
      if (f && f.id && !f.trashed) return id;
    } catch (e) { /* gone or not ours: make a new one */ }
  }
  var made = _drive('post', 'https://www.googleapis.com/drive/v3/files?fields=id',
                    JSON.stringify({ name: BACKUP.FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
                    'application/json');
  props.setProperty('BACKUP_FOLDER_ID', made.id);
  return made.id;
}

function _saveToDrive(folderId, name, text) {
  var boundary = 'dpdr' + Utilities.getUuid().replace(/-/g, '');
  var meta = JSON.stringify({ name: name, parents: [folderId], mimeType: 'application/pgp-encrypted' });
  var body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
             '\r\n--' + boundary + '\r\nContent-Type: application/pgp-encrypted\r\n\r\n' + text +
             '\r\n--' + boundary + '--';
  return _drive('post', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
                body, 'multipart/related; boundary=' + boundary);
}

function _cap(props, key, def) {
  var v = parseInt(props.getProperty(key), 10);
  return (v >= 0) ? v : def;
}

// The whole path for one data file; returns the JSON reply object.
function handleDataFile(text) {
  var m = checkDataFile(text);
  if (!m) return { ok: false, error: 'ignored' };
  var props = PropertiesService.getScriptProperties();
  var to = props.getProperty('NOTIFY_EMAIL');
  var sheetId = props.getProperty('SHEET_ID');
  if (!to || !sheetId) return { ok: false, error: 'not configured' };

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var now = new Date();
    var day = Utilities.formatDate(now, NOTIFY.TZ, 'yyyy-MM-dd');
    var saveKey = 'SAVES_' + day, mailKey = 'BACKUP_EMAILS_' + day;
    var saves = parseInt(props.getProperty(saveKey), 10) || 0;
    if (saves >= _cap(props, 'BACKUP_SAVE_CAP', BACKUP.DEFAULT_SAVE_CAP)) {
      return { ok: false, error: 'daily limit' };
    }
    // 1. Drive.
    var suffix = Utilities.getUuid().replace(/-/g, '').slice(0, 6);
    var fileName = m.data_filename_masked.replace(/\.csv$/, '') + '_' + suffix + '.csv.asc';
    var folderId = _backupFolderId(props);
    var file = _saveToDrive(folderId, fileName, m.ciphertext);
    props.setProperty(saveKey, String(saves + 1));
    _forgetOldDays(props, saveKey);
    // 2. The email, within its own cap.
    var mails = parseInt(props.getProperty(mailKey), 10) || 0;
    var emailed;
    if (mails >= _cap(props, 'BACKUP_EMAIL_CAP', BACKUP.DEFAULT_EMAIL_CAP)) {
      emailed = 'skipped (daily cap)';
    } else {
      try {
        MailApp.sendEmail({ to: to, subject: backupSubject(m), body: backupBody(m, fileName, file.id, now),
                            attachments: [Utilities.newBlob(m.ciphertext, 'application/pgp-encrypted', fileName)] });
        emailed = 'sent';
        props.setProperty(mailKey, String(mails + 1));
        _forgetOldDays(props, mailKey);
      } catch (err) {
        emailed = 'error: ' + String((err && err.message) || err).slice(0, 200);
      }
    }
    // 3. The row.
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheetByName(BACKUP.SHEET_NAME) || ss.insertSheet(BACKUP.SHEET_NAME);
    if (sheet.getLastRow() === 0) sheet.appendRow(BACKUP.HEADER);
    sheet.appendRow([Utilities.formatDate(now, NOTIFY.TZ, 'yyyy-MM-dd HH:mm:ss'), m.kind,
                     m.phase === null ? '' : m.phase, m.group, m.slot === null ? '' : m.slot,
                     m.is_test, m.is_dev, m.data_filename_masked, fileName, file.id,
                     m.ciphertext.length, emailed]);
    return { ok: true, type: 'data_file', file: fileName, email: emailed };
  } finally {
    lock.releaseLock();
  }
}

// Run ONCE from the editor: creates the backup folder in your Drive (the
// script can only use files and folders it created itself) and stores its
// ID in the Script Properties. Prints the folder's link.
function setupBackupFolder() {
  var props = PropertiesService.getScriptProperties();
  var id = _backupFolderId(props);
  var link = 'https://drive.google.com/drive/folders/' + id;
  Logger.log('Backup folder: ' + link + ' (BACKUP_FOLDER_ID = ' + id + ')');
  return link;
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

// A [TEST] sample backup file (a placeholder PGP block: it does not
// decrypt) through the whole path: a file in the Drive folder, a row in
// 'backups' and one email with the attachment.
function sampleDataFile() {
  return { type: 'data_file',
           data_filename_masked: 'test_participant_*****_v5c_180_2026-12-08T14-32-05.csv',
           phase: 'test', group: 'participant', slot: 7, is_test: true, is_dev: false,
           ciphertext: '-----BEGIN PGP MESSAGE-----\n\nVGhpcyBpcyBvbmx5IGEgdGVzdCwgbm90IGEgcmVhbCBtZXNzYWdlLg==\n' +
                       '-----END PGP MESSAGE-----\n' };
}
function testBackup() {
  var r = handleDataFile(JSON.stringify(sampleDataFile()));
  Logger.log('testBackup: ' + JSON.stringify(r) + ' (expect ok: true, a file in the folder "' +
             BACKUP.FOLDER_NAME + '", a row in the "backups" sheet and one email ' +
             '"[TEST] Backup file received: test / participant / slot 7 (responses)")');
  return r;
}

// One [TEST] sample message through the whole path: a row and an email.
function testNotify() {
  var r = handle(JSON.stringify(sampleMessage('saved')));
  Logger.log('testNotify: ' + r + ' (expect "ok": a new row in the "log" sheet and ' +
             'one email "[TEST] Saved: test / participant / slot 7")');
  return r;
}
