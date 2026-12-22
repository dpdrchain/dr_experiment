/* =========================================================================
 * main.js — assembles the timeline and runs it.
 *
 * Before anything: the GROUP and the SLOT must come from the link. On
 * index.html the link carries one code (?code=, plus optionally ?lang=;
 * a SONA study code also ?sona_id=, and its slot comes from DataPipe
 * after the ID screen, step 3a),
 * opened against data/links/codes.json (loader.js, link-code.js); on
 * dev.html ?group= and ?slot= work as before, or a ?code=. Without a valid
 * link the session does not start and nothing is recorded:
 *   - a missing, unknown, malformed or tampered code (or no group, slot or
 *     assignment row): the "invalid link" screen;
 *   - the code could not be checked at all (the public file not loaded, or
 *     no crypto.subtle): the "link could not be checked" screen, so the
 *     two problems can be told apart.
 * Then (index.html) a link that has been completed in this browser shows
 * only the completion message, except a test code.
 *
 * A session, the same for both groups (each step has its own switch in
 * config.js):
 *    1. consent                      phases/consent.js     blocks.consent
 *       "I do not agree" ends the session here, nothing uploaded.
 *    2. full screen + window check   calibration/screen-check.js
 *       a window too small for the trial layout STOPS the session here,
 *       before the ID screen, so nothing is uploaded.
 *       On Pavlovia the Pavlovia session is opened only after this step.
 *    3. participant ID (+ optional name/email)
 *   3a. SONA study code only: the slot from DataPipe's condition counter
 *       (_buildConditionNode); everything below is built once it is known
 *       -> the background image download (all of preload.json, block 1's
 *          images first) starts after this screen
 *    4. set-up screen, brightness    calibration/setup.js,
 *                                    calibration/brightness-confirmation.js
 *    5. gamma matching               calibration/gamma.js
 *    6. episode selection            phases/episodes.js    blocks.episodes
 *    7. block 1                      phases/pairs.js (+ the reinstatement
 *                                    screen from phases/episodes.js)
 *    8. rest, 1 minute               phases/rest.js        blocks.rest
 *    9. block 2                      as block 1
 *   10. word ratings                 phases/words.js       blocks.words
 *   11. CDS items (4, trait format)  phases/cds.js         blocks.cds
 *   12. save  (DataPipe / Pavlovia / local download), by Platform.name()
 *   13. completion screen, showing whether the upload succeeded; a SONA
 *       session returns to SONA from there, only after a confirmed save
 *       (or, after a failed one, once the file has been downloaded)
 *
 * Each block: preload gate, reinstatement, practice (3 trials with
 * feedback), 200 main trials with breaks after 40, 80, 120 and 160.
 * blocks.positions ([1, 2]) says which blocks run; dev.html may run one.
 *
 * Session-level stamps on every row: experiment, group, slot and the
 * assignment row, interview_date, display, consent_given, participant_id /
 * is_test, the episode answers, block and rest times, catch failures per
 * block, the target word ratings, the closing stamps.
 * ========================================================================= */

/* global CONFIG, ParticipantID, Record, PairsPhase, WordsPhase, RestPhase,
          ConsentPhase, EpisodesPhase, CdsPhase,
          ScreenCheck, BrightnessConfirmation, GammaCalibration,
          Loader, Validate, DevMenu, Platform, TEXT_EN, TEXT_JA,
          initJsPsych, jsPsychHtmlKeyboardResponse, jsPsychSurveyText,
          jsPsychCallFunction, jsPsychFullscreen, jsPsychPreload,
          jsPsychHtmlButtonResponse, jsPsychSurveyLikert, jsPsychSurveyHtmlForm,
          jsPsychPipe, jsPsychPavlovia, Notify, SaveFlow, PageLanguage */

// NOTE: there is deliberately no on_finish here. The completion screen
// waits for the participant to close the page, so the timeline never
// finishes and an on_finish would never run. Local-mode saving is done by
// an explicit node in _buildSaveNodes() instead.
// The hooks save progress in the browser after every screen and trial and
// number the rows across segments (progress.js).
// The full-screen guard flags rows shown while the page was out of full
// screen (fullscreen-guard.js), before progress.js stores them.
var jsPsych = initJsPsych({
  on_trial_start: function (trial) {
    FullscreenGuard.onTrialStart(trial);
    Progress.onTrialStart(trial);
  },
  on_data_update: function (data) {
    FullscreenGuard.onDataUpdate(data);
    Progress.onDataUpdate(data);
  },
});

// Pavlovia's upload (the DataPipe saving is in save.js, SAVE_RESULT below).
// status: 'pavlovia' — Pavlovia confirmed the upload (experiment RUNNING)
//         'pilot'    — Pavlovia pilot run: the CSV was downloaded to this
//                      computer instead, nothing is stored on Pavlovia
//         'failed'   — then save.js steps 2 and 3
var UPLOAD_RESULT = { attempted: false, success: null, status: null, detail: '' };

// What Pavlovia said when the session was opened.
//   status  the experiment's status ('RUNNING', 'PILOTING', ...)
//   pilot   true for a pilot run (?__pilotToken= in the link, or the
//           experiment not RUNNING): the plugin then downloads the CSV
//           instead of storing it on Pavlovia.
var PAVLOVIA = { opened: false, status: null, pilot: null, error: '' };

function _describe(x) {
  if (x instanceof Error) return x.name + ': ' + x.message;
  try { return JSON.stringify(x); } catch (e) { return String(x); }
}

// ---------------------------------------------------------------------------
// Pavlovia init node: opens the Pavlovia session (and the "leave this
// page?" warning). Placed AFTER consent and the window check, so a
// participant who declines or is stopped there never opens a session.
// If it fails, the session carries on and the save step reports the
// failure, so the participant can still download their responses.
// ---------------------------------------------------------------------------
function _buildPavloviaInit() {
  if (Platform.name() !== 'pavlovia') return [];
  return [{
    type: jsPsychPavlovia,
    command: 'init',
    setPavloviaInfo: function (info) {
      var session = (info && info.session) || {};
      PAVLOVIA.opened = true;
      PAVLOVIA.status = session.status || null;
      PAVLOVIA.pilot  = Platform.isPavloviaPilotLink() ||
                        PAVLOVIA.status !== 'RUNNING';
      console.log('[Pavlovia] Session opened (status ' + PAVLOVIA.status +
                  (PAVLOVIA.pilot ? ', PILOT: the CSV will be downloaded, ' +
                                    'not stored on Pavlovia' : '') + ').', info);
    },
    errorCallback: function (error) {
      PAVLOVIA.error = _describe(error);
      console.error('[Pavlovia] Could not open a session:', error);
    },
    data: { block: 'pavlovia_init' },
  }];
}

