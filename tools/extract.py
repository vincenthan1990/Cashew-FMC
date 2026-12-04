#!/usr/bin/env python3
"""Split tools/_original.html into src/template.html + src/content.json.

Two things happen here.

1. REPEATED BLOCKS become partials. The source repeats the 12-item service list
   on two pages, the subsidy strip on three and the nav in the header and footer
   — 49 slots of copy that would otherwise have to be edited in several places.
   Each becomes one list in content.json and a {{>name}} token in the template,
   which build.mjs expands. Identical copies are asserted identical first.

2. EVERYTHING ELSE becomes a content slot: {en, zh?} in content.json, with the
   element's innerHTML replaced by {{key}} and its data-zh by {{@key}}, so the
   build needs two string substitutions and no HTML parser.

Run: python3 tools/extract.py
"""
import json, os, re, sys
from collections import OrderedDict
from bs4 import BeautifulSoup

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, 'tools', '_original.html')

SELECTORS = [
    '[data-zh]',
    '.utility > span', '.schemes > span',
    '.stat-n', '.stat-l', '.step-n', '.step-t', '.step-b',
    '.brand-name', '.brand-sub', '.kicker',
    '.list .n', '.list .t', '.marks li',
    '.langswitch button',
]

# Keys the generic namer gets wrong or ugly.
RENAME = {
    'utility.span-1': 'utility.address',
    'utility.span-2': 'utility.hours',
    'header.link-contact': 'header.cta',
    'chrome.span': 'totop.label',
    'footer.span': 'footer.copyright',
}


def inner_html(el):
    return ''.join(str(c) for c in el.contents)


def pair(el):
    """{en, zh} for one element.

    zh is null when the source deliberately left the string untranslated ("EN",
    "01", "Cashew"). That is different from the key being absent, which means
    somebody added a string and forgot the Chinese — the build warns about that
    one and stays quiet about this one.
    """
    en = inner_html(el)
    zh = el.get('data-zh')
    return OrderedDict([('en', en), ('zh', zh if (zh is not None and zh != en) else None)])


def lift(blocks, name, extract):
    """Assert every copy of a repeated block is identical, return its data once."""
    datas = [extract(b) for b in blocks]
    for i, d in enumerate(datas[1:], 1):
        if d != datas[0]:
            sys.exit("%s copy %d differs from copy 1 — cannot share it as a partial.\n%r\n%r"
                     % (name, i + 1, datas[0], d))
    for b in blocks:
        b.replace_with('\x01%s\x01' % name)
    return datas[0]


