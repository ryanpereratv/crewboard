// Logic tests against the Dec 30, 2026 Q4 reference (brief page 10). Run: node tests/logic.test.js
const assert = require('assert');
const L = require('../assets/logic.js');
const legacy = require('./fixtures/legacy-data-2026-12-30.json');
const CREW = ['ORYAN', 'MRPKM', 'YUNGLION666', 'MALINAV'];
const slug = t => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function fromLegacy(q) {
  const machines = Object.entries(legacy.q[q]).map(([title, v]) => ({
    id: slug(title), title, listed: v.n, capped: v.n >= 100,
    rows: v.t10.map(([n, s]) => [n.toUpperCase(), n, s]),
    crew: Object.fromEntries(Object.entries(v.c).map(([k, x]) => [k, [x[0], x[1]]])),
  }));
  return { season: '2026', period: q, machines, listedPlayers: legacy.players[q].n, cappedMachines: legacy.players[q].capped };
}

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const p = fromLegacy('Q4');

test('reference coverage: 29 machines, 12 held, 10 close, 7 remaining', () => {
  const c = L.coverage(p, CREW, 5);
  assert.deepStrictEqual([c.total, c.counts.held, c.counts.close, c.remaining], [29, 12, 10, 7]);
});
test('Stranger Things target', () => {
  const t = L.attack(p, CREW).targets.find(t => t.m.id === 'stranger-things');
  assert.strictEqual(t.best.key, 'ORYAN'); assert.strictEqual(t.best.rank, 6);
  assert.strictEqual(t.cutoff, 314447350); assert.strictEqual(t.toTie, 42354280);
  assert.strictEqual(L.pct(t.pct), '13.5%');
  assert.strictEqual(L.attack(p, CREW).targets[0].m.id, 'stranger-things');
});
test('points: ORYAN 7th with 60, 73 top-ten players, 1,595 possible', () => {
  const t = L.pointsTable(p);
  const o = t.find(x => x.key === 'ORYAN');
  assert.deepStrictEqual([o.pos, o.points], [7, 60]);
  const s = L.pointsSummary(p, t);
  assert.deepStrictEqual([s.topTen, s.possible, s.players, s.capped], [73, 1595, 382, true]);
  assert.ok(s.awarded <= s.possible);
});
test('ORYAN holds seven top fives', () => {
  assert.strictEqual(L.crewStandings(p, CREW, L.pointsTable(p)).find(x => x.key === 'ORYAN').top5, 7);
});
test('35% boundary', () => {
  assert.strictEqual(L.isClose(65, 100), true);
  assert.strictEqual(L.isClose(64990, 100000), false);
  assert.strictEqual(L.isClose(5, null), false);
});
test('empty fifth slot is open, never divided', () => {
  const q = { machines: [{ id: 'x', title: 'X', listed: 3, rows: [['A', 'a', 9], ['B', 'b', 8], ['C', 'c', 7]], crew: {} }] };
  assert.strictEqual(L.status(q.machines[0], CREW), 'open');
  const a = L.attack(q, CREW);
  assert.strictEqual(a.targets.length, 0); assert.strictEqual(a.open[0].openPlaces, 2);
});
test('tie at fifth, no sixth', () => {
  const m = { id: 'y', title: 'Y', listed: 5, rows: [['A','a',9],['B','b',8],['C','c',7],['ORYAN','Oryan',6],['E','e',6]], crew: { ORYAN: [4, 6] } };
  const d = L.defend({ machines: [m] }, CREW)[0];
  assert.strictEqual(d.sixth, null); assert.strictEqual(d.label, 'unknown');
});
test('cushion labels', () => {
  assert.deepStrictEqual([0.049, 0.05, 0.099, 0.1, 0.249, 0.25].map(L.cushionLabel),
    ['critical', 'vulnerable', 'vulnerable', 'watch', 'watch', 'comfortable']);
});
test('shared competition ranks and alphabetical display', () => {
  const t = L.pointsTable({ machines: [
    { id: 'a', title: 'A', rows: [['ZED', 'zed', 9], ['AMY', 'amy', 8]] },
    { id: 'b', title: 'B', rows: [['AMY', 'amy', 9], ['ZED', 'zed', 8]] },
    { id: 'c', title: 'C', rows: [['BOB', 'bob', 9]] }] });
  assert.deepStrictEqual(t.map(x => [x.name, x.pos]), [['amy', 1], ['zed', 1], ['bob', 3]]);
});
test('leaderboard slice keeps ties at the cutoff and crew beyond it', () => {
  const t = L.pointsTable(p);
  const sl = L.leaderboardSlice(t, CREW, 25);
  const last25 = t[24].pos;
  assert.ok(sl.filter(r => !r.gap).every(r => r.pos <= last25 || CREW.includes(r.key)));
  assert.ok(sl.some(r => r.gap)); assert.ok(sl.some(r => r.key === 'YUNGLION666'));
  assert.strictEqual(sl.filter(r => !r.gap && r.pos === last25).length, t.filter(r => r.pos === last25).length);
});
test('head-to-head counts only shared machines', () => {
  const h = L.headToHead(p, 'ORYAN', 'MALINAV');
  assert.strictEqual(h.wins + h.losses + h.ties, h.overlap);
  assert.ok(h.rows.every(r => r.a && r.b));
});
test('missing player and empty period', () => {
  assert.strictEqual(L.playerProfile(p, 'NOBODY', L.pointsTable(p)).listed, 0);
  const e = { machines: [], listedPlayers: 0, cappedMachines: 0 };
  assert.strictEqual(L.coverage(e, CREW).total, 0);
  assert.deepStrictEqual(L.pointsTable(e), []);
});
test('long numbers format', () => {
  assert.strictEqual(L.fmt(11000000000), '11,000,000,000');
  assert.strictEqual(L.short(11000000000), '11B');
});
test('fifth crew member', () => {
  const c5 = CREW.concat(['FALDEZ']);
  assert.ok(L.coverage(p, c5).counts.held >= 12);
});
console.log(`${passed} logic tests passed`);