// ---------------------------------------------------------------------------
// A study code's slot (SONA): DataPipe's condition assignment.
//
// After consent and the ID screen (never on page load), the session asks
// its RESPONSES experiment for a condition (Platform.conditionId(): the
// pilot or main experiment of its phase and group; the test responses
// experiment for a test study code or dev.html). DataPipe's counter answers 0 to n - 1 and moves on, so
// slot = ((condition - offset) mod n) + 1, with the experiment's counter
// offset (CONFIG.datapipe.slot_offsets, Platform.slotOffset(); 0 for the
// test experiment), and slot n uses row ((n - 1) mod 64) + 1 of the
// group's table.
//
// The request is the DataPipe plugin's own, jsPsychPipe.getCondition
// (@jspsych-contrib/plugin-pipe 0.4.0, loaded by platform.js). In 0.4.0 it
// does not throw on failure: a network error comes back as the Error
// object, and a refusal (e.g. condition assignment off) as undefined. So
// only a whole number from 0 to conditions - 1 is accepted; anything
// else, a thrown error, or no reply within condition_timeout_ms is a
// failure: the "try again" screen, with a button that asks again. Never a
// random or default slot.
//
// On success the slot is set (Loader.setSlot), stamped on every row
// (Record.stampSlot: slot, slot_source 'datapipe', datapipe_condition,
// the assignment row), and onSlot() builds the rest of the session,
// stores the slot with the progress at once and adds the rest to the
// timeline. Rows: block 'condition_request' per request (condition_ok,
// condition_error, condition_experiment, condition_attempt) and
// 'condition_retry' per "try again" screen.
// ---------------------------------------------------------------------------
function _requestCondition(expId) {
  var D = CONFIG.datapipe || {};
  var n = D.conditions;
  var wait = D.condition_timeout_ms || 20000;
  return new Promise(function (resolve, reject) {
    if (typeof jsPsychPipe === 'undefined' || !jsPsychPipe.getCondition) {
      reject(new Error('the DataPipe plugin did not load'));
      return;
    }
    if (!expId || /^\[/.test(expId)) {
      reject(new Error('no DataPipe experiment for the condition request (' + expId + ')'));
      return;
    }
    var finished = false;
    var timer = setTimeout(function () {
      finished = true;
      reject(new Error('no reply from DataPipe within ' + wait + ' ms'));
    }, wait);
    Promise.resolve().then(function () {
      return jsPsychPipe.getCondition(expId);
    }).then(function (c) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      var v = (typeof c === 'string' && /^[0-9]+$/.test(c)) ? parseInt(c, 10) : c;
      if (typeof v === 'number' && Math.floor(v) === v && v >= 0 && v < n) resolve(v);
      else reject(new Error('DataPipe replied ' + _describe(c)));
    }, function (e) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(e);
    });
  });
}

function _buildConditionNode(onSlot) {
  var attempts = 0, failures = 0;
  var request = {
    type: jsPsychCallFunction,
    async: true,
    func: function (done) {
      var C = Loader.text().condition;
      jsPsych.getDisplayElement().innerHTML =
        '<div class="card"><p>' + C.wait + '</p></div>';
      var expId = Platform.conditionId();
      attempts++;
      _requestCondition(expId).then(function (c) {
        var n = (CONFIG.datapipe || {}).conditions;
        var off = Platform.slotOffset();
        var slot = ((((c - off) % n) + n) % n) + 1;
        Loader.setSlot(slot, 'datapipe', c, off);
        if (!Loader.assignment()) {
          throw new Error('no assignment row for slot ' + slot);
        }
        Record.stampSlot(jsPsych);
        console.log('[Condition] DataPipe condition ' + c + ', offset ' + off + ' -> slot ' + slot +
                    ' (row ' + Loader.assignmentRowNumber(slot) + ') from ' + expId + '.');
        onSlot();
        done({ condition_ok: true, condition_error: null,
               condition_experiment: expId, condition_attempt: attempts });
      }).catch(function (e) {
        if (Loader.slot() && !Loader.assignment()) Loader.setSlot(null, null, null);
        failures++;
        var msg = (e && e.message) ? e.message : String(e);
        console.warn('[Condition] request failed (' + failures + '): ' + msg);
        done({ condition_ok: false, condition_error: msg,
               condition_experiment: expId, condition_attempt: attempts });
      });
    },
    data: { block: 'condition_request' },
    // The plugin keeps what done() gave in `value`: as columns instead.
    on_finish: function (data) {
      var v = data.value || {};
      for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) data[k] = v[k];
      data.value = null;
    },
  };
  var retry = {
    timeline: [{
      type: jsPsychHtmlButtonResponse,
      stimulus: function () {
        var C = Loader.text().condition;
        return '<div class="card"><h2>' + C.retry_title + '</h2>' + C.retry_body +
               (failures >= 2 ? C.retry_again.replace(/\{CONTACT\}/g, _contactHTML()) : '') +
               '</div>';
      },
      choices: function () { return [Loader.text().condition.retry_button]; },
      data: { block: 'condition_retry' },
      on_finish: function (data) { data.condition_failures = failures; },
    }],
    conditional_function: function () { return !Loader.slot(); },
  };
  return {
    timeline: [request, retry],
    loop_function: function () { return !Loader.slot(); },
    conditional_function: function () { return !Loader.slot(); },
  };
}

// ---------------------------------------------------------------------------
// Saving (save.js: three steps; participants can never read their own
// data).
//
// 'github'   -> SaveFlow.run: DataPipe (60 s attempts, retried for 90 s), then
//               the encrypted copy to the Apps Script, then an encrypted
//               download
// 'pavlovia' -> Pavlovia finish command; after a failure, steps 2 and 3
// 'local'    -> the plaintext CSV is downloaded (localhost only: nothing is
//               uploaded there, and no participant uses it)
// The outcome is kept in SAVE_RESULT for the completion screen:
//   { route: 'datapipe' | 'apps_script' | 'download' | 'pavlovia' | 'local',
//     status, replies, appsReply, contact, downloads: [{ what, filename, text }] }
// ---------------------------------------------------------------------------
var SAVE_RESULT = null;

// The closing stamps, on every row, before any file is made.
function _closingStamps() {
  // The saving step: the full-screen guard stops here (the experiment
  // leaves full screen itself, and the final screens are exempt), and its
  // totals go on every row.
  FullscreenGuard.stop();
  FullscreenGuard.stamp(jsPsych);
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(function () {});
  }
  Record.stampSessionEnd(jsPsych, {
    viewport_width_end:  window.innerWidth,
    viewport_height_end: window.innerHeight,
    // Whether the separate name/email upload had succeeded by now. null
    // when nothing was given, in local mode, or if it had not returned yet.
    contact_saved:       ParticipantID.contactSaved(),
    // The name the response file is saved under (with _resumed<n> when
    // the session was resumed at this saving step).
    data_filename:       Record.dataFilename(ParticipantID.get()),
  });
}

// Puts a screen up during the saving.
function _showIn(el) {
  return function (html) { if (el) el.innerHTML = html; };
}

// The saving for the platform. -> Promise of SAVE_RESULT. (Pavlovia's own
// upload is a timeline node: see _buildSaveNodes; here only for a
// technical stop, which goes straight to steps 2 and 3.)
function _saveNow(show) {
  var platform = Platform.name();
  if (platform === 'local') {
    jsPsych.data.addProperties({ save_route: 'local' });
    var filename = Record.dataFilename(ParticipantID.get());
    jsPsych.data.get().localSave('csv', filename);
    if (CONFIG.debug) console.log('[Data] local CSV saved: ' + filename);
    return Promise.resolve({ route: 'local', downloads: [], replies: [] });
  }
  if (platform === 'pavlovia') {
    show(Loader.text().end.saving_retry);
    return SaveFlow.fromStep2(jsPsych, { replies: ['technical stop: no Pavlovia upload outside the task'] });
  }
  return SaveFlow.run(jsPsych, show);
}

