#!/usr/bin/env python3
"""Build the participant links from the private link-code table.

Reads <private-dir>/link_codes_private.csv (made by make_link_codes.py) and
writes the links, one per row, to a PRIVATE file in the same folder:

  links_private.csv                     all rows
  links_private_<phase>_<group>_<lang>.csv   with filters and/or --lang
                                        (only the parts given, e.g.
                                        links_private_pilot_ja.csv)

with the columns link_id, phase, group, slot, pid, tester, link. A link is

  <base-url>?code=<code>             or, with --lang,
  <base-url>?code=<code>&lang=ja

Individual codes only: the study codes (one per SONA study) are left out
here and written with --sona.

SONA LINKS (--sona): the study-code links to paste into SONA's Study URL
field, one per SONA study (SETUP.md, "Recruiting through SONA"):

  <base-url>?code=<study code>&sona_id=%SURVEY_CODE%&lang=ja

%SURVEY_CODE% is left as it is: SONA replaces it with each participant's
survey code. By default the four pilot and main studies; --phase test
writes the two test study links (for a SONA test study), --phase pilot or
main one phase, --group one group. Written to
links_private_sona[_<phase>][_<group>][_<lang>].csv.

THE SHORT SONA TEST LINK (--sona --dev-short N): the ONE link of the study
code named by sona.short_test_link_id in config.js (test_participant_study),
for a SONA TEST study's Study URL field (SETUP.md, "The short SONA test"):

  <base-url>dev.html?code=<that code>&sona_id=%SURVEY_CODE%&lang=ja&preset=short&n=N

written to links_private_sona_<phase>_<group>[_<lang>]_short<N>.csv (e.g.
links_private_sona_test_participant_ja_short41.csv). Any other code is
refused (--phase or --group naming another one, or the setting empty).

SHORT TEST LINKS (--dev-short N): for test codes only, links to the short
test session on dev.html (SETUP.md, "Short test links"):

  <base-url>dev.html?code=<code>&lang=ja&preset=short&n=N

written to links_private_test[_<group>][_<lang>]_short<N>.csv. --dev-short
selects the test rows by itself and refuses --phase pilot or main.

Never commit these files: they hold the codes. The same safety rules as
make_link_codes.py apply (this script reuses its reading and checks): the
private folder must be outside this repository; links are printed only
with --show; tables saved by Excel or Numbers are read.

Usage (Python 3.8+, standard library only):

  python3 tools/make_links.py --private-dir DIR --base-url URL
          [--lang ja|en] [--phase test|pilot|main] [--group participant|control]
          [--public-file FILE] [--dev-short N] [--sona] [--show]

--public-file: before writing, check that every selected code opens its
entry in that public file with the same link_id, phase, group and slot.
See SETUP.md, "Link codes".
"""

import argparse
import csv
import importlib.util
import io
import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True        # leave no __pycache__ in tools/
HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location('make_link_codes', str(HERE / 'make_link_codes.py'))
mlc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mlc)

OUT_COLUMNS = ['link_id', 'phase', 'group', 'slot', 'pid', 'tester', 'link']
LANGS = ('ja', 'en')


def out_name(phase, group, lang, dev_short=None, sona=False):
    parts = [x for x in (phase, group, lang) if x]
    if dev_short:
        parts.append('short%d' % dev_short)
    return 'links_private' + ('_sona' if sona else '') + ''.join('_' + x for x in parts) + '.csv'


def _base(base):
    if '?' in base or '#' in base:
        raise mlc.Problem('--base-url must not contain "?" or "#": %s' % base)
    if not (base.startswith('https://') or base.startswith('http://')):
        raise mlc.Problem('--base-url must start with https:// (or http:// for a local test): %s' % base)
    if not (base.endswith('/') or base.endswith('.html')):
        base += '/'
    return base


def make_link(base, code, lang):
    return _base(base) + '?code=' + code + (('&lang=' + lang) if lang else '')


SONA_PLACEHOLDER = '%SURVEY_CODE%'


def make_sona_link(base, code, lang):
    """A SONA study link: SONA replaces %SURVEY_CODE% with the participant's
    survey code, which the experiment reads as sona_id."""
    return (_base(base) + '?code=' + code + '&sona_id=' + SONA_PLACEHOLDER +
            (('&lang=' + lang) if lang else ''))


