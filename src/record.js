/* =========================================================================
 * record.js — builds what ends up in the output file.
 *
 * Two jobs:
 *   1. Stamp session-level properties onto every row (experiment, group,
 *      slot and the assignment row, practice settings, interview date,
 *      display; then participant ID; then episode answers (episodes.js),
 *      block and rest times, catch failures per block, the target word
 *      ratings; then the closing stamps).
 *   2. Build the per-trial row for a stimulus pair or a catch trial.
 *
 * The consent, episode, rest and CDS rows are built in their own phase
 * files.
 *
 * SESSION PROPERTIES OVERWRITE TRIAL FIELDS, IMPORTANT
 * ----------------------------------------------------
 * jsPsych writes each row as {plugin data, trial data, jsPsych's own
 * columns, session properties}, later ones winning, and addProperties also
 * writes onto every row already recorded. A session property therefore
 * silently replaces a trial field of the same name. So the session never
 * uses a trial field's name: the assignment is stamped as assign_* and
 * b1_* / b2_*, never as `set`, `order`, `episode` or `block_position`,
 * which are per-trial.
 *
 * NAME COLLISION: trial_type
 * --------------------------
 * jsPsych writes its own column called `trial_type`, holding the PLUGIN
 * name ('html-keyboard-response', ...), and it overwrites any `trial_type`
 * we give. The list's design label (sat_only ... consistency, catch,
 * practice) is therefore written as `list_trial_type`. The list's own
 * `pair_type` (the type of the image pair, which differs from
 * list_trial_type on consistency and catch rows) is written as `pair_type`.
 * The lists themselves are never modified.
 *
 * KEY CASE, IMPORTANT
 * -------------------
 * jsPsych 7 returns key names LOWERCASED: 'arrowleft', not 'ArrowLeft'.
 * Every comparison between a recorded key and a configured key is
 * case-insensitive.
 * ========================================================================= */

