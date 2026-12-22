#!/usr/bin/env node
/* =============================================================================
 * tools/test_robust_saving_e2e.js: browser tests of the counter offset, the
 * SONA test accounts, the image time limit, the technical stop, the
 * three-step saving and the contact address (and the Wi-Fi sentence).
 *
 *   NODE_PATH=~/.cache/dpdr-test/node_modules node tools/test_robust_saving_e2e.js
 *
 * NOTHING IS SENT FOR REAL. The repository is served on http://localhost;
 * every other request is intercepted:
 *   - DataPipe: the real plugin (@jspsych-contrib/plugin-pipe 0.4.0, fetched
 *     once with `npm pack`, or PIPE_PLUGIN=<file>) is served in place of
 *     unpkg.com, and its requests to pipe.jspsych.org are answered here:
 *     /api/condition/ by a counter per experiment, /api/data/ by "Success",
 *     an error, a dropped connection, or FILE_EXISTS, as each test says;
 *   - the Apps Script (CONFIG.notify.url): the notifications (sendBeacon)
 *     are recorded; the encrypted data files (type 'data_file') are
 *     recorded and answered as the real web app does (a redirect, to a
 *     stand-in for script.googleusercontent.com on another origin, whose
 *     reply {"ok":true,...} allows any origin), or with an error, a sign-in page or no connection, as each
 *     test says. (A reply blocked by the browser's cross-origin rules
 *     cannot be imitated here: Playwright's stand-in replies are not
 *     checked by those rules. tools/notify/README.md, U7, checks the real
 *     one.);
 *   - SONA's completion URLs: a stand-in page; every visit is recorded.
 * A TEMPORARY GPG key pair is made for the run (gpg, in the system's
 * temporary folder) and its PUBLIC key replaces CONFIG.backup.public_key in
 * the served config.js; the private key decrypts what the browser sent or
 * offered, and is deleted at the end. Never committed. Temporary link codes
 * come from tools/make_link_codes.py, also in the temporary folder.
 * Image decoding is held, for chosen trials, by wrapping
 * HTMLImageElement.prototype.decode, so those pairs are never shown.
 *
 *   A. The counter offset and a SONA test account, a whole real pilot
 *      session (index.html): offset 5, counter at 5 -> slot 1;
 *      slot_offset 5 on every row; the account 24722 marked is_test on every
 *      row (and in the contact file and the notification), the real pilot
 *      experiments and counter, and the real return to SONA. Then: counter
 *      at 4 -> slot 128; a SONA ID not in the list -> is_test false. The
 *      Wi-Fi sentence on the set-up screen.
 *   B. The image limit and the technical stop:
 *      B1  dev.html, practice + 12 main trials, limit 1.5 s: practice trial
 *          2 and main trials 2 and 5 never shown: each skipped after the
 *          limit, recorded (images_failed, no response, its timestamps), the
 *          practice feedback skipped; no stop; images_failed_n_b1 = 2.
 *      B2  the short SONA test (dev.html, Japanese): main trials 1, 2, 3
 *          never shown: the technical stop after the third; the JA stop
 *          screen with the contact address; ended_early and end_reason on
 *          every row of the uploaded file; nothing after the stop; NO return
 *          to SONA; the technical_stop notification.
 *      B3  catch trials do not break "3 in a row"; B4 "5 in a block" (not 3
 *          in a row), with practice failures not counted.
 *      B5  a real pilot link (index.html, a real SONA ID; a SONA test
 *          account would start a NEW session when the link is reopened): the stop,
 *          DataPipe failing, a reload while saving: straight back to the
 *          saving (never the task), the Apps Script copy (a new file name), the
 *          stop screen; opening the link again shows the stop text only.
 *   C. The three-step saving (the short SONA test, dev.html):
 *      C1  DataPipe failing twice then saving (every 10 s, real timing):
 *          "being saved", saved, back to SONA.
 *      C2  DataPipe's reply lost, then FILE_EXISTS: the encrypted backup too, saved.
 *      C3  DataPipe failing for 90 s (real timing), the Apps Script
 *          answering ok: the message is encrypted (no plaintext in it),
 *          decryptable with the test key, save_route 'apps_script'; back to
 *          SONA.
 *      C4  DataPipe and the Apps Script both failing: only an encrypted file
 *          is offered (.csv.asc, save_route 'download'); never plaintext;
 *          SONA's button after the download.
 *      C5  the contact upload failing: sent as its own encrypted message.
 *      C6  everything failing: two encrypted downloads.
 *   D. The contact address on every listed screen (invalid link, link not
 *      checked, images not loaded, the error screen, the slot request's
 *      second failure, the stop screen, the download screen), EN and JA.
 *   E. validate.js: the offsets, the test IDs, the public key (empty,
 *      cut, private), the image limit.
 *
 * Needs Node 18+, Playwright with its Chromium (as for
 * tools/test_trial_label.js), python3, gpg and npm (or PIPE_PLUGIN). About
 * twenty minutes. Exit status 0 = all checks passed.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-save-'));
const CONTACT = 'dpdr.chain@gmail.com';
// ONLY=B5,C3 runs just those parts (A, B1..B5, C1..C6, D, E).
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (k) => !ONLY || ONLY.includes(k);

// --- Temporary codes, outside the repository --------------------------------
const CODES = (() => {
  const file = path.join(TMP, 'codes.json');
  execFileSync('python3', [path.join(ROOT, 'tools', 'make_link_codes.py'),
    '--private-dir', path.join(TMP, 'private'), '--public-out', file,
    '--test', '1', '--pilot', '1', '--main', '1', '--study'], { stdio: 'pipe' });
  const lines = fs.readFileSync(path.join(TMP, 'private', 'link_codes_private.csv'), 'utf8')
    .replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const h = lines[0].split(',');
  const codes = {};
  lines.slice(1).forEach((l) => { const c = l.split(','); codes[c[h.indexOf('link_id')]] = c[h.indexOf('code')]; });
  return { text: fs.readFileSync(file, 'utf8'), codes };
})();
const C = CODES.codes;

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

// --- The temporary key pair --------------------------------------------------
const GNUPG = fs.mkdtempSync(path.join(os.tmpdir(), 'g'));
fs.chmodSync(GNUPG, 0o700);
execFileSync('gpg', ['--homedir', GNUPG, '--batch', '--pinentry-mode', 'loopback', '--passphrase', '',
                     '--quick-generate-key', 'dpdr TEST key <test@example.com>', 'future-default', 'default', 'never'],
             { stdio: 'pipe' });
const TEST_PUBLIC = execFileSync('gpg', ['--homedir', GNUPG, '--armor', '--export', 'test@example.com']).toString().trim();
function decrypt(armored) {
  try {
    return execFileSync('gpg', ['--homedir', GNUPG, '--batch', '--quiet', '--decrypt'], { input: armored, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
  } catch (e) { return null; }
}

// --- The served configuration ------------------------------------------------
const IDS = {
  test: { responses: 'VoYGtg5yKGr2', contact: 'T8mzFmXrMcjw' },
  pilot: { participant: 'PilotPartAAA', control: 'PilotCtrlBBB', contact: 'PilotContCCC' },
  main:  { participant: 'MainPartDDDD', control: 'MainCtrlEEEE', contact: 'MainContFFFF' },
};
const SONA = 'https://sona.example.test/webstudy_credit.aspx?experiment_id=';
const URLS = {
  pilot: { participant: SONA + '11&credit_token=pp&survey_code=', control: SONA + '12&credit_token=pc&survey_code=' },
  main:  { participant: SONA + '21&credit_token=mp&survey_code=', control: SONA + '22&credit_token=mc&survey_code=' },
};
const SONA_HOSTS = ['https://sona.example.test/', 'https://bs-hokudai.sona-systems.com/'];
const CFG0 = (() => { const c = { window: {} }; vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8'), c); return c.CONFIG; })();
const NOTIFY_URL = CFG0.notify.url;

function configText(opts = {}) {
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
  const off = opts.offsets || {};
  sub(/pilot: \{ participant: 0, control: 0 \}/, `pilot: { participant: ${off.pilot || 0}, control: 0 }`);
  // The TEMPORARY public key instead of the researcher's.
  sub(/public_key: \[\n[\s\S]*?\]\.join\('\\n'\),/, 'public_key: ' + JSON.stringify(TEST_PUBLIC) + ',');
  sub(/fixation_ms: 500/, 'fixation_ms: 1');
  sub(/blank_ms:    250/, 'blank_ms:    1');
  sub(/practice_feedback_ms: 900/, 'practice_feedback_ms: 1');
  sub(/first_feedback_ms: 3000/, 'first_feedback_ms: 1');
  sub(/rest_ms: 60000/, 'rest_ms: 300');
  sub(/image_fail_ms: 10000/, 'image_fail_ms: ' + (opts.failMs || 1500));
  if (!opts.realRetry) {
    sub(/retry_every_ms:  \d+/, 'retry_every_ms:  ' + (opts.every || 500));
    sub(/retry_for_ms:    \d+/, 'retry_for_ms:    ' + (opts.span || 2000));
  }
  return c;
}

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
                '.json': 'application/json', '.png': 'image/png', '.csv': 'text/csv' };
function serve() {
  const server = http.createServer((req, res) => {
    // The stand-in for script.googleusercontent.com (another origin than
    // the page: 127.0.0.1, not localhost), where the redirect leads.
    if (req.url.startsWith('/__apps_echo')) {
      svc.echoes = (svc.echoes || 0) + 1;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(svc.echo || '{}');
      return;
    }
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
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '\n       ' + String(detail).slice(0, 700)));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A CSV as jsPsych writes it (every value quoted).
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

// --- The intercepted services -----------------------------------------------
// plan.responses / plan.contact: a list of replies for the next uploads
// ('ok', 'error', 'drop' = stored but the connection dropped, 'exists'),
// then plan.rest (default 'ok').
const svc = {
  counters: {}, start: {}, conditionLog: [], failConditions: [],
  dataLog: [], plan: { responses: [], contact: [], rest: { responses: 'ok', contact: 'ok' } },
  beacons: [], files: [], appsMode: 'ok', sona: [], downloads: [],
  reset() {
    this.conditionLog = []; this.failConditions = []; this.dataLog = [];
    this.plan = { responses: [], contact: [], rest: { responses: 'ok', contact: 'ok' } };
    this.beacons = []; this.files = []; this.appsMode = 'ok'; this.sona = []; this.downloads = [];
    this.echo = null; this.echoes = 0;
  },
};

// In every page: hold the decoding of chosen images (never shown).
function instrument() {
  const orig = HTMLImageElement.prototype.decode;
  window.__HOLD = window.__HOLD || [];
  HTMLImageElement.prototype.decode = function () {
    const src = this.getAttribute('src') || '';
    if (window.__HOLD.some((h) => src.indexOf(h) !== -1)) return new Promise(() => {});
    return orig.call(this);
  };
}

async function state(page) {
  return page.evaluate(() => {
    if (typeof jsPsych === 'undefined' || !jsPsych.getCurrentTrial) return null;
    const end = !!document.querySelector('.end-card');
    const t = jsPsych.getCurrentTrial();
    if (!t) return { block: null, end };
    const d = (typeof t.data === 'function') ? t.data() : (t.data || {});
    return { block: d.block || null, step: d.calibration_step || null, is_catch: d.is_catch,
             catch_target: d.catch_target, block_trial: d.block_trial, phase: d.phase,
             block_position: d.block_position, episode: d.episode, end };
  }).catch(() => null);
}

// Runs to the final screen (or until opts.stopAt(s) is true).
async function autopilot(page, opts = {}) {
  let last = null, lastAt = 0;
  const deadline = Date.now() + (opts.timeoutMs || 8 * 60 * 1000);
  while (Date.now() < deadline) {
    const s = await state(page);
    if (s && s.end) return true;
    if (!s) { await sleep(40); continue; }
    const sig = JSON.stringify([s.block, s.step, s.block_trial, s.phase, s.block_position, s.episode]);
    const isNew = sig !== last;
    if (!isNew && Date.now() - lastAt < 400) { await sleep(25); continue; }
    last = sig; lastAt = Date.now();
    if (opts.stopAt && opts.stopAt(s)) return false;
    const said = opts.on ? await opts.on(page, s, isNew) : null;
    if (said === 'stop') return false;
    if (said === 'skip') continue;
    const tap = (sel) => page.evaluate((x) => { const e = document.querySelector(x); if (e && !e.disabled) e.click(); return !!e; }, sel);
    try {
      switch (s.block) {
        case 'consent': await tap('#consent-checkbox'); await tap('#consent-agree'); break;
        case 'fullscreen': await page.click('#jspsych-fullscreen-btn'); break;
        case 'resume': await page.click('.jspsych-btn'); break;
        case 'participant_id':
          if (!(await page.$eval('#pid-input', (e) => e.readOnly))) await page.fill('#pid-input', opts.id || SUPER);
          if (await page.$('#contact-name')) {
            await page.fill('#contact-name', 'Test Person');
            await page.fill('#contact-email', 'test.person@example.com');
          }
          await page.click('#jspsych-survey-html-form-next'); break;
        case 'condition_retry': if (opts.onRetry) await opts.onRetry(page); await page.click('.jspsych-btn'); break;
        case 'condition_request': await sleep(50); break;
        case 'setup': if (opts.onSetup) await opts.onSetup(page); await tap('#setup-continue-btn'); break;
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
        case 'fixation': case 'blank': case 'practice_feedback': case 'catch_lockout': case 'preload': case 'save':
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
          await sleep(80);
        }
      }
    } catch (e) { await sleep(60); }
  }
  throw new Error('timed out at ' + last);
}

// dev.html's custom run.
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

// Holds the decoding of these trials' images (block 1): { practice: [i..],
// main: [trial numbers] }. Waits until the block is known.
async function hold(page, which) {
  await page.waitForFunction(() => typeof Loader !== 'undefined' && Loader.slot() && Loader.block(1) &&
                                   Loader.block(1).rows && Loader.block(1).rows.length, null, { timeout: 60000 });
  return page.evaluate((w) => {
    const b = Loader.block(1), out = [];
    (w.practice || []).forEach((i) => { const r = b.practice[i - 1]; out.push(r.left_path); });
    (w.main || []).forEach((t) => { const r = b.rows.find((x) => x.trial === t); out.push(r.left_path); });
    out.forEach((p) => window.__HOLD.push(Loader.imageURL(p)));
    return out;
  }, which);
}

const rowsOf = (page) => page.evaluate(() => jsPsych.data.get().values());
const textOf = (page) => page.evaluate(() => {
  const c = document.querySelector('.end-card') || document.querySelector('.card') || document.body;
  const x = c.cloneNode(true); x.querySelectorAll('.debug-box').forEach((d) => d.remove());
  return x.innerText;
});
const contactLink = (page, sel) => page.evaluate((s) => {
  const root = document.querySelector(s || 'body');
  const a = root && [...root.querySelectorAll('a')].find((x) => x.getAttribute('href') === 'mailto:dpdr.chain@gmail.com');
  return !!a && a.textContent === 'dpdr.chain@gmail.com';
}, sel);

(async () => {
  const server = await serve();
  const BASE = 'http://localhost:' + server.address().port + '/';
  // The redirect target: script.googleusercontent.com in real life; here
  // the test server under another origin (the browser's route lets
  // redirected requests through, so the server answers it).
  const ECHO = 'http://127.0.0.1:' + server.address().port + '/__apps_echo';
  const browser = await chromium.launch();

  async function context() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    await ctx.addInitScript(instrument);
    return ctx;
  }
  async function open(ctx, url, cfgOpts = {}, extra = {}) {
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    page.on('download', async (d) => {
      const p = await d.path().catch(() => null);
      svc.downloads.push({ name: d.suggestedFilename(), text: p ? fs.readFileSync(p, 'utf8') : null });
    });
    const cfg = configText(cfgOpts);
    await page.route('**/*', async (route) => {
      const req = route.request();
      const u = req.url();
      if (/unpkg\.com\/@jspsych-contrib\/plugin-pipe/.test(u)) {
        return route.fulfill({ contentType: 'application/javascript', body: PIPE_JS });
      }
      if (u.startsWith('https://pipe.jspsych.org/api/condition/')) {
        const body = JSON.parse(req.postData() || '{}');
        const id = body.experimentID;
        const fail = svc.failConditions.shift();
        svc.conditionLog.push({ id, at: Date.now(), failed: fail || null });
        if (fail === 'network') return route.abort('connectionfailed');
        if (!(id in svc.counters)) svc.counters[id] = svc.start[id] || 0;
        const n = svc.counters[id];
        svc.counters[id] = (n + 1) % 128;
        svc.conditionLog[svc.conditionLog.length - 1].n = n;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ condition: n }) });
      }
      if (u.startsWith('https://pipe.jspsych.org/api/data/')) {
        const body = JSON.parse(req.postData() || '{}');
        const kind = /_contact_/.test(body.filename) ? 'contact' : 'responses';
        const what = svc.plan[kind].length ? svc.plan[kind].shift() : svc.plan.rest[kind];
        svc.dataLog.push({ id: body.experimentID, filename: body.filename, kind, what, at: Date.now(), data: body.data });
        if (what === 'drop') return route.abort('connectionreset');
        if (what === 'error') return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'UPLOAD_ERROR', message: 'test: refused' }) });
        if (what === 'exists') return route.fulfill({ status: 400, contentType: 'application/json',
          body: JSON.stringify({ error: 'FILE_EXISTS', message: 'A file with this name already exists in the storage provider. File names must be unique.' }) });
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ message: 'Success' }) });
      }
      if (u === NOTIFY_URL) {
        const text = req.postData() || '';
        let m = null; try { m = JSON.parse(text); } catch (e) { m = null; }
        if (m && m.type === 'data_file') {
          svc.files.push({ at: Date.now(), body: text, msg: m, rtype: req.resourceType(), ct: req.headers()['content-type'] });
          const H = { 'Access-Control-Allow-Origin': '*' };
          if (svc.appsMode === 'abort') return route.abort('connectionfailed');
          if (svc.appsMode === '500') return route.fulfill({ status: 500, headers: H, contentType: 'text/html', body: '<html>error</html>' });
          if (svc.appsMode === 'notok') return route.fulfill({ status: 200, headers: H, contentType: 'application/json', body: '{"ok":false,"error":"daily limit"}' });
          // A sign-in page instead of the script's reply (as when the web
          // app is not open to "Anyone").
          if (svc.appsMode === 'html200') return route.fulfill({ status: 200, headers: H, contentType: 'text/html', body: '<html><body>Sign in</body></html>' });
          // 'ok': as the real web app answers: a redirect to
          // script.googleusercontent.com, whose page holds the JSON reply.
          svc.echo = JSON.stringify({ ok: true, type: 'data_file', file: m.data_filename_masked.replace(/\.csv$/, '_abc123.csv.asc'), email: 'sent' });
          return route.fulfill({ status: 302, headers: { 'Access-Control-Allow-Origin': '*',
            Location: ECHO + '?user_content_key=test' + svc.files.length } });
        }
        svc.beacons.push({ at: Date.now(), msg: m, rtype: req.resourceType() });
        return route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      }
      if (SONA_HOSTS.some((h) => u.startsWith(h))) {
        svc.sona.push({ url: u, at: Date.now() });
        return route.fulfill({ contentType: 'text/html', body: '<html><body><h1 id="sona">SONA</h1></body></html>' });
      }
      if (u.startsWith(ECHO)) return route.continue();
      if (!u.startsWith(BASE)) return route.abort();
      const p = u.slice(BASE.length).split('?')[0];
      // extra.route answers by returning route.fulfill(...)'s promise, or null.
      if (extra.route) { const done = extra.route(route, p); if (done) { await done; return; } }
      if (p === 'data/links/codes.json') return route.fulfill({ contentType: 'application/json', body: CODES.text });
      if (p === 'config.js') return route.fulfill({ contentType: 'application/javascript', body: cfg });
      return route.continue();
    });
    await page.goto(BASE + url);
    return page;
  }
  const uploads = (kind) => svc.dataLog.filter((d) => d.kind === kind);
  const savedUpload = (kind) => uploads(kind).filter((d) => d.what === 'ok');
  const beacon = (ev) => svc.beacons.filter((b) => b.msg && b.msg.event === ev);

  try {
    // =======================================================================
    if (want('A')) console.log('\nA. The counter offset and a SONA test account (a whole real pilot session)');
    if (want('A')) {
      svc.reset();
      svc.start[IDS.pilot.participant] = 5;
      const ctx = await context();
      let wifi = null;
      const page = await open(ctx, `index.html?code=${C.pilot_participant_study}&sona_id=24722&lang=en`,
                              { offsets: { pilot: 5 } });
      await autopilot(page, { onSetup: async (pg) => { wifi = await pg.evaluate(() => document.body.innerText); } });
      const r = await rowsOf(page);
      check('A: one condition request, to the real pilot participant experiment, answered 5',
            svc.conditionLog.length === 1 && svc.conditionLog[0].id === IDS.pilot.participant && svc.conditionLog[0].n === 5,
            JSON.stringify(svc.conditionLog));
      check('A: offset 5, condition 5 -> slot 1, on every row (slot, slot_offset 5, datapipe_condition 5)',
            r.every((x) => x.slot === 1 && x.slot_offset === 5 && x.datapipe_condition === 5), JSON.stringify(r.slice(-1)[0]).slice(0, 300));
      check('A: the SONA test account 24722: is_test true on every row', r.every((x) => x.is_test === true));
      const up = savedUpload('responses');
      const rows = up.length ? parseCSV(up[0].data) : [];
      check('A: the responses uploaded to the REAL pilot participant experiment, pilot_participant_24722_..., is_test and slot_offset in the file, save_route datapipe',
            up.length === 1 && up[0].id === IDS.pilot.participant && /^pilot_participant_24722_v5c_180_/.test(up[0].filename) &&
            rows.length > 100 && rows.every((x) => x.is_test === 'true' && x.slot_offset === '5' && x.slot === '1' && x.save_route === 'datapipe'),
            JSON.stringify(up.map((d) => [d.id, d.filename])));
      const cu = savedUpload('contact');
      check('A: the contact file to the real pilot contact experiment, is_test true inside',
            cu.length === 1 && cu[0].id === IDS.pilot.contact && /,true,false,/.test(cu[0].data.split('\n')[1]), JSON.stringify(cu.map((d) => [d.id, d.filename, d.data])));
      const saved = beacon('saved');
      check('A: the notification "saved": is_test true (its subject gets [TEST]), phase pilot, slot 1',
            saved.length === 1 && saved[0].msg.is_test === true && saved[0].msg.phase === 'pilot' && saved[0].msg.slot === 1 &&
            saved[0].rtype === 'ping', JSON.stringify(svc.beacons.map((b) => b.msg)));
      await sleep(6500);
      check('A: the real return to SONA: the pilot participant completion URL + 24722',
            svc.sona.length === 1 && svc.sona[0].url === URLS.pilot.participant + '24722', JSON.stringify(svc.sona));
      check('A: the Wi-Fi sentence on the set-up screen (EN), its own paragraph after "Distractions"',
            /Distractions:[^\n]*\n+Please use a stable Wi-Fi connection\.\n/.test(wifi || ''), (wifi || '').slice(0, 600));
      check('A: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }
    if (want('A')) for (const [sid, start, wantSlot, wantTest, tag] of [['17411', 4, 128, true, 'counter at 4 -> slot 128'],
                                                          ['55555', 7, 3, false, 'a SONA ID not in test_ids: is_test false']]) {
      svc.reset();
      svc.counters = {};
      svc.start[IDS.pilot.participant] = start;
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.pilot_participant_study}&sona_id=${sid}&lang=en`, { offsets: { pilot: 5 } });
      await autopilot(page, { stopAt: (s) => s.block === 'setup' || s.block === 'calibration_brightness' });
      const r = await rowsOf(page);
      check(`A: offset 5, ${tag} (slot ${wantSlot})`,
            r.length && r.every((x) => x.slot === wantSlot && x.slot_offset === 5 && x.datapipe_condition === start && x.is_test === wantTest),
            JSON.stringify(r.slice(-1)[0]).slice(0, 300));
      await ctx.close();
    }

    // =======================================================================
    if (want('B1')) console.log('\nB1. The image limit: practice trial 2, main trials 2 and 5 never shown (dev.html, limit 1.5 s)');
    if (want('B1')) {
      svc.reset();
      const ctx = await context();
      const page = await open(ctx, `dev.html?group=participant&slot=1&pid=${SUPER}`, {});
      await customRun(page, { practice: true, n: 12, positions: [1] });
      await hold(page, { practice: [2], main: [2, 5] });
      await autopilot(page, {});
      const r = await rowsOf(page);
      const img = r.filter((x) => x.block === 'pairs' && x.images_shown === true);
      const failed = img.filter((x) => x.images_failed === true);
      const want = [['practice', 2], ['main', 2], ['main', 5]];
      check('B1: exactly the three held trials skipped (images_failed true), every other image trial images_failed false',
            failed.length === 3 && want.every(([ph, t]) => failed.some((x) => x.phase === ph && x.block_trial === t)) &&
            img.filter((x) => !x.images_failed).every((x) => x.images_failed === false),
            JSON.stringify(failed.map((x) => [x.phase, x.block_trial])));
      check('B1: a skipped trial has no response (response, rt, rt_from_trial_start, response_ts null), images_shown_ts null, its other timestamps kept',
            failed.every((x) => x.response === null && x.rt === null && x.rt_from_trial_start === null && x.response_ts === null &&
                                x.images_shown_ts === null && typeof x.trial_screen_ts === 'number' && typeof x.fixation_start_ts === 'number' &&
                                typeof x.images_failed_ts === 'number' && x.no_response === true && x.images_reveal_mode === null),
            JSON.stringify(failed[0]));
      const lim = failed.map((x) => Math.round(x.images_failed_ts - x.trial_screen_ts));
      check(`B1: skipped after the limit (images_failed_ts - trial_screen_ts: ${lim.join(', ')} ms; limit 1500)`,
            lim.every((v) => v >= 1499 && v < 1700), JSON.stringify(lim));
      const fb = r.filter((x) => x.block === 'practice_feedback');
      check('B1: the skipped practice trial had no feedback screen (2 of the 3 practice trials have one)',
            fb.length === 2, JSON.stringify(fb.map((x) => x.feedback_display)));
      check('B1: no stop: the session ended normally (ended_early false), images_failed_n_b1 = 2 (main only)',
            r.every((x) => x.ended_early === false && x.end_reason === null) && r[r.length - 1].images_failed_n_b1 === 2 &&
            img.filter((x) => x.phase === 'main').length === 12 - img.filter((x) => x.is_catch).length,
            JSON.stringify([r[r.length - 1].images_failed_n_b1, r[r.length - 1].ended_early]));
      check('B1: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('B2')) console.log('\nB2. The technical stop: main trials 1, 2, 3 never shown (the short SONA test, Japanese)');
    if (want('B2')) {
      svc.reset();
      const ctx = await context();
      let wifi = null;
      const page = await open(ctx, `dev.html?code=${C.test_participant_study}&sona_id=TSTOP1&lang=ja&preset=short&n=12`, {});
      const holding = hold(page, { main: [1, 2, 3] });
      await autopilot(page, { onSetup: async (pg) => { wifi = await pg.evaluate(() => document.body.innerText); } });
      await holding;
      const t = await textOf(page);
      check('B2: the JA stop screen: title, problem, saved, contact (one paragraph)',
            t.includes('研究を続けることができません') &&
            t.includes('技術的な問題により、本研究を続けることができません。これまでのご回答は保存されました。お手数ですが、dpdr.chain@gmail.comまでご連絡いただき、技術的な問題により研究が中断した旨をお伝えください。'),
            t.slice(0, 400));
      check('B2: the contact address is a mailto link on the stop screen', await contactLink(page, '.end-card'));
      const up = savedUpload('responses');
      const rows = up.length ? parseCSV(up[0].data) : [];
      const pairs = rows.filter((x) => x.block === 'pairs');
      check('B2: the data so far saved through DataPipe (test experiment): ended_early true and end_reason images_failed on every row, save_route datapipe',
            up.length === 1 && up[0].id === IDS.test.responses && rows.length > 10 &&
            rows.every((x) => x.ended_early === 'true' && x.end_reason === 'images_failed' && x.save_route === 'datapipe'),
            JSON.stringify(up.map((d) => d.filename)));
      check('B2: nothing after the stop: the last image trial is main trial 3, the three failed in a row, images_failed_n_b1 = 3',
            pairs.length && pairs[pairs.length - 1].phase === 'main' && pairs[pairs.length - 1].block_trial === '3' &&
            pairs.filter((x) => x.phase === 'main' && x.images_failed === 'true').length === 3 &&
            rows[rows.length - 1].images_failed_n_b1 === '3' && !rows.some((x) => x.block === 'cds' || x.block === 'word_ratings'),
            JSON.stringify(pairs.slice(-4).map((x) => [x.phase, x.block_trial, x.images_failed])));
      check('B2: the technical_stop notification (once), then "saved"; its fields like the others (stopped_at)',
            beacon('technical_stop').length === 1 && beacon('saved').length === 1 &&
            Object.keys(beacon('technical_stop')[0].msg).length === 13 && typeof beacon('technical_stop')[0].msg.stopped_at === 'string' &&
            beacon('technical_stop')[0].at <= beacon('saved')[0].at, JSON.stringify(svc.beacons.map((b) => b.msg && b.msg.event)));
      await sleep(7000);
      check('B2: NO return to SONA (nothing after 7 s, no button)',
            svc.sona.length === 0 && !(await page.$('#end-sona')), JSON.stringify(svc.sona));
      check('B2: the Wi-Fi sentence on the JA set-up screen', (wifi || '').includes('安定したWi-Fi環境でご参加ください。'), (wifi || '').slice(0, 400));
      check('B2: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('B3')) console.log('\nB3. Catch trials do not break "3 in a row" (dev.html)');
    if (want('B3')) {
      svc.reset();
      const ctx = await context();
      const page = await open(ctx, `dev.html?group=participant&slot=1&pid=${SUPER}`, {});
      await customRun(page, { practice: false, n: 0, positions: [1] });
      await page.waitForFunction(() => typeof Loader !== 'undefined' && Loader.block(1) && Loader.block(1).rows.length);
      const cat = await page.evaluate(() => {
        const rows = Loader.block(1).rows;
        const i = rows.findIndex((r, k) => r.trial_type === 'catch' && k >= 2 && rows[k + 1] && rows[k + 1].trial_type !== 'catch' &&
                                             rows[k - 1].trial_type !== 'catch' && rows[k - 2].trial_type !== 'catch');
        return { catchTrial: rows[i].trial, around: [rows[i - 2].trial, rows[i - 1].trial, rows[i + 1].trial] };
      });
      await hold(page, { main: cat.around });
      await autopilot(page, {});
      const r = await rowsOf(page);
      const pairs = r.filter((x) => x.block === 'pairs');
      const lastP = pairs[pairs.length - 1];
      check(`B3: trials ${cat.around[0]}, ${cat.around[1]} failed, catch trial ${cat.catchTrial} answered, trial ${cat.around[2]} failed: the stop after it`,
            lastP.block_trial === cat.around[2] && lastP.images_failed === true &&
            pairs.some((x) => x.block_trial === cat.catchTrial && x.is_catch) &&
            r.every((x) => x.ended_early === true && x.end_reason === 'images_failed'),
            JSON.stringify(pairs.slice(-5).map((x) => [x.block_trial, x.is_catch, x.images_failed])));
      const t = await textOf(page);
      check('B3: the EN stop screen with the contact address (mailto)',
            t.includes('The study cannot continue because of a technical problem. Your answers so far have been saved. Please contact dpdr.chain@gmail.com and mention that the study stopped because of a technical problem.') &&
            await contactLink(page, '.end-card'), t.slice(0, 300));
      check('B3: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    if (want('B4')) console.log('\nB4. "5 in a block", not 3 in a row; practice failures do not count (dev.html)');
    if (want('B4')) {
      svc.reset();
      const ctx = await context();
      const page = await open(ctx, `dev.html?group=participant&slot=1&pid=${SUPER}`, {});
      await customRun(page, { practice: true, n: 20, positions: [1] });
      await page.waitForFunction(() => typeof Loader !== 'undefined' && Loader.block(1) && Loader.block(1).rows.length);
      const plan = await page.evaluate(() => {
        // Main image trials (no catch) by order: fail the 1st, 2nd, 4th, 5th, 7th.
        const t = Loader.block(1).rows.filter((r) => r.trial_type !== 'catch').map((r) => r.trial);
        return [t[0], t[1], t[3], t[4], t[6]];
      });
      await hold(page, { practice: [2, 3], main: plan });
      await autopilot(page, {});
      const r = await rowsOf(page);
      const pairs = r.filter((x) => x.block === 'pairs' && !x.is_catch);
      const mainP = pairs.filter((x) => x.phase === 'main');
      const lastP = mainP[mainP.length - 1];
      check(`B4: practice trials 2 and 3 failed without effect; main ${plan.join(', ')} failed: the stop after ${plan[4]} (the 5th in the block)`,
            pairs.filter((x) => x.phase === 'practice' && x.images_failed).length === 2 &&
            lastP.block_trial === plan[4] && mainP.filter((x) => x.images_failed).length === 5 &&
            r[r.length - 1].images_failed_n_b1 === 5 && r.every((x) => x.end_reason === 'images_failed'),
            JSON.stringify(mainP.map((x) => [x.block_trial, x.images_failed])));
      check('B4: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('B5')) console.log('\nB5. A real pilot link, a real SONA ID: the stop, DataPipe failing, a reload while saving');
    if (want('B5')) {
      svc.reset();
      svc.counters = {};
      svc.plan.rest.responses = 'error';
      const ctx = await context();
      const url = `index.html?code=${C.pilot_participant_study}&sona_id=55511&lang=en`;
      const cfg = { offsets: { pilot: 0 }, every: 1000, span: 8000 };
      let page = await open(ctx, url, cfg);
      const holding = hold(page, { main: [1, 2, 3] });
      await autopilot(page, { timeoutMs: 6 * 60 * 1000,
        on: async (pg) => {
          const retry = await pg.evaluate(() => /Your responses are being saved\. Please keep this page open\./.test(document.body.innerText));
          return retry ? 'stop' : null;
        } });
      await holding;
      // Wait for the "being saved" screen (DataPipe failing), then reload.
      await page.waitForFunction(() => /Your responses are being saved\. Please keep this page open\./.test(document.body.innerText), null, { timeout: 120000 });
      const before = svc.dataLog.length;
      await page.reload();
      await page.waitForSelector('.end-card', { timeout: 120000 });
      const t = await textOf(page);
      const resumedTask = await page.evaluate(() => jsPsych.data.get().values().some((x) => x.block === 'resume' || x.block === 'fixation' && x.segment === 1));
      check('B5: after the reload: no resume screen and no trial, straight to the saving and the stop screen',
            !resumedTask && /The study cannot continue because of a technical problem\. Your answers so far have been saved\./.test(t), t.slice(0, 300));
      const files = svc.files;
      const plain = files.length ? decrypt(files[files.length - 1].msg.ciphertext) : null;
      const rows = plain ? parseCSV(plain) : [];
      const firstName = svc.dataLog.length ? svc.dataLog[0].filename : '';
      const afterName = svc.dataLog.length > before ? svc.dataLog[svc.dataLog.length - 1].filename : '';
      check('B5: DataPipe tried again after the reload under a NEW name (a new save time), then the encrypted copy to the Apps Script',
            svc.dataLog.length > before && files.length === 1 && afterName && afterName !== firstName &&
            /^pilot_participant_\*{5}_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(files[0].msg.data_filename_masked) &&
            files[0].msg.phase === 'pilot' && files[0].msg.is_test === false, JSON.stringify(files.map((f) => f.msg.data_filename_masked)));
      check('B5: the copy decrypts: every row ended_early, end_reason images_failed, save_route apps_script, data_filename = the new name',
            rows.length > 10 && rows.every((x) => x.ended_early === 'true' && x.end_reason === 'images_failed' &&
                                              x.save_route === 'apps_script' && x.data_filename === afterName) &&
            rows.filter((x) => x.block === 'pairs' && x.phase === 'main' && x.images_failed === 'true').length === 3,
            plain ? plain.slice(0, 200) : 'not decrypted');
      await sleep(6500);
      check('B5: no return to SONA', svc.sona.length === 0, JSON.stringify(svc.sona));
      await page.close();
      page = await open(ctx, url, cfg);
      await sleep(2500);
      const t2 = await textOf(page);
      const st = await state(page);
      check('B5: the link opened again: the stop text only (no task, no SONA return)',
            /The study cannot continue because of a technical problem\. Your answers so far have been saved\. Please contact dpdr\.chain@gmail\.com/.test(t2) &&
            st && st.block === 'already_completed' && !(await page.$('#end-sona')), t2.slice(0, 300));
      check('B5: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    const SHORT = (sid, lang) => `dev.html?code=${C.test_participant_study}&sona_id=${sid}&lang=${lang || 'en'}&preset=short&n=3`;
    const TEST_URL = CFG0.sona.completion_urls.test;

    if (want('C1')) console.log('\nC1. DataPipe failing twice, then saving (every 10 s, real timing)');
    if (want('C1')) {
      svc.reset();
      svc.plan.responses = ['error', 'error'];
      const ctx = await context();
      const page = await open(ctx, SHORT('SAVE01'), { realRetry: true });
      let retrySeen = null;
      const watch = page.waitForFunction(() => /Your responses are being saved\. Please keep this page open\./.test(document.body.innerText),
                                         null, { timeout: 600000, polling: 100 }).then(() => { retrySeen = Date.now(); });
      await autopilot(page, {});
      await watch.catch(() => null);
      const att = uploads('responses');
      check('C1: three DataPipe attempts about 10 s apart, the third saved',
            att.length === 3 && att[2].what === 'ok' && att[1].at - att[0].at >= 9500 && att[1].at - att[0].at < 12000 &&
            att[2].at - att[1].at >= 9500 && att[2].at - att[1].at < 12000, JSON.stringify(att.map((a) => [a.what, a.at - att[0].at])));
      check('C1: "Your responses are being saved. Please keep this page open." shown during the retries',
            retrySeen && retrySeen >= att[0].at && retrySeen <= att[2].at, String(retrySeen));
      const t = await textOf(page);
      check('C1: the normal end screen, save_route datapipe in the file, no Apps Script message, "saved" notified',
            /Your responses have been saved/.test(t) && parseCSV(att[2].data).every((x) => x.save_route === 'datapipe') &&
            svc.files.length === 0 && beacon('saved').length === 1 && beacon('save_failed').length === 0, t.slice(0, 200));
      await sleep(6000);
      check('C1: back to SONA (the test URL + SAVE01)', svc.sona.length === 1 && svc.sona[0].url === TEST_URL + 'SAVE01', JSON.stringify(svc.sona));
      check('C1: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    if (want('C2')) console.log('\nC2. DataPipe\'s reply lost, then FILE_EXISTS on the retry: the encrypted backup too');
    if (want('C2')) {
      svc.reset();
      svc.plan.responses = ['drop', 'exists'];
      const ctx = await context();
      const page = await open(ctx, SHORT('SAVE02'), {});
      await autopilot(page, {});
      const t = await textOf(page);
      const dbg = await page.evaluate(() => (document.querySelector('.debug-box') || {}).innerText || '');
      check('C2: two attempts (dropped, FILE_EXISTS), then the encrypted backup (FILE_EXISTS never ends the saving by itself): the normal end screen, DataPipe\'s reply logged',
            uploads('responses').length === 2 && /Your responses have been saved/.test(t) && svc.files.length === 1 &&
            /FILE_EXISTS/.test(dbg), JSON.stringify([uploads('responses').map((a) => a.what), svc.files.length, dbg.slice(0, 300)]));
      await sleep(6000);
      check('C2: back to SONA', svc.sona.length === 1, JSON.stringify(svc.sona));
      await ctx.close();
    }

    if (want('C3')) console.log('\nC3. DataPipe failing for 90 s (real timing), the Apps Script answering ok');
    if (want('C3')) {
      svc.reset();
      svc.plan.rest.responses = 'error';
      const ctx = await context();
      const page = await open(ctx, SHORT('SAVE03'), { realRetry: true });
      await autopilot(page, {});
      const att = uploads('responses');
      const lastAt = att.length ? att[att.length - 1].at : 0;
      check(`C3: ${att.length} DataPipe attempts over ${Math.round((lastAt - (att[0] || {}).at) / 1000)} s (10 s after each failure, none starting after 90 s: 9)`,
            att.length === 9 && lastAt - att[0].at >= 79000 && lastAt - att[0].at < 90000, JSON.stringify(att.map((a) => a.at - att[0].at)));
      const f = svc.files[0];
      check('C3: one message to the Apps Script, after the last attempt: an ordinary POST (fetch), text/plain, exactly the 8 fields; its reply read through the redirect, as from the real web app',
            svc.files.length === 1 && svc.echoes === 1 && f.at >= lastAt && f.rtype === 'fetch' && /^text\/plain/.test(f.ct) &&
            JSON.stringify(Object.keys(f.msg)) === JSON.stringify(['type', 'data_filename_masked', 'phase', 'group', 'slot', 'is_test', 'is_dev', 'ciphertext']) &&
            f.msg.phase === 'test' && f.msg.group === 'participant' && f.msg.is_dev === true && /^dev_test_participant_\*{5}_v5c_180_/.test(f.msg.data_filename_masked),
            JSON.stringify(svc.files.map((x) => [x.rtype, x.ct, Object.keys(x.msg)])));
      check('C3: the ciphertext is one armored PGP message; the whole message holds no plaintext (no SONA ID, no names, no column names)',
            /^-----BEGIN PGP MESSAGE-----\n[\s\S]+-----END PGP MESSAGE-----\n?$/.test(f.msg.ciphertext) &&
            !/SAVE03|Test Person|test\.person|participant_id|block_trial|response_key|rt,|Z_21121989/.test(f.body),
            f.body.slice(0, 300));
      const plain = decrypt(f.msg.ciphertext);
      const rows = plain ? parseCSV(plain) : [];
      check('C3: decrypted with the test private key: the whole file, save_route apps_script, DataPipe\'s replies in datapipe_replies',
            rows.length > 20 && rows.every((x) => x.save_route === 'apps_script' && /UPLOAD_ERROR/.test(x.datapipe_replies)) &&
            rows.some((x) => x.sona_id === 'SAVE03'), plain ? plain.slice(0, 200) : 'not decrypted');
      const t = await textOf(page);
      check('C3: counted as saved: the normal end screen; "save_failed" then no "saved" notification',
            /Your responses have been saved/.test(t) && beacon('save_failed').length === 1 && beacon('saved').length === 0, t.slice(0, 200));
      await sleep(6000);
      check('C3: back to SONA', svc.sona.length === 1 && svc.sona[0].url === TEST_URL + 'SAVE03', JSON.stringify(svc.sona));
      check('C3: no download offered or made', svc.downloads.length === 0 && !(await page.$('#end-download')));
      await ctx.close();
    }

    if (want('C4')) for (const mode of ['500', 'abort', 'html200', 'notok']) {
      console.log(`\nC4. DataPipe and the Apps Script both failing (${mode === 'html200' ? 'a sign-in page instead of the reply' : mode === 'notok' ? '{"ok":false}' : mode === '500' ? 'HTTP 500' : 'no connection'}): the encrypted download`);
      svc.reset();
      svc.plan.rest.responses = 'error';
      svc.appsMode = mode;
      const ctx = await context();
      const page = await open(ctx, SHORT('SAVE04', mode === '500' ? 'ja' : 'en'), {});
      await autopilot(page, {});
      const t = await textOf(page);
      const buttons = await page.$$eval('.end-download', (b) => b.map((x) => x.innerText));
      const en = mode !== '500';
      check(`C4 (${mode}): the download screen: ${en ? '"Your responses could not be saved automatically"' : '回答を自動で保存できませんでした'}, the encrypted-file text with the contact address, one button`,
            (en ? /Your responses could not be saved automatically/.test(t) && /Please download the file with the button below and send it by email to dpdr\.chain@gmail\.com\. The file is encrypted, so that only the researchers can open it\./.test(t)
                : t.includes('回答を自動で保存できませんでした') && t.includes('下のボタンからファイルをダウンロードし、dpdr.chain@gmail.comまでメールでお送りください。このファイルは暗号化されており、研究者のみが開くことができます。')) &&
            buttons.length === 1 && buttons[0] === (en ? 'Download the file' : 'ファイルをダウンロード') && await contactLink(page, '.end-card'),
            JSON.stringify([t.slice(0, 300), buttons]));
      await sleep(6000);
      check(`C4 (${mode}): no return to SONA before the download`, svc.sona.length === 0);
      await page.click('#end-download');
      await sleep(1200);
      const d = svc.downloads;
      const plain = d.length ? decrypt(d[0].text) : null;
      const rows = plain ? parseCSV(plain) : [];
      check(`C4 (${mode}): the download is ENCRYPTED (.csv.asc, an armored PGP message), decrypts to the file with save_route download`,
            d.length === 1 && /^dev_test_participant_SAVE04_v5c_180_.*\.csv\.asc$/.test(d[0].name) &&
            /^-----BEGIN PGP MESSAGE-----/.test(d[0].text) && !/participant_id|SAVE04/.test(d[0].text) &&
            rows.length > 20 && rows.every((x) => x.save_route === 'download'), JSON.stringify(d.map((x) => [x.name, (x.text || '').slice(0, 40)])));
      check(`C4 (${mode}): the Apps Script was tried (step 2, twice) before the download`, svc.files.length === 2, String(svc.files.length));
      const after = await page.evaluate(() => ({ done: (document.getElementById('end-download-done') || {}).innerText,
        sona: (document.getElementById('end-sona-after') || {}).style && document.getElementById('end-sona-after').style.display }));
      check(`C4 (${mode}): after the download: the done text and the SONA button (rules as before)`,
            after.sona === 'block' && (en ? /The file has been downloaded/.test(after.done) : /ダウンロードが完了しました/.test(after.done)), JSON.stringify(after));
      check(`C4 (${mode}): never a plaintext download`, svc.downloads.every((x) => /\.asc$/.test(x.name) && /^-----BEGIN PGP MESSAGE-----/.test(x.text)));
      check(`C4 (${mode}): no page errors`, !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    if (want('C5')) console.log('\nC5. The contact upload failing: sent as its own encrypted message');
    if (want('C5')) {
      svc.reset();
      svc.plan.rest.contact = 'error';
      const ctx = await context();
      const page = await open(ctx, SHORT('SAVE05'), {});
      await autopilot(page, {});
      const cu = uploads('contact');
      const cf = svc.files.filter((f) => /_contact_/.test(f.msg.data_filename_masked));
      const plain = cf.length ? decrypt(cf[0].msg.ciphertext) : null;
      check(`C5: the contact upload tried again at the end (${cu.length} attempts), then its own message (masked dev_test_participant_contact_*****_...)`,
            cu.length >= 3 && cf.length === 1 && svc.files.length === 1 &&
            /^dev_test_participant_contact_\*{5}_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(cf[0].msg.data_filename_masked) &&
            !/Test Person|test\.person|SAVE05/.test(cf[0].body), JSON.stringify(svc.files.map((f) => f.msg.data_filename_masked)));
      check('C5: it decrypts to the contact file (name, email); the responses were saved by DataPipe as usual',
            plain && /Test Person/.test(plain) && /test\.person@example\.com/.test(plain) && savedUpload('responses').length === 1,
            plain ? plain : 'not decrypted');
      const t = await textOf(page);
      await sleep(6000);
      check('C5: the normal end screen and back to SONA', /Your responses have been saved/.test(t) && svc.sona.length === 1, t.slice(0, 200));
      await ctx.close();
    }

    if (want('C6')) console.log('\nC6. Everything failing (responses, contact, Apps Script): two encrypted downloads');
    if (want('C6')) {
      svc.reset();
      svc.plan.rest.contact = 'error';
      svc.plan.rest.responses = 'error';
      svc.appsMode = '500';
      const ctx = await context();
      const page = await open(ctx, SHORT('SAVE06'), {});
      await autopilot(page, {});
      const t = await textOf(page);
      const buttons = await page.$$eval('.end-download', (b) => b.map((x) => x.innerText));
      check('C6: two buttons, "Download file 1 of 2" and "2 of 2", the two-file text',
            JSON.stringify(buttons) === JSON.stringify(['Download file 1 of 2', 'Download file 2 of 2']) &&
            /Please download both files with the buttons below and send them by email to dpdr\.chain@gmail\.com/.test(t), JSON.stringify([buttons, t.slice(0, 300)]));
      await page.click('#end-download');
      await sleep(800);
      const mid = await page.evaluate(() => document.getElementById('end-sona-after').style.display);
      await page.click('#end-download-2');
      await sleep(1200);
      const d = svc.downloads;
      const plains = d.map((x) => decrypt(x.text));
      check('C6: both downloads encrypted: the responses (save_route download) and the contact file',
            d.length === 2 && d.every((x) => /\.csv\.asc$/.test(x.name) && /^-----BEGIN PGP MESSAGE-----/.test(x.text)) &&
            plains[0] && parseCSV(plains[0]).every((x) => x.save_route === 'download') && plains[1] && /Test Person/.test(plains[1]),
            JSON.stringify(d.map((x) => x.name)));
      const after = await page.evaluate(() => ({ done: document.getElementById('end-download-done').innerText,
                                                 sona: document.getElementById('end-sona-after').style.display }));
      check('C6: the SONA button only after BOTH downloads; "Both files have been downloaded."',
            mid === 'none' && after.sona === 'block' && /Both files have been downloaded/.test(after.done), JSON.stringify([mid, after]));
      check('C6: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('D')) console.log('\nD. The contact address on every listed screen');
    if (want('D')) {
      const ctx = await context();
      for (const lang of ['en', 'ja']) {
        let page = await open(ctx, `index.html?code=NOT_A_CODE&lang=${lang}`, {});
        await page.waitForSelector('.card');
        check(`D (${lang}): "Invalid link" with the contact address`,
              (await textOf(page)).includes(lang === 'en' ? 'please contact dpdr.chain@gmail.com.' : 'dpdr.chain@gmail.comまでご連絡ください。') &&
              await contactLink(page, '.card'), await textOf(page));
        await page.close();
        page = await open(ctx, `index.html?code=${C.pilot_participant_study}&sona_id=1&lang=${lang}`, {},
                          { route: (route, p) => (p === 'data/links/codes.json' ? route.fulfill({ status: 404, body: '' }) : null) });
        await page.waitForSelector('.card');
        check(`D (${lang}): "The link could not be checked" with the contact address`,
              (await textOf(page)).includes(lang === 'en' ? 'please contact dpdr.chain@gmail.com.' : 'dpdr.chain@gmail.comまでご連絡ください。') &&
              await contactLink(page, '.card'), await textOf(page));
        await page.close();
        page = await open(ctx, `dev.html?group=participant&slot=1&pid=${SUPER}&lang=${lang}`, {},
                          { route: (route, p) => (/design\.json$/.test(p) ? route.fulfill({ status: 404, body: '' }) : null) });
        await page.waitForSelector('.card');
        check(`D (${lang}): the error screen with the contact address`,
              (await page.evaluate(() => document.body.innerText)).includes(lang === 'en' ? 'please contact dpdr.chain@gmail.com.' : 'dpdr.chain@gmail.comまでご連絡ください。') &&
              await contactLink(page, '.card'), await page.evaluate(() => document.body.innerText.slice(0, 300)));
        await page.close();
        page = await open(ctx, `dev.html?group=participant&slot=1&pid=${SUPER}&lang=${lang}`, {},
                          { route: (route, p) => (/\/stimuli\/.*\.png$/.test(p) ? route.abort() : null) });
        await customRun(page, { practice: true, n: 3, positions: [1] });
        // Through the screens before the block, until the preload gives up.
        await autopilot(page, { timeoutMs: 180000, on: async (pg) =>
          ((await pg.evaluate(() => /could not be loaded|読み込めませんでした/.test(document.body.innerText))) ? 'stop' : null) });
        check(`D (${lang}): "Some images could not be loaded" with the contact address`,
              (await page.evaluate(() => document.body.innerText)).includes(lang === 'en' ? 'please contact dpdr.chain@gmail.com.' : 'dpdr.chain@gmail.comまでご連絡ください。') &&
              await contactLink(page), await page.evaluate(() => document.body.innerText.slice(0, 300)));
        await page.close();
        svc.reset();
        svc.failConditions = ['network', 'network'];
        page = await open(ctx, `index.html?code=${C.main_participant_study}&sona_id=${lang === 'en' ? 777 : 778}&lang=${lang}`, {});
        let retryTexts = [];
        await autopilot(page, { stopAt: (s) => s.block === 'setup', onRetry: async (pg) => {
          retryTexts.push({ text: await pg.evaluate(() => document.body.innerText), link: await contactLink(pg, '.card') });
        } });
        check(`D (${lang}): the slot request's second failure with the contact address (not the first)`,
              retryTexts.length === 2 && !retryTexts[0].text.includes('dpdr.chain@gmail.com') && retryTexts[1].link &&
              retryTexts[1].text.includes(lang === 'en' ? 'please contact dpdr.chain@gmail.com.' : 'dpdr.chain@gmail.comまでご連絡ください。'),
              JSON.stringify(retryTexts.map((x) => x.text.slice(0, 200))));
        await page.close();
      }
      await ctx.close();
      console.log('     (the stop screen: B2 JA, B3 EN; the download screen: C4 EN and JA)');
    }

    // =======================================================================
    if (want('E')) console.log('\nE. validate.js');
    if (want('E')) {
      const c = { console, window: { DEV_MODE: false } };
      vm.createContext(c);
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8'), c);
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'validate.js'), 'utf8'), c);
      const V = c.Validate;
      const cfg = () => JSON.parse(JSON.stringify(c.CONFIG));
      const run = (f) => { const x = cfg(); f(x); return V.checkBackup(x, {}); };
      const base = run(() => {});
      check('E: the configured settings (the researcher\'s public key, offsets 0, test IDs, 10 s, 3 and 5): no error',
            base.errors.length === 0, JSON.stringify(base.errors));
      check('E: offsets -1, 128 and 2.5 are errors; 5 is a warning (slot 1 = condition 5)',
            run((x) => { x.datapipe.slot_offsets.pilot.participant = -1; }).errors.length === 1 &&
            // (main's offsets are checked only while 'main' is in active_phases)
            run((x) => { x.active_phases = ['test', 'pilot', 'main']; x.datapipe.slot_offsets.main.control = 128; })
              .errors.filter((e) => /slot_offsets/.test(e)).length === 1 &&
            run((x) => { x.active_phases = ['test', 'pilot', 'main']; x.datapipe.slot_offsets.main.participant = 2.5; })
              .errors.filter((e) => /slot_offsets/.test(e)).length === 1 &&
            run((x) => { x.datapipe.slot_offsets.pilot.control = 5; }).warnings.some((w) => /condition 5 gives slot 1/.test(w)));
      check('E: test_ids must be strings of 1 to 12 letters or digits',
            run((x) => { x.sona.test_ids = [24722]; }).errors.length === 1 && run((x) => { x.sona.test_ids = ['ab-1']; }).errors.length === 1);
      const empty = run((x) => { x.backup.public_key = ''; x.debug = false; });
      const emptyDbg = run((x) => { x.backup.public_key = ''; x.debug = true; });
      check('E: an empty public key: an error with debug off, a warning with debug on',
            empty.errors.some((e) => /public_key: it is empty/.test(e)) && !emptyDbg.errors.length &&
            emptyDbg.warnings.some((w) => /public_key: it is empty/.test(w)));
      const cut = run((x) => { x.backup.public_key = x.backup.public_key.replace('mDMEaxjVQxYJ', 'mDMEaxjVQxYK'); x.debug = false; });
      check('E: a changed key (checksum mismatch) is an error', cut.errors.some((e) => /checksum does not match/.test(e)), JSON.stringify(cut.errors));
      const priv = execFileSync('gpg', ['--homedir', GNUPG, '--batch', '--pinentry-mode', 'loopback', '--passphrase', '', '--armor',
                                        '--export-secret-keys', 'test@example.com']).toString();
      const pr = run((x) => { x.backup.public_key = priv; x.debug = true; });
      check('E: a PRIVATE key is an error even with debug on', pr.errors.some((e) => /PRIVATE/.test(e)), JSON.stringify(pr));
      check('E: the test public key made for this run is accepted', V.publicKeyProblem(TEST_PUBLIC) === '');
      check('E: image_fail_ms 0 and technical_stop 0 are errors',
            run((x) => { x.timing.image_fail_ms = 0; }).errors.length === 1 &&
            run((x) => { x.technical_stop.images_failed_in_a_row = 0; }).errors.length === 1);
    }
  } catch (e) {
    console.error(e);
    results.push(false);
  } finally {
    await browser.close();
    server.close();
    try { execFileSync('gpgconf', ['--homedir', GNUPG, '--kill', 'all'], { stdio: 'pipe' }); } catch (e) { /* ok */ }
    fs.rmSync(GNUPG, { recursive: true, force: true });
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})();