// Who completed: for the completion records (progress.js). A test code and
// a SONA test account write none (reopening the link starts a NEW session),
// a superuser ID no ID record.
function _who() {
  return { linkId: Loader.completionKey(), linkPhase: Loader.linkPhase(),
           test: Loader.linkPhase() === 'test' || Loader.isTestSona(),
           pid: ParticipantID.get(), superuser: ParticipantID.isSuperuser() };
}

// The saving's result is in. Confirmed saved, with nothing left to
// download: the stored progress is deleted and the completion recorded NOW,
// before the end screen and the return to SONA, so a saved session is
// never resumed. Otherwise (the encrypted download) the stored progress
// stays until every file has been downloaded: a reload saves again (all
// three steps, under a new file name).
function _afterSave(r, outcome) {
  if (!_saveFailed(r)) Progress.complete(_who(), outcome || 'saved');
}

function _buildSaveNodes() {
  var nodes = [{ type: jsPsychCallFunction, func: _closingStamps }];
  var platform = Platform.name();

  if (platform !== 'pavlovia') {
    nodes.push({
      type: jsPsychCallFunction,
      async: true,
      func: function (done) {
        _saveNow(_showIn(jsPsych.getDisplayElement())).then(function (r) {
          SAVE_RESULT = r;
          _afterSave(r);
          done();
        }, function (e) {
          console.error('[Save] unexpected error', e);
          SAVE_RESULT = { route: 'download', downloads: [], replies: [], error: String(e) };
          done();
        });
      },
      data: { block: 'save' },
    });
    return nodes;
  }

  // Pavlovia: its own upload first (save_route 'pavlovia' set before).
  nodes.push({
    type: jsPsychCallFunction,
    func: function () { jsPsych.data.addProperties({ save_route: 'pavlovia' }); },
  });
  nodes.push({
    type: jsPsychPavlovia,
    command: 'finish',
    // Pavlovia builds the file name itself (jspsych-7-pavlovia-2021.12.js,
    // left unchanged):
    //   <project name>_<participantId>_SESSION_<YYYY-MM-DD_HHhMM.SS.mmm>.csv
    // with the participant's LOCAL time. participantId is our name without
    // .csv: <group>_<participant_id>_v5c_180_<Japan-time stamp>, so the
    // group comes second, after Pavlovia's project name.
    participantId: function () {
      return Record.dataFilename(ParticipantID.get()).replace(/\.csv$/, '');
    },
    dataFilter: function (data) { return data; },
    // The plugin shows its own English "Please wait..." while uploading.
    // Replace it with the same saving screen as on GitHub, in the
    // participant's language. (The plugin writes its message as soon as
    // the upload starts; this runs straight after.)
    on_start: function () {
      setTimeout(function () {
        if (document.getElementById('pavlovia-data-upload')) {
          jsPsych.getDisplayElement().innerHTML = Loader.text().end.saving;
        }
      }, 0);
    },
    completedCallback: function () {
      UPLOAD_RESULT.attempted = true;
      UPLOAD_RESULT.success   = true;
      UPLOAD_RESULT.status    = PAVLOVIA.pilot ? 'pilot' : 'pavlovia';
      // The notification (not in pilot mode: nothing is stored there).
      if (!PAVLOVIA.pilot) Notify.send('saved');
      console.log(PAVLOVIA.pilot
        ? '[Pavlovia] Pilot run: the CSV was downloaded to this computer, ' +
          'not stored on Pavlovia.'
        : '[Pavlovia] Data uploaded and session closed.');
    },
    // Any failure (no session, upload refused, network): steps 2 and 3.
    errorCallback: function (error) {
      UPLOAD_RESULT.attempted = true;
      UPLOAD_RESULT.success   = false;
      UPLOAD_RESULT.status    = 'failed';
      UPLOAD_RESULT.detail    = _describe(error);
      console.error('[Pavlovia] Saving failed:', error);
    },
  });
  nodes.push({
    type: jsPsychCallFunction,
    async: true,
    func: function (done) {
      if (UPLOAD_RESULT.success) {
        SAVE_RESULT = { route: 'pavlovia', status: UPLOAD_RESULT.status, downloads: [], replies: [] };
        _afterSave(SAVE_RESULT);
        done();
        return;
      }
      _showIn(jsPsych.getDisplayElement())(Loader.text().end.saving_retry);
      SaveFlow.afterPavloviaFailure(jsPsych, UPLOAD_RESULT.detail).then(function (r) {
        SAVE_RESULT = r;
        _afterSave(r);
        done();
      });
    },
    data: { block: 'save' },
  });
  return nodes;
}

// ---------------------------------------------------------------------------
// Completion screen.
//
//   saved     (DataPipe, the Apps Script, Pavlovia; local mode) thanks, and
//             for SONA the return to SONA
//   download  saving fell back to the ENCRYPTED download (save.js, step 3):
//             one button per file (responses, contact details); SONA: the
//             way back appears once every file has been downloaded
//
// In debug mode a box underneath reports the saving. Set CONFIG.debug =
// false before recruiting and participants never see it.
// ---------------------------------------------------------------------------
function _contactHTML() {
  return Loader.contactHTML();
}

// Debug wording for an upload outcome.
function _statusHTML(status) {
  if (status === 'pavlovia') return '<span class="ok">SAVED on Pavlovia &mdash; ' +
                                    'in the project\'s data/ folder</span>';
  if (status === 'pilot')  return '<span class="ok">PILOTING &mdash; file downloaded ' +
                                  'to this computer, not stored on Pavlovia</span>';
  if (status === 'saved')  return '<span class="ok">SAVED &mdash; on Zenodo now</span>';
  if (status === 'queued') return '<span class="ok">RECEIVED by DataPipe &mdash; ' +
                                  'Zenodo upload pending, DataPipe retries automatically. ' +
                                  'Check Zenodo in a few minutes.</span>';
  if (status === 'exists') return '<span class="ok">SAVED (DataPipe: the file already ' +
                                  'existed, from an earlier attempt of this page)</span>';
  if (status === 'apps_script') return '<span class="ok">SENT ENCRYPTED to the Apps Script ' +
                                       '(Google Drive and email)</span>';
  if (status === 'download') return '<span class="fail">NOT SAVED: encrypted download offered</span>';
  if (status === 'failed') return '<span class="fail">FAILED</span>';
  return '<code>not attempted</code> (no name/email given, or still running)';
}

function _esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

// The download part of a screen (step 3): the instructions, one button per
// file, and the text shown once every file has been downloaded.
//   opts.sona  the SONA way back after the downloads
function _downloadHTML(E, files, opts) {
  var two = files.length > 1;
  var html = (two ? E.fail_download_two : E.fail_download);
  if (!files.length) html = E.fail_no_file;
  html = Loader.withContact(html);
  if (files.length) html += E.fail_keep_open;
  files.forEach(function (f, i) {
    html += '<p><button id="' + _downloadId(i) + '" class="calib-btn end-download">' +
            (two ? E.fail_button_n.replace(/\{N\}/g, String(i + 1)) : E.fail_button) +
            '</button></p>';
  });
  if (files.length) {
    html += '<p id="end-download-done" class="hint" style="display:none">' +
            (opts.sona ? (two ? E.fail_done_sona_two : E.fail_done_sona)
                       : (two ? E.fail_done_two : E.fail_done)) +
            '</p>';
  }
  if (opts.sona) {
    html += '<div id="end-sona-after" style="display:none">' +
            (two ? E.sona_after_download_two : E.sona_after_download) +
            '<p><button id="end-sona" class="calib-btn">' + E.sona_button +
            '</button></p>' + _sonaProgressHTML(E) + '</div>';
  }
  return html;
}

