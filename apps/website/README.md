# Cowoo website

The public site at [cowoo.dev](https://cowoo.dev): a static, multilingual [Astro](https://astro.build) site with no
UI framework. It deploys to Cloudflare Pages from `dist/`.

This folder is a workspace package (`@cowoo/website`) in the root pnpm workspace. Build from a full checkout of the
repository: the mockups read the desktop app's locale catalogs (see "Mockups" below).

```bash
pnpm install                       # from repo root
pnpm dev:website                   # http://localhost:4322
pnpm --filter @cowoo/website check # locale catalog check + astro check (TypeScript 6; astro check does not support 7 yet)
pnpm --filter @cowoo/website build # static output in apps/website/dist/
pnpm --filter @cowoo/website preview
```

## Layout

- `src/pages/index.astro` serves English at `/`. `src/pages/[locale]/index.astro` serves every other locale
  (`/zh-cn/`, `/zh-tw/`, `/ja/`, `/ko/`, `/es/`, `/ru/`, `/th/`, `/id/`). Both render `src/layouts/LandingPage.astro`.
- `src/components/` holds one component per page section. `src/components/chat/` holds the chat primitives and
  `src/components/scenes/` the story mockups.
- `src/styles/` is plain CSS bundled through `main.css`. Tokens mirror `apps/desktop/src/renderer/src/styles/app.css`.
- `public/` holds static assets (icon, pronunciation audio, engine logos, `robots.txt`, `_headers`).

## Mockups: keep them identical to the app

Every interface mockup (the hero window and the story scenes) imitates a real desktop component. Do not invent UI.
Before drawing something, read the component in `apps/desktop/src/renderer/src/components` and copy its structure,
strings, icons and default state. Things that are easy to get wrong:

- **Wording comes from the app.** `src/i18n/app-strings.ts` reads the desktop app's own catalogs at build time:
  `const a = useAppStrings(locale); a('diff.groupByAgent')`. Plurals and `{{vars}}` work like the app. If the app removes
  or renames a string, the build fails and tells you which mockup to update. The strings come from the desktop app on
  the branch being built, which can be a release ahead of what users have installed, so check `CHANGELOG.md` when a
  mockup's wording changes.
- **Type scale and radii.** The app multiplies every Tailwind `text-*` size by 13/14 and remaps `rounded-md/lg/xl` to
  12/14/16px. Write sizes as `calc(11px * var(--ui-type-scale))` and radii as `var(--r-md)`, `var(--r-lg)`, `var(--r-xl)`.
  Chat message text is the unscaled 14px content size.
- **Default states.** Active agents share a compact dock above the composer, with a trace summary, timer and Stop
  control per agent. Each publication has a bubble and timestamp. Consecutive replies share one avatar and name.
  Group replies preview their source in up to two lines. The footer shows completion details after the time.
  Icons use the desktop Lucide shapes in `components/Sprite.astro`.
- **Things the app does not have.** A team proposal is plain Markdown with no card or buttons, `/learn` is plain text,
  completed memory updates appear in the message footer, a picked browser element is plain text plus a screenshot thumbnail with no
  chip, and the Changes panel is a drawer, not a tab. Check the code before adding anything similar.
- **Agent names are Latin.** The app only accepts letters, digits, spaces, hyphens and underscores in agent names
  (`CreateAgentInputSchema`), so `src/agents.ts` holds the same names in every language and sentences that mention an
  agent use the Latin name. Project and task titles are free text and are translated.

## Languages

The site ships the same nine locales as the desktop app. Locales are declared once in `src/i18n/config.ts`.

- `src/i18n/locales/en.json` is the source of truth for marketing copy and mockup sample content. Other catalogs must have
  exactly the same keys, `{placeholders}`, and inline HTML tags. `pnpm check:locales` enforces this and runs in the
  deploy workflow. Interface wording inside mockups is not in these catalogs; it comes from the app (above).
- Strings may contain `<br>`, `<u>`, `<code>`, `<a href='...'>`; components render those with `set:html`.
- The root page redirects first-time visitors to their browser language and keeps the URL hash, so
  `https://cowoo.dev/#download` (opened by the desktop app) still works. A choice made in the language switcher
  is stored in `localStorage` (`cowoo.locale`) and wins over detection.
- To add a locale: add it to `LOCALES`, add the catalog, run `pnpm check`.

## Motion

Motion is opt-in. An inline script in `BaseLayout.astro` adds `html.motion` unless the visitor prefers reduced motion;
without it (or without JavaScript) every element renders in its final state.

- `data-reveal` marks a block that plays an entrance once it scrolls into view (`src/scripts/reveal.ts`).
- `data-step` plus `--s: n` staggers children inside a revealed block. `data-seq` plus `--q: n` is the hero
  window's load sequence. `data-spot` enables the pointer spotlight on cards. `data-timer` makes a running agent's
  timer count up (`src/scripts/timers.ts`).
- The FAQ answers open and close with a height and fade transition (`src/scripts/faq.ts`, Web Animations API on the
  native `<details>`). Without JavaScript, or with reduced motion, the browser's instant toggle is used.
- Entrances use keyframes with `backwards` fill, so hover transitions keep working afterwards.

## Rules that keep the site honest

- Copy must match the shipped desktop app. Per-agent review (By Agent, Ask) only works in Git repositories today, which is why
  the review story says "Git-tracked folders". Drop that qualifier only after the desktop app supports other folders.
- Keep `id="download"` on the hero. The desktop app opens `https://cowoo.dev/#download`
  (`COWOO_DOWNLOADS_URL` in `packages/shared`).
- Download links and the versions shown on the download page come from the public update feeds
  `mac/latest-macOS.yml` and `windows/latest-Windows.yml` at build time (`src/releases.ts`), with legacy
  fallbacks for older R2 state. The deploy workflow checks the public feeds and download aliases, and
  releases redeploy the site when they finish.
- The site supports light and dark themes through `prefers-color-scheme` and stays responsive at the 1000px and 680px breakpoints.

## Deploy

`.github/workflows/deploy-website.yml` runs on pushes to `main` that touch `apps/website/**` or the desktop app's locale
catalogs (the mockups read them): it checks the DMG links,
installs, runs `pnpm check`, builds, and deploys `apps/website/dist` with Wrangler. Merging to `main` publishes.
The workflow clones the whole repository, which the mockups need for the desktop locale catalogs.

## Docs later

When documentation is added, use [Starlight](https://starlight.astro.build) inside this project (`astro add starlight`).
It reuses the same locale paths and adds sidebar navigation and search.
