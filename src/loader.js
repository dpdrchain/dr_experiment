/* =========================================================================
 * loader.js — fetches the package, reads the link parameters, and exposes
 * the active text set.
 *
 * Reads, for the active package (v5c_180):
 *   data/sets/<set>/design.json       the design: counts, groups and their
 *                                     episodes, lists, practice files and
 *                                     settings, catch targets per block
 *                                     position, breaks
 *   data/sets/<set>/assignment.json   per group, 64 slots, each naming for
 *                                     block positions 1 and 2 the episode,
 *                                     the set, the list and the practice file
 *   data/sets/<set>/lists/<list>.json all 8 lists (1.4 MB together), so
 *                                     validate.js can check the whole
 *                                     package; the session uses the two its
 *                                     slot names
 *   data/sets/<set>/practice/block1.json, block2.json
 *   data/sets/<set>/preload.json      every image a list or practice row
 *                                     shows (catch rows show none)
 *
 * The package is a FROZEN copy of the registered package. Nothing here (or
 * anywhere) reorders, resamples or rewrites it: each list is presented in
 * file order, with the sides it gives.
 *
 * Also reads the public link-code file, CONFIG.data.link_codes_file
 * (data/links/codes.json), and opens the link's code (link-code.js).
 *
 * The active package comes from CONFIG.data.set; on dev.html ?set=<name>
 * in the URL overrides it (only names in available_sets).
 *
 * LINK PARAMETERS read here, so every module sees the same values.
 *
 * index.html (participants): ONLY these.
 *   ?code=<code>          REQUIRED. Opened against the public file: gives
 *                         link_id, link phase (test / pilot / main), group
 *                         and, for an individual code, the slot. Missing,
 *                         unknown, malformed or tampered -> linkStatus()
 *                         'invalid', main.js shows the "invalid link"
 *                         screen. So does a valid code of a phase not
 *                         in CONFIG.active_phases (phaseActive). The file not loaded, or no crypto.subtle
 *                         -> 'unchecked', the "link could not be checked"
 *                         screen.
 *   ?sona_id=<code>       with a STUDY code only (SONA): the participant's
 *                         SONA survey code, 1 to 12 letters or digits.
 *                         Missing or anything else -> 'invalid'. Ignored
 *                         (never read or recorded) with an individual code.
 *                         The slot of a study-code session comes from
 *                         DataPipe after the ID screen (main.js, setSlot).
 *   ?lang=en|ja           language (overrides CONFIG.language)
 *   pid, group, slot, idate and set are IGNORED on index.html (and never
 *   recorded): the group and slot come from the code only, and
 *   interview_date is empty (it is added afterwards from the private table).
 *
 * dev.html: the old parameters, exactly as before, and ?code= as well
 * (when both are given, the code wins):
 *   ?group=participant|control, ?slot=<n> (a whole number, 1 or more;
 *   slot n uses row ((n - 1) mod 64) + 1 of the group's table),
 *   ?idate=YYYY-MM-DD (optional; invalid -> ''), ?pid=... (read by
 *   participant-id.js), ?set=, ?lang=.
 *
 * FILE:// DOES NOT WORK
 * ---------------------
 * fetch() cannot read local files when the page is opened directly from
 * disk — browsers treat file:// as a cross-origin request and block it.
 * To test locally, serve the folder over HTTP:
 *
 *     cd /path/to/repo && python3 -m http.server 8000
 *     then open http://localhost:8000/
 * ========================================================================= */

