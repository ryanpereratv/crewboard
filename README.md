# Crew Board

An independent fan scoreboard for four friends chasing a top-5 spot on every pinball machine at Leaderboard Shad, Jacksonville, FL. Scores come from Stern Insider Connected's public location leaderboards. Not affiliated with or endorsed by Stern Pinball.

Live site: https://ryanpereratv.github.io/crewboard/ · Old page: `/classic/`

## How it works

1. `.github/workflows/refresh.yml` runs every hour while the arcade is open (weekdays 3 p.m.–2 a.m., Saturday and Sunday 11 a.m.–2 a.m., Eastern) and once at 2:07 a.m. Each run tests, then `python refresh.py`, which pulls only the current season: finished seasons are settled and never re-asked (`python refresh.py --full` rebuilds everything).
2. `pipeline.py` reads `config.json`, checks each quarter's leaderboard name and dates against Stern, pulls the scores, validates them and writes everything into a staging folder.
3. Only if the whole build validates, the files move into place and are committed together. If a quarter fails, the last good copy is kept and marked stale. If nothing valid can be built, nothing changes.
4. `index.html` + `assets/` read the files in the visitor's browser. No server, no accounts.

## Files

| Path | What it is |
| --- | --- |
| `config.json` | Location, crew list and each quarter's Stern leaderboard code |
| `pipeline.py`, `refresh.py` | The nightly build (`refresh.py` is the entry point) |
| `data/manifest.json` | What exists: seasons, quarters and their status, update time, generation id |
| `data/<season>/<Q>.json`, `Y.json` | Standings: top 10 per machine, every crew position, every position of the top-25 leaderboard players (for their profiles), listed counts |
| `data/<season>/series.json`, `trends-<Q>.json` | Nightly history for charts and machine trends |
| `data/<season>/achievements.json`, `awards.json`, `milestones.json` | Badges, quarter awards, crew milestones |
| `data/events.json` | Overnight changes (last 120 days) plus the imported 2026 shoutout log |
| `archive/<season>/<Q or Y>/<YYYY-MM-DD>.json` | One snapshot per period per Eastern day (the day's last check). Never deleted. |
| `data.json`, `history.json` | The pre-2027 files, kept for `/classic/` |
| `assets/logic.js` | All scoring rules used by the page (tested in Node) |
| `assets/banners/<code>.webp` | Illustrated banners (1200×400) named by Stern's short title codes; listed in `ART_WEBP` in `assets/app.js` |
| `assets/banners/<code>.svg`, `tools/banners.py` | Drawn fallback banners for machines without an illustration (`python tools/banners.py` redraws them). A photo in `config.json` `machinePhotos` overrides either. |

## Tests

```
python -m unittest discover -s tests -v
node tests/logic.test.js
```

## New quarter

When Stern publishes the next quarter for the location, open it on the Insider site, copy the code from the URL (`/ic/leaderboards/<CODE>?location=15594`) and put it in `config.json` under the season and quarter. The pipeline checks that Stern names it for that quarter and that it starts within 10 days of the quarter's first day. Until then the quarter shows as "Not started" and the page stays on the latest valid one.

## Crew

Edit the `crew` list in `config.json`. Usernames match regardless of capitalization.

`historyStart` in `config.json` (Q4 2026) is the first quarter shown in the Players page's quarter history. Every later quarter is added automatically, with its final top-5, top-10 and #1 counts.

See `HANDOFF.md` for the release notes, recovery and rollback steps.
