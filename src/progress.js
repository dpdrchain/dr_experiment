/* =========================================================================
 * progress.js: saving progress in the browser, resuming after a reload,
 * the completion record and the "Leave this page?" dialog.
 *
 * WHY
 * ---
 * A reload or a closed tab used to lose the whole session. The page now
 * keeps its progress and every response in the browser (localStorage), so
 * opening the same link again in the same browser continues the session.
 * Nothing is sent anywhere: the stored copy only lets this browser carry
 * on, and it is deleted when the final screen appears.
 *
 * THE SESSION KEY
 * ---------------
 * mode (index / dev) | experiment name | experiment version | package |
 * group | slot ('study' for a study code) | the link: on index.html the
 * link_id from the link's code, plus the sona_id for a study code (SONA:
 * everyone in a study shares its code);
 * on dev.html the link_id when a ?code= is given, else the participant ID
 * from ?pid= (empty when the ID is typed). A link opened with other values
 * starts normally; the typed ID is restored from the stored progress.
 *
 * WHAT IS STORED (all under the session key)
 *   |r|<n>   each data row, as it is written (session-level columns are
 *            left out: they are restored from the checkpoint)
 *   |cp      the latest RESTART POINT: the index of the timeline node to
 *            continue from, the number of rows recorded before it, the
 *            session-level columns, and the state the later screens
 *            depend on (registered by the modules: participant ID, episode
 *            answers, catch counts, word order, ...)
 *   |m       where the session is now and when it last saved, the time
 *            the page was left (pagehide), the rest's elapsed time
 *   |log     the segment number, the interruptions so far, whether the
 *            contact upload succeeded, and (dev.html) the dev settings
 *
 * RESTART POINTS are set by main.js (Progress.tag): at the start of each
 * part (consent, participant details, full screen, set-up, brightness,
 * calibration, the episode questions, each block's preload and
 * reinstatement, the end of each practice, every main trial, every break,
 * the rest, the word ratings, the CDS items, the saving step). A main
 * trial's response node ADVANCES the restart point to the next trial, so a
 * trial already answered is never shown again. On resume, rows recorded
 * after the restart point (a screen that is started again) are dropped and
 * listed in restarted_screens.
 *
 * STORAGE UNAVAILABLE (blocked, or a write fails): the study runs
 * normally without resuming; resume_available = false is recorded, and a
 * failure during the session is stamped as resume_storage_error.
 *
 * COMPLETION RECORDS, written when the final screen appears (saved, or the
 * failure screen):
 *   dpdr.completed|<experiment name>|link|<link_id>   the link (a study
 *            code: <link_id>|sona:<sona_id>, Loader.completionKey())
 *   dpdr.completed|<experiment name>|id|<participant ID>   the typed ID
 * index.html then shows only the completion message (main.js,
 * participant-id.js):
 *   - for a link that has been completed, except a test code (testers can
 *     run their link again);
 *   - for a typed ID that has completed, except the superuser IDs and any
 *     session started with a test code (the second safeguard).
 * A session started with a test code, or by a SONA test account
 * (CONFIG.sona.test_ids), writes no completion record, and a superuser ID
 * no ID record, so none of them can block a later session: reopening the
 * link starts a NEW session (never the old one: its stored progress was
 * deleted when it was saved).
 *
 * WHEN: the completion is recorded and the stored progress deleted as soon
 * as the responses are confirmed saved (main.js, _afterSave), before the
 * end screen and the return to SONA. If the saving fell to the encrypted
 * download, the stored progress stays until every file has been
 * downloaded: a reload saves again (all three steps, under a new name).
 *
 * AN OLD SESSION (CONFIG.progress.max_resume_hours, main.js): a stored,
 * unsaved session last active longer ago is not resumed (lastActive,
 * storedRows: its rows go out as an encrypted partial backup) and a new
 * session starts, keeping a study code's slot.
 *
 * TWO TABS: a session runs in one tab only. Before starting, a page asks
 * the other tabs of this browser whether one is running this session
 * (otherTab: a BroadcastChannel message, answered at once even by a tab in
 * the background); if one is, it shows only "already open in another tab"
 * (main.js). Without BroadcastChannel there is no check.
 * ========================================================================= */

