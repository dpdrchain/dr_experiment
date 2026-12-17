#!/usr/bin/env node
/* =============================================================================
 * tools/test_page_language_e2e.js: no browser translation, the page's
 * language and title, page_translated, and the new "imagine" and
 * word-rating texts.
 *
 *   node tools/test_page_language_e2e.js
 *
 * The same stand-ins as tools/test_pilot_ready_e2e.js (the repository
 * served on http://localhost; DataPipe, the Apps Script and SONA
 * intercepted; temporary link codes and a temporary gpg key in the system's
 * temporary folder). NOTHING IS SENT FOR REAL.
 *
 * On every checked screen: <html lang> is 'ja' or 'en' as the link says,
 * <html translate="no">, the class notranslate on <html>, the meta tag
 * <meta name="google" content="notranslate">, the tab title in the
 * session's language, and EVERY element under <body> untranslatable (the
 * DOM's own `translate` property, which follows translate="no" from <html>,
 * so nothing injected later escapes it).
 *
 *   L1. index.html, ?lang=ja and ?lang=en, a test STUDY code (SONA) and an
 *       individual test code: the consent screen, an episode screen, a
 *       reload there (the resume screen), an image trial, the end screen;
 *       the uploaded file: language, page_translated false.
 *   L2. dev.html, the short test link (individual test codes), both
 *       languages, both groups: the
 *       consent, an image trial and the end screen; the new texts exactly
 *       as given (the control group's "imagine" screen and its reinstatement
 *       screen, the word-rating instruction of both groups), the old ones
 *       gone; the rating screen still needs an answer for every word.
 *   S.  Other screens, both languages: invalid link, the error screen,
 *       window too small, the technical stop.
 *   X.  A translation forced anyway (the class translated-ltr and another
 *       lang on <html>, as Chrome does): page_translated true with its
 *       time on every row, kept after a reload; the page's lang set again.
 *   F.  Fit at the smallest accepted window, 1056 x 666, both languages:
 *       the control group's "imagine" screen and reinstatement screen, and
 *       the word-rating instruction of both groups (reported in numbers).
 *
 * Playwright's Chromium has no translation service: this checks what the
 * page tells browsers, not that a real browser stops translating.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dpdr-lang-'));
const CONTACT = 'dpdr.chain@gmail.com';
// ONLY=L1,T runs just those parts (L1, L2, S, X, F).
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

  const savedUpload = (kind) => svc.dataLog.filter((d) => d.kind === kind && d.what === 'ok');

  const TITLE = { ja: '視覚体験に関する研究', en: 'Visual Experience Study' };
  async function pageCheck(page, lang, where, dev) {
    const r = await page.evaluate(() => {
      const h = document.documentElement;
      const els = [...document.body.querySelectorAll('*')].filter((e) => e instanceof HTMLElement);
      return { lang: h.getAttribute('lang'), translate: h.getAttribute('translate'), cls: h.classList.contains('notranslate'),
               meta: !!document.querySelector('head meta[name="google"][content="notranslate"]'),
               title: document.title, n: els.length, allNo: els.every((e) => e.translate === false),
               bodyNo: document.body.translate === false };
    }).catch((e) => ({ error: String(e) }));
    const title = (dev ? 'DEV \u2014 ' : '') + TITLE[lang];
    check(`${where}: <html lang="${lang}" translate="no" class="notranslate">, the notranslate meta tag, title "${title}", all ${r.n} elements untranslatable`,
          r.lang === lang && r.translate === 'no' && r.cls && r.meta && r.title === title && r.allNo && r.bodyNo, JSON.stringify(r));
  }
  const cardText = (page) => page.evaluate(() => {
    const c = document.querySelector('.card') || document.querySelector('#jspsych-content') || document.body;
    return c.innerText;
  });
  const NEW = {
    imagine: { ja: 'この研究の一部では、現実感喪失を体験している人に周囲の風景がどのように見えているかを想像し、回答していただきます。',
               en: 'In one part of this study, you will be asked to imagine how the surroundings look to someone experiencing derealization, and to answer accordingly.' },
    reinstate: { ja: 'このパートでは、現実感喪失を体験している人に周囲の風景がどのように見えているかを想像してください。',
                 en: 'In this part, please imagine how the surroundings look to someone experiencing derealization.' },
    words: { ja: 'すべての言葉について、0（まったく当てはまらない）から6（非常によく当てはまる）で評価してください。正しい答えや期待される答えはありません。ご自身の印象のとおりにお答えください。',
             en: 'Please rate every word from 0 (not at all) to 6 (exactly). There are no right or expected answers; please answer according to your own impression.' },
  };
  const OLD = { ja: /と思うかを想像|まったく当てはまらない言葉もありますが/, en: /imagine how you think|Some words will not apply/ };

  try {
    // =======================================================================
    if (want('L1')) {
      for (const lang of (process.env.L1_LANGS || 'ja,en').split(',')) {
        // The test study code that is not the short SONA test's (that one
        // runs only on dev.html), and an individual test code.
        for (const [label, code, sona] of [['a test STUDY code (SONA)', C.test_control_study, 'LANG' + lang.toUpperCase()],
                                           ['an individual test code', C.test_participant_001, null]]) {
          console.log(`\nL1. index.html, ?lang=${lang}, ${label}`);
          svc.reset();
          const ctx = await context();
          const page = await open(ctx, `index.html?code=${code}&lang=${lang}${sona ? '&sona_id=' + sona : ''}`, {});
          const seen = {};
          await autopilot(page, { on: async (pg, s, isNew) => {
            if (!isNew) return null;
            const tag = `L1 ${lang} ${label}`;
            if (s.block === 'consent' && !seen.consent) { seen.consent = 1; await pageCheck(pg, lang, tag + ', consent screen'); }
            if (s.block === 'episode' && !seen.episode) {
              seen.episode = 1;
              await pageCheck(pg, lang, tag + ', an episode screen');
              await pg.reload();
              return 'skip';
            }
            if (s.block === 'resume' && !seen.resume) { seen.resume = 1; await pageCheck(pg, lang, tag + ', after the reload (resume screen)'); }
            if (s.block === 'pairs' && s.phase === 'main' && !s.is_catch && !seen.pairs) {
              seen.pairs = 1; await pageCheck(pg, lang, tag + ', an image trial');
            }
            return null;
          } });
          await pageCheck(page, lang, `L1 ${lang} ${label}, the end screen`);
          const up = savedUpload('responses');
          const rows = up.length ? parseCSV(up[up.length - 1].data) : [];
          check(`L1 ${lang} ${label}: every screen above was reached (consent, episode, resume, image trial, end)`,
                seen.consent && seen.episode && seen.resume && seen.pairs, JSON.stringify(seen));
          check(`L1 ${lang} ${label}: the uploaded file: language ${lang}, page_translated false and page_translated_ts empty (null) on every row, resumed once`,
                rows.length > 100 && rows.every((r) => r.language === lang && r.page_translated === 'false' && (r.page_translated_ts === '' || r.page_translated_ts === 'null')) &&
                rows[rows.length - 1].resume_count === '1',
                JSON.stringify(['language', 'page_translated', 'page_translated_ts', 'resume_count']
                  .map((k) => [k, [...new Set(rows.map((r) => r[k]))].slice(0, 5)])));
          check(`L1 ${lang} ${label}: no page errors`, !page.errors.length, page.errors.join('; '));
          await ctx.close();
        }
      }
    }

    // =======================================================================
    if (want('L2')) {
      for (const [lang, group] of [['ja', 'participant'], ['ja', 'control'], ['en', 'participant'], ['en', 'control']]) {
        console.log(`\nL2. dev.html, the short test link, ?lang=${lang}, ${group}`);
        svc.reset();
        const ctx = await context();
        // The short test link: an individual test code (both groups).
        const page = await open(ctx, `dev.html?code=${C['test_' + group + '_001']}&lang=${lang}&preset=short&n=3`, {});
        const seen = {}, texts = {};
        await autopilot(page, { on: async (pg, s, isNew) => {
          if (!isNew) return null;
          const tag = `L2 ${lang} ${group}`;
          if (s.block === 'consent' && !seen.consent) { seen.consent = 1; await pageCheck(pg, lang, tag + ', consent screen', true); }
          if (s.block === 'episode' && s.episode === 'expectation' && !texts.imagine) texts.imagine = await cardText(pg);
          if (s.block === 'reinstate' && s.episode === 'expectation' && !texts.reinstate) texts.reinstate = await cardText(pg);
          if (s.block === 'word_instructions' && !texts.words) texts.words = await cardText(pg);
          if (s.block === 'pairs' && s.phase === 'main' && !s.is_catch && !seen.pairs) { seen.pairs = 1; await pageCheck(pg, lang, tag + ', an image trial', true); }
          if (s.block === 'word_ratings' && !seen.ratings) {
            seen.ratings = 1;
            // All words but one answered: Next must not move on.
            await pg.evaluate(() => { const rows = [...document.querySelectorAll('.wr-row[data-word]')];
              rows.slice(1).forEach((row) => row.querySelector('input[type=radio]').click()); });
            await sleep(200);
            seen.disabled = await pg.evaluate(() => { const b = document.getElementById('wr-submit'); b.click(); return b.disabled; });
            await sleep(500);
            const st = await state(pg);
            seen.stillRating = seen.disabled === true && st && st.block === 'word_ratings';
          }
          return null;
        } });
        await pageCheck(page, lang, `L2 ${lang} ${group}, the end screen`, true);
        if (group === 'control') {
          check(`L2 ${lang} control: the "imagine" sentence exactly as given`, (texts.imagine || '').includes(NEW.imagine[lang]) && !OLD[lang].test(texts.imagine || ''), texts.imagine);
          check(`L2 ${lang} control: the reinstatement sentence exactly as given`, (texts.reinstate || '').includes(NEW.reinstate[lang]) && !OLD[lang].test(texts.reinstate || ''), texts.reinstate);
        }
        check(`L2 ${lang} ${group}: the word-rating instruction's last paragraph exactly as given, the old sentence gone`,
              (texts.words || '').includes(NEW.words[lang]) && !OLD[lang].test(texts.words || ''), texts.words);
        check(`L2 ${lang} ${group}: the rating screen still needs every word (one left out: Next stays disabled and a click does not move on)`, seen.stillRating === true, JSON.stringify(seen));
        check(`L2 ${lang} ${group}: no page errors`, !page.errors.length, page.errors.join('; '));
        await ctx.close();
      }
    }

    // =======================================================================
    if (want('S')) {
      for (const lang of ['ja', 'en']) {
        console.log(`\nS. Other screens, ?lang=${lang}`);
        const ctx = await context();
        let page = await open(ctx, `index.html?code=NOT_A_CODE&lang=${lang}`, {});
        await page.waitForSelector('.card');
        check(`S ${lang}: the invalid-link screen is shown`, /This link is not valid|このリンクは無効です/.test(await cardText(page)), await cardText(page));
        await pageCheck(page, lang, `S ${lang}, the invalid-link screen`);
        await page.close();

        page = await open(ctx, `index.html?code=${C.test_participant_001}&lang=${lang}`, {},
                          { route: (route, p) => (/design\.json$/.test(p) ? route.fulfill({ status: 404, body: '' }) : null) });
        await page.waitForSelector('.card');
        check(`S ${lang}: the error screen is shown`, (await cardText(page)).includes('dpdr.chain@gmail.com'), await cardText(page));
        await pageCheck(page, lang, `S ${lang}, the error screen`);
        await page.close();

        page = await open(ctx, `index.html?code=${C.test_participant_001}&lang=${lang}`, {});
        await page.setViewportSize({ width: 900, height: 560 });
        await autopilot(page, { timeoutMs: 120000, stopAt: (s) => s.block === 'screen_stop' });
        await sleep(400);
        check(`S ${lang}: the window-too-small stop screen is shown`, (await state(page) || {}).block === 'screen_stop', await cardText(page));
        await pageCheck(page, lang, `S ${lang}, the window-too-small screen`);
        await page.close();

        svc.reset();
        page = await open(ctx, `dev.html?group=participant&slot=1&pid=${SUPER}&lang=${lang}`, {});
        await customRun(page, { practice: false, n: 0, positions: [1] });
        await hold(page, { main: [1, 2, 3] });
        await autopilot(page, {});
        check(`S ${lang}: the technical stop screen is shown`, /研究を続けることができません|The study cannot continue/.test(await cardText(page)), await cardText(page));
        await pageCheck(page, lang, `S ${lang}, the technical stop screen`, true);
        check(`S ${lang}: no page errors`, !page.errors.length, page.errors.join('; '));
        await page.close();
        await ctx.close();
      }
    }

    // =======================================================================
    if (want('X')) {
      console.log('\nX. A translation forced anyway (index.html, ?lang=en)');
      svc.reset();
      const ctx = await context();
      const page = await open(ctx, `index.html?code=${C.test_participant_001}&lang=en`, {});
      const seen = {};
      await autopilot(page, { on: async (pg, s, isNew) => {
        if (!isNew) return null;
        if (s.block === 'consent' && !seen.forced) {
          seen.forced = 1;
          // As Chrome marks a page it translated (here into Japanese).
          await pg.evaluate(() => { document.documentElement.classList.add('translated-ltr'); document.documentElement.setAttribute('lang', 'ja'); });
          await sleep(200);
        }
        if (s.block === 'episode' && !seen.before) {
          seen.before = await pg.evaluate(() => jsPsych.data.get().values());
          await pg.reload();
          return 'skip';
        }
        if (s.block === 'resume' && !seen.resumed) { seen.resumed = 1; await pageCheck(pg, 'en', 'X, after the reload: the page marked again'); }
        if (s.block === 'episode' && seen.resumed && !seen.after) {
          seen.after = await pg.evaluate(() => jsPsych.data.get().values());
          return 'stop';
        }
        return null;
      } });
      const b = seen.before || [], a = seen.after || [];
      check('X: before the reload: page_translated true and page_translated_ts a time on every row',
            b.length > 3 && b.every((r) => r.page_translated === true && typeof r.page_translated_ts === 'number' && r.page_translated_ts > 0),
            JSON.stringify(b.slice(-1)[0] || {}).slice(0, 400));
      check('X: after the reload: still true on every row (also the new ones), the same time',
            a.length > b.length && a.every((r) => r.page_translated === true && r.page_translated_ts === b[0].page_translated_ts),
            JSON.stringify(a.slice(-1)[0] || {}).slice(0, 400));
      check('X: no page errors', !page.errors.length, page.errors.join('; '));
      await ctx.close();
    }

    // =======================================================================
    if (want('F')) {
      console.log('\nF. Fit at 1056 x 666 (the smallest accepted window)');
      for (const lang of ['ja', 'en']) {
        for (const group of ['control', 'participant']) {
          const ctx = await context();
          const page = await open(ctx, `dev.html?code=${C['test_' + group + '_001']}&lang=${lang}`, {});
          await page.waitForSelector('#dev-run-custom');
          await page.evaluate(() => {
            const on = { episodes: true, words: true };
            document.querySelectorAll('.dev-switches input').forEach((b) => {
              const k = b.getAttribute('data-block'), p = b.getAttribute('data-position');
              if (k) b.checked = !!on[k];
              if (b.getAttribute('data-calib')) b.checked = false;
              if (p) b.checked = true;
            });
            const up = document.getElementById('dev-upload'); if (up) up.checked = false;
          });
          await page.click('#dev-run-custom');
          await page.setViewportSize({ width: 1056, height: 666 });
          const measure = (pg) => pg.evaluate(() => {
            const card = document.querySelector('.card') || document.querySelector('#jspsych-content');
            const btn = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).pop();
            const r = card.getBoundingClientRect();
            return { vw: innerWidth, vh: innerHeight, docH: document.documentElement.scrollHeight, docW: document.documentElement.scrollWidth,
                     cardTop: Math.round(r.top), cardBottom: Math.round(r.bottom), btnBottom: btn ? Math.round(btn.getBoundingClientRect().bottom) : null,
                     text: card.innerText };
          });
          const done = {};
          await autopilot(page, { timeoutMs: 240000, on: async (pg, s, isNew) => {
            if (!isNew) return null;
            let what = null;
            if (s.block === 'episode' && s.episode === 'expectation' && !done.imagine) what = 'imagine';
            if (s.block === 'reinstate' && s.episode === 'expectation' && !done.reinstate) what = 'reinstate';
            if (s.block === 'word_instructions' && !done.words) what = 'words';
            if (what) {
              await sleep(150);
              const m = done[what] = await measure(pg);
              const fits = m.docH <= m.vh && m.docW <= m.vw && m.cardTop >= 0 && m.cardBottom <= m.vh && (m.btnBottom === null || m.btnBottom <= m.vh) &&
                           m.text.includes(NEW[what][lang]);
              check(`F ${lang} ${group}, the ${what === 'imagine' ? '"imagine" (episode) screen' : what === 'reinstate' ? 'reinstatement screen' : 'word-rating instruction screen'}: ` +
                    `fits 1056 x 666 without scrolling (card ${m.cardTop} to ${m.cardBottom} px, button bottom ${m.btnBottom} px, page ${m.docW} x ${m.docH})`,
                    fits, JSON.stringify(m).slice(0, 600));
            }
            if (s.block === 'word_ratings') return 'stop';
            return null;
          } });
          check(`F ${lang} ${group}: the screens were reached`, group === 'control' ? !!(done.imagine && done.reinstate && done.words) : !!done.words, JSON.stringify(Object.keys(done)));
          await ctx.close();
        }
      }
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
