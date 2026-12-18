// TELLS benchmarks: are the bots realistic, hard to exploit with one dumb trick, and does the grader tell the truth?
// Run: node benchmark.js <section> [scale]      sections: stats naive adapt repeat grader all      scale: 1 = full size
// (No Node on the dev machine: it runs in headless Edge through the same harness as the tests.)
// Every number printed here is measured, with a standard error. Seeds are fixed, so a run can be repeated exactly.
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : stub),
  apply: () => stub,
  set: () => true,
});
global.document = { getElementById: () => stub };
const queue = [];
global.setTimeout = f => { queue.push(f); return 0; };
const drain = () => { let n = 0; while (queue.length) { queue.shift()(); if (++n > 100000) throw new Error('timer loop'); } };

const E = require('./engine.js');
require('./app.js');
const T = global.Tells;
const section = process.argv[2] || 'quick';
const scale = parseFloat(process.argv[3] || (section === 'quick' ? '0.05' : '1'));
const N = x => Math.max(20, Math.round(x * scale));
T.setBotIters(200); T.setHeroIters(100); T.setSpotIters(120, 8);
T.setGrading(false);
T.setHeadless(true);
T.prefs().talk = false; // trash talk changes nothing at the table; skip the work
if (T.setRivals) T.setRivals(false); // no seat changes: every agent meets the same bots
let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.log('FAIL ' + m); } else console.log('ok   ' + m); };
const sum = a => a.reduce((x, y) => x + y, 0);
// mean and standard error of per-hand results, as bb/100: SE = sd / sqrt(n), times 100
function per100(xs) {
  const n = xs.length, m = sum(xs) / n, v = sum(xs.map(x => (x - m) * (x - m))) / Math.max(1, n - 1);
  return { m: m * 100, se: Math.sqrt(v / n) * 100, n };
}
const fmt = r => `${r.m >= 0 ? '+' : ''}${r.m.toFixed(1)} ± ${r.se.toFixed(1)} bb/100 (n=${r.n})`;
const pct = x => (x * 100).toFixed(1) + '%';

// ---------- the agents (what "you" do) ----------
const toCall = G => G.maxBet - G.roundBet[0];
const halfPot = G => G.maxBet + Math.max(G.lastRaise, Math.round((G.pot + toCall(G)) * 0.5));
const myEq = G => E.equityVsRandom(G.hole[0], G.board, 120, G.folded.filter(f => !f).length - 1);
const AGENTS = {
  alwaysFold: G => (toCall(G) > 0 ? { type: 'fold' } : { type: 'call' }),            // fold to every bet
  alwaysCall: () => ({ type: 'call' }),                                                // call everything
  alwaysRaise: G => ({ type: 'raise', to: halfPot(G) }),                              // bet or raise every time
  bluffRivers: G => (G.street === 3 ? { type: 'raise', to: halfPot(G) } : { type: 'call' }), // call down, bet every river
  neverBluff: G => {                                                                   // honest: bet only good hands
    const e = myEq(G), tc = toCall(G), po = tc > 0 ? tc / (G.pot + tc) : 0;
    if (e > 0.72) return { type: 'raise', to: halfPot(G) };
    if (tc === 0 || e >= po + 0.08) return { type: 'call' };
    return { type: 'fold' };
  },
  random: G => { const r = E.rand(); return r < 0.33 && toCall(G) > 0 ? { type: 'fold' } : r < 0.66 ? { type: 'call' } : { type: 'raise', to: halfPot(G) }; },
  bestEV: () => { const b = T.bestAction(); return { type: b.type, to: b.to }; },     // follow the grader's answer key
};

// Play `hands` hands with an agent. `onHand(G)` sees each finished hand. Returns per-hand results in bb.
function play(agent, hands, onHand) {
  const out = [];
  for (let h = 0; h < hands; h++) {
    T.unlockShark(false);
    T.newHand(); drain();
    let G = T.state();
    if (G.idle) { T.rebuy(); drain(); G = T.state(); }
    let guard = 0;
    while (!G.over && ++guard < 500) {
      if (G.turn === 0) { const a = agent(G); T.humanAct(a.type, a.to); }
      else if (G.folded[0]) T.fastForward();
      drain(); G = T.state();
    }
    out.push((G.stacks[0] - G.start[0]) / 2);
    if (onHand) onHand(G);
  }
  return out;
}
const archIndex = a => T.BOTS.findIndex(b => b.arch === a);
const ARCHS = ['nit', 'maniac', 'station', 'regular'];
let seed = 1000;
// The Shark stays locked in benchmarks (a winning agent would otherwise unlock him and change the table).
function freshTable(game) { T.newTable(++seed); E.setSeed(seed * 7919); T.setGame(game || 'nlh'); T.unlockShark(false); }
const t0 = Date.now();

// ---------- (a) realism: per-archetype stat bands ----------
// Over many generated tables (full 5-handed table, you play an honest strategy):
//  VPIP: share of hands it voluntarily puts chips in preflop   PFR: share it raises preflop
//  AFq: share of its actions after the flop that are bets or raises   FtB: how often it folds facing a bet after the flop
const BANDS = { nit: { vpip: [0.12, 0.20] }, regular: { vpip: [0.20, 0.28] }, maniac: { vpip: [0.35, 0.60] }, station: { vpip: [0.40, 0.65], pfrMax: 0.12 } };
// stats, secrets, tells and detective run at one rung: the Card Room (the old bots) unless argument 4 names another
const benchRung = () => { const r = process.argv[4] != null && process.argv[4] !== '' ? +process.argv[4] : 2; T.setRung(r); console.log('(rung: ' + T.RUNGS[r].name + ')'); return r; };
function stats() {
  benchRung();
  console.log('\n# (a) Stat bands per archetype (5-handed, many generated tables)');
  const S = {};
  for (const a of ARCHS) S[a] = { hands: 0, vp: 0, pf: 0, agg: 0, pas: 0, fb: 0, fbn: 0 };
  const tables = N(30), per = N(200) > 20 ? Math.round(200 * Math.min(1, scale * 4)) : 40;
  for (let t = 0; t < tables; t++) {
    freshTable(); T.setMode('table');
    play(AGENTS.neverBluff, per, G => {
      const vp = {}, pf = {};
      for (const a of G.acts) {
        const ar = G.eff[a.p].arch, s = S[ar];
        if (!s) continue;
        if (a.street === 0) { if (a.type === 'raise' || (a.type === 'call' && a.ctx.toCall > 0)) vp[a.p] = 1; if (a.type === 'raise') pf[a.p] = 1; }
        else {
          if (a.type === 'raise') s.agg++; else if (a.type === 'call' && a.ctx.toCall > 0) s.pas++;
          if (a.ctx.toCall > 0) { s.fbn++; if (a.type === 'fold') s.fb++; }
        }
      }
      for (let p = 1; p < G.n; p++) { const s = S[G.eff[p].arch]; s.hands++; s.vp += vp[p] || 0; s.pf += pf[p] || 0; }
    });
  }
  for (const a of ARCHS) {
    const s = S[a], vpip = s.vp / s.hands, pfr = s.pf / s.hands, afq = s.agg / Math.max(1, s.agg + s.pas), ftb = s.fb / Math.max(1, s.fbn);
    const se = Math.sqrt(vpip * (1 - vpip) / s.hands);
    console.log(`${a.padEnd(8)} hands=${s.hands}  VPIP ${pct(vpip)} ±${pct(se)}  PFR ${pct(pfr)}  bets/raises vs calls ${pct(afq)}  fold to bet ${pct(ftb)} (n=${s.fbn})`);
    const b = BANDS[a];
    check(vpip >= b.vpip[0] && vpip <= b.vpip[1], `${a} VPIP ${pct(vpip)} inside ${pct(b.vpip[0])}-${pct(b.vpip[1])}`);
    if (b.pfrMax != null) check(pfr <= b.pfrMax, `${a} raises preflop rarely (PFR ${pct(pfr)} <= ${pct(b.pfrMax)})`);
  }
}

