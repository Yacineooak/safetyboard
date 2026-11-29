# Lighthouse

[`lighthouse.yml`](../.github/workflows/lighthouse.yml) runs Lighthouse CI against the compose stack on every pull request and on `main`, the same production build the E2E suites test.

## What is measured

- **Pages:**
  - `/login`, the public page;
  - `/` (dashboard), `/incidents` and `/actions`, after a scripted sign-in through Keycloak ([`e2e/lighthouse/sign-in.cjs`](../e2e/lighthouse/sign-in.cjs)). That runs as a demo Manager, with synthetic data and a demo-only password.
- **Profiles:** every page is measured twice.
  - **Mobile:** Lighthouse's default, a phone viewport with simulated slow 4G and a 4× CPU slowdown.
  - **Desktop:** the `desktop` preset.
- **Runs:** three per page and profile. The median run is asserted against the targets and kept as an artifact for 14 days.
- **Targets:** at least 95 in performance, accessibility and best practices on each page.
  - Every one fails the workflow when missed, except mobile performance, which is reported against the target as a warning; the reason is below.
- **Browser:** the runner's Google Chrome, driven by Puppeteer for the signed-in pages. The session cookie stays in the browser between runs, so every run measures a signed-in page, not a redirect to sign-in.

Run it locally with the stack up:

```sh
docker compose up -d --build --wait
pnpm lighthouse                                            # both groups and profiles, with the assertions
pnpm --filter @safetyboard/e2e lighthouse:summary          # the median scores as a table
```

Local numbers depend on the machine, and browser extensions or antivirus software that inject scripts into pages lower them. On the machine this was developed on, such an injection made local runs unusable, so the results below come from CI.

## Results

From CI ([run 46309800328](https://github.com/Yacineooak/safetyboard/actions/runs/46309800328), commit `9e6c830`, 2026-11-29): the median of three runs per page and profile, on a GitHub-hosted Ubuntu runner.

| Page                  | Performance | Accessibility | Best practices | SEO |   LCP |      TBT | CLS |
| --------------------- | ----------: | ------------: | -------------: | --: | ----: | -------: | --: |
| `/login`, desktop     |         100 |           100 |            100 |  63 | 0.2 s |     3 ms |   0 |
| `/`, desktop          |         100 |           100 |            100 |  63 | 0.5 s |    63 ms |   0 |
| `/incidents`, desktop |         100 |           100 |            100 |  63 | 0.4 s |     6 ms |   0 |
| `/actions`, desktop   |         100 |           100 |            100 |  63 | 0.4 s |     0 ms |   0 |
| `/login`, mobile      |          98 |           100 |            100 |  63 | 0.8 s |   167 ms |   0 |
| `/`, mobile           |      **78** |           100 |            100 |  63 | 1.4 s | 1,022 ms |   0 |
| `/incidents`, mobile  |      **90** |           100 |            100 |  63 | 1.4 s |   428 ms |   0 |
| `/actions`, mobile    |      **92** |           100 |            100 |  63 | 1.3 s |   346 ms |   0 |

- **Met everywhere:** accessibility and best practices, on every page and both profiles; desktop performance.
- **Missed:** mobile performance on the three signed-in pages (bold). The sign-in page meets it in this run.
- **Run-to-run spread:** the same build scored 89 on `/login` (mobile) in the previous run, because blocking time on shared runners swings by a few hundred milliseconds.
- **Every page:** content paints within 1.4 s and nothing shifts.
- **SEO** is 63 by design: `robots.txt` disallows crawling (see below).

## Why some numbers are what they are

- **Mobile performance is blocking time, not loading.**
  - **The cause:** Lighthouse's mobile profile slows the CPU four times. Hydrating React and the Next.js runtime (about 400 KB of JavaScript, uncompressed) then produces long tasks on every page, before any app code runs.
  - **Per page:** the sign-in page ships almost nothing else. The incidents and actions pages add their tables and the board. The dashboard adds two Recharts charts, a count-up and the live feed, which makes its blocking time 1 s.
  - **What would lower it:**
    - load the charts after the first paint, or render them as static SVG on the server;
    - a lighter chart library;
    - fewer client components on the signed-in pages.

    None of these is done yet; they are listed as follow-ups in the changelog.

- **Every page is rendered per request** (ADR-0011): the nonce-based CSP rules out prerendered static shells, so the first byte waits for the server's render. Every page already read the session, so little was static to begin with.
- **`bf-cache` fails by design.** Pages send `Cache-Control: no-store`, because they carry tenant data, so the browser's back/forward cache does not keep them. Lighthouse lists this as not actionable.
- **SEO is not a target.** `robots.txt` keeps crawlers out of an internal tool.
