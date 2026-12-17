#!/usr/bin/env node
/* =============================================================================
 * tools/test_image_reveal_e2e.js: browser test of how the two images of a
 * trial are prepared and shown (src/phases/pair-images.js).
 *
 *   NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_image_reveal_e2e.js
 *
 * To reproduce the problem, image decoding is slowed down artificially:
 * HTMLImageElement.prototype.decode is wrapped so that each image waits a
 * random 0 to 300 ms ("loading") before the browser's own decode, and a
 * random 0 to 300 ms after it ("decoding"), from a fixed seed. Together that
 * is often longer than the 500 ms fixation, so many trials have to wait.
 * In every page a check runs on EVERY animation frame (requestAnimationFrame):
 * how many images are on the screen and how many are visible.
 *
 *   A. dev.html, block 1 in full (3 practice trials with feedback and the
 *      200 main trials), answered as fast as allowed: a script in the page
 *      presses a key as soon as the frame showing both images has been
 *      painted, and presses ← every
 *      time it sees a trial screen whose images are still hidden (those
 *      presses must be ignored; the answer after the reveal is →).
 *      Checks, on every image-trial row:
 *        - the fixation lasted fixation_ms (trial_screen_ts -
 *          fixation_start_ts: from 5 ms short to 25 ms late, the timer's
 *          and the measurement's own jitter; at most 1 % of trials later,
 *          reported), and was never lengthened when the images were not
 *          ready;
 *        - the timestamps are in order: prev_trial_end_ts <=
 *          fixation_start_ts <= trial_screen_ts <= images_shown_ts <=
 *          response_ts, and after the previous row's response_ts;
 *        - rt = response_ts - images_shown_ts, rt_from_trial_start =
 *          response_ts - trial_screen_ts, images_ready_ms = images_shown_ts -
 *          trial_screen_ts (0 exactly when images_ready_before_trial);
 *        - images_reveal_mode 'decoded', images_decode_gap_ms filled;
 *        - a key pressed before the reveal was ignored;
 *      and over the run:
 *        - no frame ever showed one image of a pair without the other
 *          (except the first practice feedback, which by design shows only
 *          the chosen image), and every image was decoded when shown;
 *        - the feedback screens re-used the decoded images: one decode per
 *          image of each trial and none for the feedback screens;
 *        - memory stays flat: never more than one pair held
 *          (PairImages.held()), every pair released, and the JS heap and
 *          the number of page elements at the breaks after trials 40 and 160
 *          (after a garbage collection) are about the same;
 *        - the block summary columns (images_ready_median_ms_b1,
 *          images_ready_max_ms_b1, images_fallback_n_b1) match the rows and
 *          are on every row.
 *   B. Keys before the reveal, with real key presses: on two main trials
 *      the decoding is held until the test releases it. The trial screen
 *      appears after exactly fixation_ms with the frames empty; ← is
 *      pressed and ignored; after the release both images appear together;
 *      → pressed 200 ms later is the answer, with rt measured from the
 *      reveal.
 *   C. The short test link (dev.html?code=...&preset=short&n=12): the whole
 *      session, with the same delays and the same per-row and per-frame
 *      checks, both blocks.
 *   D. Fallback, forced: decode() always failing, then decode() missing.
 *      Every image row is 'fallback', counted in images_fallback_n_b1, the
 *      two images still appear together, and the rows are still in order.
 *   E. A reload in the middle of block 1 (short test link): the session
 *      resumes; every trial is recorded once; the first trial after the
 *      reload has no prev_trial_end_ts; the clock continues (later rows
 *      have later times); the block summary covers the restored rows.
 *   F. No artificial delay (Chromium as it is): 40 main trials answered as
 *      fast as allowed, for the distribution of images_ready_ms.
 *
 * The distribution of images_ready_ms (and of the fixation duration and of
 * images_decode_gap_ms) is printed for every run. IMAGE_REVEAL_REPORT=<file>
 * also writes it as JSON.
 *
 * What this cannot show: the pixels on the screen. It checks that both
 * images are made visible in the same animation frame and only once both
 * are decoded; the browser then paints that frame. Decoded-image memory
 * inside the browser cannot be read from the page either; the test checks
 * that the page holds no more than one pair and that the heap stays flat.
 *
 * Serves the repository on http://localhost; temporary link codes are made
 * with tools/make_link_codes.py in the system's temporary folder (never in
 * the repository). Nothing is uploaded: requests that are not to the local
 * server are blocked, and a stand-in for the DataPipe plugin records what
 * would be uploaded. Needs Node 18+, Playwright with its Chromium (as for
 * tools/test_trial_label.js) and python3. About ten minutes. Exit status
 * 0 = all checks passed.
 * ========================================================================== */
'use strict';

const fs   = require('fs');
const os   = require('os');
const path = require('path');
const http = require('http');
const vm   = require('vm');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SUPER = 'Z_21121989';
const CFG = (() => { const c = { window: {} }; vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8'), c); return c.CONFIG; })();
const FIX = CFG.timing.fixation_ms;
// The fixation is jsPsych's own timer (trial_duration). A browser timer
// may fire a little late when the page is busy; fixation_start_ts is taken
// just after the fixation is drawn, so a pause at that moment can also make
// the measured time a few ms short. Allowed: 5 ms short, 25 ms late, and
// at most 1 % of the trials later than that (reported), but never a trial
// whose images were not ready (waiting must never lengthen the fixation).
const FIX_EARLY = 5, FIX_TOL = 25, FIX_LATE_SHARE = 0.01;

// --- Temporary codes, outside the repository --------------------------------
const CODES = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-reveal-codes-'));
  const file = path.join(dir, 'codes.json');
  execFileSync('python3', [path.join(ROOT, 'tools', 'make_link_codes.py'),
    '--private-dir', path.join(dir, 'private'), '--public-out', file,
    '--test', '3', '--pilot', '1', '--main', '1'], { stdio: 'pipe' });
  const lines = fs.readFileSync(path.join(dir, 'private', 'link_codes_private.csv'), 'utf8')
    .replace(/^﻿/, '').trim().split(/\r?\n/);
  const h = lines[0].split(',');
  const codes = {};
  lines.slice(1).forEach((l) => { const c = l.split(','); codes[c[h.indexOf('link_id')]] = c[h.indexOf('code')]; });
  return { dir, text: fs.readFileSync(file, 'utf8'), codes };
})();

