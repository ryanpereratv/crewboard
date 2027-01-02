# Crew Board 2027: handoff

Branch `redesign-2027`, built from the "Crew Board / Claude implementation brief" (31 Dec 2026). Not merged and not published. Merging to `main` publishes it on GitHub Pages.

## Release note

Crew Board gets four sections (Home, Machines, Players, Leaderboard) with a bottom bar on phones and the same links in the header on desktop. Home shows crew coverage, last night's changes, the best machine to play next and crew standings. Machines splits into Attack, Defend and Browse. Players adds profiles, head-to-head, badges, milestones and quarter awards. The Scorecard button makes a 1080 × 1350 image for group chats. Behind it, a validated nightly pipeline now keeps a dated snapshot of every quarter, so progress charts, streaks and awards fill in from Dec 31, 2026 onward.

## Merge order

1. **`fix-quarter-end` first, before 2 a.m. on Jan 2.** Stern's feed stops answering for a quarter as "current" once it ends (Q4 2026 ends Jan 1 around 6 a.m. Eastern). Without this fix the current site's nightly job fails every night from Jan 2. One-file change to `refresh.py`. Not needed if `redesign-2027` is merged first, because the new pipeline reads each quarter's state from Stern's dates.
2. **`redesign-2027`** when you're happy with it. Nightly snapshots start with the first run after the merge.

## Run it locally

```
python refresh.py                      # pulls Stern, writes data/ and archive/
python -m http.server 8000             # then open http://localhost:8000/
python -m unittest discover -s tests -v
node tests/logic.test.js
```

## Test results (31 Dec 2026)

- Pipeline: 17 tests pass. Covers the Dec 30 reference totals (29 machines, 12 held, ORYAN 7th with 60 points, 73 top-ten players, 1,595 possible), the Stranger Things example (42,354,280 to tie), 35% vs 35.01%, empty fifth slot, case-duplicate usernames, zero scores, a fifth crew member, a removed machine (no loss events), empty and shrunken pulls (quarantined, last good kept), a failed night, a mislabeled leaderboard code, a new season's baseline, and an idempotent rerun (no duplicate events or badges).
- Logic: 14 tests pass against the same reference, including the 1-2-2-4 shared ranks, cushion labels and the top-25 slice keeping ties together.
- Browser sweep with real data: every view at 375, 400, 768, 1024 and 1280 px plus 200% zoom. No sideways scrolling, no script errors, no tap targets under 36 px outside tables. Long-name checks used "whodoyouthinkyouareiam", "Transformers: More Than Meets the Eye" and 11,000,000,000.
- Recovery: broken manifest shows a Retry action; an unreadable quarter falls back to the newest one that loads with a warning; a missing events file leaves the rest working; Back restores the expanded leaderboard row and scroll position; `#crew` and `#leaderboard` still work; a direct link overrides the remembered period.

Screenshots are in `docs/screenshots/`.

## What's built vs waiting on data

| Feature | State |
| --- | --- |
| Navigation, season controls, hash links, stale warning (36 h) | Done |
| Coverage (top 5 / top 10), Attack, Defend, Browse, search | Done |
| Machine detail with cutoffs, crew gaps, quarter vs year ranks | Done |
| Location leaderboard, expanded rows, crew shortcuts, how points work | Done |
| Player profiles, head-to-head, scorecard image and sharing | Done |
| Quarter history from Q4 2026 (top 5s, top 10s, #1s and the quarter winner, per crew member) | Done; adds each new quarter automatically |
| Quarter awards that only need the closing state (MVP, The King, Crew Hero, The Specialist) and the year's GOAT | Done for Q1–Q3 2026; Q4 freezes after it closes |
| Score and rank badges (King of Shad, Triple Crown, Billionaire, High Roller, Completionist, Clean Sweep) | Done; dated from the first nightly check that saw them |
| Overnight changes, personal bests, passes, reclaim targets | Built; appear after the second nightly check |
| Progress charts, machine trends (7-day cutoff, 30-day lineup) | Built; charts and lineup changes need 2 nightly checks, the 7-day cutoff change needs 8 |
| Defender, On Fire, Sniper, Giant Slayer badges | Built; need back-to-back nightly checks |
| The Closer, Most Improved, Comeback Kid, Iron Grip, Biggest Rivalry | Built; awarded only for quarters tracked from their start (Q1 2027 onward) |
| 2027 quarters | Waiting for Stern to publish Q1 2027 and the code in `config.json` |
| Visit check-ins | Out of scope, per the brief |

## Data, archive and retention

- `archive/<season>/<Q1–Q4 or Y>/<YYYY-MM-DD>.json`: one snapshot per period per Eastern day while a quarter is live, plus one closing snapshot. About 15 KB each, roughly 11 MB a year. Never deleted.
- Snapshots keep only top-10 rows, crew positions and counts. The repository and site are public, so full top-100 lists, avatars and profile data are not stored.
- `data/events.json` keeps 120 days. Everything derived is rebuilt from the archive each night, so a rerun or a corrected rerun gives the same result.
- `data.json` and `history.json` keep their old format for `/classic/`. `history.json` is no longer updated; its 16 shoutouts are imported into the new feed as "from the earlier shoutout log".

## Next quarter

1. When Q1 2027 appears on the Insider site for Leaderboard Shad, copy the code from its URL.
2. Put it in `config.json` under `"2027": {"Q1": "<code>"}` and commit.
3. Run the workflow once (Actions → Refresh scores → Run workflow). The pipeline checks the code is named "Q1 2027" and starts near Jan 1; if not, the quarter shows "Not available" and nothing else changes.

## When a nightly run fails

- A single quarter failing (Stern down, bad data, too few machines) keeps the last good copy, marks it stale on the page, and still publishes everything else. The job log lists a WARNING line.
- If nothing valid can be built, the job exits with an error and commits nothing; the site keeps the last good build and shows the 36-hour warning if it lasts.
- To retry: Actions → Refresh scores → Run workflow.

## Rollback

- Page only: revert the merge commit for `index.html` and `assets/`; data files are additive and safe to leave. The old page also stays at `/classic/`.
- Everything: `git revert <merge commit>` on `main`. The archive keeps any snapshots already taken; leave them in place so history continues if you re-merge.

## Interpretations worth a look

- **Clean Sweep**: earned when a player is the best crew member on every machine where the whole crew is listed (at least one such machine).
- **Most Improved**: rank gain from first observed listing to close; needs tracking from the quarter's start.
- **Hanging on** on Home shows crew spots at #4–#5 or with under a 10% cushion.
- The scorecard uses a compact two-column grid once the crew is larger than four.

## Changes after launch (Jan 1, 2027)

- Checks run hourly during arcade hours plus 2:07 a.m., and only ask Stern about the current season (2 requests an hour now, at most 8 late in a season). Finished seasons are reused as settled.
- Q4 2026: Stern never served final standings (its feed returned 404 after the close), so the last check before the close (Jan 1, 2:07 a.m.) stands as the final result, labeled that way on the page.
- The site always opens on the latest quarter; quarter labels in the year view show only once it spans two quarters.
- Illustrated banners supplied by Ryan (`assets/banners/<code>.webp`); Play next removed from Home; pages are marked noindex.
- Profiles for the top 25 on the location leaderboard (current standings only; no timeline, badges or visit counts for non-crew, and their extra positions are kept out of the archive). Crew profiles add "Days at Leaderboard Shad": days a crew top-100 score improved or first appeared.
- Stern served Q4 2026's final standings on Jan 2; they matched the last check before close, and Q4 awards were recalculated from them.
