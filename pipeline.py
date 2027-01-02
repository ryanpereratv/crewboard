"""Crew Board data pipeline.

Pulls every configured quarter from Stern Insider Connected's public leaderboard
feed, validates it, keeps one compact snapshot per period per Eastern day, and
derives everything the site shows (standings, events, charts, badges, awards).

Everything derived is recomputed from the snapshot archive on every run, so a
rerun on the same night is idempotent and a corrected rerun fixes what it touches.

Public files only: the repository and GitHub Pages are public, so snapshots keep
top-10 rows plus crew positions and aggregate counts, never full top-100 lists,
avatars, tokens or private profile data.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import time
import unicodedata
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

SCHEMA = 1
API = "https://api.prd.sternpinball.io/api/v1/portal/leaderboards"
QUARTERS = ("Q1", "Q2", "Q3", "Q4")
CLOSE_RATIO = (35, 100)          # within 35% of the cutoff counts as "close"
EVENT_DAYS = 120                 # how long events stay in data/events.json
MAX_RANK = 10                    # rows kept per machine in public files


class Quarantine(Exception):
    """The source answered, but the answer looks wrong. Keep the last good data."""


class Unverified(Exception):
    """A configured leaderboard code does not match its season and quarter."""


# --------------------------------------------------------------------------- helpers

def slugify(title: str) -> str:
    s = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")
    return s or "machine"


def player_key(name: str) -> str:
    return name.strip().upper()


def parse_ts(s: str) -> datetime:
    s = s.replace(" ", "T").replace("Z", "+00:00")
    return datetime.fromisoformat(s).astimezone(timezone.utc)


def is_close(best: int, cutoff: int) -> bool:
    """(cutoff - best) / cutoff <= 35%, in exact integer arithmetic."""
    if cutoff is None or cutoff <= 0 or best is None:
        return False
    return (cutoff - best) * CLOSE_RATIO[1] <= CLOSE_RATIO[0] * cutoff


def dump(path: Path, obj, pretty=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        if pretty:
            json.dump(obj, f, ensure_ascii=False, indent=1)
        else:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")


def load(path: Path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def http_fetch(url: str, tries: int = 3, wait: float = 5.0):
    """GET JSON with retries for transient failures."""
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001 - network errors vary
            last = e
            if i + 1 < tries:
                time.sleep(wait * (i + 1))
    raise ConnectionError(f"{url}: {last}")


# --------------------------------------------------------------------------- source

def resolve_period(fetch, season: str, q: str, code: str, now: datetime, tz: ZoneInfo) -> dict:
    """Read a leaderboard's own name and dates and check they match season/quarter."""
    detail = fetch(f"{API}/{code}/")
    data = (detail or {}).get("data") or {}
    name = data.get("name") or ""
    if not detail.get("success") or not data.get("start_date") or not data.get("stop_date"):
        raise Unverified(f"{season} {q}: no leaderboard details for code {code}")
    if f"{q} {season}".lower() not in name.lower():
        raise Unverified(f"{season} {q}: code {code} is named '{name}'")
    start, stop = parse_ts(data["start_date"]), parse_ts(data["stop_date"])
    n = int(q[1])
    expected = datetime(int(season), 3 * (n - 1) + 1, 1, tzinfo=tz)
    if abs((start.astimezone(tz) - expected).days) > 10:
        raise Unverified(f"{season} {q}: starts {start.isoformat()}, expected near {expected.date()}")
    status = "upcoming" if now < start else ("active" if now < stop else "final")
    return {"code": code, "name": name, "start": start.isoformat(), "stop": stop.isoformat(), "status": status}


def fetch_rows(fetch, meta: dict) -> list[tuple[str, str, int]]:
    """All listed scores for a period, as (title, username, score) in source order."""
    if meta["status"] == "upcoming":
        return []
    state = "current" if meta["status"] == "active" else "past"
    j = fetch(f"{API}/?event_code={meta['code']}&event_state={state}")
    lb = (j or {}).get("leaderboard") or {}
    if lb.get("code") != meta["code"]:
        raise Quarantine(f"{meta['name']}: feed returned {lb.get('code')!r}: {(j or {}).get('message')}")
    titles = {t.get("title_name") for t in lb.get("titles") or []}
    out = []
    for s in lb.get("scores") or []:
        title = s.get("title_name")
        name = (s.get("username") or s.get("initials") or "").strip()
        score = s.get("score")
        if not title or not name:
            raise Quarantine(f"{meta['name']}: score row missing title or name")
        if isinstance(score, bool) or not isinstance(score, int) or score < 0:
            raise Quarantine(f"{meta['name']}: bad score {score!r} on {title}")
        if titles and title not in titles:
            raise Quarantine(f"{meta['name']}: '{title}' is not one of the leaderboard's machines")
        out.append((title, name, score))
    return out


# --------------------------------------------------------------------------- building

def group_rows(rows, aliases=None):
    """{machine id: {"title", "rows": [(key, name, score, quarter)]}} ranked by score.

    Stable sort keeps the source's placement order for equal scores.
    """
    aliases = aliases or {}
    machines: dict[str, dict] = {}
    for r in rows:
        title, name, score = r[0], r[1], r[2]
        quarter = r[3] if len(r) > 3 else None
        mid = aliases.get(slugify(title), slugify(title))
        m = machines.setdefault(mid, {"title": title, "rows": []})
        m["rows"].append((player_key(name), name, score, quarter))
    for m in machines.values():
        m["rows"].sort(key=lambda x: -x[2])
        seen, kept = set(), []
        for r in m["rows"]:          # one row per player: names differing only in case are the same player
            if r[0] not in seen:
                seen.add(r[0])
                kept.append(r)
        m["rows"] = kept
    return machines


PROFILED = 25   # non-crew players with full profiles: the top 25 of the location leaderboard


