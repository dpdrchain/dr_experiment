/* =========================================================================
 * pair-images.js: preparing the two images of a trial, and showing them
 * together.
 *
 * WHY
 * ---
 * Downloading an image (the preload gate, the background download) does
 * not decode it: a browser decodes an image only when it is first painted,
 * or when img.decode() is called. A trial used to write two new <img>
 * tags, so both images were decoded as the screen appeared, and a browser
 * may paint each one as soon as its own decoding finishes: one image could
 * appear before the other.
 *
 * WHAT HAPPENS NOW (pairs.js)
 * ---------------------------
 *   1. When the fixation cross appears, PairImages.prepare() makes two new
 *      Image elements for the coming pair and calls decode() on both. Only
 *      ONE pair is kept at a time.
 *   2. The fixation always lasts exactly CONFIG.timing.fixation_ms.
 *   3. The trial screen (question and the two image frames) is drawn by
 *      jsPsychPairChoice (below). Its HTML is the same as before (so the
 *      `stimulus` column is unchanged); before the screen is painted, the
 *      two <img> tags are replaced by the two prepared elements, hidden.
 *   4. As soon as BOTH are decoded, both are made visible in the same
 *      step (one change of the page, so the same animation frame). If they
 *      were decoded before the trial screen, this happens before the
 *      screen is first painted, and the question and the images appear
 *      together, as before.
 *   5. Keys are accepted only from that moment, and rt is measured from it.
 *   6. The practice feedback screens re-use the same decoded elements
 *      (PairImages.attach); after the trial's last screen showing them,
 *      PairImages.release() drops them, so memory does not grow.
 *
 * FALLBACK: if img.decode() does not exist or fails, the trial waits until
 * both images have loaded or failed, then shows both together the ordinary
 * way, and the row says images_reveal_mode = 'fallback'.
 *
 * TIME LIMIT: if the pair is still not shown CONFIG.timing.image_fail_ms
 * (10 s) after the trial screen appeared, the trial is skipped: it ends with
 * no response and its row says images_failed = true (images_failed_ts: when
 * it was skipped; the other timestamps as usual). pairs.js counts the
 * failures of the main trials for the technical stop (main.js).
 *
 * THE SESSION CLOCK: every *_ts column is milliseconds since the session
 * start (session_start_time), from the browser's high-resolution clock
 * (performance.timeOrigin + performance.now()), to 0.1 ms. See
 * Record.sessionTs() and DATA_DICTIONARY.md, section 7.
 * ========================================================================= */

/* global CONFIG, Record, jsPsychModule */

