// Game-logic smoke test: plays hundreds of hands with a random "human" in Hold'em and PLO, at the full
// table and heads-up against every bot. Stacks carry over between hands, so uneven stacks, side pots
// and rebuys all get exercised. Checks chip conservation, the pot-limit cap, and that hands terminate.
// Run: node simtest.js
const stub = new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : stub),
  apply: () => stub,
  set: () => true,
});
global.document = { getElementById: () => stub };
const queue = [];
global.setTimeout = f => { queue.push(f); return 0; };
const drain = () => { let n = 0; while (queue.length) { queue.shift()(); if (++n > 10000) throw new Error('timer loop'); } };
// an in-memory localStorage, so saving and loading (and corrupted saves) get exercised too
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };

const E = require('./engine.js');
// Seeded, so every run plays the same hands (pass another seed as the first argument to try different ones).
const SEED = parseInt(process.argv[2] || '20261112', 10);
E.setSeed(SEED);
require('./app.js');
const T = global.Tells;
T.setBotIters(60);
T.setHeroIters(40);
T.setSpotIters(80, 6);
T.resetWallet();
T.setRivals(false); // seat changes from rivals are tested on their own below
T.newTable(SEED);

let failures = 0;
const check = (c, m) => { if (!c) { failures++; if (failures < 30) console.log('FAIL ' + m); } };
check(T.prefs().verdict === false && T.prefs().review === false, 'verdict chips and hand review should be off by default');
check(T.prefs().talk && T.prefs().muck && T.prefs().tags && T.prefs().glow, 'glow, trash talk, mucked cards and tags should be on by default');
// the bot's rule as probabilities: always a proper distribution, and folding is impossible when nothing is owed
for (let i = 0; i < 2000; i++) {
  const toCall = E.rand() < 0.3 ? 0 : 1 + Math.floor(E.rand() * 40);
  const ctx = { toCall, po: toCall / (10 + toCall), street: Math.floor(E.rand() * 4), opps: 1 + Math.floor(E.rand() * 4), canRaise: E.rand() < 0.8 };
  const pr = T.botPolicy(Math.floor(E.rand() * 4), E.rand(), ctx);
  const ok = [pr.fold, pr.call, pr.raise].every(x => x >= 0 && x <= 1) && Math.abs(pr.fold + pr.call + pr.raise - 1) < 1e-9;
  check(ok && (toCall > 0 || pr.fold === 0) && (ctx.canRaise || pr.raise === 0), 'botPolicy is not a valid distribution: ' + JSON.stringify([ctx, pr]));
}
// soft decisions (B3): the old hard-cutoff rule, kept here as the reference. As s -> 0, with the context terms
// switched off (heads-up, no board texture, preflop to turn), the soft rule must match it exactly.
function oldPolicy(bot, adj, ctx) {
  const bluff = bot.bluff / ctx.opps;
  if (ctx.toCall <= 0) { const r = !ctx.canRaise ? 0 : adj > bot.valueBet ? Math.max(bot.aggr, bluff) : bluff; return { raise: r, call: 1 - r, fold: 0 }; }
  const need = Math.min(0.82, bot.base + bot.sens * ctx.po + (ctx.street === 0 ? bot.pre : 0)), sliver = ctx.canRaise ? bluff * 0.25 : 0;
  const value = ctx.canRaise && adj > bot.reraise;
  if (adj >= need) return value ? { raise: bot.aggr, call: 1 - bot.aggr, fold: 0 } : { raise: 0, call: 1, fold: 0 };
  const r = value ? Math.max(bot.aggr, sliver) : sliver;
  return { raise: r, call: 0, fold: 1 - r };
}
let softMatch = 0, softTotal = 0, softSpread = 0;
for (let i = 0; i < 3000; i++) {
  const toCall = E.rand() < 0.3 ? 0 : 1 + Math.floor(E.rand() * 40);
  const ctx = { toCall, po: toCall / (10 + toCall), street: Math.floor(E.rand() * 3), opps: 1, canRaise: E.rand() < 0.8 };
  const b = Math.floor(E.rand() * 4), adj = E.rand();
  const hard = T.botPolicy(b, adj, ctx, 1e-7), ref = oldPolicy(T.BOTS[b].p, adj, ctx), soft = T.botPolicy(b, adj, ctx);
  softTotal++;
  if (['fold', 'call', 'raise'].every(k => Math.abs(hard[k] - ref[k]) < 1e-6)) softMatch++;
  if (['fold', 'call', 'raise'].filter(k => soft[k] > 0.005).length >= 2) softSpread++;
}
check(softMatch >= softTotal - 3, `soft rule with s -> 0 must match the old hard cutoffs (${softMatch}/${softTotal})`);
console.log(`soft decisions: s->0 matches the old rule in ${softMatch}/${softTotal} random spots; with real softness ${softSpread} spots mix 2+ actions`);
// honest talk (B7): every archetype has 3+ plain lines per trigger, and habit claims need dossier evidence
for (const trig of Object.keys(T.TALK)) for (const a of ['nit', 'maniac', 'station', 'regular', 'shark']) {
  const plain = (T.TALK[trig][a] || []).filter(l => typeof l === 'string').length;
  check(plain >= (trig === 'tilt' && a === 'shark' ? 1 : 3), `talk pool ${trig}/${a} needs 3+ plain lines (has ${plain})`);
}
{
  const id = T.BOTS[0].id, d = T.dossier();
  const saved = d[id];
  d[id] = { hands: 0, profit: 0, fold: [0, 0], bet: [0, 0], vpip: [0, 0], pfr: [0, 0], sd: [0, 0], badges: [] };
  check(['callsMuch', 'honest', 'bluffs', 'tight'].every(c => !T.claimOK(id, c)), 'a blank dossier must not support any habit claim');
  d[id].fold = [2, 30];
  check(T.claimOK(id, 'callsMuch') && !T.claimOK(id, 'tight'), 'folding 2 of 32 times should back "calls a lot" and nothing else');
  d[id].fold = [1, 3];
  check(!T.claimOK(id, 'callsMuch'), '4 observations are too few to claim a habit');
  d[id] = saved;
}
const talkFired = {}, tagsFired = {}, grades = { good: 0, close: 0, bad: 0 };
let skillMoves = 0, decTime = 0, decCount = 0;
const sum = a => a.reduce((x, y) => x + y, 0);
const vals = o => Object.keys(o).map(k => o[k]);
const HANDS = parseInt(process.argv[3] || '50', 10); // hands per mode (10 modes); 500 = 5,000 hands
const MODES = ['table', 0, 1, 2, 3];
let sidePotHands = 0, rebuys = 0, potCapChecks = 0;
let leakCards = 0;

