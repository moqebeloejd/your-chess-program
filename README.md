# Your chess program

A small mobile web app for the daily chess program. Each player signs in, sees the day's
tasks with their Lichess links, and ticks them off. A parent account sees both players'
progress, read-only.

Live app: **https://moqebeloejd.github.io/your-chess-program/**

## How it works
- Plain HTML, CSS and JavaScript. No build step.
- `data/days.json` holds all 237 plan days (Pass 1 and Pass 2) and their tasks.
- Sign-in is email and password through Supabase. Accounts are created by the owner;
  public sign-up is turned off.
- Ticks and day reports are saved in Supabase. Row-level security means a player reads and
  writes only her own rows, and the parent reads every row and writes none.
- Only the publishable key is in `config.js`. No secret key is ever in this repo.
- `vendor/supabase.js` is a pinned copy of supabase-js 2.112.4 (MIT), so nothing loads from a CDN.

## Install on a phone
- **Android (Chrome):** menu (⋮) → *Add to Home screen*.
- **iPhone/iPad (Safari):** Share → *Add to Home Screen*.

## Run locally
```
node scripts/serve.mjs
```
Then open http://localhost:5181/. The service worker is switched off on localhost. On localhost
only, `?date=YYYY-MM-DD` shows the app as on another day.

## Database
The schema is in `supabase/migrations/`. Apply with `supabase db push --remote`.