var PairImages = (function () {

  var WAITING = 'stim-img-waiting';   // css: visibility hidden
  var _pair = null;                   // the one prepared pair, or null
  var _stats = { prepared: 0, released: 0 };

  function _now() { return performance.now(); }

  // One image: a new Image element, loaded and decoded.
  //   done        decode finished, or failed (then `failed` says why)
  //   decodedAt   performance.now() when decode() resolved, else null
  function _image(url) {
    var s = { url: url, img: new Image(), done: false, failed: null, decodedAt: null };
    s.img.alt = '';
    s.ready = new Promise(function (resolve) {
      function ok() {
        if (s.done) return;
        s.decodedAt = _now(); s.done = true; resolve();
      }
      function fail(why) {
        if (s.done) return;
        s.failed = why; s.done = true; resolve();
      }
      s.img.src = url;
      if (typeof s.img.decode === 'function') {
        var p;
        try { p = s.img.decode(); } catch (e) { p = Promise.reject(e); }
        p.then(ok, function () {
          // Decoding failed (or was refused): show it the ordinary way once
          // the file has loaded or failed.
          _whenLoaded(s.img, function () { fail('decode_failed'); });
        });
      } else {
        _whenLoaded(s.img, function () { fail('decode_unsupported'); });
      }
    });
    return s;
  }

  function _whenLoaded(img, cb) {
    if (img.complete) { cb(); return; }
    img.addEventListener('load', cb, { once: true });
    img.addEventListener('error', cb, { once: true });
  }

  // Start preparing a pair (absolute or page-relative URLs, as in the
  // trial's HTML). Any other pair still held is released first.
  function prepare(leftURL, rightURL) {
    if (_pair && _pair.urls[0] === leftURL && _pair.urls[1] === rightURL) return _pair;
    release();
    var L = _image(leftURL), R = _image(rightURL);
    var pair = { urls: [leftURL, rightURL], sides: [L, R], startedAt: _now(), settled: false };
    pair.ready = Promise.all([L.ready, R.ready]).then(function () { pair.settled = true; return pair; });
    _pair = pair;
    _stats.prepared++;
    return pair;
  }

  // Drop the prepared pair: nothing here refers to its elements any more,
  // so the browser can free them once they leave the page (jsPsych clears
  // the screen at the end of each trial).
  function release() {
    if (!_pair) return;
    _pair = null;
    _stats.released++;
  }

  // Put the prepared elements in place of the two <img> tags of a screen
  // just drawn (the trial screen, or a practice feedback screen). The tags'
  // order is left, right. `hidden`: hidden until reveal(). Returns the pair,
  // or null when the screen has no two images (nothing is changed then).
  // A pair not prepared yet (normally impossible: the fixation always comes
  // first) is prepared here.
  function attach(root, hidden) {
    var tags = root.querySelectorAll('.stim-panel img');
    if (tags.length !== 2) return null;
    var urls = [tags[0].getAttribute('src'), tags[1].getAttribute('src')];
    var pair = (_pair && _pair.urls[0] === urls[0] && _pair.urls[1] === urls[1])
      ? _pair : prepare(urls[0], urls[1]);
    for (var i = 0; i < 2; i++) {
      var img = pair.sides[i].img;
      img.className = tags[i].className;
      if (hidden) img.classList.add(WAITING); else img.classList.remove(WAITING);
      tags[i].parentNode.replaceChild(img, tags[i]);
    }
    return pair;
  }

  // Show both images: one change of the page for both.
  function reveal(pair) {
    pair.sides.forEach(function (s) { s.img.classList.remove(WAITING); });
  }

  // 'decoded' when both decoded; 'fallback' when either did not.
  function mode(pair) {
    return (pair.sides[0].failed || pair.sides[1].failed) ? 'fallback' : 'decoded';
  }

  // ms between the two decodes finishing (null in fallback).
  function decodeGap(pair) {
    var a = pair.sides[0].decodedAt, b = pair.sides[1].decodedAt;
    return (a === null || b === null) ? null : Math.round(Math.abs(a - b) * 10) / 10;
  }

  // For the tests: how many pairs are held now, and the counts.
  function held() { return _pair ? 1 : 0; }
  function stats() {
    return { prepared: _stats.prepared, released: _stats.released, held: held() };
  }

  return {
    prepare:   prepare,
    release:   release,
    attach:    attach,
    reveal:    reveal,
    mode:      mode,
    decodeGap: decodeGap,
    held:      held,
    stats:     stats,
  };
})();

/* -------------------------------------------------------------------------
 * jsPsychPairChoice: the trial screen of an image trial. Like jsPsych's
 * html-keyboard-response (the same `stimulus`, `response` and `rt`
 * columns, the same element id), except that:
 *   - the two images are the prepared ones, revealed together when both
 *     are decoded (PairImages above);
 *   - the keyboard listener starts at the reveal: keys pressed before it
 *     are ignored, and rt is measured from it;
 *   - fail_ms: not shown by then, the trial ends without a response
 *     (images_failed, images_failed_ts);
 *   - it records, on the session clock (Record.sessionTs):
 *       trial_screen_ts     the trial screen (question and frames) drawn
 *       images_shown_ts     both images made visible
 *       response_ts         the key press
 *     and rt_from_trial_start, images_ready_ms, images_ready_before_trial,
 *     images_decode_gap_ms, images_reveal_mode.
 * The response ends the trial; there is no time limit.
 * ---------------------------------------------------------------------- */