// ---------- (b) naive strategies can't farm any bot; the answer key can ----------
// Heads-up against each archetype, over several generated bots (a fresh table every `block` hands, so adaptation
// and memory play out the way they would for a real player). Pass: no naive strategy beats a bot by more than
// 5 bb/100 with confidence (mean - 1.645 SE above 5 fails). The best-EV follower should win clearly.
function naive() {
  console.log('\n# (b) Naive strategies heads-up vs each archetype (bb/100 for you, ± standard error)');
  const names = ['alwaysFold', 'alwaysCall', 'alwaysRaise', 'bluffRivers', 'neverBluff'];
  const hands = N(20000), block = Math.min(2000, hands);
  const rows = {};
  for (const a of ARCHS) {
    for (const nm of names) {
      const xs = [];
      for (let done = 0; done < hands; done += block) { freshTable(); T.setMode(archIndex(a)); xs.push(...play(AGENTS[nm], Math.min(block, hands - done))); }
      const r = per100(xs);
      rows[a + nm] = r;
      console.log(`${a.padEnd(8)} ${nm.padEnd(12)} ${fmt(r)}`);
      check(r.m - 1.645 * r.se <= 5, `${nm} does not beat the ${a} by more than 5 bb/100`);
    }
    const bh = N(2000), xs = [];
    for (let done = 0; done < bh; done += 500) { freshTable(); T.setMode(archIndex(a)); xs.push(...play(AGENTS.bestEV, Math.min(500, bh - done))); }
    const r = per100(xs);
    console.log(`${a.padEnd(8)} ${'bestEV'.padEnd(12)} ${fmt(r)}`);
    const bestNaive = Math.max(...names.map(nm => rows[a + nm].m));
    check(r.m > bestNaive, `the best-EV follower beats every naive strategy vs the ${a} (${r.m.toFixed(1)} > ${bestNaive.toFixed(1)})`);
  }
}

// ---------- (c) adaptation: a fixed exploit earns less as the session goes on ----------
// Take the naive strategy that earns most against the archetype, play many 500-hand sessions against a fresh bot,
// and compare your win rate in hands 1-100 with hands 401-500.
// The strongest naive strategy in (b) against every archetype is the honest one, so that's the exploit we test.
const EXPLOITS = { nit: 'neverBluff', maniac: 'neverBluff', station: 'neverBluff', regular: 'neverBluff' };
function adapt() {
  console.log('\n# (c) Adaptation over a 500-hand session (bb/100 early vs late, and late vs bots with memory off)');
  const sessions = N(40);
  const run = (a, mem) => {
    const early = [], late = [];
    T.setMemory(mem);
    for (let s = 0; s < sessions; s++) {
      seed = 50000 + s * 13; // same tables and cards with and without memory
      freshTable(); T.setMode(archIndex(a));
      const xs = play(AGENTS[EXPLOITS[a]], 500);
      early.push(...xs.slice(0, 100)); late.push(...xs.slice(400));
    }
    T.setMemory(true);
    return { e: per100(early), l: per100(late) };
  };
  for (const a of ARCHS) {
    const on = run(a, true), off = run(a, false);
    console.log(`${a.padEnd(8)} ${EXPLOITS[a].padEnd(11)} memory on: 1-100 ${fmt(on.e)}  401-500 ${fmt(on.l)}`);
    console.log(`${''.padEnd(20)} memory off: 1-100 ${fmt(off.e)}  401-500 ${fmt(off.l)}`);
    check(on.l.m < off.l.m, `late in the session the ${a} gives up less to ${EXPLOITS[a]} when it remembers you (${on.l.m.toFixed(1)} < ${off.l.m.toFixed(1)})`);
  }
}

// ---------- (d) the same spot twice doesn't always get the same answer ----------
// Freeze a bot's decision point and let it decide 1000 times (fresh equity estimate and die roll each time).
function repeat() {
  console.log('\n# (d) Same spot, 1000 decisions: how often does the bot mix 2+ actions?');
  const spots = N(120);
  let mixed = 0, total = 0;
  freshTable(); T.setMode('table');
  T.setBotIters(120);
  while (total < spots) {
    T.unlockShark(false);
    T.newHand();
    if (T.state().idle) { T.rebuy(); drain(); continue; } // broke: buy back in (an idle hand has no decisions)
    let G = T.state(), guard = 0;
    while (!G.over && ++guard < 200) {
      if (G.turn > 0 && total < spots && E.rand() < 0.5) {
        const seen = {};
        for (let i = 0; i < 1000; i++) seen[T.botDecide(G.turn).type] = 1;
        total++; if (Object.keys(seen).length >= 2) mixed++;
      }
      if (G.turn === 0) T.humanAct('call');
      else if (queue.length) queue.shift()();
      G = T.state();
      if (!queue.length && !G.over && G.turn !== 0) break;
    }
    drain();
  }
  T.setBotIters(200);
  console.log(`${mixed} of ${total} spots produced at least two different actions (${pct(mixed / total)})`);
  check(mixed / total > 0.5, 'most spots get at least two different actions');
}