for (const game of ['nlh', 'plo']) {
  T.setGame(game);
  for (const m of MODES) {
    T.setMode(m);
    let hands = 0, showdowns = 0, multiway = 0, graded = 0;
    for (let h = 0; h < HANDS; h++) {
      T.unlockShark(false); // a lucky run of random all-ins can reach +400bb; the unlock has its own test below
      T.newHand(); drain();
      let G = T.state();
      if (G.idle) { T.rebuy(); drain(); G = T.state(); rebuys++; }
      check(!G.idle, 'still idle after rebuy');
      check(G.n === (m === 'table' ? 5 : 2), 'wrong table size: ' + G.n + ' seats, shark ' + T.wallet().sharkUnlocked + ', net ' + (T.wallet().stacks.you - T.wallet().buyins.you) / 2);
      check(G.hole.every(x => x.length === (game === 'plo' ? 4 : 2)), 'wrong number of hole cards');
      const skill0 = T.wallet().skill;
      const dealt = [].concat(...G.hole);
      check(new Set(dealt).size === dealt.length, 'duplicate cards dealt');
      let guard = 0;
      while (!G.over) {
        if (++guard > 400) { check(false, 'hand did not terminate'); break; }
        if (G.turn === 0) {
          const t0 = Date.now(), nd = G.decisions.length;          const r = E.rand();
          const toCall = G.maxBet - G.roundBet[0];
          if (r < 0.2 && toCall > 0) T.humanAct('fold');
          else if (r < 0.6) T.humanAct('call');
          else {
            const lim = T.maxRaiseTo(0), logLen = G.log.length;
            T.humanAct('raise', G.maxBet + G.lastRaise + Math.floor(E.rand() * 2 * G.stacks[0]));
            const line = G.log.slice(logLen).find(x => /^You (raise|bet)/.test(x));
            if (line) {
              const to = parseFloat(line.match(/to ([\d.]+)bb/)[1]) * 2;
              check(to <= lim, `raise to ${to} above the limit ${lim}`);
              if (game === 'plo') potCapChecks++;
            }
          }
          if (G.decisions.length > nd) { decTime += Date.now() - t0; decCount++; }
        } else if (G.folded[0] && E.rand() < 0.3) T.fastForward();
        drain();
        G = T.state();
        check(G.stacks.every(s => s >= 0), 'negative stack');
        check(sum(G.stacks) + G.pot === G.total, 'chips not conserved mid-hand: ' + (sum(G.stacks) + G.pot) + ' vs ' + G.total);
      }
      check(sum(G.stacks) === G.total, 'chips not conserved at end');
      check(sum(G.pots.map(p => p.amount)) === sum(G.committed), 'pots do not add up to what was put in');
      check(G.board.length === 0 || G.board.length >= 3, 'weird board length');
      check(G.result.winners.length >= 1 && G.result.winners.every(w => !G.folded[w]), 'a folded player won');
      check(G.pots.every(p => p.winners.every(w => p.elig.indexOf(w) >= 0)), 'a pot went to someone not eligible for it');
      if (G.pots.filter(p => p.elig.length > 1).length > 1) sidePotHands++;
      if (G.result.reason === 'showdown') { showdowns++; if (G.folded.filter(f => !f).length > 2) multiway++; }
      check(G.decisions.every(d => d.label && d.grade && d.say && d.why && d.eq >= 0 && d.eq <= 1), 'malformed decision');
      // the grade follows the EV: a mistake gave up at least half a big blind, good is within a quarter
      for (const d of G.decisions) {
        grades[d.grade] = (grades[d.grade] || 0) + 1;
        check(['good', 'close', 'bad'].indexOf(d.grade) >= 0, 'unknown grade ' + d.grade);
        check(d.loss >= 0 && (d.grade !== 'bad' || d.loss >= 0.5 - 1e-9) && (d.grade !== 'good' || d.loss <= 0.25 + 1e-9), `grade ${d.grade} does not fit an EV loss of ${d.loss}bb`);
        check(Number.isInteger(d.skill) && Math.abs(d.skill) <= 100, 'skill change out of range: ' + d.skill);
        check(d.grade === 'bad' ? d.skill <= 0 : d.skill >= 0, `a ${d.grade} decision moved skill the wrong way (${d.skill})`);
        check(d.glow && d.glow.key && (d.grade === 'bad') === (d.glow.gold.length > 0), 'glow does not match the grade');
        if (d.skill) skillMoves++;
      }
      check(T.wallet().skill === skill0 + sum(G.decisions.map(d => d.skill)), 'skill score is not the sum of the decisions');
      check(T.history()[0].skill === sum(G.decisions.map(d => d.skill)), 'history did not save the skill change');
      graded += G.decisions.length;
      // trash talk: a line may only fire when the EV analysis backs it
      const t = G.talk;
      if (t) {
        const i = t.info;
        talkFired[t.trigger] = (talkFired[t.trigger] || 0) + 1;
        check(t.line && t.why && t.p > 0, 'malformed talk line');
        if (t.trigger === 'bluffCalled') check(i.verdict === 'bad' && i.gainHi < 0 && i.e < 0.4, 'bluffCalled fired without a losing bluff');
        if (t.trigger === 'bluffFolds') check(i.verdict === 'good' && i.gainLo > 0 && i.e < 0.4 && G.result.winners[0] === 0, 'bluffFolds fired without a winning bluff');
        if (t.trigger === 'tooSmall') check(i.thin && i.thin.more >= i.thin.need && i.e >= 0.5, 'tooSmall fired without value left behind');
        if (t.trigger === 'badFold') check(i.e - i.po > i.margin && G.folded[0], 'badFold fired without a bad fold');
        if (t.trigger === 'badCall') check(i.po - i.e > i.margin && G.result.winners.indexOf(0) < 0, 'badCall fired without a bad call');
        if (t.trigger === 'goodCall') check(i.e - i.po > i.margin && G.result.winners.indexOf(0) >= 0, 'goodCall fired without a good call');
      }
      if (G.leakCard) {
        leakCards++;
        if (G.leakCard.title === 'Leak card') {
          const ch = T.wallet().challenge, l = ch && T.wallet().leaks[ch.type];
          check(l && l.n >= 8 && l.lost >= 3 && E.betaQuantile(0.05, 1 + l.bad, 1 + l.n - l.bad) > 0.25, 'leak card shown without strong evidence');
        }
      }
      check(G.mucked.every(p => p > 0 && G.folded[p]), 'mucked a hand that was not folded');
      check(G.mucked.length === G.folded.filter((f, p) => f && p > 0).length, 'a folded bot was not mucked');
      if (G.tag) {
        tagsFired[G.tag.kind] = (tagsFired[G.tag.kind] || 0) + 1;
        const won = G.result.winners.indexOf(0) >= 0;
        if (G.tag.kind === 'robbed') check(G.allInEq >= 0.7 && !won, 'robbed tag without a lost favourite');
        if (G.tag.kind === 'suckout') check(G.allInEq <= 0.3 && won, 'suckout tag without a won underdog');
        if (G.outs) check(G.outs.n >= 4 && Math.abs(G.outs.rule - G.allInEq) <= 0.06, 'outs shown when the rule of 2/4 is off');
      }
      // the wallet: what is on the table now matches the saved stacks, and no chips were created or lost
      const W = T.wallet();
      check(G.ids.every((id, p) => W.stacks[id] === G.stacks[p]), 'wallet out of sync with the table');
      check(sum(vals(W.stacks)) + (W.gone || 0) === sum(vals(W.buyins)) + (W.bounty || 0), 'chips in wallets != chips bought in + bounties');
      hands++;
    }
    const label = (game === 'plo' ? 'PLO ' : 'NLH ') + (m === 'table' ? 'table' : 'HU ' + T.BOTS[m].name);
    console.log(`${label.padEnd(16)} hands=${hands}  showdowns=${showdowns}  multiway=${multiway}  graded=${graded}`);
  }
}

const W = T.wallet(), Hs = T.history();
console.log(`\nside-pot hands=${sidePotHands}  your rebuys=${rebuys}  PLO raise-cap checks=${potCapChecks}  history kept=${Hs.length}`);
console.log('talk lines fired: ' + (Object.keys(talkFired).map(k => `${k} ${talkFired[k]}`).join(' · ') || 'none'));
console.log(`leak cards shown: ${leakCards}   luck: ${T.wallet().luck.n} all-ins, ${T.wallet().luck.sum.toFixed(1)}bb vs equity`);
console.log('all-in tags: ' + (Object.keys(tagsFired).map(k => `${k} ${tagsFired[k]}`).join(' · ') || 'none'));
console.log(`grades: good ${grades.good} · close ${grades.close} · mistake ${grades.bad}   skill moved on ${skillMoves} decisions   ` +
  `avg grading time ${(decTime / Math.max(1, decCount)).toFixed(1)}ms (test settings)   skill now ${T.wallet().skill}`);
check(grades.good > 0 && grades.bad > 0, 'the grader never said good, or never said mistake');
check(Object.keys(talkFired).length > 0, 'no trash talk fired in the whole run');
check(sidePotHands > 0, 'no side pots happened (test did not exercise them)');
check(potCapChecks > 0, 'no PLO raises were checked');
check(Hs.length === Math.min(300, W.stats.hands), 'history length wrong');
check(Hs[0].id === W.stats.hands, 'newest hand is not first in history');
console.log('wallets (bb): ' + Object.keys(W.stacks).map(k => `${k} ${W.stacks[k] / 2} (net ${(W.stacks[k] - W.buyins[k]) / 2})`).join(' · '));


// ---------- discovery badges and Session Wrapped (D4) ----------
{
  const D = T.dossier();
  let badges = 0;
  for (const id of Object.keys(D)) for (const b of (D[id].badges || [])) {
    badges++;
    const rule = T.BADGES.find(r => r.k === b.k);
    check(rule && rule.ok(D[id]), `badge "${b.t}" on ${id} is not backed by the dossier`);
  }
  console.log(`discovery badges earned: ${badges}`);
  let html = '';
  try { html = T.wrappedHTML(); } catch (e) { check(false, 'Session Wrapped crashed: ' + e.message); }
  check(/Your style/.test(html) && /Skill across sessions/.test(html), 'Session Wrapped is missing sections');
  const before = T.wallet().sessions.length;
  T.finishSession();
  check(T.wallet().sessions.length === Math.min(30, before + 1) && T.session().hands === 0, 'finishing a session saves it and starts a new one');
}


// ---------- feedback report (E4) ----------
{
  T.noteError('test error from simtest');
  const r = T.feedbackReport();
  check(/TELLS 1\./.test(r) && /Table seed:/.test(r) && /Bots \(hidden traits\):/.test(r) && /Last 10 hands/.test(r) && /test error from simtest/.test(r),
    'feedback report is missing a section');
  check(T.perf().grade >= 0 && T.perf().bot >= 0, 'performance timings missing');
}