def make_dev_short_link(base, code, lang, n):
    """The short test session on dev.html: the site folder + dev.html (a
    base ending in a page, e.g. index.html, has that page replaced)."""
    base = _base(base)
    if base.endswith('.html'):
        base = base[:base.rfind('/') + 1]
    return (base + 'dev.html?code=' + code + (('&lang=' + lang) if lang else '') +
            '&preset=short&n=%d' % n)


def make_sona_short_link(base, code, lang, n):
    """The short SONA test: dev.html, the study code, sona_id for SONA to
    fill in, then the short preset."""
    base = _base(base)
    if base.endswith('.html'):
        base = base[:base.rfind('/') + 1]
    return (base + 'dev.html?code=' + code + '&sona_id=' + SONA_PLACEHOLDER +
            (('&lang=' + lang) if lang else '') + '&preset=short&n=%d' % n)


def short_test_link_id(config_file=None):
    """sona.short_test_link_id from config.js ('' when empty or absent)."""
    path = Path(config_file) if config_file else mlc.repo_root() / 'config.js'
    text = path.read_text(encoding='utf-8')
    m = re.search(r"^\s*short_test_link_id\s*:\s*'([^']*)'", text, re.M)
    return m.group(1) if m else ''


def check_public(rows, public_file):
    """Problems for the selected rows against a public file (as in
    make_link_codes.py --verify, for these rows)."""
    problems = []
    try:
        pub = json.loads(Path(public_file).read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        return ['public file %s could not be read (%s)' % (public_file, e)]
    if pub.get('format') != mlc.FORMAT:
        problems.append('public file: "format" is not %r' % mlc.FORMAT)
    codes = pub.get('codes')
    if not isinstance(codes, dict):
        return problems + ['public file: no "codes" object']
    for r in rows:
        k = mlc.lookup_key(r['code'])
        if k not in codes:
            problems.append('%s: its code has no entry in the public file' % r['link_id'])
            continue
        try:
            d = mlc.decrypt_entry(r['code'], codes[k])
        except mlc.Problem as e:
            problems.append('%s: its public entry %s' % (r['link_id'], e))
            continue
        if (d['link_id'], d['phase'], d['group'], d['slot']) != (r['link_id'], r['phase'], r['group'], r['_slot']):
            problems.append('%s: its public entry says %s' % (r['link_id'], d['link_id']))
    return problems


def main(argv=None):
    ap = argparse.ArgumentParser(description='Build the participant links from the private '
                                             'link-code table (see SETUP.md, "Link codes").')
    ap.add_argument('--private-dir', required=True,
                    help='the folder with link_codes_private.csv (outside this repository)')
    ap.add_argument('--base-url', required=True,
                    help='the experiment address, e.g. https://dpdrchain.github.io/dr_experiment/')
    ap.add_argument('--lang', choices=LANGS, help='add &lang= to every link')
    ap.add_argument('--phase', choices=mlc.PHASES, help='only this phase')
    ap.add_argument('--group', choices=mlc.GROUPS, help='only this group')
    ap.add_argument('--public-file', help='check every selected code against this public file first')
    ap.add_argument('--dev-short', type=int, metavar='N',
                    help='short test links on dev.html (test codes only), N main trials '
                         'per block (1 to 200; 41 shows the first break)')
    ap.add_argument('--sona', action='store_true',
                    help='the SONA study links (study codes, with sona_id=%%SURVEY_CODE%%): '
                         'pilot and main by default, --phase test for the test study links; '
                         'with --dev-short N, the one short SONA test link '
                         '(sona.short_test_link_id in config.js)')
    ap.add_argument('--show', action='store_true', help='print the links')
    args = ap.parse_args(argv)
    sona_short = args.sona and args.dev_short is not None
    if args.dev_short is not None:
        if not 1 <= args.dev_short <= 200:
            ap.error('--dev-short N: N must be from 1 to 200 (main trials per block)')
        if args.phase and args.phase != 'test':
            ap.error('--dev-short is for test codes only: it refuses --phase %s' % args.phase)
        args.phase = 'test'
    try:
        private_dir = Path(args.private_dir).expanduser().resolve()
        root = mlc.repo_root()
        if mlc.inside(private_dir, root):
            raise mlc.Problem('Refusing: --private-dir %s is inside this repository (%s). The '
                              'links hold the codes and must never be where they could be '
                              'committed.' % (private_dir, root))
        table = private_dir / mlc.PRIVATE_NAME
        if not table.exists():
            raise mlc.Problem('%s not found. Make the codes first with make_link_codes.py.' % table)
        _, rows = mlc.read_private(table)
        problems = []
        mlc.check_table(rows, problems)
        if problems:
            raise mlc.Problem('The private table has problems; no links written:\n  ' +
                              '\n  '.join(problems) + '\nRun make_link_codes.py --verify.')
        if sona_short:
            sid = short_test_link_id()
            if not sid:
                raise mlc.Problem('--sona --dev-short: sona.short_test_link_id in config.js is '
                                  'empty, so no code may run the short SONA test.')
            sel = [r for r in rows if mlc.is_study(r) and r['link_id'] == sid]
            if not sel:
                raise mlc.Problem('--sona --dev-short: no study code %s in the private table. '
                                  'Make the study codes first: make_link_codes.py --extend '
                                  '--study.' % sid)
            r = sel[0]
            if args.group and args.group != r['group']:
                raise mlc.Problem('--sona --dev-short writes only %s (sona.short_test_link_id '
                                  'in config.js); it refuses any other code (--group %s).'
                                  % (sid, args.group))
            args.phase, args.group = r['phase'], r['group']
        elif args.sona:
            phases = [args.phase] if args.phase else ['pilot', 'main']
            sel = [r for r in rows if mlc.is_study(r) and r['phase'] in phases
                   and (not args.group or r['group'] == args.group)]
            want = [(p, g) for p in phases for g in mlc.GROUPS if not args.group or g == args.group]
            have = {(r['phase'], r['group']) for r in sel}
            missing = [mlc.link_id(p, g, None) for p, g in want if (p, g) not in have]
            if missing:
                raise mlc.Problem('No study code for %s. Make the study codes first: '
                                  'make_link_codes.py --extend --study.' % ', '.join(missing))
            sel.sort(key=lambda r: (mlc.PHASES.index(r['phase']), mlc.GROUPS.index(r['group'])))
        else:
            sel = [r for r in rows if not mlc.is_study(r)
                   and (not args.phase or r['phase'] == args.phase)
                   and (not args.group or r['group'] == args.group)]
        if not sel:
            raise mlc.Problem('No rows match --phase %s --group %s.' % (args.phase or '(any)',
                                                                        args.group or '(any)'))
        if sona_short:
            links = [make_sona_short_link(args.base_url, r['code'], args.lang, args.dev_short)
                     for r in sel]
        elif args.sona:
            links = [make_sona_link(args.base_url, r['code'], args.lang) for r in sel]
        elif args.dev_short is not None:
            links = [make_dev_short_link(args.base_url, r['code'], args.lang, args.dev_short)
                     for r in sel]
        else:
            links = [make_link(args.base_url, r['code'], args.lang) for r in sel]
        if args.public_file:
            pf = Path(args.public_file).expanduser().resolve()
            problems = check_public(sel, pf)
            if problems:
                raise mlc.Problem('Not writing: the codes do not all open in %s:\n  ' % pf +
                                  '\n  '.join(problems))
        buf = io.StringIO(newline='')
        w = csv.writer(buf, lineterminator='\r\n')
        w.writerow(OUT_COLUMNS)
        for r, link in zip(sel, links):
            w.writerow([r['link_id'], r['phase'], r['group'],
                        '' if r['_slot'] is None else r['_slot'],
                        r.get('pid', ''), r.get('tester', ''), link])
        out = private_dir / out_name(args.phase, args.group, args.lang, args.dev_short, args.sona)
        mlc.atomic_write(out, b'\xef\xbb\xbf' + buf.getvalue().encode('utf-8'), 0o600)
        counts = {}
        for r in sel:
            counts[(r['phase'], r['group'])] = counts.get((r['phase'], r['group']), 0) + 1
        print('Wrote %d %slinks to %s' % (len(sel), 'short SONA test ' if sona_short else
                                          'SONA study ' if args.sona else '', out))
        print('  ' + ', '.join('%s %s %d' % (p, g, n) for (p, g), n in sorted(
            counts.items(), key=lambda x: (mlc.PHASES.index(x[0][0]), mlc.GROUPS.index(x[0][1])))))
        if args.public_file:
            print('Every link\'s code opens its entry in %s.' % pf)
        if args.show:
            print('')
            for r, link in zip(sel, links):
                print('%-26s %s' % (r['link_id'], link))
        return 0
    except mlc.Problem as e:
        print('ERROR: %s' % e, file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
