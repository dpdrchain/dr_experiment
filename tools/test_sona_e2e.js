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
 * experiments, made-up completion URLs for the four real SONA studies (the
 * TEST completion URL is the one in config.js, the SONA test study, or
 * empty where a check says so), and short timings (fixation,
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
 * when a test says so). SONA's completion URLs (bs-hokudai.sona-systems.com
 * included) are answered here by a stand-in page, and every visit is
 * recorded with its time: nothing reaches SONA.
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
 *   5. a real (main) study link: the ID field cannot be changed, so a
 *      superuser ID cannot be typed; the real counter and experiments; no
 *      rerouted_to_test column.
 *   6. the other test study code (test_control_study) on index.html, with
 *      the test completion URL set: the TEST counter and experiments, and
 *      never a return to SONA.
 *   7. dev.html with a study code: the TEST counter; no return to SONA.
 *   8. an individual test code with a sona_id, a whole session: sona_id
 *      ignored (not recorded), slot from the code, no condition request,
 *      test experiments, no return to SONA.
 *   9. an individual pilot code with a sona_id: ignored; pilot experiments;
 *      file name pilot_participant_<participant ID>_...
 *  10. Pavlovia: a study code shows the invalid link screen.
 *  11. The short SONA test (sona.short_test_link_id, test_participant_study):
 *      refused on index.html and on dev.html without preset=short; on
 *      dev.html with preset=short&n=3 a whole short session: the ID locked
 *      to the sona_id, the TEST counter, the test experiments only (is_dev,
 *      is_test), and the return to the TEST completion URL (config.js:
 *      ...webstudy_credit.aspx?experiment_id=427&credit_token=...&
 *      survey_code=<sona_id>), shown in the debug box, when it is set; none
 *      when it is empty.
 *  12. The other test study code (test_control_study) on dev.html with
 *      preset=short, the test completion URL set: a short session with no
 *      return to SONA.
 *
 * In 1 and 2 also: the ID screen of a SONA session (the ID filled in with
 * the sona_id and read-only, name and email both required), and the final
 * screen (the text, the button, and the progress-page line opening SONA's
 * progress page in a new tab).
 *
 * Needs Node 18+, Playwright with its Chromium (as for
 * tools/test_trial_label.js), python3 and npm (or PIPE_PLUGIN). About twenty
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
const NEED = { en: 'Please enter your name and email address.', ja: 'お名前とメールアドレスを入力してください。' };
async function sonaIdScreen(page, sonaId, lang, tag) {
  await page.waitForSelector('#pid-input');
  const f = await page.evaluate(() => {
    const i = document.getElementById('pid-input');
    const card = document.querySelector('.contact-card').innerText;
    return { value: i.value, readOnly: i.readOnly, bg: getComputedStyle(i).backgroundColor,
             labels: [...document.querySelectorAll('.contact-fields label')].map((l) => l.childNodes[0].textContent.trim()),
             hint: !!document.querySelector('.contact-fields .field-hint'),
             nameReq: document.getElementById('contact-name').required,
             emailReq: document.getElementById('contact-email').required, card };
  });
  check(`${tag}: the ID field holds the sona_id (${sonaId}), read-only and greyed, no R_ hint`,
        f.value === sonaId && f.readOnly && f.bg === 'rgb(238, 238, 238)' && !f.hint, JSON.stringify(f));
  await page.focus('#pid-input');
  await page.keyboard.type('Z_21121989');
  check(`${tag}: typing into the ID field changes nothing (no superuser ID can be typed)`,
        (await page.$eval('#pid-input', (e) => e.value)) === sonaId);
  const wantLabels = lang === 'en' ? ['Participant ID (SONA ID)', 'Name', 'Email address']
                                   : ['参加者ID（SONAのID）', 'お名前', 'メールアドレス'];
  const wantBody = lang === 'en' ? /Your SONA ID has been filled in automatically\./ : /SONAのIDは自動的に入力されています。/;
  check(`${tag}: the SONA wording and labels (no "ID, or name and email", no "(optional)")`,
        JSON.stringify(f.labels) === JSON.stringify(wantLabels) && wantBody.test(f.card) &&
        !/instead|代わりに|任意|optional/i.test(f.card), JSON.stringify(f));
  // Name and email both required.
  const tryGo = async () => { await page.click('#jspsych-survey-html-form-next'); await sleep(300);
    return page.evaluate(() => !!document.getElementById('pid-input')); };
  const msg = (id) => page.$eval(id, (e) => e.validationMessage);
  let stays = await tryGo();
  const m1 = await msg('#contact-name');
  await page.fill('#contact-name', 'Test Person');
  const stays2 = await tryGo();
  const m2 = await msg('#contact-email');
  await page.fill('#contact-name', '');
  await page.fill('#contact-email', 'test.person@example.com');
  const stays3 = await tryGo();
  check(`${tag}: Continue does nothing without the name or without the email ("${m1}")`,
        stays && stays2 && stays3 && m1 === NEED[lang] && m2 === NEED[lang], JSON.stringify([stays, stays2, stays3, m1, m2]));
}