def main():
    soup = BeautifulSoup(open(SRC, encoding='utf-8').read(), 'html.parser')
    lists = OrderedDict()

    # --- 1. repeated blocks -> partials -----------------------------------
    service_uls = soup.select('ul.list')
    lists['services'] = lift(
        service_uls, 'services',
        lambda ul: [OrderedDict([('n', li.select_one('.n').get_text()),
                                 ('item', pair(li.select_one('.t')))])
                    for li in ul.select('li')])
    print("services list   : %d items, shared across %d places" % (len(lists['services']), len(service_uls)))

    scheme_divs = soup.select('div.schemes')
    lists['schemes'] = lift(scheme_divs, 'schemes',
                            lambda d: [pair(s) for s in d.select('span')])
    print("schemes strip   : %d items, shared across %d places" % (len(lists['schemes']), len(scheme_divs)))

    # The header nav is <nav class="nav">; the footer's is a bare <nav> styled by
    # ".footer nav". They must stay different elements, but they carry the same
    # links — so: two partials, one shared list.
    head_navs = soup.select('nav.nav')
    foot_navs = soup.select('footer.footer nav')
    read_nav = lambda n: [OrderedDict([('href', a['href']), ('label', pair(a))])
                          for a in n.select('a')]
    head_data = lift(head_navs, 'nav', read_nav)
    foot_data = lift(foot_navs, 'footer-nav', read_nav)
    if head_data != foot_data:
        sys.exit("header and footer navigation differ — they cannot share one list.")
    lists['nav'] = head_data
    print("navigation      : %d items, shared across %d places"
          % (len(lists['nav']), len(head_navs) + len(foot_navs)))

    # --- 2. everything else -> slots --------------------------------------
    matched, seen = [], set()
    for sel in SELECTORS:
        for el in soup.select(sel):
            if id(el) not in seen:
                seen.add(id(el))
                matched.append(el)
    order = {id(el): i for i, el in enumerate(soup.find_all(True))}
    matched.sort(key=lambda e: order[id(e)])

    ids = set(id(e) for e in matched)
    for el in matched:
        for d in el.find_all(True):
            if id(d) in ids:
                sys.exit("nested slots: <%s class=%r> contains <%s class=%r>"
                         % (el.name, el.get('class'), d.name, d.get('class')))

    def scope_of(el):
        for p in el.parents:
            if p.name == 'main' and p.get('id'):
                return p['id']
            if p.name == 'footer':
                return 'footer'
            if p.name == 'header':
                return 'header'
            cls = p.get('class') or []
            if 'utility' in cls:
                return 'utility'
            if 'band' in cls:
                return 'band'
        return 'chrome'

    def role_of(el):
        cls = el.get('class') or []
        if el.name == 'a' and (el.get('href') or '').startswith('#'):
            return 'link-' + el['href'][1:]
        if el.name == 'button' and el.get('data-lang'):
            return 'lang-' + el['data-lang']
        if cls:
            return re.sub(r'[^a-z0-9-]', '-', cls[0].lower())
        return el.name

    bases = [('%s.%s' % (scope_of(e), role_of(e))) for e in matched]
    counts = {}
    for b in bases:
        counts[b] = counts.get(b, 0) + 1
    used, entries = {}, OrderedDict()
    for el, base in zip(matched, bases):
        if counts[base] == 1:
            key = base
        else:
            used[base] = used.get(base, 0) + 1
            key = '%s-%d' % (base, used[base])
        key = RENAME.get(key, key)
        entries[key] = pair(el)
        if 'data-zh' in el.attrs:
            del el['data-zh']
        el['data-zh'] = '{{@%s}}' % key
        el.clear()
        el.append('\x00%s\x00' % key)

    # --- 3. serialise ------------------------------------------------------
    html = str(soup)
    html = re.sub(r'\x00([^\x00]+)\x00', lambda m: '{{%s}}' % m.group(1), html)
    html = re.sub(r'\s*data-zh="\{\{@([^"}]+)\}\}"', lambda m: '{{@%s}}' % m.group(1), html)
    html = re.sub(r'\x01([^\x01]+)\x01', lambda m: '{{>%s}}' % m.group(1), html)
    # bs4 self-closes void elements; the source wrote them bare.
    html = html.replace('<br/>', '<br>').replace('<wbr/>', '<wbr>')

    # Scalars that live in <head> or on attributes, so nothing is stranded in the
    # template. {{$dotted.path}} is looked up in content.json by build.mjs.
    html = re.sub(r'<html lang="[^"]*">', '<html lang="{{$site.lang}}">', html, count=1)
    html = re.sub(r'<title>[^<]*</title>', '<title>{{$site.title}}</title>', html, count=1)
    html = re.sub(r'<meta\b[^>]*\bname="description"[^>]*>',
                  lambda m: re.sub(r'(content=")[^"]*(")',
                                   lambda a: a.group(1) + '{{$site.description}}' + a.group(2),
                                   m.group(0)),
                  html, count=1)
    if '{{$site.description}}' not in html:
        sys.exit("meta description not tokenised")
    # bs4 serialises attributes alphabetically, so match the tag then its parts.
    def tokenise_main(m):
        tag = m.group(0)
        pid = re.search(r'id="([a-z]+)"', tag)
        if not pid:
            return tag
        return re.sub(r'(data-title=")[^"]*(")',
                      lambda a: '%s{{$pages.%s.title}}%s' % (a.group(1), pid.group(1), a.group(2)),
                      tag)
    html = re.sub(r'<main\b[^>]*>', tokenise_main, html)
    stranded = re.findall(r'data-title="(?!\{\{)[^"]*"', html)
    if stranded:
        sys.exit("data-title not tokenised: %r" % stranded)

    open(os.path.join(BASE, 'src', 'template.html'), 'w', encoding='utf-8').write(html)

    def unclose(d):
        for k in ('en', 'zh'):
            if isinstance(d.get(k), str):
                d[k] = d[k].replace('<br/>', '<br>').replace('<wbr/>', '<wbr>')

    for v in entries.values():
        unclose(v)
    for row in lists['services']:
        unclose(row['item'])
    for s in lists['schemes']:
        unclose(s)
    for l in lists['nav']:
        unclose(l['label'])

    doc = OrderedDict()
    doc['_README'] = ("Every string on the site. 'en' is the English; 'zh' is the Chinese shown "
                      "when a visitor picks 中文. Set zh to null when a string is meant to read the same "
                      "in both languages; LEAVING THE KEY OUT is treated as a forgotten translation "
                      "and the build warns. Either may contain inline HTML such as <br>. 'lists' holds copy "
                      "that appears in more than one place — edit it once here and the build "
                      "writes it everywhere. Keys are referenced by src/template.html, so "
                      "renaming one fails the build on purpose.")
    doc['site'] = OrderedDict([
        ('lang', 'en'),
        ('title', 'Cashew Family Medicine Clinic'),
        ('titleSuffix', ' — Cashew Family Medicine Clinic'),
        ('description', 'Cashew Family Medicine Clinic at Teck Whye — whole-person family '
                        'medicine for every age, opening January 2027.'),
    ])
    doc['pages'] = OrderedDict(
        (m['id'], {'title': m.get('data-title', '')}) for m in soup.select('main.page'))
    doc['lists'] = lists
    doc['strings'] = entries

    with open(os.path.join(BASE, 'src', 'content.json'), 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write('\n')

    listed = len(lists['services']) + len(lists['schemes']) + len(lists['nav'])
    tr = sum(1 for v in entries.values() if 'zh' in v)
    print("\nslots           : %d (%d with Chinese, %d English-only)" % (len(entries), tr, len(entries) - tr))
    print("shared list rows: %d" % listed)
    print("pages           : %s" % ', '.join(doc['pages']))
    print("template.html   : %d bytes" % len(html))
    print("content.json    : %d strings total" % (len(entries) + listed))


if __name__ == '__main__':
    main()