// The buttons: end-download (the first file), end-download-2 (the second).
function _downloadId(i) { return i === 0 ? 'end-download' : 'end-download-' + (i + 1); }

// Wires the download buttons; onAll() once every file has been downloaded.
function _wireDownloads(files, onAll) {
  var got = {};
  files.forEach(function (f, i) {
    var btn = document.getElementById(_downloadId(i));
    if (!btn) return;
    btn.addEventListener('click', function () {
      SaveFlow.download(f);
      got[i] = true;
      if (Object.keys(got).length === files.length) {
        var done = document.getElementById('end-download-done');
        if (done) done.style.display = 'block';
        if (onAll) onAll();
      }
    });
  });
}

// The debug box about the saving.
function _saveDebugHTML(r) {
  var platform = Platform.name();
  var html = '<hr><div class="debug-box">';
  html += '<p><b>Debug &mdash; not shown to participants</b></p>';
  html += '<p>Platform: <code>' + platform + '</code> (setting <code>' +
          CONFIG.platform + '</code>), libraries: <code>' + Platform.libraries() + '</code></p>';
  html += '<p>Participant: <code>' + _esc(ParticipantID.get() || 'none') + '</code>' +
          (ParticipantID.isTest() ? ' (test session' + (Loader.isTestSona() ? ': SONA test account' : '') + ')' : '') + '</p>' +
          '<p>Link: <code>' + _esc(Loader.linkId() || 'none (dev.html parameters)') +
          '</code>' + (Loader.linkPhase() ? ', phase <code>' + Loader.linkPhase() +
          '</code>' : '') + ', slot <code>' + Loader.slot() + '</code> from <code>' +
          Loader.slotSource() + '</code>' + (Loader.datapipeCondition() !== null
            ? ' (DataPipe condition ' + Loader.datapipeCondition() + ', offset ' + Loader.slotOffset() + ')' : '') +
          ', DataPipe route <code>' + Platform.route() + '</code></p>' +
          (Loader.isStudy() ? '<p>SONA: sona_id <code>' + _esc(Loader.sonaId()) +
            '</code>, return to <code>' + _esc(_sonaURL() || 'none (no redirect)') +
            '</code></p>' : '');
  r = r || {};
  html += '<p>Responses: save_route <code>' + _esc(r.route) + '</code>: ' +
          _statusHTML(r.route === 'datapipe' ? r.status : (r.route === 'pavlovia' ? r.status : r.route)) + '</p>';
  if (r.replies && r.replies.length) html += '<pre>DataPipe: ' + _esc(r.replies.join('\n')) + '</pre>';
  if (r.appsReply) html += '<pre>Apps Script: ' + _esc(r.appsReply) + '</pre>';
  if (Platform.contactStorage() === 'results_file') {
    html += '<p>Name/email: kept in the response file (contact_storage <code>results_file</code>).</p>';
  } else {
    html += '<p>Contact upload (to ' + Platform.contactDatapipeId() + '): ' +
            _statusHTML(ParticipantID.contactStatus()) + '</p>';
    if (ParticipantID.contactReply()) html += '<pre>' + _esc(ParticipantID.contactReply()) + '</pre>';
  }
  if (platform === 'pavlovia') {
    html += '<p>Pavlovia session: ' + (PAVLOVIA.opened
              ? 'opened, experiment status <code>' + PAVLOVIA.status + '</code>'
              : '<span class="fail">NOT opened</span>') + '</p>';
    if (PAVLOVIA.error) html += '<pre>' + _esc(PAVLOVIA.error) + '</pre>';
    if (UPLOAD_RESULT.detail) html += '<pre>' + _esc(UPLOAD_RESULT.detail) + '</pre>';
  }
  if (r.downloads && r.downloads.length) {
    html += '<p>Encrypted downloads: ' + r.downloads.map(function (f) { return '<code>' + _esc(f.filename) + '</code>'; }).join(', ') + '</p>';
  }
  return html + '</div>';
}

function _saveFailed(r) {
  return !!(r && (r.route === 'download' || (r.downloads && r.downloads.length) ||
                  (r.contact && r.contact.route === 'download')));
}

function _buildCompletionNode() {
  return {
    type: jsPsychHtmlKeyboardResponse,
    choices: 'NO_KEYS',
    stimulus: function () {
      var E = Loader.text().end;
      var r = SAVE_RESULT || { route: null, downloads: [] };
      var failed = _saveFailed(r);
      var sona = !!_sonaURL();
      var html;
      if (failed) {
        var hasResponses = r.downloads.some(function (f) { return f.what === 'responses'; }) ||
                           r.route === 'download';
        html = '<div class="card end-card"><h2>' + (hasResponses ? E.fail_title : E.fail_title_contact) +
               '</h2>' + E.fail_network + _downloadHTML(E, r.downloads, { sona: sona });
      } else {
        // No contact sentence on the thank-you screen.
        html = '<div class="card end-card"><h2>' + E.title + '</h2>' +
               (sona ? E.body_sona : E.body);
        if (sona) {
          html += E.sona_body + '<p><button id="end-sona" class="calib-btn">' +
                  E.sona_button + '</button></p>' + _sonaProgressHTML(E);
        }
      }
      // The saving-status box: in debug mode, and always on the short test
      // link (dev.html, CONFIG.dev.show_save_status), whose runs check that
      // uploading works.
      if (CONFIG.debug || (window.DEV_MODE && CONFIG.dev && CONFIG.dev.show_save_status)) {
        html += _saveDebugHTML(r);
      }
      return html + '</div>';
    },
    on_load: function () {
      // A saved session was completed when the saving ended (_afterSave).
      // After the encrypted download, the stored progress stays (and the
      // "Leave this page?" dialog) until every file has been downloaded;
      // then the completion is recorded ('failed').
      var r = SAVE_RESULT || { downloads: [] };
      var failed = _saveFailed(r);

      // SONA: back to the study's completion URL with the sona_id, ONLY
      // after the responses were saved (DataPipe, or the Apps Script):
      // automatically after redirect_delay_ms, or at once with the button.
      // After the encrypted download, never automatically: the button
      // appears once every file has been downloaded.
      var sona = _sonaURL();
      var go = function () {
        Progress.guard(false);
        window.location.assign(sona);
      };
      var sonaBtn = document.getElementById('end-sona');
      if (sona && sonaBtn) sonaBtn.addEventListener('click', go);
      if (sona && !failed) {
        var delay = (CONFIG.sona && CONFIG.sona.redirect_delay_ms) || 5000;
        setTimeout(go, delay);
      }
      _wireDownloads(r.downloads || [], function () {
        Progress.complete(_who(), 'failed');
        var after = document.getElementById('end-sona-after');
        if (after) after.style.display = 'block';
      });
    },
  };
}

// ---------------------------------------------------------------------------
// The technical stop (pairs.js calls it when main image trials fail:
// CONFIG.technical_stop). The task ends at once (jsPsych.endExperiment, in
// the blank after the failed trial), every row gets ended_early = true and
// end_reason, the data so far are saved through the same three steps, and
// the stop screen asks the participant to contact the researcher. NO return
// to SONA. Remembered with the progress (Progress.stopNow): a reload goes
// straight to the saving and the stop screen, and once it has been shown,
// opening the link again shows the stop text (Progress.complete records
// 'technical_stop', or 'technical_stop_download').
// ---------------------------------------------------------------------------
var STOPPED = null;

