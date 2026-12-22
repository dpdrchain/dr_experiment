#!/usr/bin/env node
/* =============================================================================
 * tools/test_notify_e2e.js — browser test of the save notifications
 * (src/notify.js; CONFIG.notify.url).
 *
 *   NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_notify_e2e.js
 *
 * Set up as tools/test_sona_e2e.js: the repository served on localhost,
 * config.js changed for the test only (platform 'github', made-up real
 * DataPipe IDs and SONA completion URLs, short timings, and a made-up
 * notification address), temporary link codes outside the repository, the
 * real DataPipe plugin 0.4.0. NOTHING IS SENT: DataPipe, SONA and the
 * notification address (script.google.com) are intercepted here; every
 * beacon is recorded with its time, method, type and body.
 *
 * Checks:
 *   A. a main participant SONA session (index.html), a whole session: ONE
 *      'saved' beacon, right after DataPipe confirmed; exactly the listed
 *      fields in order; plain text, POST, no preflight; the values match
 *      the session; data_filename_masked = the uploaded file's name with
 *      only the sona_id replaced by "*****"; no personal data anywhere
 *      (sona_id, name, email, link code, real file name, answers); the end
 *      screen and the return to SONA as before (not delayed); reopening
 *      the link sends nothing.
 *   B. the short SONA test, the save fails: ONE 'save_failed' beacon as
 *      the download screen is shown (failed_at; the name the file would
 *      have had); no 'saved'; the SONA rules as before.
 *   C. an individual test code, DataPipe "Data received": ONE 'received'
 *      beacon (received_at); the end screen as saved. Notify.send never
 *      sends again in that session, nor on localhost or in Pavlovia's
 *      pilot mode.
 *   D. CONFIG.notify.url empty: no beacon; the end screen and the return
 *      to SONA as before.
 *   E. the beacon blocked (the request aborted), and F. sendBeacon throwing:
 *      nothing changes (end screen, return to SONA, no page errors).
 *   G. a reload during the upload: the session resumes and saves again
 *      under a NEW name (a new save time); ONE 'saved' beacon, with that name
 *      masked.
 *
 * Needs what tools/test_sona_e2e.js needs. About ten minutes. Exit status
 * 0 = all checks passed.
 * ========================================================================== */
'use strict';

const NOTIFY_URL = 'https://script.google.com/macros/s/AKfycbTEST_notify-123/exec';
const FIELDS_FOR = (timeKey) => ['event', 'phase', 'group', 'slot', 'slot_source', 'experiment_version',
  'stimulus_set', 'is_test', 'is_dev', 'session_start_time', timeKey, 'session_duration_s', 'data_filename_masked'];
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SUPER = 'Z_21121989';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-notify-'));

// --- Temporary codes, outside the repository --------------------------------
const CODES = (() => {
  const file = path.join(TMP, 'codes.json');
  execFileSync('python3', [path.join(ROOT, 'tools', 'make_link_codes.py'),
    '--private-dir', path.join(TMP, 'private'), '--public-out', file,
    '--test', '1', '--pilot', '1', '--main', '1', '--study'], { stdio: 'pipe' });
  const lines = fs.readFileSync(path.join(TMP, 'private', 'link_codes_private.csv'), 'utf8')
    .replace(/^﻿/, '').trim().split(/\r?\n/);
  const h = lines[0].split(',');
  const codes = {};
  lines.slice(1).forEach((l) => { const c = l.split(','); codes[c[h.indexOf('link_id')]] = c[h.indexOf('code')]; });
  return { text: fs.readFileSync(file, 'utf8'), codes };
})();

// --- The real DataPipe plugin, 0.4.0 -----------------------------------------
const PIPE_JS = (() => {
  if (process.env.PIPE_PLUGIN) return fs.readFileSync(process.env.PIPE_PLUGIN, 'utf8');
  const dir = path.join(TMP, 'pipe');
  fs.mkdirSync(dir);
  execFileSync('npm', ['pack', '--silent', '@jspsych-contrib/plugin-pipe@0.4.0'], { cwd: dir, stdio: 'pipe' });
  const tgz = fs.readdirSync(dir).find((f) => f.endsWith('.tgz'));
  execFileSync('tar', ['-xzf', tgz], { cwd: dir });
  return fs.readFileSync(path.join(dir, 'package', 'dist', 'index.browser.min.js'), 'utf8');
})();