// The DataPipe stand-in: records { experiment_id, filename } per upload.
const PIPE_STUB = `
var jsPsychPipe = (function () {
  var PT = jsPsychModule.ParameterType;
  function push(k, v) { var a = JSON.parse(localStorage.getItem(k) || '[]'); a.push(v); localStorage.setItem(k, JSON.stringify(a)); }
  class P { constructor(j) { this.jsPsych = j; }
    trial(d, t) { push('stub_pipe', { experiment_id: t.experiment_id, filename: t.filename }); var s = this;
      setTimeout(function () { s.jsPsych.finishTrial({ result: { message: 'Success' } }); }, 20); }
    static saveData(id, f) { push(/_contact_/.test(f) ? 'stub_contact' : 'stub_pipe', { experiment_id: id, filename: f }); return Promise.resolve({ message: 'Success' }); } }
  P.info = { name: 'pipe', parameters: { action: { type: PT.STRING, default: null }, experiment_id: { type: PT.STRING, default: null },
    filename: { type: PT.STRING, default: null }, data_string: { type: PT.STRING, default: null }, wait_message: { type: PT.HTML_STRING, default: '' } } };
  return P; })();`;

// --- In the page, before its own scripts -----------------------------------
// o.mode: 'random' (0-300 ms + 0-300 ms around the real decode), 'none' (no
// change), 'fail' (decode() rejects), 'unsupported' (no decode()).
// o.fast: answer image trials in the page as soon as the images are shown.
function instrument(o) {
  let x = (o.seed >>> 0) || 1;
  const rand = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const T = window.__T = { mode: o.mode, decodeCalls: [], held: [], changes: [], lone: [], undecodedShown: [],
                           maxHeld: 0, frames: 0, early: {}, earlyPressed: {}, answered: {} };
  try { performance.setResourceTimingBufferSize(5000); } catch (e) { /* not needed */ }
  const proto = HTMLImageElement.prototype;
  const orig = proto.decode;
  if (o.mode === 'unsupported') {
    delete proto.decode;
  } else if (o.mode !== 'none') {
    proto.decode = function () {
      const img = this;
      const rec = { src: img.getAttribute('src'), at: performance.now(), done: null };
      T.decodeCalls.push(rec);
      if (T.mode === 'fail') return Promise.reject(new DOMException('forced failure (test)', 'EncodingError'));
      const l = Math.floor(rand() * (o.max + 1)), d = Math.floor(rand() * (o.max + 1));
      return new Promise((res, rej) => {
        const go = () => setTimeout(() => orig.call(img).then(() => setTimeout(() => {
          rec.done = performance.now(); img.__decoded = true; res();
        }, d), rej), l);
        if (T.mode === 'hold') T.held.push(go); else go();
      });
    };
  } else {
    proto.decode = function () {
      const img = this;
      T.decodeCalls.push({ src: img.getAttribute('src'), at: performance.now() });
      return orig.call(img).then(() => { img.__decoded = true; });
    };
  }
  T.release = () => { const h = T.held.splice(0); h.forEach((g) => g()); return h.length; };

  // Every animation frame: the images on the screen and how many are visible.
  let prev = null;
  const tick = () => {
    T.frames++;
    const imgs = [...document.querySelectorAll('.stim-panel img')];
    const vis = imgs.map((i) => i.isConnected && getComputedStyle(i).visibility === 'visible');
    const nVis = vis.filter(Boolean).length;
    const chosenOnly = !!document.querySelector('.stim-message');
    const fb = !!document.querySelector('.stim-panel.chosen') || chosenOnly;
    if (imgs.length === 2 && nVis === 1 && !chosenOnly) {
      T.lone.push({ frame: T.frames, srcs: imgs.map((i) => i.getAttribute('src')), vis });
    }
    if (o.mode !== 'fail' && o.mode !== 'unsupported') {
      imgs.forEach((im, k) => { if (vis[k] && !im.__decoded) T.undecodedShown.push({ frame: T.frames, src: im.getAttribute('src') }); });
    }
    const sig = imgs.length + ':' + nVis + ':' + fb + ':' + imgs.map((i) => i.getAttribute('src')).join('|');
    if (sig !== prev) {
      T.changes.push({ frame: T.frames, t: performance.now(), n: imgs.length, nVis, fb, chosenOnly,
                       decoded: imgs.map((i) => !!i.__decoded) });
      prev = sig;
    }
    if (window.PairImages) T.maxHeld = Math.max(T.maxHeld, window.PairImages.held());
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // Fast answers, in the page.
  if (o.fast) {
    const look = () => {
      if (typeof jsPsych === 'undefined' || !jsPsych.getCurrentTrial) return;
      const t = jsPsych.getCurrentTrial();
      const d = t && t.data;
      if (!d || d.block !== 'pairs' || d.is_catch) return;
      const imgs = document.querySelectorAll('.stim-panel img');
      if (imgs.length !== 2) return;
      const key = d.phase + '|' + d.block_position + '|' + d.block_trial;
      const shown = [...imgs].every((i) => !i.classList.contains('stim-img-waiting'));
      if (!shown) {
        if (!T.early[key]) {
          T.early[key] = true;
          setTimeout(() => {           // ← while the images are still hidden: must be ignored
            const still = [...document.querySelectorAll('.stim-panel img')].some((i) => i.classList.contains('stim-img-waiting'));
            if (still) { T.earlyPressed[key] = true; jsPsych.pluginAPI.pressKey('ArrowLeft'); }
          }, 0);
        }
        return;
      }
      if (T.answered[key]) return;
      T.answered[key] = true;
      const k = T.early[key] ? 'ArrowRight' : (d.block_trial % 2 ? 'ArrowLeft' : 'ArrowRight');
      // As soon as the frame showing the images has been painted (so the
      // per-frame check sees every trial screen).
      requestAnimationFrame(() => setTimeout(() => jsPsych.pluginAPI.pressKey(k), 0));
    };
    const start = () => new MutationObserver(look).observe(document.body,
      { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }
}

// --- A static server for the repository ------------------------------------
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
                '.json': 'application/json', '.png': 'image/png', '.csv': 'text/csv' };
function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '\n       ' + String(detail).slice(0, 600)));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function state(page) {
  return page.evaluate(() => {
    if (typeof jsPsych === 'undefined' || !jsPsych.getCurrentTrial) return null;
    const t = jsPsych.getCurrentTrial();
    if (!t) return null;
    const d = (typeof t.data === 'function') ? t.data() : (t.data || {});
    return { block: d.block || null, step: d.calibration_step || null, is_catch: d.is_catch,
             catch_target: d.catch_target, block_trial: d.block_trial, phase: d.phase,
             block_position: d.block_position, episode: d.episode,
             end: !!document.querySelector('.end-card') };
  });
}