function _technicalStop(reason, info) {
  if (STOPPED) return;
  STOPPED = { reason: reason, info: info || null };
  // After the failed trial's row: the blank that follows it is running.
  setTimeout(function () {
    try { jsPsych.endExperiment(''); } catch (e) { console.warn('[Stop] endExperiment', e); }
    _afterStop(reason, info, false);
  }, 0);
}

// The stop text: problem, (saved), contact, as one paragraph.
function _stopText(saved) {
  var S = Loader.text().stop;
  var gap = (Loader.language() === 'ja') ? '' : ' ';
  return '<p>' + S.problem + (saved ? gap + S.saved : '') + gap +
         Loader.withContact(S.contact) + '</p>';
}

function _afterStop(reason, info, fromReload) {
  var el = jsPsych.getDisplayElement();
  var show = _showIn(el);
  jsPsych.data.addProperties({ ended_early: true, end_reason: reason });
  if (info && info.position) Record.stampImageSummary(jsPsych, info.position);
  if (!fromReload) Progress.stopNow(reason);
  Progress.guard(true);
  Notify.send('technical_stop');
  _closingStamps();
  _saveNow(show).then(function (r) { return r; }, function (e) {
    console.error('[Stop] saving failed', e);
    return { route: 'download', downloads: [], replies: [], error: String(e) };
  }).then(function (r) {
    SAVE_RESULT = r;
    var E = Loader.text().end, S = Loader.text().stop;
    var failed = _saveFailed(r);
    // Saved: completed now, before the stop screen. After the encrypted
    // download: once every file has been downloaded.
    _afterSave(r, 'technical_stop');
    var html = '<div class="card end-card stop-card"><h2>' + S.title + '</h2>' +
               _stopText(!failed) + (failed ? _downloadHTML(E, r.downloads, { sona: false, stop: true }) : '');
    if (CONFIG.debug || (window.DEV_MODE && CONFIG.dev && CONFIG.dev.show_save_status)) {
      html += _saveDebugHTML(r);
    }
    show(html + '</div>');
    _wireDownloads(r.downloads || [], function () {
      Progress.complete(_who(), 'technical_stop_download');
    });
  });
}

