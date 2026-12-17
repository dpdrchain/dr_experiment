#!/usr/bin/env node
/* =============================================================================
 * tools/test_pilot_ready_e2e.js: browser tests of CONFIG.active_phases (the
 * phases in use) and of the contact file's group, link_phase and link_id.
 *
 *   node tools/test_pilot_ready_e2e.js
 *
 * The same stand-ins as tools/test_robust_saving_e2e.js: the repository
 * served on http://localhost; DataPipe (the real plugin 0.4.0, its server
 * answered here), the Apps Script and SONA intercepted; temporary link codes
 * and a TEMPORARY gpg key pair (its public key served in config.js, its
 * private key decrypts the backup) in the system's temporary folder,
 * deleted at the end. NOTHING IS SENT FOR REAL. Both real phases have
 * stand-in IDs and URLs in the served config.js; only active_phases
 * changes between the parts.
 *
 *   P1. active_phases ['test', 'pilot'] (as shipped): on index.html a MAIN
 *       study code and a MAIN individual code are refused with the
 *       "Invalid link" screen (the reason in the debug box), nothing asked
 *       of DataPipe; pilot (study, individual) and test codes start; on
 *       dev.html a main code is NOT refused.
 *   P2. ['test', 'pilot', 'main']: the same main codes start.
 *   P3. ['pilot']: a test code is refused on index.html.
 *   C1. A pilot participant SONA session: the contact file has group
 *       participant, link_phase pilot, link_id pilot_participant_study.
 *   C2. A pilot control SONA session: control, pilot, pilot_control_study.
 *   C3. An individual code (pilot_participant_001): its link_id.
 *   C4. dev.html without a code (?group=control): group control, link_phase
 *       and link_id empty.
 *   C5. The encrypted backup: the contact upload failing in the short SONA
 *       test, the copy sent to the Apps Script decrypted with the test key:
 *       participant, test, test_participant_study.
 *   V.  validate.js with debug off: test and pilot filled in, main
 *       placeholders: no error (warnings); a pilot placeholder: an error;
 *       an empty or unknown active_phases: an error; no 'test': a warning;
 *       main filled in wrongly while not listed: still an error.
 *
 * Needs what tools/test_robust_saving_e2e.js needs. About five minutes.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-phase-'));
const CONTACT = 'dpdr.chain@gmail.com';
// ONLY=P1,C2 runs just those parts (P1..P3, C1..C5, V).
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
    sub(/retry_every_ms:  10000/, 'retry_every_ms:  ' + (opts.every || 500));
    sub(/retry_for_ms:    60000/, 'retry_for_ms:    ' + (opts.span || 2000));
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

  // The contact file uploaded to DataPipe, parsed (the last one).
  const contactRow = () => {
    const u = svc.dataLog.filter((d) => d.kind === 'contact');
    return u.length ? { id: u[u.length - 1].id, filename: u[u.length - 1].filename, row: parseCSV(u[u.length - 1].data)[0],
                        header: u[u.length - 1].data.split('\n')[0] } : null;
  };
  const NEW_TAIL = 'session_start_time,saved_at,group,link_phase,link_id';
  // Opens a link and reports what it shows: the invalid-link screen or a
  // started session (consent, or the developer menu on dev.html).
  async function outcome(page) {
    await page.waitForFunction(() => document.querySelector('.card, #dev-run-custom, #consent-checkbox'),
                               null, { timeout: 60000 });
    await sleep(300);
    return page.evaluate(() => ({
      invalid: typeof jsPsych !== 'undefined' && jsPsych.data.get().values().some((r) => r.block === 'link_invalid') ||
               /This link is not valid|このリンクは無効です/.test(document.body.innerText),
      started: !!document.querySelector('#consent-checkbox, #dev-run-custom'),
      debug: ((document.querySelector('.debug-box') || {}).innerText || ''),
      text: document.body.innerText.slice(0, 400),
    }));
  }

  try {
    // =======================================================================
    if (want('P1')) {
      console.log("\nP1. active_phases ['test', 'pilot'] (as shipped)");
      const ctx = await context();
      for (const [label, url] of [['a main STUDY code', `index.html?code=${C.main_participant_study}&sona_id=4444&lang=en`],
                                  ['a main INDIVIDUAL code', `index.html?code=${C.main_control_001}&lang=ja`]]) {
        svc.reset();
        const page = await open(ctx, url, { active: ['test', 'pilot'] });
        const o = await outcome(page);
        check(`P1: index.html, ${label}: refused, "Invalid link" screen, the reason in the debug box, nothing asked of DataPipe`,
              o.invalid && !o.started && /is not in CONFIG\.active_phases \(test, pilot\)/.test(o.debug) && /: main\)/.test(o.debug) &&
              svc.conditionLog.length === 0 && svc.dataLog.length === 0 && await contactLink(page, '.card'),
              JSON.stringify(o));
        await page.close();
      }
      for (const [label, url] of [['a pilot study code', `index.html?code=${C.pilot_control_study}&sona_id=4445&lang=en`],
                                  ['a pilot individual code', `index.html?code=${C.pilot_participant_001}&lang=en`],
                                  ['a test individual code', `index.html?code=${C.test_participant_001}&lang=en`]]) {
        const page = await open(ctx, url, { active: ['test', 'pilot'] });
        const o = await outcome(page);
        check(`P1: index.html, ${label}: starts (consent)`, o.started && !o.invalid, JSON.stringify(o));
        await page.close();
      }
      const page = await open(ctx, `dev.html?code=${C.main_participant_001}&lang=en`, { active: ['test', 'pilot'] });
      const o = await outcome(page);
      check('P1: dev.html with a main code: not refused (the developer menu)', o.started && !o.invalid, JSON.stringify(o));
      await page.close();
      await ctx.close();
    }

    if (want('P2')) {
      console.log("\nP2. active_phases ['test', 'pilot', 'main']");
      const ctx = await context();
      for (const [label, url] of [['the main STUDY code', `index.html?code=${C.main_participant_study}&sona_id=4444&lang=en`],
                                  ['the main INDIVIDUAL code', `index.html?code=${C.main_control_001}&lang=ja`]]) {
        const page = await open(ctx, url, { active: ['test', 'pilot', 'main'] });
        const o = await outcome(page);
        check(`P2: index.html, ${label}: now starts (consent)`, o.started && !o.invalid, JSON.stringify(o));
        await page.close();
      }
      await ctx.close();
    }

    if (want('P3')) {
      console.log("\nP3. active_phases ['pilot'] (no 'test')");
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.test_participant_001}&lang=en`, { active: ['pilot'] });
      const o = await outcome(page);
      check('P3: index.html, a test code: refused (phase test not listed)',
            o.invalid && /: test\) is not in CONFIG\.active_phases \(pilot\)/.test(o.debug), JSON.stringify(o));
      await page.close();
      await ctx.close();
    }

    // =======================================================================
    const toSetup = (s) => s.block === 'setup' || s.block === 'calibration_brightness';
    for (const [key, label, url, want3, wantId, wantSona] of [
      ['C1', 'a pilot PARTICIPANT SONA session', `index.html?code=${C.pilot_participant_study}&sona_id=5551&lang=en`,
       ['participant', 'pilot', 'pilot_participant_study'], IDS.pilot.contact, '5551'],
      ['C2', 'a pilot CONTROL SONA session', `index.html?code=${C.pilot_control_study}&sona_id=5552&lang=ja`,
       ['control', 'pilot', 'pilot_control_study'], IDS.pilot.contact, '5552'],
      ['C3', 'an individual code (pilot_participant_001)', `index.html?code=${C.pilot_participant_001}&lang=en`,
       ['participant', 'pilot', 'pilot_participant_001'], IDS.pilot.contact, ''],
      ['C4', 'dev.html without a code (?group=control)', `dev.html?group=control&slot=3&pid=${SUPER}&lang=en`,
       ['control', '', ''], IDS.test.contact, ''],
    ]) {
      if (!want(key)) continue;
      console.log(`\n${key}. The contact file: ${label}`);
      svc.reset();
      svc.counters = {};
      const ctx = await context();
      const page = await open(ctx, url, { active: ['test', 'pilot'] });
      if (key === 'C4') {
        await customRun(page, { practice: false, n: 1, positions: [1] });
      }
      await autopilot(page, { stopAt: toSetup });
      await sleep(1500);
      const c = contactRow();
      check(`${key}: the contact file ends in ${NEW_TAIL}; group ${want3[0]}, link_phase "${want3[1]}", link_id "${want3[2]}"; to the right experiment`,
            c && c.header.endsWith(NEW_TAIL) && c.row.group === want3[0] && c.row.link_phase === want3[1] &&
            c.row.link_id === want3[2] && c.id === wantId && c.row.sona_id === wantSona &&
            c.row.name === 'Test Person' && c.row.email === 'test.person@example.com',
            JSON.stringify(c));
      const r = await rowsOf(page);
      const last = r[r.length - 1];
      check(`${key}: the same three values as the response data (group, link_phase, link_id)`,
            c && last && c.row.group === String(last.group || '') && c.row.link_phase === String(last.link_phase || '') &&
            c.row.link_id === String(last.link_id || ''), JSON.stringify([last && last.group, last && last.link_phase, last && last.link_id]));
      check(`${key}: no page errors`, !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    if (want('C5')) {
      console.log('\nC5. The encrypted backup of the contact file (the short SONA test, the contact upload failing)');
      svc.reset();
      svc.plan.rest.contact = 'error';
      const ctx = await context();
      const page = await open(ctx, `dev.html?code=${C.test_participant_study}&sona_id=SAVE07&lang=en&preset=short&n=3`,
                              { active: ['test', 'pilot'] });
      await autopilot(page, {});
      const cf = svc.files.filter((f) => /_contact_/.test(f.msg.data_filename_masked));
      const plain = cf.length ? decrypt(cf[0].msg.ciphertext) : null;
      const row = plain ? parseCSV(plain)[0] : null;
      check('C5: the contact copy sent to the Apps Script is encrypted (no plaintext) and decrypts with the test key',
            cf.length === 1 && !/Test Person|SAVE07|link_phase/.test(cf[0].body) && !!row, JSON.stringify(svc.files.map((f) => f.msg.data_filename_masked)));
      check('C5: decrypted: header ends in ' + NEW_TAIL + '; group participant, link_phase test, link_id test_participant_study',
            row && plain.split('\n')[0].endsWith(NEW_TAIL) && row.group === 'participant' && row.link_phase === 'test' &&
            row.link_id === 'test_participant_study' && row.sona_id === 'SAVE07', plain);
      check('C5: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('V')) {
      console.log('\nV. validate.js with debug off');
      const c = { console, window: { DEV_MODE: false } };
      vm.createContext(c);
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8'), c);
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'validate.js'), 'utf8'), c);
      const V = c.Validate;
      const run = (f) => {
        const x = JSON.parse(JSON.stringify(c.CONFIG));
        x.debug = false;
        x.datapipe.pilot = { participant: 'PilotPartAAA', control: 'PilotCtrlBBB', contact: 'PilotContCCC' };
        x.sona.completion_urls.pilot = { participant: URLS.pilot.participant, control: URLS.pilot.control };
        f(x);
        const a = V.checkDataPipe(x, {}), b = V.checkBackup(x, {});
        return { errors: a.errors.concat(b.errors), warnings: a.warnings.concat(b.warnings) };
      };
      const ok = run(() => {});
      check("V: active_phases ['test', 'pilot'], test and pilot filled in, main placeholders: NO error; warnings for the 5 main placeholders",
            ok.errors.length === 0 && ok.warnings.filter((w) => /not in CONFIG\.active_phases/.test(w)).length === 5 &&
            ok.warnings.some((w) => /CONFIG\.datapipe\.main\.participant is still a placeholder/.test(w)) &&
            ok.warnings.some((w) => /CONFIG\.sona\.completion_urls\.main\.control is still a placeholder/.test(w)),
            JSON.stringify(ok));
      const pl = run((x) => { x.datapipe.pilot.contact = '[PILOT CONTACT ID]'; });
      check('V: a pilot placeholder (DataPipe contact): an error', pl.errors.length === 1 && /datapipe\.pilot\.contact is still a placeholder/.test(pl.errors[0]), JSON.stringify(pl.errors));
      const pu = run((x) => { x.sona.completion_urls.pilot.control = '[PILOT CONTROL COMPLETION URL]'; });
      check('V: a pilot placeholder (SONA completion URL): an error', pu.errors.length === 1 && /completion_urls\.pilot\.control/.test(pu.errors[0]), JSON.stringify(pu.errors));
      const em = run((x) => { x.active_phases = []; });
      check('V: an empty active_phases: an error', em.errors.some((e) => /CONFIG\.active_phases must list the phases in use/.test(e)), JSON.stringify(em.errors));
      const un = run((x) => { x.active_phases = ['test', 'pilots']; });
      check('V: an unknown phase in active_phases: an error', un.errors.some((e) => /"pilots" is not a phase/.test(e)), JSON.stringify(un.errors));
      const ns = run((x) => { x.active_phases = undefined; });
      check('V: active_phases missing: an error', ns.errors.some((e) => /CONFIG\.active_phases must list/.test(e)), JSON.stringify(ns.errors));
      const nt = run((x) => { x.active_phases = ['pilot']; });
      check("V: no 'test': a warning, no error", nt.errors.length === 0 && nt.warnings.some((w) => /has no 'test'/.test(w)), JSON.stringify(nt));
      const mn = run((x) => { x.active_phases = ['test', 'pilot', 'main']; });
      check("V: 'main' listed while its settings are placeholders: 5 errors", mn.errors.length === 5 &&
            mn.errors.every((e) => /\.main\./.test(e)), JSON.stringify(mn.errors));
      const bad = run((x) => { x.datapipe.main.control = 'PilotPartAAA'; x.datapipe.main.participant = 'short'; });
      check('V: main filled in wrongly while not listed (too short; the same as a pilot ID): still errors',
            bad.errors.length === 2, JSON.stringify(bad.errors));
      const off = run((x) => { x.datapipe.slot_offsets.main.participant = 999; x.datapipe.slot_offsets.pilot.control = 200; });
      check('V: slot offsets: checked for pilot (200 is an error), not for main (not listed)',
            off.errors.length === 1 && /slot_offsets\.pilot\.control/.test(off.errors[0]), JSON.stringify(off.errors));
      const debugOn = run((x) => { x.debug = true; x.active_phases = ['test', 'pilot', 'main']; });
      check("V: with debug on, 'main' listed with placeholders: warnings, no error", debugOn.errors.length === 0, JSON.stringify(debugOn.errors));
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
