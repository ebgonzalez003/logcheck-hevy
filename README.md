# LogCheck — QA for your Hevy log

LogCheck audits your [Hevy](https://www.hevyapp.com) workout history the way a QA
engineer audits a test run. One wrong weight poisons every PR, chart and plateau
call after it — LogCheck finds those entries and reports **pass / warn / fail**
with the evidence for every finding.

Built for **Hevy Labs** (Utility category) by Emiliano González Badillo, a QA
Automation engineer who got tired of trusting his own log.

> **Try it without an account:** open the app and hit **Try the demo**. The demo
> runs the full audit on a synthetic, intentionally messy history so every rule
> fires. Connect Hevy to audit your real log.

## What it checks

Nine deterministic rules — no black box, every finding shows the numbers that
triggered it plus a concrete fix:

| Rule | Severity | What it catches |
| --- | --- | --- |
| Load jump | warn / info | Top-set weight changed more than +50% or −33% **and at least 5 kg** vs the previous session of the same exercise (different machine? typo?). The 5 kg floor keeps light exercises (5 → 8 kg curls) quiet, and after a gap over 45 days the finding drops to info with a machine/gym-change note. |
| lb/kg unit suspicion | fail | Load changed by almost exactly ×2.2046 or ×0.4536 — the classic pounds/kilograms mix-up. Hevy's API always stores kg, even if your account displays lb. |
| Empty sets | warn / fail | Sets logged with no reps, weight, distance or duration. |
| Incomplete session | warn / fail | One exercise or almost no working sets — usually an accidental save. |
| Routine drift | warn / info | Warn only when ≥50% of planned exercises are missing without equivalent replacements, or the session is far shorter than planned (exercise count or planned working sets). Swapping one exercise for another is normal training and is reported as info ("routine changed"). |
| RPE not tracked | info | RPE missing on almost every working set, so effort can't be audited later. |
| Volume outlier | warn | Session volume ≥1.8× or ≤0.5× the median for sessions with the same title. |
| Probable duplicate | warn | Same title starting within three hours of another session. |
| Leg day gap | warn / fail | Days since the last session with leg exercises (muscle group from exercise templates, keyword fallback in English/Spanish). |

### Audit window

By default LogCheck audits the **most recent 20 workouts and at most 56 days
back from the latest workout** — whichever cap covers less old history. The
56 days anchor at the latest workout rather than today, so a returning lifter
still gets a report instead of an empty window (the leg-day gap is still
measured against today). Older workouts are used only as context — the
previous top set and the last leg session — so an lb/kg mix-up on the first
audited session is still caught, but old noise never becomes a finding. The
report states the window and how many sessions were audited; the UI offers
**Audit full history** (API: `?window=all`) to audit everything explicitly.

### Grouping and score

Repeated findings are **grouped by rule + subject** (exercise, routine or
session title) and severity: one card per group with an occurrence count
(×N) and the most recent occurrence's evidence. Report counts are grouped
cards; `occurrenceCounts` in the API counts every occurrence behind them.

**Score formula:**

```
points(finding)  = base[severity] + extra[severity] × (occurrences − 1)
                   base  = fail 7 · warn 3.5 · info 0.75
                   extra = fail 1.5 · warn 0.75 · info 0.25
penalty          = Σ over rules of min( Σ points in rule , 18 )   ← per-rule cap
density factor   = clamp( √(12 / sessions audited), 0.6, 1.5 )
score            = clamp( round(100 − penalty × density factor), 0, 100 )
```

The per-rule cap means one noisy rule (say, the same load jump every week)
can cost at most 18 points before normalization, and the density factor
means the same findings spread over more sessions cost less — a long history
with old noise no longer scores 0; 0 is reserved for a log where essentially
every rule fails at once. Grade: **fail** below 40 or with 4+ grouped fails,
**warn** if any fail/warning remains, otherwise **pass**. The lb/kg rule is
exempt from the load-jump noise filters: a near-exact ×2.2046/×0.4536 change
is always a fail inside the window, at any load and after any gap.

## Privacy

- **Read-only.** The OAuth app requests only read scopes (`read-workout`,
  `read-routine`, `read-exercise`, `read-profile`) and the server only ever
  sends GET requests to the Hevy API. LogCheck cannot modify your account.
- **Nothing stored.** Workouts are fetched, audited in memory and returned to
  your browser. There is no database. Access/refresh tokens live only in an
  AES-256-GCM-encrypted, `httpOnly` cookie on your own device.
- **No training on your data.** The audit is deterministic rules, not a model.
  Your data is never sold, shared or used to train anything.

## Architecture

Zero external dependencies. Node 24, plain JavaScript with JSDoc.

```
api/index.js        Vercel serverless entry (all routes rewrite here)
server.js           Local dev server (npm start)
src/app.js          HTTP handler: routes, OAuth flow, session cookie
src/audit.js        Pure audit engine (the nine rules) — fully unit-tested
src/demo-data.js    Synthetic demo history (no real user data)
src/hevy.js         Hevy OAuth + API client (server-side only)
src/session.js      AES-256-GCM cookie encryption, cookie helpers
src/ui.js           Single-page UI (inline CSS/JS, no build step)
test/               node:test suites for engine, session crypto and HTTP layer
```

Request flow for a connected user: `/auth/login` sets a random `state` cookie
and redirects to Hevy → `/oauth/callback` verifies state and exchanges the
code server-side → tokens are sealed into the session cookie → `/api/report`
refreshes the token if needed (refresh tokens rotate), fetches up to 100
recent workouts plus routines/templates with bounded pagination, runs the
audit (recent window by default, `?window=all` for full history) and returns
JSON. Nothing is persisted server-side.

## Run locally

```bash
npm test     # unit + HTTP tests (node:test)
npm start    # http://localhost:3000 — demo mode works with zero config
```

Without environment variables the app runs in **demo mode** and says so in the
UI (Connect button disabled, `/api/health` reports `oauthConfigured: false`).

## Connect a real Hevy account

1. Create an OAuth app at <https://developers.hevy.com/apps> with **only**
   these read scopes: `read-workout`, `read-routine`, `read-exercise`,
   `read-profile`.
2. Register the redirect URI as `{APP_URL}/oauth/callback`
   (e.g. `http://localhost:3000/oauth/callback` for local dev).
3. Copy `.env.example` to `.env` and fill in:

   | Variable | Value |
   | --- | --- |
   | `HEVY_CLIENT_ID` | From the developer portal |
   | `HEVY_CLIENT_SECRET` | From the developer portal — server-side only, never commit it |
   | `APP_URL` | Public origin, no trailing slash |
   | `SESSION_SECRET` | Long random string, e.g. `openssl rand -hex 32` |

4. `npm start`, open the app, click **Connect Hevy**.

Note: a new OAuth app works for up to 10 Hevy accounts immediately; request
the integration review in the developer portal before opening it to everyone
(and before judges test it).

## Deploy on Vercel

1. Import this repository in Vercel (framework preset: **Other**; no build
   command needed — `vercel.json` rewrites all routes to `api/index.js`).
2. Add the four environment variables above in Project Settings →
   Environment Variables, with `APP_URL` set to the production URL.
3. Make sure the Hevy OAuth app's redirect URI matches
   `{APP_URL}/oauth/callback` exactly.
4. Deploy, open the production URL, run the demo, then connect a Hevy account
   end-to-end to verify the OAuth round-trip.

## Hevy Labs submission checklist

- [ ] OAuth app registered with read-only scopes; integration review requested
- [ ] Live URL deployed; demo works without an account
- [ ] Connect flow verified with a second Hevy account (judges use their own)
- [ ] Public repo link (no secrets — check `.env` is git-ignored)
- [ ] Three screenshots: landing, demo report summary, findings with evidence
- [ ] Category: **Utility** — "a tool any Hevy user would keep installed"
- [ ] Submission form sent before **2027-01-16 23:59 PST**

## License

MIT © Emiliano González Badillo. See [LICENSE](LICENSE).

LogCheck is an independent project built on the Hevy API. It is not affiliated
with or endorsed by Hevy.
