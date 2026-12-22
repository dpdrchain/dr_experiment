/* =========================================================================
 * participant-id.js — who is running the session.
 *
 * ONE SCREEN asks for everything at the start:
 *
 *   Participant ID   Typed by the participant. index.html links carry
 *                    only a code (?code=), never the ID, so every
 *                    participant sees the variant below for a link
 *                    without an ID. dev.html still pre-fills it from ?pid=.
 *   Name             optional
 *   Email            optional
 *
 * Each field can be switched off in CONFIG.participant. If all three are
 * off, the screen is skipped.
 *
 * THE ID links the session to the participant's CDS-29 score. It is
 * checked as it is typed: an invalid ID blocks the Continue button with a
 * message in the participant's language. Test IDs
 * (CONFIG.participant.superuser_ids) are accepted too, and flag every row
 * is_test = true, as does a session started with a test code (link_phase
 * 'test').
 *
 * COMPLETION CHECK ON THE TYPED ID (index.html, a second safeguard after
 * the check of the link itself in main.js): a typed ID that has completed
 * the study in this browser sees only the completion message, nothing
 * uploaded. Except: the superuser IDs, and any session whose link code is
 * a test code.
 *
 * A SONA SESSION (a study code with a sona_id, Loader.sonaId()): the ID
 * field is filled with the sona_id and read-only (greyed), the ID check
 * accepts it (1 to 12 letters or digits, as the sona_id), and it is the
 * participant ID recorded (id_source 'sona'). Name AND email are BOTH
 * required: the screen cannot be continued without them (T.need_contact),
 * and its text (T.body_sona) does not offer "an ID, or a name and email".
 * Sessions with an individual code keep the screen below unchanged.
 *
 * WITHOUT A VALID ?pid= IN THE LINK (and with allow_manual_id on and both
 * name and email collected) the participant must give EITHER a valid ID
 * OR both a name and a valid email address. The screen says giving all
 * three is best. A typed ID that is not valid still blocks Continue; to go
 * on without an ID the field must be left empty. Such a session gets a
 * unique ID, CONFIG.participant.no_id_prefix + '_' + 8 random characters,
 * used in both the response file and the contact file so they still link;
 * id_source = 'no_id'. With a valid ?pid= the ID is required as before and
 * name and email stay optional.
 *
 * NAME AND EMAIL are handled with care. Where they go depends on
 * Platform.contactStorage() (CONFIG.participant.contact_storage):
 *
 * 'datapipe' (GitHub Pages, and local runs):
 *   - they are REMOVED from the jsPsych data as soon as the screen ends, so
 *     they never appear in the response CSV uploaded to Zenodo;
 *   - they are uploaded straight away as a separate one-row CSV to a
 *     SEPARATE DataPipe experiment (the contact experiment of the
 *     session's phase, CONFIG.datapipe), so the file that identifies
 *     people can be restricted or deleted on its own;
 *   - the response data records only whether each was given, and whether
 *     the separate upload succeeded (contact_saved).
 *   Uploading at the start means contact details survive even if the
 *   participant abandons the session partway. The upload happens on every
 *   platform, including local and dev runs, so it can be tested quickly —
 *   those files are flagged is_test / is_dev.
 *
 * 'results_file' (Pavlovia):
 *   - the typed form answers are still removed (data.response = null), but
 *     name and email are kept as contact_name and contact_email on this
 *     screen's row only, and saved with the responses at the end, in the
 *     private Pavlovia project. Nothing is sent to DataPipe and
 *     contact_saved stays empty. A participant who abandons the session
 *     leaves nothing behind, contact details included.
 * ========================================================================= */