// --- Test configuration -------------------------------------------------------
const IDS = {
  test: { responses: 'VoYGtg5yKGr2', contact: 'T8mzFmXrMcjw' },
  pilot: { participant: 'PilotPartAAA', control: 'PilotCtrlBBB', contact: 'PilotContCCC' },
  main:  { participant: 'MainPartDDDD', control: 'MainCtrlEEEE', contact: 'MainContFFFF' },
};
const SONA = 'https://sona.example.test/webstudy_credit.aspx?experiment_id=';
const PROGRESS = 'https://bs-hokudai.sona-systems.com/progress.aspx';
// The test completion URL is the real one in config.js (the SONA test
// study, experiment_id 427); its host is intercepted like the others.
const REAL_TEST_URL = (() => {
  const m = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8').match(/^\s*test: '(https:[^']*)',\s*$/m);
  if (!m) throw new Error('config.js: sona.completion_urls.test is not set');
  return m[1];
})();
const SONA_HOSTS = ['https://sona.example.test/', 'https://bs-hokudai.sona-systems.com/'];
const URLS = {
  pilot: { participant: SONA + '11&credit_token=pp&survey_code=', control: SONA + '12&credit_token=pc&survey_code=' },
  main:  { participant: SONA + '21&credit_token=mp&survey_code=', control: SONA + '22&credit_token=mc&survey_code=' },
  test:  REAL_TEST_URL,
};
function configText(opts) {
  let c = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
  const sub = (re, v) => { if (!re.test(c)) throw new Error('config.js: ' + re); c = c.replace(re, v); };
  sub(/platform: 'auto'/, `platform: '${opts.platform || 'github'}'`);
  // Debug on (the debug box with the reasons), whatever config.js says.
  sub(/^  debug: (true|false),/m, '  debug: true,');
  // The short SONA test on the participant study code, as these tests expect,
  // whichever group config.js uses.
  sub(/short_test_link_id: '[^']*'/, "short_test_link_id: 'test_participant_study'");
  // Both real phases filled in below, so both in use (main codes run).
  sub(/active_phases: \['test', 'pilot'\],/, "active_phases: ['test', 'pilot', 'main'],");
  for (const ph of ['pilot', 'main']) {
    for (const k of ['participant', 'control', 'contact']) {
      // The phase's DataPipe ID, whatever config.js holds (a placeholder or
      // the real ID): the block `    <phase>: {` in datapipe, 6-space keys.
      sub(new RegExp(`(\\n    ${ph}: \\{\\n(?:      \\w+: *'[^']*',[^\\n]*\\n)*?      ${k}: *)'[^']*'`), `$1'${IDS[ph][k]}'`);
    }
    for (const g of ['participant', 'control']) {
      // The SONA completion URL, whatever config.js holds (8-space keys).
      sub(new RegExp(`(\\n      ${ph}: \\{\\n(?:        \\w+: *'[^']*',[^\\n]*\\n)*?        ${g}: *)'[^']*'`), `$1'${URLS[ph][g]}'`);
    }
  }
  // The real test URL as in config.js, or (testUrl: false) empty.
  if (opts.testUrl === false) sub(/^      test: 'https:[^']*',\n/m, `      test: '',\n`);
  sub(/fixation_ms: 500/, 'fixation_ms: 1');
  sub(/blank_ms:    250/, 'blank_ms:    1');
  sub(/practice_feedback_ms: 900/, 'practice_feedback_ms: 1');
  sub(/first_feedback_ms: 3000/, 'first_feedback_ms: 1');
  sub(/rest_ms: 60000/, 'rest_ms: 300');
  // DataPipe retried every 0.5 s for 2 s (save.js, step 1) instead of 10 s for 1 minute.
  sub(/retry_every_ms:  \d+/, 'retry_every_ms:  500');
  sub(/retry_for_ms:    \d+/, 'retry_for_ms:    2000');
  // The notification address (intercepted), or (notify: false) empty,
  // whatever config.js holds.
  // (The block may hold commented-out lines before the live url.)
  sub(/^  notify: \{\n(?:\s*\/\/[^\n]*\n)*\s*url: '[^']*',\n/m, `  notify: {\n    url: '${opts.notify !== false ? NOTIFY_URL : ''}',\n`);
  return c;
}

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
                '.json': 'application/json', '.png': 'image/png' };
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

// --- The intercepted services ---------------------------------------------------
// DataPipe: one counter per experiment (as DataPipe: 0 .. n-1, then 0).
const pipe = {
  counters: {},            // experimentID -> next number
  conditionLog: [],        // { id, n, at, failed }
  dataLog: [],             // { id, filename, at, answeredAt }
  sona: [],                // { url, at }
  failConditions: [],      // queue of 'network' | 'error' for the next requests
  failSave: false,
  saveReply: 'success',    // 'success' | 'received' (DataPipe: Zenodo later)
  holdFirstSave: false,    // never answer the first responses upload
  beacons: [],             // { at, method, type, contentType, body }
  files: [],               // encrypted data files (step 2 of the saving), not notifications
  beaconMode: 'ok',        // 'ok' | 'abort'
  start: {},               // experimentID -> first number
  reset() {
    this.conditionLog = []; this.dataLog = []; this.sona = [];
    this.failConditions = []; this.failSave = false; this.saveReply = 'success';
    this.holdFirstSave = false; this.beacons = []; this.beaconMode = 'ok';
    this.files = [];
  },
};

async function state(page) {
  return page.evaluate(() => {
    if (typeof jsPsych === 'undefined' || !jsPsych.getCurrentTrial) return null;
    const t = jsPsych.getCurrentTrial();
    if (!t) return { block: null, end: !!document.querySelector('.end-card') };
    const d = (typeof t.data === 'function') ? t.data() : (t.data || {});
    return { block: d.block || null, step: d.calibration_step || null, is_catch: d.is_catch,
             catch_target: d.catch_target, block_trial: d.block_trial, phase: d.phase,
             block_position: d.block_position, episode: d.episode,
             end: !!document.querySelector('.end-card') };
  }).catch(() => null);
}

// Runs to the final screen (or until opts.stopAt(s) is true).
async function autopilot(page, opts = {}) {
  const seen = [];
  let last = null, lastAt = 0;
  const deadline = Date.now() + (opts.timeoutMs || 6 * 60 * 1000);
  while (Date.now() < deadline) {
    const s = await state(page);
    if (!s) { await sleep(40); continue; }
    if (s.end) return seen;
    const sig = JSON.stringify([s.block, s.step, s.block_trial, s.phase, s.block_position, s.episode]);
    const isNew = sig !== last;
    if (!isNew && Date.now() - lastAt < 400) { await sleep(25); continue; }
    if (isNew) seen.push(s);
    last = sig; lastAt = Date.now();
    if (opts.stopAt && opts.stopAt(s)) return seen;
    if (opts.on && (await opts.on(page, s, isNew)) === 'skip') continue;
    const tap = (sel) => page.evaluate((x) => { const e = document.querySelector(x); if (e && !e.disabled) e.click(); return !!e; }, sel);
    try {
      switch (s.block) {
        case 'consent': await tap('#consent-checkbox'); await tap('#consent-agree'); break;
        case 'fullscreen': await page.click('#jspsych-fullscreen-btn'); break;
        case 'resume': await page.click('.jspsych-btn'); break;
        case 'participant_id':
          if (!(await page.$eval('#pid-input', (e) => e.readOnly))) await page.fill('#pid-input', opts.id || SUPER);
          await page.fill('#contact-name', 'Test Person');
          await page.fill('#contact-email', 'test.person@example.com');
          await page.click('#jspsych-survey-html-form-next'); break;
        case 'condition_retry': await page.click('.jspsych-btn'); break;
        case 'condition_request': await sleep(50); break;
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
          await page.keyboard.press(s.is_catch ? s.catch_target : (s.block_trial % 2 ? 'ArrowLeft' : 'ArrowRight'));
          break;
        case 'rest': await tap('#rest-continue'); await sleep(100); break;
        case 'word_ratings':
          await page.evaluate(() => document.querySelectorAll('.wr-row[data-word]').forEach((row, i) => {
            const r = row.querySelectorAll('input[type=radio]'); r[i % r.length].click(); }));
          await page.click('#wr-submit'); break;
        case 'cds':
          await page.evaluate(() => document.querySelectorAll('input[type=radio][name$="_freq"][value="0"]').forEach((r) => r.click()));
          await page.click('#cds-continue'); break;
        default: {
          await page.evaluate(() => {
            const sl = document.getElementById('gamma-slider');
            const ok = document.getElementById('gamma-confirm-btn');
            if (sl && ok) { sl.value = String((Number(sl.min) + Number(sl.max)) / 2 + 3);
              sl.dispatchEvent(new Event('input', { bubbles: true })); if (!ok.disabled) ok.click(); return; }
            const b = document.querySelector('.ne-continue-btn');
            if (b && document.querySelector('.calibration-card')) b.click();
          });
          await sleep(80);
        }
      }
    } catch (e) { await sleep(60); }
  }
  throw new Error('timed out at ' + last);
}

// The ID screen of a SONA session: the ID filled in with the sona_id and
// read-only (greyed), name and email both required (Continue does nothing
// while either is empty, with the "please enter" message), labels without
// "(optional)", no "ID, or name and email" text.

async function rows(page) {
  return page.evaluate(() => jsPsych.data.get().values());
}

(async () => {
  const server = await serve();
  const BASE = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch();
  const preflights = [];

  async function context(opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    if (opts.throwBeacon) {
      await ctx.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'sendBeacon', {
          configurable: true, value: function () { throw new Error('sendBeacon blocked'); } });
      });
    }
    return ctx;
  }
  async function open(ctx, url, opts = {}) {
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    const cfg = configText(opts);
    await page.route('**/*', async (route) => {
      const req = route.request();
      const u = req.url();
      if (u.startsWith('https://script.google.com/')) {
        if (req.method() === 'OPTIONS') { preflights.push(u); return route.fulfill({ status: 204 }); }
        // Step 2 of the saving (an encrypted data file, src/save.js) goes
        // to the same address; it is not a notification. Refused here, so
        // a failed save still ends with the download (tested in
        // tools/test_robust_saving_e2e.js).
        if (/^\s*\{\s*"type"\s*:\s*"data_file"/.test(req.postData() || '')) {
          pipe.files.push({ at: Date.now(), body: req.postData() });
          return route.fulfill({ status: 500, contentType: 'text/html', body: '<html>error</html>' });
        }
        pipe.beacons.push({ at: Date.now(), url: u, method: req.method(), type: req.resourceType(),
                            contentType: req.headers()['content-type'] || '', body: req.postData() || '' });
        if (pipe.beaconMode === 'abort') return route.abort('blockedbyclient');
        return route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      }
      if (/unpkg\.com\/@jspsych-contrib\/plugin-pipe/.test(u)) {
        return route.fulfill({ contentType: 'application/javascript', body: PIPE_JS });
      }
      if (u.startsWith('https://pipe.jspsych.org/api/condition/')) {
        const body = JSON.parse(req.postData() || '{}');
        const id = body.experimentID;
        pipe.conditionLog.push({ id, at: Date.now() });
        if (!(id in pipe.counters)) pipe.counters[id] = pipe.start[id] || 0;
        const n = pipe.counters[id];
        pipe.counters[id] = (n + 1) % 128;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ condition: n }) });
      }
      if (u.startsWith('https://pipe.jspsych.org/api/data/')) {
        const body = JSON.parse(req.postData() || '{}');
        const entry = { id: body.experimentID, filename: body.filename, at: Date.now(), data: body.data };
        pipe.dataLog.push(entry);
        const isContact = /_contact_/.test(body.filename);
        if (!isContact && pipe.holdFirstSave) {
          pipe.holdFirstSave = false;
          entry.held = true;
          return;                                   // never answered (the page reloads)
        }
        await sleep(isContact ? 50 : 1500);
        entry.answeredAt = Date.now();
        if (pipe.failSave && !isContact) {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ error: 'UPLOAD_FAILED' }) });
        }
        const msg = (!isContact && pipe.saveReply === 'received')
          ? 'Data received. It will be uploaded to OSF when the service is available.' : 'Success';
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: msg }) });
      }
      if (SONA_HOSTS.some((h) => u.startsWith(h))) {
        pipe.sona.push({ url: u, at: Date.now() });
        return route.fulfill({ contentType: 'text/html', body: '<html><body><h1 id="sona">SONA</h1></body></html>' });
      }
      if (!u.startsWith(BASE)) return route.abort();
      const p = u.slice(BASE.length).split('?')[0];
      if (p === 'data/links/codes.json') return route.fulfill({ contentType: 'application/json', body: CODES.text });
      if (p === 'config.js') return route.fulfill({ contentType: 'application/javascript', body: cfg });
      return route.continue();
    });
    await page.goto(BASE + url);
    return page;
  }
  const C = CODES.codes;
  const last = (r) => r[r.length - 1] || {};
  const responses = () => pipe.dataLog.filter((d) => !/_contact_/.test(d.filename) && !d.held);

  // The message: exactly the fields, the values of the session, the masked
  // name; nothing personal. `secrets` must appear nowhere in the body.
  function checkMessage(tag, b, want, secrets) {
    let m = null;
    try { m = JSON.parse(b.body); } catch (e) { /* checked below */ }
    const timeKey = { saved: 'saved_at', received: 'received_at', save_failed: 'failed_at' }[want.event];
    check(`${tag}: a POST beacon (type ${b.type}), plain text (${b.contentType}), no preflight`,
          b.method === 'POST' && /^text\/plain/.test(b.contentType) && b.url === NOTIFY_URL && !preflights.length,
          JSON.stringify([b.method, b.type, b.contentType, preflights]));
    check(`${tag}: exactly the fields, in order: ${FIELDS_FOR(timeKey).join(', ')}`,
          m && JSON.stringify(Object.keys(m)) === JSON.stringify(FIELDS_FOR(timeKey)), b.body);
    if (!m) return null;
    const vals = Object.keys(want).every((k) => m[k] === want[k]);
    const t = new Date(m[timeKey]).getTime(), s0 = new Date(m.session_start_time).getTime();
    check(`${tag}: the values match the session (${Object.keys(want).join(', ')}; duration = ${timeKey} - start)`,
          vals && /Z$/.test(m[timeKey]) && m.session_duration_s === Math.max(0, Math.round((t - s0) / 1000)),
          JSON.stringify([m, want]));
    const leaks = secrets.filter((x) => x && b.body.includes(x));
    check(`${tag}: no personal data in the message (${secrets.filter(Boolean).length} values looked for)`, !leaks.length, leaks.join(', '));
    return m;
  }
  // The would-be or real file name, with only the identifier masked.
  const masked = (name, id) => {
    const parts = name.split('_' + id + '_');
    return parts.length === 2 ? parts[0] + '_*****_' + parts[1] : null;
  };

  try {
    // -----------------------------------------------------------------------
    console.log('\nA. Main participant SONA session (index.html), a whole session');
    {
      pipe.reset();
      pipe.start[IDS.main.participant] = 6;          // -> slot 7
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=1234567&lang=en`);
      await autopilot(page, {});
      const endAt = Date.now();
      const r = await rows(page);
      await sleep(7000);
      const resp = responses();
      check('one beacon, and only one', pipe.beacons.length === 1, JSON.stringify(pipe.beacons.map((b) => b.body)));
      const b = pipe.beacons[0] || { body: '' };
      check('sent right after DataPipe confirmed the save (within 1 s), before the final screen',
            resp.length === 1 && b.at >= resp[0].answeredAt && b.at - resp[0].answeredAt < 1000 && b.at <= endAt + 50,
            JSON.stringify([b.at, resp[0] && resp[0].answeredAt, endAt]));
      const realName = resp[0] && resp[0].filename;
      const S = pipe.sona[0];
      const m = checkMessage('saved', b, {
        event: 'saved', phase: 'main', group: 'participant', slot: 7, slot_source: 'datapipe',
        experiment_version: '1.0.0-v5c', stimulus_set: 'v5c_180', is_test: false, is_dev: false,
        data_filename_masked: masked(realName || '', '1234567'),
      }, ['1234567', 'Test Person', 'test.person@example.com', C.main_participant_study, realName, 'test words', 'R_abcDEF123ghi456']);
      check(`data_filename_masked "${m && m.data_filename_masked}" = the uploaded name with only the sona_id replaced`,
            m && realName && /^main_participant_1234567_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(realName) &&
            m.data_filename_masked === realName.replace('_1234567_', '_*****_'), JSON.stringify([realName, m && m.data_filename_masked]));
      check('the session start matches the data (session_start_time)', m && m.session_start_time === last(r).session_start_time,
            JSON.stringify([m && m.session_start_time, last(r).session_start_time]));
      check('the final screen came straight after the save (within 1 s), the return to SONA about 5 s later, as before',
            resp.length === 1 && endAt - resp[0].answeredAt < 1000 && S && S.url === URLS.main.participant + '1234567' &&
            S.at - endAt >= 4000 && S.at - endAt <= 6500, JSON.stringify([endAt - (resp[0] || {}).answeredAt, S && S.at - endAt]));
      check('no page errors', !page.errors.length, page.errors.join('; '));
      await page.close();
      const again = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=1234567&lang=en`);
      await sleep(2500);
      check('reopening the same link: the completion message, no second beacon',
            (await state(again)).block === 'already_completed' && pipe.beacons.length === 1);
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\nB. The short SONA test, the save fails');
    {
      pipe.reset();
      pipe.failSave = true;
      const ctx = await context();
      const page = await open(ctx, `dev.html?code=${C.test_participant_study}&sona_id=TEST01&lang=ja&preset=short&n=1`);
      await autopilot(page, {});
      await sleep(800);
      const r = await rows(page);
      const would = last(r).data_filename;
      check('one beacon, save_failed (no saved)', pipe.beacons.length === 1 && JSON.parse(pipe.beacons[0].body).event === 'save_failed',
            JSON.stringify(pipe.beacons.map((b) => b.body)));
      const m = checkMessage('save_failed', pipe.beacons[0] || { body: '' }, {
        event: 'save_failed', phase: 'test', group: 'participant', slot_source: 'datapipe',
        is_test: true, is_dev: true, data_filename_masked: masked(would || '', 'TEST01'),
      }, ['TEST01', 'Test Person', 'test.person@example.com', C.test_participant_study, would]);
      check(`the name the file would have had, masked: ${m && m.data_filename_masked}`,
            m && /^dev_test_participant_\*{5}_v5c_180_.*\.csv$/.test(m.data_filename_masked) && would &&
            m.data_filename_masked === would.replace('_TEST01_', '_*****_'), would);
      check('the encrypted copy was tried (step 2, refused here), then the download screen; no return to SONA by itself',
            pipe.files.length === 2 && !!(await page.$('#end-download')) && !pipe.sona.length);
      await page.click('#end-download');
      await sleep(300);
      await page.click('#end-sona');
      await sleep(800);
      check('after the download, the button returns to SONA as before; still one beacon',
            pipe.sona.length === 1 && pipe.sona[0].url === URLS.test + 'TEST01' && pipe.beacons.length === 1, JSON.stringify(pipe.sona));
      check('no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\nC. An individual test code, DataPipe "Data received"');
    {
      pipe.reset();
      pipe.saveReply = 'received';
      const ctx = await context();
      const page = await open(ctx, `dev.html?code=${C.test_participant_001}&lang=en&preset=short&n=1`);
      await autopilot(page, {});
      await sleep(800);
      const resp = responses();
      const realName = resp[0] && resp[0].filename;
      check('one beacon, received', pipe.beacons.length === 1 && JSON.parse(pipe.beacons[0].body).event === 'received',
            JSON.stringify(pipe.beacons.map((b) => b.body)));
      checkMessage('received', pipe.beacons[0] || { body: '' }, {
        event: 'received', phase: 'test', group: 'participant', slot: 1, slot_source: 'code',
        is_test: true, is_dev: true, data_filename_masked: masked(realName || '', SUPER),
      }, [SUPER, 'Test Person', 'test.person@example.com', C.test_participant_001, realName]);
      const end = await page.evaluate(() => ({ failed: !!document.getElementById('end-download'),
        text: document.querySelector('.end-card').innerText }));
      check('the end screen as saved (no download screen)', !end.failed, end.text.slice(0, 200));
      const again = await page.evaluate(() => {
        const out = { received: Notify.send('received') };
        const keep = [CONFIG.platform, window.PAVLOVIA && PAVLOVIA.pilot];
        CONFIG.platform = 'local'; out.local = Notify.send('save_failed');
        CONFIG.platform = 'pavlovia'; PAVLOVIA.pilot = true; out.pilot = Notify.send('save_failed');
        CONFIG.platform = keep[0]; PAVLOVIA.pilot = keep[1];
        return out;
      });
      await sleep(500);
      check('nothing more is sent: received again, nor anything on localhost or in Pavlovia\'s pilot mode',
            again.received === false && again.local === false && again.pilot === false &&
            pipe.beacons.length === 1, JSON.stringify([again, pipe.beacons.length]));
      check('no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    for (const [label, opts, ctxOpts, mode] of [
      ['D. CONFIG.notify.url empty', { notify: false }, {}, 'ok'],
      ['E. The beacon blocked (the request aborted)', {}, {}, 'abort'],
      ['F. sendBeacon throwing', {}, { throwBeacon: true }, 'ok'],
    ]) {
      console.log('\n' + label);
      pipe.reset();
      pipe.beaconMode = mode;
      const ctx = await context(ctxOpts);
      const page = await open(ctx, `dev.html?code=${C.test_participant_study}&sona_id=TEST02&lang=en&preset=short&n=1`, opts);
      await autopilot(page, {});
      const endAt = Date.now();
      await sleep(7000);
      const resp = responses();
      const S = pipe.sona[0];
      const tag = label.slice(0, 1);
      check(`${tag}: beacons ${mode === 'abort' ? 'attempted once (blocked)' : 'none'}`,
            pipe.beacons.length === (mode === 'abort' ? 1 : 0), JSON.stringify(pipe.beacons.map((b) => b.body)));
      check(`${tag}: the final screen straight after the save, the return to SONA about 5 s later, as before`,
            resp.length === 1 && endAt - resp[0].answeredAt < 1000 && S && S.url === URLS.test + 'TEST02' &&
            S.at - endAt >= 4000 && S.at - endAt <= 6500, JSON.stringify([resp.length, S]));
      check(`${tag}: no page errors`, !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\nG. A reload during the upload');
    {
      pipe.reset();
      pipe.holdFirstSave = true;
      const ctx = await context();
      const url = `dev.html?code=${C.test_control_001}&lang=ja&preset=short&n=1`;
      let page = await open(ctx, url);
      await autopilot(page, { stopAt: () => pipe.dataLog.some((d) => d.held) });
      for (let i = 0; i < 100 && !pipe.dataLog.some((d) => d.held); i++) await sleep(100);
      await sleep(300);
      check('the first upload is waiting (never answered); no beacon yet', pipe.dataLog.some((d) => d.held) && !pipe.beacons.length);
      await page.close();
      page = await open(ctx, url);
      await autopilot(page, {});
      await sleep(800);
      const resp = responses();
      const heldName = (pipe.dataLog.find((d) => d.held) || {}).filename;
      const realName = resp.length ? resp[resp.length - 1].filename : null;
      check('resumed and saved again under a NEW name (another save time than the held upload); one beacon, saved',
            realName && heldName && realName !== heldName && /_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(realName) &&
            pipe.beacons.length === 1 && JSON.parse(pipe.beacons[0].body).event === 'saved',
            JSON.stringify([heldName, realName, pipe.beacons.map((b) => b.body)]));
      const m = JSON.parse((pipe.beacons[0] || { body: '{}' }).body);
      check(`the masked name is the saved name masked: ${m.data_filename_masked}`,
            realName && m.data_filename_masked === realName.replace('_' + SUPER + '_', '_*****_'));
      const r2 = await page.evaluate(() => Notify.send('saved'));
      await sleep(400);
      check('asked to send saved again: nothing', r2 === false && pipe.beacons.length === 1);
      await ctx.close();
    }
  } catch (e) {
    console.error(e);
    results.push(false);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})();