// ---------- (C3) does the grader tell the truth? ----------
//  1. Following the grader's best play should beat simple agents at the full table.
//  2. Calibration: when you bet, the grader predicts the chance everyone folds (F). Compare with what happened:
//     Brier score = average of (F - outcome)^2, outcome 1 if everyone folded to that bet, else 0. Lower is better;
//     the baseline always predicts the overall fold rate. A useful model beats the baseline.
//  3. Beatability: the best-EV follower's win rate heads-up against each archetype.
//  4. Equity gap: bots estimate their equity with a few hundred random deals, the grader with its own shortcut.
//     Both are compared with a precise 20,000-deal number on random spots (mean absolute gap, in points).
function grader() {
  console.log('\n# (C3) Grader validation');
  const cal = [];
  // a calibration agent: half the time the grader's best play, half the time a random bet size it considered
  const calAgent = G => {
    const b = T.bestAction(), raises = b.A.opts.filter(o => o.kind === 'raise');
    let pick = b;
    if (raises.length && E.rand() < 0.5) { const o = raises[Math.floor(E.rand() * raises.length)]; pick = { type: 'raise', to: o.X, F: o.F }; }
    else if (b.type === 'raise') pick.F = b.A.best.F;
    return pick;
  };
  const playCal = (hands) => {
    const out = [];
    for (let h = 0; h < hands; h++) {
      T.unlockShark(false);
      T.newHand(); drain();
      let G = T.state();
      if (G.idle) { T.rebuy(); drain(); G = T.state(); }
      let guard = 0;
      while (!G.over && ++guard < 500) {
        if (G.turn === 0) {
          const a = calAgent(G), st = G.street;
          T.humanAct(a.type, a.to); drain(); G = T.state();
          if (a.type === 'raise' && a.F != null) cal.push([a.F, G.over && G.result.reason === 'fold' && G.result.winners[0] === 0 && G.street === st ? 1 : 0]);
          continue;
        }
        if (G.folded[0]) T.fastForward();
        drain(); G = T.state();
      }
      out.push((G.stacks[0] - G.start[0]) / 2);
    }
    return out;
  };
  // 1. full table, 5-handed
  const res = {};
  for (const nm of ['bestEV', 'random', 'alwaysCall', 'alwaysFold']) {
    const hands = nm === 'bestEV' ? N(1500) : N(6000), xs = [];
    for (let done = 0; done < hands; done += 500) { freshTable(); T.setMode('table'); xs.push(...play(AGENTS[nm], Math.min(500, hands - done))); }
    res[nm] = per100(xs);
    console.log(`full table  ${nm.padEnd(11)} ${fmt(res[nm])}`);
  }
  check(['random', 'alwaysCall', 'alwaysFold'].every(k => res.bestEV.m - 1.645 * res.bestEV.se > res[k].m), 'the best-EV follower clearly beats random, always-call and always-fold at the full table');
  // 2. calibration (heads-up and full table mixed)
  for (let t = 0; t < N(12); t++) { freshTable(); T.setMode(t % 2 ? 'table' : t % 4); playCal(N(150)); }
  const n = cal.length, base = sum(cal.map(c => c[1])) / n;
  const brier = sum(cal.map(([f, o]) => (f - o) * (f - o))) / n, brier0 = sum(cal.map(([, o]) => (base - o) * (base - o))) / n;
  console.log(`calibration: ${n} bets, everyone folded ${pct(base)} of the time. Brier ${brier.toFixed(4)} vs baseline ${brier0.toFixed(4)}`);
  for (const [lo, hi] of [[0, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1.01]]) {
    const b = cal.filter(c => c[0] >= lo && c[0] < hi);
    if (b.length) console.log(`  predicted ${pct(lo)}-${pct(Math.min(1, hi))}: n=${String(b.length).padStart(4)}  predicted avg ${pct(sum(b.map(c => c[0])) / b.length)}  observed ${pct(sum(b.map(c => c[1])) / b.length)}`);
  }
  check(brier < brier0, 'the grader\'s fold predictions beat the no-skill baseline (lower Brier score)');
  // 3. beatability heads-up
  for (const a of ARCHS) {
    const xs = [];
    for (let done = 0; done < N(1500); done += 500) { freshTable(); T.setMode(archIndex(a)); xs.push(...play(AGENTS.bestEV, Math.min(500, N(1500) - done))); }
    console.log(`beatability heads-up vs ${a.padEnd(8)} best-EV follower ${fmt(per100(xs))}`);
  }
  // 4. equity gap
  const gb = [], gg = [], deck = [...Array(52).keys()];
  for (let i = 0; i < N(300); i++) {
    E.shuffle(deck);
    const nb = [0, 3, 4, 5][i % 4], opps = 1 + (i % 3), hole = deck.slice(0, 2), board = deck.slice(2, 2 + nb);
    const exact = E.equityVsRandom(hole, board, 20000, opps);
    gb.push(Math.abs(E.equityVsRandom(hole, board, 500, opps) - exact));
    gg.push(Math.abs(T.graderEq(hole, board, opps) - exact));
  }
  console.log(`equity gap vs a 20,000-deal estimate: bots (500 deals) ${(sum(gb) / gb.length * 100).toFixed(2)} points, grader shortcut ${(sum(gg) / gg.length * 100).toFixed(2)} points (mean absolute, ${gb.length} random spots)`);
}

// ---------- (f) secrets: true secrets are true, decoys are false, in real play ----------
// Many generated tables. A "probe" player makes every kind of spot happen (folds, calls, half-pot and pot-size bets).
// The truth logger counts EVERY spot of every claim, including ones a player could not see (hidden cards).
// Pass: each listed claim's real rate is on the right side of its line. We also report how many claims reached
// 2,000 spots (rare spots like an overbet may not), and the rate in "moody" hands (tilted or running hot) to show
// mood doesn't flip a secret.
AGENTS.probe = G => {
  const r = E.rand(), tc = toCall(G);
  if (r < 0.2 && tc > 0) return { type: 'fold' };
  if (r < 0.6) return { type: 'call' };
  return { type: 'raise', to: G.maxBet + Math.max(G.lastRaise, Math.round((G.pot + tc) * (E.rand() < 0.5 ? 0.5 : 1))) };
};
function secrets() {
  benchRung();
  console.log('\n# (f) Secrets vs real behaviour (truth logger: every spot, seen or not)');
  const rows = [], add = (mode, tr, bots) => {
    for (const b of bots) for (const c of b.sec.claims) {
      const t = (tr[b.id] || {})[c.k];
      if (t) rows.push({ mode, name: b.name, arch: b.arch, k: c.k, truth: c.t, all: t.all, tilt: t.tilt, thr: T.CLAIMS[c.k].thr });
    }
  };
  const tables = N(16), hands = N(4000);
  for (let t = 0; t < tables; t++) {
    freshTable(); T.setMode('table'); T.truthOn(true);
    play(AGENTS.probe, hands);
    add('table', T.truth(), T.BOTS);
  }
  const huT = N(6), huH = N(2000);
  for (let t = 0; t < huT; t++) {
    freshTable(); T.truthOn(true);
    for (let i = 0; i < 4; i++) { T.setMode(i); play(AGENTS.probe, huH); }
    add('hu', T.truth(), T.BOTS);
  }
  T.truthOn(false);
  let ok = 0, bad = 0, big = 0, moodOk = 0, moodN = 0;
  const byK = {};
  for (const r of rows) {
    const n = r.all[0] + r.all[1], rate = r.all[0] / Math.max(1, n), right = r.truth ? rate > r.thr : rate <= r.thr;
    if (n < 30) continue; // too few spots to say anything (reported in the per-claim line as skipped)
    if (right) ok++; else { bad++; console.log(`  MISS ${r.mode} ${r.name} [${r.arch}] ${r.truth ? 'true' : 'decoy'} ${r.k}: ${pct(rate)} vs line ${pct(r.thr)} (n=${n})`); }
    if (n >= 2000) big++;
    const tn = r.tilt[0] + r.tilt[1];
    if (tn >= 100) { moodN++; const tr = r.tilt[0] / tn; if (r.truth ? tr > r.thr : tr <= r.thr) moodOk++; else console.log(`  MOOD MISS ${r.mode} ${r.name} [${r.arch}] ${r.truth ? 'true' : 'decoy'} ${r.k}: ${pct(tr)} in moody hands vs line ${pct(r.thr)} (n=${tn}; overall ${pct(rate)})`); }
    const s = byK[r.k] || (byK[r.k] = { t: [0, 0, 0], f: [0, 0, 0] }), side = r.truth ? s.t : s.f;
    side[0] += r.all[0]; side[1] += n; side[2]++;
  }
  console.log('claim          line   true secrets (pooled rate, bots)   decoys (pooled rate, bots)');
  for (const k of Object.keys(T.CLAIMS)) {
    const s = byK[k]; if (!s) continue;
    const f = x => x[2] ? `${pct(x[0] / x[1]).padStart(6)} over ${String(x[1]).padStart(6)} spots (${x[2]})` : '   -'.padEnd(30);
    console.log(`${k.padEnd(14)} ${pct(T.CLAIMS[k].thr).padStart(5)}  ${f(s.t).padEnd(34)} ${f(s.f)}`);
  }
  console.log(`listed claims on the right side of the line: ${ok}/${ok + bad} (claims with 30+ spots); ${big} of them had 2,000+ spots`);
  console.log(`in moody hands (tilt or hot streak, claims with 100+ such spots): ${moodOk}/${moodN} still on the right side`);
  check(bad === 0, `every true secret is true and every decoy false in real play (${ok}/${ok + bad})`);
  check(moodOk === moodN, `mood never flips a secret (${moodOk}/${moodN})`);
}

