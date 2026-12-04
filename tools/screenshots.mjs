#!/usr/bin/env node
/**
 * Render every page of dist/index.html into _shots/, so a pull request can be
 * reviewed by looking rather than by reading a diff.
 *
 * 6 pages × {desktop, phone} × {English, 中文} = 24 images.
 * Run after build.mjs.  node tools/screenshots.mjs
 */
import { mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, '_shots');
const INDEX = join(ROOT, 'dist', 'index.html');

if (!existsSync(INDEX)) {
  console.error('dist/index.html not found — run `node build.mjs` first.');
  process.exit(1);
}

const PAGES = ['home', 'clinic', 'about', 'services', 'hsg', 'contact'];
const SIZES = [{ name: 'desktop', width: 1440, height: 1000 },
               { name: 'phone', width: 390, height: 844 }];
const LANGS = [['en', 'English'], ['zh', '中文']];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ deviceScaleFactor: 2 });
const url = 'file://' + INDEX;
let n = 0;

for (const [lang] of LANGS) {
  for (const size of SIZES) {
    for (const p of PAGES) {
      const page = await ctx.newPage();
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.addInitScript((l) => {
        try { localStorage.setItem('cashew-lang', l); } catch (e) {}
      }, lang);
      await page.goto(`${url}#${p}`, { waitUntil: 'load' });
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(OUT, `${lang}-${size.name}-${p}.png`), fullPage: true });
      await page.close();
      n++;
    }
  }
}
await browser.close();
console.log(`${n} screenshots written to _shots/`);
for (const f of readdirSync(OUT).sort()) console.log('  ' + f);
