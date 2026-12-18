// Engine tests. Run: node test.js
const E = require('./engine.js');
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FAIL  ' + msg); } else console.log('ok    ' + msg); };
const c = (r, s) => '23456789TJQKA'.indexOf(r) * 4 + s; // s: 0=spade 1=heart 2=diamond 3=club
const hand = str => str.split(' ').map(x => c(x[0], 'shdc'.indexOf(x[1])));
const s5 = str => E.score5(hand(str));

// --- hand ranking order ---
ok(s5('As Ks Qs Js Ts') > s5('9s 8s 7s 6s 5s'), 'royal flush > 9-high straight flush');
ok(s5('9s 8s 7s 6s 5s') > s5('Ah Ad Ac As Kd'), 'straight flush > quads');
ok(s5('Ah Ad Ac As Kd') > s5('Kh Kd Kc 2s 2d'), 'quads > full house');
ok(s5('Kh Kd Kc 2s 2d') > s5('Ah 9h 7h 4h 2h'), 'full house > flush');
ok(s5('Ah 9h 7h 4h 2h') > s5('9d 8c 7h 6s 5d'), 'flush > straight');
ok(s5('9d 8c 7h 6s 5d') > s5('Qh Qd Qc 7s 2d'), 'straight > trips');
ok(s5('Qh Qd Qc 7s 2d') > s5('Jh Jd 4c 4s Ad'), 'trips > two pair');
ok(s5('Jh Jd 4c 4s Ad') > s5('Ah Ad 7c 5s 3d'), 'two pair > pair');
ok(s5('Ah Ad 7c 5s 3d') > s5('Ah Kd Qc Js 9d'), 'pair > high card');

// --- tie-break details ---
ok(s5('6d 5c 4h 3s 2d') > s5('Ad 5c 4h 3s 2d'), '6-high straight > wheel (A-2-3-4-5)');
ok(s5('Ad 5c 4h 3s 2d') > s5('Ah Kd Qc Js 9d'), 'wheel is still a straight');
ok(s5('Ah Ad Kc 5s 3d') > s5('Ah Ad Qc 5s 3d'), 'pair of aces: K kicker > Q kicker');
ok(s5('Ah Ad Kc Ks 3d') > s5('Ah Ad Qc Qs Kd'), 'two pair: aces and kings > aces and queens');
ok(s5('Kh Kd Kc Ah Ad') > s5('Qh Qd Qc Ah Ad'), 'full house: trip kings > trip queens');

// --- 7-card evaluation ---
// the fast evaluator must give exactly the same score as trying all 21 five-card subsets
{
  let same = 0;
  const deck = [...Array(52).keys()];
  for (let i = 0; i < 30000; i++) {
    E.shuffle(deck);
    const k = 5 + (i % 3), c = deck.slice(0, k);
    const slow = k === 7 ? E.eval7slow(c) : k === 5 ? E.score5(c) : Math.max(...[0, 1, 2, 3, 4, 5].map(j => E.score5(c.filter((_, x) => x !== j))));
    if (E.evalN(c) === slow) same++;
  }
  ok(same === 30000, `fast evaluator matches the slow one on ${same}/30000 random 5-, 6- and 7-card hands`);
}
const board = hand('As Ks Qs Js Ts');
ok(E.eval7(hand('2h 3d').concat(board)) === E.eval7(hand('4h 5d').concat(board)),
  'royal flush on the board is a tie (board plays)');
ok(E.categoryOf(E.eval7(hand('Ah Ad').concat(hand('Ac 7s 2d 9c 5h')))) === 3, 'pocket aces + ace on board = trips');

// --- pot odds and break-even fold rate ---
const near = (a, b) => Math.abs(a - b) < 1e-9;
const near2 = (a, b) => Math.abs(a - b) < 1e-7;
ok(near(E.potOdds(4, 10), 4 / 14), 'pot odds: 4 to call into a 10 pot needs 4/14 (~29%)');
ok(near(E.potOdds(5, 10), 1 / 3), 'pot odds: calling a pot-sized bet (5 into 5, pot now 10) needs 33%');
ok(E.potOdds(0, 10) === 0, 'pot odds: a free check needs 0%');
ok(near(E.breakEvenFold(5, 10), 1 / 3), 'break-even: half-pot bluff needs 33% folds');
ok(near(E.breakEvenFold(10, 10), 0.5), 'break-even: pot-sized bluff needs 50% folds');
ok(E.breakEvenFold(20, 10) > E.breakEvenFold(10, 10), 'break-even: bigger bluffs need more folds');