// ---------- saved data: new tables, old saves and corrupted saves never crash and keep the books balanced ----------
function playOne() {
  T.newHand(); drain();
  let G = T.state(), guard = 0;
  if (G.idle) { T.rebuy(); drain(); G = T.state(); }
  while (!G.over && ++guard < 400) { if (G.turn === 0) T.humanAct('call'); drain(); G = T.state(); }
  return G;
}
const books = () => { const w = T.wallet(); return sum(vals(w.stacks)) + (w.gone || 0) === sum(vals(w.buyins)) + (w.bounty || 0); };
try {
  T.setMode('table'); T.setGame('nlh'); playOne();
  const w0 = T.wallet(), you0 = w0.stacks.you, buy0 = w0.buyins.you, skill0 = w0.skill, hist0 = T.history().length;
  const old = T.BOTS.map(b => b.id);
  T.newTable(424242);
  const w1 = T.wallet();
  check(w1.stacks.you === you0 && w1.buyins.you === buy0 && w1.skill === skill0 && T.history().length === hist0, 'new table must keep your chips, buy-ins, skill and history');
  check(T.BOTS.length === 4 && T.BOTS.every(b => old.indexOf(b.id) < 0 && w1.stacks[b.id] === 200 && w1.buyins[b.id] === 200), 'new table must seat 4 new bots with 100bb');
  check(old.every(id => !(id in w1.stacks)), 'old bots must leave the wallet');
  check(books(), 'new table broke chip conservation');
  check(JSON.stringify(T.BOTS.map(b => b.arch).sort()) === JSON.stringify(T.RUNGS[T.rung()].pool.slice().sort()), 'a new table seats the bot pool of your rung');
  const a = JSON.stringify(T.BOTS.map(b => [b.name, b.tr, b.look]));
  T.newTable(424242);
  check(JSON.stringify(T.BOTS.map(b => [b.name, b.tr, b.look])) === a, 'the same seed must generate the same bots');
  T.newTable(99); check(JSON.stringify(T.BOTS.map(b => [b.name, b.tr, b.look])) !== a, 'a different seed should generate different bots');
  check(T.BOTS.every(b => /<svg/.test(T.avatar(b.id))), 'every generated bot needs an avatar');
  playOne(); check(books(), 'chips not conserved after a hand at a new table');
  // a version-1 save (four fixed bots) migrates: your chips, buy-ins and skill survive, the old bots leave
  mem.tells_wallet = JSON.stringify({ v: 1, skill: 1234, stacks: { you: 350, walt: 100, rico: 500, barb: 50, chen: 0 },
    buyins: { you: 400, walt: 200, rico: 200, barb: 200, chen: 200 }, stats: { hands: 10, nlh: 10, plo: 0, decisions: 5, good: 3, bad: 1, biggest: 40, rebuys: 1 } });
  delete mem.tells_table; mem.tells_v1 = JSON.stringify({ walt: { hands: 3 } });
  T.reloadSaved();
  const w2 = T.wallet();
  check(w2.stacks.you === 350 && w2.buyins.you === 400 && w2.skill === 1234 && w2.stats.hands === 10, 'v1 wallet did not migrate your chips, skill and stats');
  check(!('walt' in w2.stacks) && T.BOTS.length === 4 && books(), 'v1 bots should leave and four generated bots sit down');
  playOne(); check(books(), 'chips not conserved after migrating');
  // a version-3 wallet + version-2 table (before secrets) migrate: chips kept, bounty and reads start at zero,
  // and every bot gets exactly the secrets its id derives (so an old table plays the same as a new one would)
  {
    const t2 = JSON.parse(mem.tells_table); t2.v = 2; t2.bots.forEach(b => { delete b.sec; delete b.mood.since; });
    const w3 = JSON.parse(mem.tells_wallet); w3.v = 3; delete w3.bounty; delete w3.pendBounty; delete w3.reads; delete w3.ladder;
    mem.tells_table = JSON.stringify(t2); mem.tells_wallet = JSON.stringify(w3);
    T.reloadSaved();
    const w4 = T.wallet();
    const ld = T.ladder(), net3 = (w3.stacks.you - w3.buyins.you) / 2;
    check(w4.v === 6 && w4.tilt && Array.isArray(w4.tilt.recent) && w4.bounty === 0 && w4.pendBounty === 0 && w4.reads.n === 0 && w4.stacks.you === w3.stacks.you && books(), 'v3 wallet migrates to v6 (tilt detector empty, bounty 0, reads empty, chips kept, books balanced)');
    check(ld && ld.bank === 500 + Math.max(0, net3) * 0.5 && ld.rung === 0 && ld.res.length === 5, 'save v5: an old wallet gets a ladder, bankroll from its net result at Card Room stakes');
    check(T.table().v === 3 && T.BOTS.every(b => JSON.stringify(b.sec) === JSON.stringify(T.deriveSecrets(b))), 'v2 table migrates to v3: each bot gets the secrets its id derives');
    playOne(); check(books(), 'chips conserved after the v4 migration');
  }
  // corrupted or nonsense saves: never crash, fall back to fresh defaults
  const junk = ['{', 'null', '42', '"x"', '[]', '{"v":2,"bots":[1,2]}', '{"stacks":{"you":"lots"},"buyins":{}}', '{"v":2,"seed":5,"bots":[{},{},{},{}]}', '[{"dec":1}]',
    '{"v":1,"bank":[{"sig":5}],"skills":{"x":[1]},"book":3}', '{"date":"2026-11-23","hands":"x","bot":5}'];
  for (const j of junk) {
    for (const k of ['tells_wallet', 'tells_table', 'tells_dossier2', 'tells_hist', 'tells_prefs2', 'tells_cases', 'tells_daily', 'tells_film']) mem[k] = j;
    try { T.reloadSaved(); const G = playOne(); check(G.over && books(), 'corrupted save left a broken game: ' + j); }
    catch (e) { check(false, 'corrupted save crashed the game (' + j + '): ' + e.message); }
  }
} catch (e) { check(false, 'save tests threw: ' + (e.stack || e)); }


// ---------- secrets: shape, determinism, and real play (the full check is benchmark.js "secrets") ----------
{
  const CL = T.CLAIMS, conflict = [['loosePre', 'tightPre'], ['riverFold', 'lightCall'], ['overbetNuts', 'sizeStrong', 'sizeWeak'], ['flopCalls', 'foldsToRaise']];
  let tables = 0;
  for (let s = 1; s <= 40; s++) {
    T.newTable(7000 + s); tables++;
    for (const b of T.BOTS) {
      const sec = b.sec, tr = sec.claims.filter(c => c.t), dc = sec.claims.filter(c => !c.t);
      check(tr.length >= 3 && tr.length <= 4 && dc.length === 2, `${b.name}: needs 3-4 true secrets and 2 decoys (has ${tr.length} + ${dc.length})`);
      check(tr.filter(c => CL[c.k].ch).length === 1 && tr.some(c => CL[c.k].ch === sec.tell.ch && CL[c.k].dir === sec.tell.dir), `${b.name}: exactly one real tell, matching its channel`);
      const ks = sec.claims.map(c => c.k);
      check(new Set(ks).size === ks.length && !conflict.some(g => ks.filter(k => g.indexOf(k) >= 0).length > 1), `${b.name}: secrets must not repeat or contradict each other`);
      check(JSON.stringify(T.deriveSecrets(b)) === JSON.stringify(sec), `${b.name}: secrets must be the same every time for the same bot`);
      check(T.deriveSecrets(b, true).claims.every(c => !CL[c.k].table), `${b.name}: a heads-up-only bot gets no full-table claims`);
    }
  }
  check(T.deriveSecrets(T.SHARK) === null, 'the Shark has no secrets');
  // tells: the real channel's likelihood ratio (strong s = 0.85 vs weak s = 0.4) is well above 1; other channels ~1
  {
    const lr = (ch, dir, on) => { let a = 0, b = 0; const bot = { tell: { ch, dir } }; for (let i = 0; i < 12000; i++) { if (T.tellSignals(bot, 0.85, 'call')[on]) a++; if (T.tellSignals(bot, 0.4, 'call')[on]) b++; } return (a / 12000) / Math.max(1e-9, b / 12000); };
    const real = lr('tank', 1, 'tank'), rev = 1 / lr('chat', -1, 'chat'), noise = lr('tank', 1, 'fiddle');
    check(real > 3 && rev > 3 && noise > 0.8 && noise < 1.25, // noise: ~1,200 signals a side, SE of the ratio ~4%
      `tell likelihood ratios: real ${real.toFixed(1)}, reverse ${rev.toFixed(1)}, noise channel ${noise.toFixed(2)}`);
    console.log(`tells: decision-level LR at s = 0.85 vs 0.40: real tank ${real.toFixed(1)}, reverse chat ${rev.toFixed(1)}, noise ${noise.toFixed(2)}`);
  }
  // real play: 500 full-table hands with the truth logger, every listed claim with 80+ spots must be on its side
  T.newTable(SEED + 1); T.setGame('nlh'); T.setMode('table'); T.setGrading(false); T.truthOn(true);
  for (let h = 0; h < 500; h++) {
    T.newHand(); drain(); let G = T.state();
    if (G.idle) { T.rebuy(); drain(); G = T.state(); }
    while (!G.over) { if (G.turn === 0) { const r = E.rand(), tc = G.maxBet - G.roundBet[0]; T.humanAct(r < 0.2 && tc > 0 ? 'fold' : r < 0.6 ? 'call' : 'raise', G.maxBet + Math.max(G.lastRaise, Math.round((G.pot + tc) * 0.75))); } drain(); G = T.state(); }
  }
  let checked = 0;
  const truth = T.truth();
  for (const b of T.BOTS) for (const c of b.sec.claims) {
    const t = (truth[b.id] || {})[c.k]; if (!t) continue;
    const n = t.all[0] + t.all[1], rate = t.all[0] / n;
    if (n < 80) continue;
    checked++;
    check(c.t ? rate > CL[c.k].thr : rate <= CL[c.k].thr, `${b.name} ${c.t ? 'secret' : 'decoy'} ${c.k}: real rate ${(rate * 100).toFixed(0)}% vs line ${(CL[c.k].thr * 100).toFixed(0)}% over ${n} spots`);
  }
  T.truthOn(false); T.setGrading(true);
  console.log(`secrets: ${tables} tables x 4 bots well-formed and repeatable; ${checked} listed claims checked against 500 hands of real play`);
}