// Runs to the final screen. opts.on(page, s, isNew) may act on a screen
// first and return 'skip' to leave it alone this time. opts.fast: image
// trials are answered in the page (only catch trials here).
async function autopilot(page, opts = {}) {
  let last = null, lastAt = 0;
  const deadline = Date.now() + (opts.timeoutMs || 10 * 60 * 1000);
  while (Date.now() < deadline) {
    const s = await state(page).catch(() => null);
    if (!s) { await sleep(30); continue; }
    if (s.end) return;
    const sig = JSON.stringify([s.block, s.step, s.block_trial, s.phase, s.block_position, s.episode]);
    const isNew = sig !== last;
    if (!isNew && Date.now() - lastAt < 400) { await sleep(15); continue; }
    last = sig; lastAt = Date.now();
    if (opts.stopAt && opts.stopAt(s)) return;
    if (opts.on && (await opts.on(page, s, isNew)) === 'skip') continue;
    const tap = (sel) => page.evaluate((x) => { const e = document.querySelector(x); if (e && !e.disabled) e.click(); return !!e; }, sel);
    try {
      switch (s.block) {
        case 'consent': await tap('#consent-checkbox'); await tap('#consent-agree'); break;
        case 'fullscreen': await page.click('#jspsych-fullscreen-btn'); break;
        case 'resume': await page.click('.jspsych-btn'); break;
        case 'participant_id':
          await page.fill('#pid-input', SUPER);
          if (await page.$('#contact-name')) { await page.fill('#contact-name', 'Test Assistant'); await page.fill('#contact-email', 'assistant@example.com'); }
          await page.click('#jspsych-survey-html-form-next'); break;
        case 'setup': await tap('#setup-continue-btn'); break;
        case 'calibration_brightness':
          await page.click('#brightness-checkbox'); await page.click('#lighting-checkbox');
          await page.click('#brightness-continue-btn'); break;
        case 'episode':
          await page.waitForSelector('#episode-continue');
          if (await page.$('#aq_words')) {
            await page.fill('#aq_words', 'test words');
            await page.click('input[name="aq_tone"][value="0"]');
            await page.click('input[name="aq_intensity"][value="3"]');
          }
          await page.click('#episode-continue'); break;
        case 'reinstate': case 'word_instructions': await page.click('.jspsych-btn'); break;
        case 'practice_intro': case 'practice_end': case 'break': await page.keyboard.press('Space'); break;
        case 'pairs':
          if (s.is_catch) await page.keyboard.press(s.catch_target);
          else if (!opts.fast) {
            // Only once the per-frame check has seen this screen with both
            // images visible (a frame painted), as the fast in-page answers
            // do: a key pressed in the frame of the reveal would end the
            // trial before any frame showed the images, and the screen would
            // be missing from the per-frame record.
            await page.waitForFunction(() => {
              const c = __T.changes[__T.changes.length - 1];
              return !!c && c.n === 2 && c.nVis === 2 && __T.frames > c.frame;
            }, null, { timeout: 15000, polling: 'raf' }).catch(() => null);
            await page.keyboard.press(s.block_trial % 2 ? 'ArrowLeft' : 'ArrowRight');
          }
          break;
        case 'rest': await page.click('#rest-continue'); break;
        case 'word_ratings':
          await page.evaluate(() => document.querySelectorAll('.wr-row[data-word]').forEach((row, i) => {
            const r = row.querySelectorAll('input[type=radio]'); r[i % r.length].click(); }));
          await page.click('#wr-submit'); break;
        case 'cds':
          await page.evaluate(() => document.querySelectorAll('input[type=radio][name$="_freq"][value="0"]').forEach((r) => r.click()));
          await page.click('#cds-continue'); break;
        case 'fixation': case 'blank': case 'practice_feedback': case 'catch_lockout': case 'preload':
          break;
        default: {
          await page.evaluate(() => {
            const sl = document.getElementById('gamma-slider');
            const ok = document.getElementById('gamma-confirm-btn');
            if (sl && ok) { sl.value = String((Number(sl.min) + Number(sl.max)) / 2 + 3);
              sl.dispatchEvent(new Event('input', { bubbles: true })); if (!ok.disabled) ok.click(); return; }
            const b = document.querySelector('.ne-continue-btn');
            if (b && document.querySelector('.calibration-card')) b.click();
          });
          await sleep(100);
        }
      }
    } catch (e) { await sleep(50); }
  }
  throw new Error('timed out at ' + last);
}