// --- equity against known results ---
const N = 40000;
const aaVsKk = E.equityVsHand(hand('As Ah'), hand('Ks Kh'), [], N);
console.log('      AA vs KK equity = ' + (aaVsKk * 100).toFixed(1) + '%  (known ~81-82%)');
ok(aaVsKk > 0.795 && aaVsKk < 0.835, 'AA vs KK is about 81-82%');

const aksVsQq = E.equityVsHand(hand('As Ks'), hand('Qh Qd'), [], N);
console.log('      AKs vs QQ equity = ' + (aksVsQq * 100).toFixed(1) + '%  (known ~46%)');
ok(aksVsQq > 0.44 && aksVsQq < 0.485, 'AKs vs QQ is about 46%');

const aaVsRandom = E.equityVsRandom(hand('As Ah'), [], 20000);
console.log('      AA vs random hand = ' + (aaVsRandom * 100).toFixed(1) + '%  (known ~85%)');
ok(aaVsRandom > 0.83 && aaVsRandom < 0.87, 'AA vs a random hand is about 85%');

const aaVs2 = E.equityVsRandom(hand('As Ah'), [], 20000, 2);
console.log('      AA vs 2 random hands = ' + (aaVs2 * 100).toFixed(1) + '%  (known ~73%)');
ok(aaVs2 > 0.70 && aaVs2 < 0.765, 'AA vs 2 random hands is about 73%');

const aaVs4 = E.equityVsRandom(hand('As Ah'), [], 20000, 4);
console.log('      AA vs 4 random hands = ' + (aaVs4 * 100).toFixed(1) + '%  (known ~56%)');
ok(aaVs4 > 0.53 && aaVs4 < 0.59, 'AA vs 4 random hands is about 56%');

const threeWay = E.equityVsHands(hand('As Ah'), [hand('Ks Kh'), hand('Qs Qh')], [], N);
console.log('      AA vs KK vs QQ = ' + (threeWay * 100).toFixed(1) + '%  (known ~67%)');
ok(threeWay > 0.64 && threeWay < 0.70, 'AA vs KK and QQ is about 67%');

ok(near(E.allFoldChance([0.6, 0.3]), 0.18), 'all fold: 60% and 30% folders both fold 18% of the time');
ok(E.allFoldChance([]) === 1, 'all fold: with nobody left to fold, the chance is 1');

// --- Omaha: exactly 2 hole cards + exactly 3 board cards ---
const cat = s => E.categoryOf(s);
const oFlushB = hand('Kh 9h 5h 2h 7c'), oFlushH = hand('Ah Qs Js 3d');
ok(cat(E.eval7(hand('Ah Qs').concat(oFlushB))) === 5 && cat(E.evalOmaha(oFlushH, oFlushB)) === 0,
  'omaha: one heart in hand + four on board is NOT a flush (Hold\'em would be)');
ok(cat(E.evalOmaha(hand('As Ah Ad Kc'), hand('Ac 2d 7h 9s Jc'))) === 3,
  'omaha: three aces in hand + one on board is trips, not quads (only 2 hole cards play)');
ok(cat(E.evalOmaha(hand('2h 3h 4d 5d'), hand('As Ks Qs Js Ts'))) === 0,
  'omaha: a royal flush on the board does not play for you');
ok(cat(E.evalOmaha(hand('Ah Kh 2c 2d'), hand('Qh Jh Th 3s 4c'))) === 8,
  'omaha: AhKh + QhJhTh is a royal flush');
ok(E.evalHand(hand('Ah Kh'), hand('Qh Jh Th 3s 4c')) === E.eval7(hand('Ah Kh Qh Jh Th 3s 4c')),
  'evalHand uses Hold\'em rules for 2 hole cards');

// --- pot limit ---
ok(E.potLimitMaxTo(2, 3, 2) === 7, 'pot limit: blinds 1/2, first raise can go to 7 (3.5bb)');
ok(E.potLimitMaxTo(5, 15, 5) === 25, 'pot limit: facing a 5 bet into 10, max raise is to 25');