// ---------- (g) tells carry real but imperfect information ----------
// Likelihood ratio of a tell: how much more often the signal shows up with a strong hand than with a weak one.
//   LR = P(signal | strong) / P(signal | weak)      (a reverse tell: P(signal | weak) / P(signal | strong))
// Strong = beats 70%+ of random hands on the final board, weak = under 50%. Counted per decision after the flop
// (size: per bet, signal = 85%+ of the pot). LR 1 = no information; a real tell should be clearly above 1 but the
// signal must not be certain (P(signal | strong) well below 100%). Noise channels (bots without that tell) ~ 1.
// The standard error of ln(LR) is sqrt((1-p1)/x1 + (1-p2)/x2), x = signals seen (delta method).
function tells() {
  benchRung();
  console.log('\n# (g) Tell likelihood ratios at three tell strengths (TELL_STR)');
  for (const str of [0.5, 1, 1.5]) {
    T.setTellStr(str);
    const acc = {};
    const bump = (key, cls, on) => { const a = acc[key] || (acc[key] = { S: [0, 0], W: [0, 0] }); a[cls][1]++; if (on) a[cls][0]++; };
    for (let t = 0; t < N(8); t++) {
      freshTable(); T.setMode('table');
      play(AGENTS.probe, N(1500), G => {
        for (let p = 1; p < G.n; p++) {
          const b = G.eff[p]; if (!b || !b.tell) continue;
          const s = E.equityVsRandom(G.hole[p], G.board, 200, 1), cls = s >= 0.7 ? 'S' : s < 0.5 ? 'W' : null;
          if (!cls) continue;
          for (const a of G.acts) {
            if (a.p !== p || a.street === 0) continue;
            const kind = ch => ch + (b.tell.ch === ch ? (b.tell.dir > 0 ? ' real' : ' reverse') : ' noise');
            if (a.sig) for (const ch of ['tank', 'chat', 'fiddle']) bump(kind(ch), cls, a.sig[ch]);
            if (a.type === 'raise') bump(kind('size'), cls, a.frac >= 0.85);
          }
        }
      });
    }
    console.log(`TELL_STR ${str}:`);
    for (const key of Object.keys(acc).sort()) {
      const a = acc[key], p1 = a.S[0] / Math.max(1, a.S[1]), p2 = a.W[0] / Math.max(1, a.W[1]);
      const rev = / reverse$/.test(key), lr = rev ? p2 / Math.max(1e-9, p1) : p1 / Math.max(1e-9, p2);
      const se = Math.sqrt((1 - p1) / Math.max(1, a.S[0]) + (1 - p2) / Math.max(1, a.W[0]));
      console.log(`  ${key.padEnd(15)} P(signal|strong) ${pct(p1).padStart(6)} (n=${a.S[1]})  P(signal|weak) ${pct(p2).padStart(6)} (n=${a.W[1]})  LR ${lr.toFixed(2)} [${(lr * Math.exp(-1.645 * se)).toFixed(2)}-${(lr * Math.exp(1.645 * se)).toFixed(2)}]`);
      if (str === 1 && / real$| reverse$/.test(key)) {
        check(lr * Math.exp(-1.645 * se) > 1.5, `${key} tell carries real information at the default strength (LR ${lr.toFixed(2)})`);
        check((rev ? p2 : p1) < 0.9, `${key} tell is imperfect: the signal is not always there (${pct(rev ? p2 : p1)})`);
      }
    }
  }
  T.setTellStr(1);
}