// ---------- case files and accusations: evidence, payouts, lockout, books ----------
{
  T.newTable(SEED + 2); T.setGame('nlh'); T.setMode('table');
  const b = T.BOTS[0], truth = b.sec.claims.find(x => x.t), decoy = b.sec.claims.find(x => !x.t);
  const third = b.sec.claims.find(x => x.k !== truth.k && x.k !== decoy.k);
  check(T.openClaim(b.id, truth.k).ok && T.openClaim(b.id, decoy.k).ok, 'two cases open on one bot');
  check(!T.openClaim(b.id, third.k).ok, `a third open case on the same bot is refused (max ${T.MAX_OPEN})`);
  check(!T.accuse(b.id, third.k).ok, 'you cannot accuse a claim without an open case');
  const other = T.BOTS[1], ok2 = other.sec.claims.find(x => x.t);
  T.openClaim(other.id, ok2.k);
  for (let h = 0; h < 60; h++) playOne();
  const c = T.caseOf(b.id), rows = T.caseClaims(b);
  const evOpen = rows.filter(r => r.open).reduce((a, r) => a + r.n, 0), evShut = rows.filter(r => !r.open).reduce((a, r) => a + r.n, 0);
  check(c.seen === 60 && evOpen > 0 && evShut === 0, `only open cases collect evidence (open ${evOpen} spots, closed ${evShut})`);
  check(Object.keys(c.hid).length >= 2 && b.sec.claims.every(x => !c.hid[x.k] || c.hid[x.k][1] >= (c.ev[x.k] ? c.ev[x.k][0] + c.ev[x.k][1] : 0)), 'the hidden ledger counts every spot, seen or not (at least as many as your evidence)');
  check(rows.every(r => Math.abs(r.post - E.claimPosterior(r.hits, r.n - r.hits, T.CLAIMS[r.k].thr)) < 1e-12), 'case posterior = Beta posterior from the evidence you saw');
  check(rows.every(r => r.stake === T.STAKE_BB), `the stake is always ${T.STAKE_BB}bb`);
  check(!/[Ss]trong case|[Dd]ecent case|[Tt]hin case|P\(real\)/.test(T.caseHTML(b.id)), 'the case file shows no verdict word or posterior before an accusation');
  check(/\d+ of \d+<\/b> spots/.test(T.caseHTML(b.id)), 'the case file shows raw evidence counts');
  const w = T.wallet();
  if (w.stacks.you < 200) T.topUp(200);
  { const r0 = T.caseClaims(b).find(r => r.k === truth.k); if (r0.n < T.MIN_EV) { check(!T.accuse(b.id, truth.k).ok, `accusing needs ${T.MIN_EV} spots of evidence (had ${r0.n})`); T.giveEvidence(b.id, truth.k, T.MIN_EV - r0.n); } }
  { const r0 = T.caseClaims(b).find(r => r.k === decoy.k); if (r0.n < T.MIN_EV) T.giveEvidence(b.id, decoy.k, 0, T.MIN_EV - r0.n); }
  const r1 = T.caseClaims(b).find(r => r.k === truth.k), chips0 = w.stacks.you, bounty0 = w.bounty, tr1 = T.trueRate(b, truth.k);
  const a1 = T.accuse(b.id, truth.k, tr1); // a perfect estimate: closeness 1, prize x1.5
  const want = Math.round(T.BOUNTY_BB * E.bountyTier(r1.post).mult * 1.5 * 2) / 2, half = Math.floor(want * 2 / 2) / 2;
  check(a1.ok && a1.right && Math.abs(a1.prize - want) < 1e-9 && Math.abs(a1.paid - half) < 1e-9, `prize = 4bb x tier x (0.5 + closeness) (${a1.prize} vs ${want})`);
  check(Math.abs(w.stacks.you - (chips0 + half * 2)) < 1e-6 && Math.abs(w.bounty - (bounty0 + half * 2)) < 1e-6, 'half the prize is paid right away');
  check(c.cracked[truth.k].proofUntil === T.wallet().stats.hands + T.PROOF_HANDS && c.cracked[truth.k].owed > 0, 'the other half waits for proof within 15 hands');
  check(/P\(real\) from your evidence was \d+%/.test(T.caseHTML(b.id)) && /true rate/.test(a1.lesson), 'after an accusation the posterior and true rate are shown, with a one-line lesson');
  check(Math.abs(T.closeness(0.6, 0.68) - (1 - 0.08 / 0.3)) < 1e-12 && T.closeness(0.1, 0.9) === 0, 'closeness = max(0, 1 - |guess - true| / 0.30)');
  check(!T.accuse(b.id, truth.k).ok, 'a cracked secret cannot be accused again');
  check(books(), 'books balance after a bounty');
  const chips1 = w.stacks.you;
  const a2 = T.accuse(b.id, decoy.k, 0.5);
  check(a2.ok && !a2.right && w.stacks.you === chips1 - T.STAKE_BB * 2 && /^Bad read\./.test(a2.line), 'a wrong accusation loses the stake with a short line');
  check(!T.accuse(b.id, decoy.k).ok && T.caseClaims(b).find(r => r.k === decoy.k).lockLeft === 20 && !T.caseClaims(b).find(r => r.k === decoy.k).open, 'a wrong claim closes the case and locks for 20 hands');
  check(books(), 'books balance after a lost stake');
  for (let h = 0; h < 20; h++) playOne();
  check(T.caseClaims(b).find(r => r.k === decoy.k).lockLeft === 0, 'the lock lifts after 20 hands');
  { const cr = c.cracked[truth.k]; check(cr.proofUntil == null && (cr.proved || cr.lapsed), `after 20 hands the proof is settled (proved ${!!cr.proved}, lapsed ${!!cr.lapsed})`); }
  check(books(), 'books balance after the proof settles');
  // closing a case drops its evidence
  T.openClaim(b.id, third.k); for (let h = 0; h < 5; h++) playOne(); T.closeClaim(b.id, third.k);
  check(!T.caseClaims(b).find(r => r.k === third.k).open && T.caseClaims(b).find(r => r.k === third.k).n === 0, 'closing a case loses its evidence');
  // mid-hand accusations settle at the next deal (chips in play never move)
  if (w.stacks.you < 200) T.topUp(200);
  T.newHand(); drain();
  const G = T.state();
  if (!G.over) {
    T.giveEvidence(other.id, ok2.k, T.MIN_EV);
    const before = w.stacks.you; T.accuse(other.id, ok2.k);
    check(w.pendBounty > 0 && w.stacks.you === before, 'a bounty won mid-hand waits for the next deal');
    let g = T.state(), guard = 0; while (!g.over && ++guard < 300) { if (g.turn === 0) T.humanAct('call'); drain(); g = T.state(); }
    playOne();
    check(w.pendBounty === 0 && books(), 'the pending bounty is paid at the next deal and the books balance');
  }
  // exploit tracking: a cracked secret's spots add the hand result
  const cr = c.cracked[truth.k];
  check(cr && Number.isFinite(cr.exploit) && cr.hands >= 0, 'a cracked secret tracks the chips it has paid you');
  console.log(`cases: ${b.name} watched ${c.seen} hands; cracked "${truth.k}" (+${a1.prize}bb), wrong on "${decoy.k}" (-${T.STAKE_BB}bb); exploit so far ${cr.exploit.toFixed(1)}bb over ${cr.hands} hands`);
}

// ---------- call your shot: reads resolve only when cards are shown, scored against the bot's intent ----------
{
  T.setMode(0); T.setGame('nlh');
  const R = T.reads(), n0 = R.n, r0 = R.right;
  let made = 0, resolved = 0, rightWant = 0, guardH = 0;
  while (made < 40 && ++guardH < 3000) {
    if (T.wallet().stacks.you < 100) T.topUp(200);
    T.newHand(); drain();
    let G = T.state(), guard = 0;
    if (G.idle) { T.rebuy(); drain(); G = T.state(); }
    const mine = [];
    while (!G.over && ++guard < 400) {
      if (G.turn === 0) {
        const s = T.shotSpot();
        if (s) { const pick = E.rand() < 0.5 ? 'bluff' : 'value'; T.setRead(pick); if (E.rand() < 0.5) T.setRead(pick); mine.push({ s, pick }); made++; }
        T.humanAct('call');
      }
      drain(); G = T.state();
    }
    for (const m of mine) {
      const shown = G.reveal[m.s.p] || G.mucked.indexOf(m.s.p) >= 0;
      if (shown) { resolved++; if ((m.pick === 'bluff') === (G.acts[m.s.ai].intent === 'bluff')) rightWant++; }
    }
  }
  check(made >= 20, `call-your-shot spots should come up heads-up (${made})`);
  check(R.n - n0 === resolved && R.right - r0 === rightWant, `reads count only when cards are shown, scored by intent (${R.n - n0} vs ${resolved}, right ${R.right - r0} vs ${rightWant})`);
  check(R.lean[1] + R.sure[1] === R.n && R.brier >= 0 && R.brier <= R.n, 'read confidence buckets and Brier sum are consistent');
  console.log(`reads: ${made} reads made, ${resolved} resolved, ${rightWant} right; Brier ${(R.brier / Math.max(1, R.n)).toFixed(3)} (random picks)`);
  T.setMode('table');
}

// ---------- the Mirror: displayed beliefs = the bots' memory, and adaptation follows them ----------
{
  let same = 0, tot = 0;
  for (const b of T.BOTS) {
    const r = T.readOnYouFor(b), bl = T.beliefsOf(b), est = { fold: r.est.f, sdBluff: r.est.sb, aggr: r.est.ag, pf: r.est.pf };
    for (const x of bl) { tot++; if (Math.abs(x.est - est[x.k]) < 1e-12) same++; }
  }
  check(tot > 0 && same === tot, `every belief shown equals the estimate the bot plays by (${same}/${tot})`);
  const b = T.BOTS[2], keep = JSON.stringify(b.mem);
  b.mem.fold = [40, 5]; b.mem.sdBluff = [1, 30]; b.mem.aggr = [2, 40];
  const bl = T.beliefsOf(b), r = T.readOnYouFor(b), by = k => bl.find(x => x.k === k);
  check(by('fold').side === 'hi' && by('fold').conf > 0.95 && r.bluffHero > 1, `"you fold too much" (${(by('fold').conf * 100).toFixed(0)}% sure) means it bluffs you more (x${r.bluffHero.toFixed(2)})`);
  check(by('sdBluff').side === 'lo' && by('aggr').side === 'lo' && r.needHero > 0, '"you only bet when you have it" + "passive" means it folds more to your bets (needHero > 0)');
  b.mem.fold = [2, 40];
  const r2 = T.readOnYouFor(b);
  check(T.beliefsOf(b).find(x => x.k === 'fold').side === 'lo' && r2.bluffHero < 1 && r2.vbHero < 0, '"you hardly ever fold" means it bluffs less and value-bets thinner');
  b.mem = JSON.parse(keep);
  const ex = (() => { const n0 = 18.5, a = n0 * 0.45 + 14, bb = n0 * 0.55 + 6; return 1 - E.ibeta(0.45, a, bb); })();
  console.log(`mirror: ${tot} beliefs match the bots' memory; worked example (14 folds of 20, n0 18.5) = ${(ex * 100).toFixed(1)}% sure`);
}

