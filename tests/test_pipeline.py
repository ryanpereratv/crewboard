"""Pipeline tests with a fake Stern feed. Run: python -m unittest discover -s tests -v"""
import json
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import pipeline as P  # noqa: E402

CREW = ["ORYAN", "MRPKM", "YUNGLION666", "MALINAV"]
LEGACY = json.load(open(ROOT / "tests" / "fixtures" / "legacy-data-2026-12-30.json"))


class FakeStern:
    """Serves leaderboard details and scores the way Stern's feed does."""

    def __init__(self):
        self.boards = {}
        self.fail = set()

    def add(self, code, name, start, stop, scores):
        self.boards[code] = {"name": name, "start": start, "stop": stop, "scores": scores}

    def __call__(self, url):
        code = url.split("event_code=")[1].split("&")[0] if "event_code=" in url else url.rstrip("/").split("/")[-1]
        if code in self.fail:
            raise ConnectionError("simulated outage")
        b = self.boards.get(code)
        if "event_code=" not in url:
            if not b:
                return {"detail": "Resource not found"}
            return {"success": True, "data": {"name": b["name"], "start_date": b["start"], "stop_date": b["stop"]}}
        if not b:
            return {"success": False, "message": "Leaderboard Event Not Found"}
        state = url.split("event_state=")[1]
        now_active = state == "current"
        titles = sorted({s[0] for s in b["scores"]})
        return {"success": True, "leaderboard": {
            "code": code, "name": b["name"], "titles": [{"title_name": t} for t in titles],
            "scores": [{"title_name": t, "username": n, "initials": "", "score": s} for t, n, s in b["scores"]],
            "_state": now_active}}


def scores_from_legacy(q):
    out = []
    for title, v in LEGACY["q"][q].items():
        for n, s in v["t10"]:
            out.append((title, n, s))
        for k, (rank, score, *_rest) in v["c"].items():
            if rank > 10:
                out.append((title, k.title(), score))
    return out


def make_repo(fake, seasons=None, crew=CREW):
    d = Path(tempfile.mkdtemp())
    cfg = {"location": {"id": 15594, "name": "Leaderboard Shad", "city": "Jacksonville, FL",
                        "timeZone": "America/New_York"},
           "crew": crew, "seasons": seasons or {"2026": {"Q4": "Q4CODE"}}, "machineAliases": {}}
    (d / "config.json").write_text(json.dumps(cfg))
    return d


def q4_fake(scores=None):
    f = FakeStern()
    f.add("Q4CODE", "Leaderboard Shad Q4 2026", "2026-10-01T04:01:00Z", "2027-01-01T10:59:00Z",
          scores if scores is not None else scores_from_legacy("Q4"))
    return f


NIGHT = datetime(2026, 12, 30, 7, 7, tzinfo=timezone.utc)


class TestMath(unittest.TestCase):
    def test_close_boundary(self):
        self.assertTrue(P.is_close(65, 100))        # exactly 35% short
        self.assertFalse(P.is_close(64_990, 100_000))  # 35.01% short
        self.assertFalse(P.is_close(10, None))      # empty fifth slot: never divide by a missing cutoff
        self.assertFalse(P.is_close(10, 0))

    def test_points_and_shared_ranks(self):
        period = {"machines": [
            {"rows": [["A", "a", 9], ["B", "b", 8]], "crew": {}},
            {"rows": [["B", "b", 9], ["A", "a", 8]], "crew": {}},
            {"rows": [["C", "c", 9]], "crew": {}},
            {"rows": [["D", "d", 9]], "crew": {}},
        ]}
        t = P.points_table(period)
        self.assertEqual([(p["key"], p["points"], p["pos"]) for p in t],
                         [("A", 19, 1), ("B", 19, 1), ("C", 10, 3), ("D", 10, 3)])

    def test_case_insensitive_identity_and_tie_order(self):
        g = P.group_rows([("M", "Faldez", 5), ("M", "zed", 7), ("M", "FALDEZ", 7)])
        rows = g["m"]["rows"]
        self.assertEqual([r[1] for r in rows], ["zed", "FALDEZ"])  # tie keeps source order; casing duplicate merged
        self.assertEqual(rows[1][2], 7)

    def test_slugs(self):
        self.assertEqual(P.slugify("Star Wars: Fall of the Empire"), "star-wars-fall-of-the-empire")
        self.assertEqual(P.slugify("Pokémon"), "pokemon")
        self.assertEqual(P.slugify("Batman '66"), "batman-66")


