#!/usr/bin/env node
/**
 * Prove the rebuilt page renders the same as the original.
 *
 * Reference = tools/_original.html (the untouched markup pulled from the repo) with
 * the original stylesheet injected. Candidate = dist/index.html from build.mjs.
 * Both load images from assets/, so the base64 -> file change is held constant;
 * what is under test is the template/content split.
 *
 * Every page, at desktop and phone width, in English and Chinese.
 */
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(ROOT, '_ref');
const OUTDIR = join(ROOT, '_compare');

// --- reference page -------------------------------------------------------
const tokens = JSON.parse(readFileSync(join(ROOT, 'src', 'tokens.json'), 'utf8'));
const theme = tokens.color.themes[0].id;
const val = (t) => (typeof t.value === 'string' ? t.value : (t.value[theme] ?? Object.values(t.value)[0]));
// The 11 custom properties the original :root declared, in its own order.
const ORIGINAL_ROOT = ['ink', 'ink-2', 'muted', 'green', 'green-dark', 'mint', 'sand', 'paper',
                       'white', 'rule', 'rule-soft'];
const byName = Object.fromEntries(tokens.color.tokens.map(t => [t.name, t]));
const rootCss = ':root{\n' + ORIGINAL_ROOT.map(n => `  --${n}:${val(byName[n])};`).join('\n') + '\n}\n';

let sheet = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8').replace(/^\/\*[\s\S]*?\*\/\s*/, '');
const refHtml = readFileSync(join(ROOT, 'tools', '_original.html'), 'utf8')
  .replace('<!--@@STYLES@@-->', `<style>\n${rootCss}${sheet}</style>`);

rmSync(REF, { recursive: true, force: true });
mkdirSync(REF, { recursive: true });
writeFileSync(join(REF, 'index.html'), refHtml);
cpSync(join(ROOT, 'assets'), join(REF, 'assets'), { recursive: true });

rmSync(OUTDIR, { recursive: true, force: true });
mkdirSync(OUTDIR, { recursive: true });

const PAGES = ['home', 'clinic', 'about', 'services', 'hsg', 'contact'];
const SIZES = [{ name: 'desktop', width: 1440, height: 1200 },
               { name: 'phone', width: 390, height: 900 }];
const LANGS = ['en', 'zh'];

async function shoot(ctx, fileUrl, lang, hash, size, out) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.addInitScript((l) => {
    try { localStorage.setItem('cashew-lang', l); } catch (e) {}
  }, lang);
  await page.goto(`${fileUrl}#${hash}`, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim());
  const title = await page.title();
  await page.screenshot({ path: out, fullPage: true });
  await page.close();
  return { text, title };
}

const refUrl = 'file://' + join(REF, 'index.html');
const outUrl = 'file://' + join(ROOT, 'dist', 'index.html');

const browser = await chromium.launch();
const ctx = await browser.newContext({ deviceScaleFactor: 1 });

let diffs = 0, checked = 0;
const rows = [];
for (const lang of LANGS) {
  for (const size of SIZES) {
    for (const p of PAGES) {
      const tag = `${p}-${size.name}-${lang}`;
      const a = join(OUTDIR, `ref-${tag}.png`);
      const b = join(OUTDIR, `new-${tag}.png`);
      const ra = await shoot(ctx, refUrl, lang, p, size, a);
      const rb = await shoot(ctx, outUrl, lang, p, size, b);
      const sa = readFileSync(a), sb = readFileSync(b);
      const samePixels = sa.equals(sb);
      const sameText = ra.text === rb.text;
      const sameTitle = ra.title === rb.title;
      checked++;
      if (!samePixels || !sameText || !sameTitle) {
        diffs++;
        rows.push({ tag, samePixels, sameText, sameTitle, ra, rb, a, b });
      } else {
        rows.push({ tag, samePixels: true, sameText: true, sameTitle: true });
      }
    }
  }
}
await browser.close();

console.log(`${'CASE'.padEnd(26)} ${'PIXELS'.padEnd(8)} ${'TEXT'.padEnd(6)} TITLE`);
for (const r of rows) {
  console.log(`${r.tag.padEnd(26)} ${(r.samePixels ? 'same' : 'DIFFER').padEnd(8)} ` +
              `${(r.sameText ? 'same' : 'DIFFER').padEnd(6)} ${r.sameTitle ? 'same' : 'DIFFER'}`);
}
for (const r of rows.filter(x => !x.sameText)) {
  console.log(`\n--- ${r.tag} text differs ---`);
  const A = r.ra.text, B = r.rb.text;
  let i = 0; while (i < A.length && A[i] === B[i]) i++;
  console.log('  ref: …' + A.slice(Math.max(0, i - 60), i + 90));
  console.log('  new: …' + B.slice(Math.max(0, i - 60), i + 90));
}
console.log(`\n${checked} cases, ${diffs} differing.`);
process.exit(diffs ? 1 : 0);