// ---------- (h) detectives: patient vs jumpy, and hands to crack per archetype ----------
// The case-file rules a real player faces: a claim only collects evidence while a case is open on it, at most 2 open
// cases per bot, closing a case throws its evidence away, and the verdict is hidden (the detective must judge the
// raw counts itself; here it computes the same Beta posterior a stats-minded player could).
// Patient: opens the first 2 listed claims, accuses once P(real) > 0.9, drops a case once P(real) < 0.25 with 8+ spots
// (probably a decoy) and opens the next claim. Jumpy: accuses as soon as the 10-spot minimum allows, whatever the evidence says.
// Both name their estimate as the rate they saw. Payout as accuse() pays: 4bb x tier x (0.5 + closeness), half now,
// half if proved within 15 hands (the probe player doesn't steer toward proof, so both bounds are reported), stake 16bb.
// Each detective plays its own copy of the same seeded games (opening a case uses no randomness, so the cards match).
// Hands to crack = hands until the patient detective accuses a TRUE secret (it has to find and open it first).
function detective() {
  benchRung();
  console.log('\n# (h) Detectives: patient (P(real) > 0.9) vs jumpy (as soon as 10 spots allow), open-case rules; hands to crack per archetype');
  const tables = N(12), hands = N(400);
  const POL = {
    patient: { fire: r => r.n >= T.MIN_EV && r.post > 0.9, drop: r => r.n >= 8 && r.post < 0.25 },
    jumpy: { fire: r => r.n >= T.MIN_EV, drop: () => false },
  };
  const out = {}, crack = {}, byClaim = {};
  for (const k of Object.keys(POL)) out[k] = { half: [], full: [], acc: 0, right: 0, cracked: 0, hunch: 0, q: [] };
  for (let t = 0; t < tables; t++) {
    for (const k of Object.keys(POL)) {
      const P = POL[k];
      seed = 70000 + t * 17; freshTable(); T.setMode('table');
      const done = {}, net = {}; T.BOTS.forEach(b => { net[b.id] = { half: 0, full: 0 }; });
      const top = b => { // keep 2 cases open on the next claims not yet judged, most frequent spot first (shown in the case file)
        const rows = byFreq(T.caseClaims(b));
        let open = rows.filter(r => r.open).length;
        for (const r of rows) if (open < 2 && !r.open && !done[b.id + r.k]) { if (T.openClaim(b.id, r.k).ok) open++; }
      };
      T.BOTS.forEach(top);
      let h = 0;
      play(AGENTS.probe, hands, () => {
        h++;
        for (const b of T.BOTS) {
          for (const r of T.caseClaims(b)) {
            if (!r.open || done[b.id + r.k]) continue;
            if (P.drop(r)) { T.closeClaim(b.id, r.k); done[b.id + r.k] = 1; continue; }
            if (!P.fire(r)) continue;
            const truth = b.sec.claims.find(c => c.k === r.k).t, guess = r.n ? r.hits / r.n : r.cl.thr;
            const q = T.closeness(guess, T.trueRate(b, r.k)), prize = T.BOUNTY_BB * r.tier.mult * (0.5 + q);
            const o = out[k]; o.acc++; o.q.push(q); if (r.tier.mult === 3) o.hunch++;
            if (truth) { net[b.id].half += prize / 2; net[b.id].full += prize; o.right++; o.cracked++; if (k === 'patient') {
              (crack[b.arch] || (crack[b.arch] = [])).push(h); (byClaim[r.k] || (byClaim[r.k] = [])).push(h); } }
            else { net[b.id].half -= T.STAKE_BB; net[b.id].full -= T.STAKE_BB; }
            done[b.id + r.k] = truth ? 'c' : 'x';
            T.closeClaim(b.id, r.k); // judged: free the slot (the game closes it on an accusation too)
          }
          top(b);
        }
      });
      for (const b of T.BOTS) {
        out[k].half.push(net[b.id].half); out[k].full.push(net[b.id].full);
        if (k === 'patient') for (const c of b.sec.claims.filter(x => x.t)) if (done[b.id + c.k] !== 'c') {
          (crack[b.arch] || (crack[b.arch] = [])).push(Infinity); (byClaim[c.k] || (byClaim[c.k] = [])).push(Infinity);
        }
      }
    }
  }
  const cases = tables * 4, ms = xs => { const m = sum(xs) / xs.length, sd = Math.sqrt(sum(xs.map(x => (x - m) * (x - m))) / Math.max(1, xs.length - 1)); return `${m >= 0 ? '+' : ''}${m.toFixed(2)} ± ${(sd / Math.sqrt(xs.length)).toFixed(2)}`; };
  for (const k of Object.keys(POL)) {
    const o = out[k];
    console.log(`${k.padEnd(8)} bounty per case: ${ms(o.half)}bb (no proof) / ${ms(o.full)}bb (all proved)  (n=${cases} cases, ${hands} hands each)  ` +
      `accusations ${(o.acc / cases).toFixed(2)}/case, right ${pct(o.right / Math.max(1, o.acc))}, hunch-tier ${pct(o.hunch / Math.max(1, o.acc))}, ` +
      `secrets cracked ${(o.cracked / cases).toFixed(2)}/case, mean closeness ${o.q.length ? (sum(o.q) / o.q.length).toFixed(2) : '-'}`);
  }
  const q = (xs, p) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const f = v => (v === Infinity ? `>${hands}` : String(v));
  console.log(`hands to crack (true secrets, patient detective; >${hands} = not within the run):`);
  for (const a of ARCHS) {
    const xs = crack[a] || []; if (!xs.length) continue;
    console.log(`  ${a.padEnd(8)} n=${String(xs.length).padStart(3)}  25% ${f(q(xs, 0.25)).padStart(5)}  median ${f(q(xs, 0.5)).padStart(5)}  75% ${f(q(xs, 0.75)).padStart(5)}  cracked within ${hands}: ${pct(xs.filter(x => x !== Infinity).length / xs.length)}`);
  }
  console.log('  by claim (median):', Object.keys(byClaim).sort().map(k => `${k} ${f(q(byClaim[k], 0.5))} (n=${byClaim[k].length})`).join(', '));
  check(sum(out.patient.half) / cases > sum(out.jumpy.half) / cases, 'the patient detective earns more per case than the jumpy one');
}

// The order a sensible player opens cases in: the claim whose spot comes up most often first (the case file shows
// "about N spots per 100 hands" for each claim, measured by the freq section below).
const byFreq = rows => rows.slice().sort((a, b) => (T.SPOTS_PER_100[b.k] || 0) - (T.SPOTS_PER_100[a.k] || 0));

// ---------- (h2) spot frequency: how often each claim's spot comes up ----------
// Truth logger over full-table play at the Card Room: spots per 100 hands for each claim, pooled over every bot that
// lists it (real or decoy). These numbers are what the case file shows, so a player can tell a fast case from a slow one.
function freq() {
  benchRung();
  console.log('\n# (h2) Spots per 100 full-table hands, per claim (truth logger, every spot seen or not)');
  const tables = N(8), hands = N(1500), tot = {}, seen = {};
  for (let t = 0; t < tables; t++) {
    seed = 81000 + t; freshTable(); T.setMode('table'); T.truthOn(true);
    play(AGENTS.probe, hands);
    const tr = T.truth();
    for (const b of T.BOTS) for (const c of b.sec.claims) {
      const x = (tr[b.id] || {})[c.k], s = tot[c.k] || (tot[c.k] = [0, 0]);
      s[0] += x ? x.all[0] + x.all[1] : 0; s[1] += hands;
      const v = seen[c.k] || (seen[c.k] = [0, 0]); v[0] += x ? x.seen[0] + x.seen[1] : 0; v[1] += hands;
    }
  }
  T.truthOn(false);
  const o = {};
  for (const k of Object.keys(tot).sort()) { o[k] = Math.round(100 * seen[k][0] / seen[k][1]); console.log(`${k.padEnd(14)} ${(100 * tot[k][0] / tot[k][1]).toFixed(1).padStart(6)} spots per 100 hands, ${(100 * seen[k][0] / seen[k][1]).toFixed(1).padStart(6)} of them you can see`); }
  console.log('SPOTS_PER_100 (seen, rounded) = ' + JSON.stringify(o));
}

