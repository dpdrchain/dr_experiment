#!/usr/bin/env node
/* =============================================================================
 * tools/test_sona_e2e.js — browser test of SONA recruitment: study codes,
 * the slot from DataPipe's condition assignment, the uploads per phase and
 * group, and the return to SONA.
 *
 *   NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_sona_e2e.js
 *
 * Serves the repository on http://localhost with config.js changed for the
 * test only: platform 'github', made-up IDs for the six real DataPipe
 * experiments, made-up SONA completion URLs, and short timings (fixation,
 * blank, feedback, rest) so a whole session takes about a minute.
 * Temporary link codes (individual and study codes) are made with
 * tools/make_link_codes.py in the system's temporary folder, never in the
 * repository.
 *
 * NOTHING IS SENT: every request that is not to the local server is
 * intercepted. The real DataPipe plugin (@jspsych-contrib/plugin-pipe
 * 0.4.0, the version the experiment loads) is fetched once with
 * `npm pack` into the temporary folder (or given with PIPE_PLUGIN=<file>)
 * and served in place of unpkg.com; its requests to pipe.jspsych.org are
 * answered here: /api/condition/ by a counter per experiment (0, 1, 2, ...
 * as DataPipe does), /api/data/ by "Success" after 1.5 s (or an error,
 * when a test says so). SONA's completion URLs are answered by a stand-in
 * page, and every visit is recorded with its time.
 *
 * Checks:
 *   1. main participant study code, EN, a whole session: no condition
 *      request before consent and the ID screen are done; one request, to
 *      the main participant responses experiment; slot = condition + 1 on
 *      every row (slot_source 'datapipe', datapipe_condition, sona_id);
 *      the responses to that experiment and the contact file to the main
 *      contact experiment, named main_participant_<sona_id>_... and
 *      main_participant_contact_<sona_id>_...; the return to SONA only
 *      after DataPipe confirmed the save, about 5 s later, to the
 *      completion URL + sona_id. Then the same link and sona_id shows only
 *      the completion message; another sona_id starts normally.
 *   2. main control study code, JA: the slot from the main control
 *      experiment; a reload mid-session resumes with the same slot and no
 *      second request; the save fails: the download screen, no return to
 *      SONA by itself; after the download, the button returns to SONA.
 *   3. pilot participant study code: the request fails twice (no network,
 *      then an error reply): the "try again" screen, the second time with
 *      the contact sentence; the third request succeeds.
 *   4. invalid links: a study code with no sona_id, an empty one, one with
 *      a dash, 13 characters, or the unreplaced %SURVEY_CODE%: the invalid
 *      link screen, no request.
 *   5. a superuser ID on a real (main) study link: the TEST counter and
 *      test experiments, rerouted_to_test on every row, the return to the
 *      test completion URL (set for this check).
 *   6. a test study code (test completion URL empty): the TEST counter and
 *      experiments, no return to SONA.
 *   7. dev.html with a study code: the TEST counter; no return to SONA.
 *   8. an individual test code with a sona_id, a whole session: sona_id
 *      ignored (not recorded), slot from the code, no condition request,
 *      test experiments, no return to SONA.
 *   9. an individual pilot code with a sona_id: ignored; pilot experiments;
 *      file name pilot_participant_<participant ID>_...
 *  10. Pavlovia: a study code shows the invalid link screen.
 *
 * Needs Node 18+, Playwright with its Chromium (as for
 * tools/test_trial_label.js), python3 and npm (or PIPE_PLUGIN). About eight
 * minutes. Exit status 0 = all checks passed.
 * ========================================================================== */
'use strict';