const ploSame = E.equityVsHand(hand('As Ah Ks Kh'), hand('Ad Ac Kd Kc'), [], 20000);
console.log('      PLO AsAhKsKh vs AdAcKdKc = ' + (ploSame * 100).toFixed(1) + '%  (mirror hands: 50%)');
ok(ploSame > 0.47 && ploSame < 0.53, 'PLO: mirror-image hands split about 50/50');

const ploAA = E.equityVsRandom(hand('As Ah Ks Kh'), [], 8000);
console.log('      PLO AsAhKsKh (double-suited) vs random = ' + (ploAA * 100).toFixed(1) + '%');
ok(ploAA > 0.62 && ploAA < 0.76, 'PLO: AAKK double-suited is a big favourite, but far less than AA in Hold\'em');

const flushDraw = E.equityVsHand(hand('Ah Kh'), hand('Qs Qc'), hand('7h 8h 2d'), N);
console.log('      AhKh (flush draw) vs QQ on 7h8h2d = ' + (flushDraw * 100).toFixed(1) + '%');
ok(flushDraw > 0.40 && flushDraw < 0.58, 'flush draw + overcards vs an overpair is a near coin flip'); // about 54.5%: the old 55% ceiling failed by chance

// --- EV of a bet (drives the trash talk) ---
ok(near(E.betEV(0.22, 20, 10, 10, 0), -3.4), 'bet EV: 10 into 20, 22% folds, never good when called = -3.4');
ok(near(E.betEV(1 / 3, 10, 5, 5, 0), 0), 'bet EV: a pure bluff breaks even exactly at the break-even fold rate');
ok(near(E.betEV(0, 20, 15, 15, 1), 35), 'bet EV: the nuts, always called: win the pot plus their call');
ok(E.betEV(0.27, 20, 15, 15, 1) > E.betEV(0.2, 20, 2, 2, 1), 'bet EV: with the nuts, a 3/4-pot bet beats a min-bet vs a caller');

// --- outs (all-in tags) ---
ok(E.countOuts(hand('Ah Kh'), [hand('Qs Qc')], hand('7h 8h 2d 3s')) === 15,
  'outs on the turn: AhKh vs QQ = 9 hearts + 3 aces + 3 kings = 15');
ok(E.countOuts(hand('Ah Kh'), [hand('Qs Qc')], hand('7h 8h 2d')) === 15,
  'outs on the flop: same 15 cards put AhKh ahead after the turn');
ok(E.countOuts(hand('Qs Qc'), [hand('Ah Kh')], hand('7h 8h 2d 3s')) === 29,
  'outs from the other side: QQ wins on the 44 - 15 = 29 rivers that are not AK\'s outs');

// --- grading every spot ---
const close2 = (a, b, tol) => Math.abs(a - b) < (tol || 1e-9);
const rico = E.bayes([0.3, 0.7], [0.80, 0.35]), barb = E.bayes([0.3, 0.7], [0.35, 0.02]);
ok(close2(rico[0], 0.24 / 0.485), `Bayes: Rico bet -> strong ${(rico[0] * 100).toFixed(1)}% (0.240 / 0.485 = 49%)`);
ok(close2(barb[0], 0.105 / 0.119), `Bayes: Barb bet -> strong ${(barb[0] * 100).toFixed(1)}% (0.105 / 0.119 = 88%)`);
ok(close2(rico[0] + rico[1], 1), 'Bayes: the posterior adds up to 1');
ok(E.bayes([0.5, 0.5], [0, 0]) === null, 'Bayes: no hand could have done it -> null');
ok(close2(E.effSize([1, 1, 1, 1]), 4) && E.effSize([1, 0, 0, 0]) === 1, 'effective sample size: 4 equal weights = 4, one weight = 1');
ok(close2(E.putEV(0, 0.30, 30, 10, 0, 1), 2), 'put EV: call 10 into 30 with 30% = 0.30 x 40 - 10 = +2');
ok(close2(E.putEV(0.4, 0.4 + 0.6 * 0.25, 20, 10, 10, 1), E.betEV(0.4, 20, 10, 10, 0.25)), 'put EV heads-up is exactly betEV');
ok(close2(E.putEV(0, 0.30, 30, 10, 0, 0.85), 0.85 * 0.30 * 40 - 10), 'put EV: out of position you keep 85% of your equity');
ok(close2(E.putEV(0, 0.5, 10, 0, 0, 1), 5), 'put EV: a check is your share of the pot as it is');
ok(E.gradeChoice(0, 0, 2) === 'good', 'grade: the best play is good');
ok(E.gradeChoice(0.4, 0, 2) === 'good', 'grade: within a quarter big blind is still good');
ok(E.gradeChoice(4, 1, 2) === 'bad', 'grade: 2bb worse with a tight band is a mistake');
ok(E.gradeChoice(4, 3, 2) === 'close', 'grade: 2bb worse but the band reaches zero is only close');
ok(E.gradeChoice(0.8, 0, 2) === 'close', 'grade: under half a big blind worse is close, never a mistake');
ok(E.skillDelta('bad', 4, -4, 2) === -2, 'skill: a mistake costs the EV it gave up (4 chips = -2bb)');
ok(E.skillDelta('good', 0, 4, 2) === 2, 'skill: a good call adds its edge over folding (+2bb)');
ok(E.skillDelta('good', 0, 0, 2) === 0 && E.skillDelta('close', 1, 5, 2) === 0, 'skill: a correct fold and a close spot add 0');
ok(E.skillDelta('bad', 100, -100, 2) === -10, 'skill: capped at 10bb per decision');
ok(E.preflopIndex(hand('As Kd')) !== E.preflopIndex(hand('As Ks')) && E.preflopIndex(hand('Kd As')) === E.preflopIndex(hand('As Kh')),
  'preflop table: suited and offsuit are different rows, card order does not matter');
