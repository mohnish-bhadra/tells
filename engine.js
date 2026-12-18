// TELLS poker engine: hand evaluation and equity calculation.
// Cards are ints 0..51: rank = c >> 2 (0 = deuce ... 12 = ace), suit = c & 3.
(function (root) {
  'use strict';

  const RK = '23456789TJQKA';
  const SUIT_CH = ['♠', '♥', '♦', '♣'];
  const CAT_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight',
    'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
  const BASE5 = 13 * 13 * 13 * 13 * 13; // 371293

  const cardStr = c => RK[c >> 2] + SUIT_CH[c & 3];

  // ---------- seeded random numbers ----------
  // mulberry32: a tiny 32-bit generator. Same seed -> same sequence, so a test run (or a reported bug) can be
  // replayed exactly. Each call adds a constant to the state and scrambles it with multiplies and xor-shifts;
  // dividing by 2^32 maps the 32-bit result into [0, 1).
  function makeRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  let seedNow = (Date.now() ^ 0x5bd1e995) >>> 0, rng = makeRng(seedNow);
  // The one generator the game uses (instead of Math.random). setSeed restarts it.
  const rand = () => rng();
  function setSeed(s) { seedNow = s >>> 0; rng = makeRng(seedNow); }
  const getSeed = () => seedNow;
  // A standard normal number (Box-Muller): two uniforms -> one bell-curve number with mean 0, sd 1.
  function randn(r) {
    r = r || rand;
    const u = 1 - r(), v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function newDeck() {
    const d = [];
    for (let c = 0; c < 52; c++) d.push(c);
    return d;
  }

  // Fisher-Yates shuffle (unbiased)
  function shuffle(d, r) {
    r = r || rand;
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    return d;
  }

  // Score exactly 5 cards. Higher score = better hand.
  // score = category * 13^5 + base-13 digits of the tie-break ranks.
  function score5(h) {
    const r = h.map(c => c >> 2).sort((a, b) => b - a);
    const flush = (h[0] & 3) === (h[1] & 3) && (h[1] & 3) === (h[2] & 3) &&
      (h[2] & 3) === (h[3] & 3) && (h[3] & 3) === (h[4] & 3);

    let straightHigh = -1;
    if (new Set(r).size === 5) {
      if (r[0] - r[4] === 4) straightHigh = r[0];
      else if (r[0] === 12 && r[1] === 3 && r[2] === 2 && r[3] === 1 && r[4] === 0) straightHigh = 3; // wheel A-2-3-4-5
    }

    const cnt = {};
    for (const x of r) cnt[x] = (cnt[x] || 0) + 1;
    // groups sorted by count desc, then rank desc
    const groups = Object.keys(cnt).map(k => [+k, cnt[k]]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);

    let cat, ks;
    if (straightHigh >= 0 && flush) { cat = 8; ks = [straightHigh]; }
    else if (groups[0][1] === 4) { cat = 7; ks = [groups[0][0], groups[1][0]]; }
    else if (groups[0][1] === 3 && groups[1][1] === 2) { cat = 6; ks = [groups[0][0], groups[1][0]]; }
    else if (flush) { cat = 5; ks = r; }
    else if (straightHigh >= 0) { cat = 4; ks = [straightHigh]; }
    else if (groups[0][1] === 3) { cat = 3; ks = groups.map(g => g[0]); }
    else if (groups[0][1] === 2 && groups[1][1] === 2) { cat = 2; ks = groups.map(g => g[0]); }
    else if (groups[0][1] === 2) { cat = 1; ks = groups.map(g => g[0]); }
    else { cat = 0; ks = r; }

    let s = cat;
    for (let i = 0; i < 5; i++) s = s * 13 + (ks[i] || 0);
    return s;
  }

  // Precompute the 21 ways to pick 5 cards out of 7.
  const COMBOS = [];
  for (let a = 0; a < 7; a++) {
    for (let b = a + 1; b < 7; b++) {
      COMBOS.push([0, 1, 2, 3, 4, 5, 6].filter(i => i !== a && i !== b));
    }
  }

  // Best 5-card score out of 7 cards, the slow way: try all 21 five-card subsets. Kept as the reference
  // the fast evaluator is tested against.
  function eval7slow(c) {
    let best = 0;
    for (const ix of COMBOS) {
      const s = score5([c[ix[0]], c[ix[1]], c[ix[2]], c[ix[3]], c[ix[4]]]);
      if (s > best) best = s;
    }
    return best;
  }

  // Fast evaluator for 5 to 7 cards, same score as above. One pass counts each rank and builds a 13-bit mask
  // of ranks per suit (bit r set = that rank is there). Then:
  //  - a suit with 5+ bits is a flush (with 7 cards a flush can't also be quads or a full house: not enough cards)
  //  - a run of 5 set bits is a straight (STRAIGHT_HI is a lookup table of all 8192 masks)
  //  - the rank counts give quads, trips and pairs, highest first
  const POP = new Uint8Array(8192), STRAIGHT_HI = new Int8Array(8192);
  for (let m = 0; m < 8192; m++) {
    let n = 0; for (let r = 0; r < 13; r++) if (m & (1 << r)) n++;
    POP[m] = n;
    let hi = -1;
    for (let top = 12; top >= 4 && hi < 0; top--) if (((m >> (top - 4)) & 31) === 31) hi = top;
    if (hi < 0 && (m & 0x100F) === 0x100F) hi = 3; // wheel: A-2-3-4-5
    STRAIGHT_HI[m] = hi;
  }
  const CNT = new Int8Array(13);
  // score = category, then up to five tie-break ranks, as base-13 digits (exactly like score5)
  const enc = (cat, a, b, c, d, e) => (((((cat * 13 + (a | 0)) * 13 + (b | 0)) * 13 + (c | 0)) * 13 + (d | 0)) * 13 + (e | 0));
  function topRanks(mask, k, out) { // the k highest set ranks of a mask
    let j = 0;
    for (let r = 12; r >= 0 && j < k; r--) if (mask & (1 << r)) out[j++] = r;
    while (j < 5) out[j++] = 0;
    return out;
  }
  const TOP = [0, 0, 0, 0, 0];
  function evalN(c) {
    CNT.fill(0);
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let i = 0; i < c.length; i++) {
      const r = c[i] >> 2, bit = 1 << r;
      CNT[r]++;
      switch (c[i] & 3) { case 0: s0 |= bit; break; case 1: s1 |= bit; break; case 2: s2 |= bit; break; default: s3 |= bit; }
    }
    const fl = POP[s0] >= 5 ? s0 : POP[s1] >= 5 ? s1 : POP[s2] >= 5 ? s2 : POP[s3] >= 5 ? s3 : 0;
    if (fl) {
      const sf = STRAIGHT_HI[fl];
      if (sf >= 0) return enc(8, sf);
      const t = topRanks(fl, 5, TOP);
      return enc(5, t[0], t[1], t[2], t[3], t[4]);
    }
    let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1, all = 0;
    for (let r = 12; r >= 0; r--) {
      const n = CNT[r];
      if (!n) continue;
      all |= 1 << r;
      if (n === 4) quad = r;
      else if (n === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
      else if (n === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
    }
    if (quad >= 0) return enc(7, quad, topRanks(all & ~(1 << quad), 1, TOP)[0]);
    if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return enc(6, t1, Math.max(t2, p1));
    const st = STRAIGHT_HI[all];
    if (st >= 0) return enc(4, st);
    if (t1 >= 0) { const t = topRanks(all & ~(1 << t1), 2, TOP); return enc(3, t1, t[0], t[1]); }
    if (p2 >= 0) return enc(2, p1, p2, topRanks(all & ~(1 << p1) & ~(1 << p2), 1, TOP)[0]);
    if (p1 >= 0) { const t = topRanks(all & ~(1 << p1), 3, TOP); return enc(1, p1, t[0], t[1], t[2]); }
    const t = topRanks(all, 5, TOP);
    return enc(0, t[0], t[1], t[2], t[3], t[4]);
  }
  const eval7 = evalN;

  // Omaha (PLO): you hold 4 cards but must use EXACTLY 2 of them plus EXACTLY 3 of the 5 board cards.
  // 6 ways to pick 2 of 4 hole cards x 10 ways to pick 3 of 5 board cards = 60 five-card hands; keep the best.
  const PAIRS4 = [], TRIPLES5 = [];
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) PAIRS4.push([a, b]);
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) TRIPLES5.push([a, b, c]);

  const FIVE = [0, 0, 0, 0, 0];
  function evalOmaha(hole, board) {
    let best = 0;
    for (const h of PAIRS4) {
      for (const t of TRIPLES5) {
        FIVE[0] = hole[h[0]]; FIVE[1] = hole[h[1]]; FIVE[2] = board[t[0]]; FIVE[3] = board[t[1]]; FIVE[4] = board[t[2]];
        const s = evalN(FIVE);
        if (s > best) best = s;
      }
    }
    return best;
  }

  // Score a finished hand (board has all 5 cards). 4 hole cards means Omaha rules, 2 means Hold'em.
  const evalHand = (hole, board) => hole.length === 4 ? evalOmaha(hole, board) : eval7(hole.concat(board));

  const categoryOf = score => Math.floor(score / BASE5);

  function remainingDeck(used) {
    const u = new Set(used);
    const rest = [];
    for (let c = 0; c < 52; c++) if (!u.has(c)) rest.push(c);
    return rest;
  }

  // Partial Fisher-Yates: shuffle only the first k cards of `arr` into random positions.
  function drawK(arr, k) {
    for (let j = 0; j < k; j++) {
      const r = j + Math.floor(rand() * (arr.length - j));
      const t = arr[j]; arr[j] = arr[r]; arr[r] = t;
    }
  }

  // Your share of one finished deal: you must beat EVERY opponent hand.
  // Lose to anyone -> 0. Tie for best with t others -> the pot splits t+1 ways -> 1/(t+1).
  function shareOf(mine, theirs) {
    let tied = 0;
    for (const s of theirs) {
      if (s > mine) return 0;
      if (s === mine) tied++;
    }
    return 1 / (1 + tied);
  }

  // Monte Carlo equity of `hole` vs `opps` random opponent hands (default 1).
  // Each trial deals every opponent a hand the same size as yours (2 in Hold'em, 4 in PLO) plus
  // the rest of the board, then scores the deal.
  // Equity drops with more opponents: AA is ~85% vs 1 random hand but ~56% vs 4.
  function equityVsRandom(hole, board, N, opps) {
    opps = opps || 1;
    const h = hole.length;
    const rest = remainingDeck(hole.concat(board));
    const need = 5 - board.length;
    let win = 0;
    for (let i = 0; i < N; i++) {
      drawK(rest, h * opps + need);
      const full = board.concat(rest.slice(h * opps, h * opps + need));
      const theirs = [];
      for (let o = 0; o < opps; o++) theirs.push(evalHand(rest.slice(h * o, h * o + h), full));
      win += shareOf(evalHand(hole, full), theirs);
    }
    return win / N;
  }

  // Monte Carlo equity of `hero` vs several KNOWN hands (used once the cards are face up, at all-in).
  function equityVsHands(hero, others, board, N) {
    const rest = remainingDeck(hero.concat(board, ...others));
    const need = 5 - board.length;
    let win = 0;
    for (let i = 0; i < N; i++) {
      drawK(rest, need);
      const full = board.concat(rest.slice(0, need));
      win += shareOf(evalHand(hero, full), others.map(o => evalHand(o, full)));
    }
    return win / N;
  }

  // Pot limit (PLO): the biggest raise is "call, then raise the size of the pot".
  // `pot` already includes every bet on the table. Max raise-to = current bet + pot + your call.
  // Example: blinds 1/2 -> pot 3, you owe 2 -> max raise to 2 + 3 + 2 = 7.
  function potLimitMaxTo(maxBet, pot, toCall) {
    return maxBet + pot + toCall;
  }

  // Monte Carlo equity of hand h1 vs a specific hand h2 (both known).
  const equityVsHand = (h1, h2, board, N) => equityVsHands(h1, [h2], board, N);

  // A bluff only wins when EVERYONE folds. If each player folds on their own (an assumption:
  // we treat their choices as independent), the chance they all fold is the product.
  // Example: Walt folds 60%, Barb folds 30% -> both fold 0.6 * 0.3 = 18%.
  function allFoldChance(rates) {
    return rates.reduce((p, r) => p * r, 1);
  }

  // Pot odds: the share of the final pot that your call makes up.
  // That share is the equity you need for calling to break even in the long run.
  // `pot` already includes the opponent's bet. Example: 4 to call into 10 -> 4 / 14 = 28.6%.
  function potOdds(call, pot) {
    return call > 0 ? call / (pot + call) : 0;
  }

  // Break-even fold rate for a pure bluff: you risk `bet` to win `pot`.
  // If they fold a fraction f, the bluff's average result is f*pot - (1-f)*bet.
  // Setting that to zero gives f = bet / (pot + bet). Example: 5 into 10 -> 5 / 15 = 33%.
  function breakEvenFold(bet, pot) {
    return bet > 0 ? bet / (pot + bet) : 0;
  }

  // EV of a bet, in chips, counted from now (chips already in the pot aren't yours until you win them).
  // You put in `risk`. They fold with chance f: you win the pot.
  // They call `call` with chance 1 - f: the pot grows to pot + risk + call, you win a share `eq` of it,
  // and you paid `risk` to get there.
  //   EV = f * pot + (1 - f) * (eq * (pot + risk + call) - risk)
  // Example: bet 10 into 20, they fold 22%, you never win when called (eq = 0):
  //   0.22 * 20 + 0.78 * (0 - 10) = 4.4 - 7.8 = -3.4 chips.
  // With eq = 0 and call = risk this is 0 exactly at f = risk / (pot + risk): breakEvenFold above.
  function betEV(f, pot, risk, call, eq) {
    return f * pot + (1 - f) * (eq * (pot + risk + call) - risk);
  }

  // ---------- grading every spot ----------

  // Bayes' theorem over a list of possible hands:
  //   P(hand | what the bot did)  is proportional to  P(what the bot did | hand) x P(hand)
  // `prior` = how likely each hand was before, `like` = the chance the bot's rule does what it did with it.
  // Multiply, then divide by the total so it adds up to 1 again.
  // Example: 30% of hands are strong. Rico bets strong hands 80% of the time and weak ones 35% (bluffs):
  //   strong 0.3 x 0.80 = 0.240, weak 0.7 x 0.35 = 0.245 -> P(strong | bet) = 0.240 / 0.485 = 49%.
  //   Barb bluffs 2%: 0.3 x 0.35 = 0.105 vs 0.7 x 0.02 = 0.014 -> P(strong | bet) = 88%.
  // Returns null when nothing in the list could have done it (total 0).
  function bayes(prior, like) {
    const post = prior.map((p, i) => p * like[i]);
    const tot = post.reduce((a, b) => a + b, 0);
    return tot > 0 ? post.map(x => x / tot) : null;
  }

  // Weighted samples count for less than plain ones. Effective sample size = (sum w)^2 / sum(w^2).
  // 100 equal weights -> 100. One weight 1 and 99 weights ~0 -> about 1.
  function effSize(w) {
    let s = 0, s2 = 0;
    for (const x of w) { s += x; s2 += x * x; }
    return s2 > 0 ? s * s / s2 : 0;
  }

  // EV of putting `risk` more chips in (a call, a bet or a raise), counted from now, against any number
  // of opponents. Same idea as betEV, with the pieces measured by simulation:
  //   F      chance EVERYONE folds (you take the pot as it is)
  //   W      chance you end up with the pot: everyone folds, OR someone calls and you win at showdown
  //   called chips the others add, on average, when at least one of them stays
  //   R      equity realisation: the share of your equity you actually get to keep (1 = all of it)
  //   EV = F * pot + (W - F) * R * (pot + risk + called) - (1 - F) * risk
  // Heads-up with W = f + (1 - f) * eq and R = 1 this is exactly betEV. A plain call is F = 0, W = eq:
  //   EV = eq * (pot + call) - call. Example: Barb bets 10 into 20 (pot now 30), you have 30% vs her range:
  //   0.30 * 40 - 10 = +2 chips.
  function putEV(F, W, pot, risk, called, R) {
    return F * pot + (W - F) * R * (pot + risk + called) - (1 - F) * risk;
  }

  // Grade a choice by how much EV it gave up vs the best option (`loss`, in chips), with `se` its
  // standard error. A mistake (red) needs the WHOLE 90% band above zero and at least half a big blind.
  // Within a quarter of a big blind of the best play is good (green). Everything else is close (yellow).
  function gradeChoice(loss, se, bb) {
    if (loss - 1.645 * se > 0 && loss >= bb / 2) return 'bad';
    return loss <= bb / 4 ? 'good' : 'close';
  }

  // Skill change for one decision, in big blinds (capped at +-10bb so one all-in can't swamp it).
  //  mistake: minus the EV you gave up vs the best play
  //  good:    the EV your play added over the safe play (check, or fold when facing a bet). A correct
  //           fold adds 0: nothing was won, a loss was avoided. A correct value bet or call adds its edge.
  //  close:   0. We can't honestly tell.
  function skillDelta(grade, loss, overSafe, bb) {
    const x = grade === 'bad' ? -loss : grade === 'good' ? Math.max(0, overSafe) : 0;
    return Math.max(-10, Math.min(10, x / bb));
  }

  // ---------- secrets, accusations and reads (pure math, tested in test.js) ----------
  // A string -> 32-bit number (FNV-1a hash): start from a fixed number, and for each character XOR it in, then
  // multiply by a fixed prime (16777619). The same text always gives the same number, and similar texts give very
  // different ones. Used to seed things from a bot id or a date. Example: hash32('a') = 3826002220 (0xE40C292C).
  function hash32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  // How sure can you be that a habit is real? Your evidence is `hits` out of `hits + misses` spots. Starting from
  // "any rate is equally likely" (a flat prior), the rate's posterior is Beta(1 + hits, 1 + misses). The chance the
  // true rate is above the claim's line thr is 1 - (that Beta's CDF at thr) = 1 - I_thr(1 + hits, 1 + misses).
  // Example: a bot folded 7 of 9 big river bets, line 55%: Beta(8, 3), P(rate > 0.55) = 0.90 -> right at "strong case".
  // With no evidence at all it is just the share of rates above the line: 1 - thr (45% for a 55% line).
  function claimPosterior(hits, misses, thr) {
    return 1 - ibeta(thr, 1 + hits, 1 + misses);
  }
  // The bounty multiplier pays you more for calling it early, when the case is thin:
  //   posterior below 0.75 -> "hunch", 3x    0.75 to 0.9 -> 2x    above 0.9 -> 1x ("strong case")
  // Example: posterior 0.81 -> 2x.
  function bountyTier(post) {
    return post > 0.9 ? { mult: 1, word: 'Strong case' } : post >= 0.75 ? { mult: 2, word: 'Decent case' } : { mult: 3, word: 'Hunch' };
  }
  // Brier score: how far your confidence was from what happened, averaged. Each read is a forecast f (your chance
  // it's a bluff) and an outcome o (1 = bluff, 0 = not). Score = mean of (f - o)^2. 0 is perfect; always saying
  // 50% scores 0.25. Example: you said 90% bluff and it was one: (0.9 - 1)^2 = 0.01; it wasn't: (0.9 - 0)^2 = 0.81.
  function brier(pairs) {
    if (!pairs.length) return null;
    return pairs.reduce((a, p) => a + (p[0] - p[1]) * (p[0] - p[1]), 0) / pairs.length;
  }
  // Did it get better? Two-proportion z-test on mistake rates before (b1 of n1) and after (b2 of n2):
  //   z = (p1 - p2) / sqrt(p (1 - p) (1/n1 + 1/n2)), p = pooled rate (b1 + b2) / (n1 + n2).
  // z above 1.645: the drop is bigger than normal noise (one-sided 5% test).
  // Example: 30 mistakes in 100 before, 15 in 100 after: p = 0.225, se = 0.059, z = 2.54 -> a real improvement.
  function twoPropZ(b1, n1, b2, n2) {
    if (!(n1 > 0 && n2 > 0)) return 0;
    const p1 = b1 / n1, p2 = b2 / n2, p = (b1 + b2) / (n1 + n2);
    const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
    return se > 0 ? (p1 - p2) / se : 0;
  }

  // ---------- Tilt Tower: is the deck fair, and what does a side bet really cost? ----------
  // Chi-square test of card counts: if every card is equally likely, each of the 52 should show up about the same number
  // of times. chi2 = sum over cards of (seen - expected)^2 / expected. A fair deck gives about 51 (the degrees of
  // freedom, 52 - 1); a big number means some cards come up too often. The p-value says how often a FAIR deck would give
  // a number this big or bigger: p = 1 - F(chi2), where F is the chi-square CDF with df = 51.
  // Example: 5,200 cards dealt, expected 100 each; if 26 cards came 110 times and 26 came 90 times,
  // chi2 = 52 x 10^2 / 100 = 52 and p is about 0.43: nothing odd.
  function chiSq(counts) {
    const n = counts.reduce((a, b) => a + b, 0), e = n / counts.length;
    return e > 0 ? counts.reduce((a, o) => a + (o - e) * (o - e) / e, 0) : 0;
  }
  // The chi-square CDF is a regularized lower incomplete gamma function: F(x; k) = P(k/2, x/2).
  // P(s, x) is summed as a series when x < s + 1 and through its complement (a continued fraction) otherwise; both are
  // the standard textbook ways to compute it (Numerical Recipes, section 6.2).
  function gammaP(s, x) {
    if (x <= 0) return 0;
    const lg = lnGamma(s);
    if (x < s + 1) {
      let term = 1 / s, sum = term;
      for (let k = 1; k < 500; k++) { term *= x / (s + k); sum += term; if (term < sum * 1e-14) break; }
      return sum * Math.exp(-x + s * Math.log(x) - lg);
    }
    let b = x + 1 - s, c = 1 / 1e-300, d = 1 / b, h = d;
    for (let i = 1; i < 500; i++) {
      const an = -i * (i - s); b += 2;
      d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
      c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
      d = 1 / d; const del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-14) break;
    }
    return 1 - Math.exp(-x + s * Math.log(x) - lg) * h;
  }
  const chiSqP = (x, df) => Math.max(0, Math.min(1, 1 - gammaP(df / 2, x / 2)));
  // A side bet's expected value: you win `win` with chance p and lose `stake` otherwise. EV = p x win - (1 - p) x stake.
  // Example: a fair coin flip for 10bb: 0.5 x 10 - 0.5 x 10 = 0 (no edge either way).
  const sideBetEV = (p, win, stake) => p * win - (1 - p) * stake;
  // All-in insurance: the House pays `payout` if you lose. A fair price would be your chance of losing times the payout,
  // (1 - e) x payout; the House charges `edge` (30%) on top, rounded up to a whole chip, so buying it always loses.
  // Example: you're 80% to win and insure 100 chips: fair price 20, the House asks ceil(20 x 1.3) = 26.
  // EV of buying = 0.2 x 100 - 26 = -6 chips.
  const insurancePrice = (e, payout, edge) => Math.ceil((1 - e) * payout * (1 + (edge == null ? 0.3 : edge)) - 1e-9);
  // Luck over a session of all-ins: each row is [your equity when the money went in, 1 if you won else 0].
  // You "should" have won sum(e) of them; the spread of that count is sqrt(sum e(1 - e)). z = (won - expected) / spread.
  // |z| under 2 is ordinary luck. Example: 10 all-ins at 80% each, you won 5: expected 8, spread sqrt(10 x 0.16) = 1.26,
  // z = (5 - 8) / 1.26 = -2.37: unlucky (it happens about 1 time in 100), not proof of a rigged deck.
  function luckZ(rows) {
    let won = 0, ex = 0, v = 0;
    for (const [e, w] of rows) { won += w; ex += e; v += e * (1 - e); }
    return v > 0 ? (won - ex) / Math.sqrt(v) : 0;
  }

  // ---------- exact Beta intervals ----------
  // A Beta(a, b) posterior describes what we believe about a rate (say, how often a bot folds) after a hits and
  // b misses (plus 1 each from a flat prior). Its CDF is the regularized incomplete beta function I_x(a, b): the
  // chance the true rate is below x. The 90% range is the x where I_x = 0.05 and where I_x = 0.95.
  // lnGamma: log of the Gamma function (Lanczos approximation, accurate to ~15 digits). Gamma(n) = (n-1)!.
  const LZ = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function lnGamma(z) {
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
    z -= 1;
    let x = 0.99999999999980993;
    for (let i = 0; i < 8; i++) x += LZ[i] / (z + i + 1);
    const t = z + 7.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  }
  // Continued fraction for the incomplete beta (Lentz's method, as in Numerical Recipes).
  function betacf(x, a, b) {
    const TINY = 1e-300;
    let c = 1, d = 1 - (a + b) * x / (a + 1);
    if (Math.abs(d) < TINY) d = TINY;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 300; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((a - 1 + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d; h *= d * c;
      aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + 1 + m2));
      d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-14) break;
    }
    return h;
  }
  // I_x(a, b). The continued fraction converges fast for x < (a+1)/(a+b+2); otherwise use I_x(a,b) = 1 - I_{1-x}(b,a).
  function ibeta(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? front * betacf(x, a, b) / a : 1 - front * betacf(1 - x, b, a) / b;
  }
  // Inverse: the x with I_x(a, b) = p, by bisection (the CDF only goes up, so halving the bracket 60 times is exact
  // to about 1e-18).
  function betaQuantile(p, a, b) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (ibeta(mid, a, b) < p) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  // Random draws from a Beta(a, b): draw X ~ Gamma(a) and Y ~ Gamma(b), then X / (X + Y) is Beta(a, b).
  // Gamma draws use Marsaglia and Tsang's method (a squeeze on a cubed normal); for a < 1 use the boost
  // Gamma(a) = Gamma(a + 1) * U^(1/a).
  function randGamma(a, r) {
    r = r || rand;
    if (a < 1) return randGamma(a + 1, r) * Math.pow(r(), 1 / a);
    const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x, v;
      do { x = randn(r); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      const u = r();
      if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
  function randBeta(a, b, r) { const x = randGamma(a, r), y = randGamma(b, r); return x / (x + y); }
  // A bluff into several players needs ALL of them to fold. Each one's fold rate is uncertain (its own Beta
  // posterior), so simulate: draw a rate for each player, multiply, repeat n times. The 5th and 95th percentiles of
  // the products are the 90% range, and the share of products above the break-even fold rate `be` is the chance
  // the bluff is profitable. ab = [[a1, b1], [a2, b2], ...].
  function allFoldInterval(ab, be, n) {
    n = n || 2000;
    const xs = new Float64Array(n);
    let over = 0;
    for (let i = 0; i < n; i++) {
      let p = 1;
      for (const [a, b] of ab) p *= randBeta(a, b);
      xs[i] = p; if (p > be) over++;
    }
    xs.sort();
    return { mean: ab.reduce((m, [a, b]) => m * a / (a + b), 1), lo: xs[Math.floor(0.05 * n)], hi: xs[Math.min(n - 1, Math.floor(0.95 * n))], pProfit: over / n };
  }

  // Preflop equity table (Hold'em): each of the 169 starting hands vs 1 to 4 random hands, in per mille.
  // Built once with equityVsRandom at 10,000 deals per entry (about +-0.5%), so the game doesn't have to
  // simulate it on every decision. Index a*13+b with ranks 0 = deuce .. 12 = ace:
  //   a == b pocket pair, a > b suited (a is the high card), a < b offsuit (b is the high card).
  const PRE = [
    [507,326,329,343,344,350,369,391,413,434,475,511,553,356,528,356,359,361,366,381,390,432,455,483,513,556,365,391,566,375,386,388,399,403,438,465,494,518,564,377,391,416,603,401,405,415,419,446,468,503,526,592,375,397,415,438,630,419,439,445,468,474,520,549,584,388,400,415,442,455,661,445,460,483,501,514,550,589,390,413,426,441,462,482,696,475,501,520,531,557,589,422,443,441,464,472,496,517,721,507,533,554,585,606,457,451,470,471,495,508,524,544,750,544,569,603,633,465,489,490,496,498,523,542,564,566,783,577,613,646,501,515,519,527,532,549,568,580,592,594,803,609,648,531,544,544,553,560,576,582,594,620,637,635,830,651,569,587,594,603,594,604,623,628,651,651,653,674,847],
    [312,193,211,215,208,207,215,235,246,270,281,314,353,239,333,229,227,233,226,227,241,254,279,290,319,355,244,269,369,258,246,247,240,251,267,285,305,327,379,259,277,293,396,272,272,259,259,265,284,319,340,388,250,266,287,305,430,289,291,280,283,299,325,352,379,242,261,289,302,320,468,294,311,314,320,325,352,389,254,258,276,297,316,342,496,330,336,345,356,361,406,266,273,276,301,325,343,363,542,357,368,375,392,409,284,297,302,309,320,343,354,383,581,389,409,416,450,312,315,312,324,341,352,379,388,418,610,419,436,457,321,334,344,348,352,360,379,407,431,445,656,445,470,347,356,363,373,388,393,406,420,439,459,472,689,476,388,401,398,418,407,422,437,448,472,488,499,505,727],
    [222,143,150,161,143,150,149,163,170,182,204,219,256,186,239,162,172,165,160,153,168,187,195,211,233,262,185,208,258,197,180,172,169,169,189,200,208,235,272,189,218,221,294,196,197,190,193,196,209,224,241,274,189,206,219,235,313,216,199,208,211,215,233,254,280,182,193,211,227,252,348,230,233,233,234,238,263,288,189,199,207,241,247,266,379,250,255,257,270,275,301,204,205,214,232,254,264,296,411,278,273,286,299,306,218,220,227,236,248,272,293,313,458,311,309,321,341,235,229,246,255,247,263,286,316,332,484,319,333,350,246,248,258,257,269,275,299,313,348,364,531,350,363,261,265,277,284,279,301,309,330,359,370,375,579,391,296,309,310,314,319,309,333,342,378,377,392,414,642],
    [175,107,118,124,111,110,109,118,126,138,153,166,202,148,185,128,138,128,123,117,129,135,148,168,174,198,158,166,208,152,147,137,141,133,144,153,164,184,215,156,176,200,222,155,156,149,147,145,158,180,183,221,148,172,182,197,245,173,172,165,168,167,181,195,218,154,164,180,186,206,267,189,185,185,190,191,212,226,164,163,178,196,205,217,293,199,199,197,203,206,226,163,167,172,182,195,225,244,326,220,229,226,235,249,175,182,191,192,200,219,240,255,364,254,257,257,274,187,191,188,200,198,220,241,262,285,405,271,275,288,193,198,208,201,218,228,246,263,283,308,450,292,306,215,217,231,229,239,246,246,274,304,310,327,497,327,245,249,249,256,267,259,272,286,313,326,332,353,546],
  ];
  function preflopIndex(hole) {
    const a = hole[0] >> 2, b = hole[1] >> 2, hi = Math.max(a, b), lo = Math.min(a, b);
    if (a === b) return a * 13 + a;
    return (hole[0] & 3) === (hole[1] & 3) ? hi * 13 + lo : lo * 13 + hi;
  }
  const preflopEq = (hole, opps) => PRE[Math.min(4, Math.max(1, opps)) - 1][preflopIndex(hole)] / 1000;

  // Outs: unseen cards that put you in front once they land (all hands are known, as at an all-in).
  //  One card to come (turn): an out makes you win outright on the river.
  //  Two to come (flop): an out puts you ahead after the turn, meaning you win most of the rivers after it.
  // Rule of 2 and 4: each out is worth about 2% per card to come (so x4 on the flop, x2 on the turn).
  function countOuts(hero, others, board) {
    const rest = remainingDeck(hero.concat(board, ...others));
    const shareAt = full => shareOf(evalHand(hero, full), others.map(o => evalHand(o, full)));
    let outs = 0;
    for (const c of rest) {
      const b = board.concat([c]);
      if (b.length === 5) { if (shareAt(b) === 1) outs++; continue; }
      if (b.length !== 4) return 0; // only defined on the flop or the turn
      let won = 0, n = 0;
      for (const r of rest) { if (r !== c) { won += shareAt(b.concat([r])); n++; } }
      if (won / n > 0.5) outs++;
    }
    return outs;
  }

  const API = { makeRng, rand, setSeed, getSeed, randn, lnGamma, ibeta, betaQuantile, randGamma, randBeta, allFoldInterval, RK, SUIT_CH, CAT_NAMES, cardStr, newDeck, shuffle, score5, eval7, eval7slow, evalN,
    evalOmaha, evalHand, categoryOf, equityVsRandom, equityVsHand, equityVsHands, allFoldChance,
    potOdds, breakEvenFold, potLimitMaxTo, betEV, countOuts, remainingDeck, drawK,
    bayes, effSize, putEV, gradeChoice, skillDelta, preflopIndex, preflopEq,
    hash32, claimPosterior, bountyTier, brier, twoPropZ, chiSq, gammaP, chiSqP, sideBetEV, insurancePrice, luckZ };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Engine = API;
})(typeof window !== 'undefined' ? window : globalThis);