// The line under the "Return to SONA" button: SONA's progress page
// (CONFIG.sona.progress_url), in a NEW TAB, so this page stays and still
// returns to SONA through the completion URL. For checking afterwards only.
function _sonaProgressHTML(E) {
  var url = CONFIG.sona && CONFIG.sona.progress_url;
  if (!url) return '';
  var a = '<a id="end-sona-progress" href="' + String(url).replace(/"/g, '&quot;') +
          '" target="_blank" rel="noopener noreferrer">' + E.sona_progress_link + '</a>';
  return '<p class="sona-progress">' + E.sona_progress.replace(/\{PROGRESS_LINK\}/g, a) + '</p>';
}

// The SONA completion URL with this session's sona_id, or null (no
// redirect: not a study code, dev.html other than the short SONA test, not
// DataPipe, or a test route with no test URL set). Platform.completionURL
// ends in "survey_code=".
function _sonaURL() {
  var base = Platform.completionURL();
  var id = Loader.sonaId();
  return (base && id) ? base + encodeURIComponent(id) : null;
}

// ---------------------------------------------------------------------------
// The link screens. Nothing is recorded or uploaded.
//   'invalid'    "Invalid link": a missing, unknown, malformed or tampered
//                code (or, on dev.html, no valid group or slot)
//   'unchecked'  "The link could not be checked": the public file could
//                not be loaded, or the browser has no crypto.subtle
// In debug mode a box underneath says why.
// ---------------------------------------------------------------------------
function _runLinkScreen(kind, reason) {
  var L = Loader.text().link;
  var title = (kind === 'unchecked') ? L.unchecked_title : L.invalid_title;
  var body  = Loader.withContact((kind === 'unchecked') ? L.unchecked_body : L.invalid_body);
  console.warn('[Main] link ' + kind + ': ' + reason + ' — session not started.');
  var debug = '';
  if (CONFIG.debug) {
    var f = Loader.codesFile();
    debug = '<hr><div class="debug-box"><p><b>Debug — not shown to participants</b></p>' +
            '<p>' + String(reason).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>' +
            '<p>Link-code file <code>' + f.path + '</code>: ' +
            (f.loaded ? 'loaded, ' + f.count + ' codes' : 'NOT loaded (' + f.error + ')') +
            '</p></div>';
  }
  jsPsych.run([{
    type: jsPsychHtmlKeyboardResponse,
    stimulus: '<div class="card"><h2>' + title + '</h2>' + body + debug + '</div>',
    choices: 'NO_KEYS',
    data: { block: kind === 'unchecked' ? 'link_unchecked' : 'link_invalid' },
  }]);
}

// ---------------------------------------------------------------------------
// This ID has already completed the study in this browser (index.html): the
// completion message and nothing else. Nothing is recorded or uploaded.
// ---------------------------------------------------------------------------
// After a technical stop the stop text instead (no SONA return), with
// "Your answers so far have been saved" only when they were.
function _completedScreen(kind) {
  return {
    type: jsPsychHtmlKeyboardResponse,
    stimulus: function () {
      var rec = (kind === 'id') ? Progress.doneRecord('id', ParticipantID.get())
                                : Progress.doneRecord('link', Loader.completionKey());
      var outcome = (rec && rec.outcome) || '';
      if (/^technical_stop/.test(outcome)) {
        return '<div class="card end-card stop-card"><h2>' + Loader.text().stop.title + '</h2>' +
               _stopText(outcome === 'technical_stop') + '</div>';
      }
      return '<div class="card end-card">' + Loader.text().session.completed + '</div>';
    },
    choices: 'NO_KEYS',
    data: { block: 'already_completed' },
    on_load: function () { Progress.abandon(); },
  };
}

// ---------------------------------------------------------------------------
// The same session is already running in another tab of this browser: this
// tab shows only that. Nothing is recorded or uploaded.
// ---------------------------------------------------------------------------
function _otherTabScreen() {
  var S = Loader.text().session;
  jsPsych.run([{
    type: jsPsychHtmlKeyboardResponse,
    stimulus: '<div class="card"><h2>' + S.other_tab_title + '</h2>' + S.other_tab_body + '</div>',
    choices: 'NO_KEYS',
    data: { block: 'other_tab' },
  }]);
}

// ---------------------------------------------------------------------------
// An old stored session (CONFIG.progress.max_resume_hours).
// ---------------------------------------------------------------------------
function _tooOld(stored) {
  var hours = (CONFIG.progress && CONFIG.progress.max_resume_hours) || 24;
  var last = Progress.lastActive(stored);
  return !!last && (Date.now() - Date.parse(last)) > hours * 3600 * 1000;
}

// Its rows so far go out as an encrypted backup, its name ending in
// _partial<now>.csv (and the rows saying partial = true), and its stored
// slot is kept for the new session. -> { slot, start, lastActive, sent }
function _startAgain(key, stored) {
  var mods = (stored.cp && stored.cp.mods) || {};
  var rec = mods.record || {};
  var part = mods.participant || {};
  var last = Progress.lastActive(stored);
  var start = rec.sessionStart || ((stored.cp && stored.cp.props) || {}).session_start_time || null;
  console.log('[Progress] the stored session (started ' + start + ', last active ' + last +
              ') is older than ' + ((CONFIG.progress && CONFIG.progress.max_resume_hours) || 24) +
              ' h: not resumed; its rows go out as a partial backup, and a new session starts.');
  var rows = Progress.storedRows(key, stored);
  var sent;
  if (!rows.length) {
    sent = Promise.resolve({ ok: true, reply: 'no rows' });
  } else {
    var dc = jsPsych.data.get().filterCustom(function () { return false; });
    rows.forEach(function (r) {
      r.partial = true;
      r.partial_last_active = last;
      r.save_route = 'apps_script';
      dc.push(r);
    });
    sent = SaveFlow.sendPartial(dc.csv(), Record.partialFilename('*****', start));
  }
  return { slot: mods.slot || null, start: start, lastActive: last, sent: sent,
           participant: part.id || null };
}

// ---------------------------------------------------------------------------
// The screen that opens a resumed session. Only Continue is offered.
// ---------------------------------------------------------------------------
function _resumeScreen() {
  return {
    type: jsPsychHtmlButtonResponse,
    stimulus: function () {
      var S = Loader.text().session;
      return '<div class="card"><h2>' + S.resume_title + '</h2>' +
             S.resume_body + S.reload_warning + '</div>';
    },
    choices: function () { return [Loader.text().session.resume_button]; },
    data: { block: 'resume' },
    on_start: function () { Progress.guard(true); },
    on_finish: function (data) { Progress.confirmResume(data); },
  };
}

// The settings dev.html may change, stored with the progress so a dev
// session resumes with the same ones.
function _devConfig() {
  return JSON.parse(JSON.stringify({
    blocks: CONFIG.blocks, calibration: CONFIG.calibration,
    limits: CONFIG.limits || null, platform: CONFIG.platform, dev: CONFIG.dev || null,
  }));
}

// ---------------------------------------------------------------------------
// Start the image download in the BACKGROUND. Does not block: the
// participant carries on with calibration and the episode screens while
// the images arrive. Every image in preload.json (both blocks), block 1's
// first. Each block's preload gate then waits for whatever is still
// missing. A shortened dev run downloads only what its blocks show.
// ---------------------------------------------------------------------------
function _buildBackgroundPreload(positions) {
  return {
    type: jsPsychCallFunction,
    func: function () {
      try {
        var urls = [];
        if (CONFIG.blocks.practice || CONFIG.blocks.main) {
          var L = Loader.limits();
          if (L.max_trials > 0 || L.max_practice > 0) {
            positions.forEach(function (p) {
              urls = urls.concat(Loader.blockImageURLs(Loader.block(p)));
            });
          } else {
            urls = Loader.preloadURLs();
          }
        }
        if (urls.length) jsPsych.pluginAPI.preloadImages(urls);
        if (CONFIG.debug) {
          console.log('[Preload] background download started (' +
                      urls.length + ' images).');
        }
      } catch (e) {
        console.warn('[Preload] background start failed; the gates will ' +
                     'download them instead.', e);
      }
    },
  };
}

// Which block positions run. Always [1, 2] on index.html; dev.html may
// run one alone (validate.js refuses anything else on index.html).
function _positions() {
  if (!window.DEV_MODE) return [1, 2];
  var p = (CONFIG.blocks && CONFIG.blocks.positions) || [1, 2];
  return [1, 2].filter(function (x) { return p.indexOf(x) !== -1; });
}

// ---------------------------------------------------------------------------
// Build and run.
// ---------------------------------------------------------------------------
function runExperiment(opts) {
  var timeline = [];

  // Panels are a fixed size unless scaling is explicitly permitted.
  if (CONFIG.display.allow_scaling) {
    document.body.classList.add('allow-scaling');
  }

  // Arrow keys scroll the page by default. There is nothing to scroll in
  // fullscreen, but suppressing it removes any chance of the screen
  // shifting under the participant mid-trial. Text fields are exempt so
  // the ID entry still behaves normally.
  // (Once per page: runExperiment runs twice, before and after the
  // two-tab check.)
  if (!window.__dpdrKeys) window.__dpdrKeys = true, document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].indexOf(e.key) !== -1) {
      e.preventDefault();
    }
  }, false);

  // No valid link: do not start. The code (index.html, or dev.html with
  // ?code=) first: could not be checked, or invalid. Then the group, the
  // slot and the assignment row.
  var ls = Loader.linkStatus();
  if (ls.status === 'unchecked') { _runLinkScreen('unchecked', ls.reason); return; }
  if (ls.status === 'invalid')   { _runLinkScreen('invalid', ls.reason); return; }
  if (!Loader.group()) {
    _runLinkScreen('invalid', window.DEV_MODE
      ? '?group= is missing or invalid (expected one of ' + CONFIG.groups.join(', ') + ')'
      : 'no group from the link code');
    return;
  }
  if (Loader.isStudy()) {
    // A study code (SONA): no slot yet (DataPipe gives it after the ID
    // screen). It needs a valid sona_id, and DataPipe, so not on Pavlovia.
    // The short SONA test's code works only on dev.html (preset=short).
    if (!window.DEV_MODE && Loader.isShortTestCode()) {
      _runLinkScreen('invalid', 'this study code (' + Loader.linkId() + ') is only for ' +
                                'the short SONA test on dev.html, never on index.html');
      return;
    }
    if (Platform.name() === 'pavlovia') {
      _runLinkScreen('invalid', 'a study code (' + Loader.linkId() + ') needs DataPipe for ' +
                                'its slot; study codes are not used on Pavlovia');
      return;
    }
    if (Loader.sonaProblem()) {
      _runLinkScreen('invalid', Loader.sonaProblem() + ' (' + Loader.linkId() + ')');
      return;
    }
  } else {
    if (!Loader.slot()) {
      _runLinkScreen('invalid', window.DEV_MODE
        ? '?slot= is missing or not a whole number of 1 or more'
        : 'no slot from the link code');
      return;
    }
    if (!Loader.assignment()) {
      _runLinkScreen('invalid', 'no assignment row for group ' + Loader.group() +
                                ', slot ' + Loader.slot());
      return;
    }
  }

  var positions = _positions();
  var lim = Loader.limits();
  var shortened = (lim.max_trials > 0 || lim.max_practice > 0);

  // --- Completion check and resuming (progress.js) -------------------------
  // index.html: a link that has been completed in this browser sees only
  // the completion message, except a test code (testers can run their link
  // again). A study code (SONA, shared by everyone in the study) counts
  // per sona_id: link_id plus sona_id (Loader.completionKey). (A typed ID
  // is checked on the ID screen, the second safeguard.)
  var linkPid = ParticipantID.fromURL();          // dev.html only
  var doneKey = Loader.completionKey();
  if (!window.DEV_MODE && doneKey && Loader.linkPhase() !== 'test' && !Loader.isTestSona() &&
      Progress.isLinkCompleted(doneKey)) {
    console.log('[Progress] link ' + doneKey + ' has already been completed.');
    jsPsych.run([_completedScreen('link')]);
    return;
  }

  // An unfinished session for this link (index.html: keyed to the
  // link_id, plus the sona_id for a study code)? index.html resumes it;
  // dev.html only when its menu says so (opts.resume).
  var key = Progress.sessionKey(linkPid);

  // A session runs in one tab only: if another tab of this browser is
  // running this session, this one shows only "already open in another
  // tab" (nothing recorded). Asked once, then runExperiment again.
  if (!(opts && opts._tabChecked)) {
    Progress.otherTab(key, function (busy) {
      if (busy) {
        console.log('[Progress] this session is already running in another tab.');
        _otherTabScreen();
        return;
      }
      var o = {};
      for (var p in (opts || {})) if (Object.prototype.hasOwnProperty.call(opts, p)) o[p] = opts[p];
      o._tabChecked = true;
      runExperiment(o);
    });
    return;
  }

  var stored = (window.DEV_MODE && !(opts && opts.resume)) ? null : Progress.find(key);

  // An old session (last active more than CONFIG.progress.max_resume_hours
  // ago) is not resumed: its rows so far go out as an encrypted backup
  // marked partial, and a new session starts, keeping a study code's slot.
  var previous = null;
  if (stored && _tooOld(stored)) {
    previous = _startAgain(key, stored);
    stored = null;
  }
  // A study code's slot, once DataPipe has given it: stored at once, so a
  // reload or a resume reuses it and never asks again.
  Progress.register('slot', Loader.slotState, Loader.restoreSlot);
  Progress.register('participant', ParticipantID.state, ParticipantID.restore);
  Progress.register('episodes', EpisodesPhase.state, EpisodesPhase.restore);
  Progress.register('record', Record.state, Record.restore);
  Progress.register('words', WordsPhase.state, WordsPhase.restore);
  Progress.register('fullscreen', FullscreenGuard.state, FullscreenGuard.restore);
  // The image-failure counts of the technical stop.
  Progress.register('pairs', PairsPhase.state, PairsPhase.restore);
  // A browser translation seen before a reload stays recorded.
  Progress.register('page_language', PageLanguage.state, PageLanguage.restore);
  PageLanguage.attach(jsPsych);
  PairsPhase.setStopHandler(_technicalStop);
  // Restores the modules and the rows, before the timeline is built.
  Progress.start(jsPsych, key, stored, window.DEV_MODE ? _devConfig() : null);
  if (previous) {
    // The new session keeps the old one's slot (a study code: no new
    // request to DataPipe's counter) and says which session it replaces.
    if (previous.slot && Loader.isStudy()) {
      Loader.restoreSlot(previous.slot);
      if (Loader.slot()) Record.stampSlot(jsPsych);
    }
    jsPsych.data.addProperties({
      previous_session_start:          previous.start,
      previous_session_last_active:    previous.lastActive,
      previous_session_partial_backup: 'sending',
    });
    previous.sent.then(function (r) {
      jsPsych.data.addProperties({
        previous_session_partial_backup: r.ok ? 'sent' : ('not sent (kept encrypted in this browser, ' +
                                                          'sent at the next saving): ' + String(r.reply).slice(0, 200)),
      });
    });
  } else {
    jsPsych.data.addProperties({ previous_session_start: null, previous_session_last_active: null,
                                 previous_session_partial_backup: null });
  }

  // A session that had stopped (technical stop) and was reloaded before its
  // stop screen: straight to the saving and the stop screen, never back to
  // the task.
  if (Progress.resuming() && Progress.stopped()) {
    console.log('[Progress] this session had stopped (' + Progress.stopped() + '): saving.');
    STOPPED = { reason: Progress.stopped(), info: null };
    jsPsych.run([{
      type: jsPsychHtmlKeyboardResponse,
      stimulus: '',
      choices: 'NO_KEYS',
      data: { block: 'stop_resumed' },
      on_load: function () { _afterStop(Progress.stopped(), null, true); },
    }]);
    return;
  }
  if (Loader.isStudy() && Loader.slot() && !Loader.assignment()) {
    _runLinkScreen('invalid', 'no assignment row for group ' + Loader.group() +
                              ', stored slot ' + Loader.slot());
    return;
  }

  // Each top-level node is tagged (Progress.tag): which part it belongs to,
  // and whether it is a restart point. `into` is the timeline (default)
  // or, for a study code, the list added once DataPipe has given the slot.
  var target = timeline;
  function add(nodes, kind, firstIsCp) {
    (nodes || []).forEach(function (n, i) {
      var meta = n._res || { kind: kind, cp: !!(firstIsCp && i === 0) };
      delete n._res;
      target.push(Progress.tag(n, meta));
    });
  }

  // Session properties, stamped first so they reach every row (jsPsych's
  // addProperties also covers rows recorded later).
  add([{
    type: jsPsychCallFunction,
    func: function () {
      Record.stampSessionStart(jsPsych);
      // Mark anything started from dev.html, or shortened, so it can never
      // be mistaken for a real session.
      jsPsych.data.addProperties({
        is_dev:       !!window.DEV_MODE || shortened,
        shortened:    shortened,
        shortened_to: shortened ? (lim.max_trials || null) : null,
        shortened_practice_to: shortened ? (lim.max_practice || null) : null,
        // Short test link: the block's first catch trial added after a cut
        // that came before it (loader.js, limits.ensure_catch).
        short_catch_added_b1: !!(Loader.block(1) && Loader.block(1).catchAdded),
        short_catch_added_b2: !!(Loader.block(2) && Loader.block(2).catchAdded),
        positions_run: positions.join(','),
        // Resuming: whether browser storage works, and the interruptions.
        resume_available:   Progress.available(),
        resume_count:       0,
        resume_gap_total_s: 0,
      });
      // "Leave this page?" from the consent screen until the final screen.
      Progress.guard(true);
    },
  }], 'start');

  // 1. Consent. Declining ends the session here with nothing uploaded.
  if (CONFIG.blocks.consent) add(ConsentPhase.buildNodes(jsPsych), 'consent', true);

  // 2. Full screen, window check (hard stop), and the dev size check.
  //    Before the ID screen, so a stopped participant has uploaded nothing.
  add(ScreenCheck.buildNodes(jsPsych), 'screen', true);

  // Pavlovia only: open the Pavlovia session now — after consent and the
  // window check, so neither a decline nor a stop opens one.
  add(_buildPavloviaInit(), 'pavlovia');

  // 3. Participant ID, then (index.html) the completion check for a typed
  // ID, then stamp it.
  add(ParticipantID.buildNodes(jsPsych), 'id', true);
  add([{
    timeline: [_completedScreen('id')],
    conditional_function: function () { return ParticipantID.alreadyCompleted(); },
  }], 'id');
  add([{
    type: jsPsychCallFunction,
    func: function () {
      Record.stampParticipant(jsPsych, ParticipantID.get(),
                              ParticipantID.isTest());
    },
  }], 'id');

  // 3a. A study code (SONA): the slot from DataPipe's condition counter
  //     (main.js, _buildConditionNode), after consent and the ID screen,
  //     never on page load. Skipped once the slot is known (a resumed
  //     session). Everything after it depends on the slot, so it is built
  //     only then (_buildRest) and added to the end of the timeline.
  if (Loader.isStudy()) {
    add([_buildConditionNode(function () {
      var rest = [];
      target = rest;
      _buildRest();
      target = timeline;
      // The slot is stored now: the next restart point is taken at once.
      for (var i = 0; i < rest.length; i++) {
        var m = Progress.meta(rest[i]._pidx);
        if (m && m.cp) { Progress.checkpointAt(rest[i]._pidx); break; }
      }
      rest.forEach(function (n) { jsPsych.addNodeToEndOfTimeline(n); });
    })], 'condition', true);
  }

  // Everything after the ID screen: built now when the slot is known (an
  // individual code, dev.html ?slot=, or a study code whose stored progress
  // has its slot), else by the condition node.
  if (Loader.slot()) _buildRest();

  if (!Progress.resuming()) {
    jsPsych.run(timeline);
    return;
  }
  jsPsych.run(_resumedTimeline(timeline, positions));

  function _buildRest() {
    // Start downloading the stimuli in the background, early, so they are
    // usually cached by the time each block needs them.
    add([_buildBackgroundPreload(positions)], 'preload_bg');

    // 4-5. Set-up screen, then display calibration. Order matters:
    // brightness before gamma, because the gamma match is judged by eye and
    // a dimmed screen would bias it.
    if (CONFIG.calibration.setup) add(SetupScreen.getNodes(jsPsych), 'setup', true);
    if (CONFIG.calibration.brightness) {
      add(BrightnessConfirmation.getNodes(jsPsych), 'brightness', true);
    }
    if (CONFIG.calibration.gamma) add(GammaCalibration.getNodes(jsPsych), 'gamma', true);

    // 6. Episode selection: the identifying words and recall questions for
    // each recalled episode, and (controls) the description of derealization
    // for the expectation block.
    if (CONFIG.blocks.episodes) add(EpisodesPhase.buildNodes(jsPsych), 'episodes', true);

    // 7-9. Block 1, the rest, block 2. The block nodes carry their own
    // tags (pairs.js).
    positions.forEach(function (p, i) {
      if (i > 0 && CONFIG.blocks.rest) add(RestPhase.buildNodes(jsPsych), 'rest', true);
      var b = Loader.block(p);
      add(PairsPhase.buildBlockNodes(jsPsych, b, EpisodesPhase.reinstateNodes(jsPsych, b)),
          'block');
    });
    // A rest-only dev run (no block positions, rest on).
    if (!positions.length && CONFIG.blocks.rest) {
      add(RestPhase.buildNodes(jsPsych), 'rest', true);
    }

    // 10. Word ratings, once, after block 2.
    if (CONFIG.blocks.words) add(WordsPhase.buildNodes(jsPsych), 'words', true);

    // 11. CDS items.
    if (CONFIG.blocks.cds) add(CdsPhase.buildNodes(jsPsych), 'cds', true);

    // 12-13. Save and completion.
    add(_buildSaveNodes(), 'save', true);
    add([_buildCompletionNode()], 'end');
  }
}

