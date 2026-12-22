/* =============================================================================
 * src/save.js: saving the data at the end of a session (normal end or
 * technical stop), in three steps. Participants can never read their own
 * data: the plaintext CSV is never offered for download (except on
 * localhost, where nothing is uploaded).
 *
 *   STEP 1  DataPipe (GitHub Pages). Each attempt may take up to
 *           CONFIG.backup.attempt_timeout_ms (60 s: DataPipe replies only
 *           once Zenodo has the file, and the file is several megabytes).
 *           After a failed attempt, the next starts retry_every_ms (10 s)
 *           later; no attempt starts more than retry_for_ms (90 s) after the
 *           first. Meanwhile the screen says "Your responses are being
 *           saved. Please keep this page open." (end.saving_retry), and the
 *           answers stay stored in the browser (progress.js).
 *           DataPipe's replies:
 *             "Success"                         saved
 *             "Data received. ..."              saved (DataPipe uploads to
 *                                               Zenodo later: 'received')
 *             error FILE_EXISTS (or the older   NOT counted as saved: the
 *             OSF_FILE_EXISTS)                  attempts stop and step 2
 *                                               sends the encrypted backup
 *                                               (a duplicate copy is
 *                                               harmless, a lost file is
 *                                               not). (DataPipe's own code,
 *                                               api-messages.ts.)
 *             anything else                     failed
 *           Every reply is logged (console; datapipe_replies in the file of
 *           steps 2 and 3). Every save has its own file name (the save
 *           time: Record.saveStamp), so FILE_EXISTS cannot come from an
 *           earlier session.
 *   STEP 2  The CSV is ENCRYPTED in the browser with CONFIG.backup.
 *           public_key (OpenPGP.js 6.3.3, vendor/) and posted to the Apps
 *           Script (CONFIG.notify.url) as plain-text JSON:
 *             { type: 'data_file', data_filename_masked, phase, group,
 *               slot, is_test, is_dev, ciphertext }
 *           with an ordinary fetch POST (a "simple" request: no preflight).
 *           Only a reply the page can read, { ok: true, ... }, counts: the
 *           Apps Script then keeps the file in Google Drive and emails it.
 *   STEP 3  The same data, encrypted again (with save_route = 'download'),
 *           is offered as a download, <file name>.asc, to email to the
 *           researcher. main.js shows the buttons.
 *
 * save_route ('datapipe', 'apps_script', 'download', 'pavlovia', 'local')
 * is set on every row BEFORE the file is made, so each copy says how it
 * was sent.
 *
 * THE CONTACT FILE (name, email) follows the same steps if its own upload
 * at the ID screen failed (participant-id.js): step 1 again with the
 * plaintext if this page still has it in memory, else straight to step 2
 * with the encrypted copy stored at the time of the failure; step 2 as a
 * separate message; step 3 as a second download.
 *
 * Pavlovia: the Pavlovia upload is step 1 (no retry); after a failure,
 * fromStep2() runs steps 2 and 3.
 * ========================================================================== */

/* global CONFIG, Loader, Record, ParticipantID, Platform, Notify, jsPsychPipe,
          openpgp */