def profiled_keys(machines: dict, crew: list[str]) -> list[str]:
    """Top PROFILED players by location points (ties at the cutoff included), crew first."""
    compact = {"machines": [{"rows": [[r[0], r[1], r[2]] for r in m["rows"][:10]], "crew": {}} for m in machines.values()]}
    table = points_table(compact)
    if not table:
        return list(crew)
    cut = table[min(PROFILED, len(table)) - 1]["pos"]
    return list(crew) + [p["key"] for p in table if p["pos"] <= cut and p["key"] not in crew]


def build_period(machines: dict, crew: list[str], extra: dict) -> dict:
    """Compact public record of one period (quarter or year) from full ranked rows.

    Keeps the top 10 per machine, every crew position, and (in `more`) the positions below
    10th of the top-25 leaderboard players, so their profiles can show every machine.
    """
    profiled = profiled_keys(machines, crew)
    others = set(profiled) - set(crew)
    out_machines = []
    players = set()
    capped = 0
    for mid in sorted(machines, key=lambda k: machines[k]["title"].lower()):
        m = machines[mid]
        rows = m["rows"]
        players.update(r[0] for r in rows)
        is_capped = m.get("capped", len(rows) >= 100)
        capped += 1 if is_capped else 0
        top = []
        for r in rows[:MAX_RANK]:
            top.append([r[0], r[1], r[2]] + ([r[3]] if r[3] else []))
        cm, more = {}, {}
        for i, r in enumerate(rows):
            if r[0] in crew and r[0] not in cm:
                cm[r[0]] = [i + 1, r[2]] + ([r[3]] if r[3] else [])
            elif i >= MAX_RANK and r[0] in others and r[0] not in more:
                more[r[0]] = [i + 1, r[2]] + ([r[3]] if r[3] else [])
        out_machines.append({
            "id": mid, "title": m["title"], "listed": len(rows), "capped": bool(is_capped),
            "rows": top, "crew": cm, "more": more,
        })
    return {"schemaVersion": SCHEMA, **extra, "listedPlayers": len(players),
            "cappedMachines": capped, "profiled": profiled, "machines": out_machines}


def for_archive(period: dict) -> dict:
    """Snapshots keep no non-crew positions beyond the top 10: no history of other people's play."""
    return {**period, "profiled": None,
            "machines": [{k: v for k, v in m.items() if k != "more"} for m in period["machines"]]}


def build_year(quarter_rows: dict[str, list]) -> dict:
    """Best score per player per machine across the season's quarters, reranked once."""
    best: dict[tuple, tuple] = {}
    order = []
    capped: dict[str, bool] = {}
    for q in QUARTERS:
        grouped = group_rows([(t, n, s) for t, n, s in quarter_rows.get(q, [])])
        for mid, m in grouped.items():
            capped[mid] = capped.get(mid, False) or len(m["rows"]) >= 100
            for key, name, score, _ in m["rows"]:
                k = (mid, key)
                if k not in best:
                    order.append(k)
                if k not in best or score > best[k][2]:
                    best[k] = (m["title"], name, score, q)
    machines: dict[str, dict] = {}
    for k in order:
        mid, key = k
        title, name, score, q = best[k]
        m = machines.setdefault(mid, {"title": title, "rows": [], "capped": capped[mid]})
        m["rows"].append((key, name, score, q))
    for m in machines.values():
        m["rows"].sort(key=lambda x: -x[2])
    return machines


def points_table(period: dict) -> list[dict]:
    """Location leaderboard: 11 - rank points for places 1-10, competition ranks."""
    P: dict[str, dict] = {}
    for m in period["machines"]:
        for i, r in enumerate(m["rows"][:10]):
            p = P.setdefault(r[0], {"key": r[0], "name": r[1], "points": 0, "ones": 0, "top5": 0, "top10": 0})
            p["points"] += 10 - i
            p["ones"] += i == 0
            p["top5"] += i < 5
            p["top10"] += 1
    rows = sorted(P.values(), key=lambda p: (-p["points"], -p["ones"], -p["top5"], p["name"].lower()))
    for i, p in enumerate(rows):
        prev = rows[i - 1] if i else None
        same = prev and (prev["points"], prev["ones"], prev["top5"]) == (p["points"], p["ones"], p["top5"])
        p["pos"] = prev["pos"] if same else i + 1
    return rows


def crew_rank(m: dict, key: str):
    v = m["crew"].get(key)
    return (v[0], v[1]) if v else (None, None)


# --------------------------------------------------------------------------- checks

def quarantine_check(new: dict, prev: dict | None, status: str):
    """Reject an unexpectedly empty or shrunken pull for a period that had data."""
    if not prev or not prev.get("machines"):
        return
    pm, nm = len(prev["machines"]), len(new["machines"])
    prows = sum(m["listed"] for m in prev["machines"])
    nrows = sum(m["listed"] for m in new["machines"])
    if nm == 0:
        raise Quarantine(f"{new['season']} {new['period']}: empty pull after {pm} machines")
    if nm < 0.7 * pm:
        raise Quarantine(f"{new['season']} {new['period']}: {nm} machines, was {pm}")
    if status == "active" and nrows < 0.6 * prows:
        raise Quarantine(f"{new['season']} {new['period']}: {nrows} scores, was {prows}")


# --------------------------------------------------------------------------- archive

def archive_dir(root: Path, season: str, period: str) -> Path:
    return root / "archive" / season / period


def snapshots(root: Path, season: str, period: str) -> list[dict]:
    d = archive_dir(root, season, period)
    if not d.exists():
        return []
    out = []
    for f in sorted(d.glob("*.json")):
        s = load(f)
        if s and s.get("schemaVersion") == SCHEMA:
            out.append(s)
    return out