// ---------------------------------------------------------------------------
// The timeline of a resumed session: the resume screen, full screen and the
// window check again, (Pavlovia) a new Pavlovia session, the image
// download, then the session from its restart point. Inside a block, the
// block's preload gate first and, before a practice-end screen or a main
// trial, the reinstatement screen.
//
//   restart point            continues with
//   consent                  consent (then everything as at the start)
//   full screen ... gamma    that part again from its first screen
//   episodes                 the episode questions from the first screen
//   reinstate (practice)     [gate] reinstatement, practice from the start
//   practice_end             [gate, reinstatement] the practice-end screen
//   main trial               [gate, reinstatement] that trial
//   break                    [gate] that break screen
//   rest                     the rest, with the time that remained
//   words / cds              that part from its first screen
//   save                     the saving step (file name _resumed<n>); no
//                            full screen
// ---------------------------------------------------------------------------
function _resumedTimeline(full, positions) {
  var c    = Progress.resumeIndex();
  var meta = Progress.metaList();
  var kind = (meta[c] || {}).kind;
  var first = function (k) {
    for (var i = 0; i < meta.length; i++) if (meta[i].kind === k) return i;
    return -1;
  };
  var out  = [_resumeScreen()];
  var from = full.slice(c);
  var screenAt = first('screen');

  if (kind === 'save') {
    if (first('pavlovia') !== -1) out = out.concat(_buildPavloviaInit());
    return out.concat(from);
  }

  if (screenAt !== -1 && c > screenAt) {
    out = out.concat(ScreenCheck.buildNodes(jsPsych));
    var pav = first('pavlovia');
    if (pav !== -1 && pav < c) out = out.concat(_buildPavloviaInit());
    var bg = first('preload_bg');
    if (bg !== -1 && bg < c) out.push(_buildBackgroundPreload(positions));
    from = from.filter(function (n) {
      var k = (meta[n._pidx] || {}).kind;
      return k !== 'screen' && k !== 'pavlovia' && k !== 'preload_bg';
    });
  }

  var p = (meta[c] || {}).position;
  if (p && ['reinstate', 'practice_end', 'main', 'break'].indexOf(kind) !== -1) {
    var b = Loader.block(p);
    out = out.concat(PairsPhase.gateNodes(b));
    if (kind === 'practice_end' || kind === 'main') {
      out = out.concat(EpisodesPhase.reinstateNodes(jsPsych, b));
    }
  }
  console.log('[Progress] Resuming at node ' + c + ' (' + kind + '), segment ' +
              Progress.segment() + '.');
  return out.concat(from);
}

