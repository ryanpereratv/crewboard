/* Crew Board logic: pure functions shared by the page and the Node tests.
   Every number the page shows comes from these rules (brief pages 5, 6, 10). */
(function (root) {
  'use strict';

  const CLOSE_PCT = 35;

  // (F - S) / F <= 35%, in exact integer arithmetic. Never divides by a missing cutoff.
  function isClose(best, cutoff) {
    if (best == null || cutoff == null || cutoff <= 0) return false;
    return (cutoff - best) * 100 <= CLOSE_PCT * cutoff;
  }

  // Rank and score of a player on one machine, from the top-10 rows or the crew map.
  function entry(m, key) {
    for (let i = 0; i < m.rows.length; i++) {
      if (m.rows[i][0] === key) return { rank: i + 1, score: m.rows[i][2], q: m.rows[i][3] || null, name: m.rows[i][1] };
    }
    const c = (m.crew && m.crew[key]) || (m.more && m.more[key]);
    return c ? { rank: c[0], score: c[1], q: c[2] || null, name: key } : null;
  }

  function crewEntries(m, crew) {
    const out = [];
    for (const k of crew) {
      const e = entry(m, k);
      if (e) out.push(Object.assign({ key: k }, e));
    }
    return out.sort((a, b) => a.rank - b.rank);
  }

  function cutoff(m, place) {
    return m.rows.length >= place ? m.rows[place - 1][2] : null;
  }

  // held | close | far | unlisted | open  (open: fewer than `place` scores listed)
  function status(m, crew, place) {
    place = place || 5;
    const ce = crewEntries(m, crew);
    const best = ce[0];
    if (best && best.rank <= place) return 'held';
    if (m.rows.length < place && m.listed < place) return 'open';
    if (!best) return 'unlisted';
    return isClose(best.score, cutoff(m, place)) ? 'close' : 'far';
  }

  function coverage(period, crew, place) {
    const counts = { held: 0, close: 0, far: 0, unlisted: 0, open: 0 };
    const segments = [];
    for (const m of period.machines) {
      const s = status(m, crew, place);
      counts[s]++;
      segments.push({ id: m.id, title: m.title, status: s });
    }
    const order = { held: 0, close: 1, far: 2, open: 3, unlisted: 4 };
    segments.sort((a, b) => order[a.status] - order[b.status] || a.title.localeCompare(b.title));
    return { total: period.machines.length, counts, segments,
             remaining: counts.far + counts.unlisted + counts.open };
  }

  // Attack: not held, best listed crew score S against fifth place F, sorted by (F - S) / F.
  function attack(period, crew, place) {
    place = place || 5;
    const targets = [], open = [], unlisted = [];
    for (const m of period.machines) {
      const st = status(m, crew, place);
      if (st === 'held') continue;
      if (st === 'open') { open.push({ m, openPlaces: place - m.rows.length, best: crewEntries(m, crew)[0] || null }); continue; }
      if (st === 'unlisted') { unlisted.push({ m, cutoff: cutoff(m, place) }); continue; }
      const best = crewEntries(m, crew)[0];
      const F = cutoff(m, place);
      targets.push({ m, best, cutoff: F, toTie: F - best.score, pct: (F - best.score) / F, status: st });
    }
    targets.sort((a, b) => a.pct - b.pct || a.m.title.localeCompare(b.m.title));
    unlisted.sort((a, b) => a.m.title.localeCompare(b.m.title));
    return { targets, open, unlisted };
  }

  function cushionLabel(c) {
    if (c == null) return 'unknown';
    if (c < 0.05) return 'critical';
    if (c < 0.10) return 'vulnerable';
    if (c < 0.25) return 'watch';
    return 'comfortable';
  }

  // Defend: held machines, highest crew score S against sixth place, smallest cushion first.
  function defend(period, crew) {
    const out = [];
    for (const m of period.machines) {
      const ce = crewEntries(m, crew);
      if (!ce.length || ce[0].rank > 5) continue;
      const S = ce[0].score;
      const sixth = m.rows.length >= 6 ? m.rows[5][2] : null;
      const cushion = sixth == null || S <= 0 ? null : (S - sixth) / S;
      out.push({ m, best: ce[0], holders: ce.filter(e => e.rank <= 5), sixth, cushion,
                 margin: sixth == null ? null : S - sixth, label: cushionLabel(cushion) });
    }
    out.sort((a, b) => (a.cushion == null) - (b.cushion == null) || (a.cushion - b.cushion) || a.m.title.localeCompare(b.m.title));
    return out;
  }

  // Reclaim: machines lost this period (from verified nightly events) and not held now.
  function reclaim(period, crew, events) {
    const lost = new Map();
    for (const e of events || []) {
      if (e.kind !== 'lost_top5' || e.season !== period.season || e.period !== period.period) continue;
      if (!lost.has(e.machine) || lost.get(e.machine).day < e.day) lost.set(e.machine, e);
    }
    const out = [];
    for (const m of period.machines) {
      const e = lost.get(m.id);
      if (!e || status(m, crew) === 'held') continue;
      const best = crewEntries(m, crew)[0] || null;
      const F = cutoff(m, 5);
      out.push({ m, lostEvent: e, best, cutoff: F,
                 pct: best && F ? (F - best.score) / F : null, toTie: best && F ? F - best.score : null });
    }
    out.sort((a, b) => (a.pct == null) - (b.pct == null) || a.pct - b.pct);
    return out;
  }

  // Location leaderboard: 11 - rank for places 1-10; points, then #1s, then top 5s; shared competition ranks.
  function pointsTable(period) {
    const P = new Map();
    for (const m of period.machines) {
      m.rows.slice(0, 10).forEach((r, i) => {
        let p = P.get(r[0]);
        if (!p) { p = { key: r[0], name: r[1], points: 0, ones: 0, top5: 0, top10: 0, placements: [] }; P.set(r[0], p); }
        p.points += 10 - i; if (i === 0) p.ones++; if (i < 5) p.top5++; p.top10++;
        p.placements.push({ id: m.id, title: m.title, rank: i + 1, score: r[2], points: 10 - i, q: r[3] || null });
      });
    }
    const rows = [...P.values()].sort((a, b) => b.points - a.points || b.ones - a.ones || b.top5 - a.top5 ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    rows.forEach((p, i) => {
      const prev = rows[i - 1];
      p.pos = prev && prev.points === p.points && prev.ones === p.ones && prev.top5 === p.top5 ? prev.pos : i + 1;
      p.placements.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
    });
    return rows;
  }

  function pointsSummary(period, table) {
    const awarded = table.reduce((s, p) => s + p.points, 0);
    return { players: period.listedPlayers, capped: period.cappedMachines > 0, topTen: table.length,
             machines: period.machines.length, possible: 55 * period.machines.length, awarded };
  }

  // First n positions plus any crew, keeping equal ranks together at the cutoff and marking gaps.
  function leaderboardSlice(table, crew, n) {
    if (!table.length) return [];
    const lastPos = table[Math.min(n, table.length) - 1].pos;
    const out = [];
    let prevIndex = -1;
    table.forEach((p, i) => {
      if (p.pos <= lastPos || crew.includes(p.key)) {
        if (prevIndex >= 0 && i - prevIndex > 1) out.push({ gap: i - prevIndex - 1 });
        out.push(p); prevIndex = i;
      }
    });
    return out;
  }

  function crewStandings(period, crew, table) {
    const t = new Map(table.map(p => [p.key, p]));
    const list = crew.map(k => {
      let top5 = 0, ones = 0, top10 = 0, listed = 0, name = k;
      for (const m of period.machines) {
        const e = entry(m, k);
        if (!e) continue;
        listed++; if (e.rank === 1) ones++; if (e.rank <= 5) top5++; if (e.rank <= 10) top10++;
        if (e.name && e.name !== k) name = e.name;
      }
      const p = t.get(k);
      return { key: k, name, top5, ones, top10, listed, points: p ? p.points : 0, pos: p ? p.pos : null };
    });
    list.sort((a, b) => b.top5 - a.top5 || b.ones - a.ones || b.top10 - a.top10 || a.key.localeCompare(b.key));
    const lead = list.length ? list[0].top5 : 0;
    list.forEach(p => { p.leader = lead > 0 && p.top5 === lead; });
    return list;
  }

  function playerProfile(period, key, table) {
    const p = table.find(x => x.key === key) || null;
    const machines = [];
    for (const m of period.machines) {
      const e = entry(m, key);
      if (e) machines.push({ m, rank: e.rank, score: e.score, q: e.q, points: e.rank <= 10 ? 11 - e.rank : 0,
                             status: e.rank <= 5 ? 'held' : (isClose(e.score, cutoff(m, 5)) ? 'close' : 'far') });
    }
    machines.sort((a, b) => a.rank - b.rank || a.m.title.localeCompare(b.m.title));
    const ranks = machines.map(x => x.rank);
    return {
      key, entry: p, machines, listed: machines.length, activeMachines: period.machines.length,
      ones: ranks.filter(r => r === 1).length, top5: ranks.filter(r => r <= 5).length,
      top10: ranks.filter(r => r <= 10).length,
      billions: machines.filter(x => x.score >= 1e9).length,
      averageRank: ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null,
    };
  }

  // Head-to-head: machines where both players are listed; closest battles under 5% of the higher score.
  function headToHead(period, a, b) {
    const rows = [];
    let wins = 0, losses = 0, ties = 0, excluded = 0;
    for (const m of period.machines) {
      const ea = entry(m, a), eb = entry(m, b);
      if (!ea || !eb) { if (ea || eb) excluded++; continue; }
      const hi = Math.max(ea.score, eb.score);
      const diff = Math.abs(ea.score - eb.score);
      const result = ea.score > eb.score ? 'win' : ea.score < eb.score ? 'loss' : 'tie';
      if (result === 'win') wins++; else if (result === 'loss') losses++; else ties++;
      rows.push({ m, a: ea, b: eb, result, diff, pct: hi > 0 ? diff / hi : 0, close: hi > 0 && diff / hi < 0.05 });
    }
    rows.sort((x, y) => x.pct - y.pct);
    return { wins, losses, ties, excluded, rows, overlap: rows.length };
  }

  function machineDetail(m, crew) {
    const ce = crewEntries(m, crew).map(e => {
      const above = e.rank > 1 && e.rank - 2 < m.rows.length ? m.rows[e.rank - 2] : null;
      const F = cutoff(m, 5), T = cutoff(m, 10);
      return Object.assign(e, {
        nextScore: above ? above[2] : null, nextName: above ? above[1] : null,
        toNext: above ? above[2] - e.score : null,
        toFifth: e.rank > 5 && F != null ? F - e.score : null,
        toTenth: e.rank > 10 && T != null ? T - e.score : null,
      });
    });
    return { first: cutoff(m, 1), fifth: cutoff(m, 5), sixth: cutoff(m, 6), tenth: cutoff(m, 10),
             crew: ce, crewListed: ce.length, crewSize: crew.length, best: ce[0] || null };
  }

  // 7-day cutoff change and 30-day lineup volatility from nightly observations.
  function machineTrend(trends, id, day) {
    const t = trends && trends.machines && trends.machines[id];
    if (!t) return null;
    const days = trends.days;
    const i = days.lastIndexOf(day) >= 0 ? days.lastIndexOf(day) : days.length - 1;
    const back = new Date(Date.parse(days[i] + 'T12:00:00Z') - 7 * 864e5).toISOString().slice(0, 10);
    const j = days.indexOf(back);
    const week = j >= 0 && t.fifth[i] != null && t.fifth[j] != null
      ? { from: days[j], to: days[i], before: t.fifth[j], after: t.fifth[i], change: (t.fifth[i] - t.fifth[j]) / t.fifth[j] }
      : null;
    const since = new Date(Date.parse(days[i] + 'T12:00:00Z') - 30 * 864e5).toISOString().slice(0, 10);
    let changes = 0, compared = 0;
    for (let k = 1; k <= i; k++) {
      if (days[k] < since) continue;
      if (t.top5[k] == null || t.top5[k - 1] == null) continue;
      const gap = (Date.parse(days[k]) - Date.parse(days[k - 1])) / 864e5;
      if (gap !== 1) continue;
      compared++;
      if (t.top5[k] !== t.top5[k - 1]) changes++;
    }
    return { week, lineup: compared ? { changes, compared, from: since, to: days[i] } : null };
  }

  // ----- formatting
  const fmt = n => n == null ? '–' : Math.round(n).toLocaleString('en-US');
  const short = n => n == null ? '–' : n >= 1e9 ? (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B'
    : n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : fmt(n);
  const pct = (x, d) => x == null ? '–' : (x * 100).toFixed(d == null ? 1 : d) + '%';
  const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : (many || one + 's')}`;
  const initials = name => {
    const s = String(name || '?').replace(/[^A-Za-z0-9]/g, '');
    return (s.slice(0, 2) || '?').toUpperCase();
  };

  const L = { CLOSE_PCT, isClose, entry, crewEntries, cutoff, status, coverage, attack, defend, reclaim,
    cushionLabel, pointsTable, pointsSummary, leaderboardSlice, crewStandings, playerProfile, headToHead,
    machineDetail, machineTrend, fmt, short, pct, plural, initials };
  if (typeof module !== 'undefined' && module.exports) module.exports = L; else root.CBLogic = L;
})(typeof self !== 'undefined' ? self : this);