const preAA = E.preflopEq(hand('Ah Ad'), 1), pre72 = E.preflopEq(hand('7h 2d'), 1), preAA4 = E.preflopEq(hand('Ah Ad'), 4);
console.log(`      table: AA vs 1 = ${(preAA * 100).toFixed(1)}%, AA vs 4 = ${(preAA4 * 100).toFixed(1)}%, 72o vs 1 = ${(pre72 * 100).toFixed(1)}%`);
ok(close2(preAA, 0.85, 0.015) && close2(preAA4, 0.56, 0.02) && close2(pre72, 0.35, 0.02), 'preflop table: AA ~85% (56% vs 4), 72o ~35%');
ok(E.preflopEq(hand('Ks Qs'), 1) > E.preflopEq(hand('Kd Qs'), 1), 'preflop table: suited beats offsuit');


// --- exact Beta intervals (regularized incomplete beta) ---
{
  const xs = [0.05, 0.2, 0.37, 0.5, 0.81, 0.99];
  ok(xs.every(x => near2(E.ibeta(x, 1, 1), x)), 'I_x(1,1) = x (a flat prior: the chance the rate is below x is x)');
  ok([1, 2.5, 7, 30].every(a => near2(E.ibeta(0.5, a, a), 0.5)), 'I_0.5(a,a) = 0.5 (a symmetric Beta has its median at 1/2)');
  ok(xs.every(x => [1, 3, 9].every(b => near2(E.ibeta(x, 1, b), 1 - Math.pow(1 - x, b)))), 'I_x(1,b) = 1 - (1-x)^b');
  ok(near2(E.lnGamma(5), Math.log(24)) && near2(E.lnGamma(0.5), Math.log(Math.sqrt(Math.PI))), 'lnGamma: Gamma(5) = 4! = 24, Gamma(1/2) = sqrt(pi)');
  const q = E.betaQuantile(0.95, 8, 4);
  ok(near2(E.ibeta(q, 8, 4), 0.95), `betaQuantile inverts ibeta (95th percentile of Beta(8,4) = ${q.toFixed(3)})`);
  const lo = E.betaQuantile(0.05, 3, 13), hi = E.betaQuantile(0.95, 3, 13);
  console.log(`      2 folds in 14 tries -> Beta(3,13): 90% range ${(lo * 100).toFixed(1)}%-${(hi * 100).toFixed(1)}%`);
  ok(lo > 0.04 && lo < 0.07 && hi > 0.33 && hi < 0.38, 'Beta(3,13) 90% range is about 5%-35%');
  E.setSeed(11);
  let m = 0; for (let i = 0; i < 20000; i++) m += E.randBeta(3, 7); m /= 20000;
  ok(Math.abs(m - 0.3) < 0.01, `Beta sampler: mean of Beta(3,7) draws ${m.toFixed(3)} vs 0.3`);
  const r = E.allFoldInterval([[7, 5], [4, 8]], 0.25, 4000);
  ok(near2(r.mean, 7 / 12 * 4 / 12) && r.lo < r.mean && r.hi > r.mean && r.pProfit > 0 && r.pProfit < 1,
    `all-fold interval: mean ${(r.mean * 100).toFixed(1)}%, 90% ${(r.lo * 100).toFixed(1)}-${(r.hi * 100).toFixed(1)}%, P(> 25%) = ${(r.pProfit * 100).toFixed(0)}%`);
}

