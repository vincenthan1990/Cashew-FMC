# Cashew FMC — www.cashewfamilyclinic.sg

The clinic website. You edit text in `src/content.json`; a GitHub Action builds the page and publishes it.

Design tokens live in `src/tokens.json`, shared with the [Cashew FMC design system](https://claude.ai/artifact/5WfGkWf4D18i8Y9uTKf8eS). Change a colour there and both follow.

---

## Changing something

**To fix a typo, change opening hours, add a service:** edit `src/content.json`. Nothing else.

```jsonc
"utility.hours": {
  "en": "Mon-Sun: 9am to 1pm · Mon/Tues/Thurs: 2-5pm, 6-9pm",
  "zh": "周一至周日：上午9时至下午1时 · 周一 / 周二 / 周四：下午2时–5时，晚上6时–9时"
}
```

Every string has `en` and `zh`. Set `"zh": null` when a string should read the same in both languages — `"EN"`, `"01"`, `"Cashew"`. **Leaving the `zh` key out entirely** is treated as a forgotten translation and fails the check. That distinction is the point: it is how a half-translated page gets caught before it ships.

Copy that appears more than once lives under `lists` — the 12 services (on two pages), the subsidy strip (three), the navigation (two). Edit it once there.

Then:

```bash
node build.mjs          # writes dist/
npm run serve           # build and open http://localhost:8000
```

Open a pull request. The Action builds it, checks it, renders all 24 screenshots and comments on the PR. Merge when you're happy — **merging is what publishes.**

## How it fits together

```
src/template.html   structure. {{key}} is text, {{@key}} a translation,
                    {{>name}} a repeated block, {{$a.b}} a title or meta tag
src/content.json    every string, EN and ZH          ← you edit this
src/tokens.json     colours, type, spacing           ← shared with the design system
src/styles.css      the stylesheet
assets/             real image files
build.mjs           assembles all of it into dist/index.html
```

`build.mjs` has **no dependencies** — `node build.mjs` works on a clean checkout. A clinic website should not need a dependency tree.

CSS custom properties (`--ink`, `--green`, `--mint`) are **generated from `src/tokens.json`** and injected above `styles.css`. Don't declare them in the stylesheet; edit the token.

## What the check catches

`node build.mjs --strict` fails if:

- the template wants a string `content.json` doesn't have
- `content.json` has a string the template no longer uses
- a string is missing its `zh` key
- a link points at a page that doesn't exist
- the markup references an image that isn't in the repo

## First-time setup

The repo currently serves `index.html` straight from `main`. Switching to a built site takes four steps, in this order, with no downtime:

1. **Merge the pull request.** Nothing changes yet — Pages is still serving the old `index.html`, and the Action's output is ignored.
2. **Settings → Pages → Build and deployment → Source: "GitHub Actions"** (it is on "Deploy from a branch"). This is the one step that can't be automated.
3. **Actions → "Deploy site" → Run workflow.** The built page goes live. Check www.cashewfamilyclinic.sg.
4. **Delete the old root `index.html`** in a follow-up commit. It's dead weight once step 3 works, and leaving it invites editing the wrong file.

If step 3 looks wrong, set the Pages source back to "Deploy from a branch" and the old page returns immediately.

## What changed in the migration, and what didn't

The page is **31.9 KB instead of 3.3 MB**. The two images moved out of base64 into `assets/`, so the browser caches them instead of re-downloading 1.7 MB on every visit — and the illustration, which was embedded twice byte-for-byte, is now one file.

Nothing else changed. `tools/compare.mjs` renders `tools/_original.html` beside the rebuilt page across 6 pages × 2 widths × 2 languages and compares them pixel by pixel:

```
24 cases, 0 differing.
```

Once this is merged and live, `tools/_original.html` and `tools/compare.mjs` have done their job and can be deleted. `tools/extract.py` was the one-time splitter; it is kept for reference and is not part of the build.

## Still worth doing

Carried over from the design system sync — none of these are blocking:

1. **Replace the logo file.** It is a 930 KB PNG with a fully opaque alpha channel, displayed at 78px tall. The white box baked into it is why `.brand img` needs `mix-blend-mode: multiply`, and why the logo only works on a white background. A real transparent PNG or an SVG removes the hack and about 910 KB.
2. **`--green-mid` (#5e8a70) fails contrast** — 3.93:1 on white at 13px bold, against the 4.5:1 requirement. It is the `01`–`12` numerals and the step labels. `--green` (#2e5b45) gives 7.78:1 and looks the same at that size.
3. **Five colours are still hard-coded** in `styles.css` (`#E4EBE6`, `#5E8A70`, `#8FB39A`, `#152B20`, `rgba(255,255,255,.18)`). The matching tokens already exist and are already emitted as CSS variables — swapping the literals for `var(--green-hover)` and friends is a find-and-replace.
4. **`section-h2` is styled inline** in the template at 44px, so it inherits body `line-height: 1.5`. Every other display size sets its own, between 0.98 and 1.05.

## Re-syncing the design system

The repo is the source of truth. After changing `src/tokens.json`, ask Claude to re-sync the design system from `vincenthan1990/Cashew-FMC` — it merges into the existing system rather than rebuilding it, so usage notes and the brand book survive.