// dev.html's custom run: main trials (and the practice) of the given blocks.
async function customRun(page, { practice = true, n = 0, positions = [1] } = {}) {
  await page.waitForSelector('#dev-run-custom');
  await page.evaluate(({ practice, positions }) => {
    document.querySelectorAll('.dev-switches input').forEach((b) => {
      const k = b.getAttribute('data-block'), p = b.getAttribute('data-position');
      if (k) b.checked = (k === 'main' || (practice && k === 'practice'));
      if (b.getAttribute('data-calib')) b.checked = false;
      if (p) b.checked = positions.includes(Number(p));
    });
    const up = document.getElementById('dev-upload'); if (up) up.checked = false;
  }, { practice, positions });
  await page.fill('#dev-n', String(n));
  await page.click('#dev-run-custom');
}

// --- Checks on the recorded rows ---------------------------------------------
const q = (xs, p) => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; };
function dist(xs) {
  if (!xs.length) return 'none';
  const r = (v) => Math.round(v * 10) / 10;
  return `n ${xs.length}, min ${r(q(xs, 0))}, median ${r(q(xs, 0.5))}, 90% ${r(q(xs, 0.9))}, max ${r(q(xs, 1))}`;
}

// Image-trial rows: block 'pairs' with images.
const imageRows = (rows) => rows.filter((r) => r.block === 'pairs' && r.images_shown === true);

function rowChecks(tag, rows, opts = {}) {
  const ir = imageRows(rows);
  const mode = opts.mode || 'decoded';
  const out = { fix: [], ready: [], gap: [], waited: 0, longWaits: 0, late: [] };
  const bad = { fix: [], order: [], rt: [], ready: [], mode: [], prev: [], early: [] };
  ir.forEach((r, i) => {
    const id = `${r.phase} ${r.block_position}/${r.block_trial}`;
    const fix = r.trial_screen_ts - r.fixation_start_ts;
    out.fix.push(fix);
    if (fix < FIX - FIX_EARLY) bad.fix.push([id, fix]);
    else if (fix > FIX + FIX_TOL) {
      if (!r.images_ready_before_trial) bad.fix.push([id, fix, 'images not ready']);
      else out.late.push([id, Math.round(fix * 10) / 10]);
    }
    const seq = [r.prev_trial_end_ts, r.fixation_start_ts, r.trial_screen_ts, r.images_shown_ts, r.response_ts];
    const nums = seq.filter((v) => v !== null && v !== undefined);
    const inOrder = seq.slice(1).every((v) => typeof v === 'number') &&
                    nums.every((v, k) => k === 0 || v >= nums[k - 1]);
    if (!inOrder) bad.order.push([id, seq]);
    out.ready.push(r.images_ready_ms);
    if (r.images_decode_gap_ms !== null) out.gap.push(r.images_decode_gap_ms);
    if (!r.images_ready_before_trial) out.waited++;
    if (r.images_ready_ms > 20) out.longWaits++;
    const rtOk = Math.abs(r.rt - (r.response_ts - r.images_shown_ts)) <= 1.1 &&
                 Math.abs(r.rt_from_trial_start - (r.response_ts - r.trial_screen_ts)) <= 1.1 &&
                 r.rt_from_trial_start >= r.rt;
    if (!rtOk) bad.rt.push([id, r.rt, r.rt_from_trial_start, r.response_ts, r.images_shown_ts, r.trial_screen_ts]);
    const readyOk = Math.abs(r.images_ready_ms - (r.images_shown_ts - r.trial_screen_ts)) <= 0.15 &&
                    (r.images_ready_before_trial === (r.images_ready_ms === 0));
    if (!readyOk) bad.ready.push([id, r.images_ready_ms, r.images_shown_ts - r.trial_screen_ts, r.images_ready_before_trial]);
    const modeOk = r.images_reveal_mode === mode &&
                   (mode === 'decoded' ? typeof r.images_decode_gap_ms === 'number' : r.images_decode_gap_ms === null);
    if (!modeOk) bad.mode.push([id, r.images_reveal_mode, r.images_decode_gap_ms]);
    if (opts.early && opts.early[r.phase + '|' + r.block_position + '|' + r.block_trial] &&
        String(r.response).toLowerCase() !== 'arrowright') bad.early.push([id, r.response]);
  });
  // prev_trial_end_ts: empty on the first trial of a block's practice and
  // main trials (and after a reload), else after the previous trial's answer.
  const all = rows.filter((r) => r.block === 'pairs');
  all.forEach((r, i) => {
    if (r.images_shown !== true) return;
    const before = all[i - 1];
    const first = !before || before.block_position !== r.block_position || before.phase !== r.phase;
    const afterReload = opts.firstAfterReload && opts.firstAfterReload(r);
    if (first || afterReload) {
      if (r.prev_trial_end_ts !== null) bad.prev.push([r.phase, r.block_position, r.block_trial, 'should be empty', r.prev_trial_end_ts]);
    } else {
      const prevResp = before.response_ts !== undefined && before.response_ts !== null ? before.response_ts : null;
      if (typeof r.prev_trial_end_ts !== 'number' || (prevResp !== null && r.prev_trial_end_ts < prevResp)) {
        bad.prev.push([r.phase, r.block_position, r.block_trial, r.prev_trial_end_ts, prevResp]);
      }
    }
  });
  if (out.late.length) console.log(`     (${tag}: fixation more than ${FIX_TOL} ms late on ${JSON.stringify(out.late)}, images ready: a late browser timer)`);
  check(`${tag}: the fixation lasted fixation_ms (${FIX} ms: from ${FIX_EARLY} ms short to ${FIX_TOL} ms late; later on ${out.late.length}, at most 1 %) ` +
        `on all ${ir.length} image trials, also on the ${out.waited} whose images were not ready when it ended`,
        ir.length && !bad.fix.length && out.late.length <= Math.max(1, Math.floor(FIX_LATE_SHARE * ir.length)),
        JSON.stringify([bad.fix.slice(0, 5), out.late]));
  check(`${tag}: timestamps in order on every row (prev_trial_end <= fixation_start <= trial_screen <= images_shown <= response)`,
        !bad.order.length, JSON.stringify(bad.order.slice(0, 3)));
  check(`${tag}: prev_trial_end_ts empty on each first trial, else after the previous trial's answer`,
        !bad.prev.length, JSON.stringify(bad.prev.slice(0, 3)));
  check(`${tag}: rt from the reveal, rt_from_trial_start from the trial screen`, !bad.rt.length, JSON.stringify(bad.rt.slice(0, 3)));
  check(`${tag}: images_ready_ms = images_shown_ts - trial_screen_ts, 0 exactly when images_ready_before_trial`,
        !bad.ready.length, JSON.stringify(bad.ready.slice(0, 3)));
  check(`${tag}: images_reveal_mode '${mode}' on every row` + (mode === 'decoded' ? ', images_decode_gap_ms filled' : ', no decode gap'),
        !bad.mode.length, JSON.stringify(bad.mode.slice(0, 3)));
  if (opts.early) {
    const n = Object.keys(opts.early).length;
    check(`${tag}: ${n} key presses before the reveal ignored (the answer is the key pressed after it)`,
          !bad.early.length, JSON.stringify(bad.early.slice(0, 3)));
  }
  return out;
}