def day_gap(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


# --------------------------------------------------------------------------- events

def _ranks(m: dict) -> dict[str, tuple[int, int, str]]:
    out = {}
    for i, r in enumerate(m["rows"]):
        out.setdefault(r[0], (i + 1, r[2], r[1]))
    for k, v in m["crew"].items():
        out.setdefault(k, (v[0], v[1], k))
    return out


def derive_events(snaps: list[dict], crew: list[str]) -> list[dict]:
    """Events between consecutive snapshots of one period. Never across periods."""
    events: list[dict] = []
    best: dict[tuple, int] = {}
    seen_machines: list[set] = []
    names = {}
    for i, b in enumerate(snaps):
        seen_machines.append({m["id"] for m in b["machines"]})
        bm = {m["id"]: m for m in b["machines"]}
        for m in b["machines"]:
            for r in m["rows"]:
                names[r[0]] = r[1]
        if i == 0:
            for m in b["machines"]:
                for k, (rk, sc, _) in _ranks(m).items():
                    if k in crew:
                        best[(m["id"], k)] = sc
            continue
        a = snaps[i - 1]
        am = {m["id"]: m for m in a["machines"]}
        gap = day_gap(a["localDay"], b["localDay"])
        base = {"season": b["season"], "period": b["period"], "day": b["localDay"], "from": a["localDay"], "gap": gap}

        def ev(kind, m, player, **kw):
            e = {**base, "kind": kind, "machine": m["id"], "title": m["title"], "player": player,
                 "playerName": names.get(player, player), **kw}
            e["crew"] = player in crew or kw.get("other") in crew
            e["id"] = ":".join([b["season"], b["period"], m["id"], player, kind, kw.get("other", ""), b["localDay"]])
            events.append(e)

        # machines confirmed new: absent two checks ago, present in the last two
        if i >= 2:
            for mid in seen_machines[i] & seen_machines[i - 1] - seen_machines[i - 2]:
                m = bm[mid]
                ev("new_machine", m, "", firstSeen=a["localDay"])

        for mid, m in bm.items():
            if mid not in am:
                for k, (rk, sc, _) in _ranks(m).items():
                    if k in crew:
                        best.setdefault((mid, k), sc)
                continue
            pm = am[mid]
            pr, cr = _ranks(pm), _ranks(m)
            for k in crew:
                p, c = pr.get(k), cr.get(k)
                prk, crk = (p[0] if p else None), (c[0] if c else None)
                if crk and crk <= 5 and (prk is None or prk > 5):
                    sixth = m["rows"][5][2] if len(m["rows"]) > 5 else None
                    ev("new_top5", m, k, rank=crk, prevRank=prk, score=c[1], sixth=sixth)
                elif prk and prk <= 5 and (crk is None or crk > 5):
                    ev("lost_top5", m, k, rank=crk, prevRank=prk, score=c[1] if c else None)
                elif prk and crk and crk < prk and crk <= 10:
                    ev("climb", m, k, rank=crk, prevRank=prk, score=c[1])
                if c:
                    prior = best.get((mid, k))
                    if prior is not None and c[1] > prior:
                        ev("personal_best", m, k, rank=crk, prevRank=prk, score=c[1], prevScore=prior)
                    elif prior is None:
                        ev("new_listing", m, k, rank=crk, score=c[1])
                    if prior is None or c[1] > prior:
                        best[(mid, k)] = c[1]
            # changed #1
            if pm["rows"] and m["rows"] and pm["rows"][0][0] != m["rows"][0][0]:
                ev("new_number_one", m, m["rows"][0][0], other=pm["rows"][0][0],
                   otherName=names.get(pm["rows"][0][0], pm["rows"][0][1]), score=m["rows"][0][2],
                   prevScore=pm["rows"][0][2])
            # strict order reversals involving crew, both scores listed in the top 10 both times
            ptop = {r[0]: j for j, r in enumerate(pm["rows"])}
            ctop = {r[0]: j for j, r in enumerate(m["rows"])}
            both = [k for k in ctop if k in ptop]
            for x in both:
                for y in both:
                    if x == y or not (x in crew or y in crew):
                        continue
                    if ptop[x] > ptop[y] and ctop[x] < ctop[y]:
                        ev("pass", m, x, other=y, otherName=names.get(y, y), rank=ctop[x] + 1,
                           prevRank=ptop[x] + 1, score=m["rows"][ctop[x]][2])
    return events


def legacy_events(history: dict | None, tz: ZoneInfo) -> list[dict]:
    """Import the pre-2027 shoutout log with its original meaning (gains only)."""
    out = []
    for e in (history or {}).get("events", []):
        day = parse_ts(e["at"]).astimezone(tz).date().isoformat()
        kind = {"new": "new_top5", "up": "climb"}.get(e.get("kind"))
        if not kind:
            continue
        mid = slugify(e["t"])
        key = player_key(e["u"])
        out.append({"season": "2026", "period": e["q"], "day": day, "from": None, "gap": None, "kind": kind,
                    "machine": mid, "title": e["t"], "player": key, "playerName": e["u"], "rank": e["rank"],
                    "prevRank": e.get("prev"), "score": e.get("score"), "crew": True, "source": "legacy",
                    "id": ":".join(["2026", e["q"], mid, key, kind, "", day])})
    return out


# --------------------------------------------------------------------------- series and milestones

def series_for(snaps: list[dict], crew: list[str]) -> dict:
    days, players = [], {k: {"top5": [], "top10": [], "ones": [], "points": [], "rank": []} for k in crew}
    coverage, coverage10, machines = [], [], []
    for s in snaps:
        days.append(s["localDay"])
        table = {p["key"]: p for p in points_table(s)}
        for k in crew:
            t5 = sum(1 for m in s["machines"] if crew_rank(m, k)[0] and crew_rank(m, k)[0] <= 5)
            t10 = sum(1 for m in s["machines"] if crew_rank(m, k)[0] and crew_rank(m, k)[0] <= 10)
            one = sum(1 for m in s["machines"] if crew_rank(m, k)[0] == 1)
            p = table.get(k)
            players[k]["top5"].append(t5)
            players[k]["top10"].append(t10)
            players[k]["ones"].append(one)
            players[k]["points"].append(p["points"] if p else 0)
            players[k]["rank"].append(p["pos"] if p else None)
        coverage.append(sum(1 for m in s["machines"] if any(v[0] <= 5 for v in m["crew"].values())))
        coverage10.append(sum(1 for m in s["machines"] if any(v[0] <= 10 for v in m["crew"].values())))
        machines.append(len(s["machines"]))
    held_ever = {k: sorted({m["id"] for s in snaps for m in s["machines"]
                            if crew_rank(m, k)[0] and crew_rank(m, k)[0] <= 5}) for k in crew}
    for k in crew:
        players[k]["uniqueTop5"] = held_ever[k]
    return {"days": days, "players": players, "coverage": coverage, "coverage10": coverage10, "machines": machines}


def trends_for(snaps: list[dict]) -> dict:
    """Per machine, per nightly check: fifth-place cutoff and the top-5 lineup."""
    days = [s["localDay"] for s in snaps]
    out: dict[str, dict] = {}
    for i, s in enumerate(snaps):
        for m in s["machines"]:
            t = out.setdefault(m["id"], {"fifth": [None] * len(snaps), "top5": [None] * len(snaps)})
            t["fifth"][i] = m["rows"][4][2] if len(m["rows"]) >= 5 else None
            t["top5"][i] = "|".join(r[0] for r in m["rows"][:5])
    return {"days": days, "machines": out}


def milestones_for(snaps: list[dict], crew: list[str]) -> dict | None:
    if not snaps:
        return None
    held_ever, peak, ones_peak = set(), (0, None, 0), (0, None)
    streak_best = (0, None, None, None)  # days, machine title, from, to
    run: dict[str, tuple[int, str, str]] = {}
    crossings, rosters = [], set()
    prev_day = None
    for s in snaps:
        rosters.add(tuple(s.get("crew") or crew))
        active = len(s["machines"])
        held = {m["id"]: m["title"] for m in s["machines"] if any(v[0] <= 5 for v in m["crew"].values())}
        held_ever.update(held)
        if len(held) > peak[0]:
            peak = (len(held), s["localDay"], active)
        ones = sum(1 for m in s["machines"] if m["rows"] and m["rows"][0][0] in crew)
        if ones > ones_peak[0]:
            ones_peak = (ones, s["localDay"])
        consecutive = prev_day is not None and day_gap(prev_day, s["localDay"]) == 1
        new_run = {}
        for mid, title in held.items():
            n, start, _ = run.get(mid, (0, s["localDay"], title)) if consecutive else (0, s["localDay"], title)
            new_run[mid] = (n + 1, start, title)
            if n + 1 > streak_best[0]:
                streak_best = (n + 1, title, start, s["localDay"])
        run = new_run
        for pct in (25, 50, 75, 100):
            if active and len(held) * 100 >= pct * active and not any(c["pct"] == pct for c in crossings):
                crossings.append({"pct": pct, "day": s["localDay"], "held": len(held), "machines": active})
        prev_day = s["localDay"]
    last = snaps[-1]
    never = [m["title"] for m in last["machines"] if m["id"] not in held_ever]
    cur = sum(1 for m in last["machines"] if any(v[0] <= 5 for v in m["crew"].values()))
    return {
        "trackingSince": snaps[0]["localDay"], "lastDay": last["localDay"], "observations": len(snaps),
        "current": {"held": cur, "machines": len(last["machines"])},
        "uniqueHeld": len(held_ever),
        "peak": {"held": peak[0], "day": peak[1], "machines": peak[2]},
        "longestStreak": {"days": streak_best[0], "title": streak_best[1], "from": streak_best[2], "to": streak_best[3]},
        "mostOnes": {"count": ones_peak[0], "day": ones_peak[1]},
        "neverHeld": never, "crossings": crossings, "rosterChanged": len(rosters) > 1,
    }


# --------------------------------------------------------------------------- badges

BADGES = [
    ("king", "King of Shad", "Reach #1 on any machine.", 1),
    ("triple_crown", "Triple Crown", "Hold three #1s at the same time.", 3),
    ("billionaire", "Billionaire", "Post a score of 1 billion or more on one machine.", 1_000_000_000),
    ("high_roller", "High Roller", "Post a score of 5 billion or more on one machine.", 5_000_000_000),
    ("sniper", "Sniper", "Enter the top 5 at #5, less than 1% ahead of sixth place.", 1),
    ("giant_slayer", "Giant Slayer", "Replace a previous #1 between two back-to-back nightly checks.", 1),
    ("defender", "Defender", "Stay in the top 5 on one machine for 30 nightly checks in a row.", 30),
    ("on_fire", "On Fire", "Set personal bests on 5 different machines within 7 days.", 5),
    ("clean_sweep", "Clean Sweep", "Lead every other crew member on every machine where the whole crew is listed.", 1),
    ("completionist", "Completionist", "Get listed on every active machine.", 1),
]
TEAM_BADGES = [
    ("strength_in_numbers", "Strength in Numbers", "Get the entire crew into one machine's top 10.", 1),
]


def badges_for(season_snaps: list[dict], season_events: list[dict], crew: list[str]) -> dict:
    """Season-scoped badges from verified observations. Earned badges stay earned."""
    res = {k: {} for k in crew}
    team = {}

    def earn(store, bid, day, detail):
        if bid not in store or store[bid].get("day") is None:
            store[bid] = {"day": day, "detail": detail, "progress": None}

    def prog(store, bid, have):
        cur = store.setdefault(bid, {"day": None, "detail": None, "progress": 0})
        if cur["day"] is None:
            cur["progress"] = max(cur["progress"] or 0, have)

    defend_runs: dict[tuple, int] = {}
    prev_days: dict[str, str] = {}
    for s in sorted(season_snaps, key=lambda s: (s["localDay"], s["period"])):
        day = s["localDay"]
        prev_day = prev_days.get(s["period"])
        consecutive = prev_day is not None and day_gap(prev_day, day) == 1
        machines = s["machines"]
        full = [m for m in machines if all(k in m["crew"] for k in crew)]
        for k in crew:
            st = res[k]
            ones = [m for m in machines if crew_rank(m, k)[0] == 1]
            if ones:
                earn(st, "king", day, ones[0]["title"])
            prog(st, "king", len(ones))
            if len(ones) >= 3:
                earn(st, "triple_crown", day, ", ".join(m["title"] for m in ones[:3]))
            prog(st, "triple_crown", len(ones))
            top = max((crew_rank(m, k)[1] or 0 for m in machines), default=0)
            top_m = next((m["title"] for m in machines if crew_rank(m, k)[1] == top), None)
            if top >= 1_000_000_000:
                earn(st, "billionaire", day, top_m)
            if top >= 5_000_000_000:
                earn(st, "high_roller", day, top_m)
            prog(st, "billionaire", top)
            prog(st, "high_roller", top)
            listed = sum(1 for m in machines if k in m["crew"])
            if machines and listed == len(machines):
                earn(st, "completionist", day, f"{listed} of {len(machines)} machines")
            prog(st, "completionist", listed)
            if full and all(min(m["crew"], key=lambda c: m["crew"][c][0]) == k for m in full):
                earn(st, "clean_sweep", day, f"{len(full)} machines with the whole crew listed")
            best_run = 0
            for m in machines:
                rk = crew_rank(m, k)[0]
                key = (s["season"], s["period"], m["id"], k)
                defend_runs[key] = (defend_runs.get(key, 0) + 1 if consecutive else 1) if rk and rk <= 5 else 0
                if defend_runs[key] >= 30:
                    earn(st, "defender", day, m["title"])
                best_run = max(best_run, defend_runs[key])
            prog(st, "defender", best_run)
        for m in machines:
            top10 = {r[0] for r in m["rows"][:10]}
            if all(k in top10 for k in crew):
                earn(team, "strength_in_numbers", day, m["title"])
        prev_days[s["period"]] = day
    # event-based badges, only from back-to-back checks
    evs = sorted((e for e in season_events if e.get("gap") == 1), key=lambda e: e["day"])
    for e in evs:
        k = e["player"]
        if k not in res:
            continue
        if e["kind"] == "new_top5" and e["rank"] == 5 and e.get("sixth"):
            margin = e["score"] - e["sixth"]
            if 0 < margin * 100 < e["sixth"]:
                earn(res[k], "sniper", e["day"], e["title"])
        if e["kind"] == "new_number_one" and e.get("other") and e["other"] != k:
            earn(res[k], "giant_slayer", e["day"], f"{e['title']}, replacing {e.get('otherName')}")
    for k in crew:
        pbs = [e for e in evs if e["kind"] == "personal_best" and e["player"] == k]
        best = 0
        for i, e in enumerate(pbs):
            window = {x["machine"] for x in pbs if 0 <= day_gap(x["day"], e["day"]) < 7}
            best = max(best, len(window))
            if len(window) >= 5:
                earn(res[k], "on_fire", e["day"], f"{len(window)} machines")
        prog(res[k], "on_fire", best)
    return {"players": res, "team": team}


# --------------------------------------------------------------------------- awards

AWARDS = {
    "mvp": ("MVP", "Most location points at close."),
    "king": ("The King", "Most #1s at close."),
    "crew_hero": ("Crew Hero", "Most machines at close where they're the only crew member in the top 5."),
    "specialist": ("The Specialist", "Biggest percentage lead over a positive second-place score at close."),
    "closer": ("The Closer", "Most distinct machines newly entered in the top 5."),
    "most_improved": ("Most Improved", "Biggest total rank gain from first listing to close on comparable machines."),
    "iron_grip": ("Iron Grip", "Longest uninterrupted observed run at #1."),
    "comeback": ("Comeback Kid", "Most verified returns to the top 5 after losing a spot."),
    "rivalry": ("Biggest Rivalry", "Most strict lead reversals between one pair."),
}


def plural(n, word, many=None):
    return f"{n:g} {word if n == 1 else (many or word + 's')}"


def _winners(scores: dict[str, float]):
    pos = {k: v for k, v in scores.items() if v and v > 0}
    if not pos:
        return [], None
    top = max(pos.values())
    return sorted(k for k, v in pos.items() if v == top), top


def awards_for(snaps: list[dict], events: list[dict], crew: list[str], start: str) -> dict:
    """Quarter awards from the closing observation, plus history-based ones when tracked from the start."""
    close = snaps[-1]
    first = snaps[0]
    tracked_from_start = day_gap(start[:10], first["localDay"]) <= 3
    out = {"closingDay": close["localDay"], "window": {"from": first["localDay"], "to": close["localDay"]},
           "observations": len(snaps), "trackedFromStart": tracked_from_start, "awards": [], "unsupported": []}

    def add(aid, scores, fmt):
        winners, val = _winners(scores)
        if winners:
            out["awards"].append({"id": aid, "name": AWARDS[aid][0], "rule": AWARDS[aid][1],
                                  "winners": winners, "value": val, "label": fmt(val)})

    table = {p["key"]: p for p in points_table(close)}
    add("mvp", {k: table.get(k, {}).get("points", 0) for k in crew}, lambda v: plural(v, "point"))
    add("king", {k: sum(1 for m in close["machines"] if crew_rank(m, k)[0] == 1) for k in crew},
        lambda v: plural(v, "#1", "#1s"))
    hero = {k: 0 for k in crew}
    for m in close["machines"]:
        inside = [k for k in crew if crew_rank(m, k)[0] and crew_rank(m, k)[0] <= 5]
        if len(inside) == 1:
            hero[inside[0]] += 1
    add("crew_hero", hero, lambda v: plural(v, "machine"))
    spec = {}
    for m in close["machines"]:
        if len(m["rows"]) > 1 and m["rows"][0][0] in crew and m["rows"][1][2] > 0:
            lead = (m["rows"][0][2] - m["rows"][1][2]) / m["rows"][1][2]
            spec[m["rows"][0][0]] = max(spec.get(m["rows"][0][0], 0), round(lead * 100, 1))
    add("specialist", spec, lambda v: f"{v}% lead")
    pe = [e for e in events if e.get("source") != "legacy"]
    if tracked_from_start and len(snaps) >= 2:
        add("closer", {k: len({e["machine"] for e in pe if e["kind"] == "new_top5" and e["player"] == k})
                       for k in crew}, lambda v: plural(v, "machine"))
        gains = {k: 0 for k in crew}
        for m in close["machines"]:
            for k in crew:
                end = crew_rank(m, k)[0]
                firsts = [crew_rank(mm, k)[0] for s in snaps for mm in s["machines"]
                          if mm["id"] == m["id"] and crew_rank(mm, k)[0]]
                if end and firsts and firsts[0] > end:
                    gains[k] += firsts[0] - end
        add("most_improved", gains, lambda v: plural(v, "place") + " gained")
        lost = {}
        back = {k: 0 for k in crew}
        for e in sorted(pe, key=lambda e: e["day"]):
            if e["kind"] == "lost_top5":
                lost[(e["player"], e["machine"])] = True
            elif e["kind"] == "new_top5" and lost.pop((e["player"], e["machine"]), False):
                back[e["player"]] = back.get(e["player"], 0) + 1
        add("comeback", back, lambda v: plural(v, "recovery", "recoveries"))
    else:
        out["unsupported"] += ["closer", "most_improved", "comeback"]
    if len(snaps) >= 2:
        grip = {k: 0 for k in crew}
        run: dict[tuple, int] = {}
        prev = None
        for s in snaps:
            consecutive = prev is not None and day_gap(prev, s["localDay"]) == 1
            for m in s["machines"]:
                k = m["rows"][0][0] if m["rows"] else None
                for c in crew:
                    key = (m["id"], c)
                    run[key] = (run.get(key, 0) + 1 if consecutive else 1) if k == c else 0
                    grip[c] = max(grip[c], run[key])
            prev = s["localDay"]
        add("iron_grip", grip, lambda v: plural(v, "daily check"))
        pairs: dict[tuple, int] = {}
        for e in pe:
            if e["kind"] == "pass":
                pr = tuple(sorted([e["player"], e["other"]]))
                pairs[pr] = pairs.get(pr, 0) + 1
        if pairs:
            top = max(pairs.values())
            best = sorted(p for p, v in pairs.items() if v == top)
            out["awards"].append({"id": "rivalry", "name": AWARDS["rivalry"][0], "rule": AWARDS["rivalry"][1],
                                  "pairs": [list(p) for p in best], "value": top, "label": plural(top, "lead change")})
    else:
        out["unsupported"] += ["iron_grip", "rivalry"]
    return out


def year_recap(year_snap: dict, crew: list[str], final: bool) -> dict:
    table = {p["key"]: p for p in points_table(year_snap)}
    winners, val = _winners({k: table.get(k, {}).get("points", 0) for k in crew})
    return {"final": final, "day": year_snap["localDay"],
            "goat": {"name": "The GOAT", "rule": "Most location points from each player's best score per machine across the year.",
                     "winners": winners, "value": val, "label": f"{val} points" if val else None}}


# --------------------------------------------------------------------------- legacy file

def legacy_data(raw: dict[str, list], crew: list[str], fetched: str) -> dict:
    """The pre-2027 data.json contract, kept for /classic/ and old bookmarks."""
    all_scores: dict[str, list] = {}
    for rows in raw.values():
        for t, _, s in rows:
            all_scores.setdefault(t, []).append(s)
    data = {"q": {}, "y": {}}
    for q, rows in raw.items():
        g = group_rows(rows)
        data["q"][q] = {}
        for m in g.values():
            arr = m["rows"]
            c = {}
            for i, (k, n, s, _) in enumerate(arr):
                if k in crew and k not in c:
                    c[k] = [i + 1, s, sum(1 for x in all_scores[m["title"]] if x > s) + 1, len(all_scores[m["title"]])]
            data["q"][q][m["title"]] = {"n": len(arr), "t5": [[n, s] for _, n, s, _ in arr[:5]],
                                        "t10": [[n, s] for _, n, s, _ in arr[:10]],
                                        "s10": arr[9][2] if len(arr) >= 10 else None, "c": c}
    ym = build_year(raw)
    for m in ym.values():
        lst = m["rows"]
        c = {}
        for i, (k, n, s, q) in enumerate(lst):
            if k in crew and k not in c:
                c[k] = [i + 1, s, q]
        data["y"][m["title"]] = {"t5": [[n, s, q] for _, n, s, q in lst[:5]], "t10": [[n, s, q] for _, n, s, q in lst[:10]],
                                 "s10": lst[9][2] if len(lst) >= 10 else None, "c": c, "n": len(lst)}
    data["players"] = {}
    for q, rows in raw.items():
        per = {}
        for t, _, _ in rows:
            per[t] = per.get(t, 0) + 1
        data["players"][q] = {"n": len({player_key(n) for _, n, _ in rows}),
                              "capped": sum(1 for v in per.values() if v >= 100)}
    data["players"]["Y"] = {"n": len({player_key(n) for rows in raw.values() for _, n, _ in rows}),
                            "capped": sum(v["capped"] for v in data["players"].values())}
    data["fetched"] = fetched
    return data


# --------------------------------------------------------------------------- main run

def run(root: Path, fetch=http_fetch, now: datetime | None = None, log=print, live_only: bool = False) -> dict:
    """One run. Returns a summary. Raises only if nothing valid could be published.

    live_only (every scheduled run): seasons whose every configured quarter was already final
    are reused from the last build without asking Stern; only the current season is pulled.
    Use live_only=False (refresh.py --full) to rebuild everything.
    """
    root = Path(root)
    cfg = load(root / "config.json")
    tz = ZoneInfo(cfg["location"].get("timeZone", "America/New_York"))
    now = now or datetime.now(timezone.utc)
    local_day = now.astimezone(tz).date().isoformat()
    generation = now.strftime("%Y%m%dT%H%M%SZ")
    crew = [player_key(c) for c in cfg["crew"]]
    aliases = cfg.get("machineAliases") or {}
    prev_manifest = load(root / "data" / "manifest.json") or {}
    summary = {"generation": generation, "localDay": local_day, "periods": [], "warnings": []}

    stage = root / ".stage"
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir()

    seasons_out = []
    any_good = False
    raw_by_season: dict[str, dict | None] = {}
    reused: dict[str, dict] = {}
    for season, quarters in sorted(cfg["seasons"].items()):
        prev_season = next((x for x in prev_manifest.get("seasons", []) if x["id"] == season), None)
        if live_only and prev_season and any(quarters.values()) and all(
                p.get("status") == "final" and p.get("file") and (root / p["file"]).exists()
                for p in prev_season["periods"] if quarters.get(p["id"])):
            periods = []
            for p in prev_season["periods"]:
                e = dict(p)
                if e.get("file"):
                    e["kept"] = True
                    dump(stage / e["file"], load(root / e["file"]))
                    any_good = True
                periods.append(e)
            seasons_out.append({"id": season, "periods": periods})
            raw_by_season[season] = None
            reused[season] = prev_season
            summary["periods"].append(f"{season}: finished, reused without asking Stern")
            continue
        season_periods = []
        raw_by_season[season] = {}
        for q in QUARTERS:
            code = quarters.get(q)
            entry = {"id": q, "status": "awaiting", "file": None}
            prev_file = root / "data" / season / f"{q}.json"
            prev_pub = load(prev_file)
            if not code:
                entry["note"] = "Waiting for Stern to publish this quarter's leaderboard."
                season_periods.append(entry)
                continue
            meta = None
            try:
                meta = resolve_period(fetch, season, q, code, now, tz)
                entry.update({k: meta[k] for k in ("name", "start", "stop", "status")})
                if meta["status"] == "upcoming":
                    entry["note"] = "Not started yet."
                    season_periods.append(entry)
                    continue
                rows = fetch_rows(fetch, meta)
                if not rows and prev_pub and prev_pub.get("machines"):
                    raise Quarantine(f"{season} {q}: no scores, but the last good pull had some")
                grouped = group_rows(rows, aliases)
                period = build_period(grouped, crew, {"season": season, "period": q, "status": meta["status"],
                                                      "name": meta["name"], "start": meta["start"], "stop": meta["stop"],
                                                      "observedAt": now.isoformat(), "localDay": local_day,
                                                      "generation": generation, "crew": crew})
                quarantine_check(period, prev_pub, meta["status"])
                raw_by_season[season][q] = rows
                dump(stage / "data" / season / f"{q}.json", period)
                entry["file"] = f"data/{season}/{q}.json"
                entry["machines"] = len(period["machines"])
                any_good = True
                # one snapshot per period per Eastern day; final quarters need only their closing state
                adir = archive_dir(root, season, q)
                existing = sorted(adir.glob("*.json")) if adir.exists() else []
                last_snap = load(existing[-1]) if existing else None
                if meta["status"] == "active" or not last_snap or last_snap.get("status") != "final":
                    dump(stage / "archive" / season / q / f"{local_day}.json", for_archive(period))
                summary["periods"].append(f"{season} {q} {meta['status']}: {len(period['machines'])} machines")
            except (Unverified, Quarantine, ConnectionError) as e:
                summary["warnings"].append(str(e))
                log(f"WARNING {e}")
                if prev_pub:
                    entry.update({"status": meta["status"] if meta else prev_pub.get("status", "final"), "name": prev_pub.get("name"),
                                  "start": prev_pub.get("start"), "stop": prev_pub.get("stop"),
                                  "file": f"data/{season}/{q}.json", "machines": len(prev_pub.get("machines", [])),
                                  "stale": True, "lastGood": prev_pub.get("localDay"),
                                  "pendingFinal": bool(meta and meta["status"] == "final" and prev_pub.get("status") != "final")})
                    dump(stage / "data" / season / f"{q}.json", prev_pub)
                    any_good = True
                    # keep the year aggregate honest: rebuild this quarter's rows from what we kept is not
                    # possible (public files are top 10 only), so the year file is reused below.
                    raw_by_season[season][q] = None
                elif isinstance(e, Unverified):
                    entry["status"] = "unverified"
                    entry["note"] = "The configured leaderboard code doesn't match this quarter. Check config.json."
                else:
                    entry["status"] = "unavailable"
            season_periods.append(entry)
        seasons_out.append({"id": season, "periods": season_periods})

    if not any_good:
        shutil.rmtree(stage)
        raise Quarantine("No valid period could be built; keeping the last good build.")

    # year aggregates and everything derived from the archive
    events_all = legacy_events(load(root / "history.json"), tz)
    for so in seasons_out:
        season = so["id"]
        raw = raw_by_season[season]
        if raw is None:
            ps = reused[season]
            if ps.get("year") and (root / ps["year"]["file"]).exists():
                dump(stage / ps["year"]["file"], load(root / ps["year"]["file"]))
                so["year"] = {**ps["year"], "kept": True, "status": "final"}
            continue
        have = {q: r for q, r in raw.items() if r is not None}
        if any(r is None for r in raw.values()):
            prev_year = load(root / "data" / season / "Y.json")
            if prev_year:
                dump(stage / "data" / season / "Y.json", prev_year)
                so["year"] = {"file": f"data/{season}/Y.json", "stale": True, "lastGood": prev_year.get("localDay")}
        elif have:
            statuses = [p["status"] for p in so["periods"]]
            season_final = all(s == "final" for s in statuses)
            ym = build_year(have)
            year = build_period(ym, crew, {"season": season, "period": "Y", "status": "final" if season_final else "active",
                                           "name": f"{season} year", "observedAt": now.isoformat(),
                                           "localDay": local_day, "generation": generation, "crew": crew})
            dump(stage / "data" / season / "Y.json", year)
            so["year"] = {"file": f"data/{season}/Y.json", "status": year["status"]}
            ydir = archive_dir(root, season, "Y")
            ex = sorted(ydir.glob("*.json")) if ydir.exists() else []
            last = load(ex[-1]) if ex else None
            if not season_final or not last or last.get("status") != "final":
                dump(stage / "archive" / season / "Y" / f"{local_day}.json", for_archive(year))

    # merge staged snapshots over the archive view for derivations (archive itself moves at publish)
    def snaps_with_stage(season, period):
        by_day = {s["localDay"]: s for s in snapshots(root, season, period)}
        for s in snapshots(stage, season, period):
            by_day[s["localDay"]] = s
        return [by_day[d] for d in sorted(by_day)]

    for so in seasons_out:
        season = so["id"]
        series, milestones, season_snaps, season_events = {}, {}, [], []
        awards = (load(root / "data" / season / "awards.json") or {}).get("quarters", {})
        for p in so["periods"] + ([{"id": "Y"}] if so.get("year") else []):
            snaps = snaps_with_stage(season, p["id"])
            if not snaps:
                continue
            series[p["id"]] = series_for(snaps, crew)
            milestones[p["id"]] = milestones_for(snaps, crew)
            if p["id"] == "Y":
                continue
            dump(stage / "data" / season / f"trends-{p['id']}.json", {"generation": generation, **trends_for(snaps)})
            p["trends"] = f"data/{season}/trends-{p['id']}.json"
            evs = derive_events(snaps, crew)
            season_events += evs
            season_snaps += snaps
            # a quarter past its end date is settled: awards come from its last observation
            if p.get("status") == "final":
                frozen = awards.get(p["id"])
                if not frozen or not frozen.get("frozen"):
                    awards[p["id"]] = {**awards_for(snaps, evs, crew, p["start"]), "frozen": True}
            elif snaps:
                awards.pop(p["id"], None)
        # crew days at the location: days a crew score improved or appeared (crew only, by design)
        for pid, ser in series.items():
            for k in crew:
                days = sorted({e["day"] for e in season_events if e["player"] == k
                               and e["kind"] in ("personal_best", "new_listing")
                               and (pid == "Y" or e["period"] == pid)})
                if k in ser["players"]:
                    ser["players"][k]["activeDays"] = len(days)
                    ser["players"][k]["lastActive"] = days[-1] if days else None
        events_all += season_events
        tracked = series and min((s["days"][0] for s in series.values() if s["days"]), default=None)
        dump(stage / "data" / season / "series.json", {"generation": generation, "trackingSince": tracked,
                                                       "periods": series})
        dump(stage / "data" / season / "milestones.json", {"generation": generation, "periods": milestones})
        badges = badges_for(season_snaps, season_events, crew)
        dump(stage / "data" / season / "achievements.json", {
            "generation": generation, "trackingSince": tracked,
            "catalog": [{"id": b[0], "name": b[1], "rule": b[2], "need": b[3]} for b in BADGES],
            "teamCatalog": [{"id": b[0], "name": b[1], "rule": b[2], "need": b[3]} for b in TEAM_BADGES],
            **badges})
        recap = None
        ysn = snaps_with_stage(season, "Y")
        if ysn:
            settled = all(p.get("status") == "final" for p in so["periods"] if p.get("file"))
            recap = year_recap(ysn[-1], crew, settled and all(p.get("file") for p in so["periods"]))
        dump(stage / "data" / season / "awards.json", {"generation": generation, "quarters": awards, "year": recap})
        so["series"] = f"data/{season}/series.json"
        so["milestones"] = f"data/{season}/milestones.json"
        so["achievements"] = f"data/{season}/achievements.json"
        so["awards"] = f"data/{season}/awards.json"

    # events: dedupe by id, keep recent window plus every legacy item
    cutoff = (date.fromisoformat(local_day) - timedelta(days=EVENT_DAYS)).isoformat()
    seen, events = set(), []
    for e in sorted(events_all, key=lambda e: (e["day"], e["kind"], e["machine"], e["player"])):
        if e["id"] in seen:
            continue
        seen.add(e["id"])
        if e["day"] >= cutoff:
            events.append(e)
    dump(stage / "data" / "events.json", {"generation": generation, "events": events})

    # latest available quarter
    latest = None
    for so in seasons_out:
        for p in so["periods"]:
            if p.get("file") and p["status"] in ("active", "final"):
                latest = {"season": so["id"], "period": p["id"]}
    tracking = [s for so in seasons_out for s in [load(stage / so["series"]) or {}] if s.get("trackingSince")]
    manifest = {
        "schemaVersion": SCHEMA, "generation": generation, "observedAt": now.isoformat(), "localDay": local_day,
        "location": cfg["location"], "crew": crew, "seasons": seasons_out, "latest": latest,
        "events": "data/events.json", "legacySince": "2026-10-21",
        "historyStart": cfg.get("historyStart"),
        "machinePhotos": cfg.get("machinePhotos") or {},
        "trackingSince": min((s["trackingSince"] for s in tracking), default=None),
        "warnings": summary["warnings"],
    }
    dump(stage / "data" / "manifest.json", manifest, pretty=True)

    # legacy contract for 2026 (classic page): only when all four 2026 quarters were pulled fresh
    raw26 = raw_by_season.get("2026") or {}
    if raw26 and all(raw26.get(q) for q in QUARTERS):
        dump(stage / "data.json", legacy_data(raw26, crew, now.isoformat()))

    validate_stage(stage)
    publish_stage(root, stage)
    summary["latest"] = latest
    return summary


def validate_stage(stage: Path):
    """Every file the manifest names exists, parses and belongs to this generation."""
    m = load(stage / "data" / "manifest.json")
    if not m:
        raise Quarantine("manifest missing from staged build")
    files = [m["events"]]
    for so in m["seasons"]:
        files += [p["file"] for p in so["periods"] if p.get("file")]
        files += [so[k] for k in ("series", "milestones", "achievements", "awards") if so.get(k)]
        if so.get("year"):
            files.append(so["year"]["file"])
    for f in files:
        d = load(stage / f)
        if d is None:
            raise Quarantine(f"staged file {f} is missing or unreadable")


def publish_stage(root: Path, stage: Path):
    """Move staged files into place together. Archive snapshots are added, never removed."""
    for src in sorted(stage.rglob("*")):
        if src.is_file():
            dst = root / src.relative_to(stage)
            dst.parent.mkdir(parents=True, exist_ok=True)
            os.replace(src, dst)
    shutil.rmtree(stage)
