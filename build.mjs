#!/usr/bin/env node
/**
 * Cashew FMC — site build.
 *
 *   src/template.html  structure, with {{tokens}} where copy goes
 *   src/content.json   every string, EN and ZH
 *   src/styles.css     the stylesheet (no :root — see below)
 *   src/tokens.json    the design system's tokens; CSS custom properties are
 *                      generated from this, so site and system cannot drift
 *   assets/            real image files
 *        ->  dist/index.html, dist/CNAME, dist/assets/
 *
 * Deliberately dependency-free: `node build.mjs` works on a clean checkout with
 * no npm install, which keeps the GitHub Action fast and keeps a clinic website
 * off the dependency treadmill.
 *
 * Usage:  node build.mjs [--strict] [--out dir]
 *   --strict  treat warnings (missing Chinese, unused strings) as errors.
 *             The pull-request check runs with it; local builds don't.
 */
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'src');
const args = process.argv.slice(2);
const STRICT = args.includes('--strict');
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(ROOT, 'dist');

const problems = [];
const warnings = [];
const fail = (m) => problems.push(m);
const warn = (m) => (STRICT ? problems : warnings).push(m);

const read = (p) => readFileSync(join(SRC, p), 'utf8');
const content = JSON.parse(read('content.json'));
const tokens = JSON.parse(read('tokens.json'));
let template = read('template.html');
const styles = read('styles.css');

/* ---------- 1. CSS custom properties, generated from the design system ---- */

function cssVars() {
  const lines = [];
  const push = (name, value) => lines.push(`  --${name}: ${value};`);
  const theme = tokens.color.themes[0].id;
  const valueOf = (t) => {
    let v = typeof t.value === 'string' ? t.value : (t.value[theme] ?? Object.values(t.value)[0]);
    return String(v).replace(/^\{(.+)\}$/, 'var(--$1)');   // {alias} -> var(--alias)
  };

  lines.push('  /* colour */');
  for (const t of tokens.color.tokens) push(t.name, valueOf(t));

  for (const [family, label] of [['spacing', 'spacing'], ['radius', 'radius'],
                                 ['borderWidth', 'border width'], ['shadow', 'shadow']]) {
    if (!tokens[family]?.tokens?.length) continue;
    lines.push(`  /* ${label} */`);
    for (const t of tokens[family].tokens) push(t.name, valueOf(t));
  }

  lines.push('  /* type */');
  for (const [k, v] of Object.entries(tokens.type.families || {})) push(`font-${k}`, v);

  return `/* Generated from src/tokens.json by build.mjs — do not edit. */\n:root {\n${lines.join('\n')}\n}\n`;
}

/* ---------- 2. partials --------------------------------------------------- */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
// A string becomes `data-zh="…"` only when a Chinese version exists.
const zhAttr = (o) => (o && o.zh != null ? ` data-zh="${esc(o.zh)}"` : '');

const partials = {
  services: () =>
    '<ul class="list">\n' +
    content.lists.services.map(r =>
      `      <li><span class="n">${r.n}</span><span class="t"${zhAttr(r.item)}>${r.item.en}</span></li>`
    ).join('\n') + '\n    </ul>',

  schemes: () =>
    '<div class="schemes">\n    ' +
    content.lists.schemes.map(s => `<span${zhAttr(s)}>${s.en}</span>`).join('') +
    '\n  </div>',

  nav: () =>
    '<nav class="nav">\n' +
    content.lists.nav.map(l =>
      `      <a href="${esc(l.href)}"${zhAttr(l.label)}>${l.label.en}</a>`
    ).join('\n') + '\n    </nav>',

  'footer-nav': () =>
    '<nav>\n' +
    content.lists.nav.map(l =>
      `      <a href="${esc(l.href)}"${zhAttr(l.label)}>${l.label.en}</a>`
    ).join('\n') + '\n    </nav>',
};

template = template.replace(/\{\{>([a-z-]+)\}\}/g, (_, name) => {
  if (!partials[name]) { fail(`template uses unknown partial {{>${name}}}`); return ''; }
  return partials[name]();
});

/* ---------- 3. scalars and slots ----------------------------------------- */

const dig = (path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), content);