// ---------- (h3) cracking pace: hands to crack, per rung and archetype ----------
// The patient detective (P(real) > 0.9, opens the most frequent spots first) on fresh full tables at each rung.
// First crack = hands until it cracks its FIRST true secret on that bot (the "one secret per bot in 40-80 hands" goal).
// Also: the starter table's easy bot (a brand-new player's first table) and heads-up daily-style suspects (same rules as
// the daily case: heads-up-only claims, never a station). >hands = not cracked within the run.
function crackRun(setup, hands) {
  const tracked = setup(), first = {}, all = [], done = {};
  const top = b => { const rows = byFreq(T.caseClaims(b)); let open = rows.filter(r => r.open).length;
    for (const r of rows) if (open < 2 && !r.open && !done[b.id + r.k] && !r.cracked) { if (T.openClaim(b.id, r.k).ok) open++; } };
  tracked.forEach(top);
  let h = 0;
  play(AGENTS.probe, hands, () => {
    h++;
    for (const b of tracked) {
      for (const r of T.caseClaims(b)) {
        if (!r.open || done[b.id + r.k]) continue;
        if (r.n >= 8 && r.post < 0.25) { T.closeClaim(b.id, r.k); done[b.id + r.k] = 1; continue; }
        if (r.n < T.MIN_EV || r.post <= 0.9) continue;
        const truth = b.sec.claims.find(c => c.k === r.k).t;
        done[b.id + r.k] = 1; T.closeClaim(b.id, r.k);
        if (truth) { all.push({ arch: b.arch, k: r.k, h, easy: b.sec.easy === r.k }); if (first[b.id] == null) first[b.id] = h; }
      }
      top(b);
    }
  });
  return tracked.map(b => ({ arch: b.arch, first: first[b.id] == null ? Infinity : first[b.id], b })).concat([{ all }]);
}
function crackpace() {
  console.log('\n# (h3) Cracking pace: hands to the FIRST cracked secret per bot (patient detective, most frequent spots first)');
  const q = (xs, p) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const hands = N(300), tables = N(10), f = v => (v === Infinity ? `>${hands}` : String(v));
  const line = (label, xs) => `${label.padEnd(22)} n=${String(xs.length).padStart(3)}  25% ${f(q(xs, 0.25)).padStart(5)}  median ${f(q(xs, 0.5)).padStart(5)}  75% ${f(q(xs, 0.75)).padStart(5)}  within 80: ${pct(xs.filter(x => x <= 80).length / xs.length)}`;
  const med = {};
  for (let r = 0; r < T.RUNGS.length; r++) {
    T.setRung(r);
    const by = {}, sec = {};
    for (let t = 0; t < tables; t++) {
      const res = crackRun(() => { seed = 72000 + t * 13; freshTable(); T.setMode('table'); return T.BOTS.slice(); }, hands);
      for (const x of res) if (x.all) { for (const a of x.all) (sec[a.k] || (sec[a.k] = [])).push(a.h); } else (by[x.arch] || (by[x.arch] = [])).push(x.first);
    }
    console.log(`-- ${T.RUNGS[r].name}`);
    for (const a of ARCHS) if (by[a]) { console.log('  ' + line(a, by[a])); med[r + a] = q(by[a], 0.5); }
    console.log('    cracks by claim (median hand of the crack, all cracks): ' + Object.keys(sec).sort().map(k => `${k} ${q(sec[k], 0.5)} (n=${sec[k].length})`).join(', '));
  }
  T.setRung(2);
  // starter table: the station flagged as the starter has "plays too many hands" listed first
  const st = [];
  for (let t = 0; t < N(30); t++) {
    const res = crackRun(() => { seed = 73000 + t; T.newTable(seed, true); E.setSeed(seed * 7919); T.setGame('nlh'); T.unlockShark(false); T.setMode('table');
      const b = T.BOTS.find(x => x.starter); return b ? [b] : []; }, N(120));
    if (res.length > 1) st.push(res[0].first);
  }
  console.log(line('starter bot, 1st crack', st));
  // daily-style suspects: heads-up, heads-up-only secrets, archetypes as the daily picks them
  const dl = [];
  for (let t = 0; t < N(30); t++) {
    const res = crackRun(() => { seed = 74000 + t; freshTable(); const pick = ['nit', 'maniac', 'regular'][t % 3], i = T.BOTS.findIndex(b => b.arch === pick);
      if (i < 0) return []; const b = T.BOTS[i]; b.sec = T.deriveSecrets(b, true); T.setMode(i); return [b]; }, N(150));
    if (res.length > 1) dl.push(res[0].first);
  }
  console.log(line('daily-style suspect', dl));
  T.setRung(null);
  check(q(st, 0.5) >= 10 && q(st, 0.5) <= 25, `starter bot: first secret in a median of 10-25 hands (${q(st, 0.5)})`);
  for (const r of [0, 1]) for (const a of ARCHS) if (med[r + a] != null) check(med[r + a] <= 80, `${T.RUNGS[r].name} ${a}: a first secret within ~80 hands (median ${f(med[r + a])})`);
  check(q(dl, 0.5) <= 60, `daily-style suspect: a secret within ~60 hands (median ${f(q(dl, 0.5))})`);
}

// ---------- (i) the Film Room student: following feedback vs ignoring it ----------
// A simulated student plays every spot with a simple rule: its own equity vs random hands (plus a personal bias per
// skill) against the price. Facing a bet it folds below the pot odds, raises far above them, else calls; with nothing
// to call it bets above 62%, else checks. It starts with a real leak (bias -0.15: it folds and checks too much) so there is something to learn.
// The follower reads the feedback on each MISTAKE (red grade): if the best play was more aggressive than its pick, it
// nudges that skill's bias up 0.05; more passive, down 0.05. The ignorer never changes. Both: placement test, 6 practice sessions of 8
// spots, then a retest on 12 fresh spots. Measured: mistake rate (red grades) before vs after, two-proportion z-test.
function student() {
  console.log('\n# (i) Film Room student: follows feedback vs ignores it');
  const per = N(6), lvl = k => (k === 'fold' ? 0 : k === 'call' || k === 'check' ? 1 : 2);
  const res = {};
  // Sensitivity: an "eager" follower takes 3x bigger steps (0.15), to see whether the step size is what limits it.
  const STEP = { follows: 0.05, eager: 0.15, ignores: 0 };
  for (const group of ['follows', 'eager', 'ignores']) {
    const r = res[group] = { b: [0, 0], a: [0, 0] };
    for (let i = 0; i < per; i++) {
      freshTable(); T.resetFilm();
      const bias = {}; Object.keys(T.SKILLS).forEach(k => { bias[k] = -0.15; });
      const pick = s => {
        if (s.skill === 'reads') return { read: 'value' };
        const eq = E.equityVsRandom(s.hole, s.board, 200, Math.max(1, s.opps)), x = eq + bias[s.skill];
        const po = s.owe > 0 ? s.owe / (s.pot + s.owe) : 0, raise = s.opts.find(o => o.kind === 'raise');
        const kind = s.owe > 0 ? (x < po ? 'fold' : raise && x > po + 0.3 ? 'raise' : 'call') : (raise && x > 0.62 ? 'raise' : 'call');
        const o = s.opts.find(y => (kind === 'raise' ? y.kind === 'raise' : kind === 'fold' ? y.kind === 'fold' : y.key === 'call'));
        return { key: (o || s.opts[0]).key };
      };
      const runSess = (kind, tally, learn) => {
        const sess = T.buildSession(kind);
        for (const s of sess.spots) {
          const p = pick(s), a = T.answerSpot(sess, p.key || null, p.read || null);
          if (tally && s.skill !== 'reads') { tally[1]++; if (a.g && a.g.grade === 'bad') tally[0]++; }
          if (learn && a.g && a.g.grade === 'bad') { const d = lvl(a.g.best.kind) - lvl(a.g.ch.kind); if (d) bias[s.skill] += learn * Math.sign(d); }
          sess.i++;
        }
        T.finishFilmSession(sess);
      };
      runSess('placement', r.b, STEP[group]);
      for (let k = 0; k < 6; k++) runSess('practice', null, STEP[group]);
      runSess('retest', r.a, false);
      if (STEP[group]) { r.bias = r.bias || {}; for (const k of Object.keys(bias)) (r.bias[k] = r.bias[k] || []).push(bias[k]); }
    }
    const z = E.twoPropZ(r.b[0], r.b[1], r.a[0], r.a[1]);
    console.log(`${group.padEnd(8)} mistakes before ${r.b[0]}/${r.b[1]} (${pct(r.b[0] / Math.max(1, r.b[1]))}) -> after ${r.a[0]}/${r.a[1]} (${pct(r.a[0] / Math.max(1, r.a[1]))}), z = ${z.toFixed(2)}${Math.abs(z) < 1.645 ? ' (not beyond noise)' : ''}  [${per} students]`);
  }
  const f = res.follows, g = res.ignores;
  for (const gname of ['follows', 'eager']) {
    const gb = res[gname].bias;
    if (gb) console.log(`${gname} learned bias by skill (started at -0.15): ` + Object.keys(gb).map(k => `${k} ${(sum(gb[k]) / gb[k].length).toFixed(2)}`).join(', '));
  }
  console.log(`difference in retest mistake rate (ignores - eager): ${pct(g.a[0] / Math.max(1, g.a[1]) - res.eager.a[0] / Math.max(1, res.eager.a[1]))}, z = ${E.twoPropZ(g.a[0], g.a[1], res.eager.a[0], res.eager.a[1]).toFixed(2)}`);
  console.log(`difference in retest mistake rate (ignores - follows): ${pct(g.a[0] / Math.max(1, g.a[1]) - f.a[0] / Math.max(1, f.a[1]))}, z = ${E.twoPropZ(g.a[0], g.a[1], f.a[0], f.a[1]).toFixed(2)}`);
}

