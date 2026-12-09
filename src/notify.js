/* =============================================================================
 * src/notify.js — a small "saved / not saved" message to the researcher.
 *
 * Neither DataPipe nor Zenodo says when a session's data have been saved.
 * When CONFIG.notify.url is set (a Google Apps Script web app,
 * tools/notify/), the experiment sends ONE short message per event, which
 * the script logs in a sheet and emails:
 *
 *   'saved'        DataPipe CONFIRMED the responses upload ("Success"):
 *                  sent at that moment (the same moment the return to SONA
 *                  is allowed). On Pavlovia: after Pavlovia's save.
 *   'received'     DataPipe received the file but will upload it to Zenodo
 *                  later ("Data received..."). The experiment treats it as
 *                  saved (the SONA return still happens); check it on
 *                  Zenodo later.
 *   'save_failed'  DataPipe (or Pavlovia) failed for good, as the encrypted
 *                  copy is sent to the Apps Script instead (save.js, step 2).
 *   'technical_stop'  the session stopped because images could not be
 *                  shown (main.js), at that moment; the save events follow.
 *
 * At most one of each per session, never again after a reload (a mark in
 * browser storage, keyed to the session's start time and link).
 *
 * HOW: navigator.sendBeacon(url, <JSON string>), sent as plain text, so no
 * CORS preflight is needed; the browser delivers it even when the page then
 * goes to SONA or is closed. Fire and forget: it never delays, blocks or
 * changes the end screen, the return to SONA or anything else. No
 * sendBeacon, or it throws: skipped silently. Nothing is sent when the URL
 * is empty, on localhost ('local' platform: nothing is uploaded), or in
 * Pavlovia's pilot mode (the file is only downloaded, not stored).
 *
 * THE MESSAGE: exactly these fields, and NO personal data (no name, email,
 * participant ID, sona_id, link code, real file name or answers):
 *   event, phase (link_phase; null on dev.html without a code), group,
 *   slot, slot_source, experiment_version, stimulus_set, is_test, is_dev,
 *   session_start_time, saved_at | received_at | failed_at | stopped_at
 *   (by event),
 *   session_duration_s, data_filename_masked
 * data_filename_masked is the uploaded file's exact name with the
 * participant identifier (sona_id or participant ID) replaced by "*****"
 * (Record.maskedDataFilename): e.g.
 *   main_participant_*****_v5c_180_2026-12-08T14-32-05.csv
 * (with any dev_ prefix and _resumed<n> suffix). For 'save_failed', the
 * name the file would have had; on Pavlovia, our part of Pavlovia's name.
 * ========================================================================== */
var Notify = (function () {
  'use strict';

  var EVENTS = { saved: 'saved_at', received: 'received_at', save_failed: 'failed_at',
                 technical_stop: 'stopped_at' };
  var _sentNow = {};                 // this page: event -> true

  function url() {
    return (typeof CONFIG !== 'undefined' && CONFIG.notify && CONFIG.notify.url) || '';
  }

  // The session's mark in browser storage, kept across a reload: the
  // session start (restored on resume) and the link.
  function _storeKey(event) {
    return 'dpdr.notify|' + Record.sessionStartISO() + '|' +
           ((typeof Loader !== 'undefined' && Loader.completionKey()) || '') + '|' + event;
  }
  function _wasSent(event) {
    if (_sentNow[event]) return true;
    try { return localStorage.getItem(_storeKey(event)) === '1'; } catch (e) { return false; }
  }
  function _markSent(event) {
    _sentNow[event] = true;
    try { localStorage.setItem(_storeKey(event), '1'); } catch (e) { /* storage off */ }
  }

  // The message, fields in this order and nothing else.
  function message(event, at) {
    var start = Record.sessionStartISO();
    var when = at || new Date();
    var m = {
      event:              event,
      phase:              Loader.linkPhase() || null,
      group:              Loader.group(),
      slot:               Loader.slot(),
      slot_source:        Loader.slotSource(),
      experiment_version: CONFIG.experiment.version,
      stimulus_set:       Loader.stimulusSet(),
      is_test:            !!ParticipantID.isTest(),
      is_dev:             !!window.DEV_MODE,
      session_start_time: start,
    };
    m[EVENTS[event]] = when.toISOString();
    m.session_duration_s = Math.max(0, Math.round((when.getTime() - new Date(start).getTime()) / 1000));
    m.data_filename_masked = Record.maskedDataFilename();
    return m;
  }

  // Sends `event` once. Never throws, never waits.
  function send(event) {
    try {
      if (!EVENTS[event] || !url()) return false;
      var platform = Platform.name();
      if (platform === 'local') return false;
      if (platform === 'pavlovia' && typeof PAVLOVIA !== 'undefined' && PAVLOVIA.pilot) return false;
      if (_wasSent(event)) return false;
      if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return false;
      var body = JSON.stringify(message(event));
      _markSent(event);
      var queued = navigator.sendBeacon(url(), body);
      if (CONFIG.debug) console.log('[Notify] ' + event + (queued ? ' sent' : ' not queued by the browser'));
      return !!queued;
    } catch (e) {
      if (typeof CONFIG !== 'undefined' && CONFIG.debug) console.warn('[Notify] skipped: ' + e);
      return false;
    }
  }

  return { send: send, message: message, url: url, EVENTS: EVENTS };
})();