// The block summary columns, against the rows, on every row.
function summaryChecks(tag, rows, positions) {
  positions.forEach((p) => {
    const main = imageRows(rows).filter((r) => r.phase === 'main' && r.block_position === p);
    const ready = main.map((r) => r.images_ready_ms).sort((a, b) => a - b);
    const n = ready.length, m = Math.floor(n / 2);
    const med = n ? Math.round(((n % 2) ? ready[m] : (ready[m - 1] + ready[m]) / 2) * 10) / 10 : null;
    const max = n ? ready[n - 1] : null;
    const fb = main.filter((r) => r.images_reveal_mode === 'fallback').length;
    const vals = rows.map((r) => [r[`images_ready_median_ms_b${p}`], r[`images_ready_max_ms_b${p}`], r[`images_fallback_n_b${p}`]]);
    const same = vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[vals.length - 1]));
    const last = vals[vals.length - 1];
    check(`${tag}: block ${p} summary on every row: median ${last[0]} ms, max ${last[1]} ms, fallback ${last[2]} (of ${n} main image trials)`,
          same && last[0] === med && last[1] === max && last[2] === fb, JSON.stringify({ last, med, max, fb }));
  });
}

// The per-frame record of a page.
async function frameChecks(tag, page, opts = {}) {
  const T = await page.evaluate(() => ({ lone: __T.lone, undecoded: __T.undecodedShown, changes: __T.changes,
    frames: __T.frames, maxHeld: __T.maxHeld, decodeCalls: __T.decodeCalls.length,
    stats: window.PairImages ? PairImages.stats() : null }));
  check(`${tag}: no frame showed one image of a pair without the other (${T.frames} frames checked)`,
        !T.lone.length, JSON.stringify(T.lone.slice(0, 3)));
  if (!opts.fallback) {
    check(`${tag}: every image shown was decoded`, !T.undecoded.length, JSON.stringify(T.undecoded.slice(0, 3)));
  }
  // Every screen that showed two images went from none visible to both
  // visible in one frame.
  let reveals = 0, waits = 0;
  const badStep = [];
  T.changes.forEach((c, i) => {
    if (c.n === 2 && c.nVis === 2) {
      reveals++;
      const p = T.changes[i - 1];
      if (p && p.n === 2 && p.nVis === 0 && !c.fb) waits++;
      if (p && p.n === 2 && p.nVis === 1 && !p.chosenOnly) badStep.push([p, c]);
    }
  });
  const want = opts.screens || 1;
  check(`${tag}: both images became visible in the same frame on every screen (${reveals} screens seen of at least ${want}; ` +
        `${waits} after a wait with the frames empty)`, reveals >= want && !badStep.length, JSON.stringify(badStep.slice(0, 2)));
  if (opts.waited !== undefined) {
    // A wait shorter than a frame is never painted; one over 20 ms must be.
    check(`${tag}: the per-frame check saw ${waits} of the ${opts.waited} waits (frames empty, then both images in one frame), ` +
          `including all ${opts.longWaits} over 20 ms`,
          waits >= opts.longWaits && waits <= opts.waited, `${waits} vs ${opts.longWaits}..${opts.waited}`);
  }
  check(`${tag}: never more than one pair held, and every pair released (prepared ${T.stats && T.stats.prepared}, released ${T.stats && T.stats.released})`,
        T.maxHeld <= 1 && T.stats && T.stats.held === 0 && T.stats.prepared === T.stats.released, JSON.stringify([T.maxHeld, T.stats]));
  return T;
}