const fs   = require('fs');
const os   = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SUPER = 'Z_21121989';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-sona-'));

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
const URLS = {
  pilot: { participant: SONA + '11&credit_token=pp&survey_code=', control: SONA + '12&credit_token=pc&survey_code=' },
  main:  { participant: SONA + '21&credit_token=mp&survey_code=', control: SONA + '22&credit_token=mc&survey_code=' },
  test:  SONA + '99&credit_token=tt&survey_code=',
};
function configText(opts) {
  let c = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
  const sub = (re, v) => { if (!re.test(c)) throw new Error('config.js: ' + re); c = c.replace(re, v); };
  sub(/platform: 'auto'/, `platform: '${opts.platform || 'github'}'`);
  for (const ph of ['pilot', 'main']) {
    for (const k of ['participant', 'control', 'contact']) {
      sub(new RegExp(`'\\[${ph.toUpperCase()} ${k.toUpperCase()}( RESPONSES)? ID\\]'`), `'${IDS[ph][k]}'`);
    }
    for (const g of ['participant', 'control']) {
      sub(new RegExp(`'\\[${ph.toUpperCase()} ${g.toUpperCase()} COMPLETION URL\\]'`), `'${URLS[ph][g]}'`);
    }
  }
  sub(/      test: '',\n/, `      test: '${opts.testUrl ? URLS.test : ''}',\n`);
  sub(/fixation_ms: 500/, 'fixation_ms: 1');
  sub(/blank_ms:    250/, 'blank_ms:    1');
  sub(/practice_feedback_ms: 900/, 'practice_feedback_ms: 1');
  sub(/first_feedback_ms: 3000/, 'first_feedback_ms: 1');
  sub(/rest_ms: 60000/, 'rest_ms: 300');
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
  start: {},               // experimentID -> first number
  reset() {
    this.conditionLog = []; this.dataLog = []; this.sona = [];
    this.failConditions = []; this.failSave = false;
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
          await page.fill('#pid-input', opts.id || SUPER);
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

async function rows(page) {
  return page.evaluate(() => jsPsych.data.get().values());
}

(async () => {
  const server = await serve();
  const BASE = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch();

  async function context() {
    return browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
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
      if (/unpkg\.com\/@jspsych-contrib\/plugin-pipe/.test(u)) {
        return route.fulfill({ contentType: 'application/javascript', body: PIPE_JS });
      }
      if (u.startsWith('https://pipe.jspsych.org/api/condition/')) {
        const body = JSON.parse(req.postData() || '{}');
        const id = body.experimentID;
        const fail = pipe.failConditions.shift();
        pipe.conditionLog.push({ id, at: Date.now(), failed: fail || null });
        if (fail === 'network') return route.abort('connectionfailed');
        if (fail === 'error') return route.fulfill({ contentType: 'application/json',
          body: JSON.stringify({ error: 'CONDITION_ASSIGNMENT_NOT_ENABLED' }) });
        if (!(id in pipe.counters)) pipe.counters[id] = pipe.start[id] || 0;
        const n = pipe.counters[id];
        pipe.counters[id] = (n + 1) % 128;
        pipe.conditionLog[pipe.conditionLog.length - 1].n = n;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ condition: n }) });
      }
      if (u.startsWith('https://pipe.jspsych.org/api/data/')) {
        const body = JSON.parse(req.postData() || '{}');
        const entry = { id: body.experimentID, filename: body.filename, at: Date.now(), data: body.data };
        pipe.dataLog.push(entry);
        const isContact = /_contact_/.test(body.filename);
        await sleep(isContact ? 50 : 1500);
        entry.answeredAt = Date.now();
        if (pipe.failSave && !isContact) {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ error: 'UPLOAD_FAILED' }) });
        }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: 'Success' }) });
      }
      if (u.startsWith('https://sona.example.test/')) {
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

  try {
    // -----------------------------------------------------------------------
    console.log('\n1. Main participant study code, EN, a whole session');
    {
      pipe.reset();
      pipe.start[IDS.main.participant] = 70;          // -> slot 71, row 7
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=1234567&lang=en`);
      let beforeId = null;
      await autopilot(page, {
        id: 'R_abcDEF123ghi456',
        on: async (pg, s, isNew) => {
          if (isNew && s.block === 'participant_id') beforeId = pipe.conditionLog.length;
          return null;
        },
      });
      const endAt = Date.now();
      const r = await rows(page);
      check('no condition request before consent and the ID screen were done', beforeId === 0, beforeId);
      check('one condition request, to the main participant responses experiment',
            pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.main.participant,
            JSON.stringify(pipe.conditionLog));
      const idRow = r.findIndex((x) => x.block === 'participant_id');
      const condRow = r.findIndex((x) => x.block === 'condition_request');
      check('the request comes after the consent and ID rows', idRow > 0 && condRow > idRow &&
            r.findIndex((x) => x.block === 'consent') < idRow, [idRow, condRow]);
      const L = last(r);
      check('slot = condition + 1 = 71 (row 7) on every row, slot_source datapipe, datapipe_condition 70',
            r.every((x) => x.slot === 71 && x.slot_source === 'datapipe' && x.datapipe_condition === 70 &&
                           x.assignment_row === 7), JSON.stringify([L.slot, L.slot_source, L.datapipe_condition, L.assignment_row]));
      check('sona_id 1234567 on every row; link_phase main; datapipe_route main; not rerouted',
            r.every((x) => x.sona_id === '1234567' && x.link_phase === 'main' && x.datapipe_route === 'main' &&
                           x.rerouted_to_test === false), JSON.stringify([L.sona_id, L.datapipe_route, L.rerouted_to_test]));
      const resp = pipe.dataLog.filter((d) => !/_contact_/.test(d.filename));
      const cont = pipe.dataLog.filter((d) => /_contact_/.test(d.filename));
      check('responses to the main participant experiment, main_participant_1234567_v5c_180_<Japan time>.csv',
            resp.length === 1 && resp[0].id === IDS.main.participant &&
            /^main_participant_1234567_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(resp[0].filename),
            JSON.stringify(resp.map((d) => [d.id, d.filename])));
      check('contact file to the main contact experiment, main_participant_contact_1234567_..., with sona_id',
            cont.length === 1 && cont[0].id === IDS.main.contact &&
            /^main_participant_contact_1234567_\d{4}/.test(cont[0].filename) &&
            /^participant_id,sona_id,/.test(cont[0].data) && /,1234567,/.test(cont[0].data),
            JSON.stringify(cont.map((d) => [d.id, d.filename])));
      // The return to SONA: after DataPipe confirmed (1.5 s after the
      // upload began), about 5 s after the final screen appeared.
      await sleep(7000);
      const sona = pipe.sona;
      check('returned to SONA once, to the main participant completion URL + sona_id',
            sona.length === 1 && sona[0].url === URLS.main.participant + '1234567', JSON.stringify(sona));
      check('...only after DataPipe confirmed the save',
            sona.length === 1 && resp.length === 1 && sona[0].at >= resp[0].answeredAt, JSON.stringify([sona[0] && sona[0].at, resp[0] && resp[0].answeredAt]));
      check('...automatically, about 5 s after the final screen (' +
            (sona[0] ? ((sona[0].at - endAt) / 1000).toFixed(1) : '?') + ' s)',
            sona.length === 1 && sona[0].at - endAt >= 4000 && sona[0].at - endAt <= 6500);
      check('no page errors', !page.errors.length, page.errors.join('; '));
      const header = (resp[0] ? resp[0].data : '').split('\n')[0].split(',');
      console.log(`     (the uploaded file: ${r.length} rows, ${header.length} columns)`);
      await page.close();
      // The same link and sona_id again: only the completion message.
      pipe.reset();
      const again = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=1234567&lang=en`);
      await sleep(1500);
      check('the same study link and sona_id again: only the completion message, no request',
            (await state(again)).block === 'already_completed' && !pipe.conditionLog.length);
      await again.close();
      const other = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=7654321&lang=en`);
      await sleep(1500);
      check('the same study link with another sona_id: starts normally (consent)',
            (await state(other)).block === 'consent');
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n2. Main control study code, JA: reload resumes with the same slot; failed save');
    {
      pipe.reset();
      pipe.start[IDS.main.control] = 5;               // -> slot 6
      const ctx = await context();
      const url = `index.html?code=${C.main_control_study}&sona_id=ABC123&lang=ja`;
      let page = await open(ctx, url);
      await autopilot(page, { id: 'R_ZZZzzz999yyy777', stopAt: (s) => s.block === 'pairs' && s.phase === 'main' && s.block_trial === 3 });
      const before = await rows(page);
      check('slot 6 from the main control experiment', pipe.conditionLog.length === 1 &&
            pipe.conditionLog[0].id === IDS.main.control && last(before).slot === 6, JSON.stringify(pipe.conditionLog));
      await page.close();
      page = await open(ctx, url);
      await sleep(1500);
      const s0 = await state(page);
      check('reopened: the resume screen', s0 && s0.block === 'resume', JSON.stringify(s0));
      pipe.failSave = true;
      const seen = await autopilot(page, { id: 'R_ZZZzzz999yyy777' });
      const r = await rows(page);
      check('resumed with the same slot (6) and no second condition request',
            pipe.conditionLog.length === 1 && r.every((x) => x.slot === 6) &&
            !seen.some((s) => s.block === 'condition_request'), JSON.stringify(pipe.conditionLog));
      check('responses to the main control experiment, main_control_ABC123_...',
            pipe.dataLog.some((d) => d.id === IDS.main.control && /^main_control_ABC123_v5c_180_/.test(d.filename)),
            JSON.stringify(pipe.dataLog.map((d) => [d.id, d.filename])));
      const endText = await page.evaluate(() => document.body.innerText);
      check('the save failed: the download screen', /ダウンロード/.test(endText) &&
            !!(await page.$('#end-download')), endText.slice(0, 200));
      await sleep(7000);
      check('no return to SONA by itself after a failed save (7 s)', pipe.sona.length === 0, JSON.stringify(pipe.sona));
      check('the return button is hidden before the download',
            await page.evaluate(() => { const e = document.getElementById('end-sona-after'); return !!e && e.style.display === 'none'; }));
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#end-download')]);
      check('the download is the response file (main_control_ABC123_...)', /^main_control_ABC123_v5c_180_/.test(dl.suggestedFilename()), dl.suggestedFilename());
      await sleep(300);
      check('after the download: the return-to-SONA text and button appear',
            await page.evaluate(() => { const e = document.getElementById('end-sona-after'); return !!e && e.style.display === 'block' && !!document.getElementById('end-sona'); }));
      await sleep(6000);
      check('still no return to SONA until the button is clicked', pipe.sona.length === 0);
      await page.click('#end-sona');
      await sleep(800);
      check('the button returns to the main control completion URL + sona_id',
            pipe.sona.length === 1 && pipe.sona[0].url === URLS.main.control + 'ABC123', JSON.stringify(pipe.sona));
      check('no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n3. Pilot participant study code: the request fails twice');
    {
      pipe.reset();
      pipe.failConditions = ['network', 'error'];
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.pilot_participant_study}&sona_id=99&lang=en`);
      const retries = [];
      await autopilot(page, {
        id: 'R_abcDEF123ghi456',
        stopAt: (s) => s.block === 'setup' || s.step === 'setup',
        on: async (pg, s, isNew) => {
          if (isNew && s.block === 'condition_retry') {
            retries.push(await pg.evaluate(() => document.body.innerText));
          }
          return null;
        },
      });
      const r = await rows(page);
      check('three requests, all to the pilot participant experiment',
            pipe.conditionLog.length === 3 && pipe.conditionLog.every((x) => x.id === IDS.pilot.participant),
            JSON.stringify(pipe.conditionLog));
      check('the "try again" screen twice; the second with the contact sentence',
            retries.length === 2 && /try again in a few minutes/i.test(retries[0]) &&
            !/could still not be prepared/.test(retries[0]) && /could still not be prepared/.test(retries[1]),
            JSON.stringify(retries.map((t) => t.slice(0, 160))));
      const req = r.filter((x) => x.block === 'condition_request');
      check('rows: two failed requests (with the reason) and one that succeeded',
            req.length === 3 && req[0].condition_ok === false && req[1].condition_ok === false &&
            req[2].condition_ok === true && /DataPipe replied/.test(req[1].condition_error),
            JSON.stringify(req.map((x) => [x.condition_ok, x.condition_error])));
      check('slot 1 (the counter\'s first number), never a random or default slot before it',
            last(r).slot === 1 && r.filter((x) => x.block === 'condition_retry').length === 2 &&
            req.slice(0, 2).every((x) => x.slot === 1), JSON.stringify(req.map((x) => x.slot)));
      check('no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n4. Invalid SONA links');
    for (const [why, q] of [['no sona_id', ''], ['an empty sona_id', '&sona_id='], ['a dash', '&sona_id=12-34'],
                            ['13 characters', '&sona_id=1234567890123'], ['the unreplaced placeholder', '&sona_id=%SURVEY_CODE%']]) {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.pilot_control_study}${q}&lang=en`);
      await sleep(1500);
      const s = await state(page);
      check(`study code with ${why}: the invalid link screen, no request`,
            s && s.block === 'link_invalid' && !pipe.conditionLog.length, JSON.stringify(s));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n5. A superuser ID on a real (main) study link');
    {
      pipe.reset();
      pipe.start[IDS.test.responses] = 0;
      pipe.counters = {};
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=555&lang=en`, { testUrl: true });
      await autopilot(page, { id: SUPER, stopAt: (s) => s.block === 'setup' || s.step === 'setup' });
      const r = await rows(page);
      check('the condition from the TEST responses experiment, not the real one',
            pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.test.responses, JSON.stringify(pipe.conditionLog));
      check('rerouted_to_test, is_test and datapipe_route test on every row',
            r.every((x) => x.rerouted_to_test === true && x.is_test === true && x.datapipe_route === 'test'),
            JSON.stringify([last(r).rerouted_to_test, last(r).is_test, last(r).datapipe_route]));
      const cont = pipe.dataLog.filter((d) => /_contact_/.test(d.filename));
      check('the contact file to the TEST contact experiment', cont.length === 1 && cont[0].id === IDS.test.contact,
            JSON.stringify(cont.map((d) => [d.id, d.filename])));
      const t = await page.evaluate(() => [Platform.datapipeId(), Platform.completionURL()]);
      check('responses would go to the TEST experiment; the return is to the TEST completion URL',
            t[0] === IDS.test.responses && t[1] === URLS.test, JSON.stringify(t));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n6. A test study code (no test completion URL)');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.test_control_study}&sona_id=777&lang=ja`);
      await autopilot(page, { id: 'R_abcDEF123ghi456', stopAt: (s) => s.block === 'setup' || s.step === 'setup' });
      const r = await rows(page);
      const t = await page.evaluate(() => [Platform.datapipeId(), Platform.contactDatapipeId(), Platform.completionURL()]);
      check('the condition from the TEST responses experiment; test experiments; no return to SONA',
            pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.test.responses &&
            t[0] === IDS.test.responses && t[1] === IDS.test.contact && t[2] === null &&
            last(r).slot_source === 'datapipe' && last(r).is_test === true,
            JSON.stringify([pipe.conditionLog, t]));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n7. dev.html with a study code');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `dev.html?code=${C.main_control_study}&sona_id=888&lang=en`, { testUrl: true });
      await page.waitForSelector('#dev-run-custom');
      await page.evaluate(() => {
        document.querySelectorAll('.dev-switches input').forEach((b) => {
          if (b.getAttribute('data-block')) b.checked = false;
          if (b.getAttribute('data-calib')) b.checked = false;
        });
      });
      await page.click('#dev-run-custom');
      await autopilot(page, { id: 'R_abcDEF123ghi456', timeoutMs: 60000 });
      const t = await page.evaluate(() => [Platform.datapipeId(), Platform.completionURL(), Loader.slot()]);
      check('the condition from the TEST experiment, never a real one; no return to SONA',
            pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.test.responses &&
            t[0] === IDS.test.responses && t[1] === null && t[2] === pipe.conditionLog[0].n + 1,
            JSON.stringify([pipe.conditionLog, t]));
      const files = pipe.dataLog.map((d) => d.filename);
      check('dev.html files start with dev_main_control_888_', files.length >= 1 &&
            files.every((f) => /^dev_main_control_(contact_)?888_/.test(f)), JSON.stringify(files));
      await sleep(6500);
      check('no return to SONA from dev.html', pipe.sona.length === 0, JSON.stringify(pipe.sona));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n8. An individual test code with a sona_id, a whole session');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.test_participant_001}&sona_id=4242&lang=en`, { testUrl: true });
      await autopilot(page, { id: 'R_abcDEF123ghi456' });
      const r = await rows(page);
      check('no condition request; slot 1 from the code (slot_source code)',
            !pipe.conditionLog.length && r.every((x) => x.slot === 1 && x.slot_source === 'code' && x.datapipe_condition === null));
      check('sona_id ignored: not recorded', r.every((x) => x.sona_id === null) &&
            !pipe.dataLog.some((d) => /4242/.test(d.filename)), JSON.stringify(pipe.dataLog.map((d) => d.filename)));
      check('test experiments, test_participant_R_abcDEF123ghi456_... file names',
            pipe.dataLog.length === 2 && pipe.dataLog.every((d) => d.id === (/_contact_/.test(d.filename) ? IDS.test.contact : IDS.test.responses)) &&
            pipe.dataLog.some((d) => /^test_participant_R_abcDEF123ghi456_v5c_180_/.test(d.filename)),
            JSON.stringify(pipe.dataLog.map((d) => [d.id, d.filename])));
      await sleep(7000);
      check('no return to SONA', pipe.sona.length === 0, JSON.stringify(pipe.sona));
      check('no page errors', !page.errors.length, page.errors.join('; '));
      const tr = pipe.dataLog.find((d) => !/_contact_/.test(d.filename));
      const header = (tr ? tr.data : '').split('\n')[0].split(',');
      console.log(`     (the uploaded file: ${r.length} rows, ${header.length} columns)`);
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n9. An individual pilot code with a sona_id');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.pilot_control_001}&sona_id=31337&lang=en`);
      await autopilot(page, { id: 'R_abcDEF123ghi456', stopAt: (s) => s.block === 'setup' || s.step === 'setup' });
      const r = await rows(page);
      const t = await page.evaluate(() => [Platform.datapipeId(), Platform.contactDatapipeId(), Platform.completionURL(),
                                           Record.dataFilename(ParticipantID.get())]);
      check('sona_id ignored, slot from the code, no request; pilot experiments; no return to SONA',
            !pipe.conditionLog.length && r.every((x) => x.sona_id === null && x.slot === 1 && x.slot_source === 'code') &&
            t[0] === IDS.pilot.control && t[1] === IDS.pilot.contact && t[2] === null,
            JSON.stringify(t));
      check('file name pilot_control_R_abcDEF123ghi456_v5c_180_...; contact to the pilot contact experiment',
            /^pilot_control_R_abcDEF123ghi456_v5c_180_/.test(t[3]) &&
            pipe.dataLog.length === 1 && pipe.dataLog[0].id === IDS.pilot.contact &&
            /^pilot_control_contact_R_abcDEF123ghi456_/.test(pipe.dataLog[0].filename),
            JSON.stringify([t[3], pipe.dataLog.map((d) => [d.id, d.filename])]));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n10. Pavlovia');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=123&lang=en`, { platform: 'pavlovia' });
      await sleep(2000);
      const s = await state(page);
      const txt = await page.evaluate(() => document.body.innerText);
      check('a study code on Pavlovia: the invalid link screen, with the reason in the debug box',
            s && s.block === 'link_invalid' && /needs DataPipe/.test(txt) && !pipe.conditionLog.length,
            JSON.stringify(s) + ' ' + txt.slice(0, 300));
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