class TestFixture(unittest.TestCase):
    """The Dec 30, 2026 Q4 reference from the brief (page 10)."""

    def setUp(self):
        self.repo = make_repo(q4_fake())
        P.run(self.repo, fetch=q4_fake(), now=NIGHT, log=lambda *_: None)
        self.q4 = json.load(open(self.repo / "data" / "2026" / "Q4.json"))

    def tearDown(self):
        shutil.rmtree(self.repo)

    def test_reference_totals(self):
        ms = self.q4["machines"]
        held = [m for m in ms if any(v[0] <= 5 for v in m["crew"].values())]
        close = [m for m in ms if m not in held and len(m["rows"]) >= 5 and
                 P.is_close(max((v[1] for v in m["crew"].values()), default=None), m["rows"][4][2])]
        self.assertEqual((len(ms), len(held), len(close)), (29, 12, 10))
        t = {p["key"]: p for p in P.points_table(self.q4)}
        self.assertEqual((t["ORYAN"]["pos"], t["ORYAN"]["points"]), (7, 60))
        self.assertEqual(len(t), 73)
        self.assertEqual(55 * len(ms), 1595)

    def test_stranger_things(self):
        m = next(m for m in self.q4["machines"] if m["id"] == "stranger-things")
        rank, score = m["crew"]["ORYAN"]
        fifth = m["rows"][4][2]
        self.assertEqual((rank, score, fifth, fifth - score), (6, 272093070, 314447350, 42354280))
        self.assertEqual(round((fifth - score) / fifth * 100, 1), 13.5)


def q4_entry(repo):
    m = json.load(open(repo / "data" / "manifest.json"))
    return next(p for p in m["seasons"][0]["periods"] if p["id"] == "Q4")


class TestRuns(unittest.TestCase):
    def setUp(self):
        self.fake = q4_fake()
        self.repo = make_repo(self.fake)

    def tearDown(self):
        shutil.rmtree(self.repo)

    def run_at(self, when):
        return P.run(self.repo, fetch=self.fake, now=when, log=lambda *_: None)

    def events(self):
        return json.load(open(self.repo / "data" / "events.json"))["events"]

    def test_rerun_is_idempotent(self):
        self.run_at(NIGHT)
        # next night: ORYAN climbs into the top 5 on Stranger Things
        self.fake.boards["Q4CODE"]["scores"].append(("Stranger Things", "Oryan", 320_000_000))
        self.run_at(NIGHT + timedelta(days=1))
        first = self.events()
        ach1 = json.load(open(self.repo / "data" / "2026" / "achievements.json"))
        self.run_at(NIGHT + timedelta(days=1, minutes=30))   # same Eastern day, run again
        self.assertEqual(self.events(), first)
        ach2 = json.load(open(self.repo / "data" / "2026" / "achievements.json"))
        self.assertEqual(ach1["players"], ach2["players"])
        kinds = [(e["kind"], e["machine"]) for e in first if e["player"] == "ORYAN"]
        self.assertIn(("new_top5", "stranger-things"), kinds)
        self.assertIn(("personal_best", "stranger-things"), kinds)
        self.assertEqual(len(list((self.repo / "archive" / "2026" / "Q4").glob("*.json"))), 2)

    def test_failed_night_keeps_last_good_and_makes_no_loss_events(self):
        self.run_at(NIGHT)
        before = json.load(open(self.repo / "data" / "2026" / "Q4.json"))
        self.fake.fail.add("Q4CODE")
        s = self.run_at(NIGHT + timedelta(days=1))
        self.assertTrue(s["warnings"])
        self.assertEqual(json.load(open(self.repo / "data" / "2026" / "Q4.json")), before)
        self.assertTrue(q4_entry(self.repo)["stale"])
        self.assertEqual(len(list((self.repo / "archive" / "2026" / "Q4").glob("*.json"))), 1)
        self.assertFalse([e for e in self.events() if e["kind"] == "lost_top5"])

    def test_empty_pull_is_quarantined(self):
        self.run_at(NIGHT)
        self.fake.boards["Q4CODE"]["scores"] = []
        self.run_at(NIGHT + timedelta(days=1))
        self.assertTrue(q4_entry(self.repo)["stale"])
        self.assertEqual(len(list((self.repo / "archive" / "2026" / "Q4").glob("*.json"))), 1)

    def test_shrunken_pull_is_quarantined(self):
        self.run_at(NIGHT)
        keep = {"Godzilla", "Jaws"}
        self.fake.boards["Q4CODE"]["scores"] = [s for s in self.fake.boards["Q4CODE"]["scores"] if s[0] in keep]
        s = self.run_at(NIGHT + timedelta(days=1))
        self.assertTrue(q4_entry(self.repo)["stale"] and s["warnings"])

    def test_removed_machine_makes_no_loss(self):
        self.run_at(NIGHT)
        self.fake.boards["Q4CODE"]["scores"] = [s for s in self.fake.boards["Q4CODE"]["scores"] if s[0] != "Jaws"]
        self.run_at(NIGHT + timedelta(days=1))
        self.assertFalse([e for e in self.events() if e["kind"] == "lost_top5" and e["machine"] == "jaws"])

    def test_zero_score_is_valid(self):
        self.fake.boards["Q4CODE"]["scores"].append(("Jaws", "Zero", 0))
        self.run_at(NIGHT)
        self.assertEqual(q4_entry(self.repo)["status"], "active")

    def test_bad_score_is_quarantined(self):
        self.fake.boards["Q4CODE"]["scores"].append(("Jaws", "Bad", "12"))
        with self.assertRaises(P.Quarantine):   # the only period is invalid, so nothing is published
            self.run_at(NIGHT)
        self.assertFalse((self.repo / "data" / "manifest.json").exists())

    def test_quarter_ends_switches_to_past_feed(self):
        when = datetime(2027, 1, 2, 7, 7, tzinfo=timezone.utc)
        s = self.run_at(when)
        self.assertEqual(q4_entry(self.repo)["status"], "final")
        self.assertTrue(s["periods"])