// ---------- the daily case: same suspect and same decks for everyone, one ranked try, share text ----------
{
  const a = T.makeDailyBot('2026-11-23'), b = T.makeDailyBot('2026-11-23'), c = T.makeDailyBot('2026-11-24');
  check(JSON.stringify(a) === JSON.stringify(b), 'the same date gives the same suspect (traits, look, secrets)');
  check(a.id !== c.id && JSON.stringify(a.tr) !== JSON.stringify(c.tr), 'the next date gives a different suspect');
  check(a.sec.claims.every(x => !T.CLAIMS[x.k].table), 'the daily suspect only has heads-up claims');
  check(JSON.stringify(T.dailyDeck('2026-11-23', 5)) === JSON.stringify(T.dailyDeck('2026-11-23', 5)) && JSON.stringify(T.dailyDeck('2026-11-23', 5)) !== JSON.stringify(T.dailyDeck('2026-11-23', 6)), 'hand #n deals the same deck every time, a different one for #n+1');
  check(T.dailyNum('2026-11-01') === 1 && T.dailyNum('2026-11-23') === 23 && T.dailyNum('2026-12-01') === 31, 'daily case numbers count days from 1 Nov 2026');
  T.setGame('nlh'); T.setMode('daily');
  const D0 = T.ensureDaily(), ds = D0.date;
  let dealtOk = 0;
  for (let h = 0; h < 6; h++) {
    if (T.wallet().stacks.you < 100) T.topUp(200);
    const idx = T.daily().hands, deck = T.dailyDeck(ds, idx);
    T.newHand(); drain();
    let G = T.state(), guard = 0;
    if (G.idle) { T.rebuy(); drain(); G = T.state(); }
    if (G.ids[1] === T.dailyBot().id && G.hole[0][0] === deck[51] && G.hole[1][0] === deck[50] && G.hole[0][1] === deck[49]) dealtOk++;
    while (!G.over && ++guard < 400) { if (G.turn === 0) T.humanAct('call'); drain(); G = T.state(); }
    check(books(), 'books balance in the daily case');
  }
  check(dealtOk === 6 && T.daily().hands === 6, `daily hands deal from the date-seeded deck for that hand number (${dealtOk}/6)`);
  if (T.wallet().stacks.you < 300) T.topUp(400);
  const bot = T.dailyBot();
  for (const x of bot.sec.claims.filter(y => y.t)) { T.openClaim(bot.id, x.k); T.giveEvidence(bot.id, x.k, T.MIN_EV); T.accuse(bot.id, x.k); }
  const d = T.daily();
  check(d.done && d.ranked, 'cracking every secret closes the daily case (ranked: first try)');
  const share = d.share;
  check(/^TELLS #\d+ · Cracked (\d)\/\1 in \d+ hands · [🟩🟨⬛]+ · Reads \d+\/\d+ · [+-]\d+bb$/u.test(share), 'share text has the TELLS #n · Cracked x/y · squares · Reads · bb format: ' + share);
  T.newHand(); drain();
  check(T.state().mode === 'table', 'a closed daily case sends the next deal back to the full table');
  { let g = T.state(), guard = 0; while (!g.over && ++guard < 400) { if (g.turn === 0) T.humanAct('call'); drain(); g = T.state(); } }
  T.replayDaily();
  check(!T.daily().ranked && T.daily().hands === 0 && !T.daily().done, 'a replay starts over, unranked');
  console.log('daily: ' + share);
  T.setMode('table');
}

// ---------- the first three minutes: the starter bot's first secret is a strong case within ~10-25 hands ----------
{
  const hands = [];
  for (let s = 0; s < 10; s++) {
    T.newTable(9100 + s, true); T.setGame('nlh'); T.setMode('table');
    const st = T.BOTS.find(b => b.starter);
    T.openClaim(st.id, 'loosePre');
    check(!!st && st.arch === 'station' && st.sec.claims[0].k === 'loosePre' && st.sec.claims[0].t, 'a first table has a starter station whose first claim is "plays too many hands"');
    check(st.sec.claims.filter(c => c.t).length >= 3 && st.sec.claims.filter(c => !c.t).length === 2, 'the starter still has 3+ secrets and 2 decoys');
    let h = 0;
    for (; h < 60; h++) {
      if (T.wallet().stacks.you < 60) T.topUp(200);
      playOne();
      const r = T.caseClaims(st).find(x => x.k === 'loosePre');
      if (r.n >= T.MIN_EV && r.post > 0.9) break; // accusing needs 10 spots (MIN_EV)
    }
    hands.push(h + 1);
  }
  hands.sort((a, b) => a - b);
  console.log(`first 3 minutes: hands until the starter's first secret is a strong case (10 tables): ${hands.join(', ')}; median ${hands[5]}`);
  check(hands[5] <= 25, `the starter's first secret should be crackable in about 10-25 hands (median ${hands[5]})`);
}

// ---------- Film Room: sandbox, generated spots, spot bank, Leitner, retest freshness, proof ----------
{
  const F = T.film();
  // the bank filled up from the graded table play above: unique, capped, every spot a 1bb+ mistake
  const sigs = F.bank.map(s => s.sig);
  check(F.bank.length > 0 && new Set(sigs).size === sigs.length && F.bank.length <= 60, `spot bank is deduped and capped (${F.bank.length} spots)`);
  check(F.bank.every(s => s.gap >= 1 && s.opts.some(o => o.key === s.best) && s.opts.some(o => o.key === s.chosen) && s.best !== s.chosen), 'banked spots are 1bb+ mistakes with the best and the chosen option');
  check(Object.keys(F.skills).length >= 6, 'table decisions feed the skills');
  // the sandbox puts everything back
  T.setMode('table');
  const snap = () => JSON.stringify([T.wallet(), T.dossier(), T.cases(), T.history().length, T.BOTS.map(b => [b.mem, b.mood]), T.film().bank.length]);
  const before = snap(), G0 = T.state();
  const sp = T.genSpot('river_face', 1), sp2 = T.genSpot('reads', 2), sp3 = T.genSpot('pre_face', 0);
  check(snap() === before && T.state() === G0, 'generating practice spots leaves the real game exactly as it was');
  check(sp && sp.skill === 'river_face' && sp.street === 3 && sp.owe > 0 && sp.opts.every(o => Number.isFinite(o.ev)) && sp.opts.some(o => o.key === sp.best), 'a generated river spot: facing a bet, with EVs from the spot model');
  check(sp2 && sp2.skill === 'reads' && (sp2.intent === 'bluff' || sp2.intent === 'value') && sp2.vhole.length === 2, 'a generated read spot knows the bot\x27s intent and cards');
  check(sp3 && sp3.skill === 'pre_face' && sp3.street === 0, 'a generated preflop spot facing a raise');
  // Leitner: 1 -> 3 -> 7 sessions, wrong = back to box 1
  const L = { box: 1, due: 0 }, s0 = F.sess;
  const r1 = T.leitner(L, true), d1 = L.due - s0, r2 = T.leitner(L, true), d2 = L.due - s0, r3 = T.leitner(L, true);
  const L2 = { box: 3, due: 0 }; T.leitner(L2, false);
  check(r1 === 'later' && d1 === 3 && L.box >= 3 && d2 === 7 && r3 === 'retired' && L2.box === 1 && L2.due === s0 + 1, 'Leitner: right goes 3 then 7 sessions out, then graduates; wrong comes back next session');
  // placement, then a retest that uses only spots never seen before
  const place = T.buildSession('placement');
  for (const s of place.spots) { T.answerSpot(place, s.skill === 'reads' ? null : s.opts[0].key, s.skill === 'reads' ? 'bluff' : null); place.i++; }
  T.finishFilmSession(place);
  const seen = new Set(T.film().seen), retest = T.buildSession('retest');
  check(place.spots.length >= 8 && retest.spots.length >= 8, `tests get enough spots (${place.spots.length}, ${retest.spots.length})`);
  check(retest.spots.every(s => !seen.has(s.sig)), 'a retest uses fresh spots only');
  for (const s of retest.spots) { T.answerSpot(retest, s.skill === 'reads' ? null : s.best, s.skill === 'reads' ? s.intent : null); retest.i++; }
  T.finishFilmSession(retest);
  const pr = T.proof();
  check(pr && pr.some(r => r.k === 'all') && pr.filter(r => r.k !== 'all').every(r => r.verdict === 'Not enough data' || r.z != null), 'proof table: z-test where both sides have 5+ spots, "not enough data" otherwise');
  // a practice session puts due bank spots first
  const dueN = F.bank.filter(s => s.due <= F.sess).length, prac = T.buildSession('practice');
  check(prac.spots.slice(0, Math.min(8, dueN)).every(s => s.bankRef), 'a session starts with the bank spots that are due');
  const all = pr.find(r => r.k === 'all');
  console.log(`film: bank ${F.bank.length} spots; placement ${all.before[0]}/${all.before[1]} (always first option) -> retest ${all.after[0]}/${all.after[1]} (always best): ${all.verdict}`);
}

// ---------- the Shark (D3): balanced frequencies, then a 6-handed table and heads-up games against him ----------
{
  // bluff share of his bets with nothing to call, adj spread evenly over 0..1 (after the flop u = adj)
  let bets = 0, bluffs = 0, cont = 0, n = 0;
  for (let i = 0; i < 2000; i++) {
    const adj = (i + 0.5) / 2000;
    const b = T.sharkPolicy(adj, { toCall: 0, po: 0, street: 2, opps: 1, canRaise: true });
    bets += b.raise; if (adj < 0.5) bluffs += b.raise;
    const f = T.sharkPolicy(adj, { toCall: 10, po: 10 / 30, street: 2, opps: 1, canRaise: false, bet: 1 });
    cont += f.call; n++;
  }
  const s = T.SHARK.p.size, share = bluffs / bets, want = s / (1 + 2 * s);
  console.log(`shark: bluffs are ${(share * 100).toFixed(1)}% of his bets (target ${(want * 100).toFixed(1)}%), defends ${(cont / n * 100).toFixed(1)}% vs a pot-size bet (target 50%)`);
  check(Math.abs(share - want) < 0.03, 'the Shark bluffs s/(1+2s) of his bets');
  check(Math.abs(cont / n - 0.5) < 0.03, 'the Shark defends 1/(1+b) of his range against a bet of size b');
  T.unlockShark(true); T.setGame('nlh'); T.setMode('table');
  for (let h = 0; h < 30; h++) { const G = playOne(); check(G.n === 6 && G.ids.indexOf('shark') >= 0, 'unlocked table should seat 6 with the Shark'); check(books(), 'chips not conserved at the 6-handed table'); }
  T.setMode(4);
  for (let h = 0; h < 30; h++) { const G = playOne(); check(G.n === 2 && G.ids[1] === 'shark', 'heads-up vs the Shark'); check(books(), 'chips not conserved heads-up vs the Shark'); }
  check(/Nothing to crack. Fundamentals only./.test(T.caseHTML('shark')), 'the Shark\x27s case file says there is nothing to crack');
  { const w = T.wrappedHTML(); check(['Secrets cracked', 'Your reads', 'Exploit', 'Best read'].every(x => w.indexOf(x) >= 0), 'Session Wrapped shows secrets, reads, exploit and best read'); }
  T.unlockShark(false); T.setMode('table');
  const G = playOne(); check(G.n === 5, 'locked again: back to 5 players');
}

// ---------- hard mode: plaques, peeks, live math, blend, counter-exploitation, decay, ladder, RoR, rivals, clones, tutorial ----------
{
  T.setMode('table'); T.setGame('nlh'); T.setRung(null);
  // plaques: no style label until a secret is cracked, then that secret's label with a stamp
  T.newTable(SEED + 31);
  for (let h = 0; h < 30; h++) playOne();
  const b = T.BOTS[0], labels = b.sec.claims.map(c => T.CLAIMS[c.k].t).concat(T.dossier()[b.id] ? T.dossier()[b.id].badges.map(x => x.t) : []);
  const sub0 = T.plaqueSub(1);
  check(labels.every(l => sub0.indexOf(l) < 0) && /hands? watched|New face|on you|to you/.test(sub0), 'a plaque shows no style label before anything is cracked: ' + sub0);
  const tk = b.sec.claims.find(c => c.t).k;
  if (T.wallet().stacks.you < 200) T.topUp(200);
  T.openClaim(b.id, tk); T.giveEvidence(b.id, tk, T.MIN_EV); T.accuse(b.id, tk, 0.6);
  const sub1 = T.plaqueSub(1);
  check(sub1.indexOf(T.CLAIMS[tk].t) >= 0 && /pstamp/.test(sub1), 'a cracked secret appears on the plaque with a stamp');
  // folded hands stay face down; a peek shows one, counts it, and peeks run out
  let peeked = false, guard = 0;
  while (!peeked && ++guard < 200) {
    const G = playOne();
    const p = G.folded.findIndex((f, i) => f && i > 0);
    if (p < 0) continue;
    const h0 = T.history()[0];
    check(h0.mucked.length === 0 && !(G.peeked && G.peeked[p]), 'a folded hand is not revealed or saved without a peek');
    const left = T.peeksLeft();
    if (left <= 0) break;
    check(T.peek(p) && G.peeked[p] && T.peeksLeft() === left - 1 && T.history()[0].mucked.length === 1, 'a peek shows one folded hand, uses one peek and saves it to the history');
    check(!T.peek(p), 'the same folded hand cannot be peeked twice');
    peeked = true;
  }
  check(peeked, 'a folded hand to peek at came up');
  check(T.RUNGS.every((R, i) => i === 0 || R.peeks <= T.RUNGS[i - 1].peeks) && T.RUNGS[0].peeks > T.RUNGS[4].peeks, 'low rungs get more peeks than high rungs');
  // live math: free on low rungs, bought on Card Room and Casino, post-hand only at the top
  check(T.RUNGS.map(R => R.hud).join() === 'free,free,buy,buy,post', 'live math per rung: free, free, buy, buy, after the hand');
  // the blend: probs = (1 - a) x archetype + a x balanced, never in a secret's spot
  {
    const eff = Object.assign({}, T.BOTS[1].p, { blend: 0.35, sx: {} }), ctx = { toCall: 10, po: 10 / 40, street: 2, opps: 1, canRaise: true, bet: 0.33 };
    let worst = 0;
    for (let i = 0; i < 50; i++) {
      const adj = i / 50, mix = T.policy(eff, adj, ctx), A = T.archPolicyOf(eff, adj, ctx), S = T.sharkOf(eff, adj, ctx);
      for (const k of ['fold', 'call', 'raise']) worst = Math.max(worst, Math.abs(mix[k] - (0.65 * A[k] + 0.35 * S[k])));
    }
    check(worst < 1e-12, `blend formula: (1 - a) x archetype + a x balanced (max gap ${worst})`);
    const sec = Object.assign({}, eff, { sx: { riverFold: 1 } }), rctx = { toCall: 10, po: 10 / 40, street: 3, opps: 1, canRaise: true, bet: 0.6 };
    const m2 = T.policy(sec, 0.4, rctx), a2 = T.archPolicyOf(sec, 0.4, rctx);
    check(['fold', 'call', 'raise'].every(k => Math.abs(m2[k] - a2[k]) < 1e-12), 'a secret\x27s spot is never blended (the secret stays true at every rung)');
    const fe = Object.assign({}, T.BOTS[1].p, { fish: 0.35, sx: {} }), F = T.fishPolicy(fe, 0.3, ctx), M = T.policy(fe, 0.3, ctx), A3 = T.archPolicyOf(fe, 0.3, ctx);
    check(Math.abs(M.call - (0.65 * A3.call + 0.35 * F.call)) < 1e-12, 'the fish blend uses the same formula toward the fish baseline');
  }
  // counter-exploitation: an over-folding player gets bluffed more, and harder at higher rungs
  {
    const bot = T.BOTS[2], keep = JSON.stringify(bot.mem);
    bot.mem.fold = [40, 5];
    const hi = T.readOnYou(bot), top = T.readOnYouFor ? null : null;
    bot.mem.fold = [5, 40];
    const lo = T.readOnYou(bot);
    check(hi.bluffHero > 1 && lo.bluffHero < 1, `over-folding player -> more bot bluffs (x${hi.bluffHero.toFixed(2)}), calling station -> fewer (x${lo.bluffHero.toFixed(2)})`);
    const ctx = { toCall: 0, po: 0, street: 2, opps: 1, canRaise: true, heroIn: true };
    const pHi = T.policy(Object.assign({}, bot.p, { bluffHero: hi.bluffHero, sx: {} }), 0.2, ctx).raise, pLo = T.policy(Object.assign({}, bot.p, { bluffHero: lo.bluffHero, sx: {} }), 0.2, ctx).raise;
    check(pHi > pLo, `with a weak hand it bets more often into an over-folder (${(pHi * 100).toFixed(1)}% vs ${(pLo * 100).toFixed(1)}%)`);
    bot.mem.fold = [40, 5];
    const T0 = T.setRung; T.setRung(4); const strong = T.botEff(bot).bluffHero; T.setRung(0); const weak = T.botEff(bot).bluffHero; T.setRung(null);
    check(strong > weak, `counter-exploitation scales with the rung (High Roller x${strong.toFixed(2)} vs Basement x${weak.toFixed(2)})`);
    bot.mem = JSON.parse(keep);
  }
  // evidence fades with a half-life of 150 hands
  {
    playOne();
    const id = T.state().ids[1], d = T.dossier()[id], keep = d.fold.slice();
    d.fold = [100, 0];
    for (let i = 0; i < 150; i++) T.decayEvidence();
    check(Math.abs(d.fold[0] - 50) < 0.01, `evidence decay: 100 observations count as ${d.fold[0].toFixed(2)} after 150 hands (half-life 150)`);
    d.fold = keep;
  }
  // the ladder: move up at 25 buy-ins of the next rung, drop under 15 of the current one, bust = fresh stake
  {
    const W = T.wallet(), keep = JSON.stringify(W.ladder);
    W.ladder = T.freshLadder(0);
    check(W.ladder.rung === 0 && W.ladder.bank === 500, 'a fresh ladder: $500 at the Basement');
    W.ladder.bank = T.upAt(0) - 1;
    check(!T.moveRung(1).ok, `can't move up below 25 buy-ins of the next rung ($${T.upAt(0)})`);
    W.ladder.bank = T.upAt(0);
    check(T.moveRung(1).ok && W.ladder.rung === 1, 'moves up at exactly 25 buy-ins of the next rung');
    check(!T.moveRung(3).ok, 'one rung at a time');
    W.ladder.bank = T.downAt(1);
    check(T.ladderCheck() === null && W.ladder.rung === 1, 'stays at exactly 15 buy-ins');
    W.ladder.bank = T.downAt(1) - 1;
    check(T.ladderCheck() === 'down' && W.ladder.rung === 0, 'drops a rung under 15 buy-ins');
    W.ladder.bank = 5;
    check(T.ladderCheck() === 'restake' && W.ladder.bank === 500 && W.ladder.busts === 1, 'a bankroll under one Basement buy-in is a bust: fresh $500, counted');
    check(T.freshLadder(3000).rung === 3 && T.freshLadder(3000).bank === 2000, 'an old +3,000bb player starts at the Casino with $2,000');
    W.ladder = JSON.parse(keep);
    // risk of ruin vs a known case: +5bb/100, sd 10bb a hand, 2,500bb -> exp(-2.5)
    check(Math.abs(T.RoR(0.05, 2500, 100) - Math.exp(-2.5)) < 1e-12 && T.RoR(-0.01, 2500, 100) === 1, 'risk of ruin = exp(-2 w B / v); a losing rate means certain ruin');
    W.ladder.res[W.ladder.rung] = [50, 2, 5000];
    check(!T.rorRead().enough, 'risk of ruin says "not enough data" under 200 hands');
    W.ladder = JSON.parse(keep);
  }
  // rivals: who took chips from whom, promotion on a 60bb+ pot (with a brag about that hand), crushed bots step away
  {
    // rivals stay off while dealing (no seat swaps), on for the bookkeeping below
    T.newTable(SEED + 41); T.setRung(null);
    const W = T.wallet(); W.ladder.rung = 1; W.ladder.bank = 1000;
    if (W.stacks.you < 400) T.topUp(400);
    const G = playOne(), b1 = T.BOTS[G.seats[1]], id = b1.id;
    T.setRivals(true);
    for (let p = 1; p < G.n; p++) { const rr = T.rivOf(G.ids[p]); if (rr) { rr.promo = 0; rr.back = false; rr.adj = null; rr.net = 0; rr.base = 0; rr.away = 0; rr.bigWon = null; rr.brag = null; } }
    // pretend this hand moved 70bb from you to seat 1
    G.start = G.stacks.slice(); G.start[0] = G.stacks[0] + 140; G.start[1] = G.stacks[1] - 140;
    const sharp0 = b1.sharp || 1, ev = T.rivalBook(), r = T.rivOf(id);
    check(ev && ev.kind === 'promo' && ev.id === id && r.rung === 2 && r.promo === 1 && (b1.sharp || 1) < sharp0, 'a bot that takes a 60bb+ pot off you is promoted: one rung up, sharper');
    check(r.bigWon && r.bigWon.bb === 70 && r.net >= 70 && r.brag && r.brag.you === G.hole[0].map(E.cardStr).join(' '), 'its biggest pot won from you is booked with the real hand');
    const hi = T.rivalHello(b1);
    check(hi && /Remember me\?/.test(hi.line) && hi.line.indexOf('70bb') >= 0, 'its brag quotes the real pot: ' + (hi && hi.line));
    check(T.rivalryLine(id) === `Up ${Math.round(r.net)}bb on you` || r.hands < 10, 'the plaque rivalry line reads "Up Nbb on you"');
    // crushed: you've taken 150bb+ off it since it last sat down
    const b2 = T.BOTS[G.seats[2]], r2 = T.rivOf(b2.id) || (T.rivalBook(), T.rivOf(b2.id));
    r2.net = -160; r2.base = 0; G.start = G.stacks.slice(); G.start[0] = G.stacks[0] - 2; G.start[2] = G.stacks[2] + 2;
    const ev2 = T.rivalBook();
    check(ev2 && ev2.kind === 'crushed' && ev2.id === b2.id && T.rivOf(b2.id).away > W.stats.hands, 'a bot you crush (150bb+) leaves for a while');
    const tr0 = JSON.stringify(b2.tr); T.comeBack(b2);
    check(JSON.stringify(b2.tr) !== tr0 && /back\./.test(T.rivalHello(b2).line), 'it comes back adjusted, and says so: ' + T.rivalHello(b2).line);
    T.setRivals(false); W.ladder.rung = 0; W.ladder.bank = 500;
  }
  // clones: fit a synthetic player with known rates and recover them; small samples lean on the average player
  {
    const truth = { vpip: 0.34, pfr: 0.21, aggr: 0.52, ftb: 0.38, bluff: 0.27, size: 0.72 };
    const draw = (p, n) => { let h = 0; for (let i = 0; i < n; i++) if (E.rand() < p) h++; return [h, n - h]; };
    const me = { hands: 4000, vpip: draw(truth.vpip, 4000), pfr: draw(truth.pfr, 4000), aggr: draw(truth.aggr, 3000), ftb: draw(truth.ftb, 3000), bluff: draw(truth.bluff, 3000), size: [truth.size * 900, 900] }; // 3,000 spots: SE under 0.01, so 0.03 is 3+ SE
    const fit = T.fitClone(me), errs = Object.keys(truth).map(k => Math.abs(fit[k] - truth[k]));
    check(errs.every(e => e < 0.03), `clone fit recovers a synthetic player within 0.03 (worst ${Math.max(...errs).toFixed(3)})`);
    const small = T.fitClone({ hands: 10, vpip: [8, 2], pfr: [5, 5], aggr: [3, 1], ftb: [0, 2], bluff: [1, 0], size: [2, 2] });
    check(Math.abs(small.vpip - 0.8) > Math.abs(small.vpip - T.AVG_ME.vpip) && Math.abs(small.vpip - (8 + 30 * T.AVG_ME.vpip) / 40) < 1e-12, 'a 10-hand clone is shrunk toward an average player: (hits + 30 x avg) / (n + 30)');
    // share codes: round trip, and a typo is caught by the checksum
    const c = Object.assign({}, fit, { name: 'Mo', seed: 123456789 }), code = T.encodeClone(c), d = T.decodeClone(code);
    check(d.ok && d.clone.name === 'Mo' && d.clone.seed === 123456789 && Object.keys(truth).every(k => Math.abs(d.clone[k] - c[k]) <= 1.5 / 255 + 1e-9) && d.clone.hands === 4000, 'a clone code round-trips (name, avatar seed, stats, hands): ' + code);
    let caught = 0, tries = 0;
    const body = code.slice(6), A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let i = 0; i < body.length; i++) {
      const ch = A[(A.indexOf(body[i]) + 1 + Math.floor(E.rand() * 60)) % 64], typo = 'TELLS-' + body.slice(0, i) + ch + body.slice(i + 1);
      if (typo === code) continue;
      tries++; if (!T.decodeClone(typo).ok) caught++;
    }
    check(caught === tries && tries > 10, `the checksum rejects every one-character typo (${caught}/${tries})`);
    check(!T.decodeClone('hello').ok && !T.decodeClone('').ok, 'junk codes are rejected with a reason');
    const bot = T.makeCloneBot(d.clone);
    check(bot.sec && bot.sec.claims.length >= 5 && bot.name === 'Mo-bot' && Math.abs(bot.p.size - c.size) < 0.01, 'a clone is a real bot: crackable secrets, your bet size');
    check(T.cloneCard(c) === `Mo-bot: ${T.cloneStyle(c)}, bluffs rivers ${Math.round(c.bluff * 100)}%`, 'the stats card: ' + T.cloneCard(c));
    const ms = T.wallet().me; check(ms && ms.hands > 0 && ms.vpip[0] + ms.vpip[1] === ms.hands, 'your own stats are tracked every hand (for your clone)');
  }
  // the tutorial: fixed decks, scripted, and a sandbox (nothing it does sticks)
  {
    const d1 = JSON.stringify(T.tutorDeck(3)), d2 = JSON.stringify(T.tutorDeck(3));
    check(d1 === d2 && d1 !== JSON.stringify(T.tutorDeck(4)), 'the tutorial deck is the same every time (and different per step)');
    const before = JSON.stringify([T.wallet(), T.dossier(), T.cases(), T.history().length]);
    T.startTutor();
    let dealt = 0, guardT = 0;
    while (T.tut() && ++guardT < 2000) {
      const G = T.state(), st = T.tut().step;
      const ci = s => '23456789TJQKA'.indexOf(s[0]) * 4 + 'shdc'.indexOf(s[1]), want = T.TUT_HANDS[st - 1].cards.split(' ').slice(0, 2).map(ci);
      if (G.hole[0].length === 2 && G.hole[0][0] === want[0] && G.hole[0][1] === want[1]) dealt |= 1 << st;
      if (G.over) {
        if (st === 4 && !T.tut().cracked) { T.accuse('tutor-dot', 'loosePre', 0.9); continue; }
        T.tutorNext(); continue;
      }
      if (G.turn === 0) T.humanAct('call');
      drain();
    }
    check(!T.tut(), 'the tutorial runs its 5 hands to the end');
    check(dealt === 62, `each tutorial hand deals the scripted hole cards (mask ${dealt})`);
    check(JSON.stringify([T.wallet(), T.dossier(), T.cases(), T.history().length]) === before, 'after the tutorial your wallet, reads, case files and history are exactly as before');
  }
  T.setMode('table');
  console.log('hard mode: plaques, peeks, live math, blend, counter-exploit, decay, ladder, RoR, rivals, clones and tutorial checked');
}