// --- seeded randomness ---
{
  E.setSeed(42); const a = [E.rand(), E.rand(), E.rand()];
  E.setSeed(42); const b = [E.rand(), E.rand(), E.rand()];
  ok(a.every((x, i) => x === b[i]) && a.every(x => x >= 0 && x < 1), 'setSeed: the same seed replays the same numbers');
  // Chi-square test of the shuffle: 24,000 shuffles of 4 cards, 24 possible orders, 1,000 expected each.
  // chi2 = sum (observed - expected)^2 / expected. With 23 degrees of freedom, 35.17 is the 95% cutoff.
  E.setSeed(2024);
  const counts = {};
  for (let i = 0; i < 24000; i++) { const k = E.shuffle([0, 1, 2, 3]).join(''); counts[k] = (counts[k] || 0) + 1; }
  const keys = Object.keys(counts), chi2 = keys.reduce((s, k) => s + (counts[k] - 1000) * (counts[k] - 1000) / 1000, 0);
  console.log(`      shuffle chi-square: ${chi2.toFixed(2)} over ${keys.length} orderings (df 23, pass below 35.17)`);
  ok(keys.length === 24 && chi2 < 35.17, 'chi-square: shuffles of 4 cards hit all 24 orders evenly');
}

// --- exhaustive 5-card check: every one of the 2,598,960 hands ---
{
  const want = [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40];
  const cnt = new Array(9).fill(0), h = [0, 0, 0, 0, 0];
  let total = 0, mism = 0;
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++)
    for (let d = c + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) {
      h[0] = a; h[1] = b; h[2] = c; h[3] = d; h[4] = e;
      const s = E.evalN(h);
      cnt[E.categoryOf(s)]++; total++;
      if ((total & 63) === 0 && s !== E.score5(h)) mism++; // spot-check 1 in 64 against the slow scorer
    }
  console.log('      counts: ' + E.CAT_NAMES.map((n, i) => `${n} ${cnt[i]}`).join(', '));
  ok(total === 2598960 && cnt.every((x, i) => x === want[i]), 'all 2,598,960 five-card hands land in the textbook category counts');
  ok(mism === 0, 'fast and slow scorers agree on every spot-checked hand');
}