class TestSeasons(unittest.TestCase):
    def test_wrong_code_for_quarter_is_unverified(self):
        fake = q4_fake()
        fake.add("NEWCODE", "Leaderboard Shad Q4 2026", "2026-10-01T04:01:00Z", "2027-01-01T10:59:00Z", [])
        repo = make_repo(fake, seasons={"2026": {"Q4": "Q4CODE"}, "2027": {"Q1": "NEWCODE"}})
        P.run(repo, fetch=fake, now=NIGHT, log=lambda *_: None)
        m = json.load(open(repo / "data" / "manifest.json"))
        q1 = next(p for s in m["seasons"] if s["id"] == "2027" for p in s["periods"] if p["id"] == "Q1")
        self.assertEqual(q1["status"], "unverified")
        shutil.rmtree(repo)

    def test_new_season_starts_with_baseline_not_losses(self):
        fake = q4_fake()
        fake.add("Q1CODE", "Leaderboard Shad Q1 2027", "2027-01-01T11:00:00Z", "2027-04-01T03:59:00Z",
                 [("Godzilla", "Oryan", 5)])
        repo = make_repo(fake, seasons={"2026": {"Q4": "Q4CODE"}, "2027": {"Q1": "Q1CODE"}})
        P.run(repo, fetch=fake, now=datetime(2027, 1, 2, 7, 7, tzinfo=timezone.utc), log=lambda *_: None)
        m = json.load(open(repo / "data" / "manifest.json"))
        self.assertEqual(m["latest"], {"season": "2027", "period": "Q1"})
        evs = json.load(open(repo / "data" / "events.json"))["events"]
        self.assertFalse([e for e in evs if e["kind"] == "lost_top5"])
        shutil.rmtree(repo)

    def test_fifth_crew_member(self):
        fake = q4_fake()
        repo = make_repo(fake, crew=CREW + ["FALDEZ"])
        P.run(repo, fetch=fake, now=NIGHT, log=lambda *_: None)
        q4 = json.load(open(repo / "data" / "2026" / "Q4.json"))
        self.assertTrue(any("FALDEZ" in m["crew"] for m in q4["machines"]))
        shutil.rmtree(repo)


class TestLiveOnly(unittest.TestCase):
    def test_hourly_check_skips_finished_seasons(self):
        fake = q4_fake()
        fake.add("Q1CODE", "Leaderboard Shad Q1 2027", "2027-01-01T11:00:00Z", "2027-04-01T03:59:00Z",
                 [("Godzilla", "Oryan", 5), ("Jaws", "Faldez", 9)])
        # Q4 2026 has ended by Jan 2, so the season counts as finished
        fake.boards["Q4CODE"]["stop"] = "2027-01-01T10:59:00Z"
        repo = make_repo(fake, seasons={"2026": {"Q4": "Q4CODE"}, "2027": {"Q1": "Q1CODE"}})
        t0 = datetime(2027, 1, 2, 7, 7, tzinfo=timezone.utc)
        P.run(repo, fetch=fake, now=t0, log=lambda *_: None)
        asked = []

        def counting(url):
            asked.append(url)
            return fake(url)
        fake.boards["Q1CODE"]["scores"].append(("Jaws", "Oryan", 20))
        P.run(repo, fetch=counting, now=t0 + timedelta(hours=14), log=lambda *_: None, live_only=True)
        self.assertTrue(asked and all("Q4CODE" not in u for u in asked))
        self.assertEqual(len(asked), 2)
        m = json.load(open(repo / "data" / "manifest.json"))
        s26 = next(s for s in m["seasons"] if s["id"] == "2026")
        q4 = next(p for p in s26["periods"] if p["id"] == "Q4")
        self.assertTrue(q4["kept"] and q4["status"] == "final")
        self.assertTrue(s26["year"]["kept"])
        q1 = json.load(open(repo / "data" / "2027" / "Q1.json"))
        self.assertEqual(next(m for m in q1["machines"] if m["id"] == "jaws")["crew"]["ORYAN"][0], 1)
        shutil.rmtree(repo)


if __name__ == "__main__":
    unittest.main()