// ---------- Tilt Tower: sandbox, fair deck under every mutator, taunts on real events, tilt, side bets, codes, reels ----------
{
  const before = JSON.stringify([T.wallet(), T.dossier(), T.cases(), T.history().length]);
  const towerHand = agent => {
    T.newHand(); drain(); let G = T.state(), g = 0;
    while (!G.over && ++g < 500) { if (G.turn === 0) { const a = agent(G); T.humanAct(a.type, a.to); } else if (G.folded[0]) T.fastForward(); drain(); G = T.state(); }
    return G;
  };
  const eqAgent = G => { const tc = G.maxBet - G.roundBet[0], e = E.equityVsRandom(G.hole[0], G.board, 60, Math.max(1, G.folded.filter(f => !f).length - 1));
    return e > 0.62 ? { type: 'raise', to: G.maxBet + Math.max(G.lastRaise, Math.round(G.pot * 0.6)) } : tc === 0 || e > 0.42 ? { type: 'call' } : { type: 'fold' }; };
  const wild = G => (E.rand() < 0.5 ? { type: 'raise', to: G.maxBet + Math.max(G.lastRaise, G.pot) } : { type: 'call' });
  check(Math.abs(T.heatMult(['hecklers', 'glass']) - 1.8) < 1e-12 && T.towerScore(3200, ['hecklers', 'glass']) === 5760, 'score = peak x heat multipliers (3,200 x 1.2 x 1.5 = 5,760)');
  check(T.floorAt(2600) === 3 && T.floorAt(99) === 0 && T.floorAt(10000) === 5 && Math.abs(T.towerY(1000) - 0.5) < 1e-12, 'floors and the log-scale tower (1,000bb is halfway)');
  T.setRivals(true);
  check(T.enterTower({ fresh: true, heat: [], seed: 4242 }) && T.state().mode === 'tower' && T.tower().run.stack === 200 && T.tower().run.floor === 0, 'entering the tower: 100bb, Basement, sandboxed');
  // taunts fire only on their real event (every taunt chance forced to 1 so they all get a chance)
  T.setRageAll(1);
  const seen = {}; let bad = 0, hands = 0;
  const cat = (h, b) => E.categoryOf(E.evalHand(h, b));
  for (let i = 0; i < 260 && !T.tower().run.done; i++) {
    const G = towerHand(i % 3 === 0 ? wild : eqAgent); hands++;
    if (!G.result) { console.log('  no result: idle', G.idle, G.msg, T.tower().run.done, T.wallet().stacks.you); break; }
    for (const t of G.taunts || []) {
      seen[t.k] = (seen[t.k] || 0) + 1;
      const sd = G.result.reason === 'showdown', w = G.result.winners;
      let ok = true;
      if (t.k === 'nice') ok = sd && w.indexOf(0) < 0 && G.eqIn >= 0.6;
      if (t.k === 'clap' || t.k === 'showOne') ok = !sd && w[0] === t.p && E.equityVsRandom(G.hole[t.p], G.board, 400, 1) < 0.56 && G.acts.some(a => a.p === t.p && a.intent === 'bluff') && (t.k !== 'clap' || G.folded[0]);
      if (t.k === 'rabbit') { const need = 5 - G.board.length, full = G.board.concat(G.deck.slice(-need).reverse()); ok = G.folded[0] && need > 0 && cat(G.hole[0], full) >= 2 && JSON.stringify(t.rabbit) === JSON.stringify(G.deck.slice(-need).reverse()); }
      if (t.k === 'minclick') ok = G.minClick.length > 0;
      if (t.k === 'slowroll') ok = sd && G.slowroll === t.p;
      if (t.k === 'ggez') ok = G.ckptMsg != null || T.tower().run.done;
      if (t.k === 'seven2') ok = T.is72(G.hole[0]) && w.indexOf(0) >= 0;
      if (!ok) { bad++; console.log('  TAUNT WITHOUT ITS EVENT', t.k, JSON.stringify({ reason: G.result.reason, w, eqIn: G.eqIn })); }
    }
  }
  T.setRageAll(null);
  check(bad === 0 && Object.keys(seen).length >= 2, `taunts fire only on their real event (${JSON.stringify(seen)} over ${hands} hands)`);
  // bot tilt: needles add tilt by tiltiness, tilt loosens play measurably, and it cools
  T.restartRun(); T.tower().run.heat = []; // a fresh run (the one above may have ended)
  const bi = T.BOTS.findIndex(b => b.arch !== 'shark'), b = T.BOTS[bi];
  b.mood.tilt = 0; const e0 = T.botEff(b); b.mood.tilt = 0.9; const e9 = T.botEff(b);
  check(e9.pre < e0.pre && e9.base < e0.base && e9.bluff >= e0.bluff, `a wild bot plays looser (pre ${e0.pre.toFixed(3)} -> ${e9.pre.toFixed(3)}, bluff ${e0.bluff.toFixed(3)} -> ${e9.bluff.toFixed(3)})`);
  { // measured: the same bot, 400 hands calm vs 400 hands wild (tilt re-forced each hand)
    const vp = t => { let n = 0, v = 0; for (let i = 0; i < 500; i++) { if (T.wallet().stacks.you < 100) T.wallet().stacks.you = 400; b.mood.tilt = t; T.BOTS.forEach(x => { if (x !== b && x.mood) x.mood.tilt = 0; }); const G = towerHand(G0 => (G0.maxBet - G0.roundBet[0] > 0 ? { type: 'fold' } : { type: 'call' })); const p = G.ids.indexOf(b.id); if (p > 0) { n++; if (G.vp[p]) v++; } if (T.tower().run.done) break; } return v / Math.max(1, n); };
    const calm = vp(0), hot = vp(0.9);
    check(hot > calm, `measured: wild bot VPIP ${(hot * 100).toFixed(1)}% vs calm ${(calm * 100).toFixed(1)}%`);
  }
  if (T.tower().run.done) T.restartRun();
  { // in every hand where nothing new rattled it (no 25bb+ loss, no lost showdown), its tilt shrinks by 15%
    // A wild bot from the hands above may have rage-quit on the last one; its seat is swapped at the next deal.
    // One calm hand first lets that swap happen, so the bot picked below is really seated.
    T.BOTS.forEach(x => { if (x.mood) x.mood.tilt = 0; });
    towerHand(G0 => (G0.maxBet - G0.roundBet[0] > 0 ? { type: 'fold' } : { type: 'call' }));
    if (T.tower().run.done) T.restartRun();
    const b2 = T.BOTS.find(x => x.arch !== 'shark'); b2.mood.tilt = 0.9; let calmHands = 0, cooled = 0;
    for (let i = 0; i < 12; i++) {
      if (T.tower().run.done) break;
      const t0 = b2.mood.tilt, G = towerHand(G0 => (G0.maxBet - G0.roundBet[0] > 0 ? { type: 'fold' } : { type: 'call' })), p = G.ids.indexOf(b2.id);
      if (p < 0) break;
      const rattled = (G.start[p] - G.stacks[p]) / 2 >= 25 || (G.result.reason === 'showdown' && !G.folded[p] && G.result.winners.indexOf(p) < 0);
      if (!rattled) { calmHands++; if (b2.mood.tilt <= t0 * 0.85 + 1e-9) cooled++; }
    }
    check(calmHands > 0 && cooled === calmHands, `tilt cools by 15% in every calm hand (${cooled}/${calmHands} hands)`); }

  check(T.tiltStage(0.1) === 'calm' && T.tiltStage(0.3) === 'sweat' && T.tiltStage(0.5) === 'red' && T.tiltStage(0.8) === 'wild' && T.tiltStage(0.96) === 'quit', 'tilt stages: calm, sweating, red, wild, rage quit');
  // the player tilt detector, on synthetic players
  const tv = T.tiltVerdict({ vp: 0.22, ms: 4000, n: 40 }, { vp: 0.5, ms: 1800, n: 10 }), cv = T.tiltVerdict({ vp: 0.22, ms: 4000, n: 40 }, { vp: 0.2, ms: 4100, n: 10 });
  const sv = T.tiltVerdict({ vp: 0.22, ms: 4000, n: 40 }, { vp: 0.34, ms: 2000, n: 10 });
  check(tv.state === 'tilted' && cv.state === 'composed' && sv.state === 'tilted', `tilt detector: faster and looser = tilted, unchanged = composed (${tv.state}, ${cv.state}, ${sv.state})`);
  // side bets: insurance always -EV, the flip exactly 0 EV, the Gut Check a small sucker bet
  let insOk = true; for (let e = 0.5; e < 0.99; e += 0.05) for (const pay of [20, 200, 777]) { const pr = E.insurancePrice(e, pay); if (!((1 - e) * pay - pr < 0)) insOk = false; }
  check(insOk && E.sideBetEV(0.5, 40, 40) === 0 && Math.abs(T.GUT_P - (1 - 13244 / 22100)) < 1e-12 && E.sideBetEV(T.GUT_P, 1.4, 1) < 0, 'insurance is always -EV, the flip is 0 EV, the Gut Check is -EV');
  // challenge codes
  const cc = T.encodeChallenge({ seed: 123456789, heat: ['glass', 'openbook'], peak: 3456, hands: 812, ms: 1234000 }), dc = T.decodeChallenge(cc);
  const typo = cc.slice(0, 6) + (cc[6] === 'A' ? 'B' : 'A') + cc.slice(7);
  check(dc.ok && dc.seed === 123456789 && dc.heat.join() === 'glass,openbook' && dc.peak === 3456 && dc.hands === 812 && dc.ms === 1234000 && !T.decodeChallenge(typo).ok, 'challenge code round-trips and a typo breaks its checksum');
  // Twitch chat parser and votes (no network)
  const pm = T.parseIRC(':kappa123!kappa123@kappa123.tmi.twitch.tv PRIVMSG #tells :!heckle'), tg = T.parseIRC('@badge-info=;color=#FF0000 :Bob!bob@bob.tmi.twitch.tv PRIVMSG #Tells :hello there');
  check(pm && pm.user === 'kappa123' && pm.channel === 'tells' && pm.text === '!heckle' && tg && tg.user === 'bob' && tg.text === 'hello there' && T.parseIRC('PING :tmi.twitch.tv').ping === 'PONG :tmi.twitch.tv' && T.parseIRC(':tmi.twitch.tv 001 justinfan :Welcome') === null, 'Twitch IRC lines parse (messages, tags, PING)');
  { const st = {}, cfg = { on: { slowroll: true, heckle: true, insurance: false, house: true }, votes: 3, cooldown: 60 };
    const r1 = [T.voteTally(st, 'a', '!heckle', 0, cfg), T.voteTally(st, 'a', '!heckle', 1000, cfg), T.voteTally(st, 'b', '!heckle', 2000, cfg), T.voteTally(st, 'c', '!heckle now', 3000, cfg)];
    check(r1.join() === ',,,heckle' && T.voteTally(st, 'd', '!heckle', 4000, cfg) === null && T.voteTally(st, 'x', '!insurance', 0, cfg) === null, 'chat curses need 3 different viewers, then cool down; disabled commands never fire'); }
  // reels: a replay draws the freeze frame and the watermark (on a recording fake canvas)
  { const rp = T.buildReplay() || T.lastReplay(), texts = [];
    const ctx = new Proxy({}, { get: (t, k) => k === 'fillText' ? (s => texts.push(String(s))) : k === 'measureText' ? (() => ({ width: 10 })) : (t[k] !== undefined ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
    if (rp) { T.drawReel(ctx, rp, rp.steps.length * T.REEL.step + 0.5, 'bluff'); const freeze = texts.some(s => /BLUFF OR NOT\?/.test(s)); texts.length = 0; T.drawReel(ctx, rp, T.reelLen(rp), 'bluff');
      check(freeze && texts.some(s => s === 'TELLS') && texts.some(s => /BLUFF|NOT A BLUFF/.test(s)), 'the reel freezes on "BLUFF OR NOT?", then reveals, with a TELLS watermark'); } }
  // a run to the end: Glass Stack, reckless play; the tombstone's numbers match the hand history
  T.restartRun(); T.tower().run.heat = ['glass'];
  for (let i = 0; i < 3000 && !T.tower().run.done; i++) towerHand(wild);
  const run = T.tower().run, H = T.history();
  check(run.done && run.stack === 0, `a reckless Glass Stack run busts (${run.hands} hands)`);
  if (run.worst) { const h = H.find(x => x.hid === run.worst.hid); check(h && Math.abs(-h.delta - run.worst.loss) <= 0.5 && run.cause && run.cause.loss === run.worst.loss && run.falls.every(f => f.loss <= run.worst.loss), `tombstone: worst fall -${run.worst.loss}bb matches the hand history (${h ? h.delta : 'missing'})`); }
  check(T.tower().runs[0] && T.tower().runs[0].peak === Math.round(run.peak) && T.tower().runs[0].score === T.towerScore(run.peak, run.heat), 'run stats are saved with the right score');
  // the deck is the same fair shuffle under every mutator (chi-square over every card dealt)
  const heats = [[]].concat(Object.keys(T.HEAT).map(k => [k]));
  let fairOk = 0;
  for (const hs of heats) {
    T.exitTower(); T.enterTower({ fresh: true, heat: hs });
    const counts = Array(52).fill(0);
    for (let i = 0; i < 120 && !T.tower().run.done; i++) { const G = towerHand(eqAgent); for (const h of G.hole) for (const c of h) counts[c]++; for (const c of G.board) counts[c]++; }
    const chi = E.chiSq(counts), p = E.chiSqP(chi, 51);
    if (p > 0.001) fairOk++; else console.log('  UNFAIR?', hs.join('+') || 'none', chi.toFixed(1), p);
  }
  check(fairOk === heats.length, `deck fairness under every mutator: chi-square p > 0.001 for ${fairOk}/${heats.length} heat settings`);
  T.exitTower();
  T.setRivals(false);
  check(!T.towerSnap() && JSON.stringify([T.wallet(), T.dossier(), T.cases(), T.history().length]) === before, 'leaving the tower restores your real wallet, reads, case files and history exactly');
  check(books(), 'books balance after the tower');
  console.log(`tilt tower: taunts seen ${JSON.stringify(seen)}; reckless run busted after ${run.hands} hands, worst fall ${run.worst ? run.worst.loss : '-'}bb; fair deck ${fairOk}/${heats.length}; reel replay ${T.lastReplay() ? 'yes' : 'no'}`);
}
console.log(failures === 0 ? '\nSimulation passed: no invariant violations.' : '\n' + failures + ' failure(s).');
process.exit(failures === 0 ? 0 : 1);