var ParticipantID = (function () {

  var _id           = null;
  var _superuser    = false;
  var _contactSaved = null;   // true / false once the upload returns
  var _contactReply = '';     // DataPipe's raw reply, shown in debug mode
  var _contactStatus = null;  // 'saved' / 'queued' / 'failed', for debug

  var _alreadyCompleted = false;   // this ID has completed the study (index.html)

  function get()          { return _id; }
  function alreadyCompleted() { return _alreadyCompleted; }

  // For resuming (progress.js).
  function state() {
    return { id: _id, superuser: _superuser, contactSaved: _contactSaved,
             contactStatus: _contactStatus };
  }
  function restore(s) {
    _id = s.id; _superuser = !!s.superuser;
    _contactSaved = s.contactSaved; _contactStatus = s.contactStatus;
    if (Progress.contactSavedBefore()) { _contactSaved = true; _contactStatus = _contactStatus || 'saved'; }
  }
  function isSuperuser()  { return _superuser; }
  // is_test: a superuser ID, a session started with a test code, or a
  // SONA test account (CONFIG.sona.test_ids) on a real link.
  function isTest() {
    return _superuser || (typeof Loader !== 'undefined' &&
                          (Loader.linkPhase() === 'test' || Loader.isTestSona()));
  }
  function contactSaved() { return _contactSaved; }
  function contactReply() { return _contactReply; }
  function contactStatus() { return _contactStatus; }

  function _describe(x) {
    if (x instanceof Error) return x.name + ': ' + x.message;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  }

  // Accepts both the current list and the older single-ID setting.
  function _superusers() {
    var P = CONFIG.participant || {};
    var list = (P.superuser_ids || []).slice();
    if (P.superuser_id) list.push(P.superuser_id);
    return list;
  }

  // -----------------------------------------------------------------------
  // Read ?pid= from the URL: dev.html only. index.html ignores ?pid= (its
  // links carry only a code), so there it is always null.
  // -----------------------------------------------------------------------
  function fromURL() {
    if (!window.DEV_MODE) return null;
    var params = new URLSearchParams(window.location.search);
    var raw = params.get('pid');
    return raw ? normalise(raw) : null;
  }

  // -----------------------------------------------------------------------
  // Clean up what was typed or pasted. Whitespace is stripped and a pasted
  // 'pid=' prefix is removed. Case is deliberately NOT touched: these IDs
  // are case-sensitive.
  // -----------------------------------------------------------------------
  function normalise(raw) {
    return String(raw)
      .trim()
      .replace(/^\??pid=/i, '')
      .replace(/\s+/g, '');
  }

  function isValid(candidate) {
    if (!candidate) return false;
    if (_superusers().indexOf(candidate) !== -1) return true;
    return new RegExp(CONFIG.participant.id_pattern).test(candidate);
  }

  function accept(candidate) {
    _id = candidate;
    _superuser = (_superusers().indexOf(candidate) !== -1);
    if (_superuser) {
      console.log('[ID] Test ID ' + candidate + ' — rows flagged is_test = true.');
    }
    return _id;
  }

  // -----------------------------------------------------------------------
  // Anonymous ID, used only when CONFIG.participant.collect_id is false.
  // Such sessions cannot be linked to a CDS-29 score — validate.js warns.
  // -----------------------------------------------------------------------
  // No look-alike characters (no 0/O, no 1/I), so an ID can be read out or
  // copied by hand without mistakes.
  var ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function _randomPart(n) {
    var out = '';
    var buf = null;
    if (window.crypto && window.crypto.getRandomValues) {
      buf = new Uint32Array(n);
      window.crypto.getRandomValues(buf);
    }
    for (var i = 0; i < n; i++) {
      var r = buf ? buf[i] / 4294967296 : Math.random();
      out += ID_CHARS.charAt(Math.floor(r * ID_CHARS.length));
    }
    return out;
  }

  function _anonymousId() {
    return 'ANON_' + _randomPart(8);
  }

  // -----------------------------------------------------------------------
  // ID for a participant who gave a name and email but no ID, e.g.
  // NOID_DRCHAIN26_7K3QX9PA. Unique per session; 32^8 (~10^12) values.
  // -----------------------------------------------------------------------
  function _noId() {
    var prefix = (CONFIG.participant && CONFIG.participant.no_id_prefix) || 'NOID';
    return prefix + '_' + _randomPart(8);
  }

  // A plausible email address — the same rule as the browser's own
  // type="email" check, so the two cannot disagree.
  function _emailOK(el) {
    return !!(el && el.value.trim() && el.validity && el.validity.valid);
  }

  function _escapeHTML(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function _card(title, body, hint) {
    return '<div class="card"><h2>' + title + '</h2>' + (body || '') +
           (hint ? '<p class="hint">' + hint + '</p>' : '') + '</div>';
  }

  // =======================================================================
  // The separate contact upload
  // =======================================================================

  // One CSV field: quoted if it contains a comma, quote or line break, so a
  // name like 'Zarco, Mario' or one with quotes cannot break the file.
  function _csvField(v) {
    var s = (v === null || v === undefined) ? '' : String(v);
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  // DataPipe replies in one of three ways:
  //
  //   'saved'   {message: 'Success'}                 — on Zenodo now
  //   'queued'  {message: 'Data received. OSF upload
  //              will be retried automatically.'}    — DataPipe HAS the
  //             file; the store was slow or briefly down and DataPipe keeps
  //             retrying on its own. The data is safe.
  //   'failed'  anything else, including an {error: ...} reply
  //
  // The plugin marks a NETWORK failure as success too (it returns the Error
  // object, which has no .error field), so the outcome is judged from the
  // message itself, never from the plugin's own success flag.
  function pipeStatus(result) {
    if (!result || result.error) return 'failed';
    var msg = String(result.message || '');
    if (msg === 'Success') return 'saved';
    if (/data received/i.test(msg)) return 'queued';
    return 'failed';
  }

  // Saved or queued both count: in either case DataPipe holds the file, so
  // the participant must NOT be sent to the download-and-email fallback.
  function pipeSucceeded(result) {
    return pipeStatus(result) !== 'failed';
  }

  // The contact file of this page, kept IN MEMORY only (never stored in
  // plaintext): { filename, csv }. When its upload fails, an ENCRYPTED copy
  // is made at once (save.js) and stored with the progress, so saving can
  // still send it after a reload (save.js, steps 2 and 3). _contactPromise
  // resolves when the first upload has returned.
  var _contactPending = null;
  var _contactPromise = null;

  function _contactFailed(filename, csv) {
    _contactSaved = false;
    _contactStatus = 'failed';
    if (typeof Progress !== 'undefined') Progress.noteContact(false, filename, null);
    if (typeof SaveFlow === 'undefined') return Promise.resolve();
    return SaveFlow.encrypt(csv).then(function (armored) {
      if (typeof Progress !== 'undefined') Progress.noteContact(false, filename, armored);
    }, function (e) {
      console.error('[Contact] could not encrypt the contact file for later', e);
    });
  }

  function _uploadContact(name, email) {
    // saved_at = when this file is uploaded (UTC). session_start_time is
    // the same value as in the response file, and the file name carries
    // the session start in Japan time — the same stamp as the response
    // file's name — so the two files of one session match.
    var stamp = new Date().toISOString();
    // group, link_phase and link_id as in the response file (link_phase
    // and link_id empty on dev.html without a code), at the end so the
    // earlier columns keep their places.
    var header = ['participant_id', 'sona_id', 'name', 'email', 'is_test', 'is_dev',
                  'stimulus_set', 'language', 'session_start_time', 'saved_at',
                  'group', 'link_phase', 'link_id'];
    var row = [_id, Loader.sonaId() || '', name, email, isTest(), !!window.DEV_MODE,
               Loader.stimulusSet(), Loader.language(),
               Record.sessionStartISO(), stamp,
               Loader.group() || '', Loader.linkPhase() || '', Loader.linkId() || ''];
    var csv = header.join(',') + '\n' + row.map(_csvField).join(',') + '\n';
    var filename = Record.contactFilename(_id);
    _contactPending = { filename: filename, csv: csv };

    if (typeof jsPsychPipe === 'undefined' || !jsPsychPipe.saveData) {
      console.error('[Contact] DataPipe plugin not loaded — contact not saved yet.');
      _contactPromise = _contactFailed(filename, csv);
      return;
    }

    // <phase>_<group>_contact_<sona_id or participant_id>_<session start,
    // Japan time>.csv, with dev_ in front on dev.html (Record).
    _contactPromise = Promise.resolve().then(function () {
      return jsPsychPipe.saveData(Platform.contactDatapipeId(), filename, csv);
    }).then(function (result) {
      _contactReply = _describe(result);
      console.log('[Contact] upload ' + pipeStatus(result), result);
      if (pipeStatus(result) === 'failed') return _contactFailed(filename, csv);
      _contactStatus = pipeStatus(result);
      _contactSaved  = true;
      // Remembered in the stored progress, so a resumed session never
      // uploads the contact file a second time.
      if (typeof Progress !== 'undefined') Progress.noteContact(true, filename);
    }, function (err) {
      _contactReply = _describe(err);
      console.error('[Contact] upload failed', err);
      return _contactFailed(filename, csv);
    });
  }

  // For saving (save.js): what is left to do for the contact file, or null
  // when nothing (no contact file, kept in the response file, or saved).
  //   { filename, csv (this page only, else null), encrypted (stored
  //     encrypted copy, or null), pending (the first upload has not
  //     returned yet: a promise) }
  function contactToSave() {
    if (_contactSaved === true) return null;
    var st = (typeof Progress !== 'undefined') ? Progress.storedContact() : null;
    if (st && st.saved) return null;
    if (_contactPending) {
      return { filename: _contactPending.filename, csv: _contactPending.csv,
               encrypted: (st && st.encrypted) || null,
               pending: (_contactStatus === null && _contactPromise) ? _contactPromise : null };
    }
    if (st && st.filename && st.encrypted) {
      return { filename: st.filename, csv: null, encrypted: st.encrypted, pending: null };
    }
    return null;
  }
  // save.js reports the contact file's outcome: 'datapipe' (saved at the
  // end, step 1), 'apps_script' (step 2) or 'download' (step 3).
  function contactSavedBy(route, reply) {
    if (route === 'datapipe' || route === 'apps_script') {
      _contactSaved = true;
      _contactStatus = route === 'datapipe' ? 'saved' : 'apps_script';
      if (typeof Progress !== 'undefined' && _contactPending) Progress.noteContact(true, _contactPending.filename);
    } else {
      _contactStatus = 'download';
    }
    if (reply) _contactReply = reply;
  }

  // =======================================================================
  // The screen
  // =======================================================================

  function buildNodes(jsPsych) {
    var T        = Loader.text().id;
    var P        = CONFIG.participant;
    var askId    = !!P.collect_id;
    var askName  = !!P.collect_name;
    var askEmail = !!P.collect_email;
    var sonaId   = (typeof Loader !== 'undefined') ? Loader.sonaId() : null;
    var sona     = !!(sonaId && askId);
    var urlId    = sona ? sonaId : fromURL();
    var urlValid = sona ? true : !!(urlId && isValid(urlId));

    // --- ID switched off: anonymous ID ------------------------------------
    if (!askId) {
      accept(_anonymousId());
      console.warn('[ID] collect_id is off — anonymous ID ' + _id +
                   '. This session cannot be linked to a CDS-29 score.');
    }

    // --- Nothing to ask ----------------------------------------------------
    if (!askId && !askName && !askEmail) return [];

    // --- No usable ID in the link and typing is not allowed: stop ---------
    if (askId && !urlValid && !P.allow_manual_id) {
      return [{
        type: jsPsychHtmlKeyboardResponse,
        stimulus: _card(T.missing_title, T.missing_body),
        choices: 'NO_KEYS',
        data: { block: 'participant_id', id_source: 'missing' },
      }];
    }

    // --- The form ----------------------------------------------------------
    // No valid ID in the link: the participant may give a name AND email
    // instead of an ID (needs both fields, and typed entry allowed).
    var contactInstead = !sona && askId && !urlValid && !!P.allow_manual_id &&
                         askName && askEmail;

    var inResultsText = (Platform.contactStorage() === 'results_file');

    var fields = '<div class="contact-fields">';
    if (askId) {
      // Read-only when the link supplied a valid ID and typing is not
      // allowed; otherwise editable, pre-filled from the link if present.
      // Validity is set by check() below, not by `required`, because
      // without a link ID an empty field can be valid.
      // A SONA session: always the sona_id, read-only (greyed, CSS), no
      // R_ hint.
      var locked = sona || (urlValid && !P.allow_manual_id);
      fields +=
        '<label>' + (sona ? T.id_label_sona : T.id_label) +
        '<input type="text" name="pid" id="pid-input" ' +
        'autocomplete="off" autocapitalize="off" spellcheck="false" ' +
        (locked ? 'readonly aria-readonly="true" ' : '') +
        'value="' + (urlId ? _escapeHTML(urlId) : '') + '">' +
        (sona ? '' : '<span class="field-hint">' + T.id_hint + '</span>') + '</label>';
    }
    var plain = contactInstead || sona;      // no "(optional)" on the labels
    if (askName) {
      fields += '<label>' + (plain ? T.name_label_plain : T.name_label) +
                '<input type="text" name="contact_name" id="contact-name" ' +
                'autocomplete="name" maxlength="120"' + (sona ? ' required' : '') + '></label>';
    }
    if (askEmail) {
      // type="email": the browser rejects a malformed address on submit.
      // An EMPTY field is allowed by the browser; whether it may be empty
      // is decided by check() below (required in a SONA session).
      fields += '<label>' + (plain ? T.email_label_plain : T.email_label) +
                '<input type="email" name="contact_email" id="contact-email" ' +
                'autocomplete="email" maxlength="200"' + (sona ? ' required' : '') + '></label>';
    }
    fields += '</div>';

    var formNode = {
      type: jsPsychSurveyHtmlForm,
      // The *_results_file texts say where name and email are kept on
      // Pavlovia (with the responses, not separately).
      preamble: '<div class="card contact-card"><h2>' + T.title + '</h2>' +
                (sona ? T.body_sona : contactInstead
                  ? (inResultsText ? T.body_no_pid_results_file : T.body_no_pid)
                  : ((askId ? T.body : '') +
                     ((askName || askEmail)
                       ? (inResultsText ? T.optional_note_results_file
                                        : T.optional_note)
                       : ''))) +
                // Every variant: personal details stay with the team.
                T.privacy +
                '</div>',
      html: fields,
      button_label: T.button,
      autofocus: sona ? (askName ? 'contact-name' : '') : (askId ? 'pid-input' : ''),
      data: { block: 'participant_id' },

      // Check as it is typed. The browser blocks Continue and shows the
      // message next to the ID field, in the participant's language.
      //   - a typed ID that is not valid   -> T.invalid (always)
      //   - empty ID, link had a valid ID  -> T.invalid (ID required)
      //   - empty ID, no link ID           -> valid only with a name AND a
      //                                       valid email, else
      //                                       T.need_id_or_contact
      //   - a SONA session: the ID is the sona_id (read-only, so the browser
      //     does not check it); the name and the email are both required,
      //     each field blocking Continue with T.need_contact while empty (a
      //     malformed address gets the browser's own email message)
      on_load: function () {
        var input = document.getElementById('pid-input');
        if (!input) return;
        var nameEl  = document.getElementById('contact-name');
        var emailEl = document.getElementById('contact-email');
        if (sona) {
          var checkContact = function () {
            if (nameEl) nameEl.setCustomValidity(nameEl.value.trim() ? '' : T.need_contact);
            if (emailEl) emailEl.setCustomValidity(emailEl.value.trim() ? '' : T.need_contact);
          };
          [nameEl, emailEl].forEach(function (el) {
            if (el) el.addEventListener('input', checkContact);
          });
          checkContact();
          return;
        }
        function check() {
          var v = normalise(input.value);
          var msg = '';
          if (v) {
            if (!isValid(v)) msg = T.invalid;
          } else if (!contactInstead) {
            msg = T.invalid;
          } else if (!(nameEl && nameEl.value.trim() && _emailOK(emailEl))) {
            msg = T.need_id_or_contact;
          }
          input.setCustomValidity(msg);
        }
        [input, nameEl, emailEl].forEach(function (el) {
          if (el) el.addEventListener('input', check);
        });
        check();
      },

      on_finish: function (data) {
        var r = data.response || {};

        var name  = askName  ? String(r.contact_name  || '').trim() : '';
        var email = askEmail ? String(r.contact_email || '').trim() : '';

        if (askId && sona) {
          // The sona_id, whatever the read-only field holds.
          data.id_entered = sonaId;
          data.id_valid   = true;
          data.id_source  = 'sona';
          accept(sonaId);
        } else if (askId) {
          var candidate = normalise(r.pid || '');
          data.id_entered = candidate;
          data.id_valid   = isValid(candidate);
          if (data.id_valid) {
            data.id_source = (urlId && candidate === urlId) ? 'url' : 'typed';
            accept(candidate);
          } else if (!candidate && contactInstead && name && email) {
            // No ID: a unique generated one, shared with the contact file.
            data.id_source = 'no_id';
            accept(_noId());
            console.log('[ID] No ID given — session ID ' + _id +
                        ' (linked to the person through the contact file).');
          } else {
            data.id_source = (urlId && candidate === urlId) ? 'url' : 'typed';
          }
        }

        // REMOVE everything typed from the response data, so name and email
        // can never reach the uploaded response file. (The ID is kept above as
        // id_entered.)
        data.response = null;
        data.contact_name_given  = askName  ? (name.length  > 0) : null;
        data.contact_email_given = askEmail ? (email.length > 0) : null;

        // Pavlovia: name and email stay in the response file, on this row
        // only (empty when not given).
        var inResults = (Platform.contactStorage() === 'results_file');
        if (inResults) {
          data.contact_name  = askName  ? name  : null;
          data.contact_email = askEmail ? email : null;
        }

        jsPsych.data.addProperties({
          contact_name_given:  data.contact_name_given,
          contact_email_given: data.contact_email_given,
        });

        // index.html: an ID that has already completed the study (this
        // browser's completion record). Nothing is uploaded; main.js then
        // shows only the completion message. Not for the superuser IDs,
        // nor in a session started with a test code.
        if (_id && !window.DEV_MODE && !_superuser && Loader.linkPhase() !== 'test' &&
            !Loader.isTestSona() && Progress.isIdCompleted(_id)) {
          _alreadyCompleted = true;
          return;
        }

        // Upload name/email only once the ID is accepted, so the contact
        // file is always linked to a real ID. Not again after a resume if
        // the upload already succeeded before the interruption.
        if (!inResults && _id && (name || email)) {
          if (Progress.contactSavedBefore()) {
            _contactSaved = true;
            _contactStatus = _contactStatus || 'saved';
            data.contact_upload_skipped = true;
            console.log('[Contact] already uploaded before the interruption; not repeated.');
          } else {
            _uploadContact(name, email);
          }
        }
      },
    };

    // Safety net: the in-browser check above should make this unreachable,
    // but if an invalid ID ever gets through, say so and ask again.
    var retry = {
      timeline: [{
        type: jsPsychHtmlKeyboardResponse,
        stimulus: _card(T.retry_title, T.retry_body, T.retry_hint),
        choices: [' '],
        data: { block: 'participant_id_retry' },
      }],
      conditional_function: function () { return _id === null; },
    };

    return [{
      timeline: [formNode, retry],
      loop_function: function () { return _id === null; },
    }];
  }

  return {
    get:           get,
    alreadyCompleted: alreadyCompleted,
    state:         state,
    restore:       restore,
    isSuperuser:   isSuperuser,
    isTest:        isTest,
    isValid:       isValid,
    normalise:     normalise,
    fromURL:       fromURL,
    contactSaved:  contactSaved,
    contactToSave: contactToSave,
    contactSavedBy: contactSavedBy,
    contactReply:  contactReply,
    pipeSucceeded: pipeSucceeded,
    pipeStatus:    pipeStatus,
    contactStatus: contactStatus,
    buildNodes:    buildNodes,
  };
})();