// --- secrets, accusations and reads (pure math) ---
ok(E.hash32('a') === 3826002220, 'FNV-1a hash of "a" is 0xE40C292C');
ok(E.hash32('2026-11-23') === E.hash32('2026-11-23') && E.hash32('2026-11-23') !== E.hash32('2026-11-24'), 'hash32: same text same number, next day different');
{
  // posterior P(rate > line) from hits/misses, against values worked out by hand
  const near = (a, b, tol) => Math.abs(a - b) < (tol || 1e-6);
  ok(near(E.claimPosterior(0, 0, 0.55), 0.45), 'no evidence: P(rate > 55%) = 45% (flat prior)');
  ok(near(E.claimPosterior(1, 0, 0.5), 0.75), 'one hit: Beta(2,1), P(rate > 50%) = 1 - 0.5^2 = 0.75');
  ok(near(E.claimPosterior(0, 1, 0.5), 0.25), 'one miss: Beta(1,2), P(rate > 50%) = (1 - 0.5)^2 = 0.25');
  // Beta(3,1) (2 hits): CDF x^3, so P(> 0.7) = 1 - 0.343 = 0.657
  ok(near(E.claimPosterior(2, 0, 0.7), 0.657), 'two hits: Beta(3,1), P(rate > 70%) = 1 - 0.7^3 = 0.657');
  const p79 = E.claimPosterior(7, 2, 0.55);
  console.log(`      7 hits of 9, line 55%: P(rate > line) = ${p79.toFixed(3)}`);
  ok(p79 > 0.9 && p79 < 0.95, '7 of 9 against a 55% line is a strong case (between 0.90 and 0.95)');
  ok(E.bountyTier(0.74).mult === 3 && E.bountyTier(0.75).mult === 2 && E.bountyTier(0.9).mult === 2 && E.bountyTier(0.91).mult === 1, 'bounty tiers: <0.75 = 3x, 0.75-0.9 = 2x, >0.9 = 1x');
  ok(near(E.brier([[0.9, 1], [0.9, 0]]), (0.01 + 0.81) / 2) && near(E.brier([[0.5, 1], [0.5, 0]]), 0.25), 'Brier: 0.9 right + 0.9 wrong = 0.41; always 50% = 0.25');
  ok(near(E.twoPropZ(30, 100, 15, 100), 2.54, 0.01), 'two-proportion z: 30/100 -> 15/100 gives z = 2.54');
  // the LEARN.md self-test answers (Q45, Q48, Q53) and bounty EV examples (section 25)
  const q45 = E.claimPosterior(3, 2, 0.45), q53 = E.twoPropZ(3, 12, 1, 12);
  console.log(`      LEARN Q45: 3 of 5 vs a 45% line = ${q45.toFixed(3)}; Q53: z = ${q53.toFixed(3)}`);
  ok(near(q45, 0.745, 0.002), 'Q45: 3 hits of 5 against 45% is only a 0.745 (thin) case');
  ok(near(E.brier([[0.65, 1], [0.65, 0]]), 0.2725), 'Q48: two lean reads, one right, Brier 0.2725');
  ok(near(q53, 1.095, 0.01) && q53 < 1.645, 'Q53: 3/12 -> 1/12 is z = 1.1, not proof');
  // hard-mode run, LEARN.md sections 32-40: the worked examples and answers Q54-Q60, recomputed from the formulas
  const clos = (g, t) => Math.max(0, 1 - Math.abs(g - t) / 0.30);
  ok(near((30 + 20 * 0.624) / 70, 0.607, 0.001), 'section 32: true rate (30 + 20 x 0.624) / 70 = 60.7%');
  ok(near(4 * 2 * (0.5 + clos(0.60, 0.68)), 9.87, 0.01) && clos(0.8, 0.5) === 0, 'section 32 prize 9.9bb; Q54: q = 0');
  ok(4 * 3 * (0.5 + 1) === 18, 'Q55: hunch, perfect estimate, proved = 18bb');
  ok(near(0.35 * 0.30 + 0.65 * 0.50, 0.43), 'Q56: blended fold chance 43%');
  ok(near(1 + 3 * 0.15 * (1 - 0.6 * 0.3) * 0.3, 1.11, 0.002) && near(1 + 3 * 0.15 * (1 - 0.6 * 0.3) * 1.4, 1.52, 0.01), 'Q57: bluff multiplier x1.11 at the Basement, x1.52 at the Casino');
  ok(near(150 * Math.log2(10), 498, 0.5) && near(100 * Math.pow(2, -150 / 150), 50), 'Q58: 498 hands to 10% weight; 100 obs -> 50 after one half-life');
  ok(near(Math.exp(-2 * 0.05 * 2500 / 100), 0.082, 0.001) && near(Math.exp(-2 * 0.05 * 5000 / 100), 0.0067, 0.0001), 'section 37 RoR 8.2%; Q59: 0.67%');
  ok(near((12 + 30 * 0.14) / 70, 0.231, 0.001) && near((120 + 30 * 0.14) / 430, 0.289, 0.001) && near((40 + 9) / 130, 0.377, 0.001), 'section 39 shrinkage 23.1% / 28.9%; Q60: 37.7%');
  ok(near((0.80 - 0.35) / 0.65, 0.692, 0.001) && near(0.2 + 0.8 * (0.55 - 0.35) / 0.65, 0.446, 0.001), 'section 40: PLO range reads 0.69 and adj 0.45');
  const bEV = (p, prize) => p * prize - (1 - p) * 2 * prize;
  ok(near(bEV(0.6, 12), -2.4) && near(bEV(0.95, 4), 3.4) && near(bEV(2 / 3, 8), 0), 'bounty EV: hunch at 60% = -2.4bb, strong at 95% = +3.4bb, break-even at 2/3');
}