var Loader = (function () {

  var _data = {
    design:     null,   // design.json
    assignment: null,   // assignment.json
    lists:      {},     // list id -> rows, for every list in design.lists
    practice:   {},     // practice file path ('practice/block1.json') -> rows
    preload:    null,   // preload.json, a list of paths
  };

  function _param(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  // The parameters index.html ignores: on index.html they read as absent.
  var DEV_ONLY = ['pid', 'group', 'slot', 'idate', 'set'];
  function _linkParam(name) {
    if (!window.DEV_MODE && DEV_ONLY.indexOf(name) !== -1) return null;
    return _param(name);
  }

  // -----------------------------------------------------------------------
  // The link code (link-code.js). Filled by loadAll():
  //   status  'ok' | 'invalid' | 'unchecked' | 'none' (dev.html without
  //           ?code=)
  //   reason  why not 'ok' (console and debug box only)
  //   link    { link_id, phase, group, slot } when 'ok'
  // The code itself is never kept.
  // -----------------------------------------------------------------------
  var _link = { status: 'none', reason: '', link: null };
  var _codesFile = { path: '', loaded: false, error: '', problems: [], count: 0 };

  function _codeGiven() {
    var c = _param('code');
    return c !== null && c !== undefined;
  }

  // -----------------------------------------------------------------------
  // Active package. A name not in CONFIG.data.available_sets is rejected
  // HERE, before any fetch, with a message naming the valid ones.
  // -----------------------------------------------------------------------
  function _activeSet() {
    var override = _linkParam('set');
    var name = override || CONFIG.data.set;
    var known = CONFIG.data.available_sets || [];

    if (known.indexOf(name) === -1) {
      throw new Error(
        'Unknown stimulus set "' + name + '"' +
        (override ? ' (from ?set= in the URL)' : ' (from CONFIG.data.set)') +
        '. Available sets: ' + known.join(', ') + '.'
      );
    }
    return name;
  }

  function stimulusSet() { return _activeSet(); }

  function _setDir() {
    return CONFIG.data.sets_dir + _activeSet() + '/';
  }

  // -----------------------------------------------------------------------
  // Language and text.
  // -----------------------------------------------------------------------
  function _activeLanguage() {
    var lang = _param('lang') || CONFIG.language || 'en';
    return (lang === 'ja') ? 'ja' : 'en';
  }
  function text()     { return (_activeLanguage() === 'ja') ? TEXT_JA : TEXT_EN; }

  // CONFIG.researcher_contact as a mailto link (or as written, if it is not
  // an email address), and a text with {CONTACT} replaced by it.
  function contactHTML() {
    var c = (typeof CONFIG !== 'undefined' && CONFIG.researcher_contact) || '';
    if (/^[^@\s"<>]+@[^@\s"<>]+$/.test(c)) return '<a href="mailto:' + c + '">' + c + '</a>';
    return String(c).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  }
  function withContact(html) {
    return String(html === undefined || html === null ? '' : html).replace(/\{CONTACT\}/g, contactHTML());
  }
  function words()    { return (_activeLanguage() === 'ja') ? WORDS_JA : WORDS_EN; }
  function language() { return _activeLanguage(); }

  // -----------------------------------------------------------------------
  // Group, from ?group=. Exact match against CONFIG.groups; anything else
  // is null, and main.js refuses to start. Deliberately no default.
  // -----------------------------------------------------------------------
  function group() {
    if (_link.status === 'ok') {
      var lg = _link.link.group;
      return ((CONFIG.groups || []).indexOf(lg) !== -1) ? lg : null;
    }
    if (!window.DEV_MODE || _codeGiven()) return null;     // index.html: the code only
    var g = _linkParam('group');
    return (g && (CONFIG.groups || []).indexOf(g) !== -1) ? g : null;
  }

  // From the link code: link_id and its phase ('test', 'pilot', 'main').
  // null on dev.html without ?code=.
  function linkId()    { return _link.status === 'ok' ? _link.link.link_id : null; }
  function linkPhase() { return _link.status === 'ok' ? _link.link.phase : null; }
  function linkStatus() { return { status: _link.status, reason: _link.reason }; }

  // CONFIG.active_phases: is this phase in use? A missing or malformed
  // list counts as empty (every code refused on index.html; validate.js
  // reports it as an error).
  function phaseActive(phase) {
    var a = CONFIG.active_phases;
    return Array.isArray(a) && a.indexOf(phase) !== -1;
  }
  function _activeList() {
    var a = CONFIG.active_phases;
    return Array.isArray(a) ? (a.length ? a.join(', ') : 'empty') : 'not set';
  }

  // A study code (one per SONA study): phase and group, no slot.
  function isStudy() { return _link.status === 'ok' && _link.link.kind === 'study'; }

  // The SONA survey code (?sona_id=), with a study code only: 1 to 12
  // letters or digits, or null. Read the same way as SONA's
  // jsPsych.data.urlVariables()['sona_id'] (the value after sona_id=).
  var SONA_ID_RE = /^[A-Za-z0-9]{1,12}$/;
  function _sonaRaw() { return _param('sona_id'); }
  function sonaId() {
    if (!isStudy()) return null;
    var v = _sonaRaw();
    return (v !== null && SONA_ID_RE.test(v)) ? v : null;
  }
  // Why a study code's sona_id is not usable ('' when it is).
  function sonaProblem() {
    if (!isStudy()) return '';
    var v = _sonaRaw();
    if (v === null || v === '') return 'no sona_id in the link (a study code needs one)';
    if (!SONA_ID_RE.test(v)) return 'sona_id is not 1 to 12 letters or digits';
    return '';
  }

  // A SONA test account (CONFIG.sona.test_ids) on a study code: the
  // session runs exactly like a real one, but is marked is_test.
  function isTestSona() {
    var ids = (CONFIG.sona && CONFIG.sona.test_ids) || [];
    var id = sonaId();
    return !!id && ids.map(String).indexOf(String(id)) !== -1;
  }

  // The ONE study code allowed to run the short SONA test
  // (CONFIG.sona.short_test_link_id). It works only on dev.html with
  // ?preset=short (main.js refuses it on index.html, the dev menu without
  // the preset); there it returns to SONA like a real session.
  function isShortTestCode() {
    var id = CONFIG.sona && CONFIG.sona.short_test_link_id;
    return !!id && isStudy() && linkId() === id;
  }
  function isSonaShortTest() {
    return !!window.DEV_MODE && isShortTestCode() && _param('preset') === 'short';
  }

  // What marks this link as done, and keys its stored progress: the
  // link_id; for a study code (everyone in a SONA study shares it) the
  // link_id plus the sona_id.
  function completionKey() {
    var id = linkId();
    if (!id) return null;
    return isStudy() ? id + '|sona:' + (sonaId() || '') : id;
  }
  function codesFile() { return _codesFile; }

  // Pick the active group's version of a group-dependent string. Plain
  // strings pass through.
  function byGroup(value) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      var g = group();
      return (g && value[g] !== undefined) ? value[g] : '';
    }
    return value;
  }

  // Pick one episode's version of an episode-dependent string
  // ('derealization' / 'ordinary' / 'expectation'). Plain strings pass
  // through.
  function byEpisode(value, episode) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return (value[episode] !== undefined) ? value[episode] : '';
    }
    return value;
  }

  // -----------------------------------------------------------------------
  // Slot, from ?slot=. Only a plain whole number of 1 or more, digits only,
  // is valid: '0', '-3', '2.5', '1e2', 'abc', '', a slot with spaces
  // (including '+4', which a query string reads as ' 4') and a missing slot
  // are all null, and main.js refuses to start ("incomplete link").
  // Leading zeros are allowed ('007' is slot 7).
  // -----------------------------------------------------------------------
  // A study-code session's slot, set once DataPipe has answered (main.js),
  // or restored from the stored progress: { slot, source, condition,
  // offset } (offset: the counter offset applied, CONFIG.datapipe.
  // slot_offsets; 0 for the test experiment).
  var _assigned = null;
  function setSlot(n, source, condition, offset) {
    _assigned = { slot: n, source: source, condition: (condition === undefined) ? null : condition,
                  offset: (offset === undefined) ? null : offset };
  }
  function slotState() { return _assigned; }
  function restoreSlot(st) {
    if (st && typeof st.slot === 'number' && st.slot >= 1) _assigned = st;
  }
  // Where the slot came from: 'code' (an individual code), 'datapipe' (a
  // study code: DataPipe's condition counter), 'url' (dev.html ?slot=).
  function slotSource() {
    if (isStudy()) return _assigned ? _assigned.source : null;
    if (_link.status === 'ok') return 'code';
    return slot() ? 'url' : null;
  }
  function datapipeCondition() {
    return (isStudy() && _assigned) ? _assigned.condition : null;
  }
  // The counter offset applied to this session's slot, or null when the
  // slot did not come from DataPipe's counter.
  function slotOffset() {
    if (!(isStudy() && _assigned && _assigned.source === 'datapipe')) return null;
    return (typeof _assigned.offset === 'number') ? _assigned.offset : 0;
  }

  function slot() {
    if (isStudy()) return _assigned ? _assigned.slot : null;
    if (_link.status === 'ok') return _link.link.slot;
    if (!window.DEV_MODE || _codeGiven()) return null;     // index.html: the code only
    var raw = _linkParam('slot');
    if (raw === null) return null;
    if (!/^[0-9]+$/.test(raw)) return null;
    var n = parseInt(raw, 10);
    return (n >= 1 && n <= Number.MAX_SAFE_INTEGER) ? n : null;
  }

  // Slot n -> row ((n - 1) mod rows) + 1 of the group's table.
  function assignmentRowNumber(n) {
    var per = (_data.assignment && _data.assignment.slots_per_group) ||
              (_data.design && _data.design.assignment &&
               _data.design.assignment.slots_per_group);
    if (!n || !per) return null;
    return ((n - 1) % per) + 1;
  }

  // The group's assignment row for this session's slot, or null.
  function assignment() {
    var g = group(), n = slot();
    if (!g || !n || !_data.assignment) return null;
    var rowNo = assignmentRowNumber(n);
    var table = (_data.assignment.groups || {})[g] || [];
    for (var i = 0; i < table.length; i++) {
      if (table[i].slot === rowNo) return table[i];
    }
    return null;
  }

  // -----------------------------------------------------------------------
  // Interview date, from ?idate=YYYY-MM-DD. Must be a real calendar date.
  // '' when absent or invalid.
  // -----------------------------------------------------------------------
  function interviewDate() {
    var raw = _linkParam('idate');              // always '' on index.html
    if (!raw) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    if (m) {
      var y = +m[1], mo = +m[2], d = +m[3];
      var dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 &&
          dt.getUTCDate() === d) {
        return m[0];
      }
    }
    console.warn('[Loader] ?idate="' + raw + '" is not a valid YYYY-MM-DD ' +
                 'date — interview_date left empty.');
    return '';
  }

  // 'stimuli/xxx.png' -> 'data/sets/<set>/stimuli/xxx.png'. Case-sensitive
  // on GitHub Pages as on Linux.
  function imageURL(relativePath) {
    return _setDir() + relativePath;
  }

  // -----------------------------------------------------------------------
  // Fetch one JSON file, with a useful error if it is missing.
  // -----------------------------------------------------------------------
  function _fetchJSON(path) {
    return fetch(path).then(function (response) {
      if (!response.ok) {
        throw new Error(
          'Could not load ' + path + ' (HTTP ' + response.status + '). ' +
          'Check the file exists and the path in CONFIG.data is correct.'
        );
      }
      return response.json();
    }).catch(function (err) {
      if (window.location.protocol === 'file:') {
        throw new Error(
          'Could not load ' + path + ' because the page was opened from ' +
          'disk (file://). Serve the folder over HTTP instead:\n\n' +
          '    python3 -m http.server 8000\n\n' +
          'then open http://localhost:8000/'
        );
      }
      throw err;
    });
  }

  // -----------------------------------------------------------------------
  // Load everything: design.json first (it names the other files), then
  // the assignment table, every list, both practice files and the preload
  // list, in parallel.
  // -----------------------------------------------------------------------
  function loadAll() {
    var dir;
    try {
      dir = _setDir();                 // throws on an unknown set name
    } catch (e) {
      return Promise.reject(e);
    }

    return Promise.all([_fetchJSON(dir + 'design.json'), _loadLink()]).then(function (first) {
      var design = first[0];
      _data.design = design;
      var listIds = Object.keys(design.lists || {});
      var practiceFiles = [];
      var P = design.practice || {};
      Object.keys(P).forEach(function (k) {
        if (practiceFiles.indexOf(P[k]) === -1) practiceFiles.push(P[k]);
      });
      var assignFile = (design.assignment && design.assignment.file) || 'assignment.json';

      return Promise.all([
        _fetchJSON(dir + assignFile),
        _fetchJSON(dir + 'preload.json'),
        Promise.all(listIds.map(function (id) {
          return _fetchJSON(dir + design.lists[id].file);
        })),
        Promise.all(practiceFiles.map(function (f) { return _fetchJSON(dir + f); })),
      ]).then(function (r) {
        _data.assignment = r[0];
        _data.preload    = r[1];
        _data.lists = {};
        listIds.forEach(function (id, i) { _data.lists[id] = r[2][i]; });
        _data.practice = {};
        practiceFiles.forEach(function (f, i) { _data.practice[f] = r[3][i]; });

        if (CONFIG.debug) {
          var a = assignment();
          console.log('[Loader] package "' + _activeSet() + '" (' +
                      (design.version || '?') + '): ' + listIds.length +
                      ' lists, ' + practiceFiles.length + ' practice files, ' +
                      (_data.preload || []).length + ' images; link ' + _link.status +
                      (_link.status === 'ok' ? ' (' + _link.link.link_id + ')' : '') +
                      (_link.reason ? ' [' + _link.reason + ']' : '') + '; group = ' +
                      (group() || 'MISSING') + ', slot = ' + (slot() || 'MISSING') +
                      (a ? ' -> row ' + a.slot + ' (' + a.blocks.map(function (b) {
                        return b.position + ': ' + b.episode + '/' + b.list;
                      }).join(', ') + ')' : '') +
                      ', language = ' + _activeLanguage());
        }
        return _data;
      });
    });
  }

  // -----------------------------------------------------------------------
  // The public link-code file, and the link's code. Never rejects: a file
  // that cannot be loaded leaves the link 'unchecked' (and validate.js
  // warns, or refuses a production session).
  // -----------------------------------------------------------------------
  function _loadLink() {
    var path = (CONFIG.data && CONFIG.data.link_codes_file) || 'data/links/codes.json';
    _codesFile = { path: path, loaded: false, error: '', problems: [], count: 0 };
    var given = _codeGiven();
    var fileP = fetch(path, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (pub) {
      _codesFile.loaded = true;
      _codesFile.problems = LinkCode.checkFile(pub);
      _codesFile.count = (pub && pub.codes && typeof pub.codes === 'object')
                         ? Object.keys(pub.codes).length : 0;
      return pub;
    }).catch(function (e) {
      _codesFile.error = (e && e.message) ? e.message : String(e);
      return null;
    });
    return fileP.then(function (pub) {
      if (!given && window.DEV_MODE) {
        _link = { status: 'none', reason: '', link: null };
        return;
      }
      return LinkCode.open(_param('code'), pub).then(function (r) {
        _link = { status: r.status, reason: r.reason || '', link: r.link || null };
        // index.html: a code of a phase not in CONFIG.active_phases is
        // refused like an invalid one (dev.html is not affected).
        if (r.status === 'ok' && !window.DEV_MODE && !phaseActive(r.link.phase)) {
          _link = { status: 'invalid', link: null,
                    reason: 'the phase of this code (' + r.link.link_id + ': ' + r.link.phase +
                            ') is not in CONFIG.active_phases (' + _activeList() + '); ' +
                            'add it to config.js before recruiting this phase' };
        }
        if (r.status !== 'ok') {
          console.warn('[Loader] link code ' + r.status + ': ' + r.reason +
                       (pub ? '' : ' (' + path + ': ' + _codesFile.error + ')'));
        }
      });
    });
  }

  // -----------------------------------------------------------------------
  // Accessors.
  // -----------------------------------------------------------------------
  function design()  { return _data.design; }
  function data()    { return _data; }
  function preload() { return _data.preload; }

  // The group's episodes, in the order design.json lists them.
  function episodes() {
    var g = group();
    var G = (_data.design && _data.design.groups) || {};
    return (g && G[g]) ? G[g].episodes.slice() : [];
  }

  // -----------------------------------------------------------------------
  // Practice settings for a block position, from design.json ONLY (there is
  // no override in config.js):
  //   practice_by_block[position - 1]                 trials before the block
  //   practice_feedback_by_block_position[position]   feedback: true / false
  //   practice_feedback_trials                        how many of a block's
  //                                                   practice trials (the
  //                                                   first n) get feedback
  //                                                   when it is on
  // A missing or invalid key is an ERROR, never a guess: these throw, naming
  // the key. validate.js reports the same before anything is shown, so a
  // participant never reaches a session built on a guessed practice.
  // -----------------------------------------------------------------------
  function _practiceError(what) {
    return new Error('design.json of package "' + _activeSet() + '" ' + what +
                     '. The practice cannot be set up; the package must state it.');
  }
  function practiceCount(position) {
    var d = _data.design && _data.design.practice_by_block;
    var n = Array.isArray(d) ? d[position - 1] : undefined;
    if (typeof n !== 'number' || n < 1 || Math.floor(n) !== n) {
      throw _practiceError('has no valid practice_by_block entry for block position ' +
                           position + ' (a whole number of 1 or more)');
    }
    return n;
  }
  function practiceFeedback(position) {
    var d = _data.design && _data.design.practice_feedback_by_block_position;
    var f = (d && typeof d === 'object') ? d[position] : undefined;
    if (typeof f !== 'boolean') {
      throw _practiceError('has no practice_feedback_by_block_position entry for ' +
                           'block position ' + position + ' (true or false)');
    }
    return f;
  }
  // How many of the block's practice trials get feedback: 0 when feedback is
  // off for the block, else practice_feedback_trials.
  function practiceFeedbackTrials(position) {
    var n = practiceCount(position);
    var k = _data.design && _data.design.practice_feedback_trials;
    if (typeof k !== 'number' || k < 0 || Math.floor(k) !== k || k > n) {
      throw _practiceError('has no valid practice_feedback_trials (a whole number ' +
                           'from 0 to the practice trials of a block, ' + n + ')');
    }
    return practiceFeedback(position) ? k : 0;
  }

  // Catch targets for a block position, from design.json.
  function catchTargets(position) {
    var c = (_data.design && _data.design.catch) || {};
    return ((c.targets_by_block_position || {})[position] || []).slice();
  }

  // Break points (after these block-local trial numbers), from design.json.
  function breaksAfter() {
    var t = (_data.design && _data.design.timing) || {};
    return (t.breaks_after_trial || []).slice();
  }

  // -----------------------------------------------------------------------
  // One block of this session, by position (1 or 2):
  //   { position, episode, set, list, practiceFile,
  //     rows        the list's 200 main rows, in file order (shortened to
  //                 CONFIG.limits.max_trials on dev.html only)
  //     practice    the practice rows (the first practiceCount(position)
  //                 rows of the file, which validate.js requires to be all
  //                 of them; shortened by max_practice on dev.html)
  //     feedback    practice feedback on/off
  //     feedbackTrials  how many of the practice trials (the first n) get
  //                 feedback: 0 when off
  //     targets     the catch targets, in order
  //     catchAdded  true when the short test link added the block's first
  //                 catch trial after a cut (limits.ensure_catch) }
  // null when the session has no valid assignment row.
  // -----------------------------------------------------------------------
  function block(position) {
    var a = assignment();
    if (!a) return null;
    var b = null;
    for (var i = 0; i < a.blocks.length; i++) {
      if (a.blocks[i].position === position) b = a.blocks[i];
    }
    if (!b) return null;

    var all  = (_data.lists[b.list] || []).slice();
    var rows = all;
    var prac = (_data.practice[b.practice] || []).slice(0, practiceCount(position));
    var lim = limits();
    var catchAdded = false;
    if (lim.max_trials   > 0) rows = all.slice(0, lim.max_trials);
    if (lim.max_practice > 0) prac = prac.slice(0, lim.max_practice);
    // Short test link (limits.ensure_catch): a block cut before its first
    // catch trial gets that catch trial as one extra trial right after the
    // last kept one. It keeps its own trial number and, being the block's
    // first catch, the block's first catch target.
    if (lim.max_trials > 0 && lim.ensure_catch &&
        !rows.some(function (r) { return r.trial_type === 'catch'; })) {
      for (var c = 0; c < all.length; c++) {
        if (all[c].trial_type === 'catch') { rows = rows.concat([all[c]]); catchAdded = true; break; }
      }
    }

    return {
      position:     position,
      episode:      b.episode,
      set:          b.set,
      list:         b.list,
      practiceFile: b.practice,
      rows:         rows,
      fullLength:   (_data.lists[b.list] || []).length,
      catchAdded:   catchAdded,
      practice:     prac,
      feedback:     practiceFeedback(position),
      feedbackTrials: practiceFeedbackTrials(position),
      targets:      catchTargets(position),
    };
  }

  // The test limits, honoured ONLY on dev.html. On index.html they are
  // always zero here (and validate.js refuses to start if they are set).
  function limits() {
    var L = CONFIG.limits || {};
    if (!window.DEV_MODE) return { max_trials: 0, max_practice: 0, ensure_catch: false };
    return { max_trials: L.max_trials || 0, max_practice: L.max_practice || 0,
             ensure_catch: !!L.ensure_catch };
  }

  // The images a block shows: its practice and main rows, catch rows
  // excluded (they show no images). Absolute URLs.
  function blockImageURLs(b) {
    var seen = {}, out = [];
    b.practice.concat(b.rows).forEach(function (t) {
      if (t.catch_mode === 'no_images') return;
      [t.left_path, t.right_path].forEach(function (p) {
        var u = imageURL(p);
        if (!seen[u]) { seen[u] = true; out.push(u); }
      });
    });
    return out;
  }

  // Every image in preload.json, as URLs, block 1's first, so the images
  // needed first arrive first.
  function preloadURLs() {
    var first = [];
    var b1 = block(1);
    if (b1) first = blockImageURLs(b1);
    var seen = {};
    first.forEach(function (u) { seen[u] = true; });
    var rest = (_data.preload || []).map(imageURL).filter(function (u) { return !seen[u]; });
    return first.concat(rest);
  }

  return {
    loadAll:             loadAll,
    data:                data,
    design:              design,
    preload:             preload,
    preloadURLs:         preloadURLs,
    blockImageURLs:      blockImageURLs,
    imageURL:            imageURL,
    stimulusSet:         stimulusSet,
    text:                text,
    words:               words,
    language:            language,
    group:               group,
    byGroup:             byGroup,
    byEpisode:           byEpisode,
    slot:                slot,
    assignmentRowNumber: assignmentRowNumber,
    assignment:          assignment,
    episodes:            episodes,
    block:               block,
    practiceCount:       practiceCount,
    practiceFeedback:    practiceFeedback,
    practiceFeedbackTrials: practiceFeedbackTrials,
    catchTargets:        catchTargets,
    breaksAfter:         breaksAfter,
    limits:              limits,
    interviewDate:       interviewDate,
    linkId:              linkId,
    linkPhase:           linkPhase,
    phaseActive:         phaseActive,
    linkStatus:          linkStatus,
    isStudy:             isStudy,
    sonaId:              sonaId,
    sonaProblem:         sonaProblem,
    isShortTestCode:     isShortTestCode,
    isSonaShortTest:     isSonaShortTest,
    completionKey:       completionKey,
    setSlot:             setSlot,
    slotState:           slotState,
    restoreSlot:         restoreSlot,
    slotSource:          slotSource,
    datapipeCondition:   datapipeCondition,
    slotOffset:          slotOffset,
    contactHTML:         contactHTML,
    withContact:         withContact,
    isTestSona:          isTestSona,
    codesFile:           codesFile,
  };
})();