template = template.replace(/\{\{\$([a-zA-Z0-9._-]+)\}\}/g, (_, path) => {
  const v = dig(path);
  if (v == null) { fail(`template references {{$${path}}}, which content.json does not define`); return ''; }
  return esc(v);
});

const used = new Set();
template = template.replace(/\{\{@([a-zA-Z0-9._-]+)\}\}/g, (_, key) => {
  const s = content.strings[key];
  if (!s) { fail(`template references {{@${key}}}, which content.json does not define`); return ''; }
  return zhAttr(s);
});
template = template.replace(/\{\{([a-zA-Z0-9._-]+)\}\}/g, (_, key) => {
  const s = content.strings[key];
  if (!s) { fail(`template references {{${key}}}, which content.json does not define`); return ''; }
  used.add(key);
  if (s.en == null || s.en === '') fail(`"${key}" has no English text`);
  return s.en;
});

/* ---------- 4. stylesheet ------------------------------------------------- */

if (!template.includes('<!--@@STYLES@@-->')) fail('template.html has lost its <!--@@STYLES@@--> marker');
template = template.replace('<!--@@STYLES@@-->', `<style>\n${cssVars()}\n${styles}</style>`);

/* ---------- 5. checks ----------------------------------------------------- */

const leftover = template.match(/\{\{[^}]*\}\}/g);
if (leftover) fail(`unexpanded tokens left in the output: ${[...new Set(leftover)].join(', ')}`);

for (const key of Object.keys(content.strings)) {
  if (!used.has(key)) warn(`"${key}" is in content.json but no longer used by the template`);
}

// `"zh": null` means "deliberately the same in both languages" and is fine.
// A MISSING zh key means someone added a string and forgot the Chinese.
const forgot = (o) => o && !('zh' in o);
const missingZh = Object.entries(content.strings).filter(([, v]) => forgot(v)).map(([k]) => k)
  .concat(content.lists.services.filter(r => forgot(r.item)).map(r => `services[${r.n}]`))
  .concat(content.lists.schemes.filter(s => forgot(s)).map((s) => `schemes["${s.en}"]`))
  .concat(content.lists.nav.filter(l => forgot(l.label)).map(l => `nav["${l.href}"]`));
if (missingZh.length) {
  warn(`${missingZh.length} string(s) have no "zh" key, so 中文 visitors see English. `
       + `Add a translation, or "zh": null if it is meant to be identical: `
       + missingZh.slice(0, 8).join(', ') + (missingZh.length > 8 ? ', …' : ''));
}

// Every in-page link must point at a real page, or the nav silently dead-ends.
const pageIds = new Set([...template.matchAll(/<main\b[^>]*\bid="([^"]+)"/g)].map(m => m[1]));
pageIds.add('top'); pageIds.add('home');
for (const m of template.matchAll(/href="#([^"]+)"/g)) {
  if (!pageIds.has(m[1])) fail(`link to #${m[1]}, which is not a page on this site`);
}

for (const m of template.matchAll(/src="(assets\/[^"]+)"/g)) {
  if (!existsSync(join(ROOT, m[1]))) fail(`markup references ${m[1]}, which does not exist`);
}

/* ---------- 6. emit ------------------------------------------------------- */

if (problems.length) {
  console.error('\nBuild failed:\n' + problems.map(p => '  ✗ ' + p).join('\n') + '\n');
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'index.html'), template);
cpSync(join(ROOT, 'assets'), join(OUT, 'assets'), { recursive: true });
if (existsSync(join(ROOT, 'CNAME'))) cpSync(join(ROOT, 'CNAME'), join(OUT, 'CNAME'));

for (const w of warnings) console.warn('  ! ' + w);
const kb = (n) => (n / 1024).toFixed(1) + ' KB';
console.log(`\nBuilt ${join(OUT, 'index.html')}`);
console.log(`  page      ${kb(Buffer.byteLength(template))}  (was 3321.7 KB inline)`);
console.log(`  strings   ${used.size} slots + ${content.lists.services.length
  + content.lists.schemes.length + content.lists.nav.length} shared rows`);
console.log(`  pages     ${Object.keys(content.pages).join(', ')}`);
if (warnings.length) console.log(`  warnings  ${warnings.length}`);