// ---------- (j) the Stakes Ladder: how hard is each rung? ----------
// Full table (you + 4 bots from the rung's pool), a fresh table every 500 hands, seeded. Agents:
//  alwaysCall / alwaysRaise / random: naive (from above). tightPassive: plays only good hands, never bets or raises,
//  calls when its equity vs random beats the price by 10 points.
//  reader: an "honest reader" that only uses what a player can see: its own equity vs random hands, and the dossier
//  (every bot's betting and showdowns, as Beta posteriors). It value-bets good hands, bluffs a bot that folds a lot to
//  its bets, calls lighter against bots whose river bets showed down as bluffs, and folds more to passive bots' bets.
//  bestEV: the old oracle (follows the grader, which knows the bots' real rules). Reported, not tuned to.
// Targets: naive agents lose on the top three rungs; the reader wins clearly on rung 1, modestly in the middle and is
// near break-even to a small win at the top.
const eqOf = G => E.equityVsRandom(G.hole[0], G.board, G.hole[0].length === 4 ? 80 : 150, Math.max(1, G.folded.filter(f => !f).length - 1));
AGENTS.tightPassive = G => {
  const e = eqOf(G), tc = toCall(G), po = tc > 0 ? tc / (G.pot + tc) : 0, opps = Math.max(1, G.folded.filter(f => !f).length - 1);
  if (tc === 0) return { type: 'call' };
  const want = G.street === 0 ? 1.6 / (opps + 1.6) : po + 0.10; // preflop: roughly the top 30% of hands at a 5-way table
  return e >= want ? { type: 'call' } : { type: 'fold' };
};
AGENTS.reader = G => {
  const D = T.dossier(), e = eqOf(G), tc = toCall(G), po = tc > 0 ? tc / (G.pot + tc) : 0;
  const live = []; for (let p = 1; p < G.n; p++) if (!G.folded[p]) live.push(p);
  const opps = live.length, mean = (a, prior, n0) => (a[0] + prior * n0) / (a[0] + a[1] + n0), obs = a => a[0] + a[1];
  const st = live.map(p => D[G.ids[p]] || { fold: [0, 0], bet: [0, 0], vpip: [0, 0], sd: [0, 0] });
  const foldRate = st.reduce((x, d) => x * mean(d.fold, 0.4, 6), 1);              // all of them fold to a bet
  const bluffy = st.some(d => obs(d.sd) >= 4 && mean(d.sd, 0.3, 4) > 0.4);       // their river bets were often bluffs
  const passive = st.every(d => obs(d.bet) >= 10 && mean(d.bet, 0.35, 6) < 0.25); // they rarely bet: a bet means a hand
  // s1 = its chance to beat ONE random hand (equity vs k random hands is about s1^k), so lines don't depend on the crowd
  const s1 = Math.pow(e, 1 / opps);
  if (G.street === 0) {
    const raised = G.maxBet > 2;
    if (s1 > (raised ? 0.74 : 0.64)) return { type: 'raise', to: halfPot(G) };
    if (tc === 0) return { type: 'call' };
    return s1 > (raised ? 0.62 : 0.56) ? { type: 'call' } : { type: 'fold' };
  }
  if (tc === 0) {
    if (s1 > 0.72) return { type: 'raise', to: halfPot(G) };
    if (opps === 1 && foldRate > 0.55 && s1 < 0.4 && E.rand() < 0.6) return { type: 'raise', to: halfPot(G) };
    return { type: 'call' };
  }
  let m = 0.05; if (bluffy) m -= 0.07; if (passive) m += 0.10;
  if (s1 > 0.86) return { type: 'raise', to: halfPot(G) };
  return e >= po + m ? { type: 'call' } : { type: 'fold' };
};
function ladderBench() {
  console.log('\n# (j) Stakes Ladder difficulty: bb/100 for you at the full table, per rung (± standard error)');
  const games = (process.argv[4] || 'nlh+plo').split('+');
  const names = (process.argv[5] || 'alwaysCall+alwaysRaise+tightPassive+random+reader+bestEV').split('+'); // agents joined by +
  const res = {};
  const only = process.argv[6] ? process.argv[6].split('+').map(Number) : null; // optional rung filter, e.g. 3+4
  for (const gm of games) for (let r = 0; r < T.RUNGS.length; r++) {
    if (only && only.indexOf(r) < 0) continue;
    T.setRung(r);
    const row = [];
    for (const nm of names) {
      const hands = nm === 'bestEV' ? N(gm === 'plo' ? 800 : 1500) : N(gm === 'plo' ? 3000 : 6000), xs = [];
      seed = 90000 + r * 1000 + (+process.argv[7] || 0); // the same tables and cards for every agent on this rung (argv 7: a seed offset, for independent extra samples)
      for (let done = 0; done < hands; done += 500) { freshTable(gm); T.setMode('table'); xs.push(...play(AGENTS[nm], Math.min(500, hands - done))); }
      const x = per100(xs); res[gm + r + nm] = x;
      row.push(`${nm} ${x.m >= 0 ? '+' : ''}${x.m.toFixed(1)}±${x.se.toFixed(1)}`);
    }
    console.log(`${gm.toUpperCase().padEnd(4)} ${T.RUNGS[r].name.padEnd(12)} ${row.join('  ')}`);
  }
  T.setRung(null);
  for (const gm of games) {
    for (let r = 2; r < 5; r++) for (const nm of ['alwaysCall', 'alwaysRaise', 'tightPassive', 'random']) {
      const x = res[gm + r + nm]; if (!x) continue; // (skipped rungs have no result)
      check(x.m + 1.645 * x.se < 0, `${gm} ${T.RUNGS[r].name}: ${nm} loses (${x.m.toFixed(1)} ± ${x.se.toFixed(1)})`);
    }
    const rd = r => res[gm + r + 'reader'];
    if (!rd(0) || !rd(2) || !rd(4)) { if (rd(4)) check(rd(4).m < 15, `${gm} High Roller: the honest reader is near break-even or a small winner (${rd(4).m.toFixed(1)} ± ${rd(4).se.toFixed(1)})`); continue; }
    check(rd(0).m - 1.645 * rd(0).se > 0, `${gm} Basement: the honest reader wins clearly (${rd(0).m.toFixed(1)} ± ${rd(0).se.toFixed(1)})`);
    check(rd(0).m > rd(2).m && rd(2).m > rd(4).m, `${gm}: the honest reader earns less as the rungs go up (${[0, 1, 2, 3, 4].map(r => rd(r).m.toFixed(1)).join(' > ')})`);
    check(rd(4).m < 15, `${gm} High Roller: the honest reader is near break-even or a small winner (${rd(4).m.toFixed(1)} ± ${rd(4).se.toFixed(1)})`);
  }
}
// heads-up honest value betting vs the maniac on each rung (fix C target: under +120 bb/100 on the bottom rung, lower above)
function maniacBench() {
  console.log('\n# (k) Honest value betting heads-up vs the maniac, per rung');
  const rs = [];
  for (let r = 0; r < T.RUNGS.length; r++) {
    T.setRung(r); seed = 95000; const xs = [], hands = N(20000);
    for (let done = 0; done < hands; done += 500) { freshTable(); const i = T.BOTS.findIndex(b => b.arch === 'maniac'); T.setMode(i); xs.push(...play(AGENTS.neverBluff, Math.min(500, hands - done))); }
    const x = per100(xs); rs.push(x);
    console.log(`${T.RUNGS[r].name.padEnd(12)} neverBluff vs maniac ${fmt(x)}`);
  }
  T.setRung(null);
  check(rs[0].m < 120, `bottom rung: honest value betting vs the maniac under +120 bb/100 (${rs[0].m.toFixed(1)})`);
  check(rs.slice(1).every(x => x.m < rs[0].m), 'higher rungs give up less to it than the bottom rung');
}
// ---------- (l) Tilt Tower: the honest reader per floor, and calm vs tilting climbers ----------
// Per floor: the tower's real tables (the floor's rung, bots that cover your stack, taunts and all), with your stack put
// back to the floor's height every hand (towerLock), so each number is "bb/100 for the reader on this floor".
// Calm vs tilting: whole runs from 100bb (no heat), until a bust or 600 hands. Calm = the honest reader every hand.
// Tilting = the same reader, but for 15 hands after losing 20bb+ it plays loose (calls with 30%+ equity, raises 55%+):
// the classic tilt the tower is built to punish. Reported: median and mean peak, bust rate, median final height.
function towerHands(agent, n, onHand) {
  const out = [];
  for (let h = 0; h < n; h++) {
    T.newHand(); drain();
    let G = T.state(); if (G.idle) break;
    let guard = 0;
    while (!G.over && ++guard < 500) { if (G.turn === 0) { const a = agent(G); T.humanAct(a.type, a.to); } else if (G.folded[0]) T.fastForward(); drain(); G = T.state(); }
    const d = T.history()[0] ? T.history()[0].delta : 0; out.push(d);
    if (onHand && onHand(G, d) === false) break;
  }
  return out;
}
function towerBench() {
  console.log('\n# (l) Tilt Tower: honest reader per floor (stack reset to the floor height each hand), then calm vs tilting runs');
  const res = [];
  for (let f = 0; f < T.FLOORS.length; f++) {
    const xs = [], hands = N(3000);
    for (let done = 0; done < hands; done += 500) {
      seed = 99000 + f * 100 + done; E.setSeed(seed);
      T.exitTower(); T.enterTower({ fresh: true, heat: [], seed }); T.towerLock(f);
      xs.push(...towerHands(AGENTS.reader, Math.min(500, hands - done)));
    }
    const x = per100(xs); res.push(x);
    console.log(`${T.FLOORS[f].name.padEnd(12)} reader ${fmt(x)}`);
  }
  T.towerLock(null);
  let tilt = 0;
  const tilter = G => {
    if (tilt <= 0) return AGENTS.reader(G);
    const e = eqOf(G), tc = toCall(G);
    if (e > 0.55) return { type: 'raise', to: halfPot(G) };
    return tc === 0 || e > 0.30 ? { type: 'call' } : { type: 'fold' };
  };
  const runs = { calm: [], tilting: [] };
  for (const kind of ['calm', 'tilting']) for (let r = 0; r < N(24); r++) {
    seed = 98000 + r; E.setSeed(seed); tilt = 0;
    T.exitTower(); T.enterTower({ fresh: true, heat: [], seed });
    towerHands(kind === 'calm' ? AGENTS.reader : tilter, N(600), (G, d) => { if (tilt > 0) tilt--; if (kind === 'tilting' && d <= -20) tilt = 15; return !T.tower().run.done; });
    const run = T.tower().run;
    runs[kind].push({ peak: run.peak, bust: run.done, final: run.done ? 0 : run.stack / 2, hands: run.hands });
  }
  T.exitTower();
  const q = (xs, p) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  for (const k of ['calm', 'tilting']) {
    const R = runs[k], pk = R.map(x => x.peak);
    console.log(`${k.padEnd(8)} runs ${R.length}  median peak ${Math.round(q(pk, 0.5))}bb  mean peak ${Math.round(sum(pk) / pk.length)}bb  busts ${pct(R.filter(x => x.bust).length / R.length)}  median final ${Math.round(q(R.map(x => x.final), 0.5))}bb  mean hands ${Math.round(sum(R.map(x => x.hands)) / R.length)}`);
  }
  check(res[0].m > res[4].m, `the reader earns less on the High Roller floor than in the Basement (${res[0].m.toFixed(1)} > ${res[4].m.toFixed(1)})`);
  check(sum(runs.calm.map(x => x.peak)) >= sum(runs.tilting.map(x => x.peak)), 'calm climbers peak at least as high as tilting ones on average');
}
if (section === 'tower' || section === 'all') towerBench();
if (section === 'ladder' || section === 'all') ladderBench();
if (section === 'maniac' || section === 'all') maniacBench();
if (section === 'detective' || section === 'all') detective();
if (section === 'freq') freq();
if (section === 'crackpace' || section === 'all') crackpace();
if (section === 'student' || section === 'all') student();
if (section === 'tells' || section === 'all') tells();
if (section === 'secrets' || section === 'all') secrets();
if (section === 'grader' || section === 'all') grader();
if (section === 'stats' || section === 'all' || section === 'quick') stats();
if (section === 'naive' || section === 'all' || section === 'quick') naive();
if (section === 'adapt' || section === 'all' || section === 'quick') adapt();
if (section === 'repeat' || section === 'all' || section === 'quick') repeat();
console.log(`\n${section} done in ${((Date.now() - t0) / 1000).toFixed(0)}s, scale ${scale}. ${failures ? failures + ' target(s) missed.' : 'All targets met.'}`);
process.exit(failures === 0 ? 0 : 1);