var jsPsychPairChoice = (function (jspsych) {
  'use strict';

  var info = {
    name: 'pair-choice',
    parameters: {
      stimulus: { type: jspsych.ParameterType.HTML_STRING, pretty_name: 'Stimulus', default: undefined },
      choices:  { type: jspsych.ParameterType.KEYS, pretty_name: 'Choices', default: 'ALL_KEYS' },
      // ms after the trial screen appears: if the images are still not
      // shown, the trial ends without a response (images_failed = true).
      // null: no limit.
      fail_ms:  { type: jspsych.ParameterType.INT, pretty_name: 'Fail after', default: null },
    },
  };

  class PairChoicePlugin {
    constructor(jsPsych) { this.jsPsych = jsPsych; }

    trial(display_element, trial) {
      display_element.innerHTML =
        '<div id="jspsych-html-keyboard-response-stimulus">' + trial.stimulus + '</div>';
      var screenAt = performance.now();
      var pair = PairImages.attach(display_element, true);
      var readyBefore = !!(pair && pair.settled);
      var shownAt = null, listener, ended = false, failTimer = null;
      var self = this;

      var end_trial = function (info, respAt, failedAt) {
        if (ended) return;
        ended = true;
        if (failTimer !== null) clearTimeout(failTimer);
        if (listener !== undefined) self.jsPsych.pluginAPI.cancelKeyboardResponse(listener);
        var failed = (failedAt !== undefined);
        var data = {
          // rt from the reveal, on the same clock as the timestamps (jsPsych's
          // own rt would start a fraction of a ms later, with the listener).
          rt:                        info ? Math.round(respAt - shownAt) : null,
          stimulus:                  trial.stimulus,
          response:                  info ? info.key : null,
          trial_screen_ts:           Record.sessionTs(screenAt),
          images_shown_ts:           shownAt === null ? null : Record.sessionTs(shownAt),
          response_ts:               info ? Record.sessionTs(respAt) : null,
          rt_from_trial_start:       info ? Math.round(respAt - screenAt) : null,
          images_ready_ms:           shownAt === null ? null : Math.round((shownAt - screenAt) * 10) / 10,
          images_ready_before_trial: readyBefore,
          images_decode_gap_ms:      (pair && !failed) ? PairImages.decodeGap(pair) : null,
          images_reveal_mode:        failed ? null : (pair ? PairImages.mode(pair) : 'fallback'),
          // Not shown within fail_ms: skipped, no response.
          images_failed:             failed,
          images_failed_ts:          failed ? Record.sessionTs(failedAt) : null,
        };
        display_element.innerHTML = '';
        self.jsPsych.finishTrial(data);
      };

      var after_response = function (info) {
        var respAt = performance.now();
        var el = display_element.querySelector('#jspsych-html-keyboard-response-stimulus');
        if (el) el.className += ' responded';
        end_trial(info, respAt);
      };

      // Both images visible in one step; keys from now on.
      var reveal = function () {
        if (ended || shownAt !== null) return;
        if (failTimer !== null) { clearTimeout(failTimer); failTimer = null; }
        if (pair) PairImages.reveal(pair);
        shownAt = performance.now();
        if (readyBefore) shownAt = screenAt;      // shown with the screen itself
        listener = self.jsPsych.pluginAPI.getKeyboardResponse({
          callback_function: after_response,
          valid_responses: trial.choices,
          rt_method: 'performance',
          persist: false,
          allow_held_key: false,
        });
      };

      if (!pair || pair.settled) {
        reveal();
      } else {
        // The time limit: the images not shown after fail_ms. Both stay
        // hidden; the trial ends with no response.
        if (typeof trial.fail_ms === 'number' && trial.fail_ms > 0) {
          failTimer = setTimeout(function () {
            failTimer = null;
            if (!ended && shownAt === null) {
              display_element.innerHTML = '';
              end_trial(null, null, performance.now());
            }
          }, Math.max(0, trial.fail_ms - (performance.now() - screenAt)));
        }
        pair.ready.then(reveal);
      }
    }
  }
  PairChoicePlugin.info = info;
  return PairChoicePlugin;
})(jsPsychModule);
