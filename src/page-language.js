/* =========================================================================
 * page-language.js: the page's language, no browser translation, and a
 * record of a translation that happened anyway.
 *
 * WHY. A browser that offers to translate pages decides from <html lang>.
 * With lang="en" on a Japanese session, Chrome took the Japanese text for
 * English and machine-translated it back into garbled Japanese. The
 * participant must see exactly our text, in both languages.
 *
 * WHAT IT DOES. Loaded in <head> straight after loader.js, before anything
 * is shown (index.html and dev.html):
 *   - <html lang> := the session's language (Loader.language(): ?lang=, or
 *     CONFIG.language). The static lang in the HTML files is the configured
 *     default (tools/check_package.js checks it), so the attribute is right
 *     from the first byte; a reload sets it again from the same link;
 *   - <html translate="no" class="notranslate"> (also written in the HTML
 *     files; set again here in case one is lost) and, in the HTML files,
 *     <meta name="google" content="notranslate">. Every screen (jsPsych's
 *     containers, the overlays, the end screen) is inside <html>, so it is
 *     covered;
 *   - the browser tab's title in the session's language (TEXT.page_title;
 *     dev.html keeps its "DEV" prefix).
 *
 * A TRANSLATION ANYWAY. A participant can still force a translation by
 * hand. Chrome then adds the class translated-ltr (or translated-rtl) to
 * <html> and changes its lang. A MutationObserver watches for either and
 * records it on every row (Record.stampSessionStart and here):
 *   page_translated     true once seen (it stays true), else false
 *   page_translated_ts  when first seen (the session clock), else null
 * Browsers that translate without changing <html> (Safari, for one, may
 * not) cannot be detected this way.
 *
 *   PageLanguage.language()      'ja' | 'en', as set on <html>
 *   PageLanguage.translated()    { page_translated, page_translated_ts }
 *   PageLanguage.attach(jsPsych) from now on, a translation is also written
 *                                to the rows (jsPsych.data.addProperties)
 *   PageLanguage.state/restore   for Progress (kept across a reload)
 * ========================================================================= */

var PageLanguage = (function () {

  var _lang = null;
  var _translated = false;
  var _translatedAt = null;       // performance.now() when first seen
  var _restoredTs = null;         // page_translated_ts from before a reload
  var _jsPsych = null;

  function _apply() {
    var html = document.documentElement;
    _lang = Loader.language();
    html.setAttribute('lang', _lang);
    html.setAttribute('translate', 'no');
    if (!html.classList.contains('notranslate')) html.classList.add('notranslate');
    // The tab title: the English title in the HTML file replaced by the
    // session language's (dev.html keeps its prefix).
    try {
      var T = Loader.text();
      if (T && T.page_title && typeof TEXT_EN !== 'undefined' && TEXT_EN.page_title &&
          document.title.indexOf(TEXT_EN.page_title) !== -1) {
        document.title = document.title.replace(TEXT_EN.page_title, T.page_title);
      }
    } catch (e) { /* the title is not essential */ }
  }

  function _signs() {
    var html = document.documentElement;
    return /\btranslated-(ltr|rtl)\b/.test(html.className || '') ||
           (html.getAttribute('lang') || '') !== _lang;
  }

  function translated() {
    var ts = null;
    if (_restoredTs !== null) ts = _restoredTs;
    else if (_translatedAt !== null && typeof Record !== 'undefined') ts = Record.sessionTs(_translatedAt);
    return { page_translated: _translated, page_translated_ts: _translated ? ts : null };
  }

  function _seen() {
    if (_translated) return;
    _translated = true;
    _translatedAt = performance.now();
    if (typeof console !== 'undefined') {
      console.warn('[PageLanguage] the page was translated by the browser (class "' +
                   document.documentElement.className + '", lang "' +
                   document.documentElement.getAttribute('lang') + '").');
    }
    if (_jsPsych) {
      try { _jsPsych.data.addProperties(translated()); } catch (e) { /* not yet running */ }
    }
  }

  function _watch() {
    if (typeof MutationObserver === 'undefined') return;
    new MutationObserver(function () { if (_signs()) _seen(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'lang'] });
  }

  function attach(jsPsych) {
    _jsPsych = jsPsych;
    if (_translated) jsPsych.data.addProperties(translated());
  }

  // Progress: a translation seen before a reload stays recorded.
  function state() { var t = translated(); return { t: t.page_translated, ts: t.page_translated_ts }; }
  function restore(s) {
    if (s && s.t) { _translated = true; _restoredTs = (typeof s.ts === 'number') ? s.ts : null; }
  }

  _apply();
  _watch();

  return {
    language:   function () { return _lang; },
    translated: translated,
    attach:     attach,
    state:      state,
    restore:    restore,
  };
})();