var Progress = (function () {

  var PREFIX      = 'dpdr.progress|';
  var DONE_PREFIX = 'dpdr.completed|';

  var _available = null;     // storage works
  var _key       = null;     // session key (without PREFIX)
  var _jsPsych   = null;
  var _meta      = [];       // per top-level node: { kind, cp, advance, position }
  var _modules   = {};       // name -> { save: fn, restore: fn }
  var _lastCp    = -1;       // index of the latest restart point
  var _refreshIdx = -1;      // a restart point to take again when its node starts
  var _segment   = 0;
  var _indexOffset = 0;      // first trial_index of this segment
  var _log       = null;     // { segment, resumes: [], contact: {}, config }
  var _resume    = null;     // the stored record being resumed, or null
  var _guardOn   = false;
  var _restResume = null;    // ms of rest already elapsed, on resume at the rest
  var _failed    = false;

  // -----------------------------------------------------------------------
  // Storage helpers. Every access is guarded: a failure switches resuming
  // off for the rest of the session.
  // -----------------------------------------------------------------------
  function _ls() {
    try { return window.localStorage; } catch (e) { return null; }
  }

  function available() {
    if (_available !== null) return _available;
    var ls = _ls();
    try {
      if (!ls) throw new Error('no localStorage');
      ls.setItem('dpdr.test', '1');
      if (ls.getItem('dpdr.test') !== '1') throw new Error('read back failed');
      ls.removeItem('dpdr.test');
      _available = true;
    } catch (e) {
      _available = false;
      console.warn('[Progress] Browser storage unavailable; no resuming.', e);
    }
    return _available;
  }

  function _get(k) {
    if (!available()) return null;
    try {
      var v = _ls().getItem(k);
      return v === null ? null : JSON.parse(v);
    } catch (e) { return null; }
  }

  function _set(k, v) {
    if (!available() || _failed) return false;
    try {
      _ls().setItem(k, JSON.stringify(v));
      return true;
    } catch (e) {
      _fail(e);
      return false;
    }
  }

  function _remove(k) {
    try { if (_ls()) _ls().removeItem(k); } catch (e) { /* ignore */ }
  }

  // Every stored key that starts with `start`.
  function _keys(start) {
    var out = [];
    var ls = _ls();
    if (!ls) return out;
    try {
      for (var i = 0; i < ls.length; i++) {
        var k = ls.key(i);
        if (k && k.indexOf(start) === 0) out.push(k);
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  function _k(part) { return PREFIX + _key + '|' + part; }

  // A write failed (quota, storage blocked mid-session): stop using
  // storage, delete what this session stored, and record it.
  function _fail(err) {
    if (_failed) return;
    _failed = true;
    console.warn('[Progress] A write to browser storage failed; resuming is off ' +
                 'for this session.', err);
    if (_key) _keys(PREFIX + _key + '|').forEach(_remove);
    if (_jsPsych) {
      _jsPsych.data.addProperties({
        resume_available:     false,
        resume_storage_error: new Date().toISOString(),
      });
    }
  }

  function _active() { return !!(_key && available() && !_failed); }

  // -----------------------------------------------------------------------
  // The session key.
  // -----------------------------------------------------------------------
  function sessionKey(pidFromLink) {
    var link = Loader.completionKey();
    // A study code (SONA) has no slot until DataPipe gives one: its key is
    // the link_id plus the sona_id (Loader.completionKey), and the slot is
    // stored with the progress.
    return [window.DEV_MODE ? 'dev' : 'index',
            CONFIG.experiment.name, CONFIG.experiment.version,
            Loader.stimulusSet(), Loader.group(), Loader.isStudy() ? 'study' : Loader.slot(),
            link ? 'link:' + link : (pidFromLink || '')].join('|');
  }

  // Look for an unfinished session for this link. Returns the stored
  // record { cp, m, log } or null.
  function find(key) {
    if (!available()) return null;
    var cp = _get(PREFIX + key + '|cp');
    var log = _get(PREFIX + key + '|log');
    if (!cp || !log) return null;
    return { key: key, cp: cp, m: _get(PREFIX + key + '|m') || {}, log: log };
  }

  // When a stored session was last active (an ISO time), from its "where
  // the session is" record, its restart point or its creation.
  function lastActive(stored) {
    if (!stored) return null;
    var m = stored.m || {}, cp = stored.cp || {}, log = stored.log || {};
    var times = [m.last_saved_at, m.left_at, cp.at, log.created_at].filter(function (t) {
      return typeof t === 'string' && !isNaN(Date.parse(t));
    });
    if (!times.length) return null;
    times.sort(function (a, b) { return Date.parse(b) - Date.parse(a); });
    return times[0];
  }

  // Every stored row of a session, as recorded (its session columns from
  // the restart point put back), for its partial backup (main.js).
  function storedRows(key, stored) {
    var props = (stored && stored.cp && stored.cp.props) || {};
    var rows = [];
    for (var n = 0; ; n++) {
      var row = _get(PREFIX + key + '|r|' + n);
      if (!row) break;
      var full = {};
      for (var p in props) if (Object.prototype.hasOwnProperty.call(props, p)) full[p] = props[p];
      for (var k in row) if (Object.prototype.hasOwnProperty.call(row, k)) full[k] = row[k];
      rows.push(full);
    }
    return rows;
  }

  // -----------------------------------------------------------------------
  // Two tabs. The tab running a session answers "mine" when another tab
  // asks about the same session key. otherTab(key, cb): cb(true) when
  // another tab answered within 400 ms, else cb(false).
  // -----------------------------------------------------------------------
  var CHANNEL = 'dpdr-sessions';
  var _channel = null;
  var _tabId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  function _bc() {
    if (_channel || typeof BroadcastChannel === 'undefined') return _channel;
    try {
      _channel = new BroadcastChannel(CHANNEL);
      _channel.onmessage = function (ev) {
        var d = ev && ev.data;
        if (d && d.q === 'who' && d.from !== _tabId && _key && d.key === _key) {
          _channel.postMessage({ a: 'mine', key: d.key, to: d.from, from: _tabId });
        }
      };
    } catch (e) { _channel = null; }
    return _channel;
  }
  function otherTab(key, cb) {
    var ch = _bc();
    if (!ch) { cb(false); return; }
    var answered = false;
    var listen = function (ev) {
      var d = ev && ev.data;
      if (d && d.a === 'mine' && d.to === _tabId && d.key === key) answered = true;
    };
    ch.addEventListener('message', listen);
    ch.postMessage({ q: 'who', key: key, from: _tabId });
    setTimeout(function () {
      ch.removeEventListener('message', listen);
      cb(answered);
    }, 400);
  }

  // Delete the stored progress of one link (or of this session).
  function clear(key) {
    _keys(PREFIX + (key || _key) + '|').forEach(_remove);
  }

  // -----------------------------------------------------------------------
  // Modules register what later screens depend on, so a resumed session
  // has the same participant ID, episode words, catch counts, word order...
  // -----------------------------------------------------------------------
  function register(name, save, restore) {
    _modules[name] = { save: save, restore: restore };
  }

  function _saveModules() {
    var out = {};
    for (var n in _modules) {
      if (!Object.prototype.hasOwnProperty.call(_modules, n)) continue;
      try { out[n] = _modules[n].save(); } catch (e) { out[n] = null; }
    }
    return out;
  }

  function _restoreModules(mods) {
    for (var n in _modules) {
      if (!Object.prototype.hasOwnProperty.call(_modules, n)) continue;
      if (mods && mods[n] !== undefined && mods[n] !== null) {
        try { _modules[n].restore(mods[n]); } catch (e) {
          console.warn('[Progress] could not restore ' + n, e);
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // Timeline metadata, set by main.js. `meta` per top-level node:
  //   kind      what the node belongs to (consent, screen, id, ..., main)
  //   cp        a restart point
  //   advance   after this node's row, the next trial is the restart point
  //   position  block position, for nodes inside a block
  // -----------------------------------------------------------------------
  function tag(node, meta) {
    node._pidx = _meta.length;
    _meta.push(meta);
    return node;
  }

  function meta(i) { return _meta[i]; }
  function metaList() { return _meta; }

  // -----------------------------------------------------------------------
  // Starting: a new session, or resuming a stored one.
  // -----------------------------------------------------------------------
  function start(jsPsych, key, resume, devConfig) {
    _jsPsych = jsPsych;
    _key = key;
    _bc();               // from now on, this tab answers for this session
    _resume = resume || null;
    if (!available()) return;

    if (!_resume) {
      clear(key);
      _segment = 0;
      _log = { segment: 0, resumes: [], contact: null, config: devConfig || null,
               created_at: new Date().toISOString() };
      _set(_k('log'), _log);
      return;
    }

    // Resuming: restore the modules, the rows and the session columns.
    _log = _resume.log;
    _segment = (_log.segment || 0) + 1;
    _log.segment = _segment;
    var cp = _resume.cp;
    _restoreModules(cp.mods);

    var dropped = [];
    var maxIndex = -1;
    var rows = [];
    for (var n = 0; ; n++) {
      var row = _get(_k('r|' + n));
      if (!row) break;
      if (n < cp.rowsAt) {
        rows.push(row);
        if (typeof row.trial_index === 'number' && row.trial_index > maxIndex) {
          maxIndex = row.trial_index;
        }
      } else {
        dropped.push(_describeRow(row));
        _remove(_k('r|' + n));
      }
    }
    rows.forEach(function (r) { jsPsych.data.get().push(r); });
    jsPsych.data.addProperties(cp.props || {});
    // trial_index continues across segments. jsPsych finds a trial's own
    // row by its trial_index, so the new segment must not reuse the
    // indices of the restored rows: its counter starts after them.
    _indexOffset = maxIndex + 1;
    jsPsych.global_trial_index = _indexOffset;
    _lastCp = cp.idx;
    _refreshIdx = cp.idx;

    var m = _resume.m || {};
    if (cp.kind === 'rest' && typeof m.rest_elapsed_ms === 'number') {
      _restResume = { elapsed: m.rest_elapsed_ms, start: m.rest_start || null };
    }

    // A fresh "where the session is" record for this segment.
    _set(_k('m'), {});

    // The interruption being resumed (completed when Continue is pressed).
    _resume.entry = {
      resume_n:                    _segment,
      interrupted_at:              m.last_saved_at || cp.at || null,
      left_page_at:                m.left_at || null,
      resumed_at:                  null,
      gap_seconds:                 null,
      interrupted_phase:           (m.cur && m.cur.kind) || cp.kind || null,
      interrupted_block:           (m.cur && m.cur.block) || null,
      interrupted_block_position:  (m.cur && m.cur.position) || null,
      interrupted_trial:           (m.cur && m.cur.trial) || null,
      resumed_from:                cp.kind,
      restarted_screens:           dropped.join('|'),
      contact_saved_before_resume: _log.contact ? !!_log.contact.saved : null,
    };
    _set(_k('log'), _log);
  }

  function _describeRow(r) {
    var s = r.block || r.calibration_step || r.trial_type || '?';
    if (r.episode && (r.block === 'episode' || r.block === 'reinstate')) s += ':' + r.episode;
    if (r.item_id) s += ':' + r.item_id;
    return s;
  }

  function resuming()  { return !!_resume; }
  function segment()   { return _segment; }
  function resumeKind() { return _resume ? _resume.cp.kind : null; }
  function resumeIndex() { return _resume ? _resume.cp.idx : -1; }
  function resumeEntry() { return _resume ? _resume.entry : null; }
  function storedConfig() { return _resume && _resume.log ? _resume.log.config : null; }

  // The resume screen's Continue: complete the interruption record, stamp
  // the session columns, and make the resume row part of the restart point
  // (so a second interruption keeps it).
  function confirmResume(data) {
    if (!_resume) return;
    var e = _resume.entry;
    var now = new Date();
    e.resumed_at = now.toISOString();
    e.gap_seconds = e.interrupted_at
      ? Math.round((now.getTime() - Date.parse(e.interrupted_at)) / 1000) : null;
    for (var k in e) if (Object.prototype.hasOwnProperty.call(e, k)) data[k] = e[k];
    data.block = 'resume';
    _log.resumes.push(e);
    var total = 0;
    _log.resumes.forEach(function (x) { total += (x.gap_seconds || 0); });
    _jsPsych.data.addProperties({
      resume_count:       _log.resumes.length,
      resume_gap_total_s: total,
    });
    _set(_k('log'), _log);
  }

  // Called after the resume row is written: it joins the restart point.
  function _keepResumeRow() {
    var cp = _get(_k('cp'));
    if (!cp) return;
    cp.rowsAt = _jsPsych.data.get().count();
    cp.props  = _jsPsych.data.dataProperties ? Object.assign({}, _jsPsych.data.dataProperties) : cp.props;
    _set(_k('cp'), cp);
  }

  // -----------------------------------------------------------------------
  // jsPsych hooks (main.js passes them to initJsPsych).
  // -----------------------------------------------------------------------
  function _checkpoint(idx, kind) {
    if (!_active()) return;
    var cp = {
      idx:    idx,
      kind:   kind,
      rowsAt: _jsPsych.data.get().count(),
      props:  Object.assign({}, _jsPsych.data.dataProperties || {}),
      mods:   _saveModules(),
      at:     new Date().toISOString(),
    };
    _lastCp = idx;
    _set(_k('cp'), cp);
  }

  // A restart point taken NOW at node idx (a node not started yet), with
  // the modules' current state: a study-code session stores its slot the
  // moment DataPipe has given it (main.js), so a reload reuses it. The
  // point is taken again when that node starts.
  function checkpointAt(idx) {
    if (!_active() || !_meta[idx]) return;
    _checkpoint(idx, _meta[idx].kind);
    _refreshIdx = idx;
  }

  function onTrialStart(trial) {
    if (!_active()) return;
    var idx = trial && trial._pidx;
    if (typeof idx !== 'number') return;
    var mt = _meta[idx] || {};
    // A restart point is taken when its node starts. It is taken again when
    // the node starts after an answered trial moved the restart point to it
    // (so the trial's blank is kept) or after a resume (so the resume screen,
    // full screen and the reinstatement screen are kept).
    if (mt.cp && (idx !== _lastCp || idx === _refreshIdx)) {
      _refreshIdx = -1;
      _checkpoint(idx, mt.kind);
    }
    var d = (trial && typeof trial.data === 'object' && trial.data) || {};
    var m = _get(_k('m')) || {};
    m.cur = { idx: idx, kind: mt.kind || null, block: d.block || null,
              position: d.block_position || mt.position || null,
              trial: (typeof d.block_trial === 'number') ? d.block_trial : null };
    _set(_k('m'), m);
  }

  function onDataUpdate(row) {
    row.segment = _segment;
    if (!_active()) return;
    var n = _jsPsych.data.get().count() - 1;
    var props = _jsPsych.data.dataProperties || {};
    var slim = {};
    for (var k in row) {
      if (Object.prototype.hasOwnProperty.call(row, k) &&
          !Object.prototype.hasOwnProperty.call(props, k)) slim[k] = row[k];
    }
    _set(_k('r|' + n), slim);
    var m = _get(_k('m')) || {};
    m.last_saved_at = new Date().toISOString();
    _set(_k('m'), m);

    if (row.block === 'resume') _keepResumeRow();

    // A main trial answered: continue with what follows it.
    var cur = _jsPsych.getCurrentTrial();
    var idx = cur && cur._pidx;
    if (typeof idx === 'number' && _meta[idx] && _meta[idx].advance) {
      var j = idx + 1;
      while (j < _meta.length && _meta[j].kind === 'tail') j++;
      if (j < _meta.length) {
        _checkpoint(j, _meta[j].kind);
        _refreshIdx = j;
      }
    }
  }

  // The rest screen reports its elapsed time every second (and when it
  // started, so a resumed rest keeps rest_start).
  function restHeartbeat(elapsedMs, startISO) {
    if (!_active()) return;
    var m = _get(_k('m')) || {};
    m.rest_elapsed_ms = elapsedMs;
    if (startISO) m.rest_start = startISO;
    _set(_k('m'), m);
  }

  // On resume at the rest: { elapsed: ms already spent, start: ISO } (once).
  function takeRestElapsed() {
    var v = _restResume;
    _restResume = null;
    return v;
  }

  // The contact (name/email) upload: remembered, so a resumed session
  // never uploads it twice. When it failed, `encrypted` is the contact
  // file ENCRYPTED with CONFIG.backup.public_key (save.js), so a resumed
  // session can still send it (save.js, steps 2 and 3); the plaintext is
  // never stored.
  function noteContact(saved, filename, encrypted) {
    if (!_active() || !_log) return;
    var prev = _log.contact || {};
    _log.contact = { saved: !!saved, filename: filename || null,
                     encrypted: saved ? null : (encrypted || prev.encrypted || null),
                     at: new Date().toISOString() };
    _set(_k('log'), _log);
  }

  function contactSavedBefore() {
    return !!(_log && _log.contact && _log.contact.saved);
  }
  // The stored contact record { saved, filename, encrypted } or null.
  function storedContact() {
    return (_log && _log.contact) ? _log.contact : null;
  }

  // -----------------------------------------------------------------------
  // The technical stop (main.js): remembered with the progress, so a reload
  // goes straight to the saving and the stop screen, never back to the
  // task. A restart point of kind 'save' with every row so far (the file
  // name then gets _resumed<n>, as for a resume at the saving step).
  // -----------------------------------------------------------------------
  function stopNow(reason) {
    if (!_active() || !_log) return;
    _log.stopped = { reason: reason, at: new Date().toISOString() };
    _set(_k('log'), _log);
    _checkpoint(-1, 'save');
  }
  // The stop reason of the session being resumed (or of this session), or
  // null.
  function stopped() {
    return (_log && _log.stopped) ? _log.stopped.reason : null;
  }

  function _pagehide() {
    if (!_active()) return;
    var m = _get(_k('m')) || {};
    m.left_at = new Date().toISOString();
    _set(_k('m'), m);
  }

  // -----------------------------------------------------------------------
  // The "Leave this page?" dialog: on from the consent screen until the
  // final screen (or a screen that ends the session early).
  // -----------------------------------------------------------------------
  function _beforeunload(e) {
    e.preventDefault();
    e.returnValue = '';
    return '';
  }

  function guard(on) {
    if (on && !_guardOn) window.addEventListener('beforeunload', _beforeunload);
    if (!on && _guardOn) window.removeEventListener('beforeunload', _beforeunload);
    _guardOn = !!on;
  }

  function guardOn() { return _guardOn; }

  // -----------------------------------------------------------------------
  // Completion records.
  // -----------------------------------------------------------------------
  function _doneKey(kind, value) {
    return DONE_PREFIX + CONFIG.experiment.name + '|' + kind + '|' + value;
  }

  // Has this link (link_id) been completed in this browser?
  function isLinkCompleted(linkId) {
    if (!linkId || !available()) return false;
    return !!_get(_doneKey('link', linkId));
  }
  // The completion record of a link or a typed ID ({ at, outcome, dev }), or
  // null. outcome: 'saved', 'failed', 'technical_stop' or
  // 'technical_stop_download'.
  function doneRecord(kind, value) {
    if (!value || !available()) return null;
    return _get(_doneKey(kind, value));
  }

  // Has this participant ID been completed in this browser?
  function isIdCompleted(pid) {
    if (!pid || !available()) return false;
    return !!_get(_doneKey('id', pid));
  }

  // The final screen appeared: delete the stored progress, store the
  // completion records, switch the dialog off.
  //   who = { linkId, linkPhase, pid, superuser }
  // A test code writes no record at all, and a superuser ID no ID record,
  // so neither can block a later session.
  function complete(who, outcome) {
    guard(false);
    if (_key) clear(_key);
    who = who || {};
    var rec = JSON.stringify({ at: new Date().toISOString(), outcome: outcome || null,
                               dev: !!window.DEV_MODE });
    if (available() && who.linkPhase !== 'test' && !who.test) {
      try {
        if (who.linkId) _ls().setItem(_doneKey('link', who.linkId), rec);
        if (who.pid && !who.superuser) _ls().setItem(_doneKey('id', who.pid), rec);
      } catch (e) { /* nothing more to do */ }
    }
    _key = null;
  }

  // The session ended early (consent declined): nothing to resume.
  function abandon() {
    guard(false);
    if (_key) clear(_key);
    _key = null;
  }

  // dev.html: everything this origin stores for the study.
  function listAll() {
    return { progress: _keys(PREFIX).filter(function (k) { return /\|log$/.test(k); })
                                    .map(function (k) { return k.slice(PREFIX.length, -4); }),
             completed: _keys(DONE_PREFIX).map(function (k) { return k.slice(DONE_PREFIX.length); }) };
  }

  function clearAll() {
    _keys(PREFIX).concat(_keys(DONE_PREFIX)).forEach(_remove);
  }

  window.addEventListener('pagehide', _pagehide);

  return {
    available:          available,
    sessionKey:         sessionKey,
    find:               find,
    lastActive:         lastActive,
    storedRows:         storedRows,
    otherTab:           otherTab,
    clear:              clear,
    register:           register,
    tag:                tag,
    meta:               meta,
    metaList:           metaList,
    start:              start,
    resuming:           resuming,
    segment:            segment,
    resumeKind:         resumeKind,
    resumeIndex:        resumeIndex,
    resumeEntry:        resumeEntry,
    storedConfig:       storedConfig,
    confirmResume:      confirmResume,
    onTrialStart:       onTrialStart,
    checkpointAt:       checkpointAt,
    onDataUpdate:       onDataUpdate,
    restHeartbeat:      restHeartbeat,
    takeRestElapsed:    takeRestElapsed,
    noteContact:        noteContact,
    contactSavedBefore: contactSavedBefore,
    storedContact:      storedContact,
    stopNow:            stopNow,
    stopped:            stopped,
    doneRecord:         doneRecord,
    guard:              guard,
    guardOn:            guardOn,
    isLinkCompleted:    isLinkCompleted,
    isIdCompleted:      isIdCompleted,
    complete:           complete,
    abandon:            abandon,
    listAll:            listAll,
    clearAll:           clearAll,
  };
})();