// ---------------------------------------------------------------------------
// Fatal error screen — shown when the data files cannot be loaded at all.
// ---------------------------------------------------------------------------
function _showFatal(message) {
  // In the participant's language when it can be told, else English.
  var T = null;
  try { T = Loader.text(); } catch (e) { T = null; }
  if (!T || !T.error) T = (typeof TEXT_EN !== 'undefined') ? TEXT_EN : null;
  var title = T ? T.error.title : 'An error has occurred';
  var body  = T ? T.error.body  : '<p>The study could not start.</p>';
  if (typeof Loader !== 'undefined' && Loader.withContact) body = Loader.withContact(body);
  var html  = '<div class="card"><h2>' + title + '</h2>' + body;
  if (CONFIG.debug && message) {
    html += '<div class="debug-box"><pre>' + message + '</pre></div>';
  }
  html += '</div>';
  document.body.innerHTML =
    '<div class="jspsych-display-element"><div>' + html + '</div></div>';
  console.error('[Fatal] ' + message);
}

// ---------------------------------------------------------------------------
// Entry point.
//
// Data files are loaded and validated BEFORE the timeline is built, so a
// broken trial list stops the session at the first screen rather than
// producing grey boxes partway through.
// ---------------------------------------------------------------------------
Loader.loadAll()
  .then(function (data) {
    var result = Validate.run(data);
    if (CONFIG.debug) Validate.report(result);

    // index.html: a link that could not be checked, or is invalid, gets
    // its own screen (in the participant's language), before anything
    // else. Without the public file a production session also fails
    // validation; the participant still sees "could not be checked".
    if (!window.DEV_MODE) {
      var ls = Loader.linkStatus();
      if (ls.status === 'unchecked' || ls.status === 'invalid') {
        _runLinkScreen(ls.status, ls.reason);
        return;
      }
    }

    if (!result.ok) {
      if (CONFIG.debug) {
        document.body.innerHTML =
          '<div class="jspsych-display-element"><div>' +
          Validate.toHTML(result) + '</div></div>';
      } else {
        _showFatal('Validation failed: ' + result.errors.join(' | '));
      }
      return;
    }

    // dev.html sets window.DEV_MODE and loads dev-menu.js. index.html does
    // neither, so a participant can never reach the menu.
    if (window.DEV_MODE && typeof DevMenu !== 'undefined') {
      DevMenu.show(result.summary, runExperiment);
      return;
    }
    runExperiment();
  })
  .catch(function (err) {
    _showFatal(err && err.message ? err.message : String(err));
  });