var SaveFlow = (function () {
  'use strict';

  var EXISTS = ['FILE_EXISTS', 'OSF_FILE_EXISTS'];

  function _B() { return CONFIG.backup || {}; }
  function _sleep(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms)); }); }
  function _describe(x) {
    if (x instanceof Error) return x.name + ': ' + x.message;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  }

  // -----------------------------------------------------------------------
  // Encryption (OpenPGP.js): text -> armored PGP message, to the public key
  // in CONFIG.backup.public_key. Never a private key.
  // -----------------------------------------------------------------------
  var _keyPromise = null;
  function _key() {
    if (!_keyPromise) {
      _keyPromise = Promise.resolve().then(function () {
        if (typeof openpgp === 'undefined') throw new Error('OpenPGP.js did not load');
        var armored = _B().public_key;
        if (!armored) throw new Error('no public key (CONFIG.backup.public_key)');
        return openpgp.readKey({ armoredKey: armored });
      }).then(function (key) {
        if (key.isPrivate()) throw new Error('CONFIG.backup.public_key is a PRIVATE key');
        return key;
      });
      _keyPromise.catch(function () { _keyPromise = null; });
    }
    return _keyPromise;
  }
  function encrypt(text) {
    return _key().then(function (key) {
      return openpgp.createMessage({ text: text }).then(function (message) {
        return openpgp.encrypt({ message: message, encryptionKeys: key, format: 'armored' });
      });
    });
  }

  // -----------------------------------------------------------------------
  // Step 1: DataPipe.
  // -----------------------------------------------------------------------
  // One attempt, with a time limit. -> { status: 'saved' | 'queued' |
  // 'exists' | 'failed', reply }
  function _pipeOnce(expId, filename, text) {
    var wait = _B().attempt_timeout_ms || 60000;
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        done = true;
        resolve({ status: 'failed', reply: 'no reply within ' + wait + ' ms' });
      }, wait);
      Promise.resolve().then(function () {
        if (typeof jsPsychPipe === 'undefined' || !jsPsychPipe.saveData) {
          throw new Error('the DataPipe plugin did not load');
        }
        if (!expId || /^\[/.test(expId)) throw new Error('no DataPipe experiment (' + expId + ')');
        return jsPsychPipe.saveData(expId, filename, text);
      }).then(function (result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        var status = ParticipantID.pipeStatus(result);
        if (status === 'failed' && result && EXISTS.indexOf(result.error) !== -1) status = 'exists';
        resolve({ status: status, reply: _describe(result) });
      }, function (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ status: 'failed', reply: _describe(e) });
      });
    });
  }

  // Attempts until saved; after a failure, the next attempt starts
  // retry_every_ms later, unless that is more than retry_for_ms after the
  // first attempt started. FILE_EXISTS stops the attempts (step 2 next).
  // -> { ok, status: 'saved' | 'queued' | 'exists' | 'failed', attempts }
  function _step1(expId, filename, text, onRetry) {
    var every = _B().retry_every_ms;
    if (typeof every !== 'number') every = 10000;
    var span  = _B().retry_for_ms;
    if (typeof span !== 'number') span = 90000;
    var start = Date.now();
    var attempts = [];
    function attempt(k) {
      return _pipeOnce(expId, filename, text).then(function (r) {
        attempts.push(r.status + ': ' + String(r.reply).slice(0, 300));
        console.log('[Save] DataPipe ' + filename + ', attempt ' + (k + 1) + ': ' + r.status + ' ' + r.reply);
        if (r.status === 'saved' || r.status === 'queued') return { ok: true, status: r.status, attempts: attempts };
        if (r.status === 'exists') return { ok: false, status: 'exists', attempts: attempts };
        if (Date.now() + every - start > span) return { ok: false, status: 'failed', attempts: attempts };
        if (k === 0 && onRetry) onRetry();
        return _sleep(every).then(function () { return attempt(k + 1); });
      });
    }
    return attempt(0);
  }

  // -----------------------------------------------------------------------
  // Step 2: the encrypted copy to the Apps Script.
  // -----------------------------------------------------------------------
  function _message(maskedName, ciphertext) {
    return {
      type:                 'data_file',
      data_filename_masked: maskedName,
      phase:                Loader.linkPhase() || null,
      group:                Loader.group(),
      slot:                 Loader.slot() || null,
      is_test:              !!ParticipantID.isTest(),
      is_dev:               !!window.DEV_MODE,
      ciphertext:           ciphertext,
    };
  }

  function _post(body) {
    var url = (CONFIG.notify && CONFIG.notify.url) || '';
    if (!url) return Promise.resolve({ ok: false, reply: 'no Apps Script address (CONFIG.notify.url)' });
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reply: 'no fetch in this browser' });
    var wait = _B().apps_script_timeout_ms || 30000;
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, wait);
    // A string body is sent as text/plain: a "simple" request, so the
    // browser sends no preflight and can read the reply (Apps Script
    // answers through a redirect that allows any origin).
    return fetch(url, { method: 'POST', body: body, redirect: 'follow', credentials: 'omit',
                        cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (resp) {
        return resp.text().then(function (t) {
          var j = null;
          try { j = JSON.parse(t); } catch (e) { j = null; }
          var ok = !!(resp.ok && j && j.ok === true);
          return { ok: ok, reply: 'HTTP ' + resp.status + ' ' + String(t).slice(0, 300) };
        });
      }, function (e) {
        return { ok: false, reply: _describe(e) };
      })
      .then(function (r) { clearTimeout(timer); return r; });
  }

  // Encrypts (unless `armored` is given) and posts; two attempts.
  function _step2(maskedName, text, armored) {
    var enc = armored ? Promise.resolve(armored) : encrypt(text);
    return enc.then(function (ct) {
      var body = JSON.stringify(_message(maskedName, ct));
      return _post(body).then(function (r) {
        console.log('[Save] Apps Script ' + maskedName + ': ' + (r.ok ? 'ok' : 'failed') + ' ' + r.reply);
        if (r.ok) return { ok: true, reply: r.reply, armored: ct };
        return _sleep(2000).then(function () { return _post(body); }).then(function (r2) {
          console.log('[Save] Apps Script (again) ' + maskedName + ': ' + (r2.ok ? 'ok' : 'failed') + ' ' + r2.reply);
          return { ok: r2.ok, reply: r.reply + ' | ' + r2.reply, armored: ct };
        });
      });
    }, function (e) {
      console.error('[Save] encryption failed', e);
      return { ok: false, reply: 'encryption failed: ' + _describe(e), armored: null };
    });
  }

  // -----------------------------------------------------------------------
  // The responses file, with save_route set first.
  // -----------------------------------------------------------------------
  function _csv(jsPsych, route, extra) {
    var props = { save_route: route };
    for (var k in (extra || {})) if (Object.prototype.hasOwnProperty.call(extra, k)) props[k] = extra[k];
    jsPsych.data.addProperties(props);
    return jsPsych.data.get().csv();
  }

  // -----------------------------------------------------------------------
  // The whole saving, on GitHub Pages (DataPipe). show(html) puts a screen
  // up. Resolves to:
  //   { route: 'datapipe' | 'apps_script' | 'download',
  //     status: DataPipe's status when route is 'datapipe' ('saved',
  //             'queued', 'exists'),
  //     replies: [...], appsReply,
  //     contact: null | { route, replies, appsReply },
  //     downloads: [{ what: 'responses' | 'contact', filename, text }] }
  // -----------------------------------------------------------------------
  function run(jsPsych, show) {
    var T = Loader.text().end;
    var pid = ParticipantID.get();
    var filename = Record.dataFilename(pid);
    var out = { route: null, status: null, replies: [], appsReply: null, contact: null, downloads: [] };
    var retryShown = false;
    function retryScreen() {
      if (retryShown) return;
      retryShown = true;
      show(T.saving_retry);
    }
    show(T.saving);

    // The contact file first in parallel (it may still be uploading), and
    // any partial file of an older session not sent yet (best effort).
    var contactDone = _contactStep1(retryScreen).then(function (c) { out.contact = c; });
    var partialsDone = flushPartials().then(null, function () { return null; });

    var text = _csv(jsPsych, 'datapipe');
    var responses = _step1(Platform.datapipeId(), filename, text, retryScreen)
      .then(function (r) {
        out.replies = r.attempts;
        if (r.ok) {
          out.route = 'datapipe';
          out.status = r.status;
          Notify.send(r.status === 'queued' ? 'received' : 'saved');
          return;
        }
        // DataPipe failed for good, or answered FILE_EXISTS: tell the
        // researcher, then step 2 (the encrypted backup).
        Notify.send('save_failed');
        retryScreen();
        return fromStep2(jsPsych, { replies: r.attempts }).then(function (r2) {
          out.route = r2.route;
          out.appsReply = r2.appsReply;
          out.downloads = out.downloads.concat(r2.downloads);
        });
      });

    return Promise.all([responses, contactDone, partialsDone]).then(function () {
      return _contactSteps23(out.contact).then(function (c) {
        out.contact = c;
        if (c && c.download) out.downloads.push(c.download);
        return out;
      });
    });
  }

  // Steps 2 and 3 of the responses (after DataPipe, or Pavlovia, failed).
  //   opts.replies  DataPipe's replies, recorded as datapipe_replies
  // -> { route: 'apps_script' | 'download', appsReply, downloads }
  function fromStep2(jsPsych, opts) {
    var replies = ((opts && opts.replies) || []).join(' | ').slice(0, 2000) || null;
    var masked = Record.maskedDataFilename();
    var text = _csv(jsPsych, 'apps_script', { datapipe_replies: replies });
    return _step2(masked, text, null).then(function (r) {
      if (r.ok) return { route: 'apps_script', appsReply: r.reply, downloads: [] };
      // Step 3: encrypted again, now saying save_route = 'download'.
      var text3 = _csv(jsPsych, 'download', { datapipe_replies: replies, apps_script_reply: r.reply.slice(0, 500) });
      return encrypt(text3).then(function (ct) {
        return { route: 'download', appsReply: r.reply,
                 downloads: [{ what: 'responses', filename: Record.dataFilename(ParticipantID.get()) + '.asc', text: ct }] };
      }, function (e) {
        console.error('[Save] encryption failed: nothing can be offered', e);
        return { route: 'download', appsReply: r.reply, downloads: [], error: _describe(e) };
      });
    });
  }

  // The contact file, step 1: wait for its first upload if it is still
  // running; then, if it failed and this page still has it, DataPipe again.
  function _contactStep1(onRetry) {
    if (Platform.contactStorage() !== 'datapipe') return Promise.resolve(null);
    var c = ParticipantID.contactToSave();
    if (!c) return Promise.resolve(null);
    var wait = c.pending ? c.pending : Promise.resolve();
    return wait.then(function () {
      c = ParticipantID.contactToSave();
      if (!c) return { route: 'datapipe', replies: ['saved by its first upload'] };
      if (!c.csv) return { route: null, replies: [], todo: c };
      // FILE_EXISTS (an earlier attempt of this same file may have
      // arrived) also goes on to step 2: a duplicate copy is harmless.
      return _step1(Platform.contactDatapipeId(), c.filename, c.csv, onRetry).then(function (r) {
        if (r.ok) {
          ParticipantID.contactSavedBy('datapipe', r.attempts.join(' | '));
          return { route: 'datapipe', replies: r.attempts };
        }
        return { route: null, replies: r.attempts, todo: c };
      });
    });
  }

  // The contact file, steps 2 and 3 (a separate message, a second file).
  function _contactSteps23(c) {
    if (!c || c.route) return Promise.resolve(c);
    var todo = c.todo;
    var masked = Record.maskContactName(todo.filename, ParticipantID.get());
    return _step2(masked, todo.csv, todo.encrypted).then(function (r) {
      if (r.ok) {
        ParticipantID.contactSavedBy('apps_script', r.reply);
        return { route: 'apps_script', replies: c.replies, appsReply: r.reply };
      }
      ParticipantID.contactSavedBy('download', r.reply);
      var ct = r.armored || todo.encrypted;
      return { route: 'download', replies: c.replies, appsReply: r.reply,
               download: ct ? { what: 'contact', filename: todo.filename + '.asc', text: ct } : null };
    });
  }

  // -----------------------------------------------------------------------
  // The partial file of an older session started again (main.js,
  // CONFIG.progress.max_resume_hours): its rows so far, encrypted and sent
  // as a backup (step 2), with "_partial<time>" in its name. If the Apps
  // Script cannot be reached, the ENCRYPTED copy is kept in this browser
  // (dpdr.partial|<masked name>) and sent again at the next saving
  // (flushPartials). Never plaintext.
  // -> Promise of { ok, reply }
  // -----------------------------------------------------------------------
  var PENDING = 'dpdr.partial|';
  function _store() { try { return window.localStorage; } catch (e) { return null; } }
  function sendPartial(csv, maskedName) {
    return encrypt(csv).then(function (ct) {
      return _step2(maskedName, null, ct).then(function (r) {
        if (!r.ok) {
          var ls = _store();
          try { if (ls) ls.setItem(PENDING + maskedName, ct); } catch (e) { /* nothing more to do */ }
        }
        return { ok: r.ok, reply: r.reply };
      });
    }, function (e) {
      console.error('[Save] the partial file could not be encrypted', e);
      return { ok: false, reply: 'encryption failed: ' + _describe(e) };
    });
  }
  function flushPartials() {
    var ls = _store(), keys = [];
    try {
      for (var i = 0; ls && i < ls.length; i++) {
        var k = ls.key(i);
        if (k && k.indexOf(PENDING) === 0) keys.push(k);
      }
    } catch (e) { return Promise.resolve(); }
    return Promise.all(keys.map(function (k) {
      var ct = null;
      try { ct = ls.getItem(k); } catch (e) { ct = null; }
      if (!ct) return null;
      return _step2(k.slice(PENDING.length), null, ct).then(function (r) {
        if (r.ok) { try { ls.removeItem(k); } catch (e) { /* ignore */ } }
      });
    }));
  }

  // Pavlovia (no separate contact file there: it is in the response file).
  function afterPavloviaFailure(jsPsych, reply) {
    Notify.send('save_failed');
    return fromStep2(jsPsych, { replies: ['pavlovia: ' + reply] });
  }

  // A download button's action: the encrypted text as a file.
  function download(file) {
    var blob = new Blob([file.text], { type: 'application/pgp-encrypted' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  return {
    run:                  run,
    fromStep2:            fromStep2,
    afterPavloviaFailure: afterPavloviaFailure,
    encrypt:              encrypt,
    download:             download,
    sendPartial:          sendPartial,
    flushPartials:        flushPartials,
  };
})();