// The final screen of a SONA session after a confirmed save.
async function sonaEndScreen(page, lang, tag) {
  const e = await page.evaluate(() => {
    const a = document.getElementById('end-sona-progress');
    // The participant's text: the card without the debug box (debug mode).
    const card = document.querySelector('.end-card').cloneNode(true);
    card.querySelectorAll('.debug-box, .debug, [class*="debug"]').forEach((d) => d.remove());
    return { text: card.innerText.split(/Debug\s+[\u2014-]/)[0], button: !!document.getElementById('end-sona'),
             href: a && a.getAttribute('href'), target: a && a.target, rel: a && a.rel,
             afterButton: !!a && !!document.getElementById('end-sona') &&
               (document.getElementById('end-sona').compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 };
  });
  const want = lang === 'en'
    ? ['Thank you very much for taking part in this study.',
       'Your responses have been saved. Please do not close this page: in a few seconds you will be returned to SONA, where your participation will be recorded. If this does not happen, please click the button below.',
       'After returning to SONA, you can check your participation record on your SONA progress page.']
    : ['本研究にご参加いただき、誠にありがとうございました。',
       '回答が保存されました。このページを閉じないでください。数秒後にSONAに戻り、そこで参加が記録されます。自動的に移動しない場合は、下のボタンをクリックしてください。',
       'SONAに戻った後は、SONAの進捗ページで参加の記録をご確認いただけます。'];
  check(`${tag}: the final screen: the thanks, the new SONA text, the button, the progress-page line below it`,
        want.every((w) => e.text.includes(w)) && e.button && e.afterButton &&
        !/close this page\.|閉じていただいて構いません|reward|謝礼|ポイント|credit/i.test(e.text), JSON.stringify(e));
  check(`${tag}: the progress-page link opens ${PROGRESS} in a new tab`,
        e.href === PROGRESS && e.target === '_blank' && /noopener/.test(e.rel), JSON.stringify(e));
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
          if (isNew && s.block === 'participant_id') {
            beforeId = pipe.conditionLog.length;
            await sonaIdScreen(pg, '1234567', 'en', 'ID screen, EN');
          }
          return null;
        },
      });
      const endAt = Date.now();
      await sonaEndScreen(page, 'en', 'end, EN');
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
      check('sona_id 1234567 and participant_id 1234567 on every row; link_phase main; datapipe_route main; no rerouted_to_test column',
            r.every((x) => x.sona_id === '1234567' && x.participant_id === '1234567' && x.link_phase === 'main' &&
                           x.datapipe_route === 'main' && !('rerouted_to_test' in x)) &&
            r.find((x) => x.block === 'participant_id').id_source === 'sona',
            JSON.stringify([L.sona_id, L.participant_id, L.datapipe_route, Object.keys(L).filter((k) => /rerout/.test(k))]));
      const resp = pipe.dataLog.filter((d) => !/_contact_/.test(d.filename));
      const cont = pipe.dataLog.filter((d) => /_contact_/.test(d.filename));
      check('responses to the main participant experiment, main_participant_1234567_v5c_180_<session start>_saved<save time>.csv',
            resp.length === 1 && resp[0].id === IDS.main.participant &&
            /^main_participant_1234567_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(resp[0].filename),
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
      await autopilot(page, {
        id: 'R_ZZZzzz999yyy777',
        stopAt: (s) => s.block === 'pairs' && s.phase === 'main' && s.block_trial === 3,
        on: async (pg, s, isNew) => {
          if (isNew && s.block === 'participant_id') await sonaIdScreen(pg, 'ABC123', 'ja', 'ID screen, JA');
          return null;
        },
      });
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
      check('the save failed: the download screen, its first line now 「通信環境をお確かめください。」',
            /ダウンロード/.test(endText) && endText.includes('通信環境をお確かめください。') &&
            !endText.includes('原因であることが多い') && !!(await page.$('#end-download')), endText.slice(0, 200));
      await sleep(7000);
      check('no return to SONA by itself after a failed save (7 s)', pipe.sona.length === 0, JSON.stringify(pipe.sona));
      check('the return button is hidden before the download',
            await page.evaluate(() => { const e = document.getElementById('end-sona-after'); return !!e && e.style.display === 'none'; }));
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#end-download')]);
      check('the download is the response file (main_control_ABC123_...)', /^main_control_ABC123_v5c_180_/.test(dl.suggestedFilename()), dl.suggestedFilename());
      await sleep(300);
      const after = await page.evaluate(() => {
        const a = document.getElementById('end-sona-progress');
        const box = document.getElementById('end-sona-after');
        return { done: document.getElementById('end-download-done').innerText,
                 progress: !!a && box.contains(a) && a.target === '_blank' && a.getAttribute('href'),
                 text: box.innerText };
      });
      check('after the download: 「…実験にご参加いただき、ありがとうございました。」 and the progress-page line below the button',
            after.done === 'ダウンロードが完了しました。実験にご参加いただき、ありがとうございました。' &&
            after.progress === PROGRESS && after.text.includes('SONAに戻った後は、SONAの進捗ページで参加の記録をご確認いただけます。'),
            JSON.stringify(after));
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
          // Every distinct "try again" screen (the two can follow each other
          // too fast for the state to change in between).
          if (s.block === 'condition_retry') {
            const t = await pg.evaluate(() => document.body.innerText);
            if (!retries.includes(t)) retries.push(t);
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
    console.log('\n5. A real (main) study link: no superuser ID can be typed');
    {
      pipe.reset();
      pipe.counters = {};
      pipe.start[IDS.main.participant] = 0;
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=555&lang=en`);
      await autopilot(page, {
        id: SUPER,                       // tried; the field is read-only
        stopAt: (s) => s.block === 'setup' || s.step === 'setup',
        on: async (pg, s, isNew) => {
          if (isNew && s.block === 'participant_id') {
            await pg.focus('#pid-input');
            await pg.keyboard.press('Control+A');
            await pg.keyboard.type(SUPER);
          }
          return null;
        },
      });
      const r = await rows(page);
      check('the ID stays the sona_id (555): participant_id 555, is_test false',
            r.every((x) => x.participant_id === '555' && x.is_test === false), JSON.stringify([last(r).participant_id, last(r).is_test]));
      check('the condition from the REAL main participant experiment; datapipe_route main; no rerouted_to_test column',
            pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.main.participant &&
            r.every((x) => x.datapipe_route === 'main' && !('rerouted_to_test' in x)), JSON.stringify(pipe.conditionLog));
      const t = await page.evaluate(() => [Platform.datapipeId(), Platform.contactDatapipeId(), Platform.completionURL()]);
      check('the real experiments and the real completion URL',
            t[0] === IDS.main.participant && t[1] === IDS.main.contact && t[2] === URLS.main.participant, JSON.stringify(t));
      await ctx.close();
    }

    // -----------------------------------------------------------------------
    console.log('\n6. The other test study code on index.html (test completion URL set): never returns to SONA');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.test_control_study}&sona_id=777&lang=ja`);
      await autopilot(page, { id: 'R_abcDEF123ghi456', stopAt: (s) => s.block === 'setup' || s.step === 'setup' });
      const r = await rows(page);
      const t = await page.evaluate(() => [Platform.datapipeId(), Platform.contactDatapipeId(), Platform.completionURL()]);
      check('the condition from the TEST responses experiment; test experiments; no return to SONA (completionURL null although the test URL is set)',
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
      const page = await open(ctx, `dev.html?code=${C.main_control_study}&sona_id=888&lang=en`);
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
      const page = await open(ctx, `index.html?code=${C.test_participant_001}&sona_id=4242&lang=en`);
      let idScreen = null;
      await autopilot(page, {
        id: 'R_abcDEF123ghi456',
        on: async (pg, s, isNew) => {
          if (isNew && s.block === 'participant_id') {
            await pg.waitForSelector('#pid-input');
            idScreen = await pg.evaluate(() => ({ value: document.getElementById('pid-input').value,
              readOnly: document.getElementById('pid-input').readOnly,
              hint: !!document.querySelector('.contact-fields .field-hint'),
              nameReq: document.getElementById('contact-name').required,
              card: document.querySelector('.contact-card').innerText }));
          }
          return null;
        },
      });
      check('the ID screen of an individual code is as before: empty, editable ID with the R_ hint, name and email not required, "ID, or name and email"; first line "Please enter your participant ID."',
            idScreen && idScreen.value === '' && !idScreen.readOnly && idScreen.hint && !idScreen.nameReq &&
            /^Please enter your participant ID\.$/m.test(idScreen.card) && /instead/.test(idScreen.card) &&
            !/invitation/.test(idScreen.card), JSON.stringify(idScreen));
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

    // -----------------------------------------------------------------------
    console.log('\n11. The short SONA test (test_participant_study)');
    {
      pipe.reset();
      let ctx = await context();
      let page = await open(ctx, `index.html?code=${C.test_participant_study}&sona_id=TEST01&lang=ja`);
      await sleep(1500);
      let s = await state(page);
      const why = await page.evaluate(() => document.body.innerText);
      check('on index.html: the invalid link screen, no request',
            s && s.block === 'link_invalid' && /only for the short SONA test/.test(why) && !pipe.conditionLog.length,
            JSON.stringify(s) + ' ' + why.slice(0, 200));
      await page.close();
      page = await open(ctx, `dev.html?code=${C.test_participant_study}&sona_id=TEST01&lang=ja`);
      await sleep(1500);
      const txt = await page.evaluate(() => document.body.innerText);
      check('on dev.html without preset=short: refused, nothing started',
            /Short test link refused/.test(txt) && /only for the\s+short SONA test/.test(txt) &&
            !(await page.$('#dev-run-custom')) && !pipe.conditionLog.length, txt.slice(0, 300));
      await ctx.close();

      for (const withUrl of [true, false]) {
        pipe.reset();
        ctx = await context();
        const sid = withUrl ? 'TEST01' : 'TEST02';
        page = await open(ctx, `dev.html?code=${C.test_participant_study}&sona_id=${sid}&lang=ja&preset=short&n=3`,
                          { testUrl: withUrl ? undefined : false });
        const tag = `dev.html preset=short n=3, test completion URL ${withUrl ? 'set' : 'empty'}`;
        await autopilot(page, {
          on: async (pg, st, isNew) => {
            if (isNew && st.block === 'participant_id') await sonaIdScreen(pg, sid, 'ja', tag + ', ID screen');
            return null;
          },
        });
        const endAt = Date.now();
        const r = await rows(page);
        const L = last(r);
        check(`${tag}: a short session (3 trials per block), is_dev and is_test, participant_id ${sid}, the TEST counter`,
              r.every((x) => x.is_dev === true && x.is_test === true && x.shortened === true && x.shortened_to === 3 &&
                             x.participant_id === sid && x.sona_id === sid && x.slot_source === 'datapipe' &&
                             x.datapipe_route === 'test') &&
              pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.test.responses,
              JSON.stringify([L.is_dev, L.is_test, L.shortened_to, L.participant_id, pipe.conditionLog]));
        const files = pipe.dataLog.map((d) => [d.id, d.filename]);
        check(`${tag}: uploads only to the test experiments, dev_test_participant_${sid}_... and dev_test_participant_contact_${sid}_...`,
              pipe.dataLog.length === 2 &&
              pipe.dataLog.some((d) => d.id === IDS.test.responses && new RegExp('^dev_test_participant_' + sid + '_v5c_180_').test(d.filename)) &&
              pipe.dataLog.some((d) => d.id === IDS.test.contact && new RegExp('^dev_test_participant_contact_' + sid + '_').test(d.filename)),
              JSON.stringify(files));
        if (withUrl) {
          await sonaEndScreen(page, 'ja', tag);
          const dbg = await page.evaluate(() => { const d = document.querySelector('.end-card .debug-box'); return d ? d.innerText : ''; });
          check(`${tag}: the debug box shows the return URL (the test completion URL + ${sid}), not "none (no redirect)"`,
                dbg.includes('return to ' + URLS.test + sid) && !/none \(no redirect\)/.test(dbg), dbg.slice(0, 600));
          await sleep(7000);
          check(`${tag}: returned to .../webstudy_credit.aspx?experiment_id=427&credit_token=...&survey_code=${sid}, after DataPipe confirmed, about 5 s after the final screen`,
                pipe.sona.length === 1 && pipe.sona[0].url === URLS.test + sid &&
                new RegExp('^https://bs-hokudai\\.sona-systems\\.com/webstudy_credit\\.aspx\\?experiment_id=427&credit_token=[0-9a-f]{32}&survey_code=' + sid + '$').test(pipe.sona[0].url) &&
                pipe.sona[0].at >= pipe.dataLog.find((d) => !/_contact_/.test(d.filename)).answeredAt &&
                pipe.sona[0].at - endAt >= 4000 && pipe.sona[0].at - endAt <= 6500, JSON.stringify(pipe.sona));
        } else {
          const t = await page.evaluate(() => [Platform.completionURL(), !!document.getElementById('end-sona')]);
          await sleep(7000);
          check(`${tag}: no return to SONA (no button, nothing after 7 s)`,
                t[0] === null && !t[1] && pipe.sona.length === 0, JSON.stringify([t, pipe.sona]));
        }
        check(`${tag}: no page errors`, !page.errors.length, page.errors.join('; '));
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    console.log('\n12. The other test study code (test_control_study) on dev.html with preset=short');
    {
      pipe.reset();
      const ctx = await context();
      const page = await open(ctx, `dev.html?code=${C.test_control_study}&sona_id=999&lang=en&preset=short&n=1`);
      await autopilot(page, {});
      const t = await page.evaluate(() => [Platform.completionURL(), !!document.getElementById('end-sona'), Loader.isSonaShortTest()]);
      await sleep(7000);
      check('as in PR #5: the TEST counter, a short session, no return to SONA (test URL set)',
            pipe.conditionLog.length === 1 && pipe.conditionLog[0].id === IDS.test.responses &&
            t[0] === null && !t[1] && !t[2] && pipe.sona.length === 0, JSON.stringify([t, pipe.conditionLog, pipe.sona]));
      check('no page errors', !page.errors.length, page.errors.join('; '));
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