var Record = (function () {

  // -----------------------------------------------------------------------
  // Session and task times. Times in the DATA are UTC (ISO 8601, ending in
  // Z). The FILE NAMES use the session start in JAPAN TIME — see
  // sessionStamp().
  //
  //   session  from the session-start stamp (just before the consent
  //            screen) to the save step.
  //   task     from the onset of the first image trial (practice included)
  //            to the answer to the last trial of the last block.
  // -----------------------------------------------------------------------
  var _sessionStart = null;   // Date
  var _taskStart    = null;   // Date
  var _taskEnd      = null;   // Date

  // Catch failures per block position: null until that block has started.
  var _catchFail  = { 1: null, 2: null };
  var _catchShown = { 1: null, 2: null };

  var JST_OFFSET_MS = 9 * 60 * 60 * 1000;   // Japan: UTC+9, no daylight saving

  function _sessionStartDate() {
    if (!_sessionStart) _sessionStart = new Date();
    return _sessionStart;
  }

  function sessionStartISO() {
    return _sessionStartDate().toISOString();
  }

  // The session start in Japan time, safe for file names:
  //   2026-10-30T14-12-40
  function sessionStamp() {
    return _jstStamp(_sessionStartDate());
  }
  // A time as it appears in file names: Japan time, 2026-12-22T13-02-51.
  function _jstStamp(date) {
    var jst = new Date(date.getTime() + JST_OFFSET_MS);
    return jst.toISOString().slice(0, 19).replace(/:/g, '-');
  }

  // The time this page's saving started: in the response file's name
  // (_saved<time>), so no save ever reuses an earlier name (a resumed
  // session keeps its session start). Fixed for the page once set: every
  // attempt and the backup of one save share the name; a reload saves
  // again under a new one.
  var _saveStamp = null;
  function saveStamp() {
    if (!_saveStamp) _saveStamp = _jstStamp(new Date());
    return _saveStamp;
  }

  // -----------------------------------------------------------------------
  // The SESSION CLOCK of the image-trial timestamps (*_ts columns): ms
  // since the session start (session_start_time), from the browser's
  // high-resolution clock (performance.timeOrigin + performance.now()), to
  // 0.1 ms. `perfNow`: a performance.now() value (default: now). After a
  // reload the session start is restored, so the clock continues.
  // -----------------------------------------------------------------------
  function sessionTs(perfNow) {
    var t = (perfNow === undefined) ? performance.now() : perfNow;
    var origin = performance.timeOrigin ||
                 (performance.timing && performance.timing.navigationStart) ||
                 (Date.now() - performance.now());
    return Math.round((origin + t - _sessionStartDate().getTime()) * 10) / 10;
  }

  function markTaskStart() { if (!_taskStart) _taskStart = new Date(); }
  function markTaskEnd()   { _taskEnd = new Date(); }

  function _seconds(a, b) {
    return (a && b) ? Math.round((b.getTime() - a.getTime()) / 1000) : null;
  }

  // -----------------------------------------------------------------------
  // Session-level properties, stamped at the very start so they reach every
  // row of the file.
  // -----------------------------------------------------------------------
  function stampSessionStart(jsPsych) {
    var props = {
      experiment_name:      CONFIG.experiment.name,
      experiment_version:   CONFIG.experiment.version,
      platform:             Platform.name(),
      contact_storage:      Platform.contactStorage(),
      libraries:            Platform.libraries(),
      language:             Loader.language(),

      // From the invitation link. index.html: link_id, link_phase, group
      // and slot all come from the link's code (?code=); interview_date is
      // empty there (added afterwards from the private table). dev.html:
      // ?group=, ?slot=, ?idate= as before (link_id and link_phase empty),
      // or a ?code=.
      link_id:              Loader.linkId(),
      link_phase:           Loader.linkPhase(),
      group:                Loader.group(),
      interview_date:       Loader.interviewDate(),

      // SONA (study codes only; null otherwise): the participant's SONA
      // survey code from the link (also the participant ID there).
      sona_id:              Loader.sonaId(),
      // Whose DataPipe experiments the session uses (test / pilot / main).
      datapipe_route:       Platform.route(),

      // The package.
      stimulus_set:         Loader.stimulusSet(),
      design_version:       (Loader.design() || {}).version || null,

      session_start_time:   sessionStartISO(),

      // Display context, measured before full screen. The full-screen
      // values are added by screen-check.js.
      screen_width:         window.screen.width,
      screen_height:        window.screen.height,
      viewport_width:       window.innerWidth,
      viewport_height:      window.innerHeight,
      device_pixel_ratio:   window.devicePixelRatio,
      user_agent:           navigator.userAgent,

      // Browser translation (page-language.js): the page asks browsers not
      // to translate it; true (and when) if one did anyway, else false.
      page_translated:      PageLanguage.translated().page_translated,
      page_translated_ts:   PageLanguage.translated().page_translated_ts,
    };
    [1, 2].forEach(function (p) {
      props['practice_trials_b' + p]   = Loader.practiceCount(p);
      props['practice_feedback_b' + p] = Loader.practiceFeedback(p);
      props['block' + p + '_start'] = null;
      props['block' + p + '_end']   = null;
      props['catch_fail_b' + p]     = null;
      props['images_ready_median_ms_b' + p] = null;
      props['images_ready_max_ms_b' + p]    = null;
      props['images_fallback_n_b' + p]      = null;
      props['images_failed_n_b' + p]        = null;
    });
    // How the session ended and was saved (save.js, main.js): ended_early
    // true and end_reason 'images_failed' after a technical stop;
    // save_route 'datapipe' | 'apps_script' | 'download' | 'pavlovia' |
    // 'local', set before the file is made.
    props.ended_early = false;
    props.end_reason  = null;
    props.save_route  = null;
    props.rest_start = null;
    props.rest_end   = null;
    props.catch_fail_total = null;
    jsPsych.data.addProperties(props);
    stampSlot(jsPsych);
  }

  // The slot and this slot's row of assignment.json. At the start for an
  // individual code (or dev.html ?slot=); for a study code (SONA) null at
  // the start and stamped again once DataPipe has given the slot (main.js),
  // which also reaches the rows already recorded.
  //   slot_source         'code' | 'datapipe' | 'url' (dev.html ?slot=)
  //   datapipe_condition  DataPipe's number (0 to conditions - 1); slot =
  //                       it + 1. null unless slot_source is 'datapipe'.
  function stampSlot(jsPsych) {
    var a = Loader.assignment() || { blocks: [] };
    var props = {
      slot:                 Loader.slot(),
      slot_source:          Loader.slotSource(),
      datapipe_condition:   Loader.datapipeCondition(),
      // The counter offset applied (CONFIG.datapipe.slot_offsets): slot =
      // ((datapipe_condition - slot_offset) mod 128) + 1. null when the
      // slot did not come from DataPipe's counter.
      slot_offset:          Loader.slotOffset(),
      assignment_row:       Loader.assignmentRowNumber(Loader.slot()),
      assign_block_order:   (a.block_order === undefined) ? null : a.block_order,
      assign_set_mapping:   (a.set_mapping === undefined) ? null : a.set_mapping,
      assign_order:         (a.order === undefined) ? null : a.order,
    };
    // Per block position: the episode, set, list and practice file the
    // assignment row names (the practice settings, from the package's
    // design.json, are stamped at the start).
    [1, 2].forEach(function (p) {
      var blk = null;
      a.blocks.forEach(function (x) { if (x.position === p) blk = x; });
      props['b' + p + '_episode']  = blk ? blk.episode  : null;
      props['b' + p + '_set']      = blk ? blk.set      : null;
      props['b' + p + '_list']     = blk ? blk.list     : null;
      props['b' + p + '_practice'] = blk ? blk.practice : null;
    });
    jsPsych.data.addProperties(props);
  }

  // Who is running the session, once the ID screen has accepted an ID.
  // is_test: a superuser ID, or a session started with a test code
  // (link_phase 'test') — ParticipantID.isTest().
  function stampParticipant(jsPsych, participantId, isTest) {
    jsPsych.data.addProperties({
      participant_id:   participantId,
      is_test:          !!isTest,
    });
  }

  // -----------------------------------------------------------------------
  // Block and rest times, and catch failures per block.
  //
  //   block<p>_start  when the block began: after its preload gate, before
  //                   its reinstatement screen
  //   block<p>_end    after the answer to its last main trial
  //   catch_fail_b<p> catch trials of that block answered with a key other
  //                   than the target (0-5); null if the block did not run
  //   images_ready_median_ms_b<p>, images_ready_max_ms_b<p>
  //                   over the block's MAIN image trials: the median and
  //                   maximum of images_ready_ms (images_shown_ts -
  //                   trial_screen_ts; 0 when the images were ready before
  //                   the trial screen); null without main image trials
  //   images_fallback_n_b<p>  of those trials, how many showed the images
  //                   the ordinary way (images_reveal_mode 'fallback')
  //   images_failed_n_b<p>    main image trials skipped because the images
  //                   were not shown within timing.image_fail_ms
  //                   (images_failed); also stamped at a technical stop
  //   rest_start / rest_end   the rest screen appearing / Continue pressed
  // -----------------------------------------------------------------------
  function markBlockStart(jsPsych, b) {
    _catchFail[b.position]  = 0;
    _catchShown[b.position] = 0;
    var props = {};
    props['block' + b.position + '_start'] = new Date().toISOString();
    props['catch_fail_b' + b.position] = 0;
    jsPsych.data.addProperties(props);
    if (CONFIG.debug) {
      console.log('[Record] block ' + b.position + ' (' + b.episode + ', list ' +
                  b.list + ', practice ' + b.practiceFile + ' x' +
                  b.practice.length + (b.feedback ? ' with feedback' : '') +
                  ', ' + b.rows.length + ' main trials) started.');
    }
  }

  function markBlockEnd(jsPsych, b) {
    var props = {};
    props['block' + b.position + '_end'] = new Date().toISOString();
    props['catch_fail_b' + b.position] = _catchFail[b.position];
    props.catch_fail_total = _catchTotal();
    jsPsych.data.addProperties(props);
    stampImageSummary(jsPsych, b.position);
    if (CONFIG.debug) {
      console.log('[Record] block ' + b.position + ' ended: ' +
                  _catchFail[b.position] + ' catch failure(s) of ' +
                  _catchShown[b.position] + '.');
    }
  }

  // The image summary of a block (at its end, or at a technical stop).
  function stampImageSummary(jsPsych, position) {
    var im = _imageSummary(jsPsych, position);
    var props = {};
    props['images_ready_median_ms_b' + position] = im.median;
    props['images_ready_max_ms_b' + position]    = im.max;
    props['images_fallback_n_b' + position]      = im.fallback;
    props['images_failed_n_b' + position]        = im.failed;
    jsPsych.data.addProperties(props);
  }

  // The block's main image-trial rows (rows restored after a reload
  // included: progress.js puts them back into jsPsych's data). Skipped
  // trials (images_failed) count only in `failed`.
  function _imageSummary(jsPsych, position) {
    var all = jsPsych.data.get().filter({ block: 'pairs', phase: 'main', block_position: position })
      .values().filter(function (r) { return r.images_shown === true; });
    var failed = all.filter(function (r) { return r.images_failed === true; }).length;
    var rows = all.filter(function (r) { return r.images_failed !== true; });
    var ready = rows.map(function (r) { return r.images_ready_ms; })
      .filter(function (v) { return typeof v === 'number'; })
      .sort(function (a, b) { return a - b; });
    if (!ready.length) {
      return { median: null, max: null, fallback: rows.length ? 0 : null, failed: all.length ? failed : null };
    }
    var n = ready.length, mid = Math.floor(n / 2);
    var median = (n % 2) ? ready[mid] : (ready[mid - 1] + ready[mid]) / 2;
    return {
      median:   Math.round(median * 10) / 10,
      max:      ready[n - 1],
      fallback: rows.filter(function (r) { return r.images_reveal_mode === 'fallback'; }).length,
      failed:   failed,
    };
  }

  function markRest(jsPsych, which, when) {
    var props = {};
    props['rest_' + which] = when.toISOString();
    jsPsych.data.addProperties(props);
  }

  // Sum over the blocks that ran; null if none did.
  function _catchTotal() {
    var t = null;
    [1, 2].forEach(function (p) {
      if (_catchFail[p] !== null) t = (t || 0) + _catchFail[p];
    });
    return t;
  }

  // -----------------------------------------------------------------------
  // Closing stamps, at the save step.
  // -----------------------------------------------------------------------
  function stampSessionEnd(jsPsych, extra) {
    var end = new Date();
    var props = {
      session_end_time:   end.toISOString(),
      session_duration_s: _seconds(_sessionStartDate(), end),
      task_start_time:    _taskStart ? _taskStart.toISOString() : null,
      task_end_time:      _taskEnd   ? _taskEnd.toISOString()   : null,
      task_duration_s:    _seconds(_taskStart, _taskEnd),
      catch_fail_b1:      _catchFail[1],
      catch_fail_b2:      _catchFail[2],
      catch_fail_total:   _catchTotal(),
    };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) props[k] = extra[k];
      }
    }
    jsPsych.data.addProperties(props);
  }

  // -----------------------------------------------------------------------
  // The two TARGET word ratings as session columns: rating_foggy and
  // rating_faded, on every row.
  // -----------------------------------------------------------------------
  function stampWordRatings(jsPsych, ratings) {
    jsPsych.data.addProperties({
      rating_foggy: (ratings.foggy === undefined) ? null : ratings.foggy,
      rating_faded: (ratings.faded === undefined) ? null : ratings.faded,
    });
  }

  // -----------------------------------------------------------------------
  // Map a recorded key onto a side. Both sides lowercased.
  // -----------------------------------------------------------------------
  function keyToSide(key) {
    if (key === null || key === undefined) return null;
    var k = String(key).toLowerCase();
    if (k === String(CONFIG.keys.left).toLowerCase())  return 'left';
    if (k === String(CONFIG.keys.right).toLowerCase()) return 'right';
    return null;
  }

  // -----------------------------------------------------------------------
  // Per-trial data for one row of a list or practice file. `ctx` is
  // { position, episode, phase ('practice' | 'main') }. slot, group and
  // assignment_row are session properties, so they are on this row too.
  //
  // Everything from the list row is copied unchanged; item_id is what joins
  // a response to items.csv.
  // -----------------------------------------------------------------------
  function pairTrialData(row, ctx) {
    var isCatch = (row.trial_type === 'catch');
    return {
      block:             'pairs',
      phase:             ctx.phase,            // practice | main
      block_position:    ctx.position,         // 1 | 2
      episode:           ctx.episode,          // derealization | ordinary | expectation
      block_trial:       row.trial,            // trial number within the block (list's `trial`)
      list_trial_type:   row.trial_type,       // the list's trial_type — see header
      pair_type:         row.pair_type,
      analysed:          row.analysed,
      item_id:           row.item_id,
      list_id:           row.list_id,
      set:               row.set,
      order:             row.order,
      repeat_of:         row.repeat_of,        // consistency rows: block-local trial number
      repeat_of_item:    row.repeat_of_item,   // consistency rows: the original's item_id
      is_catch:          isCatch,
      catch_mode:        row.catch_mode,
      catch_target:      null,                 // set on catch rows
      catch_correct:     null,                 // set on catch rows
      images_shown:      !(isCatch && row.catch_mode === 'no_images'),
      scene_id:          row.scene_id,
      category:          row.category,
      a_is_left:         row.a_is_left,
      left_path:         row.left_path,
      right_path:        row.right_path,
      file_a:            row.file_a,
      file_b:            row.file_b,
      couple:            row.couple,
      pred_sat:          row.pred_sat,
      pred_fog:          row.pred_fog,
      d_sat:             row.d_sat,
      d_fog:             row.d_fog,
      z_sat:             row.z_sat,
      z_fog:             row.z_fog,
      mag_bin:           row.mag_bin,
      N_corpus:          row.N_corpus,
      N_orig:            row.N_orig,
      includes_original: row.includes_original,
      display_px:        CONFIG.display.image_px,
      // Practice display, set by pairs.js on practice rows; these defaults
      // stand on main and catch rows.
      practice_feedback: false,              // feedback screen after this trial
      feedback_display:  '',                 // 'chosen_only' | 'outline' | ''
      arrows_shown:      false,              // arrow keys under the images
    };
  }

  // -----------------------------------------------------------------------
  // After an image trial: the side, and the chosen IMAGE (A or B) from the
  // side and a_is_left. rt is in milliseconds from the moment both images
  // were shown (images_shown_ts; jsPsychPairChoice in pair-images.js), and
  // rt_from_trial_start from the trial screen. There is no time limit, so no_response should never be true;
  // it is recorded so that a key-handling fault would show.
  // -----------------------------------------------------------------------
  function finishPairTrial(data) {
    if (data.images_failed !== true) data.images_failed = false;
    data.response_key  = data.response;             // raw, as jsPsych gave it
    data.response_side = keyToSide(data.response);
    data.no_response   = (data.response_side === null);
    if (data.response_side === null || typeof data.a_is_left !== 'boolean') {
      data.chosen = null;
    } else {
      var leftIsA = data.a_is_left;
      data.chosen = ((data.response_side === 'left') === leftIsA) ? 'A' : 'B';
    }
  }

  // -----------------------------------------------------------------------
  // After a catch trial: the single keypress scored against the target
  // (design.json, by block position). No image is chosen: chosen is null.
  // rt is from the end of the lockout. A left or right press
  // (catch_pressed_side) means the trained side-choosing response fired
  // without reading.
  // -----------------------------------------------------------------------
  function finishCatchTrial(data) {
    var pressed = (data.response === null || data.response === undefined)
      ? null : String(data.response).toLowerCase();
    var target  = String(data.catch_target).toLowerCase();

    data.response_key       = data.response;
    data.response_side      = keyToSide(data.response);
    data.chosen             = null;
    data.catch_correct      = (pressed === target);
    data.no_response        = (pressed === null);
    data.catch_pressed_side = (data.response_side !== null);

    var p = data.block_position;
    if (_catchFail[p] === null) { _catchFail[p] = 0; _catchShown[p] = 0; }
    _catchShown[p] += 1;
    if (!data.catch_correct) _catchFail[p] += 1;
  }

  // -----------------------------------------------------------------------
  // Filename for the uploaded file, the group first so the two groups can
  // be told apart without opening the files:
  //     <group>_<participant_id>_<stimulus_set>_<session start>_saved<save time>.csv
  //     e.g. participant_R_9rJJWk01c767jE8_v5c_180_2026-11-30T14-12-40_saved2026-11-30T14-58-03.csv
  // (Pavlovia adds its own parts around this: see the save node in main.js.)
  // -----------------------------------------------------------------------
  //
  // dev.html sessions start with dev_ (on every platform, and inside the
  // name Pavlovia builds), so they stand out without opening them:
  //     dev_participant_Z_21121989_v5c_180_2026-11-30T14-12-40_saved2026-11-30T14-20-11.csv
  //   <phase>_<group>_<sona_id or participant ID>_<set>_<session start>_saved<save time>.csv
  // (both times Japan time), with dev_ in front on dev.html, and no
  // <phase>_ when the session has no link code (dev.html ?group= and
  // ?slot=). The SONA ID for a study-code (SONA) session, else the
  // participant ID. The save time (saveStamp) makes every save's name new.
  function sessionFilename(participantId) {
    return _fileName(Loader.sonaId() || participantId);
  }
  function _fileName(identifier) {
    return _namePrefix() + identifier + '_' + Loader.stimulusSet() + '_' + sessionStamp() +
           '_saved' + saveStamp() + '.csv';
  }

  // The contact file:
  //   <phase>_<group>_contact_<sona_id or participant ID>_<session start>_saved<upload time>.csv
  // with the same dev_ and phase rules; the upload time is when this file
  // is made (the ID screen), so a second upload never reuses a name.
  function contactFilename(participantId) {
    return _namePrefix() + 'contact_' + (Loader.sonaId() || participantId) + '_' +
           sessionStamp() + '_saved' + _jstStamp(new Date()) + '.csv';
  }
  // A contact file's name masked: the identifier replaced by "*****".
  function maskContactName(filename, participantId) {
    var ident = Loader.sonaId() || participantId;
    return String(filename).replace('_contact_' + ident + '_', '_contact_*****_');
  }

  // The partial file of an older session that is started again (main.js,
  // CONFIG.progress.max_resume_hours): its rows so far, sent as an
  // encrypted backup:
  //   <phase>_<group>_<sona_id or participant ID>_<set>_<its session start>_partial<now>.csv
  function partialFilename(identifier, oldStartISO) {
    var start = oldStartISO ? new Date(oldStartISO) : new Date();
    if (isNaN(start.getTime())) start = new Date();
    return _namePrefix() + identifier + '_' + Loader.stimulusSet() + '_' + _jstStamp(start) +
           '_partial' + _jstStamp(new Date()) + '.csv';
  }

  function _namePrefix() {
    var phase = Loader.linkPhase();
    return devPrefix() + (phase ? phase + '_' : '') + (Loader.group() || 'nogroup') + '_';
  }

  // 'dev_' on dev.html, '' on index.html: the start of every file name.
  function devPrefix() { return window.DEV_MODE ? 'dev_' : ''; }

  // The name the response file is saved under (recorded as
  // data_filename). Every save has its own (the save time); resumes are
  // counted in resume_count.
  function dataFilename(participantId) {
    return sessionFilename(participantId || 'NOID');
  }
  // The same name with the participant identifier (sona_id or participant
  // ID) replaced by "*****": for the save notification (notify.js).
  function maskedDataFilename() {
    return _fileName('*****');
  }

  // For resuming (progress.js): the times and counts later screens use.
  function state() {
    return {
      sessionStart: _sessionStart ? _sessionStart.toISOString() : null,
      taskStart:    _taskStart ? _taskStart.toISOString() : null,
      taskEnd:      _taskEnd ? _taskEnd.toISOString() : null,
      catchFail:    _catchFail,
      catchShown:   _catchShown,
    };
  }
  function restore(s) {
    _sessionStart = s.sessionStart ? new Date(s.sessionStart) : _sessionStart;
    _taskStart    = s.taskStart ? new Date(s.taskStart) : null;
    _taskEnd      = s.taskEnd ? new Date(s.taskEnd) : null;
    _catchFail    = s.catchFail  || _catchFail;
    _catchShown   = s.catchShown || _catchShown;
  }

  return {
    stampSessionStart: stampSessionStart,
    stampSlot:         stampSlot,
    stampParticipant:  stampParticipant,
    stampSessionEnd:   stampSessionEnd,
    keyToSide:         keyToSide,
    stampWordRatings:  stampWordRatings,
    pairTrialData:     pairTrialData,
    finishPairTrial:   finishPairTrial,
    stampImageSummary: stampImageSummary,
    finishCatchTrial:  finishCatchTrial,
    markBlockStart:    markBlockStart,
    markBlockEnd:      markBlockEnd,
    markRest:          markRest,
    sessionFilename:   sessionFilename,
    contactFilename:   contactFilename,
    devPrefix:         devPrefix,
    dataFilename:      dataFilename,
    maskedDataFilename: maskedDataFilename,
    maskContactName:   maskContactName,
    partialFilename:   partialFilename,
    saveStamp:         saveStamp,
    state:             state,
    restore:           restore,
    sessionStamp:      sessionStamp,
    sessionStartISO:   sessionStartISO,
    sessionTs:         sessionTs,
    markTaskStart:     markTaskStart,
    markTaskEnd:       markTaskEnd,
  };
})();
