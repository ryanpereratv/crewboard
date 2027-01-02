/* Crew Board app. Reads the generated JSON files and renders four destinations:
   Home, Machines, Players and Leaderboard (+ Activity). Brief pages 4-8 and 12. */
(function () {
  'use strict';
  const L = window.CBLogic;
  const TZ = 'America/New_York';
  const STALE_HOURS = 36;
  const PERIODS = ['Q1', 'Q2', 'Q3', 'Q4', 'Y'];
  const STATUS_WORD = { final: 'Final', active: 'In progress', awaiting: 'Not started', upcoming: 'Not started',
    unverified: 'Not available', unavailable: 'Not available' };
  // seeded crew order ORYAN, MRPKM, YUNGLION666, MALINAV -> blue, yellow, purple, teal (Dec 30 prototype)
  const PCOLORS = ['var(--p1)', 'var(--p3)', 'var(--p4)', 'var(--p2)', 'var(--p5)'];
  const PHEX = ['#41BBFF', '#FFB800', '#C59BFF', '#57DFB0', '#FF9148'];
  const NAV = [
    ['home', 'Home', 'M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
    ['machines', 'Machines', 'M5 3h14v18H5zM8 7h8M8 11h8M9 15a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
    ['players', 'Players', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 20c0-3-1.5-5-4-5.6'],
    ['leaderboard', 'Leaderboard', 'M4 21V11h5v10M10 21V5h5v16M16 21v-7h5v7'],
  ];

  const S = { manifest: null, files: new Map(), mixed: false, renderSeq: 0 };

  // ---------------------------------------------------------------- DOM helper (text is never parsed as HTML)
  function el(tag, attrs, ...kids) {
    const ns = ['svg', 'path', 'circle', 'line', 'polyline', 'rect', 'text', 'g', 'title'].includes(tag);
    const n = ns ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.setAttribute('class', v);
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const k of kids.flat(Infinity)) {
      if (k == null || k === false) continue;
      n.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    }
    return n;
  }
  const svgIcon = d => el('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, el('path', { d }));

  // ---------------------------------------------------------------- time
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const df = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const dfy = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  const when = iso => dtf.format(new Date(iso)) + ' ET';
  const day = d => d ? df.format(new Date(d + 'T12:00:00Z')) : '';
  const dayY = d => d ? dfy.format(new Date(d + 'T12:00:00Z')) : '';

  // ---------------------------------------------------------------- data
  async function fetchJSON(path, opts) {
    const r = await fetch(path, opts);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }
  async function loadManifest() {
    S.manifest = await fetchJSON('data/manifest.json?t=' + Date.now(), { cache: 'no-store' });
    // files kept from an earlier night on purpose (a failed or pending quarter) carry their own generation
    S.kept = new Set(S.manifest.seasons.flatMap(s => s.periods.filter(p => p.stale || p.kept).map(p => p.file)
      .concat(s.year && (s.year.stale || s.year.kept) ? [s.year.file] : [])));
    return S.manifest;
  }
  // Files are fetched by generation so one page never mixes two nights.
  async function file(path) {
    if (!path) return null;
    const gen = S.manifest.generation;
    const key = path + '@' + gen;
    if (S.files.has(key)) return S.files.get(key);
    const p = (async () => {
      let d = await fetchJSON(`${path}?g=${gen}`);
      if (d.generation && d.generation !== gen && !(S.kept && S.kept.has(path))) {
        d = await fetchJSON(`${path}?g=${gen}&r=${Date.now()}`, { cache: 'reload' });
        if (d.generation && d.generation !== gen) S.mixed = true;
      }
      return d;
    })();
    S.files.set(key, p);
    try { return await p; } catch (e) { S.files.delete(key); throw e; }
  }
  const optional = path => file(path).catch(() => null);

  // ---------------------------------------------------------------- routes  #view/id?season=2026&q=Q4&...
  function parse() {
    const raw = location.hash.replace(/^#/, '');
    const [path, qs] = raw.split('?');
    const parts = (path || '').split('/').filter(Boolean).map(decodeURIComponent);
    let view = parts[0] || 'home';
    if (view === 'crew') view = 'home';
    if (!['home', 'machines', 'players', 'leaderboard', 'activity'].includes(view)) view = 'home';
    return { view, id: parts[1] || null, sub: parts[2] || null, params: new URLSearchParams(qs || '') };
  }
  function seasonInfo(id) { return S.manifest.seasons.find(s => s.id === id); }
  function periodEntry(season, q) {
    const s = seasonInfo(season);
    if (!s) return null;
    if (q === 'Y') return s.year && s.year.file ? Object.assign({ id: 'Y', status: s.year.status || 'active' }, s.year) : null;
    return s.periods.find(p => p.id === q) || null;
  }
  const available = (season, q) => { const p = periodEntry(season, q); return !!(p && p.file); };
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function recall(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  function resolveScope(params) {
    let season = params.get('season'), q = (params.get('q') || '').toUpperCase();
    if (season && q && available(season, q)) return { season, q, explicit: true };
    // no period in the link: always open on the latest quarter (links inside the site carry their period)
    const l = S.manifest.latest;
    return l ? { season: l.season, q: l.period } : null;
  }
  let scope = null;
  function href(view, id, extra) {
    const p = new URLSearchParams();
    if (scope) { p.set('season', scope.season); p.set('q', scope.q); }
    for (const [k, v] of Object.entries(extra || {})) if (v != null && v !== '') p.set(k, v);
    const path = [view].concat(id ? [encodeURIComponent(id)] : []).join('/');
    return '#' + path + '?' + p.toString();
  }
  // Replace the current entry (filters, expanded rows) without adding history.
  function replace(view, id, extra) {
    history.replaceState(history.state, '', href(view, id, extra));
    render({ keepScroll: true });
  }

  // remember scroll per history entry so Back restores it
  let scrollTimer = null;
  addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => history.replaceState(Object.assign({}, history.state, { y: scrollY }), '', location.href), 120);
  }, { passive: true });
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  // ---------------------------------------------------------------- context
  async function context() {
    const r = parse();
    scope = resolveScope(r.params);
    if (!scope) return { r, empty: true };
    let entry = periodEntry(scope.season, scope.q);
    const events = await optional(S.manifest.events);
    let period = await optional(entry.file), fallback = null;
    if (!period) {   // keep the page useful: fall back to the newest period that still loads
      const wanted = periodName(scope.season, scope.q);
      for (const s of S.manifest.seasons.slice().reverse()) {
        for (const q of PERIODS.slice().reverse()) {
          const e = periodEntry(s.id, q);
          if (!e || !e.file || (s.id === scope.season && q === scope.q)) continue;
          period = await optional(e.file);
          if (period) { scope = { season: s.id, q }; entry = e; fallback = `${wanted} couldn't be loaded, so this shows ${periodName(s.id, q)}. Try again later.`; break; }
        }
        if (period) break;
      }
      if (!period) throw new Error('no period loads');
    }
    const crew = S.manifest.crew;
    const table = L.pointsTable(period);
    PROFILED = new Set(period.profiled || []);
    const season = seasonInfo(scope.season);
    const showQ = scope.q === 'Y' && new Set(period.machines.flatMap(m => m.rows.map(r => r[3]).filter(Boolean))).size > 1;
    return { r, entry, period, fallback, showQ, events: (events && events.events) || [], crew, table, season };
  }
  const crewIndex = k => Math.max(0, S.manifest.crew.indexOf(k));
  let PROFILED = new Set();
  const hasProfile = k => isCrew(k) || PROFILED.has(k);
  const isCrew = k => S.manifest.crew.includes(k);
  function displayName(ctx, k) {
    const t = ctx.table.find(p => p.key === k);
    if (t) return t.name;
    for (const m of ctx.period.machines) { const e = L.entry(m, k); if (e && e.name && e.name !== k) return e.name; }
    return k;
  }
  function avatar(k, name, big) {
    const i = isCrew(k) ? crewIndex(k) : -1;
    return el('span', { class: 'avatar' + (big ? ' lg' : ''), style: { color: i >= 0 ? PCOLORS[i % PCOLORS.length] : 'var(--muted)' },
      'aria-hidden': 'true' }, L.initials(name || k));
  }
  const periodName = (season, q) => q === 'Y' ? `${season} year` : `${q} ${season}`;

  // ---------------------------------------------------------------- header
  function renderChrome(ctx) {
    const loc = S.manifest.location;
    document.getElementById('venue').textContent = `${loc.name} · ${loc.city}`;
    for (const box of [document.getElementById('bnav'), document.getElementById('desk-nav')]) {
      box.replaceChildren(...NAV.map(([v, label, d]) => {
        const a = el('a', { href: href(v), 'aria-current': ctx.r.view === v || (ctx.r.view === 'activity' && v === 'home') ? 'page' : null },
          svgIcon(d), el('span', {}, label));
        return box.id === 'bnav' ? el('li', {}, a) : a;
      }));
    }
    const bar = document.getElementById('seasonbar');
    if (!scope) { bar.replaceChildren(); return; }
    const seasons = S.manifest.seasons.filter(s => s.periods.some(p => p.file));
    const periods = el('div', { class: 'periods', role: 'group', 'aria-label': 'Period' },
      PERIODS.map(q => {
        const e = periodEntry(scope.season, q);
        const ok = !!(e && e.file);
        const word = q === 'Y' ? (e ? (e.status === 'final' ? 'Final' : 'So far') : 'Not available') : STATUS_WORD[(e && e.status) || 'awaiting'];
        return el('button', { class: 'pbtn', type: 'button', disabled: !ok, 'aria-pressed': String(scope.q === q),
          'aria-label': `${q === 'Y' ? 'Year' : q} ${scope.season}, ${word}`, title: word,
          onclick: () => { scope.q = q; replace(ctx.r.view, ctx.r.id, keepParams(ctx)); } },
        q === 'Y' ? 'Year' : q);
      }),
      el('label', { class: 'sr', for: 'season-select' }, 'Season'),
      el('select', { class: 'yearsel', id: 'season-select', onchange: ev => {
        const s = ev.target.value;
        const q = available(s, scope.q) ? scope.q : (seasonInfo(s).periods.filter(p => p.file).pop() || {}).id;
        scope = { season: s, q }; replace(ctx.r.view, ctx.r.id, keepParams(ctx));
      } }, seasons.map(s => el('option', { value: s.id, selected: s.id === scope.season }, s.id))));
    const observed = new Date(S.manifest.observedAt);
    const ageH = (Date.now() - observed.getTime()) / 36e5;
    const e = ctx.entry;
    const words = PERIODS.slice(0, 4).map(q => { const p = periodEntry(scope.season, q); return `${q} ${STATUS_WORD[(p && p.status) || 'awaiting'].toLowerCase()}`; });
    const status = el('p', { class: 'pstatus' },
      el('span', {}, el('b', {}, periodName(scope.season, scope.q)), ' · ',
        scope.q === 'Y' ? (e.status === 'final' ? 'Final' : 'Best score per player, all quarters so far') : STATUS_WORD[e.status]),
      el('span', {}, `Updated ${when(S.manifest.observedAt)}`),
      ageH > STALE_HOURS ? el('span', { class: 'stale', role: 'status' }, `No successful update for ${Math.floor(ageH)} hours`) : null,
      e.stale ? el('span', { class: 'stale' }, e.pendingFinal ? `Final standings from the last check before it ended (${day(e.lastGood)})` : `Showing the last good pull from ${day(e.lastGood)}`) : null,
      S.mixed ? el('span', { class: 'stale' }, 'Some files are from a different update. Refresh in a minute.') : null,
      el('span', { class: 'sr' }, words.join(', ')));
    bar.replaceChildren(periods, status);
  }
  function keepParams(ctx) {
    const keep = {};
    for (const k of ['tab', 'f', 's', 'top', 'a', 'b', 'close', 'all', 'metric', 'cmp', 'w', 'who']) {
      const v = ctx.r.params.get(k); if (v) keep[k] = v;
    }
    return keep;
  }

  // ---------------------------------------------------------------- shared pieces
  function sectionHead(title, aside) { return el('div', { class: 'section-h' }, el('h2', {}, title), aside || null); }
  function statusPill(st) {
    const words = { held: 'Top 5', close: 'Within reach', far: 'Far', unlisted: 'Unlisted', open: 'Open places' };
    return el('span', { class: `pill s-${st}` }, words[st]);
  }
  function machineLink(m, extra) { return href('machines', m.id, extra); }
  function playerLink(k) { return href('players', k); }

  function coverageCard(ctx, place) {
    const c = L.coverage(ctx.period, ctx.crew, place);
    const legend = [['held', 'held'], ['close', 'close'], ['remaining', 'remaining']];
    const count = { held: c.counts.held, close: c.counts.close, remaining: c.remaining };
    const seg = el('div', { class: 'segs', role: 'img', 'aria-label': `${c.counts.held} held, ${c.counts.close} close, ${c.remaining} remaining of ${c.total} machines` },
      c.segments.map(s => el('i', { class: 'bg-' + s.status, title: `${s.title}: ${s.status}` })));
    return el('section', { class: 'card challenge', 'aria-labelledby': 'cc-h' },
      el('img', { class: 'ball', src: 'assets/pinball.svg', alt: '' }),
      el('p', { class: 'label', id: 'cc-h' }, 'Crew challenge'),
      c.total ? [
        el('div', { class: 'hero' }, el('span', { class: 'v num' }, String(c.counts.held)), el('span', { class: 'of num' }, `/ ${c.total}`)),
        el('p', { class: 'hero-cap' }, 'Machines with a crew member in the ', el('b', {}, `top ${place}`)),
        seg,
        el('div', { class: 'legend' }, legend.map(([k, w]) => el('a', { href: href('machines', null, { tab: 'browse', f: k === 'remaining' ? 'remaining' : k, top: place === 10 ? '10' : null }) },
          el('span', { class: 'dot bg-' + (k === 'remaining' ? 'far' : k) }), `${count[k]} ${w}`))),
      ] : el('p', { class: 'hero-cap' }, 'Waiting for scores.'));
  }

  function eventText(e) {
    const who = e.playerName || e.player;
    const m = e.title;
    switch (e.kind) {
      case 'new_number_one': return [el('b', {}, who), ' took #1 on ', el('b', {}, m), e.otherName ? ` from ${e.otherName}` : ''];
      case 'new_top5': return [el('b', {}, who), ` entered the top 5 at #${e.rank} on `, el('b', {}, m), e.prevRank ? ` (was #${e.prevRank})` : ''];
      case 'lost_top5': return [el('b', {}, who), ' dropped out of the top 5 on ', el('b', {}, m), e.rank ? ` (now #${e.rank})` : ' (no longer listed)'];
      case 'climb': return [el('b', {}, who), ` climbed from #${e.prevRank} to #${e.rank} on `, el('b', {}, m)];
      case 'personal_best': return [el('b', {}, who), ' set a personal best on ', el('b', {}, m), `: ${L.fmt(e.score)}`];
      case 'pass': return [el('b', {}, who), ' passed ', el('b', {}, e.otherName || e.other), ' on ', el('b', {}, m), ` (now #${e.rank})`];
      case 'new_listing': return [el('b', {}, who), ' got listed on ', el('b', {}, m), ` at #${e.rank}`];
      case 'new_machine': return ['New machine at the location: ', el('b', {}, m)];
      default: return [who, ' ', e.kind, ' ', m];
    }
  }
  const PRIORITY = { new_number_one: 0, lost_top5: 1, new_top5: 2, climb: 3, pass: 4, personal_best: 5, new_listing: 6, new_machine: 7 };
  const ICON = { new_number_one: '#1', lost_top5: '↓', new_top5: '5', climb: '↑', pass: '»', personal_best: 'PB', new_listing: '+', new_machine: '+' };

  // Combine related changes for one player on one machine in one check into one card.
  function groupEvents(evs) {
    const groups = new Map();
    for (const e of evs) {
      const k = [e.day, e.machine, e.kind === 'new_machine' ? '' : e.player].join('|');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    return [...groups.values()].map(g => { g.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind]); return g; })
      .sort((a, b) => (b[0].day > a[0].day) - (b[0].day < a[0].day) || PRIORITY[a[0].kind] - PRIORITY[b[0].kind]);
  }
  function eventCard(ctx, g) {
    const e = g[0];
    const big = e.kind === 'new_number_one' && isCrew(e.player);
    const range = e.gap > 1 ? `Seen between ${day(e.from)} and ${day(e.day)}` : `Seen ${day(e.day)}`;
    return el('div', { class: 'card evt' + (big ? ' big' : '') },
      el('span', { class: 'icon-badge', 'aria-hidden': 'true' }, ICON[e.kind] || '•'),
      el('div', {},
        el('p', { class: 'what' }, eventText(e)),
        g.slice(1).map(x => el('p', { class: 'when' }, eventText(x))),
        el('p', { class: 'when' }, e.source === 'legacy' ? `${day(e.day)} · from the earlier shoutout log` : range)),
      el('div', { style: { display: 'grid', gap: '4px', justifyItems: 'end' } },
        e.machine && e.kind !== 'new_machine' && available(e.season, e.period)
          ? el('a', { class: 'linkbtn', href: href('machines', e.machine, { season: e.season, q: e.period }), 'aria-label': `Open ${e.title}` }, 'Open') : null,
        big ? el('button', { class: 'linkbtn', type: 'button', onclick: () => openShare(ctx, e) }, 'Share') : null));
  }

  // ---------------------------------------------------------------- Home
  function viewHome(ctx) {
    const place = ctx.r.params.get('top') === '10' ? 10 : 5;
    const cov = coverageCard(ctx, place);
    const under = el('div', { class: 'under' },
      el('p', { class: 'meta' }, `Updated ${when(S.manifest.observedAt)}`),
      el('button', { class: 'linkbtn', type: 'button', onclick: () => replace('home', null, { top: place === 5 ? '10' : null }) },
        place === 5 ? 'View top 10 ⇄' : 'View top 5 ⇄'));

    // overnight summary: the latest nightly check only
    const last = S.manifest.localDay;
    const tonight = ctx.events.filter(e => e.source !== 'legacy' && e.day === last && (e.crew || e.kind === 'new_machine'));
    const groups = groupEvents(tonight);
    const tracking = S.manifest.trackingSince;
    let summary;
    if (!tracking || tracking === last) {
      const recent = ctx.events.filter(e => e.source === 'legacy' && Date.parse(e.day) >= Date.parse(last) - 7 * 864e5);
      summary = el('div', { class: 'card quiet' }, el('p', { class: 'meta' },
        `Nightly tracking started ${day(tracking || last)}. Overnight changes show after the next check.`,
        recent.length ? ` ${L.plural(recent.length, 'move')} in the last 7 days from the earlier shoutout log.` : ''),
        el('a', { class: 'linkbtn', href: href('activity') }, 'Activity'));
    } else if (!groups.length) {
      summary = el('div', { class: 'card quiet' }, el('p', { class: 'meta' }, `No crew changes yet on ${day(last)}.`),
        el('a', { class: 'linkbtn', href: href('activity') }, 'Activity'));
    } else {
      summary = el('div', { class: 'section' }, groups.slice(0, 3).map(g => eventCard(ctx, g)),
        el('a', { class: 'linkbtn', href: href('activity') }, groups.length > 3 ? `See all ${groups.length} changes` : 'See all activity'));
    }

    // standings
    const st = L.crewStandings(ctx.period, ctx.crew, ctx.table);
    const standings = el('section', { class: 'section', 'aria-labelledby': 'cs-h' },
      sectionHead('Crew standings', el('span', { class: 'label' }, 'Top 5s')),
      el('div', { class: 'list' }, st.map(p => el('a', { class: 'row' + (p.leader ? ' lead' : ''), href: playerLink(p.key) },
        avatar(p.key, p.name),
        el('div', {}, el('div', { class: 'name' }, p.name, p.leader ? el('span', { class: 'sr' }, ', leading') : null),
          el('div', { class: 'sub' }, `${L.plural(p.ones, 'win')} · ${p.top10} top 10 · ${p.listed} listed`)),
        el('div', { class: 'big num', 'aria-label': `${p.top5} top 5 spots` }, String(p.top5))))));
    standings.querySelector('h2').id = 'cs-h';

    const def = L.defend(ctx.period, ctx.crew).filter(d => d.best.rank >= 4 || d.label === 'critical' || d.label === 'vulnerable').slice(0, 3);
    const hanging = def.length ? el('section', { class: 'section' }, sectionHead('Hanging on'),
      el('div', { class: 'list' }, def.map(d => el('a', { class: 'row', href: machineLink(d.m), style: { gridTemplateColumns: 'minmax(0,1fr) auto' } },
        el('div', {}, el('div', { style: { fontSize: '14.5px' } }, `${d.m.title} · ${displayName(ctx, d.best.key)}`),
          el('div', { class: 'sub' }, d.cushion == null ? 'No sixth place yet' : `${L.pct(d.cushion)} cushion · ${d.label}`)),
        el('div', { class: 'num', style: { textAlign: 'right', fontSize: '14px' } }, `#${d.best.rank}`,
          el('div', { class: 'sub' }, d.margin == null ? '' : `${L.short(d.margin)} ahead`))))),
      el('a', { class: 'linkbtn', href: href('machines', null, { tab: 'defend' }) }, 'All held machines')) : null;

    const colA = el('div', { class: 'section' }, cov, under, summary);
    const colB = el('div', { class: 'section' }, standings, hanging,
      el('a', { class: 'btn', href: href('activity') }, 'Full activity feed'));
    return [colA, colB];
  }

  function targetCard(ctx, t, reclaiming) {
    const st = t.status || (L.isClose(t.best.score, t.cutoff) ? 'close' : 'far');
    const fill = t.pct == null ? 0 : Math.max(3, Math.round((1 - t.pct) * 100));
    return el('a', { class: 'card target', href: machineLink(t.m), style: { borderLeftColor: st === 'close' ? 'var(--select)' : 'var(--far)' } },
      el('span', { class: 'tag', style: { color: st === 'close' ? 'var(--select)' : 'var(--muted)' } },
        `${reclaiming ? 'Reclaim · ' : ''}${st === 'close' ? 'Within reach' : 'Far'} · ${L.pct(t.pct)} short`),
      el('span', { class: 'title' }, t.m.title),
      el('span', { class: 'meta' }, `#${t.best.rank} ${displayName(ctx, t.best.key)} · ${L.fmt(t.best.score)}`),
      el('span', { class: 'beat' }, 'Beat ', el('b', { class: 'num' }, L.fmt(t.cutoff)), ' for fifth'),
      el('span', { class: 'meta num' }, `+${L.fmt(t.toTie)} to tie`),
      reclaiming && t.lostEvent ? el('span', { class: 'meta' }, `Lost in the ${day(t.lostEvent.day)} check`) : null,
      el('div', { class: 'bar' + (st === 'far' ? ' far' : '') }, el('span', { style: { width: fill + '%' } })));
  }


  // ---------------------------------------------------------------- machine banners (original art: colors and patterns per game)
  const BANNERS = {
    'aerosmith': ['#3a0d5c', '#c2185b', '#ffb300', 'rays'], 'avengers-infinity-quest': ['#1a237e', '#6a1b9a', '#ffd54f', 'stars'],
    'batman-66': ['#0d47a1', '#1565c0', '#fdd835', 'halftone'], 'deadpool': ['#5c0000', '#d50000', '#111111', 'halftone'],
    'dungeons-dragons': ['#2b1a12', '#bf360c', '#ffab40', 'waves'], 'elvira-s-house-of-horrors': ['#1a0026', '#6a1b9a', '#d81b60', 'stars'],
    'fallout': ['#102010', '#33691e', '#c6ff00', 'grid'], 'foo-fighters': ['#0d1b2a', '#1565c0', '#ff7043', 'rays'],
    'godzilla': ['#1b0000', '#e65100', '#ffca28', 'bolts'], 'guardians-of-the-galaxy': ['#0d0221', '#7b1fa2', '#00e5ff', 'stars'],
    'iron-maiden': ['#0a0a0a', '#5d4037', '#ffca28', 'bolts'], 'james-bond-007': ['#0b0b0b', '#3a3a3a', '#d4af37', 'rays'],
    'jaws': ['#002f4b', '#0277bd', '#b3e5fc', 'waves'], 'john-wick': ['#0a0a12', '#283593', '#c62828', 'stripes'],
    'jurassic-park': ['#142414', '#558b2f', '#ffb300', 'waves'], 'king-kong': ['#1b1b0f', '#4e342e', '#ffa000', 'rays'],
    'led-zeppelin': ['#1a1a2e', '#5c6bc0', '#ffd180', 'waves'], 'metallica': ['#0a0a0a', '#37474f', '#b0bec5', 'bolts'],
    'pokemon': ['#0d47a1', '#e53935', '#ffeb3b', 'halftone'], 'rush': ['#1a0000', '#b71c1c', '#ffffff', 'stars'],
    'star-wars': ['#00000f', '#1a237e', '#ffe082', 'stars'], 'star-wars-fall-of-the-empire': ['#0a0a0a', '#b71c1c', '#ffe082', 'stars'],
    'stranger-things': ['#12001f', '#8e0000', '#ff5252', 'bolts'], 'teenage-mutant-ninja-turtles': ['#0f2d0f', '#2e7d32', '#ff9800', 'halftone'],
    'the-beatles': ['#1a0f3c', '#f06292', '#ffee58', 'rays'], 'the-mandalorian': ['#1c1c1c', '#546e7a', '#ffab40', 'grid'],
    'the-uncanny-x-men': ['#0d1447', '#1e88e5', '#fbc02d', 'stripes'], 'transformers-more-than-meets-the-eye': ['#0d0d26', '#c62828', '#1e88e5', 'grid'],
    'venom': ['#000000', '#262626', '#e0e0e0', 'waves'],
  };
  // Original illustrated banners (tools/banners.py), named by Stern's short title codes.
  const ART = { 'aerosmith': 'ars', 'avengers-infinity-quest': 'aiq', 'batman-66': 'bat', 'deadpool': 'ded', 'dungeons-dragons': 'dnd', 'elvira-s-house-of-horrors': 'ehh', 'fallout': 'nuk', 'foo-fighters': 'foo', 'godzilla': 'zil', 'guardians-of-the-galaxy': 'grd', 'iron-maiden': 'mdn', 'james-bond-007': 'bnd', 'jaws': 'jws', 'john-wick': 'wck', 'jurassic-park': 'jrp', 'king-kong': 'skk', 'led-zeppelin': 'zep', 'metallica': 'met', 'pokemon': 'pok', 'rush': 'rsh', 'star-wars': 'sw', 'star-wars-fall-of-the-empire': 'sw2', 'stranger-things': 'str', 'teenage-mutant-ninja-turtles': 'tur', 'the-beatles': 'bbb', 'the-mandalorian': 'man', 'the-uncanny-x-men': 'xm2', 'transformers-more-than-meets-the-eye': 'tfg', 'venom': 'ven' };
  // Illustrated WebP banners supplied by Ryan; the rest use the drawn SVGs.
  const ART_WEBP = new Set(['met', 'dnd', 'pok', 'sw2', 'skk', 'nuk', 'tfg', 'jrp', 'ded', 'aiq', 'str', 'tur', 'bat', 'rsh', 'zep', 'zil', 'man', 'mdn', 'grd', 'sw', 'ars', 'ehh', 'bbb', 'bnd', 'foo', 'jws', 'ven', 'wck', 'xm2']);
  const MOTIFS = ['rays', 'stars', 'halftone', 'stripes', 'grid', 'waves', 'bolts'];
  function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function bannerArt(m, cls) {
    const photo = S.manifest.machinePhotos && S.manifest.machinePhotos[m.id];
    if (photo) return el('div', { class: 'banner-art bn-photo' + (cls ? ' ' + cls : ''), style: { '--photo': `url("${encodeURI(photo)}")` }, role: 'img', 'aria-label': `${m.title} photo` });
    if (ART[m.id]) {
      const n = el('div', { class: 'banner-art art' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' });
      n.style.backgroundImage = `url("assets/banners/${ART[m.id]}.${ART_WEBP.has(ART[m.id]) ? 'webp' : 'svg'}")`;
      if (BANNERS[m.id]) n.style.setProperty('--b1', BANNERS[m.id][0]);
      return n;
    }
    let b = BANNERS[m.id];
    if (!b) { const h = hash(m.id); const hue = h % 360; b = [`hsl(${hue} 60% 12%)`, `hsl(${(hue + 30) % 360} 65% 32%)`, `hsl(${(hue + 180) % 360} 80% 60%)`, MOTIFS[h % MOTIFS.length]]; }
    const n = el('div', { class: `banner-art bn-${b[3]}` + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' });
    n.style.setProperty('--b1', b[0]); n.style.setProperty('--b2', b[1]); n.style.setProperty('--b3', b[2]);
    return n;
  }
  const NAME_COLORS = ['#F26A3D', '#4F7BFF', '#3DB36B', '#8D8F9E', '#2AA7E0', '#E8563A', '#5B8CFF', '#2E9E5B'];
  function nameColor(k) { return isCrew(k) ? PHEX[crewIndex(k) % PHEX.length] : NAME_COLORS[hash(k) % NAME_COLORS.length]; }
  function scoreRow(ctx, rank, key, name, score, mine, q) {
    const col = nameColor(key);
    const inner = [el('span', { class: 'rk num' }, String(rank)),
      el('span', { class: 'body' },
        el('span', { class: 'ptile', style: { background: col }, 'aria-hidden': 'true' }, L.initials(name)),
        el('span', { class: 'who', style: { color: col } }, name, q && ctx.showQ ? el('span', { class: 'meta', style: { textTransform: 'none' } }, ` · ${q}`) : null,
          isCrew(key) && !mine ? el('span', { class: 'sr' }, ' (crew)') : null),
        el('span', { class: 'sc' }, L.fmt(score)))];
    return hasProfile(key) ? el('a', { class: 'srow' + (mine ? ' mine' : ''), href: playerLink(key), 'aria-label': `#${rank} ${name}${isCrew(key) ? ', crew' : ''}, ${L.fmt(score)}` }, inner)
      : el('div', { class: 'srow' + (mine ? ' mine' : '') }, inner);
  }
  const trophy = () => el('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    el('path', { d: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M10 17h4v4h-4z' }));
  // A machine's high scores: top 4, then the best crew member if they are further down.
  function scoreCard(ctx, m, place) {
    const st = L.status(m, ctx.crew, place);
    const best = L.crewEntries(m, ctx.crew)[0] || null;
    const shown = m.rows.slice(0, 4);
    const rows = shown.map((r, i) => scoreRow(ctx, i + 1, r[0], r[1], r[2], isCrew(r[0]), r[3]));
    if (best && best.rank > 4) rows.push(scoreRow(ctx, best.rank, best.key, displayName(ctx, best.key), best.score, true, best.q));
    if (!rows.length) rows.push(el('p', { class: 'card meta' }, 'No scores yet.'));
    return el('section', { class: 'scard', 'data-title': m.title.toLowerCase(), 'data-st': st, 'aria-label': `${m.title} high scores` },
      el('a', { class: 'head', href: machineLink(m) }, bannerArt(m),
        el('span', { class: 'ttl' }, trophy(), el('span', { title: m.title }, m.title), statusPill(st))),
      rows,
      el('a', { class: 'more', href: machineLink(m) }, 'Full leaderboard'));
  }

  // ---------------------------------------------------------------- Machines
  async function viewMachines(ctx) {
    if (ctx.r.id) return machineDetail(ctx);
    const tab = ['attack', 'defend', 'browse'].includes(ctx.r.params.get('tab')) ? ctx.r.params.get('tab') : 'browse';
    const tabs = el('div', { class: 'chips', role: 'tablist', 'aria-label': 'Machine lists' },
      [['browse', 'High scores'], ['attack', 'Attack'], ['defend', 'Defend']].map(([k, w]) =>
        el('button', { class: 'chip', role: 'tab', type: 'button', 'aria-selected': String(tab === k), 'aria-pressed': String(tab === k),
          onclick: () => replace('machines', null, { tab: k }) }, w)));
    const head = el('div', { class: 'section wide' }, sectionHead(`Machines · ${ctx.period.machines.length}`), tabs);
    let body;
    if (tab === 'attack') body = attackList(ctx);
    else if (tab === 'defend') body = defendList(ctx);
    else body = browse(ctx);
    return [head, el('div', { class: 'section wide' }, body)];
  }

  function attackList(ctx) {
    const a = L.attack(ctx.period, ctx.crew, 5);
    const rec = ctx.period.period === 'Y' ? [] : L.reclaim(ctx.period, ctx.crew, ctx.events);
    const out = [el('p', { class: 'meta' }, 'Machines without a crew top 5, closest first. Gaps run from the best listed crew score to fifth place. Tying fifth may not be enough to get in.')];
    if (rec.length) out.push(el('h3', {}, 'Reclaim'), el('div', { class: 'mgrid' }, rec.map(r => r.best && r.cutoff ? targetCard(ctx, r, true) :
      el('a', { class: 'card mcard st-far', href: machineLink(r.m) }, el('span', { class: 'title' }, r.m.title), el('span', { class: 'meta' }, `Lost in the ${day(r.lostEvent.day)} check`)))));
    out.push(el('h3', {}, 'Targets'), a.targets.length ? el('div', { class: 'mgrid' }, a.targets.map(t => targetCard(ctx, t, false)))
      : el('p', { class: 'meta' }, 'No targets: every machine with a crew score is held.'));
    if (a.open.length) out.push(el('h3', {}, 'Open places'), el('p', { class: 'meta' }, 'Fewer than five scores are listed, so any listed score gets in.'),
      el('div', { class: 'mgrid' }, a.open.map(o => el('a', { class: 'card mcard st-open', href: machineLink(o.m) },
        el('span', { class: 'title' }, o.m.title), el('span', { class: 'meta' }, `${L.plural(o.openPlaces, 'open place')} in the top 5`)))));
    if (a.unlisted.length) out.push(el('h3', {}, 'No crew score yet'), el('div', { class: 'mgrid' }, a.unlisted.map(u => el('a', { class: 'card mcard st-unlisted', href: machineLink(u.m) },
      el('span', { class: 'title' }, u.m.title), el('span', { class: 'meta' }, u.cutoff != null ? `Fifth place is ${L.fmt(u.cutoff)}` : 'Fifth place is open')))));
    return out;
  }

  function defendList(ctx) {
    const d = L.defend(ctx.period, ctx.crew);
    if (!d.length) return el('p', { class: 'card meta' }, 'No crew top-5 spots in this period yet.');
    const color = { critical: 'var(--warn)', vulnerable: 'var(--amber)', watch: 'var(--select)', comfortable: 'var(--held)', unknown: 'var(--muted)' };
    return [el('p', { class: 'meta' }, 'Held machines, smallest cushion first. Cushion is the best crew score\'s lead over sixth place. These describe margins, not predictions.'),
      el('div', { class: 'mgrid' }, d.map(x => el('a', { class: 'card mcard st-held', href: machineLink(x.m) },
        el('span', { class: 'tag', style: { color: color[x.label] } }, x.label === 'unknown' ? 'Cushion unknown · no sixth place' : `${x.label} · ${L.pct(x.cushion)} cushion`),
        el('span', { class: 'title' }, x.m.title),
        el('span', { class: 'meta' }, x.holders.map(h => `#${h.rank} ${displayName(ctx, h.key)}`).join(' · ')),
        el('span', { class: 'meta num' }, `${L.fmt(x.best.score)}${x.sixth != null ? ` vs sixth ${L.fmt(x.sixth)}` : ''}`))))];
  }

  function browse(ctx) {
    const place = ctx.r.params.get('top') === '10' ? 10 : 5;
    const f = ctx.r.params.get('f') || 'all';
    const q = ctx.r.params.get('s') || '';
    const groups = { all: () => true, held: s => s === 'held', close: s => s === 'close', far: s => s === 'far',
      unlisted: s => s === 'unlisted', open: s => s === 'open', remaining: s => ['far', 'unlisted', 'open'].includes(s) };
    const filt = groups[f] ? f : 'all';
    const cards = ctx.period.machines.map(m => scoreCard(ctx, m, place));
    const grid = el('div', { class: 'scards' }, cards);
    const empty = el('p', { class: 'empty', hidden: true }, 'No machines match.');
    const apply = (fv, sv) => {
      let shown = 0;
      for (const c of cards) {
        const ok = groups[fv](c.dataset.st) && (!sv || c.dataset.title.includes(sv.toLowerCase()));
        c.hidden = !ok; if (ok) shown++;
      }
      empty.hidden = shown > 0;
    };
    apply(filt, q);
    let current = { f: filt, s: q };
    const chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filter machines' },
      [['all', 'All'], ['held', 'Held'], ['close', 'Close'], ['far', 'Far'], ['unlisted', 'Unlisted']].concat(
        ctx.period.machines.some(m => L.status(m, ctx.crew, place) === 'open') ? [['open', 'Open places']] : []).map(([k, w]) =>
        el('button', { class: 'chip', type: 'button', 'aria-pressed': String(filt === k || (filt === 'remaining' && k === 'far')),
          onclick: () => replace('machines', null, { tab: 'browse', f: k === 'all' ? null : k, s: current.s || null, top: place === 10 ? '10' : null }) }, w)));
    let t = null;
    const search = el('input', { class: 'input', id: 'machine-search', type: 'search', placeholder: 'Search machines', value: q, 'aria-label': 'Search machines',
      oninput: ev => {
        current.s = ev.target.value; apply(current.f, current.s);
        clearTimeout(t); t = setTimeout(() => history.replaceState(history.state, '', href('machines', null,
          { tab: 'browse', f: current.f === 'all' ? null : current.f, s: current.s || null, top: place === 10 ? '10' : null })), 250);
      } });
    return [el('p', { class: 'meta' }, filt === 'remaining' ? 'Showing far, unlisted and open machines.' : `Status for the top ${place}. Far means more than 35% short; unlisted means no crew score in the top 100.`),
      chips, search, grid, empty];
  }

  async function machineDetail(ctx) {
    const m = ctx.period.machines.find(x => x.id === ctx.r.id);
    const back = el('a', { class: 'back', href: href('machines') }, '‹ Machines');
    if (!m) return [el('div', { class: 'section wide' }, back, el('p', { class: 'card meta' }, `That machine isn't listed in ${periodName(scope.season, scope.q)}.`))];
    const d = L.machineDetail(m, ctx.crew);
    const st = L.status(m, ctx.crew, 5);
    const showAll = ctx.r.params.get('all') === '1';
    const rows = m.rows.slice(0, showAll ? 10 : 5);
    const crewOutside = d.crew.filter(c => c.rank > rows.length);
    const tbl = el('div', { class: 'scard', role: 'list', 'aria-label': `${m.title} top ${showAll ? 10 : 5}` },
      rows.map((r, i) => scoreRow(ctx, i + 1, r[0], r[1], r[2], isCrew(r[0]), r[3])),
      crewOutside.map(c => scoreRow(ctx, c.rank, c.key, displayName(ctx, c.key), c.score, true, c.q)));
    const expand = m.rows.length > 5 ? el('button', { class: 'linkbtn', type: 'button', 'aria-expanded': String(showAll),
      onclick: () => replace('machines', m.id, { all: showAll ? null : '1' }) }, showAll ? 'Show top 5' : `Show top ${Math.min(10, m.rows.length)}`) : null;

    const facts = el('div', { class: 'tiles' },
      tile(L.fmt(d.first), '#1 score', m.rows[0] ? m.rows[0][1] : ''),
      tile(L.fmt(d.fifth), 'Fifth place', d.fifth == null ? 'Open' : ''),
      tile(L.fmt(d.tenth), 'Tenth place', d.tenth == null ? 'Open' : ''),
      tile(`${L.fmt(m.listed)}${m.capped ? '+' : ''}`, 'Listed players', m.capped ? 'Stern lists the top 100 only' : ''));
    const crewBox = el('div', { class: 'list' }, d.crew.length ? d.crew.map(c => el('a', { class: 'row', href: playerLink(c.key) },
      avatar(c.key, displayName(ctx, c.key)),
      el('div', {}, el('div', { class: 'name' }, displayName(ctx, c.key)),
        el('div', { class: 'sub' }, [
          L.fmt(c.score),
          c.toNext != null ? `${L.fmt(c.toNext)} to tie #${c.rank - 1} ${c.nextName || ''}`.trim() : (c.rank === 1 ? 'Top of the board' : null),
          c.toFifth != null && c.rank > 6 ? `${L.fmt(c.toFifth)} to tie fifth` : null,
          c.toTenth != null && c.rank > 11 ? `${L.fmt(c.toTenth)} to tie tenth` : null].filter(Boolean).join(' · '))),
      el('div', { class: 'big num' }, `#${c.rank}`))) : el('p', { class: 'empty' }, 'No crew member is listed on this machine.'));

    const parts = [el('div', { class: 'section wide' }, back,
      el('div', { class: 'detail-banner' }, bannerArt(m)),
      el('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } }, el('h2', {}, m.title), statusPill(st)),
      el('p', { class: 'meta' }, `${d.crewListed} of ${d.crewSize} crew listed${scope.q === 'Y' ? ` · best scores across ${scope.season}` : ''}`
        + (d.best && d.best.rank > 1 && d.crew[0].toNext != null ? ` · Next rank to beat: #${d.best.rank - 1} at ${L.fmt(d.crew[0].nextScore)}` : '')))];
    const alert = L.defend(ctx.period, ctx.crew).find(x => x.m.id === m.id && x.best.rank >= 4);
    parts.push(el('div', { class: 'section' }, facts, alert ? el('p', { class: 'banner' },
      `Hanging on at #${alert.best.rank}: ${alert.cushion == null ? 'no sixth place listed yet' : `${L.pct(alert.cushion)} ahead of sixth (${alert.label})`}.`) : null,
      sectionHead('Crew on this machine'), crewBox));
    parts.push(el('div', { class: 'section' }, sectionHead(`Top ${showAll ? 10 : 5}`), tbl, expand));

    // Year: each quarter's best crew rank against the annual rank
    if (scope.q === 'Y') {
      const qs = ctx.season.periods.filter(p => p.file);
      const files = await Promise.all(qs.map(p => file(p.file)));
      const rowsQ = ctx.crew.map(k => {
        const annual = L.entry(m, k);
        const cells = files.map(f => { const mm = f.machines.find(x => x.id === m.id); const e = mm && L.entry(mm, k); return e ? `#${e.rank}` : '–'; });
        return el('tr', {}, el('td', {}, displayName(ctx, k)), cells.map(c => el('td', { class: 'r' }, c)), el('td', { class: 'r' }, annual ? `#${annual.rank}` : '–'));
      });
      parts.push(el('div', { class: 'section wide' }, sectionHead('Quarter ranks vs the year'),
        el('div', { class: 'list scroll' }, el('table', { class: 'tbl' }, el('thead', {}, el('tr', {}, el('th', {}, 'Player'),
          qs.map(p => el('th', { class: 'r' }, p.id)), el('th', { class: 'r' }, 'Year'))), el('tbody', {}, rowsQ)))));
    } else {
      const trends = await optional(ctx.entry.trends);
      const tr = trends ? L.machineTrend(trends, m.id, S.manifest.localDay) : null;
      parts.push(el('div', { class: 'section wide' }, sectionHead('Trends'),
        el('div', { class: 'tiles' },
          tr && tr.week ? tile(`${tr.week.change >= 0 ? '+' : ''}${L.pct(tr.week.change)}`, 'Fifth-place cutoff, 7 days',
            `${L.fmt(tr.week.before)} on ${day(tr.week.from)} → ${L.fmt(tr.week.after)} on ${day(tr.week.to)}`)
            : tile('–', 'Fifth-place cutoff, 7 days', 'Needs a check from 7 days ago'),
          tr && tr.lineup ? tile(String(tr.lineup.changes), 'Top-5 lineup changes',
            `${L.plural(tr.lineup.compared, 'back-to-back check')} since ${day(tr.lineup.from)}. ${tr.lineup.changes / tr.lineup.compared >= 0.3 ? 'Volatile.' : 'Stable.'}`)
            : tile('–', 'Top-5 lineup changes', 'Needs back-to-back daily checks'))));
    }
    return parts;
  }
  function tile(v, k, d) {
    return el('div', { class: 'tile' }, el('div', { class: 'v num' }, v), el('div', { class: 'k' }, k), d ? el('div', { class: 'd' }, d) : null);
  }

  // ---------------------------------------------------------------- Players
  async function viewPlayers(ctx) {
    if (ctx.r.id === 'compare') return compare(ctx);
    if (ctx.r.id) return profile(ctx);
    const st = L.crewStandings(ctx.period, ctx.crew, ctx.table);
    const [mil, awards, ach] = await Promise.all([optional(ctx.season.milestones), optional(ctx.season.awards), optional(ctx.season.achievements)]);
    const parts = [];
    parts.push(el('div', { class: 'section' }, sectionHead('The crew'),
      el('div', { class: 'list' }, st.map(p => el('a', { class: 'row', href: playerLink(p.key) }, avatar(p.key, p.name),
        el('div', {}, el('div', { class: 'name' }, p.name),
          el('div', { class: 'sub' }, `${p.pos ? `#${p.pos} at the location · ${L.plural(p.points, 'point')}` : 'Unranked'} · ${p.top5} top 5 · ${L.plural(p.ones, '#1', '#1s')}`)),
        el('span', { style: { color: 'var(--action)' } }, '›'))))));
    parts.push(el('div', { class: 'section wide' }, sectionHead('Quarter history'), historySection(ctx, await quarterHistory())));
    const a = ctx.crew[0], b = ctx.crew[1];
    parts.push(el('div', { class: 'section' }, sectionHead('Head-to-head'),
      el('p', { class: 'meta' }, 'Compare two players on every machine where both have a listed score.'),
      el('a', { class: 'btn', href: href('players', 'compare', { a, b }) }, `Compare ${displayName(ctx, a)} and ${displayName(ctx, b)}`)));
    const ms = mil && mil.periods && mil.periods[scope.q];
    parts.push(el('div', { class: 'section wide' }, sectionHead('Crew milestones'), milestones(ms)));
    if (ach && ach.team) {
      const team = (ach.teamCatalog || []).map(b => badge(b, ach.team[b.id]));
      parts.push(el('div', { class: 'section wide' }, sectionHead('Team badges'), el('div', { class: 'badges' }, team)));
    }
    parts.push(el('div', { class: 'section wide' }, sectionHead(scope.q === 'Y' ? 'Year recap' : 'Quarter awards'), awardsView(ctx, awards)));
    return parts;
  }

  function milestones(ms) {
    if (!ms) return el('p', { class: 'card meta' }, 'Milestones start with the first check of this period.');
    const cross = ms.crossings.length ? ms.crossings.map(c => `${c.pct}% on ${day(c.day)} (${c.held} of ${c.machines})`).join(' · ') : 'None yet';
    return [el('p', { class: 'meta' }, `Tracking since ${dayY(ms.trackingSince)} · ${L.plural(ms.observations, 'daily check')}. Earlier history isn't available.`
        + (ms.rosterChanged ? ' The crew roster changed during this period.' : '')),
      el('div', { class: 'tiles' },
        tile(`${ms.current.held} / ${ms.current.machines}`, 'Current coverage', 'Machines with a crew top 5'),
        tile(String(ms.uniqueHeld), 'Machines ever held', 'During recorded history'),
        tile(String(ms.peak.held), 'Peak coverage', ms.peak.day ? `${day(ms.peak.day)}, of ${ms.peak.machines}` : ''),
        tile(L.plural(ms.longestStreak.days, 'night'), 'Longest held streak', ms.longestStreak.title ? `${ms.longestStreak.title}, ${day(ms.longestStreak.from)}–${day(ms.longestStreak.to)}` : ''),
        tile(String(ms.mostOnes.count), 'Most #1s at once', ms.mostOnes.day ? day(ms.mostOnes.day) : ''),
        tile(String(ms.neverHeld.length), 'Never held', ms.neverHeld.length ? 'Machines with no observed crew top 5' : 'Every machine')),
      el('p', { class: 'meta' }, `Coverage milestones: ${cross}`),
      ms.neverHeld.length ? el('details', { class: 'howto' }, el('summary', {}, 'Machines never held'), el('div', {}, ms.neverHeld.join(', '))) : null];
  }

  function awardsView(ctx, awards) {
    if (!awards) return el('p', { class: 'card meta' }, 'Awards are not available yet.');
    if (scope.q === 'Y') {
      const y = awards.year;
      const out = [];
      if (y && y.goat && y.goat.winners.length) out.push(awardCard(ctx, y.goat, y.final ? `Final for ${scope.season}` : `${scope.season} so far`));
      const qs = Object.entries(awards.quarters || {});
      for (const [q, a] of qs) for (const w of a.awards) out.push(awardCard(ctx, w, `${q} ${scope.season}`));
      return out.length ? [el('p', { class: 'meta' }, 'Shared awards are shown when players tie. Quarter awards freeze when a quarter closes.'), el('div', { class: 'awards' }, out)]
        : el('p', { class: 'card meta' }, 'No awards yet.');
    }
    const a = awards.quarters && awards.quarters[scope.q];
    if (!a) return el('p', { class: 'card meta' }, ctx.entry.status === 'final' ? 'Awards for this quarter are being prepared.' : 'Quarter awards are decided when the quarter closes.');
    const names = { closer: 'The Closer', most_improved: 'Most Improved', comeback: 'Comeback Kid', iron_grip: 'Iron Grip', rivalry: 'Biggest Rivalry' };
    return [el('p', { class: 'meta' }, `From the closing check on ${dayY(a.closingDay)} · observed ${day(a.window.from)}–${day(a.window.to)}, ${L.plural(a.observations, 'daily check')}.`),
      el('div', { class: 'awards' }, a.awards.map(w => awardCard(ctx, w))),
      a.unsupported.length ? el('p', { class: 'meta' }, `Not awarded because nightly history doesn't cover this quarter: ${a.unsupported.map(k => names[k] || k).join(', ')}.`) : null];
  }
  function awardCard(ctx, w, scopeLabel) {
    const who = w.pairs ? w.pairs.map(p => p.map(k => displayName(ctx, k)).join(' vs ')).join('; ') : w.winners.map(k => displayName(ctx, k)).join(' & ');
    return el('div', { class: 'card', style: { display: 'grid', gap: '4px' } },
      el('span', { class: 'tag', style: { color: 'var(--select)' } }, w.name + (w.winners && w.winners.length > 1 ? ' · shared' : '')),
      el('span', { style: { font: '700 22px/1.1 var(--f-head)', textTransform: 'uppercase', overflowWrap: 'anywhere' } }, who),
      el('span', { class: 'meta' }, [w.label, scopeLabel].filter(Boolean).join(' · ')),
      el('span', { class: 'meta' }, w.rule));
  }

  // Quarter history: every quarter from the crew's start (config historyStart), newest first.
  async function quarterHistory() {
    const start = S.manifest.historyStart || { season: S.manifest.seasons[0].id, period: 'Q1' };
    const list = [];
    for (const s of S.manifest.seasons.slice().sort((a, b) => a.id.localeCompare(b.id))) {
      for (const p of s.periods) {
        if (!p.file) continue;
        if (s.id < start.season || (s.id === start.season && p.id < start.period)) continue;
        list.push({ season: s.id, q: p.id, entry: p });
      }
    }
    const crew = S.manifest.crew;
    const out = await Promise.all(list.map(async x => {
      const period = await optional(x.entry.file);
      if (!period) return null;
      const st = L.crewStandings(period, crew, L.pointsTable(period));
      const top = Math.max(0, ...st.map(p => p.top5));
      st.forEach(p => { p.winner = top > 0 && p.top5 === top; });
      return Object.assign(x, { standings: st, final: x.entry.status === 'final', fromLast: !!x.entry.pendingFinal });
    }));
    return out.filter(Boolean).reverse();
  }
  function historyTable(ctx, h) {
    const winWord = h.final ? 'Quarter winner' : 'Leading';
    return el('div', { class: 'card', style: { display: 'grid', gap: '8px', padding: '14px 0 6px' } },
      el('div', { class: 'section-h', style: { padding: '0 16px' } },
        el('a', { href: href('players', null, { season: h.season, q: h.q }), style: { font: '700 22px/1 var(--f-head)', color: 'var(--text)', minHeight: '44px', display: 'inline-flex', alignItems: 'center' } }, `${h.q} ${h.season}`),
        el('span', { class: 'tag', style: { color: h.final ? 'var(--muted)' : 'var(--select)' } }, h.final ? (h.fromLast ? 'Final · last check before close' : 'Final') : 'In progress')),
      el('div', { class: 'scroll' }, el('table', { class: 'tbl' },
        el('caption', { class: 'sr' }, `${h.q} ${h.season} crew results`),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Player'), el('th', { scope: 'col', class: 'r' }, 'Top 5'),
          el('th', { scope: 'col', class: 'r' }, 'Top 10'), el('th', { scope: 'col', class: 'r' }, '#1s'))),
        el('tbody', {}, h.standings.map(p => el('tr', { class: p.winner ? 'crew' : null },
          el('td', {}, el('a', { href: href('players', p.key, { season: h.season, q: h.q }) }, displayName(ctx, p.key)),
            p.winner ? el('span', { class: 'crewtag', style: { color: 'var(--select)' } }, winWord) : null),
          el('td', { class: 'r num' }, String(p.top5)), el('td', { class: 'r num' }, String(p.top10)), el('td', { class: 'r num' }, String(p.ones))))))));
  }
  function historySection(ctx, hist) {
    if (!hist.length) return el('p', { class: 'card meta' }, 'Quarter history starts with the first quarter the crew tracked.');
    const finals = hist.filter(h => h.final);
    const wins = new Map();
    for (const h of finals) for (const p of h.standings) if (p.winner) wins.set(p.key, (wins.get(p.key) || 0) + 1);
    const start = hist[hist.length - 1];
    return [el('p', { class: 'meta' }, `Every quarter since ${start.q} ${start.season}, newest first. Counts are each quarter's final standings; the current quarter updates hourly while the arcade is open. The winner has the most top 5s; ties share it.`),
      wins.size ? el('p', { class: 'meta' }, 'Quarters won: ', [...wins.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${displayName(ctx, k)} ${n}`).join(' · ')) : null,
      el('div', { class: 'awards' }, hist.map(h => historyTable(ctx, h)))];
  }

  function badgeIcon(id) {
    const g = { king: 'M4 17h16l-2-9-4 4-2-6-2 6-4-4z', triple_crown: 'M3 16h6l-1-5-2 2-1-3-1 3-2-2zM9 16h6l-1-6-2 2-1-3-1 3-2-2zM15 16h6l-1-5-2 2-1-3-1 3-2-2z',
      billionaire: 'M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6', high_roller: 'M4 6h16v12H4zM8 10h.01M16 14h.01M12 12h.01',
      sniper: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 12m-5 0a5 5 0 1 0 10 0 5 5 0 1 0-10 0', giant_slayer: 'M6 20 18 4M14 4h4v4M5 15l4 4',
      defender: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', on_fire: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 3 0-2 0-4 0-6z',
      clean_sweep: 'M4 20l8-8M14 4l6 6-6 6-6-6zM3 21h6', completionist: 'M4 4h16v16H4zM8 12l3 3 5-6',
      strength_in_numbers: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM15 11a3 3 0 1 0 0-6M3 20c0-3 3-5 6-5s6 2 6 5M15 15c3 0 6 2 6 5' };
    return el('svg', { class: 'bi', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', 'aria-hidden': 'true' }, el('path', { d: g[id] || 'M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z' }));
  }
  function badge(b, rec) {
    const earned = rec && rec.day;
    let progress = '';
    if (!earned) {
      const have = rec && rec.progress != null ? rec.progress : 0;
      progress = b.need >= 1e9 ? `Best ${L.short(have)} of ${L.short(b.need)}` : b.need > 1 ? `${Math.min(have, b.need)} of ${b.need}` : 'Not yet';
    }
    return el('div', { class: 'badge' + (earned ? ' earned' : ''), style: { color: earned ? 'var(--select)' : 'var(--dim)' } },
      badgeIcon(b.id),
      el('span', { class: 'bn', style: { color: earned ? 'var(--text)' : null } }, b.name),
      el('span', { class: 'br' }, b.rule),
      el('span', { class: 'br', style: { color: earned ? 'var(--select)' : null } }, earned ? `First verified ${dayY(rec.day)}${rec.detail ? ` · ${rec.detail}` : ''}` : progress));
  }

  async function profile(ctx) {
    const k = ctx.r.id.toUpperCase();
    const name = displayName(ctx, k);
    const pr = L.playerProfile(ctx.period, k, ctx.table);
    const back = el('a', { class: 'back', href: href('players') }, '‹ Players');
    if (!hasProfile(k)) return [el('div', { class: 'section wide' }, back, el('p', { class: 'card meta' },
      `Profiles cover the crew and the top 25 on the location leaderboard. ${name} isn't in the top 25 for ${periodName(scope.season, scope.q)}.`))];
    if (!isCrew(k)) return guestProfile(ctx, k, name, pr, back);
    const [series, ach] = await Promise.all([optional(ctx.season.series), optional(ctx.season.achievements)]);
    const ser = series && series.periods && series.periods[scope.q];
    const ps = ser && ser.players[k];
    const ranks = ps ? ps.rank.map((r, i) => [r, ser.days[i]]).filter(x => x[0] != null) : [];
    const bestRank = ranks.length ? ranks.reduce((a, b) => (b[0] < a[0] ? b : a)) : null;
    const improvements = ctx.events.filter(e => e.player === k && e.kind === 'personal_best' && e.season === scope.season && e.period === scope.q).length;
    const head = el('div', { class: 'section wide' }, back,
      el('div', { style: { display: 'flex', gap: '14px', alignItems: 'center' } }, avatar(k, name, true),
        el('div', {}, el('h2', {}, name), el('p', { class: 'meta' }, pr.entry ? `#${pr.entry.pos} at ${S.manifest.location.name} · ${L.plural(pr.entry.points, 'point')}` : 'Unranked: no top-10 placements',
          ` · ${periodName(scope.season, scope.q)}`))));
    const tiles = el('div', { class: 'tiles' },
      tile(String(pr.ones), '#1s'), tile(String(pr.top5), 'Top 5s'), tile(String(pr.top10), 'Top 10s'),
      tile(`${pr.listed} / ${pr.activeMachines}`, 'Machines listed'),
      tile(pr.averageRank == null ? '–' : pr.averageRank.toFixed(1), 'Average rank', pr.listed ? `Over ${L.plural(pr.listed, 'listed result')}` : ''),
      tile(String(pr.billions), 'Billion scores', '1,000,000,000 or more'),
      tile(bestRank ? `#${bestRank[0]}` : '–', 'Best observed location rank', bestRank ? `On ${day(bestRank[1])}` : 'Needs nightly history'),
      tile(ps ? String(ps.uniqueTop5.length) : '–', 'Machines held since tracking', ps ? `Personal bests seen: ${improvements}` : 'Needs daily history'),
      tile(ps && ps.activeDays != null ? String(ps.activeDays) : '–', `Days at ${S.manifest.location.name}`,
        ps && ps.activeDays != null ? `Days a top-100 score improved or appeared, since ${day(ser.days[0])}${ps.lastActive ? `; last ${day(ps.lastActive)}` : ''}` : 'Needs daily history'));
    const parts = [head, el('div', { class: 'section wide' }, tiles)];
    if (isCrew(k)) {
      const hist = await quarterHistory();
      parts.push(el('div', { class: 'section wide' }, sectionHead('Quarter history'), hist.length ? el('div', { class: 'list scroll' }, el('table', { class: 'tbl' },
        el('caption', { class: 'sr' }, `${name} by quarter`),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Quarter'), el('th', { scope: 'col', class: 'r' }, 'Top 5'),
          el('th', { scope: 'col', class: 'r' }, 'Top 10'), el('th', { scope: 'col', class: 'r' }, '#1s'))),
        el('tbody', {}, hist.map(h => { const p = h.standings.find(x => x.key === k) || { top5: 0, top10: 0, ones: 0 };
          return el('tr', { class: p.winner ? 'crew' : null },
            el('td', {}, el('a', { href: href('players', k, { season: h.season, q: h.q }) }, `${h.q} ${h.season}`),
              el('span', { class: 'meta' }, h.final ? ' · Final' : ' · In progress'),
              p.winner ? el('span', { class: 'crewtag', style: { color: 'var(--select)' } }, h.final ? 'Winner' : 'Leading') : null),
            el('td', { class: 'r num' }, String(p.top5)), el('td', { class: 'r num' }, String(p.top10)), el('td', { class: 'r num' }, String(p.ones))); }))))
        : el('p', { class: 'card meta' }, 'Quarter history starts with the first quarter the crew tracked.')));
    }
    parts.push(el('div', { class: 'section wide' }, sectionHead('Progress'), progressChart(ctx, ser, k)));
    if (ach && ach.players && ach.players[k]) {
      const cat = ach.catalog || [];
      parts.push(el('div', { class: 'section wide' }, sectionHead('Badges', el('span', { class: 'label' }, `${scope.season} season`)),
        ach.trackingSince ? el('p', { class: 'meta' }, `Tracking since ${dayY(ach.trackingSince)}. Badges count only what daily checks have verified.`) : null,
        el('div', { class: 'badges' }, cat.map(b => badge(b, ach.players[k][b.id])))));
    }
    parts.push(el('div', { class: 'section wide' }, sectionHead('Machine breakdown'),
      pr.machines.length ? el('div', { class: 'list scroll' }, el('table', { class: 'tbl' },
        el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Machine'), el('th', { class: 'r' }, 'Score'), el('th', { class: 'r', title: 'Points' }, 'Pts'))),
        el('tbody', {}, pr.machines.map(x => el('tr', {}, el('td', { class: 'rk' }, String(x.rank)),
          el('td', {}, el('a', { href: machineLink(x.m) }, x.m.title), x.q && ctx.showQ ? el('span', { class: 'meta' }, ` · ${x.q}`) : null, ' ', el('span', { class: `dot bg-${x.status}`, 'aria-hidden': 'true' })),
          el('td', { class: 'r num' }, L.fmt(x.score)), el('td', { class: 'r num' }, x.points ? String(x.points) : '–'))))))
        : el('p', { class: 'card meta' }, 'No listed scores this period.')));
    parts.push(el('div', { class: 'section wide' }, el('div', { class: 'chips' },
      ctx.crew.filter(o => o !== k).map(o => el('a', { class: 'chip', href: href('players', 'compare', { a: k, b: o }) }, `Compare with ${displayName(ctx, o)}`)))));
    return parts;
  }

  // Players outside the crew: current standings only. No timeline, badges or visit history by design.
  function guestProfile(ctx, k, name, pr, back) {
    const tiles = el('div', { class: 'tiles' },
      tile(String(pr.ones), '#1s'), tile(String(pr.top5), 'Top 5s'), tile(String(pr.top10), 'Top 10s'),
      tile(`${pr.listed} / ${pr.activeMachines}`, 'Machines listed'),
      tile(pr.averageRank == null ? '–' : pr.averageRank.toFixed(1), 'Average rank', pr.listed ? `Over ${L.plural(pr.listed, 'listed result')}` : ''),
      tile(String(pr.billions), 'Billion scores', '1,000,000,000 or more'));
    return [el('div', { class: 'section wide' }, back,
        el('div', { style: { display: 'flex', gap: '14px', alignItems: 'center' } }, avatar(k, name, true),
          el('div', {}, el('h2', {}, name), el('p', { class: 'meta' },
            pr.entry ? `#${pr.entry.pos} at ${S.manifest.location.name} · ${L.plural(pr.entry.points, 'point')}` : 'Unranked', ` · ${periodName(scope.season, scope.q)}`)))),
      el('div', { class: 'section wide' }, tiles,
        el('p', { class: 'meta' }, 'Profiles outside the crew show current standings only.')),
      el('div', { class: 'section wide' }, sectionHead('Machine breakdown'),
        pr.machines.length ? el('div', { class: 'list scroll' }, el('table', { class: 'tbl' },
          el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Machine'), el('th', { class: 'r' }, 'Score'), el('th', { class: 'r', title: 'Points' }, 'Pts'))),
          el('tbody', {}, pr.machines.map(x => el('tr', {}, el('td', { class: 'rk' }, String(x.rank)),
            el('td', {}, el('a', { href: machineLink(x.m) }, x.m.title), x.q && ctx.showQ ? el('span', { class: 'meta' }, ` · ${x.q}`) : null),
            el('td', { class: 'r num' }, L.fmt(x.score)), el('td', { class: 'r num' }, x.points ? String(x.points) : '–'))))))
          : el('p', { class: 'card meta' }, 'No listed scores this period.')),
      el('div', { class: 'section wide' }, el('div', { class: 'chips' },
        ctx.crew.map(o => el('a', { class: 'chip', href: href('players', 'compare', { a: o, b: k }) }, `Compare with ${displayName(ctx, o)}`))))];
  }

  // Line chart with labelled series, tap-for-value points and a data table alternative.
  function progressChart(ctx, ser, k) {
    if (!ser || ser.days.length < 2) {
      return el('p', { class: 'card meta' }, `Charts start after two daily checks.${ser && ser.days.length ? ` Tracking since ${dayY(ser.days[0])}.` : ''}`);
    }
    const metric = ['top5', 'points', 'rank'].includes(ctx.r.params.get('metric')) ? ctx.r.params.get('metric') : 'top5';
    const cmp = ctx.r.params.get('cmp') === '1';
    const keys = cmp ? ctx.crew : [k];
    const W = 640, H = 240, P = { l: 40, r: 16, t: 16, b: 28 };
    const vals = keys.flatMap(x => ser.players[x][metric]).filter(v => v != null);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (metric !== 'rank') lo = 0;
    if (hi === lo) hi = lo + 1;
    const n = ser.days.length;
    const xs = i => P.l + (n === 1 ? 0 : i * (W - P.l - P.r) / (n - 1));
    const ys = v => metric === 'rank' ? P.t + (v - lo) / (hi - lo) * (H - P.t - P.b) : H - P.b - (v - lo) / (hi - lo) * (H - P.t - P.b);
    const readout = el('p', { class: 'meta', 'aria-live': 'polite' }, 'Tap a point to see its value.');
    const svg = el('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${keys.map(x => displayName(ctx, x)).join(', ')}: ${metric === 'top5' ? 'top 5 count' : metric === 'points' ? 'location points' : 'location rank (1 at the top)'} by night` });
    [lo, hi].forEach(v => {
      svg.appendChild(el('line', { x1: P.l, x2: W - P.r, y1: ys(v), y2: ys(v), stroke: '#3B3F59', 'stroke-dasharray': '3 4' }));
      svg.appendChild(el('text', { x: P.l - 8, y: ys(v) + 4, 'text-anchor': 'end' }, metric === 'rank' ? `#${v}` : String(v)));
    });
    svg.appendChild(el('text', { x: P.l, y: H - 8 }, day(ser.days[0])));
    svg.appendChild(el('text', { x: W - P.r, y: H - 8, 'text-anchor': 'end' }, day(ser.days[n - 1])));
    keys.forEach(x => {
      const col = PHEX[crewIndex(x) % PHEX.length];
      const v = ser.players[x][metric];
      let dpath = '';
      v.forEach((y, i) => {
        if (y == null) return;
        const brk = i === 0 || v[i - 1] == null || (Date.parse(ser.days[i]) - Date.parse(ser.days[i - 1])) / 864e5 > 1;
        dpath += `${brk ? 'M' : 'L'}${xs(i).toFixed(1)} ${ys(y).toFixed(1)} `;
      });
      svg.appendChild(el('path', { d: dpath, fill: 'none', stroke: col, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
      v.forEach((y, i) => {
        if (y == null) return;
        const label = `${displayName(ctx, x)}, ${day(ser.days[i])}: ${metric === 'rank' ? '#' + y : y}`;
        svg.appendChild(el('circle', { cx: xs(i), cy: ys(y), r: 5, fill: col, tabindex: 0, role: 'button', 'aria-label': label,
          onclick: () => { readout.textContent = label; }, onfocus: () => { readout.textContent = label; } }));
      });
      const lastI = v.map((y, i) => y == null ? -1 : i).filter(i => i >= 0).pop();
      if (lastI != null) svg.appendChild(el('text', { class: 'val', x: Math.min(xs(lastI) + 8, W - 4), y: ys(v[lastI]) - 8, 'text-anchor': 'end' }, displayName(ctx, x)));
    });
    const controls = el('div', { class: 'chips' },
      [['top5', 'Top 5s'], ['points', 'Location points'], ['rank', 'Location rank']].map(([m, w]) =>
        el('button', { class: 'chip', type: 'button', 'aria-pressed': String(metric === m), onclick: () => replace('players', ctx.r.id, { metric: m, cmp: cmp ? '1' : null }) }, w)),
      el('button', { class: 'chip', type: 'button', 'aria-pressed': String(cmp), onclick: () => replace('players', ctx.r.id, { metric, cmp: cmp ? null : '1' }) }, 'Compare crew'));
    const table = el('details', { class: 'howto' }, el('summary', {}, 'Data table'), el('div', { class: 'scroll' }, el('table', { class: 'tbl' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Night'), keys.map(x => el('th', { class: 'r' }, displayName(ctx, x))))),
      el('tbody', {}, ser.days.map((d, i) => el('tr', {}, el('td', {}, day(d)), keys.map(x => { const y = ser.players[x][metric][i]; return el('td', { class: 'r' }, y == null ? '–' : metric === 'rank' ? `#${y}` : String(y)); })))))));
    return el('div', { class: 'chartwrap' }, controls, el('div', { class: 'card' }, svg), readout, table);
  }

  function compare(ctx) {
    const pool = [...new Set(ctx.crew.concat(ctx.table.filter(p => hasProfile(p.key)).map(p => p.key)))];
    let a = (ctx.r.params.get('a') || ctx.crew[0]).toUpperCase();
    let b = (ctx.r.params.get('b') || ctx.crew[1]).toUpperCase();
    const pick = (id, val, other) => el('div', { class: 'field' }, el('label', { for: id }, id === 'cmp-a' ? 'Player' : 'Against'),
      el('select', { class: 'select', id, onchange: ev => {
        const v = ev.target.value;
        replace('players', 'compare', id === 'cmp-a' ? { a: v, b: v === b ? (pool.find(x => x !== v)) : b } : { a: v === a ? pool.find(x => x !== v) : a, b: v });
      } }, pool.map(k => el('option', { value: k, selected: k === val, disabled: k === other }, displayName(ctx, k) + (isCrew(k) ? ' (crew)' : '')))));
    const back = el('a', { class: 'back', href: href('players') }, '‹ Players');
    const parts = [el('div', { class: 'section wide' }, back, el('h2', {}, 'Head-to-head'), el('div', { class: 'pickers' }, pick('cmp-a', a, b), pick('cmp-b', b, a)))];
    if (a === b) { parts.push(el('p', { class: 'card meta wide' }, 'Choose two different players.')); return parts; }
    const h = L.headToHead(ctx.period, a, b);
    const onlyClose = ctx.r.params.get('close') === '1';
    if (!h.overlap) {
      parts.push(el('p', { class: 'card meta wide' }, `${displayName(ctx, a)} and ${displayName(ctx, b)} have no machine where both are listed. Get listed on the same machine to start a rivalry.`));
      return parts;
    }
    parts.push(el('div', { class: 'section wide' }, el('div', { class: 'tiles' },
      tile(String(h.wins), `${displayName(ctx, a)} ahead`), tile(String(h.losses), `${displayName(ctx, b)} ahead`), tile(String(h.ties), 'Ties'),
      tile(String(h.excluded), 'Not compared', 'Only one of them is listed')),
      el('p', { class: 'meta' }, `${L.plural(h.overlap, 'machine')} where both are listed. Scores are each player's listed best.`)));
    const rows = h.rows.filter(r => !onlyClose || r.close);
    parts.push(el('div', { class: 'section wide' },
      el('div', { class: 'chips' }, el('button', { class: 'chip', type: 'button', 'aria-pressed': String(onlyClose),
        onclick: () => replace('players', 'compare', { a, b, close: onlyClose ? null : '1' }) }, `Closest battles (under 5%) · ${h.rows.filter(r => r.close).length}`)),
      rows.length ? el('div', { class: 'list scroll' }, el('table', { class: 'tbl' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Machine'), el('th', { class: 'r' }, displayName(ctx, a)), el('th', { class: 'r' }, displayName(ctx, b)), el('th', { class: 'r' }, 'Gap'))),
        el('tbody', {}, rows.map(r => el('tr', {},
          el('td', {}, el('a', { href: machineLink(r.m) }, r.m.title), el('div', { class: 'meta' }, r.result === 'win' ? `${displayName(ctx, a)} ahead` : r.result === 'loss' ? `${displayName(ctx, b)} ahead` : 'Tied')),
          el('td', { class: 'r num' }, `#${r.a.rank}`, el('div', { class: 'meta' }, L.fmt(r.a.score))),
          el('td', { class: 'r num' }, `#${r.b.rank}`, el('div', { class: 'meta' }, L.fmt(r.b.score))),
          el('td', { class: 'r num' }, L.pct(r.pct))))))) : el('p', { class: 'card meta' }, 'No battles under 5%.')));
    return parts;
  }

  // ---------------------------------------------------------------- Leaderboard
  function viewLeaderboard(ctx) {
    const t = ctx.table;
    const sum = L.pointsSummary(ctx.period, t);
    const open = ctx.r.id ? ctx.r.id.toUpperCase() : null;
    const showAll = ctx.r.params.get('all') === '1';
    const rows = showAll ? t : L.leaderboardSlice(t, ctx.crew, 25);
    const top = t.length ? t[0].points : 1;
    const crewRows = ctx.crew.map(k => t.find(p => p.key === k) || { key: k, name: displayName(ctx, k), pos: null, points: 0 });
    const head = el('div', { class: 'section wide' }, el('div', { class: 'tiles' },
      tile(`${L.fmt(sum.players)}${sum.capped ? '+' : ''}`, 'Players', sum.capped ? 'Stern lists the top 100 per machine' : 'Everyone with a listed score'),
      tile(L.fmt(sum.topTen), 'In a top 10', 'Players scoring points'),
      tile(L.fmt(sum.machines), 'Machines'),
      tile(L.fmt(sum.possible), 'Possible points', `${L.fmt(sum.awarded)} awarded so far`)));
    const pos = el('div', { class: 'section wide' }, sectionHead('Crew positions'), el('div', { class: 'positions' },
      crewRows.map(p => el('a', { class: 'posbtn', href: p.pos ? href('leaderboard', p.key, { all: showAll ? '1' : null }) : playerLink(p.key) },
        p.pos ? `#${p.pos}` : 'Unranked', ' ', p.name, p.pos ? el('span', { class: 'pts' }, String(p.points)) : null))));
    const how = el('details', { class: 'howto' }, el('summary', {}, 'How points work'), el('div', {},
      el('p', {}, 'Every top-10 spot on every machine earns points: 10 for #1, 9 for #2, down to 1 for #10.'),
      el('p', {}, 'Players are ranked by points, then by #1s, then by top 5s. Players still tied share a position (1, 2, 2, 4) and are listed alphabetically.'),
      el('p', {}, scope.q === 'Y' ? 'The year uses each player\'s best score per machine across all quarters, reranked once. Quarter points are never added together.'
        : `A full top 10 offers 55 points per machine, so ${L.fmt(sum.possible)} is the most this period could award.`)));
    const list = el('div', { class: 'lb' }, rows.map(p => p.gap ? el('p', { class: 'gapmark' }, `… ${L.plural(p.gap, 'player')} …`) : lbRow(ctx, p, open === p.key, top, showAll)));
    const more = t.length > 25 ? el('button', { class: 'btn', type: 'button', onclick: () => replace('leaderboard', ctx.r.id, { all: showAll ? null : '1' }) },
      showAll ? 'Show top 25 and crew' : `Show all ${t.length} players`) : null;
    const standings = el('div', { class: 'section wide' }, sectionHead('Location standings'),
      el('p', { class: 'meta' }, '10 points for first down to 1 for tenth. Ties break on #1s, then top 5s.'), how,
      t.length ? list : el('p', { class: 'card meta' }, 'Waiting for scores.'), more);
    return [head, pos, standings];
  }
  function lbRow(ctx, p, isOpen, top, showAll) {
    const crew = isCrew(p.key);
    const rowId = 'lb-' + p.key.replace(/[^A-Z0-9]/gi, '');
    return el('div', { class: 'lbrow' + (crew ? ' crew' : '') + (p.pos <= 3 ? ' podium' : ''), id: rowId },
      el('button', { class: 'lbhead', type: 'button', 'aria-expanded': String(isOpen), 'aria-controls': rowId + '-p',
        onclick: () => replace('leaderboard', isOpen ? null : p.key, { all: showAll ? '1' : null }) },
        el('span', { class: 'pos num' }, `#${p.pos}`),
        el('span', { style: { minWidth: 0 } }, el('span', { class: 'nm' }, p.name), crew ? el('span', { class: 'crewtag' }, 'Crew') : null,
          el('span', { class: 'st', style: { display: 'block' } }, `${L.plural(p.ones, 'win')} · ${p.top5} top 5 · ${p.top10} top 10`),
          el('span', { class: 'pbar', style: { display: 'block' } }, el('span', { style: { width: Math.max(2, Math.round(p.points / top * 100)) + '%' } }))),
        el('span', { class: 'ptsv num' }, String(p.points), el('small', {}, 'points'))),
      isOpen ? el('div', { class: 'lbplaces', id: rowId + '-p' },
        p.placements.map(x => el('div', { class: 'pl' }, el('span', { class: 'num', style: { color: 'var(--select)', fontWeight: 600 } }, `#${x.rank}`),
          el('a', { href: machineLink({ id: x.id }), style: { color: 'var(--text)', overflowWrap: 'anywhere' } }, x.title, x.q && ctx.showQ ? el('span', { class: 'meta' }, ` · ${x.q}`) : null),
          el('span', { class: 'r num' }, `${L.fmt(x.score)} · ${x.points} pt`))),
        hasProfile(p.key) ? el('div', { class: 'pl' }, el('span'), el('a', { href: playerLink(p.key) }, `Open ${p.name}'s profile`), el('span')) : null) : null);
  }

  // ---------------------------------------------------------------- Activity
  function viewActivity(ctx) {
    const w = ctx.r.params.get('w') === 'today' ? 'today' : '7';
    const who = ctx.r.params.get('who') || 'crew';
    const last = S.manifest.localDay;
    const since = w === 'today' ? last : new Date(Date.parse(last + 'T12:00:00Z') - 6 * 864e5).toISOString().slice(0, 10);
    const evs = ctx.events.filter(e => e.day >= since && e.day <= last &&
      (who === 'crew' ? (e.crew || e.kind === 'new_machine') : (e.player === who || e.other === who)));
    const groups = groupEvents(evs);
    const byDay = new Map();
    for (const g of groups) { const d = g[0].day; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(g); }
    const filters = el('div', { class: 'section wide' }, el('a', { class: 'back', href: href('home') }, '‹ Home'), el('h2', {}, 'Activity'),
      el('div', { class: 'chips', role: 'group', 'aria-label': 'Time window' },
        [['today', 'Today'], ['7', 'Last 7 days']].map(([k, l]) => el('button', { class: 'chip', type: 'button', 'aria-pressed': String(w === k),
          onclick: () => replace('activity', null, { w: k === 'today' ? 'today' : null, who: who === 'crew' ? null : who }) }, l))),
      el('div', { class: 'chips', role: 'group', 'aria-label': 'Players' },
        [['crew', 'Crew']].concat(ctx.crew.map(k => [k, displayName(ctx, k)])).map(([k, l]) => el('button', { class: 'chip', type: 'button',
          'aria-pressed': String(who === k), onclick: () => replace('activity', null, { w: w === 'today' ? 'today' : null, who: k === 'crew' ? null : k }) }, l))),
      el('p', { class: 'meta' }, `Grouped by day (Eastern time); scores are checked hourly while the arcade is open. Nightly tracking started ${dayY(S.manifest.trackingSince || last)}; earlier items come from the old shoutout log, which recorded gains only.`));
    const feed = el('div', { class: 'feed section wide' }, byDay.size ? [...byDay.entries()].map(([d, gs]) => el('div', { class: 'feedday' },
      el('h3', {}, d === last ? `Today · ${day(d)}` : dayY(d)), gs.map(g => eventCard(ctx, g))))
      : el('p', { class: 'card meta' }, w === 'today' ? `No changes yet on ${day(last)}.` : 'No changes in the last 7 days.'));
    return [filters, feed];
  }

  // ---------------------------------------------------------------- share card (1080 x 1350 PNG, drawn locally)
  let pinImg = null;
  function loadPin() {
    if (pinImg) return pinImg;
    pinImg = new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = 'assets/pinball.svg'; });
    return pinImg;
  }
  async function drawCard(ctx, win) {
    await Promise.all(['700 40px "Barlow Condensed"', 'italic 700 40px "Barlow Condensed"', '400 20px "Work Sans"', '600 20px "Work Sans"']
      .map(f => document.fonts && document.fonts.load(f).catch(() => null)));
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1350;
    const g = c.getContext('2d');
    const loc = S.manifest.location;
    const W = 1080, M = 72;
    g.fillStyle = '#191A20'; g.fillRect(0, 0, W, 1350);
    g.fillStyle = '#FFB800'; g.fillRect(M, 64, W - 2 * M, 10);
    g.font = 'italic 700 96px "Barlow Condensed"'; g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    g.fillText('CREW', M, 190); const cw = g.measureText('CREW ').width; g.fillStyle = '#FFB800'; g.fillText('BOARD', M + cw, 190);
    g.font = '400 30px "Work Sans"'; g.fillStyle = '#B2B6CF';
    g.fillText(`${loc.name} · ${periodName(scope.season, scope.q)}`, M, 240);
    const round = (x, y, w, h, r) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); };
    if (win) {
      round(M, 300, W - 2 * M, 560, 28); g.fillStyle = '#21232F'; g.fill(); g.strokeStyle = '#FFB800'; g.lineWidth = 3; g.stroke();
      g.font = '600 30px "Work Sans"'; g.fillStyle = '#B2B6CF'; g.fillText('NEW #1', M + 48, 380);
      g.font = '700 110px "Barlow Condensed"'; g.fillStyle = '#fff'; fitText(g, (win.playerName || win.player).toUpperCase(), M + 48, 500, W - 2 * M - 96, 110);
      g.font = '700 64px "Barlow Condensed"'; g.fillStyle = '#FFB800'; fitText(g, win.title.toUpperCase(), M + 48, 600, W - 2 * M - 96, 64);
      g.font = '700 84px "Barlow Condensed"'; g.fillStyle = '#fff'; g.fillText(L.fmt(win.score), M + 48, 720);
      g.font = '400 30px "Work Sans"'; g.fillStyle = '#B2B6CF';
      g.fillText(win.otherName ? `Took #1 from ${win.otherName}` : 'Took #1', M + 48, 790);
      g.fillText(`Seen ${day(win.day)}`, M + 48, 1020);
    } else {
      const cov = L.coverage(ctx.period, ctx.crew, 5);
      round(M, 290, W - 2 * M, 400, 28); g.fillStyle = '#21232F'; g.fill(); g.strokeStyle = '#3B3F59'; g.lineWidth = 2; g.stroke();
      g.fillStyle = 'rgba(178,182,207,0.10)';
      for (let y = 300; y < 680; y += 12) for (let x = M + 10; x < W - M - 10; x += 12) { g.fillRect(x, y, 2, 2); }
      const pin = await loadPin(); if (pin) g.drawImage(pin, W - M - 290, 310, 250, 200);
      g.font = '600 26px "Work Sans"'; g.fillStyle = '#B2B6CF'; g.fillText('CREW CHALLENGE', M + 44, 360);
      g.font = '700 170px "Barlow Condensed"'; g.fillStyle = '#FFB800'; g.fillText(String(cov.counts.held), M + 40, 520);
      const hw = g.measureText(String(cov.counts.held)).width;
      g.font = '700 84px "Barlow Condensed"'; g.fillStyle = '#B2B6CF'; g.fillText(`/ ${cov.total}`, M + 60 + hw, 520);
      g.font = '400 32px "Work Sans"'; g.fillStyle = '#fff'; g.fillText('Machines in the top 5', M + 44, 570);
      const segW = Math.min(24, (W - 2 * M - 88) / Math.max(1, cov.total) - 6);
      cov.segments.forEach((s, i) => { g.fillStyle = s.status === 'held' ? '#57DFB0' : s.status === 'close' ? '#FFB800' : '#646985'; round(M + 44 + i * (segW + 6), 600, segW, 30, 5); g.fill(); });
      g.font = '400 26px "Work Sans"';
      [[`${cov.counts.held} held`, '#57DFB0'], [`${cov.counts.close} close`, '#FFB800'], [`${cov.remaining} remaining`, '#646985']].forEach(([t, col], i) => {
        const x = M + 44 + i * 250; g.fillStyle = col; g.beginPath(); g.arc(x + 8, 662, 8, 0, 7); g.fill(); g.fillStyle = '#fff'; g.fillText(t, x + 26, 671);
      });
      g.font = '700 52px "Barlow Condensed"'; g.fillStyle = '#fff'; g.fillText('TOP 5 SPOTS', M, 780);
      const st = L.crewStandings(ctx.period, ctx.crew, ctx.table);
      const two = st.length > 4;                       // compact two-column grid keeps every name inside the margins
      const rows = two ? Math.ceil(st.length / 2) : st.length;
      const rowH = Math.min(112, Math.floor((1240 - 810 - 8 * (rows - 1)) / Math.max(1, rows)));
      const colW = two ? (W - 2 * M - 20) / 2 : W - 2 * M;
      st.forEach((p, i) => {
        const col = two ? i % 2 : 0, row = two ? Math.floor(i / 2) : i;
        const x = M + col * (colW + 20), y = 810 + row * (rowH + 8);
        round(x, y, colW, rowH, 20); g.fillStyle = '#21232F'; g.fill();
        const hex = PHEX[crewIndex(p.key) % PHEX.length];
        g.strokeStyle = hex; g.lineWidth = 4; g.beginPath(); g.arc(x + 58, y + rowH / 2, Math.min(32, rowH / 2 - 10), 0, 7); g.stroke();
        g.fillStyle = hex; g.font = '700 30px "Barlow Condensed"'; g.textAlign = 'center'; g.fillText(L.initials(p.name), x + 58, y + rowH / 2 + 11); g.textAlign = 'left';
        g.fillStyle = '#fff'; g.font = '700 40px "Barlow Condensed"'; fitText(g, p.name.toUpperCase(), x + 110, y + rowH * 0.46, colW - 200, 40);
        g.fillStyle = '#B2B6CF'; g.font = '400 24px "Work Sans"'; fitText(g, `${L.plural(p.ones, 'win')} · ${p.top10} top 10 · ${p.listed} listed`, x + 110, y + rowH * 0.8, colW - 200, 24);
        g.fillStyle = '#FFB800'; g.font = '700 64px "Barlow Condensed"'; g.textAlign = 'right'; g.fillText(String(p.top5), x + colW - 32, y + rowH / 2 + 22); g.textAlign = 'left';
      });
    }
    g.font = '400 24px "Work Sans"'; g.fillStyle = '#B2B6CF';
    g.fillText(`${loc.city} · Updated ${when(S.manifest.observedAt)}`, M, 1290);
    g.textAlign = 'right'; g.fillText('Independent fan scoreboard', W - M, 1290); g.textAlign = 'left';
    return new Promise(res => c.toBlob(res, 'image/png'));
  }
  function fitText(g, text, x, y, maxW, size) {
    const m = g.font.match(/^(.*?)(\d+(?:\.\d+)?)px\s+(.*)$/);
    const pre = m ? m[1] : '', fam = m ? m[3] : 'sans-serif';
    let s = size; g.font = `${pre}${s}px ${fam}`;
    while (g.measureText(text).width > maxW && s > 18) { s -= 2; g.font = `${pre}${s}px ${fam}`; }
    g.fillText(text, x, y);
  }

  async function openShare(ctx, win) {
    const prev = document.activeElement;
    const link = location.origin + location.pathname + (win ? href('machines', win.machine, { season: win.season, q: win.period }) : href(ctx.r.view, ctx.r.id));
    const img = el('img', { alt: win ? `Scorecard: ${win.playerName} took #1 on ${win.title}` : `Crew Board scorecard for ${periodName(scope.season, scope.q)}` });
    const status = el('p', { class: 'meta', role: 'status' }, 'Drawing the scorecard…');
    const acts = el('div', { class: 'acts' });
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); };
    const onKey = ev => { if (ev.key === 'Escape') close(); };
    const sheet = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'share-h' },
      el('div', { class: 'section-h' }, el('h2', { id: 'share-h' }, win ? 'Share this #1' : 'Share the scorecard'),
        el('button', { class: 'linkbtn', type: 'button', onclick: close }, 'Close')), img, status, acts);
    const bg = el('div', { class: 'sheet-bg', onclick: ev => { if (ev.target === bg) close(); } }, sheet);
    document.body.appendChild(bg); document.addEventListener('keydown', onKey);
    sheet.querySelector('button').focus();
    try {
      const blob = await drawCard(ctx, win);
      const url = URL.createObjectURL(blob);
      img.src = url;
      const fname = win ? `crew-board-${win.machine}-number-one.png` : `crew-board-${scope.season}-${scope.q.toLowerCase()}.png`;
      const fileObj = new File([blob], fname, { type: 'image/png' });
      const text = win ? `${win.playerName} took #1 on ${win.title}: ${L.fmt(win.score)}` : `Crew Board · ${periodName(scope.season, scope.q)}`;
      status.textContent = '';
      if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
        acts.appendChild(el('button', { class: 'btn primary', type: 'button', onclick: () => navigator.share({ files: [fileObj], text: `${text}\n${link}` }).catch(() => {}) }, 'Share'));
      }
      acts.appendChild(el('a', { class: 'btn', href: url, download: fname }, 'Save PNG'));
      acts.appendChild(el('button', { class: 'btn', type: 'button', onclick: async ev => {
        try { await navigator.clipboard.writeText(link); ev.target.textContent = 'Link copied'; }
        catch (e) { status.textContent = link; }
      } }, 'Copy link'));
    } catch (e) {
      status.textContent = 'The scorecard could not be drawn on this device. Copy the link instead.';
      acts.appendChild(el('p', { class: 'meta' }, link));
    }
  }

  // ---------------------------------------------------------------- render loop
  async function render(opts) {
    const seq = ++S.renderSeq;
    const main = document.getElementById('main');
    let ctx;
    try {
      if (!S.manifest) await loadManifest();
      ctx = await context();
    } catch (e) {
      main.replaceChildren(el('div', { class: 'banner wide' }, el('p', {}, 'Scores could not be loaded. Check your connection and try again.'),
        el('button', { class: 'btn', type: 'button', onclick: () => { S.manifest = null; S.files.clear(); render(); } }, 'Retry')));
      return;
    }
    if (seq !== S.renderSeq) return;
    renderChrome(ctx);
    if (ctx.empty) { main.replaceChildren(el('p', { class: 'card meta wide' }, 'Waiting for scores. The first check hasn\'t run yet.')); return; }
    const views = { home: viewHome, machines: viewMachines, players: viewPlayers, leaderboard: viewLeaderboard, activity: viewActivity };
    let content;
    try { content = await views[ctx.r.view](ctx); }
    catch (e) { console.error(e); content = [el('p', { class: 'banner wide' }, 'Part of this page could not be shown. Other sections still work.')]; }
    if (seq !== S.renderSeq) return;
    if (ctx.fallback) content = [el('p', { class: 'banner wide', role: 'status' }, ctx.fallback)].concat(content);
    main.replaceChildren(...[].concat(content).filter(Boolean));
    document.getElementById('share-open').onclick = () => openShare(ctx, null);
    const titles = { home: 'Crew Board', machines: 'Machines · Crew Board', players: 'Players · Crew Board', leaderboard: 'Leaderboard · Crew Board', activity: 'Activity · Crew Board' };
    document.title = titles[ctx.r.view];
    if (opts && opts.keepScroll) return;
    const y = history.state && history.state.y;
    requestAnimationFrame(() => {
      if (y != null) scrollTo(0, y);
      else if (opts && opts.nav) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
      const open = ctx.r.view === 'leaderboard' && ctx.r.id && document.getElementById('lb-' + ctx.r.id.toUpperCase().replace(/[^A-Z0-9]/g, ''));
      if (open && y == null) open.scrollIntoView({ block: 'start' });
    });
  }
  addEventListener('hashchange', () => render({ nav: true }));
  render();
  // pick up the next nightly update if the page stays open
  setInterval(async () => {
    try {
      const m = await fetchJSON('data/manifest.json?t=' + Date.now(), { cache: 'no-store' });
      if (S.manifest && m.generation !== S.manifest.generation) { await loadManifest(); render({ keepScroll: true }); }
    } catch (e) { /* offline: keep what is shown */ }
  }, 15 * 60 * 1000);
})();
