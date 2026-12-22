#!/usr/bin/env node
/* =============================================================================
 * tools/test_save_fixes_e2e.js: a saved session is never resumed, every save
 * has its own file name, FILE_EXISTS always sends the encrypted backup, a
 * slow DataPipe reply, the encrypted download kept until downloaded, an old
 * stored session started again, and one tab per session.
 *
 *   node tools/test_save_fixes_e2e.js
 *
 * The same stand-ins as tools/test_page_language_e2e.js: the repository
 * served on http://localhost; DataPipe (the real plugin 0.4.0, its server
 * answered here, also slowly), the Apps Script and SONA intercepted;
 * temporary link codes and a TEMPORARY gpg key pair in the system's
 * temporary folder. NOTHING IS SENT FOR REAL.
 *
 *   R1. A real SONA ID, saved: the stored progress is gone and the
 *       completion recorded BEFORE the end screen; back to SONA; the link
 *       reopened in the same browser: "already completed", nothing asked
 *       or uploaded.
 *   R2. A SONA test account (24722), saved, then the link reopened: a NEW
 *       session (never a resume), a new slot request, and new file names
 *       (responses and contact) different from the first session's.
 *   T1. A slow first DataPipe attempt (reply after 30 s; the real limits:
 *       60 s per attempt): saved by that one attempt, no backup.
 *   F1. FILE_EXISTS on the first attempt: the encrypted backup is sent
 *       (decrypted: save_route apps_script, the reply in datapipe_replies),
 *       counted as saved, save_failed notified, back to SONA.
 *   F2. FILE_EXISTS on a retry: the same.
 *   F3. FILE_EXISTS and the backup failing: the encrypted download.
 *   D.  DataPipe and the Apps Script failing: the encrypted download screen
 *       keeps the stored progress (no completion yet); a reload saves again
 *       under a NEW file name (DataPipe working now) and then completes.
 *   O.  An old stored session (last active 25 h ago): not resumed; its rows
 *       go out as an encrypted backup marked partial (decrypted: partial =
 *       true, its old session start); the new session keeps the slot (no
 *       new slot request) and records previous_session_start,
 *       previous_session_last_active and previous_session_partial_backup.
 *   W.  The same link in a second tab while the first runs: the second
 *       shows only "already open in another tab" (EN and JA), nothing asked
 *       or uploaded; once the first is closed, the link resumes.
 *
 * Needs what tools/test_robust_saving_e2e.js needs. About twenty minutes.
 * Exit status 0 = all checks passed.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-savefix-'));
const CONTACT = 'dpdr.chain@gmail.com';
// ONLY=R1,F2 runs just those parts (R1, R2, T1, F1, F2, F3, D, O, W).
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
  // The phases in use: as given (both real phases are filled in below).
  sub(/active_phases: \['test', 'pilot'\],/, 'active_phases: ' + JSON.stringify(opts.active || ['test', 'pilot']) + ',');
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
        // 'slow': DataPipe answers "Success" only after 30 s (a large file).
        if (what === 'slow') { await sleep(30000); svc.dataLog[svc.dataLog.length - 1].repliedAt = Date.now();
                               return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ message: 'Success' }) }).catch(() => null); }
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

  const savedUpload = (kind) => svc.dataLog.filter((d) => d.kind === kind && d.what === 'ok');


  const beacon = (ev) => svc.beacons.filter((b) => b.msg && b.msg.event === ev);
  const SHORT = (sid) => `dev.html?code=${C.test_participant_study}&sona_id=${sid}&lang=en&preset=short&n=3`;
  const PILOT = (sid, lang) => `index.html?code=${C.pilot_participant_study}&sona_id=${sid}&lang=${lang || 'en'}`;
  const keysOf = (page) => page.evaluate(() => Object.keys(localStorage).sort());
  const progressKeys = (keys) => keys.filter((k) => k.indexOf('dpdr.progress|') === 0);
  const doneKeys = (keys) => keys.filter((k) => k.indexOf('dpdr.completed|') === 0);
  const NAME_RE = /^pilot_participant_(\w+)_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/;
  const CONTACT_NAME_RE = /^pilot_participant_contact_(\w+)_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/;
  // What browser storage held at the moment the end screen first appeared.
  function watchEnd() {
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => {
        if (window.__atEnd || !document.querySelector('.end-card')) return;
        window.__atEnd = { at: Date.now(), keys: Object.keys(localStorage) };
      }).observe(document.body, { childList: true, subtree: true });
    });
  }
  async function waitText(page, re, ms) {
    await page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout: ms || 60000 });
  }

  try {
    // =======================================================================
    if (want('R1')) {
      console.log('\nR1. A real SONA ID: saved, then the link reopened in the same browser');
      svc.reset();
      const ctx = await context();
      await ctx.addInitScript(watchEnd);
      let page = await open(ctx, PILOT('5551'), {});
      await autopilot(page, {});
      const atEnd = await page.evaluate(() => window.__atEnd);
      const k = atEnd ? atEnd.keys : [];
      check('R1: when the end screen appeared, the stored progress was already gone and the completion recorded (link and ID)',
            atEnd && progressKeys(k).length === 0 &&
            k.includes('dpdr.completed|derealization_v5c|link|pilot_participant_study|sona:5551') &&
            k.includes('dpdr.completed|derealization_v5c|id|5551'), JSON.stringify(k));
      const up = savedUpload('responses');
      check('R1: saved by DataPipe under <phase>_<group>_<ID>_<set>_<start>_saved<save time>.csv',
            up.length === 1 && NAME_RE.test(up[0].filename) && NAME_RE.exec(up[0].filename)[1] === '5551', JSON.stringify(up.map((u) => u.filename)));
      check('R1: the contact file under ..._contact_<ID>_<start>_saved<upload time>.csv',
            savedUpload('contact').length === 1 && CONTACT_NAME_RE.test(savedUpload('contact')[0].filename), JSON.stringify(savedUpload('contact').map((u) => u.filename)));
      await sleep(6500);
      check('R1: back to SONA', svc.sona.length === 1, JSON.stringify(svc.sona));
      await page.close();
      const before = { cond: svc.conditionLog.length, data: svc.dataLog.length };
      page = await open(ctx, PILOT('5551'), {});
      await sleep(3000);
      const st = await state(page);
      check('R1: reopened: "already completed", nothing asked of DataPipe, nothing uploaded',
            st && st.block === 'already_completed' && svc.conditionLog.length === before.cond && svc.dataLog.length === before.data,
            JSON.stringify([st, await textOf(page)]));
      check('R1: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    if (want('R2')) {
      console.log('\nR2. A SONA test account (24722): saved, then the link reopened');
      svc.reset();
      const ctx = await context();
      let page = await open(ctx, PILOT('24722'), {});
      await autopilot(page, {});
      const k1 = await keysOf(page);
      check('R2: saved: no stored progress, and NO completion record (a test account)',
            progressKeys(k1).length === 0 && doneKeys(k1).length === 0, JSON.stringify(k1));
      const first = { resp: savedUpload('responses').map((u) => u.filename), contact: savedUpload('contact').map((u) => u.filename) };
      await sleep(6500);
      await page.close();
      page = await open(ctx, PILOT('24722'), {});
      let sawResume = false, firstBlock = null;
      await autopilot(page, { on: async (pg, s, isNew) => {
        if (!firstBlock && s.block) firstBlock = s.block;
        if (s.block === 'resume') sawResume = true;
        return null;
      } });
      const r = await rowsOf(page);
      check('R2: reopened: a NEW session from the consent screen (never the resume screen), resume_count 0',
            firstBlock === 'consent' && !sawResume && r.every((x) => !x.resume_count), JSON.stringify([firstBlock, sawResume]));
      check('R2: a new slot request to the real pilot counter (two in all)',
            svc.conditionLog.filter((c) => c.id === IDS.pilot.participant).length === 2, JSON.stringify(svc.conditionLog));
      const resp = savedUpload('responses').map((u) => u.filename), contact = savedUpload('contact').map((u) => u.filename);
      check('R2: two saves, two different responses file names, two different contact file names (all new-style)',
            resp.length === 2 && resp[0] !== resp[1] && resp.every((n) => NAME_RE.test(n)) &&
            contact.length === 2 && contact[0] !== contact[1] && contact.every((n) => CONTACT_NAME_RE.test(n)) &&
            resp[0] === first.resp[0], JSON.stringify([resp, contact]));
      check('R2: is_test true on every row of both files', svc.dataLog.filter((d) => d.kind === 'responses').every((d) =>
            parseCSV(d.data).every((x) => x.is_test === 'true')));
      check('R2: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('T1')) {
      console.log('\nT1. A slow first DataPipe attempt (the reply after 30 s; the real 60 s limit)');
      svc.reset();
      svc.plan.responses = ['slow'];
      const ctx = await context();
      const page = await open(ctx, SHORT('SLOW01'), {});
      await autopilot(page, {});
      const att = uploads('responses');
      check(`T1: one attempt, answered after ${att[0] && att[0].repliedAt ? Math.round((att[0].repliedAt - att[0].at) / 1000) : '?'} s, counted as saved`,
            att.length === 1 && att[0].repliedAt - att[0].at >= 29500, JSON.stringify(att.map((a) => [a.what, a.at, a.repliedAt])));
      const t = await textOf(page);
      check('T1: the normal end screen, no backup sent, "saved" notified, save_route datapipe in the file',
            /Your responses have been saved/.test(t) && svc.files.length === 0 && beacon('saved').length === 1 &&
            parseCSV(att[0].data).every((x) => x.save_route === 'datapipe'), t.slice(0, 200));
      await sleep(6000);
      check('T1: back to SONA', svc.sona.length === 1);
      check('T1: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    for (const [key, plan, apps, label] of [['F1', ['exists'], 'ok', 'FILE_EXISTS on the first attempt'],
                                            ['F2', ['error', 'exists'], 'ok', 'FILE_EXISTS on a retry'],
                                            ['F3', ['exists'], '500', 'FILE_EXISTS, and the backup failing']]) {
      if (!want(key)) continue;
      console.log(`\n${key}. ${label}`);
      svc.reset();
      svc.plan.responses = plan.slice();
      svc.appsMode = apps;
      const ctx = await context();
      const page = await open(ctx, SHORT('EXIST' + key), {});
      await autopilot(page, {});
      const att = uploads('responses');
      const rf = svc.files.filter((f) => !/_contact_/.test(f.msg.data_filename_masked));
      check(`${key}: DataPipe tried ${plan.length} time(s) and stopped at FILE_EXISTS; the encrypted backup was sent`,
            att.length === plan.length && att[att.length - 1].what === 'exists' && rf.length >= 1 &&
            /^dev_test_participant_\*{5}_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(rf[0].msg.data_filename_masked),
            JSON.stringify([att.map((a) => a.what), rf.map((f) => f.msg.data_filename_masked)]));
      const plain = rf.length ? decrypt(rf[0].msg.ciphertext) : null;
      const rows = plain ? parseCSV(plain) : [];
      check(`${key}: the backup decrypts: save_route apps_script, DataPipe's FILE_EXISTS reply in datapipe_replies`,
            rows.length > 10 && rows.every((x) => x.save_route === 'apps_script' && /exists: .*FILE_EXISTS/.test(x.datapipe_replies)),
            plain ? (rows[0] || {}).datapipe_replies : 'not decrypted');
      check(`${key}: notified "save_failed", never "saved"`, beacon('save_failed').length === 1 && beacon('saved').length === 0,
            JSON.stringify(svc.beacons.map((b) => b.msg && b.msg.event)));
      const t = await textOf(page);
      if (apps === 'ok') {
        check(`${key}: counted as saved (the backup confirmed): the normal end screen, no download`,
              /Your responses have been saved/.test(t) && !(await page.$('#end-download')), t.slice(0, 200));
        await sleep(6000);
        check(`${key}: back to SONA`, svc.sona.length === 1, JSON.stringify(svc.sona));
      } else {
        await page.click('#end-download');
        await sleep(1200);
        const d = svc.downloads;
        const p3 = d.length ? decrypt(d[0].text) : null;
        check(`${key}: the encrypted download (.csv.asc, decrypts, save_route download), no return to SONA before it`,
              d.length === 1 && /_saved\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv\.asc$/.test(d[0].name) && p3 &&
              parseCSV(p3).every((x) => x.save_route === 'download') && svc.sona.length === 0,
              JSON.stringify(d.map((x) => x.name)));
      }
      check(`${key}: no page errors`, !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('D')) {
      console.log('\nD. The encrypted download keeps the stored progress; a reload saves again under a new name');
      svc.reset();
      svc.plan.rest.responses = 'error';
      svc.appsMode = '500';
      const ctx = await context();
      const page = await open(ctx, PILOT('5553'), {});
      await autopilot(page, {});
      check('D: the encrypted download screen', !!(await page.$('#end-download')), await textOf(page));
      const k1 = await keysOf(page);
      check('D: on the download screen the stored progress is kept, no completion recorded yet',
            progressKeys(k1).length > 0 && doneKeys(k1).length === 0, JSON.stringify([progressKeys(k1).length, doneKeys(k1)]));
      const name1 = uploads('responses')[0].filename;
      svc.plan.rest.responses = 'ok';
      svc.appsMode = 'ok';
      await page.reload();
      await autopilot(page, {});
      const ok = savedUpload('responses');
      check('D: after the reload: saved by DataPipe under a NEW name (the first save\'s attempts all used the first name)',
            ok.length === 1 && ok[0].filename !== name1 && NAME_RE.test(ok[0].filename) &&
            uploads('responses').filter((u) => u.filename === name1).length === uploads('responses').length - 1,
            JSON.stringify(uploads('responses').map((u) => [u.filename, u.what])));
      check('D: the resumed session saved at once (resume_count 1, from the saving step)',
            parseCSV(ok[0].data).every((x) => x.resume_count === '1'), parseCSV(ok[0].data)[0].resume_count);
      const k2 = await keysOf(page);
      check('D: now completed: the stored progress gone, the completion recorded',
            progressKeys(k2).length === 0 && doneKeys(k2).some((x) => /link\|pilot_participant_study\|sona:5553$/.test(x)), JSON.stringify(k2));
      check('D: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('O')) {
      console.log('\nO. An old stored session (last active 25 h ago)');
      svc.reset();
      svc.counters = {};
      const ctx = await context();
      let page = await open(ctx, PILOT('5554'), {});
      await autopilot(page, { stopAt: (s) => s.block === 'calibration_brightness' });
      const old = (await rowsOf(page)).slice(-1)[0];
      await page.close();
      // Make the stored session 25 hours old.
      page = await open(ctx, 'index.html?code=NOT_A_CODE&lang=en', {});
      await page.evaluate(() => {
        const t = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
        Object.keys(localStorage).filter((k) => k.indexOf('dpdr.progress|') === 0 && /\|(m|cp|log)$/.test(k)).forEach((k) => {
          const v = JSON.parse(localStorage.getItem(k));
          if (/\|m$/.test(k)) { v.last_saved_at = t; v.left_at = t; }
          if (/\|cp$/.test(k)) v.at = t;
          if (/\|log$/.test(k)) v.created_at = t;
          localStorage.setItem(k, JSON.stringify(v));
        });
      });
      await page.close();
      const cond = svc.conditionLog.length;
      page = await open(ctx, PILOT('5554'), {});
      let sawResume = false, firstBlock = null;
      await autopilot(page, { stopAt: (s) => s.block === 'calibration_brightness',
                              on: async (pg, s) => { if (!firstBlock && s.block) firstBlock = s.block; if (s.block === 'resume') sawResume = true; return null; } });
      await page.waitForFunction(() => jsPsych.data.get().values().slice(-1)[0].previous_session_partial_backup !== 'sending', null, { timeout: 30000 }).catch(() => null);
      const r = await rowsOf(page);
      const last = r[r.length - 1];
      check('O: not resumed: a new session from the consent screen', firstBlock === 'consent' && !sawResume, JSON.stringify([firstBlock, sawResume]));
      check(`O: the slot kept (${old.slot}), no new slot request; a new session start`,
            last.slot === old.slot && svc.conditionLog.length === cond && last.session_start_time !== old.session_start_time,
            JSON.stringify([last.slot, old.slot, svc.conditionLog.length, cond]));
      check('O: previous_session_start = the old start, previous_session_last_active ~25 h ago, partial backup "sent"',
            last.previous_session_start === old.session_start_time &&
            Math.abs(Date.now() - Date.parse(last.previous_session_last_active) - 25 * 3600 * 1000) < 120000 &&
            last.previous_session_partial_backup === 'sent',
            JSON.stringify([last.previous_session_start, old.session_start_time, last.previous_session_last_active, last.previous_session_partial_backup]));
      const pf = svc.files.filter((f) => /_partial/.test(f.msg.data_filename_masked));
      const plain = pf.length ? decrypt(pf[0].msg.ciphertext) : null;
      const prow = plain ? parseCSV(plain) : [];
      check('O: the old rows went out as ONE encrypted backup ..._<old start>_partial<now>.csv; decrypted: partial true, the old start, its slot',
            pf.length === 1 && /^pilot_participant_\*{5}_v5c_180_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_partial\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.csv$/.test(pf[0].msg.data_filename_masked) &&
            prow.length > 3 && prow.every((x) => x.partial === 'true' && x.session_start_time === old.session_start_time && x.slot === String(old.slot)) &&
            !/Test Person|5554/.test(pf[0].body),
            JSON.stringify([pf.map((f) => f.msg.data_filename_masked), prow.length, (prow[0] || {}).partial]));
      check('O: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('W')) {
      console.log('\nW. The same link in a second tab');
      svc.reset();
      const ctx = await context();
      const a = await open(ctx, PILOT('5555', 'ja'), {});
      await autopilot(a, { stopAt: (s) => s.block === 'calibration_brightness' });
      const before = { cond: svc.conditionLog.length, data: svc.dataLog.length };
      for (const [lang, title, body] of [['ja', '研究はすでに開かれています', 'この研究は、このブラウザの別のタブまたはウィンドウですでに開かれています。そちらで続けていただき、このページを閉じてください。'],
                                          ['en', 'The study is already open', 'The study is already open in another tab or window of this browser. Please continue there, and close this page.']]) {
        const b = await open(ctx, PILOT('5555', lang), {});
        await sleep(1500);
        const st = await state(b);
        const t = await textOf(b);
        check(`W: a second tab (${lang}): only "already open in another tab", exactly as written`,
              st && st.block === 'other_tab' && t.includes(title) && t.includes(body), JSON.stringify([st, t]));
        if (lang === 'en') {
          await a.close();
          await b.reload();
          await sleep(2500);
          const s2 = await state(b);
          check('W: the first tab closed, the link opened again: the session resumes', s2 && s2.block === 'resume', JSON.stringify(s2));
          check('W: no page errors (second tab)', !b.errors.length, b.errors.join('; '));
        } else {
          await b.close();
        }
      }
      check('W: the second tabs asked nothing of DataPipe and uploaded nothing',
            svc.conditionLog.length === before.cond && svc.dataLog.length === before.data,
            JSON.stringify([svc.conditionLog.length, before.cond, svc.dataLog.length, before.data]));
      await ctx.close();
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