// ---------- Tilt Tower math: chi-square, side bets, insurance, luck z ----------
{
  const near2 = (a, b, t) => Math.abs(a - b) < (t || 1e-3);
  ok(near2(E.chiSqP(3.84, 1), 0.05, 2e-3) && near2(E.chiSqP(2, 2), Math.exp(-1), 1e-9) && near2(E.chiSqP(51, 51), 0.4737, 1e-3), 'chi-square p-values: 3.84 on 1 df = 0.05, 2 on 2 df = e^-1, 51 on 51 df = 0.47');
  ok(E.chiSq(Array(26).fill(110).concat(Array(26).fill(90))) === 52 && near2(E.chiSqP(52, 51), 0.4347, 1e-3), 'LEARN example: 26 cards at 110 and 26 at 90 -> chi2 52, p 0.43');
  ok(E.chiSqP(100, 51) < 1e-4 && E.chiSqP(0, 51) === 1, 'a lopsided deck gets a tiny p, a perfect one p = 1');
  // a real shuffle: 20,000 decks dealt, every card's count should look uniform
  { const counts = Array(52).fill(0); E.setSeed(99); for (let i = 0; i < 4000; i++) { const d = E.shuffle(E.newDeck()); for (let k = 0; k < 13; k++) counts[d[k]]++; }
    const p = E.chiSqP(E.chiSq(counts), 51); ok(p > 0.001, `the seeded shuffle passes a chi-square test (p = ${p.toFixed(3)} over 52,000 cards)`); }
  ok(E.sideBetEV(0.5, 10, 10) === 0 && near2(E.sideBetEV(1 - 13244 / 22100, 1.4, 1), -0.0383, 1e-4), 'side bets: a fair flip is 0 EV; the Gut Check is -0.038bb per bb');
  ok(E.insurancePrice(0.8, 100) === 26 && near2(0.2 * 100 - E.insurancePrice(0.8, 100), -6, 1e-9), 'insurance at 80% on 100 chips costs 26 (fair 20): EV -6');
  ok(near2(E.luckZ(Array(10).fill(0).map((_, i) => [0.8, i < 5 ? 1 : 0])), -2.372, 1e-3), 'luck z: 10 all-ins at 80%, won 5 -> z = -2.37');
}


// tilt-tower run, LEARN.md sections 41-47: the worked examples and answers Q61-Q68, recomputed
{
  const nr = (a, b, t) => Math.abs(a - b) < (t || 0.005);
  ok(nr(1 - Math.pow(0.45, 3), 0.909) && Math.pow(0.3, 10) < 0.00001 && nr(10 / 0.23, 43, 0.5), 'section 41: 2 of 2 = 91%, 0.3^10 tiny, 23 spots per 100 -> 43 hands');
  ok(nr(45 * Math.pow(0.3, 8) * 0.49, 0.00145, 0.00001) && nr(10 / 0.13, 77, 0.5), 'Q61: 0.14%; Q62: about 77 hands');
  const c63 = Array(12).fill(115).concat(Array(40).fill(95.5));
  ok(nr(E.chiSq(c63), 35.1, 1e-9) && nr(E.chiSqP(35.1, 51), 0.956, 0.001), 'Q63: chi2 35.1, p 0.96');
  ok(E.insurancePrice(0.7, 150) === 59 && nr(E.sideBetEV(13244 / 22100 < 1 ? 1 - 13244 / 22100 : 0, 1.4, 1), -0.038, 0.001), 'Q64: insurance 59 chips (EV -14); Gut Check -0.038');
  ok(nr(E.luckZ(Array(20).fill(0).map((_, i) => [0.6, i < 8 ? 1 : 0])), -1.826, 0.001), 'Q65: z = -1.83');
  const z45 = E.twoPropZ(5, 10, 9, 40);
  console.log(`      LEARN 45: example z = ${z45.toFixed(2)}`);
  ok(nr(z45, 1.73, 0.01), 'section 45 example: z = 1.73');
  ok(nr(Math.log10(25) / 2, 0.70, 0.005) && 3200 * 1.2 * 1.5 === 5760 && nr(2000 * 1.3 * 1.5, 3900, 1e-9), 'section 46: 2,500bb at 0.70; scores 5,760 and Q67 3,900');
  ok(nr(0.30 + 0.04 + 0.16 * 0.7, 0.452, 1e-9) && nr(0.40 + 0.04 + 0.16 * 0.5, 0.52, 1e-9), 'section 47: 0.452 steaming; Q68: 0.52');
}

console.log(fails === 0 ? '\nAll tests passed.' : '\n' + fails + ' test(s) FAILED.');
process.exit(fails === 0 ? 0 : 1);