// IMAGE_REVEAL_RUNS=A,F runs only those parts (default: all).
const RUNS = (process.env.IMAGE_REVEAL_RUNS || 'A,B,C,D,E,F').split(',');
const run = (k) => RUNS.includes(k);

(async () => {
  const server = await serve();
  const BASE = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--disable-background-timer-throttling',
                                                 '--disable-renderer-backgrounding', '--enable-precise-memory-info'] });
  const report = {};

  async function open(url, inst, ctxIn) {
    const ctx = ctxIn || await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await ctx.addInitScript(instrument, inst);
    await page.route('**/*', (route) => {
      const u = route.request().url();
      if (/unpkg\.com\/@jspsych-contrib\/plugin-pipe/.test(u)) {
        return route.fulfill({ contentType: 'application/javascript', body: PIPE_STUB });
      }
      if (!u.startsWith(BASE)) return route.abort();
      const p = u.slice(BASE.length).split('?')[0];
      if (p === 'data/links/codes.json') return route.fulfill({ contentType: 'application/json', body: CODES.text });
      return route.continue();
    });
    await page.goto(BASE + url);
    return page;
  }
  const rowsOf = (page) => page.evaluate(() => jsPsych.data.get().values());
  async function memory(page, cdp) {
    await cdp.send('HeapProfiler.collectGarbage');
    await sleep(200);
    const m = (await cdp.send('Performance.getMetrics')).metrics;
    const get = (k) => (m.find((x) => x.name === k) || {}).value;
    return { heapMB: Math.round(get('JSHeapUsedSize') / 1e5) / 10, nodes: get('Nodes'),
             held: await page.evaluate(() => PairImages.held()) };
  }
  function printDist(tag, out) {
    console.log(`     images_ready_ms: ${dist(out.ready)}`);
    console.log(`     ready before the trial screen: ${out.ready.length - out.waited} of ${out.ready.length}`);
    console.log(`     fixation (trial_screen_ts - fixation_start_ts): ${dist(out.fix)}`);
    console.log(`     images_decode_gap_ms: ${dist(out.gap)}`);
    report[tag] = { images_ready_ms: out.ready, fixation_ms: out.fix, decode_gap_ms: out.gap, waited: out.waited, longWaits: out.longWaits };
  }

  try {
    // -----------------------------------------------------------------------
    if (run('A')) console.log('\nA. dev.html, block 1 in full, answered as fast as allowed, decoding slowed (0-300 + 0-300 ms)');
    if (run('A')) {
      const page = await open('dev.html?group=participant&slot=1&pid=' + SUPER,
                              { mode: 'random', max: 300, seed: 11, fast: true });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      await customRun(page, { practice: true, n: 0, positions: [1] });
      const mem = {};
      await autopilot(page, {
        fast: true, timeoutMs: 15 * 60 * 1000,
        on: async (pg, s, isNew) => {
          if (isNew && s.block === 'break') {
            const done = await pg.evaluate(() => jsPsych.data.get().filter({ block: 'pairs', phase: 'main' }).count());
            mem[done] = await memory(pg, cdp);
          }
          return null;
        },
      });
      const rows = await rowsOf(page);
      const ir = imageRows(rows);
      const nPractice = ir.filter((r) => r.phase === 'practice').length;
      const nMain = ir.filter((r) => r.phase === 'main').length;
      check(`A: ${nPractice} practice and ${nMain} main image trials recorded (200 main trials less the 5 catch trials)`,
            nPractice === 3 && nMain === 195, `${nPractice} ${nMain}`);
      const early = await page.evaluate(() => __T.earlyPressed);
      const out = rowChecks('A', rows, { early });
      check('A: some trials had to wait (the problem is reproduced) and some did not',
            out.waited > 10 && out.waited < ir.length, String(out.waited));
      const T = await frameChecks('A', page, { screens: ir.length, waited: out.waited, longWaits: out.longWaits });
      const fbRows = rows.filter((r) => r.block === 'practice_feedback').length;
      check(`A: the ${fbRows} feedback screens re-used the decoded images: ${T.decodeCalls} decodes = 2 per image trial (${2 * ir.length})`,
            fbRows === 3 && T.decodeCalls === 2 * ir.length, `${T.decodeCalls} vs ${2 * ir.length}`);
      const fbShown = T.changes.filter((c) => c.fb && c.nVis > 0);
      check('A: the feedback screens showed the images already decoded (the same elements)',
            fbShown.length >= 3 && fbShown.every((c) => c.decoded.every(Boolean)), JSON.stringify(fbShown.slice(0, 3)));
      const keys = Object.keys(mem).map(Number).sort((a, b) => a - b);
      console.log('     memory at the breaks (after a garbage collection): ' +
                  keys.map((k) => `after ${k} trials: ${mem[k].heapMB} MB, ${mem[k].nodes} elements, ${mem[k].held} pair held`).join('; '));
      const a = mem[keys[0]], b = mem[keys[keys.length - 1]];
      check(`A: memory flat: JS heap ${a && a.heapMB} -> ${b && b.heapMB} MB, page elements ${a && a.nodes} -> ${b && b.nodes}, no pair held at the breaks`,
            keys.length === 4 && b.heapMB - a.heapMB < 3 && Math.abs(b.nodes - a.nodes) < 200 &&
            keys.every((k) => mem[k].held === 0), JSON.stringify(mem));
      summaryChecks('A', rows, [1]);
      check('A: the block 2 summary columns stay empty (block 2 not run)',
            rows.every((r) => r.images_ready_median_ms_b2 === null && r.images_fallback_n_b2 === null));
      check('A: catch rows unchanged (no image timing columns)',
            rows.filter((r) => r.block === 'pairs' && r.is_catch).every((r) => r.images_shown_ts === undefined && r.images_reveal_mode === undefined));
      check('A: no page errors', !page.errors.length, page.errors.join('; '));
      // For a fixation more than FIX_TOL late: how many image files were
      // still arriving from the background download during it.
      for (const [id] of out.late) {
        const r = ir.find((x) => `${x.phase} ${x.block_position}/${x.block_trial}` === id);
        const info = await page.evaluate(([a, b]) => {
          const off = Record.sessionTs(0);                // session clock at performance.now() = 0
          const from = a - off, to = b - off;
          const png = performance.getEntriesByType('resource').filter((e) => /\.png$/.test(e.name));
          return { during: png.filter((e) => e.responseEnd >= from && e.responseEnd <= to).length,
                   after: png.filter((e) => e.responseEnd > to).length, total: png.length };
        }, [r.fixation_start_ts, r.trial_screen_ts]);
        console.log(`     (${id}: ${info.during} image files of the background download arrived during that fixation, ` +
                    `${info.after} after it, of ${info.total})`);
      }
      printDist('A', out);
      await page.context().close();
    }

    // -----------------------------------------------------------------------
    if (run('B')) console.log('\nB. Real key presses before the reveal, decoding held on main trials 4 and 7');
    if (run('B')) {
      const page = await open('dev.html?group=participant&slot=1&pid=' + SUPER,
                              { mode: 'random', max: 300, seed: 5, fast: false });
      await customRun(page, { practice: true, n: 8, positions: [1] });
      const HOLD = [4, 7];
      const seen = {};
      await autopilot(page, {
        on: async (pg, s, isNew) => {
          if (s.block === 'pairs' && s.phase === 'main' && HOLD.includes(s.block_trial + 1) && isNew) {
            await pg.evaluate(() => { __T.mode = 'hold'; });     // the next pair's decoding waits
            return null;
          }
          if (s.block === 'pairs' && s.phase === 'main' && HOLD.includes(s.block_trial) && isNew && !seen[s.block_trial]) {
            const r = seen[s.block_trial] = {};
            r.hidden = await pg.evaluate(() => [...document.querySelectorAll('.stim-panel img')]
              .map((i) => getComputedStyle(i).visibility));
            r.frames = await pg.evaluate(() => document.querySelectorAll('.stim-panel').length);
            r.prompt = await pg.evaluate(() => !!document.querySelector('.stim-prompt') && getComputedStyle(document.querySelector('.stim-prompt')).visibility);
            r.queued = await pg.evaluate(() => __T.held.length);
            await pg.keyboard.press('ArrowLeft');               // before the reveal: ignored
            await sleep(400);
            const still = await state(pg);
            r.still = still.block === 'pairs' && still.block_trial === s.block_trial;
            r.stillHidden = await pg.evaluate(() => [...document.querySelectorAll('.stim-panel img')]
              .every((i) => getComputedStyle(i).visibility === 'hidden'));
            await pg.evaluate(() => { __T.mode = 'random'; __T.release(); });
            await pg.waitForFunction(() => [...document.querySelectorAll('.stim-panel img')]
              .every((i) => getComputedStyle(i).visibility === 'visible'), null, { timeout: 5000 });
            await sleep(200);
            await pg.keyboard.press('ArrowRight');              // the answer
            return 'skip';
          }
          return null;
        },
      });
      const rows = await rowsOf(page);
      HOLD.forEach((k) => {
        const r = seen[k] || {};
        const row = imageRows(rows).find((x) => x.phase === 'main' && x.block_trial === k) || {};
        check(`B trial ${k}: the trial screen came after exactly fixation_ms (${Math.round((row.trial_screen_ts - row.fixation_start_ts) * 10) / 10} ms) with the question and both frames, images hidden`,
              r.queued === 2 && r.frames === 2 && r.prompt === 'visible' && JSON.stringify(r.hidden) === '["hidden","hidden"]' &&
              row.trial_screen_ts - row.fixation_start_ts >= FIX - FIX_EARLY && row.trial_screen_ts - row.fixation_start_ts <= FIX + FIX_TOL,
              JSON.stringify([r, row.trial_screen_ts - row.fixation_start_ts]));
        check(`B trial ${k}: ← pressed before the reveal was ignored: 400 ms later still on the trial, images still hidden`,
              r.still && r.stillHidden, JSON.stringify(r));
        check(`B trial ${k}: the answer is → (pressed after the reveal), rt ${row.rt} ms from the reveal, ` +
              `rt_from_trial_start ${row.rt_from_trial_start} ms, images_ready_ms ${row.images_ready_ms}`,
              String(row.response).toLowerCase() === 'arrowright' && row.rt >= 200 && row.rt < 450 &&
              row.images_ready_ms >= 400 && row.images_ready_before_trial === false &&
              Math.abs(row.rt_from_trial_start - (row.rt + row.images_ready_ms)) <= 1.1, JSON.stringify(row));
      });
      const outB = rowChecks('B', rows);
      await frameChecks('B', page, { screens: imageRows(rows).length, waited: outB.waited, longWaits: outB.longWaits });
      check('B: no page errors', !page.errors.length, page.errors.join('; '));
      await page.context().close();
    }

    // -----------------------------------------------------------------------
    if (run('C')) console.log('\nC. The short test link (n = 12), the whole session, answered as fast as allowed, decoding slowed');
    if (run('C')) {
      const page = await open(`dev.html?code=${CODES.codes.test_participant_001}&preset=short&n=12`,
                              { mode: 'random', max: 300, seed: 23, fast: true });
      await autopilot(page, { fast: true });
      const rows = await rowsOf(page);
      const ir = imageRows(rows);
      check(`C: both blocks ran (${ir.length} image trials, practice and feedback included)`,
            [1, 2].every((p) => ir.some((r) => r.block_position === p && r.phase === 'practice') &&
                                ir.some((r) => r.block_position === p && r.phase === 'main')) &&
            rows.some((r) => r.block === 'practice_feedback'), String(ir.length));
      const early = await page.evaluate(() => __T.earlyPressed);
      const out = rowChecks('C', rows, { early });
      const T = await frameChecks('C', page, { screens: ir.length, waited: out.waited, longWaits: out.longWaits });
      check(`C: the feedback screens re-used the decoded images (${T.decodeCalls} decodes = 2 per image trial)`,
            T.decodeCalls === 2 * ir.length, `${T.decodeCalls} vs ${2 * ir.length}`);
      summaryChecks('C', rows, [1, 2]);
      const stub = await page.evaluate(() => JSON.parse(localStorage.getItem('stub_pipe') || '[]'));
      check('C: the session saved (the responses uploaded through the DataPipe stand-in)', stub.length >= 1, JSON.stringify(stub));
      check('C: no page errors', !page.errors.length, page.errors.join('; '));
      printDist('C', out);
      await page.context().close();
    }

    // -----------------------------------------------------------------------
    if (run('D')) console.log('\nD. Fallback, forced');
    for (const mode of (run('D') ? ['fail', 'unsupported'] : [])) {
      const tag = mode === 'fail' ? 'D (decode() fails)' : 'D (no decode())';
      const page = await open('dev.html?group=participant&slot=2&pid=' + SUPER, { mode, max: 300, seed: 3, fast: true });
      await customRun(page, { practice: true, n: 12, positions: [1] });
      await autopilot(page, { fast: true });
      const rows = await rowsOf(page);
      check(`${tag}: decode() ${mode === 'fail' ? 'was called and failed' : 'did not exist'}`,
            await page.evaluate((m) => m === 'fail' ? __T.decodeCalls.length > 0 : typeof HTMLImageElement.prototype.decode === 'undefined', mode));
      rowChecks(tag, rows, { mode: 'fallback' });
      await frameChecks(tag, page, { fallback: true, screens: imageRows(rows).length });
      summaryChecks(tag, rows, [1]);
      const n = imageRows(rows).filter((r) => r.phase === 'main').length;
      const last = rows[rows.length - 1];
      check(`${tag}: images_fallback_n_b1 = ${last.images_fallback_n_b1}, every main image trial (${n})`,
            last.images_fallback_n_b1 === n && n > 0);
      check(`${tag}: no page errors`, !page.errors.length, page.errors.join('; '));
      await page.context().close();
    }

    // -----------------------------------------------------------------------
    if (run('E')) console.log('\nE. A reload in the middle of block 1 (short test link, n = 12)');
    if (run('E')) {
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
      const url = `dev.html?code=${CODES.codes.test_participant_002}&preset=short&n=12`;
      let page = await open(url, { mode: 'random', max: 300, seed: 31, fast: false }, ctx);
      await autopilot(page, { stopAt: (s) => s.block === 'pairs' && s.phase === 'main' && s.block_position === 1 && s.block_trial === 6 });
      await sleep(300);
      const before = (await rowsOf(page)).filter((r) => r.block === 'pairs');
      const lastBefore = before[before.length - 1];
      await page.reload();
      await autopilot(page, {});
      const rows = await rowsOf(page);
      const nWant = await page.evaluate(() => Loader.block(1).rows.length + Loader.block(2).rows.length);
      const pr = rows.filter((r) => r.block === 'pairs');
      const keys = pr.map((r) => r.phase + r.block_position + '/' + r.block_trial);
      check('E: the session resumed and finished; every trial recorded exactly once',
            rows.some((r) => r.block === 'resume') && new Set(keys).size === keys.length &&
            pr.filter((r) => r.phase === 'main').length === nWant, `${keys.length} ${new Set(keys).size} ${nWant}`);
      const firstAfter = imageRows(rows).find((r) => r.phase === 'main' && r.block_position === 1 && r.block_trial === 6);
      check(`E: the first trial after the reload (main 6) has no prev_trial_end_ts, and its times come after the earlier rows' (${lastBefore.response_ts} -> ${firstAfter && firstAfter.fixation_start_ts})`,
            firstAfter && firstAfter.prev_trial_end_ts === null && firstAfter.fixation_start_ts > lastBefore.response_ts,
            JSON.stringify(firstAfter));
      rowChecks('E', rows, { firstAfterReload: (r) => r.phase === 'main' && r.block_position === 1 && r.block_trial === 6 });
      summaryChecks('E', rows, [1, 2]);
      check('E: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    if (run('F')) console.log('\nF. No artificial delay: 40 main trials answered as fast as allowed');
    if (run('F')) {
      const page = await open('dev.html?group=control&slot=3&pid=' + SUPER, { mode: 'none', max: 0, seed: 1, fast: true });
      await customRun(page, { practice: false, n: 40, positions: [1] });
      await autopilot(page, { fast: true });
      const rows = await rowsOf(page);
      const out = rowChecks('F', rows);
      await frameChecks('F', page, { screens: imageRows(rows).length, waited: 0, longWaits: 0 });
      check('F: no page errors', !page.errors.length, page.errors.join('; '));
      printDist('F', out);
      await page.context().close();
    }
  } catch (e) {
    console.error(e);
    results.push(false);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(CODES.dir, { recursive: true, force: true });
  }

  if (process.env.IMAGE_REVEAL_REPORT) fs.writeFileSync(process.env.IMAGE_REVEAL_REPORT, JSON.stringify(report));
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})();
