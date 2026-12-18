// TELLS: poker vs bots with personalities. Hold'em or Pot-Limit Omaha, full table (you + 4 bots) or heads-up.
// Stacks carry over between hands (a wallet), every hand is saved to a history. Every decision is graded
// by one EV analysis against the bots' real rules (the spot model): the button you pressed glows green /
// yellow / red, a skill score moves, and bots trash-talk you when the math backs it. Folded cards flip up
// after each hand, and all-ins get a bad-beat / suckout / outs tag.
(function (root) {
  'use strict';

  const E = (typeof Engine !== 'undefined') ? Engine : require('./engine.js');
  const SB = 1, BB = 2, START = 200; // chips; 200 chips = 100bb, also the buy-in
  const STREETS = ['Preflop', 'Flop', 'Turn', 'River'];
  const HIST_MAX = 300;

  // ---------- the bots: generated personalities ----------
  // Every bot comes from one of four archetypes (kept internal: the player never sees the label). A new table
  // samples each bot's hidden traits from its archetype's distribution, so no two tables play quite alike:
  //  loose   how many hands it plays          aggro  how often it bets and raises     bluffy  how often it bluffs
  //  stub    resists changing its style       attent how fast it learns your habits   slop    decision noise
  //  tilt    how hard bad beats shake it      slow   how often it traps (slow-plays, check-raises)
  // The numbers the bot actually plays by (its "params") are worked out from the traits:
  //  base/sens/pre : equity it needs to continue = base + sens*potOdds (+pre preflop)
  //  valueBet/reraise : equity above which it bets / raises for value;  aggr : chance it fires with value
  //  open : preflop, when nobody has raised yet, the equity above which it opens with a raise instead of limping
  //  bluff : chance it bets with anything;  size : bet size as a fraction of the pot;  s : how soft its cutoffs are
  const ARCH = {
    nit: { base: 0.30, sens: 0.55, pre: 0.05, valueBet: 0.64, reraise: 0.78, open: 0.42, aggr: 0.50, bluff: 0.03, size: 0.6,
      t: { loose: 0.20, aggro: 0.35, bluffy: 0.10, stub: 0.60, attent: 0.40, slop: 0.30, tilt: 0.30, slow: 0.15 } },
    maniac: { base: 0.24, sens: 0.50, pre: 0.07, valueBet: 0.58, reraise: 0.76, open: 0.37, aggr: 0.80, bluff: 0.24, size: 0.7,
      t: { loose: 0.80, aggro: 0.85, bluffy: 0.80, stub: 0.40, attent: 0.45, slop: 0.60, tilt: 0.70, slow: 0.05 } },
    station: { base: 0.17, sens: 0.22, pre: 0.10, valueBet: 0.62, reraise: 0.80, open: 0.52, aggr: 0.35, bluff: 0.02, size: 0.5,
      t: { loose: 0.75, aggro: 0.20, bluffy: 0.08, stub: 0.60, attent: 0.40, slop: 0.55, tilt: 0.40, slow: 0.10 } },
    regular: { base: 0.26, sens: 0.48, pre: 0.07, valueBet: 0.56, reraise: 0.74, open: 0.42, aggr: 0.65, bluff: 0.14, size: 0.7,
      t: { loose: 0.45, aggro: 0.60, bluffy: 0.40, stub: 0.30, attent: 0.75, slop: 0.20, tilt: 0.25, slow: 0.25 } },
  };
  const ARCHS = ['nit', 'maniac', 'station', 'regular'];
  const TRAITS = ['loose', 'aggro', 'bluffy', 'stub', 'attent', 'slop', 'tilt', 'slow'];
  const NAMES = ['Walt', 'Rico', 'Barb', 'Dr. Chen', 'Mona', 'Gus', 'Ines', 'Theo', 'Pearl', 'Dex', 'Lou', 'Vera', 'Sal', 'Nadia',
    'Ike', 'Rosa', 'Hank', 'June', 'Otto', 'Lena', 'Abe', 'Cleo', 'Mack', 'Tess', 'Raj', 'Bea', 'Fitz', 'Olga', 'Duke', 'Kit',
    'Mo', 'Ada', 'Boris', 'Lulu', 'Cy', 'Greta', 'Vince', 'Dot', 'Ezra', 'Fay'];
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  // ---------- the Stakes Ladder: five rungs, each a different strength of table ----------
  // Every rung uses the same bots and the same rules; what changes is a handful of numbers:
  //  buy   buy-in in bankroll dollars (100bb), so 1bb = buy / 100
  //  pool  the four archetypes seated there      peeks  peeks per session at folded hands (see peek)
  //  hud   the live math (coach line + glow while the hand runs): 'free', 'buy' (0.5bb a hand) or 'post' (after the hand)
  //  a     blend toward the balanced baseline (the Shark's frequencies): probs = (1 - a) x archetype + a x balanced
  //  fish  blend toward a passive "fish" baseline instead (loose calls, few raises, almost no bluffs): easier to beat
  //  slop  multiplies its decision noise s (bigger = sloppier)    counter  how hard it best-responds to your habits
  // The Card Room is the old game exactly (a 0, fish 0, slop 1, counter 1): the bots players already found hard.
  // Example: at the Casino (a = 0.35) a bot whose archetype calls a river bet 80% of the time while the balanced
  // baseline calls 50% calls 0.65 x 80% + 0.35 x 50% = 69.5%.
  const RUNGS = [
    { k: 'basement', name: 'Basement', buy: 20, pool: ['station', 'station', 'nit', 'maniac'], peeks: 5, hud: 'free', a: 0, fish: 0.35, slop: 1.5, counter: 0.3 },
    { k: 'dorm', name: 'Dorm', buy: 30, pool: ['station', 'nit', 'maniac', 'regular'], peeks: 4, hud: 'free', a: 0, fish: 0.18, slop: 1.25, counter: 0.6 },
    { k: 'cardroom', name: 'Card Room', buy: 50, pool: ['nit', 'maniac', 'station', 'regular'], peeks: 3, hud: 'buy', a: 0, fish: 0, slop: 1, counter: 1 },
    { k: 'casino', name: 'Casino', buy: 75, pool: ['regular', 'maniac', 'nit', 'regular'], peeks: 2, hud: 'buy', a: 0.35, fish: 0, slop: 0.75, counter: 1.4 },
    { k: 'high', name: 'High Roller', buy: 120, pool: ['regular', 'regular', 'maniac', 'regular'], peeks: 1, hud: 'post', a: 0.65, fish: 0, slop: 0.5, counter: 1.8 },
  ];
  const CARD_ROOM = 2;
  let rungOverride = null; // tests and benchmarks pick a rung directly
  const rungIdx = () => rungOverride != null ? rungOverride : (W && W.ladder && Number.isInteger(W.ladder.rung) ? W.ladder.rung : 0);
  const RUNG = () => RUNGS[rungIdx()];
  // The daily case is the same for everyone, so its suspect always plays at Card Room strength. Promoted nemesis bots
  // (see nemesis) play one notch sharper than the rung they sit at.
  const rungFor = b => (b && DAILY_BOT && b === DAILY_BOT) ? RUNGS[CARD_ROOM] : RUNG();
  // Your bankroll lives in dollars, so the rungs can have different stakes: a hand won at rung r adds bb x buy_r / 100.
  // Move up (your choice, from the ladder screen) once the bankroll is 25 buy-ins of the NEXT rung; drop down
  // (automatically) when it falls under 15 buy-ins of the current one. The Basement never drops you.
  // Example: Dorm buy-in $30, Card Room $50. At the Dorm you can move up at 25 x $50 = $1,250; you drop back to the
  // Basement under 15 x $30 = $450.
  const UP_BUYINS = 25, DOWN_BUYINS = 15, START_BANK = 500;
  const bbValue = r => RUNGS[r].buy / 100;
  const upAt = r => r + 1 < RUNGS.length ? UP_BUYINS * RUNGS[r + 1].buy : null;
  const downAt = r => r > 0 ? DOWN_BUYINS * RUNGS[r].buy : null;
  // A fresh ladder. An existing player (save v4 or older) gets a bankroll from their net result as if it had been won
  // at Card Room stakes ($0.50 a bb, the strength the old bots played at), then starts on the highest rung it covers.
  // Example: +3,000bb net -> $500 + 3,000 x $0.50 = $2,000 -> 25 Casino buy-ins are $1,875, so the Casino.
  function freshLadder(netBB) {
    const bank = START_BANK + Math.max(0, netBB || 0) * bbValue(CARD_ROOM);
    let rung = 0;
    for (let r = 1; r < RUNGS.length; r++) if (bank >= UP_BUYINS * RUNGS[r].buy) rung = r;
    return { rung, bank, peak: bank, busts: 0, res: RUNGS.map(() => [0, 0, 0]), moves: [], peeksUsed: 0, peekSession: 0 };
  }
  function validLadder(l) {
    return isObj(l) && Number.isInteger(l.rung) && l.rung >= 0 && l.rung < RUNGS.length && Number.isFinite(l.bank) && Array.isArray(l.res) &&
      l.res.length === RUNGS.length && l.res.every(x => Array.isArray(x) && x.length === 3 && x.every(Number.isFinite));
  }
  // Bankroll bookkeeping for one hand (or a bounty / a bought peek of math): chips x the rung's dollars per bb.
  // The daily case and the tutorial are side games: they don't touch the bankroll.
  const ladderMode = () => G && G.mode !== 'daily' && G.mode !== 'tutor' && rungOverride == null;
  function bankAdd(chips, record) {
    if (!W.ladder || rungOverride != null || (G && !ladderMode())) return; // forced rungs (tests, benchmarks) and side games leave it alone
    const r = W.ladder.rung, bb = chips / BB;
    W.ladder.bank += bb * bbValue(r);
    W.ladder.peak = Math.max(W.ladder.peak, W.ladder.bank);
    if (record) { const x = W.ladder.res[r]; x[0]++; x[1] += bb; x[2] += bb * bb; }
  }
  // After each hand: drop a rung if the bankroll is under 15 buy-ins; a bankroll that can't cover a Basement buy-in
  // is a bust, and you get a fresh $500 stake (counted).
  function ladderCheck() {
    const L0 = W.ladder, r = L0.rung;
    if (L0.bank < RUNGS[0].buy) { L0.busts++; L0.bank = START_BANK; L0.moves.push({ t: W.stats.hands, from: r, to: 0, why: 'bust' }); if (r !== 0) { L0.rung = 0; return 'bust'; } return 'restake'; }
    if (r > 0 && L0.bank < downAt(r)) { L0.rung = r - 1; L0.moves.push({ t: W.stats.hands, from: r, to: r - 1, why: 'down' }); return 'down'; }
    return null;
  }
  function moveRung(to) {
    const L0 = W.ladder, r = L0.rung;
    if (to === r || to < 0 || to >= RUNGS.length) return { ok: false, why: 'Already there.' };
    if (to > r + 1) return { ok: false, why: 'One rung at a time.' };
    if (to === r + 1 && L0.bank < upAt(r)) return { ok: false, why: `You need $${upAt(r).toLocaleString('en-US')} (25 buy-ins) to sit at the ${RUNGS[to].name}.` };
    L0.rung = to; L0.moves.push({ t: W.stats.hands, from: r, to, why: to > r ? 'up' : 'step down' });
    return { ok: true };
  }
  // Risk of ruin (the classic diffusion estimate): the chance a bankroll B ever hits zero for a player who wins w per hand
  // on average with variance v per hand:  RoR = exp(-2 w B / v).   Losing or break-even (w <= 0): ruin is certain.
  // Example: +5bb/100 (w = 0.05bb a hand), standard deviation 10bb a hand (v = 100), bankroll 2,500bb:
  // exp(-2 x 0.05 x 2,500 / 100) = exp(-2.5) = 8.2%.
  const RoR = (w, B, v) => w <= 0 ? 1 : v <= 0 ? 0 : Math.exp(-2 * w * B / v);
  const ROR_MIN = 200; // hands at this rung before the estimate means anything
  function rorRead(r) {
    r = r == null ? W.ladder.rung : r;
    const [n, s, s2] = W.ladder.res[r];
    if (n < ROR_MIN) return { n, enough: false };
    const w = s / n, v = Math.max(1e-9, (s2 - n * w * w) / (n - 1)), B = W.ladder.bank / bbValue(r);
    return { n, enough: true, w, sd: Math.sqrt(v), B, ror: RoR(w, B, v) };
  }


  // Blends: about 40% of bots get one twist that cuts against their type (a tight player who bluffs scary
  // rivers, a loose one who traps). These are what make a read worth having.
  const TWISTS = ['riverBluffer', 'trapper', 'sizeTell', 'scared'];
  function genBot(arch, r, seed, i, name) {
    const A = ARCH[arch], tr = {};
    for (const k of TRAITS) tr[k] = clamp(A.t[k] + 0.12 * E.randn(r), 0.02, 0.98);
    const bot = { id: seed.toString(36) + '-' + i, name, arch, tr, twist: null, riverBluff: 1, sizeTell: 0,
      look: genLook(r), mood: { drift: 0, tilt: 0 }, mem: { fold: [0, 0], sdBluff: [0, 0], aggr: [0, 0], pf: [0, 0] } };
    if (r() < 0.4) {
      bot.twist = TWISTS[Math.floor(r() * TWISTS.length)];
      if (bot.twist === 'riverBluffer') bot.riverBluff = 2.2 + r();
      if (bot.twist === 'trapper') tr.slow = clamp(tr.slow + 0.35, 0, 0.9);
      if (bot.twist === 'sizeTell') bot.sizeTell = 0.5;
      if (bot.twist === 'scared') tr.loose = clamp(tr.loose - 0.2, 0.02, 0.98);
    }
    bot.sizeSd = 0.06 + 0.12 * tr.slop;
    bot.p = botParams(bot);
    bot.sec = deriveSecrets(bot);
    return bot;
  }
  // The playing numbers from the traits: start at the archetype's numbers and move with how far each trait
  // landed from the archetype's average.
  function botParams(b) {
    const A = ARCH[b.arch], t = b.tr, d = k => t[k] - A.t[k];
    const p = {
      base: A.base - 0.15 * d('loose'), pre: A.pre - 0.15 * d('loose'), sens: Math.max(0.1, A.sens - 0.10 * d('loose')),
      valueBet: A.valueBet - 0.12 * d('aggro'), reraise: A.reraise - 0.10 * d('aggro'), open: A.open - 0.10 * d('aggro'),
      aggr: clamp(A.aggr + 0.5 * d('aggro'), 0.1, 0.95), bluff: clamp(A.bluff + 0.30 * d('bluffy'), 0.005, 0.5),
      size: clamp(A.size + 0.3 * d('aggro'), 0.35, 1.2), s: 0.012 + 0.05 * t.slop,
    };
    // a clone copies your bet size and how often you fold to bets: 0.3 more (or less) equity needed per 100% of fold rate
    // above (or below) the average 45%. Example: you fold 60% -> base + 0.3 x 0.15 = +0.045.
    if (isObj(b.clone)) { if (Number.isFinite(b.clone.size)) p.size = clamp(b.clone.size, 0.35, 1.2); if (Number.isFinite(b.clone.ftb)) p.base += 0.3 * (b.clone.ftb - 0.45); }
    return p;
  }

  const doc = (typeof document !== 'undefined') ? document : null;
  const $ = id => doc.getElementById(id);
  let SANDBOX = false; // true while the Film Room plays a practice hand in the background: nothing gets saved
  const store = {
    get: (k, dflt) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? dflt : v; } catch (e) { return dflt; } },
    set: (k, v) => { if (SANDBOX) return; try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: keep playing */ } },
    del: k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const isPair = a => Array.isArray(a) && a.length === 2 && a.every(x => Number.isFinite(x) && x >= 0);

  // ---------- saved data (save version 2) ----------
  // Version 1 had four fixed bots (walt, rico, barb, chen). Version 2 has a generated table. Migrating keeps your
  // chips, skill, stats and history; the old bots leave (with their chips, so the books still balance).
  // Version 3 (Phase D) adds the luck meter, best scores, leak tracking, the leak challenge, past sessions and the
  // Shark unlock to the wallet. The table format did not change (TABLE_V stays 2).
  // Save version 4 adds bounties to the wallet (chips won or staked on accusations; see accuse()).
  // Table version 3 adds each bot's secrets (derived from its id, so an old table upgrades to the same secrets).
  // Save version 5 adds the Stakes Ladder (W.ladder: rung, bankroll, results per rung) and your own playing stats (W.me).
  const SAVE_V = 6, TABLE_V = 3; // v6 (tilt-tower run): W.tilt, your own tilt detector
  // The table: the seed and the four generated bots (with their mood and their memory of you).
  let TBL = store.get('tells_table', null), BOTS;
  function validTable(t) {
    return isObj(t) && (t.v === TABLE_V || t.v === 2) && Number.isFinite(t.seed) && Array.isArray(t.bots) && t.bots.length === 4 &&
      t.bots.every(b => isObj(b) && typeof b.id === 'string' && typeof b.name === 'string' && !!ARCH[b.arch] && isObj(b.tr) &&
        TRAITS.every(k => Number.isFinite(b.tr[k])) && isObj(b.look) && isObj(b.mood) && isObj(b.mem) &&
        ['fold', 'sdBluff', 'aggr'].every(k => isPair(b.mem[k])));
  }
  const saveTable = () => store.set('tells_table', TBL);

  // Reads on each bot (Beta posteriors), keyed by bot id.
  //  fold: folds vs continues facing your bet   bet: bets vs checks with the option   vpip/pfr: played / raised preflop
  //  sd: river bets that turned out to be bluffs vs value, seen at showdown
  let D = store.get('tells_dossier2', {});
  if (!isObj(D)) D = {};
  const save = () => store.set('tells_dossier2', D);
  const DOS_KEYS = ['fold', 'bet', 'vpip', 'pfr', 'sd'];
  const blankDossier = () => ({ hands: 0, profit: 0, fold: [0, 0], bet: [0, 0], vpip: [0, 0], pfr: [0, 0], sd: [0, 0], badges: [] });
  function dos(id) {
    const d = D[id];
    if (!isObj(d) || !DOS_KEYS.every(k => isPair(d[k])) || !Number.isFinite(d.hands)) {
      const fresh = blankDossier();
      if (isObj(d)) { for (const k of DOS_KEYS) if (isPair(d[k])) fresh[k] = d[k]; if (Number.isFinite(d.hands)) fresh.hands = d.hands; }
      D[id] = fresh;
    }
    if (!Array.isArray(D[id].badges)) D[id].badges = [];
    if (!Number.isFinite(D[id].profit)) D[id].profit = 0;
    return D[id];
  }

  // The wallet: everyone's chips carry from hand to hand. `buyins` is how much each player has put in
  // from outside (100bb to start, +100bb per rebuy), so a player's real result = stack - buyins.
  const v3Defaults = () => ({ luck: { sum: 0, var: 0, n: 0 }, best: { skill: 1000, session: 0 }, leaks: {}, challenge: null, sessions: [], sharkUnlocked: false, lastLeakCard: 0,
    // v4: bounty = net chips the house paid you for accusations (negative = stakes lost); pendBounty = settles next deal
    bounty: 0, pendBounty: 0,
    // v4: your reads ("call your shot"): resolved reads, right ones, Brier sum, per bot and per confidence
    reads: { n: 0, right: 0, brier: 0, bots: {}, lean: [0, 0], sure: [0, 0] } });
  const blankStats = () => ({ hands: 0, nlh: 0, plo: 0, decisions: 0, good: 0, bad: 0, biggest: 0, rebuys: 0 });
  // v5: your own playing stats, [hits, misses] each (size = [sum of bet sizes as a share of the pot, bets]). Your clone is fitted from these.
  const ME_KEYS = ['vpip', 'pfr', 'aggr', 'ftb', 'bluff', 'size'];
  const blankMe = () => ({ hands: 0, vpip: [0, 0], pfr: [0, 0], aggr: [0, 0], ftb: [0, 0], bluff: [0, 0], size: [0, 0] });
  const validMe = m => isObj(m) && Number.isFinite(m.hands) && ME_KEYS.every(k => isPair(m[k]));
  function freshWallet() {
    // skill: separate from chips. Starts at 1000 and moves 10 points per big blind of EV gained or lost.
    // gone: net chips (stack - buy-ins) that left with bots who stood up, so stacks + gone = buy-ins + bounty always holds.
    return Object.assign({ v: SAVE_V, skill: 1000, stacks: { you: START }, buyins: { you: START }, gone: 0, stats: blankStats(), ladder: freshLadder(0), me: blankMe(), tilt: blankTilt() }, v3Defaults());
  }
  let W = store.get('tells_wallet', null);
  function migrateWallet() {
    if (!isObj(W) || !isObj(W.stacks) || !isObj(W.buyins) || !Number.isFinite(W.stacks.you) || !Number.isFinite(W.buyins.you)) { W = freshWallet(); return; }
    if (!Number.isFinite(W.gone)) W.gone = 0;
    for (const id of Object.keys(W.stacks)) if (!Number.isFinite(W.stacks[id]) || !Number.isFinite(W.buyins[id])) { delete W.stacks[id]; delete W.buyins[id]; }
    for (const id of Object.keys(W.buyins)) if (!(id in W.stacks)) delete W.buyins[id];
    if (!(W.v >= 2)) for (const id of Object.keys(W.stacks)) if (id !== 'you') leave(id); // v1: the old fixed bots leave
    const dv = v3Defaults();
    if (!isObj(W.luck) || !['sum', 'var', 'n'].every(k => Number.isFinite(W.luck[k]))) W.luck = dv.luck;
    if (!isObj(W.best) || !Number.isFinite(W.best.skill) || !Number.isFinite(W.best.session)) W.best = { skill: Number.isFinite(W.skill) ? W.skill : 1000, session: 0 };
    if (!isObj(W.leaks)) W.leaks = {};
    for (const k of Object.keys(W.leaks)) { const l = W.leaks[k]; if (!isObj(l) || !['n', 'bad', 'lost'].every(f => Number.isFinite(l[f]))) delete W.leaks[k]; }
    if (W.challenge != null && !(isObj(W.challenge) && typeof W.challenge.type === 'string' && isPair(W.challenge.before) && isPair(W.challenge.after))) W.challenge = null;
    if (W.challenge === undefined) W.challenge = null;
    if (!Array.isArray(W.sessions)) W.sessions = [];
    W.sessions = W.sessions.filter(s => isObj(s) && Number.isFinite(s.skillEnd) && Number.isFinite(s.hands)).slice(-30);
    W.sharkUnlocked = W.sharkUnlocked === true;
    if (!Number.isFinite(W.lastLeakCard)) W.lastLeakCard = 0;
    if (!Number.isFinite(W.bounty)) W.bounty = 0;          // v3 -> v4: no bounties yet
    if (!Number.isFinite(W.pendBounty)) W.pendBounty = 0;
    { const r = W.reads; if (!isObj(r) || !['n', 'right', 'brier'].every(k => Number.isFinite(r[k])) || !isObj(r.bots) || !isPair(r.lean) || !isPair(r.sure)) W.reads = v3Defaults().reads; }
    if (!validLadder(W.ladder)) W.ladder = freshLadder((W.stacks.you - W.buyins.you) / BB); // v4 -> v5: start on the rung your bankroll covers
    if (!Number.isFinite(W.ladder.peak)) W.ladder.peak = W.ladder.bank;
    if (!Number.isFinite(W.ladder.busts)) W.ladder.busts = 0;
    if (!Array.isArray(W.ladder.moves)) W.ladder.moves = [];
    if (!Number.isFinite(W.ladder.peeksUsed)) W.ladder.peeksUsed = 0;
    if (!validMe(W.me)) W.me = blankMe(); // v5: your own playing stats (for your clone)
    if (!validTilt(W.tilt)) W.tilt = blankTilt(); // v5 -> v6: the tilt detector starts empty (nothing else changes)
    W.v = SAVE_V;
    // If the books still don't balance (hand-edited or damaged save), the gap is booked as chips that left.
    // The books: stacks + gone = buy-ins + bounty.
    W.gone = Object.values(W.buyins).reduce((a, b) => a + b, 0) + W.bounty - Object.values(W.stacks).reduce((a, b) => a + b, 0);
    if (!Number.isFinite(W.skill)) W.skill = 1000;
    const st = blankStats();
    if (isObj(W.stats)) for (const k of Object.keys(st)) if (Number.isFinite(W.stats[k])) st[k] = W.stats[k];
    W.stats = st;
  }
  // A bot stands up: its chips leave the table, and its net result is booked in `gone`.
  function leave(id) {
    if (!(id in W.stacks)) return;
    W.gone = (W.gone || 0) + (W.stacks[id] - W.buyins[id]);
    delete W.stacks[id]; delete W.buyins[id];
  }
  migrateWallet();
  const saveWallet = () => store.set('tells_wallet', W);

  // A new table: a fresh seed, four new bots with 100bb each. You keep your chips, skill and history.
  // The old bots leave with their chips (their stack and buy-ins both go), so chips in = chips out still holds.
  let rivalsOn = true; // benchmarks switch seat changes off so every agent meets the same bots
  function newTable(seed, starter) {
    const given = (seed >>> 0) > 0;
    seed = (seed >>> 0) || ((Date.now() ^ Math.floor(E.rand() * 4294967296)) >>> 0) || 1;
    const r = E.makeRng(seed);
    const archs = E.shuffle(RUNG().pool.slice(), r), names = E.shuffle(NAMES.slice(), r).slice(0, 4); // the rung decides who sits down
    const oldBots = TBL && Array.isArray(TBL.bots) && BOTS === TBL.bots ? TBL.bots.slice() : [];
    TBL = { v: TABLE_V, seed, bots: archs.map((a, i) => genBot(a, r, seed, i, names[i])) };
    BOTS = TBL.bots;
    for (const id of Object.keys(W.stacks)) if (id !== 'you' && id !== 'shark' && id.indexOf('daily-') !== 0) leave(id);
    // the old bots stand up: rivals (a history against you) go to the roster with their case file; the rest are gone
    for (const ob of oldBots) bench(ob);
    BOTS.forEach(b => { W.stacks[b.id] = START; W.buyins[b.id] = START; delete D[b.id]; });
    if (starter) makeStarter(BOTS); // a brand-new player's first table has one easy read (see makeStarter)
    // rivals waiting at this rung take up to two seats (not on seeded tables: tests and benchmarks need the same bots)
    if (rivalsOn && !given) dueRivals().slice(0, 2).forEach((id, j) => seatRival(id, 3 - j));
    saveTable(); saveWallet(); save(); saveCases(); saveRoster();
  }
  // A fresh bot for one seat (a promoted or departed bot's replacement): the rung's pool, a name nobody at the table has.
  function freshBot(i) {
    const seed = ((Date.now() ^ Math.floor(E.rand() * 4294967296)) >>> 0) || 7, r = E.makeRng(seed), pool = RUNG().pool;
    const used = new Set(BOTS.map(b => b.name).concat(Object.keys(ROSTER.riv).map(id => ROSTER.riv[id].name)));
    const free = NAMES.filter(x => !used.has(x)), name = free.length ? free[Math.floor(r() * free.length)] : NAMES[Math.floor(r() * NAMES.length)];
    return genBot(pool[Math.floor(r() * pool.length)], r, seed, i, name);
  }
  function replaceSeat(i, nb) {
    const old = BOTS[i];
    if (old) { leave(old.id); bench(old); }
    BOTS[i] = TBL.bots[i] = nb;
    W.stacks[nb.id] = START; W.buyins[nb.id] = START; delete D[nb.id];
    saveTable(); saveWallet(); save(); saveCases(); saveRoster();
  }
  function loadTable() {
    if (!validTable(TBL)) return newTable(undefined, !TBL && W.stats.hands === 0); // first ever table: with a starter bot
    BOTS = TBL.bots;
    BOTS.forEach(b => {
      if (!Number.isFinite(b.riverBluff)) b.riverBluff = 1;
      if (!Number.isFinite(b.sizeTell)) b.sizeTell = 0;
      if (!Number.isFinite(b.sizeSd)) b.sizeSd = 0.1;
      if (!Number.isFinite(b.mood.drift)) b.mood.drift = 0;
      if (!Number.isFinite(b.mood.tilt)) b.mood.tilt = 0;
      if (!Number.isFinite(b.mood.since)) b.mood.since = 99;
      if (!isPair(b.mem.pf)) b.mem.pf = [0, 0]; // v5: how often you fold to a raise before the flop
      if (!validSecrets(b.sec)) b.sec = deriveSecrets(b); // v2 tables: secrets appear, same every time
      b.p = botParams(b);
      if (!Number.isFinite(W.stacks[b.id])) { W.stacks[b.id] = START; W.buyins[b.id] = START; }
    });
    TBL.v = TABLE_V;
    // chips from bots no longer seated leave with them
    for (const id of Object.keys(W.stacks)) if (id !== 'you' && id !== 'shark' && id.indexOf('daily-') !== 0 && !BOTS.some(b => b.id === id)) leave(id);
  }

  // Hand history, newest first, capped at HIST_MAX hands. Anything malformed is dropped rather than crashing.
  let H = store.get('tells_hist', []);
  if (!Array.isArray(H)) H = [];
  H = H.filter(h => isObj(h) && Array.isArray(h.dec) && Array.isArray(h.log) && Array.isArray(h.shown) && typeof h.msg === 'string');
  const saveHist = () => store.set('tells_hist', H);

  // `hud` is the master switch for the math pop-ups. verdict/review ("coach mode") grade you AFTER you act:
  // off by default, because most players skip them. pot/eq/be are the old live hints ("training wheels").
  // talk/muck/tags are the table features (trash talk, mucked cards, all-in tags): on by default and not
  // part of the HUD, since they are just the game talking. Saved prefs win, so returning players keep theirs.
  // glow (button flashes green / yellow / red after you act) is the main feedback channel: on by default.
  // sound: soft WebAudio cues (rising tick = good, low thud = mistake). stay: how long feedback stays on screen:
  // 'short' (3s), 'act' (until your next action / the next deal, the default) or 'dismiss' (until you close it).
  // talkSeen counts trash-talk lines shown: the first 10 open with their "why" already showing.
  const PREFS = ['hud', 'verdict', 'review', 'read', 'pot', 'eq', 'be', 'auto', 'talk', 'muck', 'tags', 'glow', 'sound'];
  const P = { hud: true, verdict: false, review: false, read: true, pot: false, eq: false, be: false, auto: false,
    talk: true, muck: true, tags: true, glow: true, sound: true, stay: 'act', talkSeen: 0 };
  (function loadPrefs() {
    const saved = store.get('tells_prefs2', {});
    if (!saved || typeof saved !== 'object') return;
    for (const k of PREFS) if (typeof saved[k] === 'boolean') P[k] = saved[k];
    if (['short', 'act', 'dismiss'].indexOf(saved.stay) >= 0) P.stay = saved.stay;
    if (Number.isFinite(saved.talkSeen)) P.talkSeen = saved.talkSeen;
  })();
  const savePrefs = () => store.set('tells_prefs2', P);
  const shown = k => P.hud && P[k];
  const SHORT_MS = 3000, TALK_MIN_MS = 8000, GLOW_MS = 1600;

  // ---------- sound cues (WebAudio, no files) ----------
  let AC = null;
  function cue(kind) {
    if (!P.sound || !doc || typeof window === 'undefined') return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      AC = AC || new Ctx();
      const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
      o.connect(g); g.connect(AC.destination);
      if (kind === 'good') { // soft rising tick
        o.type = 'sine'; o.frequency.setValueAtTime(660, t); o.frequency.exponentialRampToValueAtTime(1180, t + 0.09);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.start(t); o.stop(t + 0.18);
      } else { // low thud
        o.type = 'sine'; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.18);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
        o.start(t); o.stop(t + 0.28);
      }
    } catch (e) { /* audio blocked: stay silent */ }
  }

  // ---------- feedback that stays: the coach strip, the trash-talk bubble and the table-talk feed ----------
  // coach: what the strip above the buttons shows. {kind:'dec', d} after each decision, {kind:'recap'} at hand end.
  let coach = null;
  // bub: the trash-talk bubble on screen (kept outside the hand, so it can outlive the deal by a few seconds).
  let bub = null;
  // feed: the last 6 lines of table talk, newest first.
  let feed = [];
  function stayTimer(obj, ms, after) {
    if (!doc) return;
    setTimeout(() => { if (!obj.gone) { obj.gone = true; if (after) after(); render(); } }, ms);
  }

  // mode: 'table' (you + every bot) or a bot index for heads-up. game: 'nlh' (No-Limit Hold'em) or 'plo'.
  let mode = store.get('tells_mode', 'table');
  if (mode !== 'table' && mode !== 'daily' && !(Number.isInteger(mode) && mode >= 0 && mode <= 4)) mode = 'table';
  let game = store.get('tells_game', 'nlh') === 'plo' ? 'plo' : 'nlh';
  // -1 = you, always seat 0. Seat index 4 is the Shark, once he is unlocked.
  // Seat index 5 is today's daily-case suspect.
  const seatsFor = m => m === 'table' || m === 'tower' ? (sharkOpen() ? [-1, 0, 1, 2, 3, 4] : [-1, 0, 1, 2, 3]) : m === 'daily' ? [-1, 5] : m === 'tutor' ? [-1, 6] : [-1, m === 4 && !sharkOpen() ? 0 : m];

  let G = null, botIters = 500, heroIters = 1500;
  let grading = true;
  let headless = false; // benchmarks: skip all drawing
  let memoryOn = true; // benchmarks switch it off for a control group

  const fmt = n => { const v = n / BB; return (Number.isInteger(v) ? v : v.toFixed(1)) + 'bb'; };
  const bbn = n => { const v = n / BB; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
  const pct = x => (x * 100).toFixed(0) + '%';
  const signed = x => (x > 0 ? '+' : '') + (Number.isInteger(x) ? x : x.toFixed(1));
  const sum = a => a.reduce((x, y) => x + y, 0);
  const L = t => { G.log.push(t); };

  const plo = () => G.game === 'plo';
  const botOf = p => botAt(G.seats[p]);
  const nameOf = p => p === 0 ? 'You' : botOf(p).name;
  const verbS = p => p === 0 ? '' : 's';
  const live = p => !G.folded[p];
  const canAct = p => !G.folded[p] && G.stacks[p] > 0;
  const liveCount = () => G.folded.filter(f => !f).length;
  const liveBots = () => { const r = []; for (let p = 1; p < G.n; p++) if (live(p)) r.push(p); return r; };
  const next = p => (p + 1) % G.n;
  // PLO hands are slower to score (60 five-card hands instead of 21), so simulate fewer deals.
  const iters = n => Math.max(30, Math.round(n * (plo() ? 0.4 : 1)));

  // ---------- Bayesian read on a bot ----------
  // arr = [hits, misses]. Posterior is Beta(1+hits, 1+misses). The 90% range is exact: the 5th and 95th
  // percentiles of that Beta (engine.js betaQuantile, from the regularized incomplete beta function).
  const betaCache = {};
  function betaStat(arr) {
    // counts fade (decayEvidence), so they are fractional: round to 0.1 so the exact-quantile cache stays small
    const r1 = x => Math.round(x * 10) / 10, a = r1(arr[0]) + 1, b = r1(arr[1]) + 1, n = Math.round(arr[0] + arr[1]), key = a + ',' + b;
    if (!betaCache[key]) betaCache[key] = { mean: a / (a + b), lo: E.betaQuantile(0.05, a, b), hi: E.betaQuantile(0.95, a, b) };
    const c = betaCache[key];
    return { mean: c.mean, lo: c.lo, hi: c.hi, n, a, b };
  }
  const conf = n => n < 6 ? 'low' : n < 20 ? 'medium' : 'high';

  // Fold read for everyone still in against you. With several players, a bluff needs ALL of them to fold, so
  // we multiply. One player: the exact Beta range. Several: 2000 random draws from each posterior, multiplied,
  // 5th-95th percentile (engine.js allFoldInterval). pProfit = chance the all-fold rate beats `be`.
  const foldCache = { key: '', r: null };
  function foldRead(bots, be) {
    const st = bots.map(p => betaStat(dos(botOf(p).id).fold));
    const key = st.map(s => s.a + ',' + s.b).join('|') + '@' + (be || 0).toFixed(4);
    if (foldCache.key !== key) {
      foldCache.key = key;
      foldCache.r = st.length === 1 ? { mean: st[0].mean, lo: st[0].lo, hi: st[0].hi, pProfit: 1 - E.ibeta(be || 0, st[0].a, st[0].b) }
        : E.allFoldInterval(st.map(s => [s.a, s.b]), be || 0, 2000);
    }
    const r = foldCache.r;
    return {
      mean: r.mean, lo: r.lo, hi: r.hi, pProfit: r.pProfit,
      n: st.length ? Math.min(...st.map(s => s.n)) : 0,
      who: bots.length === 1 ? botOf(bots[0]).name : `all ${bots.length} of them`,
    };
  }

  // ---------- hand lifecycle ----------
  let handId = 0;

  function blankHand(seats, button) {
    const n = seats.length, fill = v => Array(n).fill(v);
    return {
      hid: ++handId, game, mode, seats, n, button, ids: seats.map(s => s < 0 ? 'you' : botAt(s).id),
      deck: [], hole: fill(null).map(() => []), board: [],
      stacks: fill(0), start: fill(0), roundBet: fill(0), committed: fill(0), folded: fill(false), acted: fill(false),
      lastAct: fill(''), lastKind: fill(''), reveal: fill(false), newReads: fill(0), won: fill(0),
      pot: 0, pots: [], total: 0, street: 0, turn: -1, maxBet: 0, lastRaise: BB, raises: 0, aggressor: null,
      over: false, idle: false, runout: false, ff: false, msg: '', log: [], botPending: false, raiseTo: null,
      eqKey: null, eq: 0, allInEq: null, result: null, autoQueued: false, decisions: [],
      // acts: every bot action with what it faced (the spot model reads it for Bayes). sm: the spot model.
      // eff: each bot's effective playing numbers for this hand (traits + mood + memory), fixed when the hand is dealt
      eff: [],
      // board texture for this street, and the street each player last checked on (for check-raises)
      tex: { wet: 0, scare: false }, chk: fill(-1),
      acts: [], sm: null, glow: null, glowSnap: null, skillFlash: null,
      // table talk: the pending lines, mucked hands, the all-in tag
      betTalk: null, callTalk: null, talk: null,
      mucked: [], muckShow: false, foldAt: fill(0), outs: null, tag: null,
      // for the dossier: played (vpip) / raised (pfr) preflop, bet or raised the river
      vp: fill(false), pf: fill(false), found: [], rAgg: fill(false), pAgg: fill(false),
      // secrets: last preflop raiser, last flop bettor, the street each player last bet or raised on, and which bots
      // are in the 4 hands after a big loss (for the tilt habit)
      pfAgg: null, flopAgg: null, betSt: fill(-1), postLoss: fill(false), strC: null, think: null,
    };
  }

  function newHand() {
    // the last hand moved you down the ladder (or busted the bankroll): a new table at the new rung
    if (G && G.rungMove) { const mv = G.rungMove; G.rungMove = null; if (mv !== 'restake') { newTable(); G = null; } }
    // a promoted (or crushed) bot leaves its seat to someone new; a rival waiting at this rung may sit down
    // the tower: a new floor (a fresh table at its rung), a rage-quitter's empty chair, a side bet nobody answered
    if (mode === 'tower' && TW.run && G) {
      if (G.house && !G.house.answered && G.house.k === 'gut') houseAnswer(false);
      if (G.quitSeat != null) { const s = G.quitSeat; G.quitSeat = null; if (s >= 0 && s < 4) replaceSeat(s, freshBot(s)); }
      if (G.towerMove != null) { const f = G.towerMove; G.towerMove = null; towerFloor(f); }
    }
    if (G && G.benchNext != null && rivalsOn && mode !== 'tower') { const sIdx = G.seats[G.benchNext]; G.benchNext = null; if (sIdx >= 0 && sIdx < 4) replaceSeat(sIdx, freshBot(sIdx)); }
    if (rivalsOn && mode !== 'tower') rivalsReturn();
    if (G && G.cloneNext) { const cb = G.cloneNext; G.cloneNext = null; if (!BOTS.some(b => b.id === cb.id)) { replaceSeat(3, cb); G = null; } }
    // a closed daily case: back to the full table (replays start from the case file)
    if (mode === 'daily' && ensureDaily().done) { mode = 'table'; store.set('tells_mode', 'table'); }
    const seats = seatsFor(mode), n = seats.length;
    let button = G && G.mode === mode && !G.idle ? (G.button + 1) % n : (G && G.mode === mode ? G.button : n - 1);
    if (mode === 'daily') button = DAILY.hands % 2; // the same seat order for everyone on hand #n
    if (mode === 'tutor' && TUT) button = TUT_HANDS[TUT.step - 1].button;
    const g = blankHand(seats, button);
    G = g;
    g.eff = seats.map(s => s < 0 ? null : botEff(botAt(s)));
    g.postLoss = seats.map(s => s >= 0 && n >= 4 && !!botAt(s).sec && botAt(s).mood.since <= 3);
    g.taunts = []; g.heroMs = []; g.thought = {}; g.minClick = [];
    if (mode === 'tower') towerBeforeHand(g);
    g.ids.forEach(id => { if (!Number.isFinite(W.stacks[id])) { W.stacks[id] = START; W.buyins[id] = START; } });
    hideVerdict();
    // Dealing is an action: the hand recap goes (unless you keep feedback until you dismiss it). A trash-talk line
    // stays at least 8 seconds, so a quick deal doesn't wipe it before you've read it.
    if (coach && coach.kind === 'recap' && P.stay !== 'dismiss') coach = null;
    if (bub && !bub.gone && P.stay === 'act') {
      const left = TALK_MIN_MS - (Date.now() - bub.t0);
      if (left <= 0) bub.gone = true; else stayTimer(bub, left);
    }

    settlePending(); // a bounty or stake from an accusation made during the last hand
    // Out of chips: nothing to deal until you rebuy.
    if (W.stacks.you <= 0) {
      g.idle = true; g.over = true; g.autoQueued = true;
      g.stacks = g.ids.map(id => W.stacks[id]);
      g.msg = mode === 'tower' ? 'Run over. Press X to climb again.' : "You're out of chips. Rebuy for 100bb to keep playing.";
      L(g.msg);
      render();
      return;
    }
    // A bot that went broke buys back in for 100bb.
    const rebought = [];
    for (let p = 1; p < n; p++) {
      const id = g.ids[p];
      if (W.stacks[id] <= 0) { W.stacks[id] += START; W.buyins[id] += START; rebought.push(p); }
    }
    g.stacks = g.ids.map(id => W.stacks[id]);
    g.start = g.stacks.slice();
    g.total = sum(g.stacks);

    g.deck = mode === 'daily' ? dailyDeck(DAILY.date, DAILY.hands) : mode === 'tutor' && TUT ? tutorDeck(TUT.step) : E.shuffle(E.newDeck());
    if (mode === 'daily' && DAILY.startNet == null) { DAILY.startNet = (W.stacks.you - W.buyins.you) / BB; saveDaily(); }
    const size = game === 'plo' ? 4 : 2;
    for (let k = 0; k < size; k++) for (let p = 0; p < n; p++) g.hole[p].push(g.deck.pop());

    L(`New hand of ${game === 'plo' ? 'Pot-Limit Omaha' : "Hold'em"}. ${nameOf(button)} ${button === 0 ? 'have' : 'has'} the button.`);
    for (const p of rebought) { g.lastAct[p] = 'Rebuy 100bb'; g.lastKind[p] = 'rebuy'; L(`${nameOf(p)} buys back in for 100bb.`); }
    // a rival who just sat down says hello, about a real pot between you
    for (let p = 1; p < n; p++) { const b = botOf(p); if (b && b.arrived) { delete b.arrived; const hi = rivalHello(b); if (hi) sayLine(p, hi.line, hi.why); } }
    // Heads-up, the button posts the small blind. Otherwise the blinds sit to the button's left.
    const sb = n === 2 ? button : next(button), bb = next(sb);
    pay(sb, SB); pay(bb, BB);
    g.lastAct[sb] = 'Small blind'; g.lastAct[bb] = 'Big blind'; g.lastKind[sb] = g.lastKind[bb] = 'blind';
    g.maxBet = BB;
    for (let p = 1; p < n; p++) dos(botOf(p).id).hands++;
    save();
    saveLive();
    g.turn = nextToAct(bb);
    render();
    maybeBot();
  }

  // Chips in front of you count as spent the moment they go in, so closing the tab mid-hand
  // can't undo a losing hand: it just forfeits what was already in the pot.
  function saveLive() {
    for (let p = 0; p < G.n; p++) W.stacks[G.ids[p]] = G.stacks[p];
    saveWallet();
  }

  function rebuy() {
    if (!G || !G.over || W.stacks.you > 0) return;
    W.stacks.you += START; W.buyins.you += START; W.stats.rebuys++;
    saveWallet();
    newHand();
  }

  function pay(p, amt) {
    amt = Math.max(0, Math.min(amt, G.stacks[p]));
    G.stacks[p] -= amt; G.roundBet[p] += amt; G.committed[p] += amt; G.pot += amt;
  }
  const minRaiseTo = () => G.maxBet + G.lastRaise;
  const toCallFor = p => G.maxBet - G.roundBet[p];
  // No-limit: up to your whole stack. Pot-limit: also capped at "call, then raise the pot".
  function maxRaiseTo(p) {
    const all = G.roundBet[p] + G.stacks[p];
    return plo() ? Math.min(all, E.potLimitMaxTo(G.maxBet, G.pot, toCallFor(p))) : all;
  }

  // The next seat after `from` that still owes an action this round, or -1 if the round is done.
  function nextToAct(from) {
    for (let i = 1; i <= G.n; i++) {
      const q = (from + i) % G.n;
      if (canAct(q) && (!G.acted[q] || G.roundBet[q] < G.maxBet)) return q;
    }
    return -1;
  }
  const othersCanAct = p => { for (let q = 0; q < G.n; q++) if (q !== p && canAct(q)) return true; return false; };

  function observe(p, type, toCall) {
    const d = dos(botOf(p).id);
    if (toCall > 0 && G.aggressor === 0) { d.fold[type === 'fold' ? 0 : 1]++; G.newReads[p]++; }      // facing your bet: fold vs continue
    else if (toCall === 0 && G.street > 0) { d.bet[type === 'raise' ? 0 : 1]++; G.newReads[p]++; }   // option to bet: bet vs check
    save();
  }

  function act(p, type, to) {
    if (!G || G.over || G.turn !== p) return false;
    const toCall = toCallFor(p);
    const name = nameOf(p), s = verbS(p);

    if (type === 'fold' && toCall <= 0) type = 'call'; // folding for free is just a check
    if (p === 0) { if (G.heroMs && G.heroWait) G.heroMs.push(Date.now() - G.heroWait); G.heroWait = null; }
    if (type === 'raise') {
      const maxTo = maxRaiseTo(p);
      if (!(othersCanAct(p) && maxTo > G.maxBet)) type = 'call';
      else to = Math.min(maxTo, Math.max(Math.floor(to), Math.min(minRaiseTo(), maxTo)));
    }
    if (p === 0) {
      // the bots' memory of you: folding to bets, and aggression after the flop
      if (toCall > 0 && G.aggressor != null && G.aggressor !== 0) memObs('fold', type === 'fold');
      if (G.street > 0 && type !== 'fold') memObs('aggr', type === 'raise');
      if (G.street === 0 && toCall > 0 && G.raises > 0) memObs('pf', type === 'fold'); // facing a raise before the flop
      if (G.mode !== 'tutor' && G.street > 0) { // your clone: aggression, folding to bets, bet sizes
        if (type !== 'fold') W.me.aggr[type === 'raise' ? 0 : 1]++;
        if (toCall > 0) W.me.ftb[type === 'fold' ? 0 : 1]++;
        if (type === 'raise') { const fr = (Math.min(to, maxRaiseTo(0)) - G.maxBet) / Math.max(1, G.pot + toCall); if (fr > 0) { W.me.size[0] += Math.min(2, fr); W.me.size[1]++; } }
      }
      if (grading) { // off only in the benchmarks, which play hundreds of thousands of hands
        // the buttons as you saw them, for the glow (none if you acted while the last glow was still showing)
        if (doc) G.glowSnap = $('actions').classList.contains('frozen') ? null : $('actions').innerHTML;
        const t0 = nowMs();
        recordDecision(type, to, toCall);
        tuneSpeed('grade', nowMs() - t0);
      }
    } else {
      observe(p, type, toCall);
      // exactly what botAct saw, so the spot model can replay the bot's rule on every hand it could hold
      // plus, for the secrets and your reads: its bet size as a share of the pot (after calling), its own equity
      // estimate, its intent (value or bluff), and any tell signals it gave off while deciding
      const dd = G.dec && G.dec.p === p ? G.dec : null;
      G.acts.push({ p, type, street: G.street, eff: G.eff[p],
        ctx: spotCtx(p, toCall, G.pot, G.raises < 3 && G.stacks[p] > toCall && othersCanAct(p), G.aggressor === 0),
        frac: type === 'raise' ? (to - G.maxBet) / Math.max(1, G.pot + toCall) : 0,
        adj: dd ? dd.adj : null, intent: dd && type === 'raise' ? dd.intent : null, sig: dd ? dd.sig : null });
      G.dec = null;
    }
    if (G.street === 0 && (type === 'raise' || (type === 'call' && toCall > 0))) { G.vp[p] = true; if (type === 'raise') G.pf[p] = true; }
    if (G.street === 3 && type === 'raise') G.rAgg[p] = true;
    if (G.street > 0 && type === 'raise') G.pAgg[p] = true;
    G.raiseTo = null;

    if (type === 'fold') {
      G.folded[p] = true; G.lastAct[p] = 'Fold'; G.lastKind[p] = 'fold'; G.foldAt[p] = G.board.length;
      L(`${name} fold${s}.`);
    } else if (type === 'call') {
      const amt = Math.min(toCall, G.stacks[p]);
      pay(p, amt);
      const allIn = amt > 0 && G.stacks[p] === 0;
      G.lastAct[p] = amt > 0 ? (allIn ? 'All-in ' : 'Call ') + fmt(amt) : 'Check';
      G.lastKind[p] = allIn ? 'allin' : amt > 0 ? 'call' : 'check';
      L(amt > 0 ? `${name} call${s} ${fmt(amt)}${allIn ? ' (all-in)' : ''}.` : `${name} check${s}.`);
    } else {
      const prev = G.maxBet;
      pay(p, to - G.roundBet[p]);
      G.lastRaise = Math.max(G.lastRaise, to - prev); G.maxBet = to; G.raises++;
      G.aggressor = p; G.betSt[p] = G.street;
      for (let q = 0; q < G.n; q++) if (q !== p) G.acted[q] = false;
      const allIn = G.stacks[p] === 0;
      G.lastAct[p] = (allIn ? 'All-in' : prev > 0 ? 'Raise' : 'Bet') + ' ' + fmt(to);
      G.lastKind[p] = allIn ? 'allin' : 'bet';
      L(`${name} ${prev > 0 ? 'raise' : 'bet'}${s} to ${fmt(to)}${allIn ? ' (all-in)' : ''}.`);
    }
    if (type === 'call' && toCall <= 0) G.chk[p] = G.street;
    G.acted[p] = true;
    saveLive();
    if (p > 0) reactToBot(p, type);

    if (liveCount() === 1) { endHand(false); return true; }
    const nxt = nextToAct(p);
    if (nxt < 0) nextStreet();
    else { G.turn = nxt; render(); maybeBot(); }
    return true;
  }

  function nextStreet() {
    if (G.street === 3) return endHand(true);
    // Fewer than two players able to bet: nobody can act again, so flip the cards and run it out.
    let actors = 0;
    for (let p = 0; p < G.n; p++) if (canAct(p)) actors++;
    const runout = actors <= 1;
    if (runout && !G.runout) {
      G.runout = true;
      for (let p = 0; p < G.n; p++) if (live(p)) G.reveal[p] = true;
      if (live(0)) G.allInEq = E.equityVsHands(G.hole[0], liveBots().map(p => G.hole[p]), G.board, iters(4000));
      if (G.mode === 'tower') insureOffer();
      // Behind on a draw with cards to come: count the outs. Only shown when the rule of 2 and 4 lands
      // within 6 points of the real equity, so the shortcut never teaches a wrong number.
      if (live(0) && P.tags && G.allInEq < 0.5 && (G.board.length === 3 || G.board.length === 4)) {
        const n = E.countOuts(G.hole[0], liveBots().map(p => G.hole[p]), G.board);
        const per = G.board.length === 3 ? 4 : 2, rule = n * per / 100;
        if (n >= 4 && Math.abs(rule - G.allInEq) <= 0.06) G.outs = { n, per, rule };
      }
    }
    if (G.street === 0) G.pfAgg = G.aggressor;
    if (G.street === 1) G.flopAgg = G.aggressor;
    G.street++;
    const k = G.street === 1 ? 3 : 1;
    for (let i = 0; i < k; i++) G.board.push(G.deck.pop());
    G.tex = boardTexture(G.board);
    G.roundBet = G.roundBet.map(() => 0); G.acted = G.acted.map(() => false);
    G.maxBet = 0; G.lastRaise = BB; G.raises = 0; G.aggressor = null;
    for (let p = 0; p < G.n; p++) {
      const allIn = live(p) && G.stacks[p] === 0;
      G.lastAct[p] = allIn ? 'All-in' : ''; G.lastKind[p] = allIn ? 'allin' : '';
    }
    L(STREETS[G.street] + ': ' + G.board.map(E.cardStr).join(' '));
    if (runout) {
      G.turn = -1; render();
      const g = G;
      setTimeout(() => { if (G === g) nextStreet(); }, G.ff ? 250 : 900);
      return;
    }
    G.turn = nextToAct(G.button);
    render();
    maybeBot();
  }

  // ---------- side pots ----------
  // Stacks differ, so a short stack can be all-in for less than others bet. They can only win what
  // they matched from each player. Build the pot in layers at each amount someone put in:
  // every player adds what they put in up to that level, and only players still in the hand who
  // reached that level can win the layer. Layers with the same eligible players merge into one pot.
  // Example: you 30 all-in, Rico and Barb put in 80 each -> main pot 90 (all three), side pot 100 (Rico, Barb).
  function buildPots() {
    const levels = Array.from(new Set(G.committed.filter(c => c > 0))).sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const lvl of levels) {
      let amount = 0;
      const elig = [];
      for (let p = 0; p < G.n; p++) {
        amount += Math.max(0, Math.min(G.committed[p], lvl) - prev);
        if (live(p) && G.committed[p] >= lvl) elig.push(p);
      }
      prev = lvl;
      const last = pots[pots.length - 1];
      if (last && (!elig.length || elig.join() === last.elig.join())) last.amount += amount;
      else pots.push({ amount, elig: elig.length ? elig : G.folded.map((f, p) => f ? -1 : p).filter(p => p >= 0) });
    }
    return pots;
  }

  function endHand(showdown) {
    const n = G.n;
    G.over = true; G.turn = -1;
    const scores = showdown ? G.hole.map((h, p) => live(p) ? E.evalHand(h, G.board) : -1) : null;
    if (showdown) for (let p = 0; p < n; p++) if (live(p)) G.reveal[p] = true;
    const potSize = G.pot;
    G.pots = buildPots();

    // Each pot goes to the best hand among its eligible players; ties split, and an odd chip goes
    // to the first winner left of the button.
    const fromBtn = p => (p - G.button - 1 + n) % n;
    const contested = Array(n).fill(0);
    for (const pot of G.pots) {
      let winners = pot.elig;
      if (scores && winners.length > 1) {
        const best = Math.max(...winners.map(p => scores[p]));
        winners = winners.filter(p => scores[p] === best);
      }
      winners = winners.slice().sort((a, b) => fromBtn(a) - fromBtn(b));
      pot.winners = winners;
      const share = Math.floor(pot.amount / winners.length);
      let rem = pot.amount - share * winners.length;
      for (const w of winners) {
        const amt = share + (rem > 0 ? 1 : 0); rem--;
        G.stacks[w] += amt; G.won[w] += amt;
        if (pot.elig.length > 1 || !scores) contested[w] += amt; // a pot only you could win is just your own chips back
      }
    }
    G.pot = 0;
    const winSet = [];
    for (let p = 0; p < n; p++) if (contested[p] > 0) winSet.push(p);
    G.result = { winners: winSet, reason: showdown ? 'showdown' : 'fold', scores };

    // "a pair", "two pair", "a straight"...: hand names read as plain English in the message
    const cat = p => {
      const c = E.categoryOf(scores[p]), nm = E.CAT_NAMES[c].toLowerCase();
      return ([1, 4, 5, 6, 8].indexOf(c) >= 0 ? 'a ' : '') + nm;
    };
    let t;
    if (!showdown) {
      t = `${nameOf(winSet[0])} take${verbS(winSet[0])} the ${fmt(potSize)} pot. Everyone else folded.`;
    } else {
      const real = G.pots.filter(pt => pt.elig.length > 1);
      t = real.map((pt, i) => {
        const names = pt.winners.map(nameOf).join(' and ');
        const label = real.length > 1 ? (i === 0 ? 'Main pot' : real.length > 2 ? `Side pot ${i}` : 'Side pot') + ` ${fmt(pt.amount)}: ` : '';
        if (pt.winners.length > 1) return `${label}${names} split${label ? '' : ` ${fmt(pt.amount)}`} with ${cat(pt.winners[0])}`;
        return `${label}${names}${label ? '' : ` win${verbS(pt.winners[0])} ${fmt(pt.amount)}`} with ${cat(pt.winners[0])}`;
      }).join('. ') + '.';
      if (live(0) && contested[0] === 0) t += ` You had ${cat(0)}.`;
      G.pots.forEach(pt => { if (pt.elig.length === 1 && pt.amount > 0) L(`${nameOf(pt.elig[0])} get${verbS(pt.elig[0])} ${fmt(pt.amount)} back: nobody could match it.`); });
    }
    if (G.allInEq != null) t += ` Your equity when the money went in: ${pct(G.allInEq)}.`;
    G.msg = t;
    L(t);

    // Final bubbles: winners show what they won, the others show what they had.
    for (let p = 0; p < n; p++) {
      if (contested[p] > 0) { G.lastAct[p] = 'Wins ' + fmt(contested[p]); G.lastKind[p] = 'win'; }
      else if (showdown && live(p)) { G.lastAct[p] = E.CAT_NAMES[E.categoryOf(scores[p])]; G.lastKind[p] = 'hand'; }
    }

    // Table talk at the end: a call the math judged, now settled at showdown.
    const ct = G.callTalk;
    if (ct && showdown && live(ct.p)) {
      if (ct.kind === 'badCall' && contested[0] === 0 && contested[ct.p] > 0) talk(ct.p, 'badCall', ct.why, ct.info);
      else if (ct.kind === 'goodCall' && contested[0] > 0 && contested[ct.p] === 0) talk(ct.p, 'goodCall', ct.why, ct.info);
    }
    G.tag = P.tags ? buildTag(contested) : null;
    // Mucked cards: bots that folded flip their cards up for a moment once the hand is over (never during
    // it: that would leak which cards are gone from the deck).
    // They stay face up until the next deal (or 3 seconds with "Feedback stays: short").
    // Folded hands stay face down (real poker): G.mucked lists them, and only a peek (see peek) turns one over.
    for (let p = 1; p < n; p++) if (G.folded[p]) G.mucked.push(p);
    if (G.tag && P.stay === 'short' && doc) { const g = G, t = G.tag; setTimeout(() => { if (G === g && g.tag === t) { g.tag = null; render(); } }, SHORT_MS); }
    // The coach strip turns into a recap of the hand.
    if (G.decisions.length) setCoach({ kind: 'recap', ds: G.decisions.slice(), delta: G.stacks[0] - G.start[0] });

    // Dossier: preflop habits for every bot dealt in, and river bets that reached showdown. A river bet counts as a
    // bluff when the hand it showed beats fewer than half of random hands on that board.
    for (let p = 1; p < n; p++) {
      const d = dos(G.ids[p]);
      d.vpip[G.vp[p] ? 0 : 1]++; d.pfr[G.pf[p] ? 0 : 1]++;
      if (showdown && live(p) && G.rAgg[p]) d.sd[showStrength(p) < 0.5 ? 0 : 1]++;
    }
    // the bots learn what your bets mean: any bet or raise after the flop that reaches showdown counts
    if (showdown && live(0) && G.pAgg[0]) memObs('sdBluff', showStrength(0) < 0.5);
    // your own stats, for your poker clone: preflop (VPIP, PFR) every hand, river bets that reached showdown (bluff or not)
    if (G.mode !== 'tutor') { const M = W.me; M.hands++; M.vpip[G.vp[0] ? 0 : 1]++; M.pfr[G.pf[0] ? 0 : 1]++; if (showdown && live(0) && G.rAgg[0]) M.bluff[showStrength(0) < 0.5 ? 0 : 1]++; if (doc && !headless) cloneSnapCheck(); }
    logTruth();
    G.proofMsg = null;
    caseBook();
    if (G.proofMsg) { G.msg += " " + G.proofMsg; L(G.proofMsg); }
    for (const r of resolveReads()) if (r.fresh) { G.msg += ' ' + r.line; L(r.line); }
    // Moods move after every hand. A bot that just got rattled may say so (true: its mood really shifted).
    const tilted = updateMoods(showdown, scores);
    if (tilted.length && P.talk && !G.talk) {
      const tt = tilted[0];
      talk(tt.p, 'tilt', tt.beat && tt.loss < 40 ? `${nameOf(tt.p)} just lost a showdown with a strong hand. Rattled players loosen up for a while.`
        : `${nameOf(tt.p)} just lost ${Math.round(tt.loss)}bb. Rattled players loosen up for a while.`, { tilt: true });
    }
    mirrorTalk(); // a bot may say what it believes about you (the Mirror)
    if (G.mode === 'daily') dailyAfterHand();
    saveTable();
    // Wallet, lifetime stats and the saved hand.
    const delta = G.stacks[0] - G.start[0];
    if (G.mode !== 'table') dos(botOf(1).id).profit += delta / BB;
    save();
    const S = W.stats;
    S.hands++; S[G.game] = (S[G.game] || 0) + 1;
    for (const d of G.decisions) { S.decisions++; if (d.grade === 'good') S.good++; if (d.grade === 'bad') S.bad++; }
    S.biggest = Math.max(S.biggest, contested[0]);
    handBookkeeping(contested);
    // rivals: who took chips from whom; a bot that busts you or takes a big pot moves up, one you crush takes a break
    const ev = rivalBook();
    if (ev && rivalsOn) {
      const R1 = RUNGS[rivOf(ev.id).rung];
      if (ev.kind === 'promo') { G.benchNext = ev.p; G.msg += ` ${ev.name} moves up to the ${R1.name} after that pot.`; }
      else if (ev.kind === 'crushed') { G.benchNext = ev.p; G.msg += ` ${ev.name} has had enough for now.`; }
      else if (ev.kind === 'sharper') G.msg += ` ${ev.name} will remember that one.`;
    }
    // the Stakes Ladder: bankroll, fading evidence, gear changes, and a drop if the bankroll fell under 15 buy-ins
    if (ladderMode()) {
      bankAdd(delta, true); decayEvidence(); shiftGears();
      const mv = ladderCheck();
      if (mv) {
        const r = RUNGS[W.ladder.rung]; G.rungMove = mv;
        G.msg += mv === 'down' ? ` Bankroll under ${DOWN_BUYINS} buy-ins: next hand you play at the ${r.name}.`
          : ` Bankroll bust: a fresh $${START_BANK} stake${mv === 'bust' ? ` at the ${r.name}` : ''}.`;
      }
    }
    checkBadges();
    sessionCards(); tiltAfterHand();
    if (G.mode === 'tower') towerAfterHand(contested, showdown);
    { const rp = buildReplay(); if (rp && G.acts.some(a => a.p > 0 && a.type === 'raise')) LAST_REPLAY = rp; }
    // The Shark unlocks once you are up 400bb net (stack - buy-ins).
    if (G.mode !== 'tower' && !W.sharkUnlocked && (W.stacks.you - W.buyins.you) / BB >= SHARK_NET) {
      W.sharkUnlocked = true;
      G.msg += ` You're up ${SHARK_NET}bb. Someone new takes the empty seat next hand.`;
      L('The Shark is unlocked.');
    }
    saveLive();
    H.unshift({
      id: S.hands, t: Date.now(), game: G.game, mode: G.mode === 'table' ? 'table' : 'hu',
      opp: G.mode === 'table' ? null : botOf(1).name,
      hole: G.hole[0].map(E.cardStr).join(' '), board: G.board.map(E.cardStr).join(' '),
      delta: delta / BB, pot: potSize / BB, msg: t, log: G.log.slice(),
      shown: liveBots().filter(p => G.reveal[p]).map(p => ({ name: nameOf(p), cards: G.hole[p].map(E.cardStr).join(' ') })),
      hid: G.hid, mucked: [], // folded hands are added only if you peek at them
      talk: G.talk ? { name: nameOf(G.talk.p), line: G.talk.line, why: G.talk.why } : null,
      tag: G.tag ? { main: G.tag.main, sub: G.tag.sub, tone: G.tag.tone } : null,
      dec: G.decisions.map(d => ({ street: d.street, label: d.label, grade: d.grade, say: d.say, why: d.why, ev: d.ev, loss: d.loss, skill: d.skill })),
      skill: sum(G.decisions.map(d => d.skill)), skillAfter: W.skill,
    });
    if (H.length > HIST_MAX) H.length = HIST_MAX;
    saveHist();

    hideVerdict();
    render();
    renderHistory();
  }

  // ---------- stakes, luck and leaks (bookkeeping at the end of every hand) ----------
  // SESSION: this sitting (since the page loaded, or since the last Session Wrapped).
  let SESSION = null;
  function newSession() {
    SESSION = { t: Date.now(), netStart: (W.stacks.you - W.buyins.you) / BB, skillStart: W.skill, hands: 0,
      vp: 0, pf: 0, agg: 0, pas: 0, luckiest: null, worst: null, leaks: {}, luck: { sum: 0, var: 0 },
      accus: [], reads: { n: 0, right: 0, brier: 0, best: null }, exploit: 0, book: [] };
  }
  const leakKey = d => `${d.kind}-${d.street}`;
  // What each kind of mistake looks like, written like a friend at the table, and the challenge that fixes it.
  const LEAK_TEXT = {
    fold: (st, n, bb) => [`You folded to ${st} bets ${n} times when calling was better. That's ${bb}bb gone.`, `Next 25 hands: call more ${st} bets when the price is right.`],
    call: (st, n, bb) => [`You paid off ${st} bets ${n} times when folding was better. That's ${bb}bb gone.`, `Next 25 hands: let weak hands go when someone bets the ${st}.`],
    check: (st, n, bb) => [`You checked the ${st} ${n} times when a bet was worth more. That's ${bb}bb gone.`, `Next 25 hands: bet your good hands on the ${st}.`],
    bet: (st, n, bb) => [`You bet or raised the ${st} ${n} times when it cost you. That's ${bb}bb gone.`, `Next 25 hands: check or call more on the ${st}.`],
  };
  const stName = s => STREETS[s].toLowerCase();
  // A leak needs strong evidence: at least 8 spots, and the WHOLE 90% band of the mistake rate (Beta posterior)
  // above 25%, plus at least 3bb lost. Among those, the one that cost the most.
  function findLeak() {
    let best = null;
    for (const k of Object.keys(W.leaks)) {
      const l = W.leaks[k];
      if (l.n < 8 || l.lost < 3) continue;
      const lo = E.betaQuantile(0.05, 1 + l.bad, 1 + l.n - l.bad);
      if (lo > 0.25 && (!best || l.lost > best.l.lost)) best = { k, l, lo };
    }
    return best;
  }
  // Did the challenge work? Two-proportion z-test on the mistake rate before vs after:
  //   z = (p1 - p2) / sqrt(p (1 - p) (1/n1 + 1/n2)), p = pooled rate. z > 1.645: better beyond normal noise.
  function twoPropZ(b1, n1, b2, n2) {
    const p1 = b1 / n1, p2 = b2 / n2, p = (b1 + b2) / (n1 + n2);
    const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
    return se > 0 ? (p1 - p2) / se : 0;
  }
  function leakCard() {
    if (W.stats.hands - W.lastLeakCard < 25) return null;
    const ch = W.challenge;
    if (ch && W.stats.hands - ch.start >= 25) {
      const [kind, s] = ch.type.split('-'), b1 = ch.before[0], n1 = ch.before[0] + ch.before[1], b2 = ch.after[0], n2 = ch.after[0] + ch.after[1];
      W.lastLeakCard = W.stats.hands;
      if (n2 < 4) return { tone: '', title: 'Challenge check-in', line: `Only ${n2} of those ${stName(+s)} spots came up. Keep working on it.`, sub: '' };
      W.challenge = null;
      const z = twoPropZ(b1, n1, b2, n2), r1 = pct(b1 / n1), r2 = pct(b2 / n2);
      if (z > 1.645) return { tone: 'good', title: 'Leak fixed', line: `Mistakes in that spot went from ${r1} to ${r2}. That's beyond normal luck (z = ${z.toFixed(1)}).`, sub: '' };
      if (b2 / n2 < b1 / n1) return { tone: '', title: 'Getting better', line: `Mistakes in that spot went from ${r1} to ${r2}. Better, but not yet clear of normal noise (z = ${z.toFixed(1)}).`, sub: '' };
      return { tone: 'bad', title: 'Still leaking', line: `Mistakes in that spot: ${r1} before, ${r2} since. Not fixed yet.`, sub: '' };
    }
    if (ch) return null;
    const lk = findLeak();
    W.lastLeakCard = W.stats.hands;
    if (!lk) return null;
    const [kind, s] = lk.k.split('-'), [line, sub] = LEAK_TEXT[kind](stName(+s), lk.l.bad, bbn(Math.round(lk.l.lost * 10) / 10 * BB));
    W.challenge = { type: lk.k, start: W.stats.hands, before: [lk.l.bad, lk.l.n - lk.l.bad], after: [0, 0] };
    return { tone: 'bad', title: 'Leak card', line, sub, why: `Mistake rate ${pct(lk.l.bad / lk.l.n)} over ${lk.l.n} spots (90% range from ${pct(lk.lo)} up).` };
  }
  function handBookkeeping(contested) {
    const S = SESSION;
    S.hands++;
    // hero style this session (for Session Wrapped)
    if (G.vp[0]) S.vp++;
    if (G.pf[0]) S.pf++;
    for (const d of G.decisions) {
      if (d.street > 0) { if (d.kind === 'bet') S.agg++; else if (d.kind === 'call') S.pas++; }
      const k = leakKey(d), add = o => { const l = o[k] || (o[k] = { n: 0, bad: 0, lost: 0 }); l.n++; if (d.grade === 'bad') { l.bad++; l.lost += d.loss; } };
      add(W.leaks); add(S.leaks);
      if (W.challenge && W.challenge.type === k) W.challenge.after[d.grade === 'bad' ? 0 : 1]++;
    }
    // Luck: only all-ins count, where the result is pure cards. Expected = equity x pot; luck = won - expected.
    // Its variance is e(1-e) pot^2 (a win-or-lose bet on the cards), so the standard error is the root of the sum.
    if (G.allInEq != null && live(0)) {
      const mine = G.pots.filter(pt => pt.elig.length > 1 && pt.elig.indexOf(0) >= 0), pot = sum(mine.map(pt => pt.amount)) / BB;
      if (pot > 0) {
        const e = G.allInEq, dl = contested[0] / BB - e * pot, v = e * (1 - e) * pot * pot;
        W.luck.sum += dl; W.luck.var += v; W.luck.n++; S.luck.sum += dl; S.luck.var += v;
      }
    }
    if (G.tag && G.tag.kind === 'suckout' && (!S.luckiest || G.allInEq < S.luckiest.e)) S.luckiest = { e: G.allInEq, hole: G.hole[0].map(E.cardStr).join(' '), won: contested[0] / BB };
    if (G.tag && G.tag.kind === 'robbed' && (!S.worst || G.allInEq > S.worst.e)) S.worst = { e: G.allInEq, hole: G.hole[0].map(E.cardStr).join(' '), lost: (G.start[0] - G.stacks[0]) / BB };
    // best scores
    W.best.skill = Math.max(W.best.skill, W.skill);
    W.best.session = Math.max(W.best.session, (W.stacks.you - W.buyins.you) / BB - S.netStart);
    G.leakCard = leakCard();
  }
  // Luck in standard errors: z = luck / sqrt(variance). Only |z| > 1.645 is called hot or cold (beyond normal swings).
  function luckRead() {
    const L = W.luck, se = Math.sqrt(L.var);
    if (L.n < 3 || se === 0) return { label: 'Too early', z: 0, sum: L.sum, se, n: L.n };
    const z = L.sum / se;
    return { label: z > 1.645 ? 'Running hot' : z < -1.645 ? 'Running cold' : 'Normal swings', z, sum: L.sum, se, n: L.n };
  }

  // ---------- discovery badges ----------
  // When your dossier on a bot is strong enough, name the habit: "Discovered: Kit rarely bluffs the river".
  // Each rule needs a minimum sample AND the whole 90% band (exact Beta posterior) past the line. Saved per bot.
  const BADGES = [
    { k: 'tightPre', t: 'plays few hands', ok: d => d.vpip[0] + d.vpip[1] >= 30 && betaStat(d.vpip).hi < 0.22 },
    { k: 'loosePre', t: 'plays lots of hands', ok: d => d.vpip[0] + d.vpip[1] >= 30 && betaStat(d.vpip).lo > 0.45 },
    { k: 'raisesPre', t: 'raises a lot before the flop', ok: d => d.pfr[0] + d.pfr[1] >= 30 && betaStat(d.pfr).lo > 0.22 },
    { k: 'folds', t: 'folds to pressure', ok: d => d.fold[0] + d.fold[1] >= 10 && betaStat(d.fold).lo > 0.55 },
    { k: 'calls', t: 'calls your bets a lot', ok: d => d.fold[0] + d.fold[1] >= 10 && betaStat(d.fold).hi < 0.30 },
    { k: 'bets', t: 'bets whenever it can', ok: d => d.bet[0] + d.bet[1] >= 12 && betaStat(d.bet).lo > 0.5 },
    { k: 'checks', t: 'rarely bets first', ok: d => d.bet[0] + d.bet[1] >= 12 && betaStat(d.bet).hi < 0.2 },
    { k: 'honest', t: 'rarely bluffs the river', ok: d => d.sd[0] + d.sd[1] >= 6 && betaStat(d.sd).hi < 0.2 },
    { k: 'bluffs', t: 'bluffs the river', ok: d => d.sd[0] + d.sd[1] >= 6 && betaStat(d.sd).lo > 0.35 },
  ];
  function checkBadges() {
    G.found = [];
    for (let p = 1; p < G.n; p++) {
      const d = dos(G.ids[p]);
      // evidence can drift: a badge the dossier no longer backs is withdrawn (silence beats a wrong claim)
      d.badges = d.badges.filter(x => { const r = BADGES.find(b => b.k === x.k); return r && r.ok(d); });
      for (const b of BADGES) {
        if (d.badges.some(x => x.k === b.k) || !b.ok(d)) continue;
        d.badges.push({ k: b.k, t: b.t, at: W.stats.hands });
        G.found.push({ p, text: `${nameOf(p)} ${b.t}` });
        L(`Discovered: ${nameOf(p)} ${b.t}.`);
      }
    }
  }

  // ---------- Session Wrapped ----------
  // The one screen that stops the game, and only when you choose to stop. Your style this session, the luckiest
  // hand, the worst beat, the biggest leak and your skill across sessions.
  // Style from VPIP (share of hands you played), PFR (share you raised preflop) and aggression factor
  // AF = (bets + raises) / calls after the flop.
  function styleLabel(S) {
    const vpip = S.vp / Math.max(1, S.hands), af = S.agg / Math.max(1, S.pas);
    const name = vpip < 0.22 ? (af >= 1.5 ? 'Tight-aggressive' : 'Rock (tight and passive)')
      : vpip < 0.35 ? (af >= 1.5 ? 'Solid and aggressive' : 'Careful caller')
      : af >= 1.5 ? 'Loose-aggressive' : 'Calling station';
    return { name, vpip, pfr: S.pf / Math.max(1, S.hands), af };
  }
  function wrappedHTML() {
    const S = SESSION, st = styleLabel(S), net = (W.stacks.you - W.buyins.you) / BB - S.netStart, sk = W.skill - S.skillStart;
    let leak = null;
    for (const k of Object.keys(S.leaks)) { const l = S.leaks[k]; if (l.bad >= 2 && (!leak || l.lost > leak.l.lost)) leak = { k, l }; }
    const trend = W.sessions.map(s => s.skillEnd).concat([W.skill]);
    const card = (lbl, big, small) => `<div class="wcard"><span class="lbl">${lbl}</span><b>${big}</b>${small ? `<small>${small}</small>` : ''}</div>`;
    return `<div class="wbox placard" role="dialog" aria-label="Session Wrapped"><div class="whead"><span class="mark">Wrapped</span>` +
      `<button class="xbtn" data-wclose="1" aria-label="Close">×</button></div>` +
      (S.hands < 5 ? '<p class="wnote">Only a few hands so far: these numbers will mean more after a longer session.</p>' : '') +
      '<div class="wgrid">' +
      card('This session', `${S.hands} hands`, `${signed(Math.round(net * 10) / 10)}bb chips · ${sk >= 0 ? '+' : ''}${Math.round(sk)} skill`) +
      card('Your style', st.name, `VPIP ${pct(st.vpip)} · PFR ${pct(st.pfr)} · AF ${st.af.toFixed(1)}`) +
      card('Luckiest hand', S.luckiest ? `${S.luckiest.hole}` : '—', S.luckiest ? `Won ${bbn(S.luckiest.won * BB)}bb as a ${pct(S.luckiest.e)} underdog` : 'No suckouts this time') +
      card('Worst beat', S.worst ? `${S.worst.hole}` : '—', S.worst ? `Lost ${bbn(S.worst.lost * BB)}bb as a ${pct(S.worst.e)} favourite` : 'Nobody robbed you') +
      card('Biggest leak', leak ? LEAK_TEXT[leak.k.split('-')[0]](stName(+leak.k.split('-')[1]), leak.l.bad, bbn(Math.round(leak.l.lost * 10) / 10 * BB))[0] : 'Nothing that cost you twice', '') +
      wrappedCases(S, card) +
      card('Luck this session', S.luck.var > 0 ? `${signed(Math.round(S.luck.sum * 10) / 10)}bb` : '—', S.luck.var > 0 ? `± ${Math.sqrt(S.luck.var).toFixed(1)}bb (one standard error) on all-ins` : 'No all-ins') +
      '</div>' +
      `<div class="wtrend"><span class="lbl">Skill across sessions</span>${trend.length > 1 ? sparkline(trend.map(x => x - Math.min(...trend) + 1)) : '<small>Your first session: the trend starts here.</small>'}` +
      `<small>Best ever: ${Math.round(W.best.skill).toLocaleString('en-US')}</small></div>` +
      '<button class="btn primary" data-wclose="1">Start a new session</button></div>';
  }
  // The detective half of Wrapped: secrets cracked (and how many hands each took), your reads (accuracy and Brier
  // calibration: 0 is perfect, 0.25 is what always saying 50% scores), the chips cracked secrets paid, the best read.
  function wrappedCases(S, card) {
    const acc = S.accus || [], right = acc.filter(a => a.right), R = S.reads || { n: 0 };
    const avgH = right.length ? Math.round(right.reduce((x, a) => x + a.handsIn, 0) / right.length) : null;
    const b = R.best;
    return card('Secrets cracked', `${right.length}`, right.length ? `about ${avgH} hands each · ${acc.length - right.length} wrong call${acc.length - right.length === 1 ? '' : 's'}` : acc.length ? `${acc.length} wrong call${acc.length === 1 ? '' : 's'}` : 'Open a case file: click a plaque') +
      card('Your reads', R.n ? `${R.right}/${R.n} right` : '—', R.n ? `calibration ${(R.brier / R.n).toFixed(2)} (0 perfect, 0.25 coin flip)` : 'Tap Bluff or Has it when a bot bets big') +
      card('Exploit', `${signed(Math.round((S.exploit || 0) * 10) / 10)}bb`, 'won in spots your cracked secrets covered') +
      card('Best read', b ? `${b.name}: ${b.truth === 'bluff' ? 'bluff' : 'had it'}` : '—', b ? `${b.word}, ${bbn(b.pot * BB)}bb pot${b.sure ? ', and you were sure' : ''}` : 'No resolved reads yet');
  }
  function openWrapped() {
    if (!doc || headless) return;
    const el = $('wrapped');
    el.innerHTML = wrappedHTML();
    el.className = 'open';
  }
  function closeWrapped() {
    const el = $('wrapped');
    if (!el || el.className !== 'open') return;
    el.className = '';
    finishSession();
  }
  function finishSession() {
    W.sessions.push({ t: SESSION.t, hands: SESSION.hands, skillStart: SESSION.skillStart, skillEnd: W.skill, net: (W.stacks.you - W.buyins.you) / BB - SESSION.netStart });
    if (W.sessions.length > 30) W.sessions = W.sessions.slice(-30);
    saveWallet();
    newSession();
  }

  // ---------- ready for friends: version, first-run card, feedback report, errors, reset, performance ----------
  const VERSION = '1.0.0-playtest';
  const BUILD = '__BUILD_DATE__'; // build.ps1 / build.js replace this with the build date
  const buildLabel = () => (BUILD.indexOf('__') === 0 ? 'dev build' : 'built ' + BUILD);

  // Every error the page hits is kept (last 20) for the feedback report, and a small toast offers to copy it.
  const ERRORS = [];
  function noteError(msg) {
    ERRORS.push({ t: new Date().toISOString(), msg: String(msg).slice(0, 400) });
    if (ERRORS.length > 20) ERRORS.shift();
    if (doc && doc.body && doc.body.setAttribute) doc.body.setAttribute('data-errors', String(ERRORS.length));
    toast('Something broke. <button class="linkbtn" data-copyreport="1">Copy report</button>', 9000);
  }
  let toastTok = 0;
  function toast(html, ms) {
    if (!doc || headless) return;
    const el = $('toast');
    if (!el) return;
    el.innerHTML = html;
    el.className = 'on';
    const tok = ++toastTok;
    setTimeout(() => { if (toastTok === tok) el.className = ''; }, ms || 3500);
  }

  // The feedback report: plain text a friend can paste into a message. No personal data: just the game.
  function feedbackReport() {
    const lines = [];
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    lines.push(`TELLS ${VERSION} (${buildLabel()})`, `When: ${new Date().toISOString()}`, `Browser: ${nav.userAgent || 'unknown'}`,
      `Screen: ${typeof window !== 'undefined' ? window.innerWidth + 'x' + window.innerHeight : '?'}`,
      `Table seed: ${TBL.seed}   RNG seed: ${E.getSeed()}   Mode: ${mode}   Game: ${game}`,
      `Settings: ${PREFS.map(k => k + '=' + (P[k] ? 1 : 0)).join(' ')} stay=${P.stay}`,
      `Wallet: chips ${W.stacks.you / BB}bb, net ${(W.stacks.you - W.buyins.you) / BB}bb, skill ${Math.round(W.skill)}, hands ${W.stats.hands}, rebuys ${W.stats.rebuys}, shark ${W.sharkUnlocked ? 'unlocked' : 'locked'}`,
      `Performance: spot model K=${smK} R=${smR}, bot deals=${botIters}, last grading ${perf.grade.toFixed(0)}ms, last bot decision ${perf.bot.toFixed(0)}ms`, '', 'Bots (hidden traits):');
    for (const b of BOTS.concat(W.sharkUnlocked ? [SHARK] : [])) {
      const r = readOnYou(b);
      lines.push(`  ${b.name} [${b.arch}${b.twist ? ', ' + b.twist : ''}] ` + TRAITS.map(k => `${k} ${b.tr[k].toFixed(2)}`).join(' ') +
        ` | mood drift ${b.mood.drift.toFixed(2)} tilt ${b.mood.tilt.toFixed(2)} | read on you: need ${(r.needHero || 0).toFixed(3)} bluff x${(r.bluffHero || 1).toFixed(2)}`);
    }
    lines.push('', 'Last 10 hands (newest first):');
    for (const h of H.slice(0, 10)) {
      lines.push(`  #${h.id} ${h.game} ${h.mode} ${h.hole} | board ${h.board || '-'} | ${h.delta >= 0 ? '+' : ''}${h.delta}bb | ${h.msg}`);
      for (const d of h.dec) lines.push(`      ${STREETS[d.street]} ${d.label}: ${d.grade} (${d.say}) loss ${(d.loss || 0).toFixed(2)}bb`);
    }
    lines.push('', ERRORS.length ? 'Errors:' : 'Errors: none');
    for (const e of ERRORS) lines.push(`  ${e.t} ${e.msg}`);
    return lines.join('\n');
  }
  function copyText(text, msg) {
    const done = () => toast(msg || 'Report copied. Paste it into a message to the developer.', 4000);
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done();
      } catch (e) { toast('Could not copy automatically. The report is in the console (F12).', 6000); console.log(text); }
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
      else fallback();
    } catch (e) { fallback(); }
  }

  // First-run card: 20 seconds on how TELLS works, shown once. The Help button opens it again.
  function showIntro(on) {
    const el = $('intro');
    if (!el) return;
    el.className = on ? 'open' : '';
    if (!on) store.set('tells_intro_seen', 1);
  }

  // The title screen: first run only. One line, one button (and today's case). Help (?) still opens the how-it-works card.
  function showTitle(on) {
    const el = $('title');
    if (!el) return;
    if (on) { const n = el.querySelector && el.querySelector('[data-dnum]'); if (n) n.textContent = '#' + ensureDaily().num; }
    el.className = on ? 'open' : '';
    if (!on) store.set('tells_intro_seen', 1);
  }
  // Reset everything: chips, skill, history, reads, bots, settings. Two clicks.
  let wipeAllArmed = 0;
  function askResetAll() {
    if (!wipeAllArmed) {
      const tok = wipeAllArmed = Date.now();
      syncPrefs();
      setTimeout(() => { if (wipeAllArmed === tok) { wipeAllArmed = 0; syncPrefs(); } }, 3000);
      return;
    }
    wipeAllArmed = 0;
    for (const k of ['tells_wallet', 'tells_hist', 'tells_dossier2', 'tells_table', 'tells_prefs2', 'tells_mode', 'tells_game', 'tells_v1', 'tells_intro_seen', 'tells_cases', 'tells_daily', 'tells_film']) store.del(k);
    if (typeof location !== 'undefined' && location.reload) location.reload();
  }

  // Performance: grading should take under ~150ms and a bot decision under ~100ms on a mid laptop. Both are timed
  // every time; if they run slow the simulation sizes shrink (and grow back when there is room). Never below a floor
  // that keeps the grades honest (K 120 candidates, R 8 runouts, 150 deals for the bots).
  const perf = { grade: 0, bot: 0 };
  const SM_K0 = 300, SM_R0 = 16, BOT0 = 500;
  function tuneSpeed(kind, ms) {
    perf[kind] = ms;
    if (!doc || headless) return;
    if (kind === 'grade') {
      if (ms > 150) { smK = Math.max(120, Math.round(smK * 0.75)); smR = Math.max(8, Math.round(smR * 0.8)); }
      else if (ms < 50 && (smK < SM_K0 || smR < SM_R0)) { smK = Math.min(SM_K0, Math.round(smK * 1.15)); smR = Math.min(SM_R0, smR + 1); }
    } else {
      if (ms > 100) botIters = Math.max(150, Math.round(botIters * 0.75));
      else if (ms < 30 && botIters < BOT0) botIters = Math.min(BOT0, Math.round(botIters * 1.15));
    }
  }
  const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

  // ---------- bot brain ----------
  // These two helpers ARE the bot's rule. botAct uses them to play, and the trash-talk analysis uses the
  // very same functions to ask "what would this bot do with each hand it could hold?", so the two can't drift.

  // How the bot sees its hand: equity vs `opps` random hands, adjusted.
  // The bots' thresholds were tuned heads-up. More opponents shrink everyone's equity, so the bot
  // scales it up by sqrt(players / 2) before comparing. Heads-up the factor is 1 (no change).
  // Why sqrt and not the full players / 2? Full scaling makes a 5-way pot feel like heads-up, and the
  // bots played far too many hands. Real players tighten up when more people are in, and sqrt does that.
  // PLO equities bunch up near 50% (even the best starting hand is only ~70% vs a random one), so the
  // bot stretches them away from 50% to reuse the same Hold'em thresholds.
  function botAdj(eq, opps) {
    const adj = eq * Math.sqrt((opps + 1) / 2);
    return plo() ? 0.5 + (adj - 0.5) * 1.5 : adj;
  }
  // PLO bots read their hand against a RANGE, not a random hand. In PLO nearly every hand has something, so the hands
  // that stay in a pot are the better ones. The range: the top 65% of hands at showdown (anything that beats at least
  // the bottom 35%). For each runout, q = the share of random hands it beats on the final board, and its chance against
  // one hand from that range is (q - 0.35) / 0.65 (0 if below). Averaged over runouts:
  //   rangeEq = mean of max(0, (q - 0.35) / 0.65)       adj = 0.2 + 0.8 x rangeEq - 0.03 x (opponents - 1) + nut draw
  // Example: on most runouts it beats 80% of hands -> (0.80 - 0.35) / 0.65 = 0.69 -> adj = 0.2 + 0.55 = 0.75 heads-up.
  // A middling hand (q = 0.55) gets only 0.2 + 0.8 x 0.31 = 0.45: medium hands are worth much less than vs a random hand.
  // Nut draw: holding the ace of a suit with two of that suit already on a flop or turn board (and no flush yet) adds
  // 0.06: when that flush comes it is the best one, which a share-of-random-hands number can't see.
  // The bot (ploSee) and the spot model (smAdj) use exactly this, so they stay in step.
  const PLO_FLOOR = 0.35;
  const rangeShare = q => Math.max(0, (q - PLO_FLOOR) / (1 - PLO_FLOOR));
  function nutDraw(hole, board) {
    if (board.length < 3 || board.length > 4) return 0;
    for (let s = 0; s < 4; s++) {
      const onB = board.filter(c => (c & 3) === s).length, mine = hole.filter(c => (c & 3) === s);
      if (onB === 2 && mine.length >= 1 && mine.some(c => (c >> 2) === 12)) return 0.06;
    }
    return 0;
  }
  const ploAdjFrom = (rangeEq, opps, hole, board) => Math.min(0.99, 0.2 + 0.8 * rangeEq - 0.03 * (opps - 1) + nutDraw(hole, board));
  // The bot's own look at a PLO hand: R runouts, each scored against a pool of O random hands (like the spot model).
  function ploSee(hole, board, opps) {
    const need = 5 - board.length, R = need === 0 ? 1 : Math.max(6, Math.round(botIters / 25)), O = need === 0 ? 60 : 24;
    const rest = E.remainingDeck(hole.concat(board));
    let sr = 0, sq = 0;
    for (let r = 0; r < R; r++) {
      E.drawK(rest, need);
      const full = board.concat(rest.slice(0, need)), pool = rest.slice(need), mine = E.evalHand(hole, full);
      let below = 0, tie = 0;
      for (let o = 0; o < O; o++) { E.drawK(pool, 4); const v = E.evalHand(pool.slice(0, 4), full); if (v < mine) below++; else if (v === mine) tie++; }
      const q = (below + 0.5 * tie) / O;
      sr += rangeShare(q); sq += q;
    }
    return { adj: ploAdjFrom(sr / R, opps, hole, board), s1: sq / R, rangeEq: sr / R };
  }
  // A bot's effective numbers for one hand. (Mood and its memory of you are layered on in later steps.)
  // Mood m = half its slow drift + its tilt. m > 0: looser (needs less to continue), bluffs and bets more. m < 0: a bit
  // tighter and more careful. Fixed for the whole hand, so the grader and the bot always agree.
  function botEff(b) {
    const e = Object.assign({ arch: b.arch, riverBluff: b.riverBluff, slow: b.tr.slow, sizeSd: b.sizeSd, sizeTell: b.sizeTell }, b.p);
    const m = moodOf(b);
    e.mood = m;
    e.base -= 0.05 * m; e.pre -= 0.05 * m;
    e.bluff = clamp(e.bluff * (1 + (m > 0 ? 0.8 : 0.4) * m), 0.002, 0.6);
    e.aggr = clamp(e.aggr + 0.12 * m, 0.05, 0.97);
    // gear: a small style shift that changes every 30-80 hands (see shiftGears); applied before the secrets, so a gear
    // change can move its tendencies but never flips a secret
    const g = b.gear;
    if (g) { e.pre += g.pre; e.base += g.pre / 2; e.aggr = clamp(e.aggr + g.aggr, 0.05, 0.97); e.bluff = clamp(e.bluff * g.bluff, 0.002, 0.6); }
    // the stakes: how sloppy it is, how far it leans toward the balanced (or fish) baseline, how hard it adapts to you
    const R = rungFor(b);
    // a maniac never turns into a fish and is never sloppier than at the Card Room (honest value betting would farm it)
    // secret spots keep the unscaled noise (s0), so extra Basement sloppiness can't drag a loose bot under its line
    e.s0 = e.s * (b.sharp || 1);
    e.s *= (b.arch === 'maniac' ? Math.min(1, R.slop) : R.slop) * (b.sharp || 1); e.blend = R.a; e.fish = b.arch === 'maniac' ? 0 : R.fish; e.counter = R.counter;
    Object.assign(e, readOnYou(b, R.counter));
    bloodAdjust(e); // you tilted after a big loss: the bots smell blood (see tiltAfterHand)
    // the tower's "wild" stage (tilt 0.7+): on top of mood's loosening, it plays 10 points looser preflop and needs 5
    // points less to continue. Example: a regular with pre 0.07 plays like pre -0.03: it enters with far weaker hands.
    if (G && G.mode === 'tower' && b.arch !== 'shark' && (b.mood.tilt || 0) >= 0.7) { e.pre -= 0.10; e.base -= 0.05; }
    e.hero1 = readOnYou(b, 1); // its read on you at Card Room strength: what it uses in a secret's own spot
    secretEff(e, b);
    return e;
  }

  // Gears: every 30-80 hands a bot may shift its style a little: a small random step in how loose it plays, how often it
  // fires and how much it bluffs (a mood, a tilt, or "adjusting to you"). Your old reads go stale with it.
  function shiftGears() {
    if (!G || G.mode === 'daily' || G.mode === 'tutor') return;
    for (let p = 1; p < G.n; p++) {
      const b = botOf(p);
      if (!b || b.arch === 'shark' || b === DAILY_BOT) continue;
      b.gearN = (b.gearN || 0) + 1;
      if (!Number.isFinite(b.gearAt)) b.gearAt = 30 + Math.floor(50 * E.rand());
      if (b.gearN < b.gearAt) continue;
      b.gearN = 0; b.gearAt = 30 + Math.floor(50 * E.rand());
      b.gear = { pre: clamp(0.015 * E.randn(), -0.03, 0.03), aggr: clamp(0.06 * E.randn(), -0.12, 0.12), bluff: clamp(Math.exp(0.25 * E.randn()), 0.6, 1.6) };
      if (P.talk && !headless) L(`${b.name}: "Time to switch it up."`);
    }
  }
  // Evidence fades: your reads on a bot (the dossier) and every bot's memory of you lose weight each hand, with a
  // half-life of 150 hands: each count is multiplied by 2^(-1/150) = 0.99539 per hand. So 100 folds seen 150 hands ago
  // count like 50 now. Old reads go stale; the case files (about secrets, which never change) don't fade.
  const HALF_LIFE = 150, FADE = Math.pow(2, -1 / HALF_LIFE);
  function decayEvidence() {
    for (let p = 1; p < G.n; p++) {
      const d = dos(G.ids[p]);
      for (const k of DOS_KEYS) { d[k][0] *= FADE; d[k][1] *= FADE; }
      const b = botOf(p);
      if (b && b.mem && !b.noMemory) for (const k of Object.keys(b.mem)) if (isPair(b.mem[k])) { b.mem[k][0] *= FADE; b.mem[k][1] *= FADE; }
    }
  }
  // What a bot has learned about YOU, as Beta posteriors (same idea as your dossier on it):
  //  fold: you fold vs continue when facing a bet   sdBluff: your river bets shown down as bluffs vs value
  //  aggr: your bets and raises vs checks and calls after the flop
  // Each starts from a prior worth n0 imaginary hands at a typical player's rate (45% folds, 30% bluffs, 30%
  // aggression). Attentive bots use a weak prior (n0 small) so real evidence moves them fast:
  //   n0 = 6 + 50 x (1 - attentiveness),   estimate = (hits + n0 x prior) / (n + n0)
  // The bot then shifts toward the best response to that estimate, pulled back by stubbornness (w = 1 - 0.6 stub):
  //  you over-fold  -> it bluffs more (bluffHero) and value-bets less thin (vbHero)
  //  you call a lot -> it bluffs less and value-bets thinner
  //  you bluff a lot or bet a lot -> it calls you down lighter (needHero < 0); you never bluff -> it folds more
  const PRIOR = { fold: 0.45, sdBluff: 0.30, aggr: 0.30, pf: 0.55 }; // pf: you fold when someone raises before the flop
  // Counter-exploitation scales with the stakes: w is multiplied by the rung's `counter` (0.3 in the Basement, 1 in the
  // Card Room, 1.8 at the High Roller table), and so are the caps. Example: a Casino regular (stub 0.3, counter 1.4)
  // that thinks you fold 60% of the time: w = (1 - 0.18) x 1.4 = 1.15, bluffHero = 1 + 3 x 0.15 x 1.15 = 1.52 (52% more bluffs).
  // The lag: its estimate starts at a typical player and moves only as fast as the evidence (prior worth n0 hands), and
  // that evidence fades (see decayEvidence), so it keeps re-reading you instead of locking in an old read.
  function readOnYou(b, counter) {
    if (!b.mem || b.noMemory || !memoryOn) return { needHero: 0, bluffHero: 1, vbHero: 0 };
    const k1 = counter == null ? 1 : counter;
    // Open Book (a tower heat): the bots see your stats, so every bot reads you like the most attentive one (n0 = 6) and
    // adapts 1.5x harder. Example: a sleepy bot (attent 0.2) normally needs n0 = 46 hands of prior; with Open Book, 6.
    const ob = !!(G && G.mode === 'tower' && hasHeat('openbook'));
    const n0 = ob ? 6 : 6 + 50 * (1 - b.tr.attent), w = (1 - 0.6 * b.tr.stub) * k1 * (ob ? 1.5 : 1), cap = Math.min(1.8, Math.max(0.3, k1));
    const est = k => { const m = b.mem[k] || [0, 0]; return (m[0] + n0 * PRIOR[k]) / (m[0] + m[1] + n0); }; // pf is new in v5: missing = no evidence yet
    const f = est('fold'), sb = est('sdBluff'), ag = est('aggr'), pf = est('pf');
    // Punishing fit-or-fold play: the read above already does it (you fold a lot -> it bluffs you more; you fold to
    // preflop raises -> it steals your blinds). What was missing (fix B of the tilt-tower run) is that the steal never
    // fired: every bot now has a preflop secret, and in a secret's own spot the bot used its Card Room read (hero1).
    // botPolicy now keeps the steal there (see keepSteal). Measured, benchmark.js ladder and LEARN.md: extra terms that
    // also stole wider, bluffed more, value-bet thinner or thicker against a passive player all made tight-passive
    // play win MORE than this, so they were taken out.
    return {
      bluffHero: clamp(1 + 3 * (f - PRIOR.fold) * w, 0.15, 1 + 2 * cap),
      vbHero: clamp(0.2 * (f - PRIOR.fold) * w, -0.08 * cap, 0.08 * cap),
      needHero: clamp((-1.0 * (sb - PRIOR.sdBluff) - 0.25 * (ag - PRIOR.aggr)) * w, -0.25 * cap, 0.25 * cap),
      // you fold to preflop raises a lot: it opens (raises first in) wider to steal your blinds, by lowering its open line.
      // Example (Card Room regular, w 0.82): you fold 85% to raises -> steal = 0.82 x 0.5 x (0.85 - 0.55) = 0.12, capped at
      // 0.06 (opening junk wider than that just gets called by the hands you do play). Only from late position (ctx.ip).
      steal: clamp(w * 0.5 * (pf - PRIOR.pf), -0.04, 0.06),
      est: { f, sb, ag, pf },
    };
  }
  // ---------- the Mirror: what the table thinks of you ----------
  // Each bot's memory of you is a Beta posterior: Beta(n0 x prior + hits, n0 x (1 - prior) + misses). Its mean is
  // exactly the `est` readOnYou plays by, so what you see here IS what drives its adaptation.
  // Confidence that you're above a typical player = P(rate > prior) = 1 - I_prior(a, b) (same math as a case file).
  // Example: Rico (attent 0.75 -> n0 = 18.5) saw you fold 14 of 20 times: a = 18.5 x 0.45 + 14 = 22.3,
  // b = 18.5 x 0.55 + 6 = 16.2, mean 58%, P(rate > 45%) = 95% -> "Rico: you fold too much, 95% sure".
  // What it does about it is the sign of the matching readOnYou term (bluffHero, vbHero, needHero).
  const MIRROR = {
    fold: { hi: 'you fold too much', lo: 'you hardly ever fold', doHi: 'bluffs you more', doLo: 'stops bluffing you and value-bets thinner' },
    sdBluff: { hi: 'you bluff a lot', lo: 'you only bet when you have it', doHi: 'calls your bets lighter', doLo: 'folds more to your bets' },
    aggr: { hi: 'you bet and raise a lot', lo: "you're passive", doHi: 'calls your bets lighter', doLo: 'folds more to your bets' },
    pf: { hi: 'you fold to raises before the flop', lo: 'you defend against preflop raises', doHi: 'raises your blinds wider from late position', doLo: 'opens tighter into you' },
  };
  function beliefsOf(b) {
    if (!b || !b.mem || b.noMemory) return [];
    const n0 = 6 + 50 * (1 - b.tr.attent);
    return Object.keys(MIRROR).map(k => {
      const m = isPair(b.mem[k]) ? b.mem[k] : [0, 0], a = n0 * PRIOR[k] + m[0], bb = n0 * (1 - PRIOR[k]) + m[1];
      const pHi = 1 - E.ibeta(PRIOR[k], a, bb), side = pHi >= 0.5 ? 'hi' : 'lo';
      return { k, side, est: a / (a + bb), conf: side === 'hi' ? pHi : 1 - pHi, n: m[0] + m[1], prior: PRIOR[k],
        text: MIRROR[k][side], does: side === 'hi' ? MIRROR[k].doHi : MIRROR[k].doLo, name: b.name, id: b.id };
    });
  }
  // The table's strongest beliefs: each bot's most confident one (70%+ sure, from 5+ observations), top 4.
  function mirrorTop() {
    const bots = G ? G.ids.slice(1).map(botById).filter(Boolean) : BOTS;
    return bots.map(b => beliefsOf(b).filter(x => x.n >= 5 && x.conf >= 0.7).sort((x, y) => y.conf - x.conf)[0])
      .filter(Boolean).sort((x, y) => y.conf - x.conf).slice(0, 4);
  }

  // Every bot at the table watches what you do.
  function memObs(k, hit) {
    for (let p = 1; p < G.n; p++) { const b = botOf(p); if (b && b.mem && b.mem[k]) b.mem[k][hit ? 0 : 1]++; }
  }
  const moodOf = b => clamp(0.5 * (b.mood.drift || 0) + (b.mood.tilt || 0), -0.6, 1);
  // After every hand: the drift takes a small random step back toward 0 (a mean-reverting random walk:
  // drift = 0.92 x drift + 0.08 x noise). A big loss (40bb+) or losing a showdown with two pair or better adds
  // tilt in proportion to the bot's tiltiness; tilt then fades by 15% a hand (exponential decay).
  // Returns the bots whose tilt just jumped, so one of them can grumble about it.
  function updateMoods(showdown, scores) {
    const jumped = [];
    for (let p = 1; p < G.n; p++) {
      const b = botOf(p);
      if (!b || !b.mood) continue;
      if (b.arch === 'shark') continue; // the Shark doesn't tilt
      const loss = (G.start[p] - G.stacks[p]) / BB;
      const beat = showdown && live(p) && G.result.winners.indexOf(p) < 0 && E.categoryOf(scores[p]) >= 2;
      b.mood.drift = 0.92 * (b.mood.drift || 0) + 0.08 * E.randn();
      b.mood.tilt = 0.85 * (b.mood.tilt || 0);
      // hands since its last big loss (25bb+), for the "goes wild after losing a big pot" habit
      b.mood.since = loss >= 25 ? 0 : Math.min(99, (Number.isFinite(b.mood.since) ? b.mood.since : 99) + 1);
      // the tilt secret: a near-maximal tiltiness that kicks in from 25bb; its decoy barely tilts at all
      const sxt = b.sec && b.sec.sx ? b.sec.sx.tilt : 0, tiltiness = sxt > 0 ? 0.95 : sxt < 0 ? 0.05 : b.tr.tilt;
      if (loss >= (sxt > 0 ? 25 : 40) || beat) {
        const before = b.mood.tilt;
        b.mood.tilt = clamp(b.mood.tilt + tiltiness * (0.15 + Math.min(0.4, loss / 150)) + (sxt > 0 && loss >= 25 ? 0.15 : 0), 0, 1);
        if (b.mood.tilt >= 0.3 && b.mood.tilt - before >= 0.15) jumped.push({ p, loss, beat });
      }
    }
    return jumped;
  }
  // The equity a bot needs to continue facing a bet: base + sens * pot odds (+ pre on the first street).
  const botNeed = (bot, po, street) => Math.min(0.82, bot.base + bot.sens * po + (street === 0 ? bot.pre : 0));

  // THE bot's rule, as the chance of each action. botAct rolls a die against it; the spot model reads the
  // same numbers to ask "which hands would this bot play like that?". ctx = what the bot faces (spotCtx).
  //  Nothing to call: value hands (adj above valueBet) bet with chance max(aggr, bluff); anything else bluffs at `bluff`.
  //  Facing a bet: strong hands (adj above reraise) raise with chance aggr, otherwise call if adj is above need;
  //  below `need` it folds, except a sliver of bluff-raises (bluff x 0.25).
  // Bluffing into a crowd is rarer: bluff is divided by the number of opponents.
  //
  // Soft cutoffs (logit quantal response, a standard model of bounded rationality): real people don't flip from
  // "always fold" to "always call" at one exact equity. Instead of "adj >= need", the bot continues with chance
  //   P = 1 / (1 + exp(-(adj - need) / s))
  // At adj = need that's 50%. s ("softness") comes from the bot's sloppiness: s = 0.02 means 2 points of equity
  // above the line already gives 73%, and 6 points gives 95%. As s shrinks to 0 this becomes the old hard cutoff.
  // The same curve replaces the valueBet and reraise cutoffs. The three action chances still add up to 1.
  //
  // Context (every term is 0 when the field is missing, so a plain spot plays like the basic rule):
  //  need: +2 points per extra opponent, -2 in position, -12 x how pot-committed it is (chips in / chips it had),
  //        +4 per pot of overbet beyond pot-size, -2 x board wetness (draws hang on), plus its read on you (needHero),
  //        +5 per raise beyond the first this street (facing a re-raise means strength; the re-raise line moves the same)
  //  value bets: 4 points thinner on a wet board (charge the draws), plus its read on you (vbHero)
  //  bluffs: x1.25 in position, x1.6 on a scare card, x its read on you (bluffHero). On the river, bluffs come from
  //          the bottom of its range (missed draws) and hands with some showdown value check instead.
  //  traps: with a monster on the flop or turn it sometimes checks (slow) and then check-raises more often.
  const sig = (x, s) => 1 / (1 + Math.exp(-x / s));
  // THE rule the bot plays by: its archetype's rule (archPolicy), blended with a baseline by the stakes.
  //   probs = (1 - a) x archetype + a x balanced       (Casino, High Roller: harder to exploit)
  //   probs = (1 - f) x archetype + f x fish           (Basement, Dorm: easier to beat)
  // Never in a spot one of its secrets covers: there it plays its archetype rule untouched, so every secret stays
  // true at every rung (benchmark.js "secrets" checks this). Both baselines also add up to 1, so the blend does too.
  // Example: archetype {fold .2, call .5, raise .3}, balanced {fold .5, call .4, raise .1}, a = 0.35:
  // fold .65 x .2 + .35 x .5 = .305, call .465, raise .23 (sums to 1).
  function botPolicy(bot, adj, ctx) {
    if (bot.arch === 'shark') return sharkPolicy(bot, adj, ctx);
    const pr = archPolicy(bot, adj, ctx), a = bot.blend || 0, f = bot.fish || 0;
    // in a secret's own spot it plays its archetype rule with Card Room noise and a Card Room-strength read on you, so no
    // rung can flip a secret (the High Roller's stronger counter-exploitation would otherwise cancel a push)
    // (one exception: its blind steal vs a fit-or-fold you keeps the stakes' strength, unless the steal could loosen a
    // "folds almost every hand" secret or a "plays too many hands" decoy; benchmark.js "secrets" checks the rest)
    if (secretSpot(bot.sx, ctx)) {
      if (!((bot.s0 > 0 && bot.s0 !== bot.s) || bot.hero1)) return pr;
      const sx = bot.sx || {}, keepSteal = ctx.street === 0 && !(sx.tightPre > 0 || sx.loosePre < 0) && bot.hero1;
      return archPolicy(Object.assign({}, bot, bot.hero1 || {}, { s: bot.s0 > 0 ? bot.s0 : bot.s }, keepSteal ? { steal: Math.max(bot.steal || 0, bot.hero1.steal || 0) } : {}), adj, ctx);
    }
    let out = pr;
    if (a || f) {
      const base = a ? sharkPolicy(bot, adj, ctx) : fishPolicy(bot, adj, ctx), w = a || f;
      out = { raise: (1 - w) * pr.raise + w * base.raise, call: (1 - w) * pr.call + w * base.call, fold: (1 - w) * pr.fold + w * base.fold, line: pr.line };
    }
    return out;
  }
  // The fish: plays like a beginner. Calls whenever it has a bit of something (adj above 0.22 + a quarter of the pot
  // odds), raises only with a monster (adj 0.8+), bets its strong hands half the time and almost never bluffs.
  // Honest value betting beats it; bluffing it doesn't (it calls).
  function fishPolicy(bot, adj, ctx) {
    const s = 0.04;
    if (ctx.toCall <= 0) {
      if (!ctx.canRaise) return { raise: 0, call: 1, fold: 0 };
      const r = 0.5 * sig(adj - 0.66, s) + 0.02;
      return { raise: r, call: 1 - r, fold: 0 };
    }
    const c = sig(adj - (0.22 + 0.25 * ctx.po), s), v = ctx.canRaise ? 0.5 * sig(adj - 0.8, s) : 0;
    return { raise: c * v, call: c * (1 - v), fold: 1 - c };
  }
  // Is this a spot one of the bot's secrets is about (a push or a pull lives there)? Then the stakes blend stays out.
  function secretSpot(sx, ctx) {
    if (!sx) return false;
    const st = ctx.street, owe = ctx.toCall > 0, has = k => !!sx[k];
    if (st === 0) return has('loosePre') || has('tightPre') || has('tilt') || has('raisePre');
    if (ctx.cbet && has('cbet')) return true;
    if (ctx.barrel && has('giveUp')) return true;
    if (st >= 2 && !owe && ctx.scare && has('scareBet')) return true;
    if (st === 1 && owe && has('flopCalls')) return true;
    if (owe && ctx.checked && has('checkRaise')) return true;
    if (owe && ctx.raisedBack && has('foldsToRaise')) return true;
    if (st === 3 && owe && (has('lightCall') || (has('riverFold') && (ctx.bet || 0) >= 0.5))) return true;
    if (st === 3 && !owe && has('riverBluff')) return true;
    if ((st === 1 || st === 2) && !owe && has('slowPlay')) return true;
    if (st === 2 && owe && sx.riverBluff > 0) return true; // a river bluffer floats the turn to get there
    return false;
  }
  function archPolicy(bot, adj, ctx) {
    const s = bot.s > 0 ? bot.s : 0.03, st = ctx.street, wet = ctx.wet || 0;

    let bluff = bot.bluff / ctx.opps * (ctx.ip ? 1.25 : 1) * (ctx.scare ? 1.6 : 1) * (ctx.heroIn && bot.bluffHero ? bot.bluffHero : 1);
    // the "bluffs the river a lot" secret puts a floor under its river bluffing (45% before the weak-hand curve, which also reaches medium hands)
    if (st === 3) bluff = bot.sx && bot.sx.riverBluff > 0 ? Math.max(bluff, 0.45) * (bot.riverBluff || 1) * 2 * sig(0.5 - adj, 0.06)
      : bluff * (bot.riverBluff || 1) * 2 * sig(0.38 - adj, 0.06);
    bluff = Math.min(0.9, bluff);
    const sx = bot.sx || {};
    if (ctx.toCall <= 0) {
      if (!ctx.canRaise) return { raise: 0, call: 1, fold: 0 };
      const vl = bot.valueBet - 0.04 * wet + (ctx.heroIn && bot.vbHero ? bot.vbHero : 0);
      const v = sig(adj - vl, s);
      let r = v * Math.max(bot.aggr, bluff) + (1 - v) * bluff;
      if ((st === 1 || st === 2) && bot.slow) r *= 1 - 0.8 * bot.slow * sig(adj - bot.reraise, s); // slow-play a monster
      // secrets (see CLAIMS): a push makes the habit true, a pull keeps a decoy false
      if (ctx.cbet && sx.cbet) r = sx.cbet > 0 ? Math.max(r, 0.88) : Math.min(r, 0.4);
      if (ctx.barrel && sx.giveUp) r = sx.giveUp > 0 ? r * 0.2 : Math.max(r, 0.6);
      if (st >= 2 && ctx.scare && sx.scareBet) r = sx.scareBet > 0 ? Math.max(r, 0.7) : r * 0.5;
      return { raise: r, call: 1 - r, fold: 0, line: vl };
    }
    let need = botNeed(bot, ctx.po, st) + 0.02 * (ctx.opps - 1) - (ctx.ip ? 0.02 : 0) - 0.12 * (ctx.commit || 0)
      + 0.04 * Math.max(0, (ctx.bet || 0) - 1) - 0.02 * wet + (ctx.vsHero && bot.needHero ? bot.needHero : 0)
      + 0.05 * Math.max(0, (ctx.raises || 0) - 1); // a re-raise (2nd raise this street) usually means strength: +5 points each
    if (st === 1 && sx.flopCalls) need += sx.flopCalls > 0 ? -0.18 : 0.27; // margins widened in the hard-mode run: blending on earlier streets changes who gets here
    if (st === 2 && sx.riverBluff > 0) need -= 0.08; // a river bluffer floats the turn, so it gets there with air
    if (st === 3 && (ctx.bet || 0) >= 0.5 && sx.riverFold) need += sx.riverFold > 0 ? 0.62 : -0.08;
    if (st === 3 && sx.lightCall) need += sx.lightCall > 0 ? -0.34 : 0.22;
    if (st > 0 && ctx.raisedBack) need += 0.06; // it bet and got raised: that raise means strength, so it continues a bit less
    if (st > 0 && ctx.raisedBack && sx.foldsToRaise) need += sx.foldsToRaise > 0 ? 0.55 : -0.10;
    need = Math.max(0.05, Math.min(0.85, need));
    let sliver = ctx.canRaise ? bluff * 0.25 : 0;
    let aggr = ctx.checked && bot.slow ? Math.min(0.95, bot.aggr + 0.8 * bot.slow) : bot.aggr; // check-raise
    if (st > 0 && ctx.checked && ctx.canRaise && sx.checkRaise > 0) { sliver = Math.max(sliver, 0.55); aggr = Math.max(aggr, 0.9); }
    const c = sig(adj - need, s);                            // chance it's good enough to continue
    // its read on you moves the re-raise line too: against an honest bettor it only re-raises with more
    // preflop with nobody raised yet ("first in") it opens with a raise above its `open` line instead (real players raise
    // their good hands first in rather than limp them; this is what makes c-bet spots happen)
    // vs a player who folds to raises a lot (still to act), it opens wider to steal: the open line drops by bot.steal
    const rr = (st === 0 && ctx.firstIn && bot.open ? bot.open - (ctx.heroIn && ctx.ip && bot.steal ? bot.steal : 0) : bot.reraise) + (ctx.vsHero && bot.needHero ? 1.5 * bot.needHero : 0)
      + 0.05 * Math.max(0, (ctx.raises || 0) - 1); // re-raising a re-raise takes more
    const v = ctx.canRaise ? sig(adj - rr, s) : 0;          // chance it's strong enough to raise for value
    const rStay = st > 0 && ctx.checked && ctx.canRaise && sx.checkRaise > 0 ? Math.max(v * aggr, 0.35) : v * aggr; // raises among the hands that continue
    const rLow = v * Math.max(aggr, sliver) + (1 - v) * sliver; // raises among the hands below `need`
    let pr = { raise: c * rStay + (1 - c) * rLow, call: c * (1 - rStay), fold: (1 - c) * (1 - rLow), line: rr };
    // Scaling the raise share: the raises taken away become calls (limping) or are split back over call and fold.
    if (st > 0 && ctx.checked && ctx.canRaise && sx.checkRaise < 0) pr = moveRaise(pr, 0.4, false);
    // "raises almost every hand it plays": before the flop, 85% of its calls become raises (same hands, it just raises
    // them); its decoy turns 60% of its raises into calls. How often it plays doesn't move, only how it enters.
    // Example: fold .70, call .20, raise .10 -> push: raise .10 + .85 x .20 = .27, call .03 (90% of its entries raise).
    if (st === 0 && ctx.canRaise && sx.raisePre) pr = sx.raisePre > 0 ? { raise: pr.raise + 0.85 * pr.call, call: 0.15 * pr.call, fold: pr.fold, line: pr.line } : moveRaise(pr, 0.4, true);
    return pr;
  }
  // Multiply the raise chance by f. Removed raises become calls (toCall = true) or spread over call and fold in their
  // current ratio; added raises come out of call and fold the same way. The three chances still add up to 1.
  function moveRaise(pr, f, toCall) {
    const r2 = Math.min(1, pr.raise * f), d = pr.raise - r2, rest = pr.call + pr.fold;
    if (toCall && d > 0) return { raise: r2, call: pr.call + d, fold: pr.fold, line: pr.line };
    if (rest <= 0) return pr;
    return { raise: r2, call: Math.max(0, pr.call + d * pr.call / rest), fold: Math.max(0, pr.fold + d * pr.fold / rest), line: pr.line };
  }

  // ---------- secrets: every bot has 3-4 hidden habits you can prove ----------
  // A claim is a habit you can check from what you see at the table. Each one says exactly:
  //  spot  which moments count as evidence      hit  what counts as the habit showing      thr  the line
  // The claim is TRUE when the bot's real hit rate is above thr.
  // Example: "Folds to big river bets": every river bet of half the pot or more that the bot faces is a spot,
  // a fold is a hit, and the claim is true when it folds more than 45% of them.
  //  see: 'act'   = you always see it (every action at the table is public)
  //       'cards' = only counts when the bot's cards get shown (a showdown, or a peek at a folded hand)
  //  table: counts only at the full table (preflop habits look completely different heads-up)
  //  grp: the spot type, for the Playbook and the exploit tracker
  // "Strong" / "weak" for a shown hand = the share of random hands it beats on the final board (showStrength):
  // strong is 70%+, weak is under 50%.
  const CLAIMS = {
    loosePre: { t: 'Plays too many hands', thr: 0.40, see: 'act', table: true, grp: 'pre',
      spot: 'Every full-table hand it is dealt', hit: 'it puts money in voluntarily', say: 'Loose players enter with weak hands. Value-bet them thinner and bluff them less.' },
    raisePre: { t: 'Raises almost every hand it plays', thr: 0.55, see: 'act', grp: 'pre',
      spot: 'Every hand it puts money in voluntarily before the flop', hit: 'it raises at some point before the flop (not just calls or limps)', say: 'It raises its whole range, so a raise from it is not always a monster. Call its opens wider in position.' },
    tightPre: { t: 'Folds almost every hand preflop', thr: 0.80, see: 'act', table: true, grp: 'pre',
      spot: 'Every full-table hand it is dealt', hit: 'it folds without putting money in', say: 'When a tight player finally plays, believe it. Steal its blinds.' },
    cbet: { t: 'C-bets almost every flop', thr: 0.70, see: 'act', grp: 'flop',
      spot: 'It raised preflop and can bet the flop first', hit: 'it bets', say: 'A c-bet that comes every time means nothing. Call or raise it lighter.' },
    giveUp: { t: 'Gives up on the turn after a called c-bet', thr: 0.60, see: 'act', grp: 'turn',
      spot: 'It bet the flop, got called, and can bet the turn', hit: 'it checks', say: 'Float its flop bet. When it checks the turn, bet and take it.' },
    flopCalls: { t: 'Never folds the flop', thr: 0.70, see: 'act', table: true, grp: 'flop',
      spot: 'It faces a bet on the flop', hit: 'it calls or raises', say: "Don't bluff it on the flop. Bet your good hands bigger." },
    checkRaise: { t: 'Check-raises a lot', thr: 0.25, see: 'act', grp: 'post',
      spot: 'It checked, then faces a bet on the same street', hit: 'it raises', say: 'Bet less often into its checks; check behind more.' },
    foldsToRaise: { t: 'Folds when someone raises its bet', thr: 0.30, see: 'act', grp: 'post',
      spot: 'It bet after the flop, then faces a raise', hit: 'it folds', say: 'Raise its bets as a bluff more often.' },
    riverFold: { t: 'Folds to big river bets', thr: 0.45, see: 'act', grp: 'river',
      spot: 'It faces a river bet of half the pot or more', hit: 'it folds', say: 'Bluff big on the river. It gives up too often.' },
    riverBluff: { t: 'Bluffs the river a lot', thr: 0.30, see: 'cards', grp: 'river',
      spot: 'It bets the river and its cards get shown', hit: 'the hand is weak', say: 'Call its river bets lighter.' },
    lightCall: { t: 'Pays off river bets light', thr: 0.45, see: 'cards', table: true, grp: 'river',
      spot: 'It calls a river bet (cards shown at showdown)', hit: 'it called with a weak hand (beats under 60%)', say: 'Value-bet the river thinner; never bluff it.' },
    slowPlay: { t: 'Slow-plays big hands', thr: 0.45, see: 'cards', grp: 'post',
      spot: 'It can bet the flop or turn holding a monster (cards shown later)', hit: 'it checks', say: 'Its checks are not weakness. Be careful betting into them.' },
    overbetNuts: { t: 'Overbets only with the nuts', thr: 0.50, see: 'cards', grp: 'size',
      spot: 'It bets more than the pot and its cards get shown', hit: 'the hand beats 85%+ of hands', say: 'Fold to its overbets unless you can beat a monster.' },
    scareBet: { t: 'Bets whenever a scary card hits', thr: 0.50, see: 'act', grp: 'post',
      spot: 'A scare card hits the turn or river and it can bet first', hit: 'it bets', say: 'Its scare-card bets are often bluffs. Call more.' },
    tilt: { t: 'Goes wild after losing a big pot', thr: 0.50, see: 'act', table: true, grp: 'tilt',
      spot: 'The 4 full-table hands after it loses 25bb+ in one hand', hit: 'it plays the hand', say: 'Right after a big loss, value-bet it relentlessly.' },
    // the physical tells (one of these is real for every bot; the others are noise everyone shows sometimes)
    tankStrong: { t: 'Tanks (thinks long) with a strong hand', thr: 0.48, see: 'cards', grp: 'tell', ch: 'tank', dir: 1,
      spot: 'A hand where it thought long and its cards got shown', hit: 'the hand is strong', say: 'When it tanks, it has it. Fold more.' },
    tankWeak: { t: 'Tanks when it is weak', thr: 0.58, see: 'cards', grp: 'tell', ch: 'tank', dir: -1,
      spot: 'A hand where it thought long and its cards got shown', hit: 'the hand is weak', say: 'A long think means trouble. Pressure it.' },
    sizeStrong: { t: 'Big bets mean a big hand', thr: 0.60, see: 'cards', grp: 'tell', ch: 'size', dir: 1,
      spot: 'It bets 85%+ of the pot and its cards get shown', hit: 'the hand is strong', say: 'Respect its big bets; call its small ones.' },
    sizeWeak: { t: 'Big bets are often bluffs', thr: 0.50, see: 'cards', grp: 'tell', ch: 'size', dir: -1,
      spot: 'It bets 85%+ of the pot and its cards get shown', hit: 'the hand is weak', say: 'Its big bets are air more often. Call them.' },
    chatStrong: { t: 'Gets chatty with a big hand', thr: 0.48, see: 'cards', grp: 'tell', ch: 'chat', dir: 1,
      spot: 'A hand where it chatted and its cards got shown', hit: 'the hand is strong', say: 'Chatty means strong. Get out of its way.' },
    chatWeak: { t: 'Gets chatty when it is bluffing', thr: 0.58, see: 'cards', grp: 'tell', ch: 'chat', dir: -1,
      spot: 'A hand where it chatted and its cards got shown', hit: 'the hand is weak', say: 'Chatty means scared. Call it down.' },
    fiddleStrong: { t: 'Fiddles with chips when strong', thr: 0.48, see: 'cards', grp: 'tell', ch: 'fiddle', dir: 1,
      spot: 'A hand where it fiddled with its chips and its cards got shown', hit: 'the hand is strong', say: 'Chip-fiddling means a hand. Fold your bluff-catchers.' },
    fiddleWeak: { t: 'Fiddles with chips when weak', thr: 0.58, see: 'cards', grp: 'tell', ch: 'fiddle', dir: -1,
      spot: 'A hand where it fiddled with its chips and its cards got shown', hit: 'the hand is weak', say: 'Chip-fiddling is nerves. Bet into it.' },
  };
  // The measured average rate of each claim, [as a real secret, as a decoy], pooled over every bot in the last
  // benchmark.js "secrets" run (16 tables x 4,000 hands + heads-up). Used only to steady a bot's TRUE rate when it has
  // played few spots (see trueRate). sizeWeak was never a decoy in that run, so its decoy average is the line minus 10.
  const CLAIM_AVG = { loosePre: [0.757, 0.187], tightPre: [0.895, 0.245], cbet: [0.884, 0.176], giveUp: [0.914, 0.237],
    flopCalls: [0.972, 0.392], checkRaise: [0.532, 0.054], foldsToRaise: [0.501, 0.033], riverFold: [0.624, 0.142],
    riverBluff: [0.488, 0.036], lightCall: [0.574, 0.129], slowPlay: [0.811, 0.143], overbetNuts: [0.930, 0.227],
    scareBet: [0.744, 0.089], tilt: [0.889, 0.121], tankStrong: [0.678, 0.312], tankWeak: [0.740, 0.479],
    sizeStrong: [0.875, 0.475], sizeWeak: [0.689, 0.40], chatStrong: [0.718, 0.299], chatWeak: [0.748, 0.494],
    fiddleStrong: [0.702, 0.314], fiddleWeak: [0.742, 0.497] };
  // How often each claim's spot comes up that you can SEE: spots per 100 full-table hands, from benchmark.js "freq"
  // (Card Room). The case file shows it so you can pick a fast case. Example: "plays too many hands" = 100 (every hand).
  const SPOTS_PER_100 = { cbet: 8, chatStrong: 13, chatWeak: 8, checkRaise: 21, fiddleStrong: 11, fiddleWeak: 10, flopCalls: 24, foldsToRaise: 12,
    giveUp: 7, lightCall: 7, loosePre: 100, overbetNuts: 4, raisePre: 23, riverBluff: 13, riverFold: 12, scareBet: 13, sizeStrong: 4,
    sizeWeak: 4, slowPlay: 5, tankStrong: 15, tankWeak: 14, tightPre: 100, tilt: 33 };
  const spotsLine = k => { const n = SPOTS_PER_100[k]; return n == null ? '' : n >= 100 ? 'a spot every hand' : `about ${n} spots per 100 hands`; };
  const TELL_CH = ['tank', 'size', 'chat', 'fiddle'];
  const tellClaim = (ch, dir) => Object.keys(CLAIMS).find(k => CLAIMS[k].ch === ch && CLAIMS[k].dir === dir);
  // Which habits fit which archetype as TRUE secrets. A decoy comes from the other archetypes' habits, so it
  // sounds plausible but this bot doesn't have it.
  const ALLOW = {
    nit: ['tightPre', 'raisePre', 'riverFold', 'giveUp', 'slowPlay', 'overbetNuts', 'cbet'],
    maniac: ['loosePre', 'raisePre', 'riverBluff', 'cbet', 'checkRaise', 'scareBet', 'tilt', 'flopCalls', 'lightCall'],
    station: ['loosePre', 'flopCalls', 'lightCall', 'slowPlay', 'tilt', 'giveUp'],
    regular: ['raisePre', 'cbet', 'giveUp', 'checkRaise', 'foldsToRaise', 'riverFold', 'scareBet', 'slowPlay', 'overbetNuts', 'riverBluff'],
  };
  // Never shown together: they contradict each other, so one would give the other away.
  // Never decoys for that archetype: its natural play already comes close to the line (measured in benchmark.js
  // "secrets"). A nit only ever shows strong hands, so "big bets mean a big hand" would look true for it anyway.
  const NO_DECOY = { nit: ['sizeStrong', 'fiddleStrong', 'chatStrong', 'tankStrong', 'raisePre'], station: ['sizeStrong', 'overbetNuts'], maniac: [], regular: ['sizeStrong', 'tightPre'] };
  const CONFLICT = [['loosePre', 'tightPre'], ['riverFold', 'lightCall'], ['overbetNuts', 'sizeStrong', 'sizeWeak'], ['flopCalls', 'foldsToRaise']];
  const clash = (a, b) => a === b || CONFLICT.some(g => g.indexOf(a) >= 0 && g.indexOf(b) >= 0);
  // How loud a real tell is (1 = the default). Tests and the tuning benchmark turn it up and down.
  let TELL_STR = 1;
  // Old twists map onto the matching secret, so a saved table keeps its character.
  const TWIST_SECRET = { riverBluffer: 'riverBluff', trapper: 'slowPlay' };
  // The easy secret: every bot gets one real habit whose spot comes up nearly every time it plays and whose real rate
  // sits far from its line, so a player who opens the right case can crack it within a session (fix A, tilt-tower run).
  // A loose bot plays too many hands (a spot every full-table hand); a tight or solid bot raises almost every hand it
  // plays (a spot every time it enters). Heads-up there is no "plays too many hands" (full table only), so heads-up
  // suspects get the raising habit; the station has no heads-up easy habit, so it is never the daily suspect.
  // The case file never says which one is easy: it shows how often each spot comes up (SPOTS_PER_100) and you choose.
  const EASY = { nit: 'raisePre', regular: 'raisePre', station: 'loosePre', maniac: 'loosePre' };
  const EASY_HU = { nit: 'raisePre', regular: 'raisePre', maniac: 'raisePre' };

  // Pick a bot's secrets. Deterministic: the same bot id always gets the same secrets (seeded from its id).
  //  1 real tell (a channel and a direction: a reverse tell means the signal shows up when it is WEAK)
  //  2-3 habits from its archetype's list (a twist's habit first), never two that contradict each other
  //  2 decoys: plausible habits it does NOT have (one from another archetype's list, one more habit or a fake tell)
  // sx: what each claim does to its play: +1 = make it true (a push in botPolicy), -1 = keep it false (a pull).
  function deriveSecrets(bot, huOnly) {
    if (!bot || bot.arch === 'shark') return null;
    const r = E.makeRng(E.hash32('secrets:' + bot.id));
    const ok = k => !(huOnly && CLAIMS[k].table);
    // A tight bot (looseness under 0.45, whatever its archetype) only shows strong hands and rarely reaches the river
    // with air, so it can't truly "bluff the river a lot" or "fold to raises", and strong-tell decoys would look true.
    const tight = bot.arch === 'nit' || bot.tr.loose < 0.45;
    const noDecoy = tight ? NO_DECOY.nit.concat(NO_DECOY[bot.arch]) : NO_DECOY[bot.arch];
    const okTrue = k => ok(k) && !(tight && (k === 'riverBluff' || k === 'foldsToRaise'));
    const ch = bot.twist === 'sizeTell' ? 'size' : TELL_CH[Math.floor(r() * TELL_CH.length)];
    // a maniac bets big with air so often that its size tell can only run backwards (big bets = bluffs)
    // and a tight bot only bets real hands, so its size tell can only run forwards (big bets = big hands)
    const tightTell = bot.arch === 'nit' || bot.tr.loose < 0.45;
    const dir = ch === 'size' && bot.arch === 'maniac' ? (r(), -1) : ch === 'size' && tightTell ? (r(), 1) : r() < 0.3 ? -1 : 1;
    const truth = [tellClaim(ch, dir)];
    const want = 2 + (r() < 0.5 ? 1 : 0);
    const pool = E.shuffle(ALLOW[bot.arch].filter(okTrue), r);
    const forced = TWIST_SECRET[bot.twist];
    if (forced && pool.indexOf(forced) >= 0) { pool.splice(pool.indexOf(forced), 1); pool.unshift(forced); }
    const easy = (huOnly ? EASY_HU : EASY)[bot.arch];
    if (easy && pool.indexOf(easy) >= 0) { pool.splice(pool.indexOf(easy), 1); pool.unshift(easy); }
    for (const k of pool) if (truth.length < want + 1 && truth.every(t => !clash(t, k))) truth.push(k);
    const others = E.shuffle(Object.keys(ALLOW).filter(a => a !== bot.arch).reduce((a, x) => a.concat(ALLOW[x]), [])
      .filter((k, i, a) => a.indexOf(k) === i && ALLOW[bot.arch].indexOf(k) < 0 && noDecoy.indexOf(k) < 0 && ok(k)), r);
    const decoys = [];
    // the "plays too many hands" decoy pull makes a bot tighter, which would starve a true river-bluff or fold-to-raise habit
    const fits = k => truth.concat(decoys).every(t => !clash(t, k)) && !(k === 'loosePre' && truth.some(t => t === 'riverBluff' || t === 'foldsToRaise'));
    for (const k of others) if (decoys.length < 1 && fits(k)) decoys.push(k);
    // second decoy: half the time a fake tell on another channel, else another habit
    if (r() < 0.5) {
      const fc = E.shuffle(TELL_CH.filter(c => c !== ch), r)[0], fk = tellClaim(fc, r() < 0.5 ? 1 : -1);
      if (noDecoy.indexOf(fk) < 0 && truth.concat(decoys).every(t => !clash(t, fk))) decoys.push(fk);
    }
    for (const k of others) if (decoys.length < 2 && fits(k)) decoys.push(k);
    // still short (a tight bot with few safe habits left): a fake tell on any other channel
    for (const c of E.shuffle(TELL_CH.filter(x => x !== ch), r)) for (const d of [1, -1]) {
      const fk = tellClaim(c, d);
      if (decoys.length < 2 && noDecoy.indexOf(fk) < 0 && decoys.every(x => CLAIMS[x].ch !== c) && fits(fk)) decoys.push(fk);
    }
    const sx = {};
    truth.forEach(k => { sx[k] = 1; });
    decoys.forEach(k => { sx[k] = -1; });
    // listed in a fixed shuffled order, so the truths are not always first
    const claims = E.shuffle(truth.map(k => ({ k, t: true })).concat(decoys.map(k => ({ k, t: false }))), r);
    return { claims, tell: { ch, dir }, sx, easy: easy && sx[easy] > 0 ? easy : null };
  }
  // The first three minutes: on a new player's very first table, the calling station is the easy read. Its first
  // listed secret is "Plays too many hands": evidence every single hand, and its real rate (about 86%, benchmark.js
  // "secrets") is far above the 45% line, so the case turns strong in roughly 15 hands. The rest of its file stays normal.
  function makeStarter(bots) {
    const b = bots.find(x => x.arch === 'station');
    if (!b || !b.sec) return;
    const s = b.sec, tell = s.claims.find(c => c.t && CLAIMS[c.k].ch);
    let truths = s.claims.filter(c => c.t && !CLAIMS[c.k].ch && c.k !== 'loosePre').slice(0, 1);
    let decoys = s.claims.filter(c => !c.t && !clash(c.k, 'loosePre') && truths.every(t => !clash(t.k, c.k)));
    for (const k of ['scareBet', 'checkRaise', 'riverFold']) if (decoys.length < 2 && !decoys.some(d => d.k === k) && truths.every(t => !clash(t.k, k))) decoys.push({ k, t: false });
    decoys = decoys.slice(0, 2);
    const claims = [{ k: 'loosePre', t: true }].concat(truths, tell ? [tell] : [], decoys.slice(0, 1), decoys.slice(1));
    const sx = {};
    claims.forEach(c => { sx[c.k] = c.t ? 1 : -1; });
    b.sec = { claims, tell: s.tell, sx, easy: 'loosePre' };
    b.starter = true;
  }
  const validSecrets = s => isObj(s) && Array.isArray(s.claims) && s.claims.every(c => isObj(c) && !!CLAIMS[c.k] && typeof c.t === 'boolean') &&
    isObj(s.tell) && TELL_CH.indexOf(s.tell.ch) >= 0 && (s.tell.dir === 1 || s.tell.dir === -1) && isObj(s.sx);

  // The pushes and pulls that are fixed for the whole hand (the street-by-street ones live in botPolicy).
  // Applied after mood, so a tilted or cold bot still keeps its secrets (benchmark.js checks this).
  function secretEff(e, b) {
    const sx = (b.sec && b.sec.sx) || {}, tilt = (b.mood && b.mood.tilt) || 0;
    e.sx = sx;
    // preflop habits only need a nudge: the archetypes already sit on the right side of these lines (benchmark.js "stats")
    // (and never above 0.04: the easiest secret must hold even for the tightest station, measured at 38% vs its 40% line)
    if (sx.loosePre > 0) e.pre = Math.min(e.pre - (b.arch === 'maniac' ? 0.15 : 0.05), 0.04); else if (sx.loosePre < 0) e.pre += 0.04; // maniacs: 0.15 since every maniac carries this as its easy secret (tilt-tower run)
    if (b.starter && sx.loosePre > 0) e.pre -= 0.10; // the first-ever table's easy read: clearly loose, so the 10 spots an accusation needs usually already make a strong case (benchmark.js crackpace)
    // a tight bot's secret also cancels mood's preflop loosening (botEff took 0.05 x mood off pre), so tilt can't flip it
    if (sx.tightPre > 0) e.pre += 0.06 + Math.max(0, 0.05 * (e.mood || 0)); // 0.06: moody hands measured 78.7% vs the 80% line at 0.04 else if (sx.tightPre < 0) e.pre -= 0.03;
    if (sx.riverBluff > 0) e.riverBluff = Math.max(e.riverBluff || 1, 2.6); else if (sx.riverBluff < 0) e.riverBluff = 0.3;
    if (sx.slowPlay > 0) e.slow = 0.75; else if (sx.slowPlay < 0) e.slow = 0;
    if (sx.tilt > 0) { e.pre -= 0.30 * tilt; e.base -= 0.04 * tilt; } // 0.30 since the tighter preflop lines (realism bands) of this run
    else if (sx.tilt < 0 && b.mood && b.mood.since <= 3) e.pre += 0.08; // its decoy: tightens up after a big loss
    const t = b.sec ? b.sec.tell : null;
    e.tell = t;
    e.sizeTell = t && t.ch === 'size' ? 1.4 * t.dir * TELL_STR : 0;
  }

  // How strong a hand is on a board: the share of random hands it beats there (with any cards still to come).
  // Cached per hand, so evidence checks don't redo the work.
  function strengthAt(p, nBoard) {
    const key = p + ':' + nBoard;
    if (!G.strC) G.strC = {};
    if (G.strC[key] == null) G.strC[key] = E.equityVsRandom(G.hole[p], G.board.slice(0, nBoard), plo() ? 120 : 300, 1);
    return G.strC[key];
  }
  // The evidence one hand gives about each claim, for bot seat p. Returns [{k, hit, seen}]:
  // seen = you could see it (always for actions; for 'cards' claims only if its cards got shown).
  // With all = true it also returns spots you could NOT see (the hidden truth, for the tests and benchmarks).
  function claimSpots(p, all) {
    const out = [], shownCards = G.reveal[p] || !!(G.peeked && G.peeked[p]); // a showdown, or a peek you paid for
    const tbl = G.n >= 4, acts = G.acts.filter(a => a.p === p);
    let curSt = 0; // the street of the spot being booked (hand-level habits count as preflop)
    const add = (k, hit, cards) => { if (CLAIMS[k].table && !tbl) return; const seen = !cards || shownCards; if (seen || all) out.push({ k, hit: !!hit, seen, street: curSt }); };
    const fin = () => strengthAt(p, G.board.length);
    if (tbl) {
      add('loosePre', G.vp[p]); add('tightPre', !G.vp[p]);
      if (G.postLoss && G.postLoss[p]) add('tilt', G.vp[p]);
    }
    if (G.vp[p]) add('raisePre', acts.some(a => a.street === 0 && a.type === 'raise'));
    let tank = false, chat = false, fiddle = false, big = false;
    for (const a of acts) {
      const c = a.ctx, st = a.street, owe = c.toCall > 0;
      curSt = st;
      if (st === 1 && c.cbet && c.canRaise) add('cbet', a.type === 'raise');
      if (st === 2 && c.barrel && c.canRaise) add('giveUp', a.type !== 'raise');
      if (st === 1 && owe) add('flopCalls', a.type !== 'fold');
      if (st > 0 && owe && c.checked && c.canRaise) add('checkRaise', a.type === 'raise');
      if (st > 0 && owe && c.raisedBack) add('foldsToRaise', a.type === 'fold');
      if (st === 3 && owe && c.bet >= 0.5) add('riverFold', a.type === 'fold');
      if (st >= 2 && !owe && c.scare && c.canRaise) add('scareBet', a.type === 'raise');
      if (st === 3 && a.type === 'raise' && (shownCards || all)) add('riverBluff', fin() < 0.5, true);
      if (st === 3 && a.type === 'call' && owe && (shownCards || all)) add('lightCall', fin() < 0.6, true);
      if ((st === 1 || st === 2) && !owe && c.canRaise && (shownCards || all) && strengthAt(p, BOARD_AT[st]) >= 0.85) add('slowPlay', a.type !== 'raise', true);
      if (st > 0 && a.type === 'raise' && a.frac > 1.0 && (shownCards || all)) add('overbetNuts', fin() >= 0.85, true);
      if (a.sig) { tank = tank || a.sig.tank; chat = chat || a.sig.chat; fiddle = fiddle || a.sig.fiddle; }
      if (st > 0 && a.type === 'raise' && a.frac >= 0.85) big = true;
    }
    curSt = 1;
    if (shownCards || all) {
      const s = (tank || chat || fiddle || big) ? fin() : 0;
      const tellPair = (on, ch) => { if (on) { add(tellClaim(ch, 1), s >= 0.7, true); add(tellClaim(ch, -1), s < 0.5, true); } };
      tellPair(tank, 'tank'); tellPair(chat, 'chat'); tellPair(fiddle, 'fiddle'); tellPair(big, 'size');
    }
    return out;
  }
  // The hidden truth, for tests and benchmarks only: every spot of every claim, seen or not (switched off in play).
  let TRUTH = null;
  function logTruth() {
    if (!TRUTH) return;
    for (let p = 1; p < G.n; p++) {
      const b = botOf(p);
      if (!b.sec) continue;
      const tilted = !!G.eff[p] && G.eff[p].mood >= 0.2; // a hand it played rattled or running hot
      const T0 = TRUTH[b.id] || (TRUTH[b.id] = {});
      for (const s of claimSpots(p, true)) {
        const t = T0[s.k] || (T0[s.k] = { all: [0, 0], seen: [0, 0], tilt: [0, 0] });
        t.all[s.hit ? 0 : 1]++;
        if (s.seen) t.seen[s.hit ? 0 : 1]++;
        if (tilted) t.tilt[s.hit ? 0 : 1]++;
      }
    }
  }

  // ---------- case files and accusations ----------
  // Your case file on each bot (saved, keyed by bot id): only what YOU could see.
  //  ev[k] = [hits, misses] for each listed claim     cracked[k] = how you cracked it, and what it has paid you since
  //  locked[k] = hand count until a wrong claim reopens     wrong = wrong accusations     opened = you looked at it
  let CASES = store.get('tells_cases', {});
  if (!isObj(CASES)) CASES = {};
  const saveCases = () => store.set('tells_cases', CASES);
  function caseOf(id) {
    let c = CASES[id];
    if (!isObj(c)) c = CASES[id] = {};
    if (!isObj(c.ev)) c.ev = {};
    for (const k of Object.keys(c.ev)) if (!CLAIMS[k] || !isPair(c.ev[k])) delete c.ev[k];
    if (!isObj(c.cracked)) c.cracked = {};
    for (const k of Object.keys(c.cracked)) { const x = c.cracked[k]; if (!CLAIMS[k] || !isObj(x) || !Number.isFinite(x.exploit)) delete c.cracked[k]; }
    if (!isObj(c.locked)) c.locked = {};
    for (const k of Object.keys(c.locked)) if (!Number.isFinite(c.locked[k])) delete c.locked[k];
    if (!Number.isFinite(c.wrong)) c.wrong = 0;
    if (!Number.isFinite(c.seen)) c.seen = 0;
    c.opened = c.opened === true;
    // open[k] = the hand you opened a case on claim k (evidence only counts while it's open; max 2 open per bot)
    if (!isObj(c.open)) c.open = {};
    for (const k of Object.keys(c.open)) if (!CLAIMS[k] || !Number.isFinite(c.open[k])) delete c.open[k];
    // hid[k] = [hits, spots] over EVERY spot the bot played, seen or not (the hidden truth behind "its true rate")
    if (!isObj(c.hid)) c.hid = {};
    for (const k of Object.keys(c.hid)) if (!CLAIMS[k] || !isPair(c.hid[k])) delete c.hid[k];
    // last[k] = how your last accusation on k came out (shown after it resolves: posterior, true rate, your guess)
    if (!isObj(c.last)) c.last = {};
    return c;
  }
  const MAX_OPEN = 2;
  // Open a case on one claim. From now on its evidence counts. Only 2 at a time per bot, so picking matters:
  // the decoys are listed right next to the real habits.
  function openClaim(id, k) {
    const b = botById(id);
    if (!b || !b.sec || !b.sec.claims.some(x => x.k === k)) return { ok: false, why: 'Not a claim in this case file.' };
    const c = caseOf(id);
    if (c.cracked[k]) return { ok: false, why: 'Already cracked.' };
    if (c.open[k] != null) return { ok: true };
    const lockLeft = c.locked[k] ? c.locked[k] - W.stats.hands : 0;
    if (lockLeft > 0) return { ok: false, why: `Locked for ${lockLeft} more hand${lockLeft === 1 ? '' : 's'}.` };
    if (Object.keys(c.open).length >= MAX_OPEN) return { ok: false, why: `${MAX_OPEN} cases open on ${b.name}. Close one first.` };
    c.open[k] = W.stats.hands; c.ev[k] = [0, 0]; c.opened = true;
    saveCases();
    return { ok: true };
  }
  // Close a case: its evidence is thrown away (reopening starts from zero).
  function closeClaim(id, k) {
    const c = caseOf(id);
    delete c.open[k]; delete c.ev[k];
    saveCases();
  }
  // Book this hand's evidence into each bot's case file, and the chips a cracked secret helped you win.
  //  - every spot (seen or not) goes into the hidden ledger c.hid (for "its true rate", shown only after you accuse)
  //  - spots you could SEE count as evidence only on claims you have a case open on
  // Exploit bb: in a hand where a cracked secret's spot came up and you were still making decisions at that point,
  // the hand's result counts toward that secret ("This secret has paid you +38bb"). Can be negative: honest.
  // Prove it: the second half of a cracked secret's bounty pays when you WIN a pot (chips up this hand) in a hand where
  // that secret's spot came up and you were still deciding, within 15 hands of the accusation. Otherwise it lapses.
  function caseBook(onlyP, cardsOnly) {
    const delta = (G.stacks[0] - G.start[0]) / BB;
    for (let p = 1; p < G.n; p++) {
      if (onlyP != null && p !== onlyP) continue;
      const b = botOf(p);
      if (!b.sec) continue;
      const c = caseOf(b.id), listed = b.sec.claims.map(x => x.k), paid = {};
      if (!cardsOnly) c.seen++;
      for (const s of claimSpots(p, !cardsOnly)) {
        if (listed.indexOf(s.k) < 0) continue;
        const card = CLAIMS[s.k].see === 'cards';
        if (cardsOnly && (!card || !s.seen)) continue;
        if (!cardsOnly) { const h = c.hid[s.k] || (c.hid[s.k] = [0, 0]); h[0] += s.hit ? 1 : 0; h[1]++; }
        if (!s.seen) continue;
        if (c.open[s.k] != null) { const e = c.ev[s.k] || (c.ev[s.k] = [0, 0]); e[s.hit ? 0 : 1]++; }
        const cr = c.cracked[s.k];
        if (cr && !paid[s.k] && G.decisions.some(d => d.street >= s.street)) {
          paid[s.k] = true; cr.exploit += delta; cr.hands++; if (SESSION) SESSION.exploit += delta;
          if (cr.proofUntil != null && !cr.proved && delta > 0 && W.stats.hands + 1 <= cr.proofUntil) {
            cr.proved = true; cr.proofUntil = null;
            settleBounty(cr.owed * BB);
            G.proofMsg = `Proved it: that read on ${b.name} just won you a pot. The other ${bbn(cr.owed * BB)}bb of the bounty is yours.`;
          }
        }
      }
      if (!cardsOnly) for (const k of Object.keys(c.cracked)) { // lapsed proofs: the other half is gone
        const cr = c.cracked[k];
        if (cr.proofUntil != null && !cr.proved && W.stats.hands + 1 > cr.proofUntil) { cr.proofUntil = null; cr.lapsed = true; }
      }
    }
    saveCases();
  }
  // Its TRUE rate, the number you try to name when you accuse. Every spot it played (including the ones you could not
  // see), steadied by 20 spots' worth of the measured average for that kind of habit, so a bot with very few spots
  // doesn't get a wild number:  true = (hits + 20 x avg) / (spots + 20)
  // Example: it folded 30 of 50 big river bets in all, and real "folds to big river bets" secrets average 62.4%:
  // (30 + 20 x 0.624) / (50 + 20) = 42.5 / 70 = 60.7%.
  function trueRate(b, k) {
    const c = caseOf(b.id), h = c.hid[k] || [0, 0], x = b.sec.claims.find(y => y.k === k);
    const avg = (CLAIM_AVG[k] || [0.6, 0.2])[x && x.t ? 0 : 1];
    return (h[0] + 20 * avg) / (h[1] + 20);
  }
  // The stake and the prize. Hidden from you until the accusation resolves (you judge the evidence yourself):
  //  tier from the posterior P(rate > line) of the evidence in your open case: above 0.9 pays 1x, 0.75-0.9 2x, a hunch 3x
  //  closeness of your estimate to its true rate: q = max(0, 1 - |guess - true| / 0.30); the prize is x(0.5 + q)
  //  prize = 4bb x tier x (0.5 + q), half paid now, half when you prove it (see caseBook). The stake is always 16bb.
  // Example: posterior 0.81 (2x), you say 60%, true rate 68%: q = 1 - 0.08 / 0.30 = 0.73, prize = 4 x 2 x 1.23 = 9.9bb.
  // Why guessing doesn't pay: about 62% of listed claims are real; a blind hunch (3x) with a fair estimate (x1) and no
  // proof pays 0.62 x 6 - 0.38 x 16 = -2.4bb. A strong case (right ~97%) with a fair estimate, proved:
  // 0.97 x 4 - 0.03 x 16 = +3.4bb. Evidence and a good number are what make accusing pay.
  const BOUNTY_BB = 4, STAKE_BB = 16, PROOF_HANDS = 15;
  // You need 10 spots of evidence before you can accuse (the tutorial excepted). Why: with a flat prior, 2 hits out of 2
  // already give P(rate > 45%) = 1 - 0.45^3 = 91%, so a lucky streak would look like proof. After 10 spots a streak
  // that short no longer decides the case: 10 of 10 from a decoy that really does it 30% of the time happens 0.3^10 = 0.0006%.
  const MIN_EV = 10;
  const closeness = (guess, truth) => Math.max(0, 1 - Math.abs(guess - truth) / 0.30);
  function caseClaims(b) {
    const c = caseOf(b.id), hand = W.stats.hands;
    return b.sec.claims.map(x => {
      const cl = CLAIMS[x.k], e = c.ev[x.k] || [0, 0], n = e[0] + e[1];
      const post = E.claimPosterior(e[0], e[1], cl.thr), tier = E.bountyTier(post);
      const lockLeft = c.locked[x.k] ? Math.max(0, c.locked[x.k] - hand) : 0;
      return { k: x.k, cl, hits: e[0], n, post, tier, prize: BOUNTY_BB * tier.mult, stake: STAKE_BB, open: c.open[x.k] != null,
        cracked: c.cracked[x.k] || null, lockLeft, last: c.last[x.k] || null };
    });
  }
  // Accuse a bot of a habit, naming your estimate of its real rate (0..1). Needs an open case on that claim.
  // Truth is checked against its hidden secret. Right: CRACKED, half the prize now, half when you prove it.
  // Wrong: the stake is lost, the case closes and the claim locks for 20 hands. Chips move between hands (settleBounty).
  function accuse(id, k, guess) {
    const b = botById(id);
    if (!b || !b.sec) return { ok: false, why: 'Nothing to crack here.' };
    const row = caseClaims(b).find(r => r.k === k);
    if (!row) return { ok: false, why: 'Not a claim in this case file.' };
    if (row.cracked) return { ok: false, why: 'Already cracked.' };
    if (row.lockLeft > 0) return { ok: false, why: `Locked for ${row.lockLeft} more hand${row.lockLeft === 1 ? '' : 's'}.` };
    if (!row.open) return { ok: false, why: 'Open a case on it first.' };
    if (row.n < MIN_EV && !(G && G.mode === 'tutor')) return { ok: false, why: `Collect ${MIN_EV} spots first (you have ${row.n}).` };
    const myChips = G && !G.over ? G.stacks[0] : W.stacks.you;
    if (myChips + W.pendBounty < row.stake * BB) return { ok: false, why: `You need ${row.stake}bb to stake on this.` };
    if (!Number.isFinite(guess)) guess = row.n ? row.hits / row.n : row.cl.thr;
    guess = clamp(guess, 0, 1);
    const c = caseOf(id), truth = b.sec.claims.find(x => x.k === k).t, tr = trueRate(b, k), q = closeness(guess, tr);
    // whole chips only (1 chip = 0.5bb): the prize rounds to the nearest 0.5bb, the first half rounds down to a chip
    const prize = Math.round(BOUNTY_BB * row.tier.mult * (0.5 + q) * BB) / BB, half = Math.floor(prize * BB / 2) / BB;
    // the lesson, once it's over: what your evidence really said, and what the bot really does
    const lesson = `Your evidence: ${row.hits} of ${row.n} spots, so P(real) was ${pct(row.post)}${row.post > 0.9 ? '' : row.post >= 0.75 ? ' (a decent case)' : ' (a hunch)'}. ` +
      `Its true rate: ${pct(tr)} (line ${pct(row.cl.thr)}); you said ${pct(guess)}.` +
      (row.n < 10 ? ` ${row.n} spot${row.n === 1 ? '' : 's'} can land far from the truth by luck alone.` : Math.abs(guess - tr) > 0.15 ? ' Small samples wobble: the true rate sits where most of the evidence points, not at the last few spots.' : '');
    c.last[k] = { right: truth, post: row.post, hits: row.hits, n: row.n, guess, tr, q, at: W.stats.hands };
    delete c.open[k];
    let res;
    if (truth) {
      if (G && G.mode === 'tower' && TW.run) TW.run.cracked++;
      c.cracked[k] = { at: W.stats.hands, handsIn: c.seen, post: row.post, mult: row.tier.mult, pay: prize, paid: half, owed: prize - half,
        proofUntil: W.stats.hands + PROOF_HANDS, proved: false, guess, tr, exploit: 0, hands: 0 };
      settleBounty(half * BB);
      res = { ok: true, right: true, prize, paid: half, line: `CRACKED. ${row.cl.say}` };
      if (TUT && id === TUTOR_BOT.id) TUT.cracked = true;
      if (CLAIM_RULE[k]) unlock(CLAIM_RULE[k], 'case file');
      if (row.cl.ch) unlock('tellLR', 'case file');
      if (row.post > 0.9) unlock('sampleSize', 'case file');
      saveFilm();
      if (DAILY_BOT && id === DAILY_BOT.id && DAILY && !DAILY.done && b.sec.claims.filter(x => x.t).every(x => c.cracked[x.k])) finishDaily('cracked');
    } else {
      c.locked[k] = W.stats.hands + 20; c.wrong++; delete c.ev[k];
      settleBounty(-row.stake * BB);
      res = { ok: true, right: false, stake: row.stake,
        line: row.n < 10 ? `Bad read. ${row.n} spot${row.n === 1 ? '' : 's'} isn't a pattern.` : 'Bad read. The numbers weren\x27t there.' };
    }
    c.opened = true;
    if (SESSION) (SESSION.accus || (SESSION.accus = [])).push({ id, k, right: res.right, post: row.post, handsIn: c.seen, mult: row.tier.mult, q });
    saveCases(); saveWallet();
    return Object.assign(res, { post: row.post, mult: row.tier.mult, tr, guess, q, lesson });
  }
  // Chips from the house: right now between hands, or at the next deal if a hand is running (chips in play can't move).
  // A lost stake never takes more than you have.
  function settleBounty(amt) {
    if (G && !G.over) { W.pendBounty += amt; return; }
    const real = Math.max(amt, -W.stacks.you);
    W.stacks.you += real; W.bounty += real; bankAdd(real);
    if (G && G.over) { G.stacks[0] += real; G.start[0] += real; }
    saveWallet();
  }
  function settlePending() {
    if (!W.pendBounty) return;
    const real = Math.max(W.pendBounty, -W.stacks.you);
    W.stacks.you += real; W.bounty += real; W.pendBounty = 0; bankAdd(real);
    saveWallet();
  }

  // ---------- live math and peeks: what each rung lets you see while a hand runs ----------
  // The live math is the grader's verdict while the hand is still going: the button glow, the coach line ("needed 31%"),
  // the coloured decision dots, the skill tick and the sound cue. Basement and Dorm: free. Card Room and Casino: hidden
  // until you buy it for this hand (0.5bb, paid to the house). High Roller: only after the hand. The recap is always free.
  // The daily case and the tutorial always show it.
  const MATH_COST = 1; // chips (0.5bb)
  function liveMath() {
    if (!G) return true;
    if (G.mode === 'tower' && hasHeat('nohud')) return false;
    if (G.over || G.mode === 'daily' || G.mode === 'tutor') return true;
    const h = RUNG().hud;
    return h === 'free' || (h === 'buy' && !!G.mathBought);
  }
  function buyMath() {
    if (!G || G.over || G.mathBought || RUNG().hud !== 'buy') return false;
    G.mathBought = true;
    settleBounty(-MATH_COST); // mid-hand: settles at the next deal like any house chips
    if (SESSION) SESSION.math = (SESSION.math || 0) + 1;
    render();
    return true;
  }
  // Peeks: folded hands stay face down (real poker). A few times a session you can spend a peek to see one folded hand
  // once the hand is over: the cards count as evidence for that bot's case file (and your reads) like a showdown.
  const peeksLeft = () => Math.max(0, (G && (G.mode === 'daily' || G.mode === 'tutor') ? 3 : RUNG().peeks) - ((SESSION && SESSION.peeks) || 0));
  function peek(p) {
    if (!G || !G.over || !G.folded[p] || p === 0 || (G.peeked && G.peeked[p]) || peeksLeft() <= 0) return false;
    if (!G.peeked) G.peeked = [];
    G.peeked[p] = true;
    if (SESSION) SESSION.peeks = (SESSION.peeks || 0) + 1;
    caseBook(p, true); // its cards are now evidence (card claims only; actions were already booked)
    for (const r of resolveReads()) if (r.done && r.fresh) { G.msg += ' ' + r.line; L(r.line); }
    const h = H[0];
    if (h && h.hid === G.hid) { (h.mucked || (h.mucked = [])).push({ name: nameOf(p), cards: G.hole[p].map(E.cardStr).join(' ') }); saveHist(); }
    render();
    return true;
  }

  // ---------- call your shot: "Bluff" or "Has it" when a bot bets big into you ----------
  // Shown after the flop when you face a bet of half the pot or more from a bot. Optional, never blocks: tap a chip once
  // for "lean" (65% sure), twice for "sure" (90%). Truth = the bot's own intent flag (botDecide: value when its hand was
  // above its value line, else a bluff). A read only counts once its cards are shown (showdown or the mucked-card flip).
  function shotSpot() {
    if (!G || G.over || G.turn !== 0 || G.street === 0) return null;
    const owe = toCallFor(0), p = G.aggressor;
    if (owe <= 0 || p == null || p === 0 || owe / Math.max(1, G.pot - owe) < 0.5) return null;
    let ai = -1;
    for (let i = G.acts.length - 1; i >= 0; i--) if (G.acts[i].p === p && G.acts[i].type === 'raise') { ai = i; break; }
    return ai < 0 ? null : { p, ai };
  }
  function setRead(pick) {
    const s = shotSpot();
    if (!s) return;
    if (!G.shots) G.shots = [];
    const cur = G.shots.find(x => x.ai === s.ai);
    if (!cur) G.shots.push({ p: s.p, ai: s.ai, pick, conf: 0.65, street: G.street, pot: G.pot });
    else if (cur.pick !== pick) { cur.pick = pick; cur.conf = 0.65; }
    else if (cur.conf < 0.9) cur.conf = 0.9;
    else G.shots.splice(G.shots.indexOf(cur), 1); // third tap: take it back
    render();
  }
  // What a shown hand was, in a couple of words: "7-high", "a pair of nines", "two pair".
  function handWord(p) {
    const sc = E.evalHand(G.hole[p], G.board), c = E.categoryOf(sc), top = Math.floor(sc / 28561) % 13;
    if (c === 0) return `${rankCh(top)}-high`;
    if (c === 1) return `a pair of ${RANK_WORD[top]}`;
    return ([4, 5, 6, 8].indexOf(c) >= 0 ? 'a ' : '') + E.CAT_NAMES[c].toLowerCase();
  }
  // Brier: your forecast of "bluff" is your confidence if you said Bluff, or 1 - confidence if you said Has it.
  function resolveReads() {
    const out = [];
    for (const s of G.shots || []) {
      if (s.resolved) { out.push({ s, done: true, right: s.right, line: s.line, fresh: false }); continue; } // already counted (a peek re-runs this)
      const shown = G.reveal[s.p] || !!(G.peeked && G.peeked[s.p]), a = G.acts[s.ai];
      if (!shown || !a || !a.intent) { out.push({ s, done: false }); continue; }
      const truth = a.intent, right = (s.pick === 'bluff') === (truth === 'bluff');
      const f = s.pick === 'bluff' ? s.conf : 1 - s.conf, o = truth === 'bluff' ? 1 : 0;
      const R = W.reads, id = G.ids[s.p];
      R.n++; if (right) R.right++; R.brier += (f - o) * (f - o);
      const pb = R.bots[id] || (R.bots[id] = [0, 0]); pb[0] += right ? 1 : 0; pb[1]++;
      const pc = s.conf >= 0.9 ? R.sure : R.lean; pc[0] += right ? 1 : 0; pc[1]++;
      if (G.mode === 'daily' && DAILY && !DAILY.done) { DAILY.reads[1]++; if (right) DAILY.reads[0]++; }
      skillHit('reads', right);
      if (R.n >= 5) unlock('calibration', 'reads');
      if (SESSION) {
        const S = SESSION.reads || (SESSION.reads = { n: 0, right: 0, brier: 0, best: null });
        S.n++; if (right) S.right++; S.brier += (f - o) * (f - o);
        if (right && (!S.best || s.pot > S.best.pot)) S.best = { name: nameOf(s.p), word: handWord(s.p), truth, pot: s.pot / BB, sure: s.conf >= 0.9 };
      }
      const hw = handWord(s.p);
      s.resolved = true; s.right = right;
      out.push({ s, done: true, right, fresh: true, line: s.line = right ? `Called it: ${truth === 'bluff' ? hw + ' bluff' : hw + ', value'}.` : `Missed it: ${nameOf(s.p)} ${truth === 'bluff' ? 'was bluffing with ' + hw : 'had ' + hw}.` });
    }
    G.readRes = out;
    if (out.some(r => r.done)) saveWallet();
    return out;
  }
  const readsSummary = R => R.n ? { acc: R.right / R.n, brier: R.brier / R.n, n: R.n } : { acc: null, brier: null, n: 0 };

  // ---------- the daily case ----------
  // One suspect per date, the same for everyone: the date seeds the bot (archetype, traits, look, secrets) and every
  // hand's deck (hand #n of today's case deals the same cards on every machine). Heads-up, so only heads-up secrets.
  // Ends when you crack every secret, after 100 hands, or when you close it. One ranked try per date; replays are
  // marked unranked. Works offline: nothing leaves the browser except the share text you copy yourself.
  const DAILY_EPOCH = Date.UTC(2026, 10, 1), DAILY_MAX = 100;
  const pad2 = x => (x < 10 ? '0' : '') + x;
  function todayStr(d) { d = d || new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  // Case number: days since 1 Nov 2026, plus one. Example: 2026-11-23 -> #23.
  const dailyNum = ds => Math.round((Date.UTC(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10)) - DAILY_EPOCH) / 86400000) + 1;
  function makeDailyBot(ds) {
    const seed = E.hash32('daily:' + ds), r = E.makeRng(seed);
    // never the station: it has no heads-up easy habit (see EASY_HU), and the daily case needs one crackable in ~60 hands
    const DA = ['nit', 'maniac', 'regular'], arch = DA[Math.floor(r() * DA.length)], name = NAMES[Math.floor(r() * NAMES.length)];
    const bot = genBot(arch, r, seed, 0, name);
    bot.id = 'daily-' + ds.replace(/-/g, '');
    bot.sec = deriveSecrets(bot, true); // heads-up only claims, seeded by the id: the same for everyone today
    return bot;
  }
  // The deck for hand i of a date's case: a fixed shuffle (seeded by the date and the hand number).
  const dailyDeck = (ds, i) => E.shuffle(E.newDeck(), E.makeRng(E.hash32('deck:' + ds + ':' + i)));
  let DAILY = store.get('tells_daily', null), DAILY_BOT = null;
  const saveDaily = () => store.set('tells_daily', DAILY);
  function ensureDaily() {
    const ds = todayStr();
    const okSaved = isObj(DAILY) && DAILY.date === ds && Number.isFinite(DAILY.hands) && isObj(DAILY.bot) && isObj(DAILY.bot.mem);
    if (!okSaved) {
      if (isObj(DAILY) && typeof DAILY.botId === 'string') { leave(DAILY.botId); delete CASES[DAILY.botId]; delete D[DAILY.botId]; saveWallet(); }
      const b = makeDailyBot(ds);
      DAILY = { date: ds, num: dailyNum(ds), botId: b.id, bot: { mood: b.mood, mem: b.mem }, hands: 0, startNet: null, done: false,
        ranked: true, tries: 1, reads: [0, 0], result: null };
      saveDaily();
    }
    if (!DAILY_BOT || DAILY_BOT.id !== DAILY.botId) {
      DAILY_BOT = makeDailyBot(ds);
      DAILY_BOT.mood = DAILY.bot.mood; DAILY_BOT.mem = DAILY.bot.mem; // its mood and memory of you live in the save
      if (!['fold', 'sdBluff', 'aggr'].every(k => isPair(DAILY_BOT.mem[k]))) DAILY_BOT.mem = { fold: [0, 0], sdBluff: [0, 0], aggr: [0, 0] };
      if (!isObj(DAILY_BOT.mood) || !Number.isFinite(DAILY_BOT.mood.drift)) DAILY_BOT.mood = { drift: 0, tilt: 0, since: 99 };
      DAILY.bot = { mood: DAILY_BOT.mood, mem: DAILY_BOT.mem };
    }
    return DAILY;
  }
  // Share text, e.g. "TELLS #42 · Cracked 3/4 in 58 hands · 🟩🟩🟨⬛ · Reads 7/10 · +31bb"
  //  🟩 cracked on a strong case   🟨 cracked on a decent case or a hunch   ⬛ not cracked
  function dailyShare() {
    const d = DAILY, b = DAILY_BOT;
    if (!d || !b) return '';
    const c = caseOf(b.id), truths = b.sec.claims.filter(x => x.t);
    const sq = truths.map(x => { const cr = c.cracked[x.k]; return !cr ? '⬛' : cr.mult === 1 ? '🟩' : '🟨'; }).join('');
    const nCr = truths.filter(x => c.cracked[x.k]).length;
    const last = Math.max(0, ...truths.map(x => c.cracked[x.k] ? c.cracked[x.k].handsIn : 0));
    const net = d.result ? d.result.net : (W.stacks.you + W.pendBounty - W.buyins.you) / BB - (d.startNet || 0);
    return `TELLS #${d.num}${d.ranked ? '' : ' (replay)'} · Cracked ${nCr}/${truths.length} in ${nCr === truths.length ? last : d.hands} hands · ${sq} · ` +
      `Reads ${d.reads[0]}/${d.reads[1]} · ${net >= 0 ? '+' : ''}${Math.round(net)}bb`;
  }
  function finishDaily(why) {
    const d = DAILY;
    if (!d || d.done) return;
    d.done = true;
    d.result = { why, net: (W.stacks.you + W.pendBounty - W.buyins.you) / BB - (d.startNet || 0), hands: d.hands };
    d.share = dailyShare();
    saveDaily();
  }
  // A replay: same suspect, same decks, a fresh case file. Not ranked.
  function replayDaily() {
    ensureDaily();
    const b = DAILY_BOT;
    delete CASES[b.id]; saveCases();
    Object.assign(DAILY, { hands: 0, startNet: null, done: false, ranked: false, tries: (DAILY.tries || 1) + 1, reads: [0, 0], result: null, share: null });
    saveDaily();
  }
  // After each daily hand: count it, and close the case when it's cracked or out of hands.
  function dailyAfterHand() {
    const d = DAILY, b = DAILY_BOT;
    if (!d || d.done || !b) return;
    d.hands++;
    const c = caseOf(b.id), truths = b.sec.claims.filter(x => x.t);
    if (truths.every(x => c.cracked[x.k])) finishDaily('cracked');
    else if (d.hands >= DAILY_MAX) finishDaily('time');
    saveDaily();
  }

  // ---------- skills, the Playbook and the Film Room (spot bank + practice sessions) ----------
  // Ten skills. Eight are "where you were": street x (first to act / facing a bet). Plus sizing (any spot where you
  // raised) and reads (your Bluff / Has it calls). Each is a Beta posterior over graded decisions:
  //   good = green or yellow (not a mistake), bad = red.  Skill rate ~ Beta(1 + good, 1 + bad), exact 90% range.
  const SKILLS = {
    pre_open: 'Preflop, first in', pre_face: 'Preflop, facing a raise', flop_first: 'Flop, betting first', flop_face: 'Flop, facing a bet',
    turn_first: 'Turn, betting first', turn_face: 'Turn, facing a bet', river_first: 'River, betting first', river_face: 'River, facing a bet',
    sizing: 'Bet sizing', reads: 'Reads (Bluff or Has it)',
  };
  const SK_LIST = Object.keys(SKILLS);
  const skillOf = (street, owe, raises) => street === 0 ? (raises > 0 ? 'pre_face' : 'pre_open') : ['', 'flop', 'turn', 'river'][street] + (owe > 0 ? '_face' : '_first');

  // The Playbook: rules that carry over to any poker game. Each unlocks the first time you get a spot of its type right.
  const BOOK = [
    { id: 'potOdds', t: 'Call when your equity beats the price.', why: 'Pot odds = call / (pot + call). Above that, calling wins over time: 10 into 20 needs 25%.' },
    { id: 'foldBad', t: 'Folding a bad price is a winning play.', why: 'Every chip you don\x27t lose on a bad call counts the same as a chip you win.' },
    { id: 'breakEven', t: 'A bluff needs folds: bet / (pot + bet).', why: 'A half-pot bluff needs 33% folds, a pot-size bluff 50%. Fewer folds and it loses.' },
    { id: 'bluffRatio', t: 'Balanced river bets: about 1 bluff for every 2 value bets.', why: 'With a pot-size bet a caller needs 33%, and a 1-in-3 bluff rate leaves them exactly at break-even.' },
    { id: 'valueBet', t: 'Bet your good hands. A check gives free cards.', why: 'Worse hands that would have called pay you nothing when you check.' },
    { id: 'sizing', t: 'Size up for value against callers.', why: 'If they call anyway, the bigger bet wins more from the same hands.' },
    { id: 'position', t: 'In position you keep more of your equity.', why: 'Acting last you see their move first; out of position you keep about 85% of it.' },
    { id: 'multiway', t: 'Bluff less into a crowd.', why: 'Everyone has to fold: two players folding 60% each fold together only 36%.' },
    { id: 'sampleSize', t: 'A few hands isn\x27t a pattern.', why: '3 hits out of 4 still leaves the real rate anywhere from about 35% to 95%. Wait for the case.' },
    { id: 'leveling', t: 'Know what they think of you, then do the opposite.', why: 'If they think you fold, they bluff more: your calls get better. Thinking one level above them pays.' },
    { id: 'fundamentals', t: 'Against a balanced player, only fundamentals work.', why: 'The Shark has no habit to exploit. Pot odds, position and hand reading are all that\x27s left.' },
    { id: 'tellLR', t: 'A tell shifts the odds; it doesn\x27t settle them.', why: 'A real tell makes "strong" several times likelier (its likelihood ratio), never certain.' },
    { id: 'cbetLight', t: 'Call an always-c-bettor lighter.', why: 'If it bets every flop, its bet says nothing about its hand.' },
    { id: 'floatTurn', t: 'Float the flop, take it on the turn.', why: 'Players who give up after a called c-bet hand you the turn.' },
    { id: 'riverFolders', t: 'Bluff big into players who fold rivers.', why: 'If they fold more than bet / (pot + bet), the bluff prints.' },
    { id: 'callBluffers', t: 'Call river bluffers lighter.', why: 'Against more bluffs, a bluff-catcher wins more often than the price asks.' },
    { id: 'noBluffStation', t: 'Never bluff a calling station. Value-bet it.', why: 'A bluff needs folds; a station doesn\x27t fold. Thin value is where its chips go.' },
    { id: 'trapCheck', t: 'A trapper\x27s check is not weakness.', why: 'If it slow-plays monsters, betting into its checks walks into raises.' },
    { id: 'tiltWindow', t: 'Press right after a big loss.', why: 'A tilted player plays more hands, worse. That window closes after a few hands.' },
    { id: 'overbet', t: 'If its overbets are only the nuts, fold.', why: 'A size that only comes with monsters is a tell you can bet your stack on.' },
    { id: 'calibration', t: 'Say how sure you are, then check it.', why: 'The Brier score rewards honest confidence: being 90% sure and right 60% costs you.' },
  ];
  const CLAIM_RULE = { cbet: 'cbetLight', giveUp: 'floatTurn', riverFold: 'riverFolders', riverBluff: 'callBluffers', flopCalls: 'noBluffStation',
    lightCall: 'noBluffStation', loosePre: 'noBluffStation', slowPlay: 'trapCheck', checkRaise: 'trapCheck', tilt: 'tiltWindow', overbetNuts: 'overbet',
    foldsToRaise: 'riverFolders', scareBet: 'callBluffers', tightPre: 'position' };

  // Film Room state (key tells_film): the spot bank, session count, skills, Playbook, placement and retests.
  //  bank: spots you got wrong at the table (1bb+ mistakes), deduped, capped at 60, each with a Leitner box
  //  seen: signatures of every spot ever shown (so a retest only uses fresh ones)
  const filmBlank = () => ({ v: 1, sess: 0, bank: [], seen: [], skills: {}, book: {}, place: null, retests: [], sessions: [], offered: false });
  let FILM = store.get('tells_film', null);
  function validFilm() {
    if (!isObj(FILM) || FILM.v !== 1) FILM = filmBlank();
    const b = filmBlank();
    for (const k of Object.keys(b)) if (typeof FILM[k] !== typeof b[k] || Array.isArray(FILM[k]) !== Array.isArray(b[k])) FILM[k] = b[k];
    if (!Number.isFinite(FILM.sess)) FILM.sess = 0;
    FILM.bank = FILM.bank.filter(s => isObj(s) && typeof s.sig === 'string' && Array.isArray(s.opts) && Array.isArray(s.hole) && Number.isFinite(s.box) && Number.isFinite(s.due)).slice(0, BANK_MAX);
    FILM.seen = FILM.seen.filter(x => typeof x === 'string').slice(-SEEN_MAX);
    for (const k of Object.keys(FILM.skills)) if (!SKILLS[k] || !isPair(FILM.skills[k])) delete FILM.skills[k];
    if (FILM.place != null && !isObj(FILM.place)) FILM.place = null;
    FILM.retests = FILM.retests.filter(isObj).slice(-10);
  }
  const BANK_MAX = 60, SEEN_MAX = 500;
  const saveFilm = () => store.set('tells_film', FILM);
  validFilm();
  // A skill result from anywhere (table, Film Room, test). good = not a mistake.
  function skillHit(k, good) {
    if (!SKILLS[k]) return;
    const s = FILM.skills[k] || (FILM.skills[k] = [0, 0]);
    s[good ? 0 : 1]++;
  }
  function unlock(id, how) {
    if (FILM.book[id] || !BOOK.some(r => r.id === id)) return false;
    FILM.book[id] = { at: W.stats.hands, how };
    if (SESSION) (SESSION.book || (SESSION.book = [])).push(id);
    return true;
  }
  // Which Playbook rule a graded decision teaches (and unlocks when it was right).
  function ruleFor(d) {
    if (d.kind === 'fold' && d.grade !== 'bad') return d.opps > 1 ? 'multiway' : 'foldBad';
    if (d.kind === 'call' && d.grade !== 'bad') return 'potOdds';
    if (d.kind === 'bet' && d.eC != null && d.eC < 0.4 && d.grade === 'good') return d.street === 3 ? 'bluffRatio' : 'breakEven';
    if (d.kind === 'bet' && d.grade === 'good') return d.best === 'raise' && d.sizeOk ? 'sizing' : 'valueBet';
    if (d.street === 0 && d.grade === 'good') return 'position';
    return null;
  }
  // The Scouting report's numbers for one skill.
  function skillStat(k) {
    const s = FILM.skills[k] || [0, 0], st = betaStat(s);
    return { k, name: SKILLS[k], good: s[0], bad: s[1], n: s[0] + s[1], mean: st.mean, lo: st.lo, hi: st.hi };
  }
  // "Work on next": the weakest skill with enough evidence (10+ graded spots), ranked by its posterior mean.
  function workOnNext() {
    const st = SK_LIST.map(skillStat).filter(s => s.n >= 10 && s.k !== 'reads');
    return st.length ? st.sort((a, b) => a.mean - b.mean)[0] : null;
  }

  // ---- spots: what the Film Room shows ----
  // A spot freezes one decision: your cards, the board, the pot, what was owed, what happened so far, the bot (and a
  // snapshot of its playing numbers), and the EV of every option against that bot's real rule (from evalOptions).
  function snapSpot(A, src, extra) {
    const vill = A.bots.length ? A.bots[0] : 1, b = botOf(vill);
    const opts = A.opts.map(o => ({ key: o.key, kind: o.kind, name: o.kind === 'raise' ? (o.name === 'all-in' ? 'All-in' : o.name + ' ' + (G.maxBet > 0 ? 'raise' : 'bet')) : o.kind[0].toUpperCase() + o.kind.slice(1),
      ev: Math.round((o.ev - A.safe.ev) / BB * 100) / 100, se: Math.round((o.se || 0) / BB * 100) / 100 }));
    const s = { src, skill: skillOf(G.street, toCallFor(0), G.raises), street: G.street, botId: b.id, botName: b.name, arch: b.arch,
      eff: ['base', 'sens', 'valueBet', 'reraise', 'aggr', 'bluff', 'size'].reduce((o, k) => { o[k] = Math.round((G.eff[vill] || {})[k] * 1000) / 1000; return o; }, {}),
      hole: G.hole[0].slice(), board: G.board.slice(), pot: G.pot / BB, owe: toCallFor(0) / BB, stack: G.stacks[0] / BB, opps: A.opps,
      log: G.log.slice(1).slice(-7), opts, best: A.best.key, game: G.game };
    s.sig = [s.hole.slice().sort((x, y) => x - y).join('.'), s.board.join('.'), s.street, Math.round(s.owe * 2), s.botId].join('|');
    return Object.assign(s, extra || {});
  }
  // Bank a table mistake that cost a big blind or more. Same spot twice (same cards, board, street, price, bot) = once.
  function bankMistake(A, d) {
    if (d.grade !== 'bad' || d.loss < 1 || SANDBOX) return;
    const s = snapSpot(A, 'bank', { chosen: A.chosen.key, gap: Math.round(d.loss * 100) / 100, box: 1, due: FILM.sess + 1, t: Date.now() });
    if (FILM.bank.some(x => x.sig === s.sig)) return;
    FILM.bank.unshift(s);
    if (FILM.bank.length > BANK_MAX) FILM.bank.length = BANK_MAX; // oldest go first
    saveFilm();
  }
  // Leitner boxes: a missed spot comes back next session (box 1). Right once: back in 3 sessions (box 2); right
  // again: in 7 (box 3); right a third time: it graduates (leaves the bank). Wrong at any point: back to box 1.
  // Example: missed in session 4 -> due 5; right in 5 -> due 8; right in 8 -> due 15; right in 15 -> retired.
  const LEITNER = [0, 1, 3, 7];
  function leitner(s, right) {
    if (!right) { s.box = 1; s.due = FILM.sess + LEITNER[1]; return 'again'; }
    if (s.box >= 3) return 'retired';
    s.box++; s.due = FILM.sess + LEITNER[s.box];
    return 'later';
  }
  const dueSpots = () => FILM.bank.filter(s => s.due <= FILM.sess).sort((a, b) => a.due - b.due || b.gap - a.gap);

  // The sandbox: plays a practice hand with the real engine (real bots, real rules) and then puts EVERYTHING back:
  // wallet, reads, case files, history, session, bot moods and memories, the hand on the table. Nothing is saved.
  function sandbox(fn) {
    const keep = { W: JSON.stringify(W), D: JSON.stringify(D), C: JSON.stringify(CASES), H: H.slice(), S: JSON.stringify(SESSION), G, handId, mode, game,
      bots: BOTS.map(b => JSON.stringify([b.mem, b.mood])), grading, headless, talk: P.talk, botIters, coach, bub, feed: feed.slice(), F: JSON.stringify(FILM) };
    SANDBOX = true; grading = false; headless = true; P.talk = false; botIters = Math.min(botIters, 200);
    try { return fn(); } finally {
      W = JSON.parse(keep.W); D = JSON.parse(keep.D); CASES = JSON.parse(keep.C); H = keep.H; SESSION = JSON.parse(keep.S); FILM = JSON.parse(keep.F);
      G = keep.G; handId = keep.handId; mode = keep.mode; game = keep.game;
      BOTS.forEach((b, i) => { const x = JSON.parse(keep.bots[i]); b.mem = x[0]; b.mood = x[1]; });
      grading = keep.grading; headless = keep.headless; P.talk = keep.talk; botIters = keep.botIters; coach = keep.coach; bub = keep.bub; feed = keep.feed;
      SANDBOX = false;
    }
  }
  // Generate a fresh practice spot of skill `want` against table bot `bi`, heads-up, by playing real hands until that
  // situation comes up (you check or call along the way). Generated spots match how the bot really plays because
  // they ARE the bot playing. Returns null if it doesn't come up in 25 hands.
  function genSpot(want, bi, gameKind) {
    const notSeen = s => FILM.seen.indexOf(s.sig) < 0;
    return sandbox(() => {
      for (let tries = 0; tries < 80; tries++) { // low-rung bots raise less often, so some spots take more hands to show up
        mode = bi; game = gameKind || 'nlh'; G = null;
        if (W.stacks.you < START) { W.stacks.you += START; W.buyins.you += START; } // practice chips (rolled back after)
        newHand();
        let guard = 0;
        while (G && !G.over && ++guard < 80) {
          if (G.turn > 0) { const d = botDecide(G.turn); G.dec = d; G.botPending = false; act(d.p, d.type, d.to); continue; }
          if (G.turn !== 0) break; // an all-in runout: nothing to decide
          const owe = toCallFor(0), sk = skillOf(G.street, owe, G.raises);
          const sp = want === 'reads' ? shotSpot() : null;
          if ((want === 'reads' && sp) || (want !== 'reads' && (sk === want || (want === 'sizing' && G.street > 0 && owe === 0)))) {
            const A = evalOptions('call');
            if (want === 'sizing' && A.best.kind !== 'raise') { act(0, 'call'); continue; }
            const s = snapSpot(A, 'gen', want === 'reads' ? { skill: 'reads', intent: G.acts[sp.ai].intent, vhole: G.hole[sp.p].slice() } : { skill: want === 'sizing' ? 'sizing' : sk, vhole: G.hole[1].slice() });
            if (notSeen(s)) return s;
          }
          act(0, owe > 0 && owe > 0.6 * G.pot && E.rand() < 0.3 ? 'fold' : 'call');
        }
      }
      return null;
    });
  }
  // Grade an answer to a spot: the EV you gave up vs the best option, with the same rule as the table (gradeChoice).
  function gradeSpot(s, key) {
    const ch = s.opts.find(o => o.key === key), best = s.opts.find(o => o.key === s.best);
    if (!ch || !best) return null;
    const loss = Math.max(0, best.ev - ch.ev), se = ch === best ? 0 : Math.sqrt(best.se * best.se + ch.se * ch.se);
    return { grade: E.gradeChoice(loss * BB, se * BB, BB), loss, ch, best };
  }
  // A session: 8 spots, about 5 minutes. Due bank spots first (oldest due first), then fresh spots for the weakest
  // skill (or a spread of skills while there isn't enough evidence yet). Placement / retest: 12 fresh spots, 2 per
  // street situation where possible, never a spot you have seen before.
  let FILM_FOCUS = null;
  function buildSession(kind) {
    const out = [], n = kind === 'practice' ? 8 : 12;
    if (kind === 'practice') for (const s of dueSpots()) if (out.length < n) out.push(Object.assign({}, s, { bankRef: s.sig }));
    const weak = FILM_FOCUS ? { k: FILM_FOCUS } : workOnNext(), plan = []; // FILM_FOCUS: a drill picked from the tower's tombstone
    FILM_FOCUS = null;
    const spread = ['flop_face', 'river_face', 'turn_face', 'river_first', 'flop_first', 'pre_face', 'turn_first', 'reads', 'pre_open', 'sizing', 'river_face', 'flop_face'];
    for (let i = 0; plan.length < n - out.length; i++) plan.push(kind === 'practice' && weak && i % 3 !== 2 ? weak.k : spread[i % spread.length]);
    let guard = 0;
    for (const sk of plan) {
      if (++guard > 40) break;
      const s = genSpot(sk, Math.floor(E.rand() * BOTS.length));
      if (s && !out.some(x => x.sig === s.sig)) out.push(s);
    }
    return { kind, spots: out, i: 0, answers: [], t0: Date.now() };
  }
  // Record an answer: skills, Leitner, Playbook, the seen list. Returns what to show.
  function answerSpot(sess, key, read) {
    const s = sess.spots[sess.i];
    if (!s) return null;
    let g = null, right;
    if (s.skill === 'reads' && read) right = (read === 'bluff') === (s.intent === 'bluff');
    if (key) g = gradeSpot(s, key);
    if (right == null) right = g ? g.grade !== 'bad' : false;
    skillHit(s.skill, right);
    if (FILM.seen.indexOf(s.sig) < 0) { FILM.seen.push(s.sig); if (FILM.seen.length > SEEN_MAX) FILM.seen.shift(); }
    let box = null;
    if (s.bankRef) {
      const b = FILM.bank.find(x => x.sig === s.bankRef);
      if (b) { box = leitner(b, right); if (box === 'retired') FILM.bank.splice(FILM.bank.indexOf(b), 1); }
    }
    const rule = s.skill === 'reads' ? 'calibration' : g && g.best.kind === 'fold' ? 'foldBad' : g && g.best.kind === 'call' ? 'potOdds'
      : g && g.best.kind === 'raise' && s.street === 3 ? 'bluffRatio' : g && g.best.kind === 'raise' ? (s.skill === 'sizing' ? 'sizing' : 'valueBet') : s.street === 0 ? 'position' : 'valueBet';
    const unlocked = right ? unlock(rule, 'Film Room') : false;
    const res = { s, key, read, g, right, box, rule, unlocked };
    sess.answers.push(res);
    saveFilm();
    return res;
  }
  function finishFilmSession(sess) {
    const right = sess.answers.filter(a => a.right).length, by = {};
    for (const a of sess.answers) { const x = by[a.s.skill] || (by[a.s.skill] = [0, 0]); x[0] += a.right ? 1 : 0; x[1]++; }
    const rec = { t: Date.now(), kind: sess.kind, n: sess.answers.length, right, by };
    if (sess.kind === 'practice') { FILM.sess++; FILM.sessions.push(rec); if (FILM.sessions.length > 50) FILM.sessions.shift(); }
    if (sess.kind === 'placement') FILM.place = rec;
    if (sess.kind === 'retest') FILM.retests.push(rec);
    saveFilm();
    return rec;
  }
  // Before vs after, per skill and overall: placement test vs the latest retest. Two-proportion z-test on the
  // MISTAKE rate (E.twoPropZ). "Not enough data" unless both sides have 5+ spots of that skill.
  function proof() {
    const a = FILM.place, b = FILM.retests[FILM.retests.length - 1];
    if (!a || !b) return null;
    const rows = SK_LIST.concat(['all']).map(k => {
      const x = k === 'all' ? [a.right, a.n] : a.by[k] || [0, 0], y = k === 'all' ? [b.right, b.n] : b.by[k] || [0, 0];
      const enough = x[1] >= 5 && y[1] >= 5;
      const z = enough ? E.twoPropZ(x[1] - x[0], x[1], y[1] - y[0], y[1]) : null;
      return { k, name: k === 'all' ? 'All spots' : SKILLS[k], before: x, after: y, z,
        verdict: !enough ? 'Not enough data' : z > 1.645 ? 'Better, beyond noise' : z < -1.645 ? 'Worse, beyond noise' : 'No clear change' };
    }).filter(r => r.before[1] + r.after[1] > 0);
    return rows;
  }

  // ---------- the Shark ----------
  // One fixed, near-optimal bot (not generated, never tilts, doesn't need to read you). He sits in a 6th seat that
  // stays locked until you are up 400bb net. Seat index 4 means the Shark everywhere a seat points at a bot.
  const SHARK = { id: 'shark', name: 'Shark', arch: 'shark', noMemory: true, twist: null, riverBluff: 1, sizeTell: 0, sizeSd: 0.04,
    tr: { loose: 0.4, aggro: 0.6, bluffy: 0.4, stub: 1, attent: 0, slop: 0.05, tilt: 0, slow: 0 },
    look: { bg: '#0d1b2a', skin: '#d9a77c', hair: 2, hc: '#9a9a9a', glasses: 3, hat: 0, shirt: '#1c1c1c', hatc: '#1c1c1c', beard: 1, mouth: 1, ear: false },
    mood: { drift: 0, tilt: 0 }, mem: { fold: [0, 0], sdBluff: [0, 0], aggr: [0, 0] },
    p: { base: 0.25, sens: 0.5, pre: 0, valueBet: 0.6, reraise: 0.75, aggr: 0.7, bluff: 0.15, size: 0.75, s: 0.015 } };
  const SHARK_NET = 400; // bb you must be up to unlock him
  const botAt = s => (s === 4 ? SHARK : s === 5 ? (ensureDaily(), DAILY_BOT) : s === 6 ? TUTOR_BOT : BOTS[s]); // 6: the tutorial's Dot
  const sharkOpen = () => W.sharkUnlocked === true;
  // The Shark's rule. Instead of equity cutoffs he plays frequencies. u = where this hand sits in his range
  // (0 = worst, 1 = best), read off his adjusted equity.
  //  Nothing to call, betting size s (fraction of the pot): bet the top 35% for value and bluff with the bottom slice
  //  that makes bluffs s/(1+2s) of all his bets. (At s = 3/4: 30% of his bets are bluffs.) Then a caller with a
  //  bluff-catcher breaks even, so you can't profit by always calling or always folding.
  //  Facing a bet of size b: continue with the top 1/(1+b) of his range (minimum defence frequency), so a pure bluff
  //  of yours never profits automatically; raise the top 12% for value plus a small bottom slice for balance.
  function sharkPolicy(bot, adj, ctx) {
    const k = 0.015, sz = bot.size, u = ctx.street === 0 ? clamp((adj - 0.3) / 0.55, 0, 1) : clamp(adj, 0, 1);
    const toAdj = x => (ctx.street === 0 ? 0.3 + 0.55 * x : x); // his value line in the same units as adj (for reads)
    if (ctx.toCall <= 0) {
      if (!ctx.canRaise) return { raise: 0, call: 1, fold: 0 };
      const vB = 0.35, bB = vB * sz / (1 + sz);
      const r = Math.min(1, sig(u - (1 - vB), k) + sig(bB - u, k));
      return { raise: r, call: 1 - r, fold: 0, line: toAdj(1 - vB) };
    }
    const b = Math.max(0.05, ctx.bet || 0.5), cont = sig(u - b / (1 + b), k);
    if (!ctx.canRaise) return { raise: 0, call: cont, fold: 1 - cont, line: 2 };
    const vR = 0.12, rV = sig(u - (1 - vR), k), rB = sig(vR * sz / (1 + sz) - u, k);
    const raise = Math.min(1, rV + rB);
    let call = Math.max(0, cont - rV), fold = 1 - raise - call;
    if (fold < 0) { call += fold; fold = 0; }
    return { raise, call, fold, line: toAdj(1 - vR) };
  }

  // What a bot faces, built the same way for its real decision (botAct) and for every "what if" in the spot model.
  //  owe: chips it must call; pot: the pot including every bet so far; canRaise: a raise is allowed
  function spotCtx(p, owe, pot, canRaise, vsHero) {
    return { toCall: owe, po: owe > 0 ? owe / (pot + owe) : 0, street: G.street, opps: liveCount() - 1, canRaise,
      ip: lastToAct(p), commit: G.committed[p] / Math.max(1, G.committed[p] + G.stacks[p]),
      wet: G.tex.wet, scare: G.tex.scare, bet: owe > 0 ? owe / Math.max(1, pot - owe) : 0,
      checked: G.chk[p] === G.street, vsHero: !!vsHero, heroIn: live(0), raises: G.raises,
      // for the secrets: first in preflop (nobody raised yet), its c-bet chance (it raised preflop last, flop, nothing
      // to call), its turn barrel (it bet the flop and got called), and facing a raise after it already bet this street
      firstIn: G.street === 0 && G.raises === 0, cbet: G.street === 1 && owe <= 0 && G.pfAgg === p,
      barrel: G.street === 2 && owe <= 0 && G.flopAgg === p, raisedBack: owe > 0 && G.betSt[p] === G.street };
  }
  // In position = acts last after the flop among the players still in.
  function lastToAct(p) {
    for (let q = 0; q < G.n; q++) if (q !== p && live(q) && postOrder(q) > postOrder(p)) return false;
    return true;
  }
  // Board texture. wet: how many draws the board allows (0 dry .. 1 soaked): 3 of a suit or 4 cards in a 5-rank
  // window score high. scare: the newest card completed a flush or straight chance, or is an overcard A/K.
  function boardTexture(b) {
    if (b.length < 3) return { wet: 0, scare: false };
    const t = cards => {
      const suits = [0, 0, 0, 0], ranks = new Set();
      for (const c of cards) { suits[c & 3]++; ranks.add(c >> 2); if ((c >> 2) === 12) ranks.add(-1); }
      let win = 0;
      for (let lo = -1; lo <= 8; lo++) { let k = 0; for (let r = lo; r < lo + 5; r++) if (ranks.has(r)) k++; win = Math.max(win, k); }
      return { ms: Math.max(...suits), win };
    };
    const now = t(b);
    const wet = clamp((now.ms >= 3 ? 0.5 : now.ms === 2 ? 0.25 : 0) + (now.win >= 4 ? 0.5 : now.win === 3 ? 0.35 : now.win === 2 ? 0.1 : 0), 0, 1);
    let scare = false;
    if (b.length >= 4) {
      const prev = t(b.slice(0, -1)), last = b[b.length - 1] >> 2;
      scare = (now.ms >= 3 && prev.ms < 3) || (now.win >= 4 && prev.win < 4) || (last >= 11 && b.slice(0, -1).every(c => (c >> 2) < last));
    }
    return { wet, scare };
  }

  // The bot decides first, then "thinks" for a while before acting. Close decisions take longer: the delay grows
  // with the entropy of its action chances (H = -sum p ln p, divided by ln 3 so it runs 0..1). An easy fold with
  // trash is quick; a 50/50 call takes a beat. A faint, learnable timing tell, buried in random noise.
  function maybeBot() {
    if (!G || G.over || G.turn <= 0 || G.botPending) return;
    G.botPending = true;
    const t0 = nowMs();
    const g = G, dec = botDecide(G.turn);
    tuneSpeed('bot', nowMs() - t0);
    const H = -['fold', 'call', 'raise'].reduce((a, k) => a + (dec.pr[k] > 0 ? dec.pr[k] * Math.log(dec.pr[k]) : 0), 0) / Math.log(3);
    dec.think = H;
    // a tank adds 1.3 seconds; a chip fiddle shows on its plaque while it thinks (see tellSignals)
    G.think = { p: dec.p, fiddle: !!(dec.sig && dec.sig.fiddle), tank: !!(dec.sig && dec.sig.tank) };
    // the tower's slowroll: a river (or all-in) call with a monster, after a long think. A bot whose real tell is "tanks
    // with a strong hand" does it only when that tank signal really fired (so it IS the tell); Slowroll Sunday or a chat
    // vote lets any bot do it, and those slowrolls never count as tank evidence (G.think.tank stays as the tell decided).
    let slow = 0;
    if (G.mode === 'tower' && TW.run && dec.type === 'call' && (G.street === 3 || toCallFor(dec.p) >= G.stacks[dec.p]) && botOf(dec.p).arch !== 'shark') {
      const s1 = Math.pow(Math.max(0, dec.eq), 1 / Math.max(1, liveCount() - 1)), t = botOf(dec.p).sec && botOf(dec.p).sec.tell;
      const tellSlow = !!(t && t.ch === 'tank' && t.dir === 1 && dec.sig && dec.sig.tank);
      if (s1 >= 0.92 && (tellSlow || hasHeat('slowroll') || TW.run.forceSlow) && houseRng('slow' + dec.p)() < (TW.run.forceSlow ? 1 : tauntChance(botOf(dec.p), 'slowroll'))) {
        slow = 2600; G.slowroll = dec.p; G.slowTell = tellSlow; TW.run.forceSlow = false; G.think.slow = true;
      }
    }
    const delay = (G.ff ? 40 : G.folded[0] ? 250 + E.rand() * 200 : 380 + 900 * H + E.rand() * 300 + (G.think.tank ? 1300 : 0)) + (G.ff ? 0 : slow);
    if (!headless && doc) render();
    setTimeout(() => botAct(g, dec), delay);
  }

  function botRaiseTo(p, frac) {
    const toCall = toCallFor(p);
    let to = G.roundBet[p] + toCall + Math.round(frac * (G.pot + toCall));
    if (G.street === 0 && G.raises === 0) to = Math.max(to, 3 * BB);
    to = Math.max(to, minRaiseTo());
    return Math.min(to, maxRaiseTo(p));
  }

  // One decision for the bot whose turn it is: estimate its equity (Monte Carlo vs random hands), adjust it,
  // read its action chances off botPolicy and roll the die. Pure apart from the random numbers, so a test can
  // replay the same spot many times.
  function botDecide(p) {
    { const f = tutorForce(p); if (f) return f; } // the tutorial's scripted Dot
    const bot = G.eff[p], toCall = toCallFor(p), opps = liveCount() - 1;
    // Hold'em: equity vs random hands, adjusted (botAdj). PLO: its hand against a range (ploSee).
    const ps = plo() ? ploSee(G.hole[p], G.board, opps) : null;
    const eq = ps ? Math.pow(ps.s1, Math.max(1, opps)) : E.equityVsRandom(G.hole[p], G.board, iters(botIters), opps);
    const adj = ps ? ps.adj : botAdj(eq, opps);
    const canRaise = G.raises < 3 && G.stacks[p] > toCall && othersCanAct(p);
    const pr = botPolicy(bot, adj, spotCtx(p, toCall, G.pot, canRaise, G.aggressor === 0)), r = E.rand();
    const type = r < pr.raise ? 'raise' : r < pr.raise + pr.call ? 'call' : 'fold';
    // bet size: drawn around its usual size each time; a "sizeTell" bot bets bigger with stronger hands
    const s1 = Math.pow(eq, 1 / Math.max(1, opps)); // its chance vs ONE random hand (see tellSignals)
    let frac = clamp(bot.size + bot.sizeSd * E.randn() + bot.sizeTell * (s1 - 0.6), 0.33, 1.3);
    // "Overbets only with the nuts": monsters (beating 88%+ of single hands) bet 115-130% of the pot, everything else stays under 95%.
    // The decoy version overbets 12% of the time with any hand.
    const ob = bot.sx && bot.sx.overbetNuts;
    if (ob > 0) frac = s1 >= 0.88 ? 1.15 + 0.15 * E.rand() : Math.min(frac, 0.95);
    else if (ob < 0) frac = E.rand() < 0.12 ? 1.2 : Math.min(frac, 0.95);
    // Intent (for your reads): a bet or raise is "value" when the hand is above the bot's own value line, else a bluff.
    const intent = adj >= pr.line ? 'value' : 'bluff';
    let to = type === 'raise' ? botRaiseTo(p, frac) : 0;
    // the tower's min-click: facing a bet, a rude bot sometimes raises the minimum (the raise is its real decision; only
    // the size is the taunt). Its own random stream, so the deck's shuffle never changes.
    if (type === 'raise' && toCall > 0 && G.mode === 'tower' && TW.run && botOf(p).arch !== 'shark') {
      const minTo = Math.min(G.maxBet + G.lastRaise, G.stacks[p] + G.roundBet[p]);
      if (minTo < to && houseRng('mc' + p + ':' + G.acts.length)() < 0.5 * tauntChance(botOf(p), 'minclick')) {
        to = minTo; G.minClick.push({ p, by: minTo - G.maxBet, po: (minTo - G.roundBet[0]) / Math.max(1, G.pot + minTo - G.roundBet[0] + (minTo - G.roundBet[p])) });
      }
    }
    return { p, type, to, pr, adj, eq, intent, sig: G.street > 0 ? tellSignals(bot, s1, type) : null };
  }
  // The tells. Everybody tanks, chats and fiddles with chips now and then, for no reason (the base rates below).
  // Only after the flop: before it, a good starting hand says little about the hand it ends up as.
  // On a bot's ONE real channel, the chance of the signal rises with its hand strength s (or falls, for a reverse tell).
  // s = its chance to beat ONE random hand. Its equity vs k random hands is about s^k, so s = eq^(1/k).
  //   P(signal) = base + 2.5 x TELL_STR x (s - 0.6) x dir, kept between 1% and 85%
  // Example: base 15%, s = 0.85 (aces), normal tell: 0.15 + 2.5 x 0.25 = 77.5%; s = 0.35 (7-2): 0.15 - 0.625 -> 1%.
  // So a tank makes "strong" more likely without ever being certain (benchmark.js measures the likelihood ratio).
  const TELL_BASE = { tank: 0.15, chat: 0.08, fiddle: 0.10 };
  function tellSignals(bot, s1, type) {
    const out = {}, t = bot.tell;
    for (const ch of ['tank', 'chat', 'fiddle']) {
      let p = TELL_BASE[ch];
      if (t && t.ch === ch) p = clamp(p + 2.5 * TELL_STR * (s1 - 0.6) * t.dir, 0.01, 0.85);
      out[ch] = E.rand() < p; // folds too: a nervous fiddle or a "nope" before folding counts
    }
    return out;
  }

  function botAct(g, dec) {
    if (!G || G !== g) return;
    G.botPending = false; G.think = null;
    if (G.over || G.turn <= 0) return;
    if (!dec || dec.p !== G.turn) dec = botDecide(G.turn);
    G.dec = dec;
    // inner thoughts (shown after a showdown in the tower): what its real rule said
    if (G.thought) G.thought[dec.p] = { say: `Strength ${pct(dec.adj)} for me here. ${dec.type === 'fold' ? 'Folded' : dec.type === 'call' ? (toCallFor(dec.p) > 0 ? 'Called' : 'Checked') : 'Raised'}: my rule did that ${pct(dec.pr[dec.type])} of the time.${dec.type === 'raise' ? ` (${dec.intent === 'value' ? 'For value' : 'A bluff'}.)` : ''}` };
    act(dec.p, dec.type, dec.to);
    if (dec.sig && dec.sig.chat && !G.over) chatter(dec.p);
  }
  // A chatty moment: a few words in the action bubble and the log. Says nothing true or false by itself.
  const CHATTER = ['Hmm.', 'Okay then.', "Let's see.", 'Interesting.', 'Sure, why not.', 'Alright.', "Here we go.", 'Fine by me.'];
  function chatter(p) {
    const line = CHATTER[Math.floor(E.rand() * CHATTER.length)];
    G.lastAct[p] = `“${line}” ` + G.lastAct[p];
    L(`${nameOf(p)}: "${line}"`);
    if (!headless) render();
  }

  // ---------- the spot model: ONE analysis behind the glow, the skill score, the chip and the trash talk ----------
  // Every time you act, work out the EV of every move you could have made (fold, check/call, bet/raise
  // at a few sizes) against the bots' REAL rules, then grade your move by how much EV it gave up.
  //
  // What the bots hold: we can't see their cards, but we know their rule (botPolicy). So:
  //  1. Deal K "candidate" hands from the cards you can't see. Each live bot starts with all of them, weight 1.
  //  2. Every time a bot acts, multiply each candidate's weight by the chance the bot's rule does exactly that
  //     with it (Bayes' theorem, see E.bayes). After Walt raises, hands Walt would never raise drop to 0.
  //  3. Deal R runouts (the missing board cards). On each one, score your hand and every candidate once.
  //     Your chance vs a bot on that runout = weighted share of its candidates you beat.
  // How a bot sees a candidate (its "adj", needed for step 2): preflop Hold'em reads the 169-hand table;
  // later streets use a sorted pool of random hands per runout (the candidate's share of the pool it beats,
  // to the power of the number of opponents, like in sampleBotHands before).
  // Simplifications: every bot draws from the same candidate list (ignores that two bots can't hold the
  // same card), and checking counts as going to showdown (nobody bets behind you).
  let smK = 300, smR = 16; // candidate hands per hand, runouts per street
  const lastSpoke = {}; // bot id -> hand number it last spoke in (so nobody talks every hand)
  const BOARD_AT = [0, 3, 4, 5];
  const postOrder = p => (p - G.button - 1 + G.n) % G.n; // after the flop: left of the button acts first

  // How many entries of the sorted array `a` are below x, and how many are at or below it (binary search).
  function rankIn(a, x) {
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
    const below = lo;
    hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; }
    return [below, lo];
  }

  function smState() {
    if (G.sm) return G.sm;
    const h = G.hole[0].length, rest = E.remainingDeck(G.hole[0]);
    const K = Math.round(smK * (plo() ? 0.6 : 1)), cands = [];
    for (let k = 0; k < K; k++) { E.drawK(rest, h); cands.push(rest.slice(0, h)); }
    const w = [];
    for (let p = 0; p < G.n; p++) w.push(new Float64Array(K).fill(1));
    G.sm = { K, cands, w, done: 0, streets: [] };
    return G.sm;
  }

  // Runouts for street s, computed once per street and reused by every decision on it.
  function smStreet(s) {
    const sm = smState();
    if (sm.streets[s]) return sm.streets[s];
    const hero = G.hole[0], board = G.board.slice(0, BOARD_AT[s]), h = hero.length, need = 5 - board.length;
    const scale = plo() ? 0.5 : 1, table = s === 0 && !plo();
    const R = need === 0 ? 1 : Math.max(6, Math.round(smR * scale));
    const O = table ? 0 : Math.round((need === 0 ? 600 : 60) * scale);
    const rest = E.remainingDeck(hero.concat(board)), K = sm.K;
    const alive = new Uint8Array(K), ok = new Uint8Array(K * R), win = new Float32Array(K * R), q = new Float32Array(K * R);
    for (let k = 0; k < K; k++) alive[k] = sm.cands[k].every(c => board.indexOf(c) < 0) ? 1 : 0;
    for (let r = 0; r < R; r++) {
      E.drawK(rest, need);
      const run = rest.slice(0, need), full = board.concat(run), hs = E.evalHand(hero, full);
      let opp = null;
      if (O) {
        const pool = rest.slice(need);
        opp = new Float64Array(O);
        for (let o = 0; o < O; o++) { E.drawK(pool, h); opp[o] = E.evalHand(pool.slice(0, h), full); }
        opp.sort();
      }
      for (let k = 0; k < K; k++) {
        const c = sm.cands[k];
        if (!alive[k] || run.some(x => c.indexOf(x) >= 0)) continue; // that runout uses one of its cards
        const sc = E.evalHand(c, full), i = k * R + r;
        ok[i] = 1;
        win[i] = hs > sc ? 1 : hs === sc ? 0.5 : 0;
        if (O) { const [below, atOrBelow] = rankIn(opp, sc); q[i] = (below + 0.5 * (atOrBelow - below)) / O; }
      }
    }
    return (sm.streets[s] = { R, alive, ok, win, q, table, adj: {}, board });
  }

  // How a bot would see each candidate on this street with `opps` opponents (botAdj, same as botAct).
  function smAdj(st, opps) {
    if (st.adj[opps]) return st.adj[opps];
    const sm = G.sm, R = st.R, out = new Float32Array(sm.K);
    for (let k = 0; k < sm.K; k++) {
      if (!st.alive[k]) continue;
      let eq = 0;
      if (st.table) eq = E.preflopEq(sm.cands[k], opps);
      else if (plo()) { // PLO: the range read, exactly as ploSee does it (same q per runout, same formula)
        let s = 0, n = 0;
        for (let r = 0; r < R; r++) { const i = k * R + r; if (st.ok[i]) { s += rangeShare(st.q[i]); n++; } }
        out[k] = ploAdjFrom(n ? s / n : 0, opps, sm.cands[k], st.board);
        continue;
      } else {
        let s = 0, n = 0;
        for (let r = 0; r < R; r++) { const i = k * R + r; if (st.ok[i]) { s += Math.pow(st.q[i], opps); n++; } }
        eq = n ? s / n : 0;
      }
      out[k] = botAdj(eq, opps);
    }
    return (st.adj[opps] = out);
  }

  // The spot model's estimate of one hand's equity vs `opps` random hands, done exactly the way smStreet/smAdj do
  // it (preflop Hold'em: the table; later: R runouts, each scored against a sorted pool of O random hands, share
  // beaten to the power opps). Only used by benchmark.js to measure how far it sits from a precise number.
  function graderEq(hole, board, opps, game) {
    const isPlo = hole.length === 4;
    if (board.length === 0 && !isPlo) return E.preflopEq(hole, opps);
    const need = 5 - board.length, scale = isPlo ? 0.5 : 1;
    const R = need === 0 ? 1 : Math.max(6, Math.round(smR * scale)), O = Math.round((need === 0 ? 600 : 60) * scale);
    const rest = E.remainingDeck(hole.concat(board));
    let s = 0;
    for (let r = 0; r < R; r++) {
      E.drawK(rest, need);
      const full = board.concat(rest.slice(0, need)), pool = rest.slice(need), mine = E.evalHand(hole, full);
      let below = 0, tie = 0;
      for (let o = 0; o < O; o++) { E.drawK(pool, hole.length); const v = E.evalHand(pool.slice(0, hole.length), full); if (v < mine) below++; else if (v === mine) tie++; }
      s += Math.pow((below + 0.5 * tie) / O, opps);
    }
    return s / R;
  }

  // Bayes step: fold in every bot action since the last update.
  function smUpdate() {
    const sm = smState();
    for (; sm.done < G.acts.length; sm.done++) {
      const a = G.acts[sm.done], adj = smAdj(smStreet(a.street), a.ctx.opps), bot = a.eff, w = sm.w[a.p];
      let tot = 0;
      for (let k = 0; k < sm.K; k++) if (w[k] > 0) { w[k] *= botPolicy(bot, adj[k], a.ctx)[a.type]; tot += w[k]; }
      if (tot === 0) w.fill(1); // nothing in our sample acts like that: fall back to "any hand"
    }
  }

  // Raise-to amounts worth comparing: ½, ¾ and pot, plus whatever you chose. All-in only joins when the
  // stack is short (all-in is at most 1.5x a pot-sized bet). Why not always: these bots call shoves far
  // too loosely, so "shove 100bb into 3bb" would win every comparison. True against them, but a lesson
  // that teaches nothing about poker, and it isn't how the bots get beaten once they adapt.
  function raiseSizes() {
    const { maxTo, minTo } = raiseBounds(), out = [];
    const potTo = Math.max(minTo, Math.min(maxTo, Math.round(quickTo(2))));
    QUICK().forEach((qq, i) => {
      if (qq[1] === Infinity && maxTo > 1.5 * potTo) return;
      const to = Math.max(minTo, Math.min(maxTo, Math.round(quickTo(i))));
      if (!out.some(o => o.to === to)) out.push({ to, key: 'q' + i, name: qq[0] === 'All-in' ? 'all-in' : qq[0].toLowerCase() });
    });
    return out;
  }

  // EV of every option at your turn. Each option "puts you in" to a total of X this street (fold aside).
  // For each bot that would then owe chips, its rule decides, candidate by candidate, whether it stays.
  //   f_j    = weighted share of bot j's candidates that fold
  //   b_j(r) = your chance vs the candidates that stay, on runout r
  //   W      = average over runouts of  product over bots of ( f_j + (1 - f_j) * b_j(r) )
  //            (to end up with the pot, each bot must either fold or lose to you)
  //   F      = product of the f_j (everyone folds)
  // then EV = E.putEV(F, W, pot, risk, called, R). R is equity realisation, used preflop only: out of
  // position you keep about 85% of your equity, because acting first gets you pushed off some pots.
  // Error bar: W was measured on about keff effective candidates, so SE(W) = sqrt(W(1-W)/keff), and the EV
  // error is that times the pot you'd be playing for.
  function evalOptions(type, to) {
    smUpdate();
    const sm = G.sm, st = smStreet(G.street), K = sm.K, R = st.R;
    const bots = liveBots(), opps = bots.length, S = G.pot, toCall = toCallFor(0), myRB = G.roundBet[0], stack = G.stacks[0];
    const ip = bots.every(p => postOrder(p) < postOrder(0));
    const realise = G.street === 0 ? (ip ? 1 : 0.85) : 1;

    function put(X, kind, extra) {
      const risk = Math.min(X - myRB, stack), allIn = risk >= stack && risk > 0;
      const fs = [], bs = [], calls = [];
      let keffMin = Infinity;
      for (const p of bots) {
        const w = sm.w[p], bot = G.eff[p], owe = Math.min(X - G.roundBet[p], G.stacks[p]);
        let pc = null; // chance each candidate stays in; null = stays for sure (owes nothing)
        if (owe > 0) {
          const adj = smAdj(st, opps);
          const ctx = spotCtx(p, owe, S + risk, G.raises + (kind === 'raise' ? 1 : 0) < 3 && G.stacks[p] > owe, true);
          if (kind === 'raise') ctx.firstIn = false; // after your raise nobody behind is "first in" any more
          pc = new Float32Array(K);
          for (let k = 0; k < K; k++) if (w[k] > 0 && st.alive[k]) { const pr = botPolicy(bot, adj[k], ctx); pc[k] = pr.call + pr.raise; }
        }
        let sw = 0, sc = 0, sc2 = 0;
        for (let k = 0; k < K; k++) {
          if (!(w[k] > 0) || !st.alive[k]) continue;
          const c = w[k] * (pc ? pc[k] : 1);
          sw += w[k]; sc += c; sc2 += c * c;
        }
        const f = sw > 0 ? 1 - sc / sw : 0;
        const b = new Float64Array(R);
        for (let r = 0; r < R; r++) {
          let num = 0, den = 0;
          for (let k = 0; k < K; k++) {
            const i = k * R + r;
            if (!(w[k] > 0) || !st.ok[i]) continue;
            const c = w[k] * (pc ? pc[k] : 1);
            num += c * st.win[i]; den += c;
          }
          b[r] = den > 0 ? num / den : 1;
        }
        if (sc > 0) keffMin = Math.min(keffMin, sc * sc / sc2);
        fs.push(f); bs.push(b); calls.push(Math.max(0, owe));
      }
      const F = E.allFoldChance(fs);
      let Wsum = 0;
      for (let r = 0; r < R; r++) {
        let pr = 1;
        for (let j = 0; j < fs.length; j++) pr *= fs[j] + (1 - fs[j]) * bs[j][r];
        Wsum += pr;
      }
      const W = Wsum / R;
      let called = 0;
      if (F < 1) { for (let j = 0; j < fs.length; j++) called += (1 - fs[j]) * calls[j]; called /= 1 - F; }
      const keff = isFinite(keffMin) ? keffMin : K;
      const ev = E.putEV(F, W, S, risk, called, allIn ? 1 : realise);
      const se = (S + risk + called) * Math.sqrt(W * (1 - W) / Math.max(5, keff));
      const eC = F < 1 ? Math.max(0, Math.min(1, (W - F) / (1 - F))) : 1; // your chance when someone stays
      return Object.assign({ kind, X, risk, F, W, eC, called, ev, se, keff, fs, allIn }, extra);
    }

    const opts = [];
    if (toCall > 0) opts.push({ kind: 'fold', key: 'fold', ev: 0, se: 0, X: myRB, risk: 0 });
    opts.push(put(G.maxBet, toCall > 0 ? 'call' : 'check', { key: 'call' }));
    if (raiseBounds().canRaise) {
      for (const z of raiseSizes()) opts.push(put(z.to, 'raise', { key: z.key, name: z.name }));
      if (type === 'raise' && !opts.some(o => o.kind === 'raise' && o.X === to)) opts.push(put(to, 'raise', { key: 'raise', name: fmt(to) }));
    }
    const chosen = type === 'fold' ? opts[0] : type === 'call' ? opts.find(o => o.key === 'call') : opts.find(o => o.kind === 'raise' && o.X === to);
    let best = opts[0];
    for (const o of opts) if (o.ev > best.ev) best = o;
    const safe = toCall > 0 ? opts[0] : opts.find(o => o.key === 'call');
    return { opts, chosen, best, safe, bots, opps, S, toCall, ip, realise, call: opts.find(o => o.key === 'call') };
  }

  // ---------- grading your decisions ----------
  // Runs the moment you act, with what you could know then (your cards, the board, what the bots did).
  function recordDecision(type, to, toCall) {
    const callAmt = Math.min(toCall, G.stacks[0]);
    const A = evalOptions(type, to), ch = A.chosen, best = A.best;
    const loss = Math.max(0, best.ev - ch.ev);
    const se = best === ch ? 0 : Math.sqrt(best.se * best.se + (ch.se || 0) * (ch.se || 0));
    const grade = E.gradeChoice(loss, se, BB);
    const skill = Math.round(10 * E.skillDelta(grade, loss, ch.ev - A.safe.ev, BB));
    const po = E.potOdds(callAmt, A.S);
    const d = { street: G.street, eq: A.call.W, opps: A.opps, pot: A.S, call: callAmt, po, grade, skill,
      ev: (ch.ev - A.safe.ev) / BB, loss: loss / BB, best: best.kind };
    d.kind = type === 'fold' ? 'fold' : type === 'raise' ? 'bet' : callAmt > 0 ? 'call' : 'check';
    if (type === 'fold') d.label = 'Fold';
    else if (type === 'call') d.label = callAmt > 0 ? (callAmt === G.stacks[0] ? 'Call all-in ' : 'Call ') + fmt(callAmt) : 'Check';
    else d.label = (to === G.roundBet[0] + G.stacks[0] ? 'All-in ' : G.maxBet > 0 ? 'Raise to ' : 'Bet ') + fmt(to);
    describe(d, A, loss);
    // the coach strip's short words: "Good call" / "Close spot" / "Mistake", and on a mistake the better play
    d.word = d.grade === 'good' ? d.say.split(':')[0] : d.grade === 'close' ? 'Close spot' : 'Mistake';
    const bw = G.maxBet > 0 ? 'raise' : 'bet';
    d.better = d.grade === 'bad' ? { name: best.kind === 'raise' ? (best.name === 'all-in' ? 'all-in' : `${best.name} ${bw}`) : best.kind, gain: loss / BB } : null;
    // what to glow: the button you pressed; on a mistake, the better play in gold
    const btn = o => o.kind === 'fold' ? ['fold'] : o.kind === 'raise' ? (o.key === 'raise' ? ['raise'] : [o.key, 'raise']) : ['call'];
    d.glow = { key: ch.kind === 'raise' ? 'raise' : ch.key, gold: grade === 'bad' ? btn(best).filter(k => !(ch.kind === 'raise' && k === 'raise')) : [] };
    W.skill = (Number.isFinite(W.skill) ? W.skill : 1000) + skill;
    G.skillFlash = { v: skill, n: (G.skillFlash ? G.skillFlash.n : 0) + 1 };
    if (P.talk) talkFrom(type, A, d);
    G.decisions.push(d);
    // the Scouting report, the Playbook and the Film Room's spot bank all learn from this decision
    d.eC = ch.eC; d.sizeOk = !(d.grade === 'bad' && best.kind === 'raise' && ch.kind === 'raise');
    skillHit(skillOf(G.street, toCall, G.raises), d.grade !== 'bad');
    if (ch.kind === 'raise') skillHit('sizing', d.grade !== 'bad');
    { const rl = d.grade === 'good' ? ruleFor(d) : null; if (rl) unlock(rl, 'table'); }
    if (A.bots.some(p => G.ids[p] === 'shark') && d.grade === 'good') unlock('fundamentals', 'table');
    bankMistake(A, d);
    saveFilm();
    if (doc && P.glow) G.glow = { id: ++glowId, key: d.glow.key, gold: d.glow.gold, grade, d, snap: G.glowSnap, until: Date.now() + GLOW_MS };
    setCoach({ kind: 'dec', d });
    if (grade !== 'close' && liveMath()) cue(grade); // the sound would give the grade away when the math is hidden
    if (shown('verdict') && liveMath()) showVerdict(d);
  }
  function setCoach(c) {
    c.open = false; c.gone = false; c.hid = G.hid;
    coach = c;
    if (P.stay === 'short') stayTimer(c, SHORT_MS);
  }
  let glowId = 0;

  // One friendly line (say) and one line of numbers (why) for the decision.
  function describe(d, A, loss) {
    const ch = A.chosen, best = A.best, one = A.bots.length === 1;
    const nm = one ? botOf(A.bots[0]).name : 'they', Nm = one ? nm : 'They', s = one ? 's' : '';
    const range = one ? `${nm}'s range` : 'their ranges';
    const lb = x => bbn(Math.max(0, x)) + 'bb';
    const word = G.maxBet > 0 ? 'raise' : 'bet';
    const size = o => o.name === 'all-in' ? 'an all-in' : `a ${o.name} ${word}`;
    const named = o => o.kind === 'raise' ? size(o) : o.kind === 'call' ? 'calling' : o.kind === 'check' ? 'checking' : 'folding';
    const top = ch === best;
    // The equity a call needs, straight from the EV formula (EV = 0 solved for W). Heads-up after the flop
    // this is plain pot odds. Preflop it also counts callers behind you and the 85% out of position.
    const c = A.call, cP = A.S + c.risk + c.called, cR = c.allIn ? 1 : A.realise;
    const need = c.risk > 0 ? Math.max(0, Math.min(1, c.F + ((1 - c.F) * c.risk - c.F * A.S) / (cR * cP))) : 0;
    d.need = need;
    const oop = cR < 1 ? ' (out of position you only keep about 85% of your equity)' : '';
    const eqLine = `You had about ${pct(c.W)} against ${range}`;
    // the fold rate a raise needed to beat the best play that isn't a raise (heads-up formula, also used for talk)
    const needF = o => {
      const alt = Math.max(...A.opts.filter(x => x.kind !== 'raise').map(x => x.ev));
      const calledEV = o.eC * (A.S + o.risk + o.called) - o.risk;
      return A.S > calledEV ? Math.max(0, Math.min(1, (alt - calledEV) / (A.S - calledEV))) : 0;
    };
    d.needF = ch.kind === 'raise' ? needF(ch) : null;
    if (d.grade === 'good') {
      if (ch.kind === 'fold') { d.say = top ? 'Good fold' : `Fine fold: about as good as ${named(best)}`; d.why = `${eqLine}. You needed about ${pct(need)}${oop}.`; }
      else if (ch.kind === 'call') { d.say = top ? 'Good call' : 'Fine call: close to break-even'; d.why = `${eqLine}. You needed about ${pct(need)}${oop}.`; }
      else if (ch.kind === 'check') {
        const canBet = A.opts.some(o => o.kind === 'raise');
        d.say = !canBet ? 'Check' : top ? 'Good check' : `Fine check: about as good as ${named(best)}`;
        d.why = !canBet ? 'Nothing to bet into: free card.' : top ? `Betting wouldn't earn more against ${range} here.`
          : `${named(best)[0].toUpperCase() + named(best).slice(1)} was worth only about ${lb(loss)} more.`;
      } else if (!top) { d.say = `Fine ${word}: about as good as ${named(best)}`; d.why = `${Nm} fold${s} about ${pct(ch.F)}, and you win about ${pct(ch.eC)} when called.`; }
      else if (ch.eC < 0.5 && ch.F >= d.needF) { d.say = 'Good bluff'; d.why = `${Nm} fold${s} about ${pct(ch.F)}. It needed about ${pct(d.needF)}.`; }
      else { d.say = `Good ${word}`; d.why = `When called you win about ${pct(ch.eC)}, and ${nm} call${s} about ${pct(1 - ch.F)}.`; }
      return;
    }
    if (d.grade === 'close') {
      d.say = top ? 'Close spot' : `Close spot: ${named(best)} was a hair better`;
      d.why = `The options were within about ${lb(loss)} of each other, inside the margin of error.`;
      return;
    }
    // a mistake: say what the better play was worth
    if (ch.kind === 'fold' && best.kind === 'call') { d.say = `Folded too soon: calling was worth about +${lb(loss)}`; d.why = `${eqLine}. You only needed about ${pct(need)}${oop}.`; }
    else if (ch.kind === 'fold') { d.say = `Folded a hand worth ${size(best)}`; d.why = `${size(best)[0].toUpperCase() + size(best).slice(1)} was worth about +${lb(loss)} here.`; }
    else if (ch.kind === 'call' && best.kind === 'fold') { d.say = `Paid too much: folding saved about ${lb(loss)}`; d.why = `${eqLine}. You needed about ${pct(need)}${oop}.`; }
    else if (ch.kind !== 'raise') {
      d.say = `Too passive: ${size(best)} was worth about ${lb(loss)} more`;
      d.why = `When called you win about ${pct(best.eC)}, and ${nm} still call${s} about ${pct(1 - best.F)}.`;
    } else if (best.kind === 'raise') {
      d.say = `Wrong size: ${size(best)} was worth about ${lb(loss)} more`;
      d.why = `${Nm} call${s} ${size(best)} about ${pct(1 - best.F)} of the time, and you win about ${pct(best.eC)} when called.`;
    } else if (ch.eC < 0.4) {
      d.say = one ? `Bluff into a caller: ${nm} folds only about ${pct(ch.F)}` : `Bluff into a crowd: they all fold only about ${pct(ch.F)}`;
      d.why = `This bluff needed about ${pct(d.needF)} folds.`;
    } else {
      d.say = `That ${word} cost about ${lb(loss)} vs ${best.kind === 'check' ? 'checking' : best.kind === 'call' ? 'calling' : 'folding'}`;
      d.why = `When called you win only about ${pct(ch.eC)}: the hands that call are mostly ahead.`;
    }
  }

  const ICON = { good: '✓', bad: '✗', close: '≈' };

  let vTok = 0;
  function showVerdict(d) {
    if (!doc) return;
    const el = $('verdict');
    el.className = 'verdict ' + d.grade;
    el.innerHTML = `<i class="vi">${ICON[d.grade]}</i><span class="vt"><span class="vl"><b>${d.label}</b><span class="vs">${d.say}</span></span>` +
      `<span class="f">${d.why}</span></span>`;
    void el.offsetWidth; // restart the fade-in
    el.className = 'verdict show ' + d.grade;
    const tok = ++vTok;
    setTimeout(() => { if (vTok === tok) $('verdict').className = 'verdict ' + d.grade; }, 3200);
  }
  function hideVerdict() { if (doc) { vTok++; $('verdict').className = 'verdict'; } }

  // ---------- trash talk: lines read from the same analysis ----------
  // A bot only needles you (or grumbles) when the math says your play was clearly wrong (or right)
  // against THAT bot. The bot's real cards never decide WHETHER a line fires; the outcome only picks
  // WHICH line fits. EV and outcome disagree -> silence. Preflop stays quiet: the glow covers it.
  function talkFrom(type, A, d) {
    if (type !== 'call' || d.call === 0) G.callTalk = null;
    if (G.street === 0) return;
    const ch = A.chosen;
    if (type === 'raise') {
      // Your bet or raise vs the best play that isn't one. EV is a straight line in the fold rate, so the
      // fold rate's 90% band gives the gain a band too; the gain also carries the EVs' own error bars.
      const alt = A.opts.filter(o => o.kind !== 'raise').reduce((a, b) => (b.ev > a.ev ? b : a));
      const n = Math.max(5, ch.keff), sf = Math.sqrt(ch.F * (1 - ch.F) / n);
      const gain = ch.ev - alt.ev, m = 1.645 * Math.sqrt(ch.se * ch.se + (alt.se || 0) * (alt.se || 0));
      const info = { f: ch.F, lo: Math.max(0, ch.F - 1.645 * sf), hi: Math.min(1, ch.F + 1.645 * sf), needF: d.needF, e: ch.eC,
        gain, gainLo: gain - m, gainHi: gain + m, n, multi: A.opps > 1 ? A.opps : 0 };
      info.verdict = info.gainHi < 0 && gain <= -BB / 2 ? 'bad' : info.gainLo > 0 && gain >= BB / 2 ? 'good' : 'close';
      // Value bet too small? Compare with the best bigger size on the same samples.
      if (ch.eC >= 0.5 && A.opps === 1) {
        const big = A.opts.filter(o => o.kind === 'raise' && o.X > ch.X).reduce((a, b) => (!a || b.ev > a.ev ? b : a), null);
        if (big) info.thin = { more: big.ev - ch.ev, callBig: 1 - big.F, need: Math.max(BB, 0.1 * A.S), name: big.name };
      }
      info.kind = info.e < 0.4 ? 'bluff' : info.thin && info.thin.more >= info.thin.need ? 'thin' : 'value';
      G.betTalk = { street: G.street, info };
      return;
    }
    // Facing a bet from one bot, heads-up: your chance vs the hands it bets like that, against the price.
    const p = A.bots[0];
    if (A.bots.length !== 1 || d.call === 0 || G.aggressor !== p) return;
    const e = A.call.W, po = d.need, keff = Math.max(5, A.call.keff); // heads-up after the flop: W = equity, need = pot odds
    const margin = Math.max(0.05, 1.645 * Math.sqrt(e * (1 - e) / keff));
    const info = { e, po, margin, keff }, nm = botOf(p).name;
    if (type === 'fold' && e - po > margin) {
      talk(p, 'badFold', `Against the hands ${nm} bets there, you had about ${pct(e)}. The price was only ${pct(po)}.`, info);
    } else if (type === 'call') {
      G.callTalk = po - e > margin ? { p, kind: 'badCall', info, why: `Against the hands ${nm} bets there, you had about ${pct(e)}. You needed ${pct(po)}.` }
        : e - po > margin ? { p, kind: 'goodCall', info, why: `Against the hands ${nm} bets there, you had about ${pct(e)}, and you only needed ${pct(po)}.` }
        : null;
    }
  }

  // A bot just answered your bet. Fire the line that matches, if the math backs it.
  // The why states the price (pure arithmetic about YOUR bet) and, for the bot's habit, only what your own
  // dossier shows (with its 90% band). The model's hidden numbers decide whether a line fires, but a line never
  // claims a habit the player hasn't seen evidence for.
  function reactToBot(p, type) {
    const bt = G.betTalk;
    if (!bt || bt.street !== G.street) return;
    const i = bt.info, ev = i.multi ? '' : foldEvidence(p);
    if (type === 'fold') {
      if (i.kind === 'bluff' && i.verdict === 'good' && liveCount() === 1) talk(p, 'bluffFolds', `This bet needed ${pct(i.needF)} folds to pay off, and the math says it was well above that.${ev}`, i);
      return;
    }
    if (i.kind === 'bluff' && i.verdict === 'bad') talk(p, 'bluffCalled', `Your bluff needed ${pct(i.needF)} folds to pay off. Against ${i.multi ? 'this many callers' : 'this player'} the math says it got far fewer.${ev}`, i);
    else if (i.kind === 'thin' && type === 'call') talk(p, 'tooSmall', `With the best hand, a bigger bet (${i.thin.name}) was worth about ${bbn(i.thin.more)}bb more here.${ev}`, i);
    G.betTalk = null; // your bet has been answered
  }

  // Voices by archetype, so every generated bot can talk. Each trigger is a spot the EV analysis can prove.
  // A line written as { t, c } claims a habit (c). It is only used when YOUR dossier on that bot backs the claim
  // with a 90% band (see claimOK); otherwise the bot picks one of its plain lines. Silence beats a wrong claim.
  const TALK = {
    bluffCalled: {
      nit: ['Wrong guy to try that on.', "I don't get pushed around.", 'Nope.', { t: 'I only play good hands. I had one.', c: 'tight' }],
      maniac: ["You can't bluff me.", 'Nice try, buddy.', 'Ha! Called.', { t: 'Cute. I call everything.', c: 'callsMuch' }],
      station: ['Oh sweetie. I call.', 'I just had a feeling.', "Couldn't let that go, dear.", { t: "Honey, I don't fold.", c: 'callsMuch' }],
      regular: ["The math didn't work there.", 'Bad price for a bluff.', 'I had enough to call.'],
      shark: ['Priced in.', 'You were short of folds.', 'That bluff needed more folds than it got.'],
    },
    bluffFolds: {
      nit: ['Not today.', 'Fine. Take it.', "I'll wait for a better spot."],
      maniac: ['Ugh. Your pot.', "Next one's mine.", 'Enjoy it while it lasts.'],
      station: ["Well, aren't you something.", 'Fine, dear. Take it.', 'Oh, go on then.'],
      regular: ['Well sized. I fold.', 'Fair. Your pot.', "Good bet. I'm out."],
      shark: ['Correct bet. Fold.', 'Nicely done.', 'That one gets through.'],
    },
    tooSmall: {
      nit: ["That's all? I'll pay that.", 'Cheap. I call.', 'Thanks for the discount.'],
      maniac: ["That's it? Thanks.", 'Bet like you mean it.', 'Tiny bet, tiny pot.'],
      station: ['Such a tiny bet! I call.', 'Is that all, dear?', "I'd have paid more, you know."],
      regular: ['You undersized. Thanks.', "That's value left behind.", 'Small bet, easy call.'],
      shark: ['Too small. Easy call.', 'You can size up there.', 'Thin.'],
    },
    badFold: {
      nit: ["I'll take it.", 'Much obliged.', "Didn't even have to show."],
      maniac: ['Thanks for the donation.', 'Scared money, huh?', 'Folding again? Love it.'],
      station: ['Thank you, sweetie!', 'Folding already, dear?', 'Oh, you gave up.'],
      regular: ['You were getting a great price.', 'Too tight. Noted.', 'That fold costs you over time.'],
      shark: ['You gave up too much equity.', "That's a fold I like seeing.", 'Overfolded.'],
    },
    badCall: {
      nit: ['Should\'ve listened.', 'That one was never good.', 'I had it.', { t: "Told you. I don't bluff.", c: 'honest' }],
      maniac: ['Paid me off. Love it.', "Should've let that go.", 'Thanks for the chips.'],
      station: ["Should've believed me, dear.", 'Oh dear. I had it.', 'I did warn you.', { t: 'When I bet, honey, I have it.', c: 'honest' }],
      regular: ['You were drawing thin.', "That call didn't add up.", 'Wrong price to chase.'],
      shark: ['Not enough equity.', 'Unprofitable call.', 'The price was wrong.'],
    },
    goodCall: {
      nit: ['Hmph. Good call.', "Don't get used to it.", 'Fine. You got me.'],
      maniac: ['Okay, okay. Good call.', "You caught me. Won't happen again.", 'Lucky read.', { t: 'Fine, I was bluffing. Again.', c: 'bluffs' }],
      station: ['Oh, you saw right through me.', 'Well done, honey.', "Clever one, aren't you."],
      regular: ['Good call. I will adjust.', 'Correct call. Noted.', 'Fair. Well read.'],
      shark: ['Right call.', 'Well played.', 'Fair. You found it.'],
    },
    // The Mirror talking: a bot says what it believes about you (only when that belief is 80%+ sure). Same lines for
    // every voice; the why quotes its numbers. Filled in below (mirrorLines), one trigger per belief.
    // A bad beat or a big loss just rattled the bot (its mood really did shift). Says nothing about you.
    tilt: {
      nit: ['This deck hates me.', 'Unbelievable. Again.', "I'm done being patient."],
      maniac: ["I'm getting it all back. Now.", "Every pot. I'm playing every pot.", "That's it. Gloves off."],
      station: ["Well, that's just rude.", 'Not again! Deal me in.', 'Oh, I am NOT happy.'],
      regular: ['Variance. It happens.', 'Fine. Reset.', "Let's see that again."],
      shark: ['...'],
    },
  };

  const mirrorLines = {
    fold_hi: ["You fold a lot, friend. I noticed.", "Bet, and you fold. Every time.", "I'll keep betting. You'll keep folding."],
    fold_lo: ["You never let anything go, do you?", "No point bluffing you. Noted.", "You call everything. I'll just bet my hands."],
    sdBluff_hi: ["Your bets don't scare me anymore.", "I've seen what you bet with.", "You bluff too much. I'm calling."],
    sdBluff_lo: ["When you bet, you have it. I'm out.", "You only bet the goods, huh?", "Honest bettor. I'll fold more."],
    aggr_hi: ["Always betting, always raising.", "You can't sit still, can you?", "All gas, no brakes. I'll call you down."],
    aggr_lo: ["You just check and call. Easy to read.", "So passive. When you bet, I believe it.", "You never take the lead."],
    pf_hi: ["Your blinds are mine. You always fold them.", "Raise, you fold. I'll keep raising.", "Fit or fold, huh? I'll take the blinds."],
    pf_lo: ["You defend everything. I'll open less.", "You won't give up your blind, will you?", "Fine, I'll raise real hands into you."],
  };
  for (const k of Object.keys(mirrorLines)) TALK['mirror_' + k] = { nit: mirrorLines[k], maniac: mirrorLines[k], station: mirrorLines[k], regular: mirrorLines[k], shark: mirrorLines[k] };
  // Now and then (30% of the chances), a bot with an 80%+ sure belief says it out loud, at most once every 15 hands.
  const mirrorSaid = {};
  function mirrorTalk() {
    if (TUT) return; // the tutorial gets to the Mirror in its own step
    if (!P.talk || G.talk) return;
    const top = mirrorTop().filter(x => x.conf >= 0.8 && !(mirrorSaid[x.id] != null && G.hid - mirrorSaid[x.id] < 15));
    if (!top.length || E.rand() > 0.3) return;
    const x = top[0], p = G.ids.indexOf(x.id);
    if (p <= 0) return;
    const before = G.talk;
    talk(p, 'mirror_' + x.k + '_' + x.side, `${x.name} thinks ${x.text}: ${pct(x.est)} against a typical ${pct(x.prior)} (${pct(x.conf)} sure). So it ${x.does}. ` +
      'Knowing what it believes is a lever: do the opposite and it pays.', { mirror: x });
    if (G.talk !== before) mirrorSaid[x.id] = G.hid;
  }

  // What YOUR dossier says about a bot's folding, ready to quote. Empty until you have 5+ observations.
  function foldEvidence(p) {
    const d = dos(G.ids[p]), st = betaStat(d.fold);
    if (st.n < 5) return '';
    return ` You've seen ${nameOf(p)} fold ${d.fold[0]} of ${st.n} times to your bets (90% range ${pct(st.lo)}–${pct(st.hi)}).`;
  }
  // A habit claim needs your dossier to back it: the whole 90% band past the line, from at least a handful of hands.
  function claimOK(id, c) {
    const d = dos(id), f = betaStat(d.fold), sd = betaStat(d.sd), vp = betaStat(d.vpip);
    if (c === 'callsMuch') return f.n >= 8 && f.hi < 0.35;
    if (c === 'honest') return sd.n >= 5 && sd.hi < 0.25;
    if (c === 'bluffs') return sd.n >= 5 && sd.lo > 0.3;
    if (c === 'tight') return vp.n >= 15 && vp.hi < 0.25;
    return false;
  }
  // One line per hand at most, and the same bot stays quiet for 2 hands after it speaks.
  function talk(p, trigger, why, info) {
    if (!P.talk || G.talk || p <= 0) return;
    const id = G.ids[p];
    if (lastSpoke[id] != null && G.hid - lastSpoke[id] < 3) return;
    const pool = (TALK[trigger][botOf(p).arch] || []).filter(l => typeof l === 'string' || claimOK(id, l.c)).map(l => typeof l === 'string' ? l : l.t);
    if (!pool.length) return;
    // The bubble stays until you deal (at least 8s) or tap it away. Your first 10 lines open with the why showing.
    const t = { p, id, name: nameOf(p), trigger, line: pool[Math.floor(E.rand() * pool.length)], why, info,
      open: P.talkSeen < 10, gone: false, t0: Date.now() };
    P.talkSeen++; savePrefs();
    G.talk = t;
    bub = t;
    feed.unshift({ name: t.name, line: t.line, why, t0: t.t0 });
    if (feed.length > 6) feed.length = 6;
    lastSpoke[id] = G.hid;
    L(`${nameOf(p)}: "${t.line}"`);
    if (P.stay === 'short') stayTimer(t, SHORT_MS);
  }

  // How strong a shown hand is on the final board: the share of random hands it beats (a rank, not a win chance).
  const showStrength = p => E.equityVsRandom(G.hole[p], G.board, plo() ? 120 : 300, 1);

  // ---------- mucked cards and all-in tags ----------
  const RANK_WORD = ['deuces', 'threes', 'fours', 'fives', 'sixes', 'sevens', 'eights', 'nines', 'tens', 'jacks', 'queens', 'kings', 'aces'];
  const rankCh = r => E.RK[r] === 'T' ? '10' : E.RK[r];
  // What a folded hand was, in a few words. Folded on the river: what it made ("K-high", "a pair of nines").
  // Folded earlier: just the cards ("K-7 suited"), so a preflop fold never reads as "folded two pair".
  function muckLabel(p) {
    const h = G.hole[p];
    if (G.foldAt[p] === 5) {
      const sc = E.evalHand(h, G.board), c = E.categoryOf(sc), top = Math.floor(sc / 28561) % 13; // 13^4: first tie-break rank
      if (c === 0) return `Folded ${rankCh(top)}-high`;
      if (c === 1) return `Folded a pair of ${RANK_WORD[top]}`;
      return 'Folded ' + ([4, 5, 6, 8].indexOf(c) >= 0 ? 'a ' : '') + E.CAT_NAMES[c].toLowerCase();
    }
    if (h.length !== 2) return 'Mucked';
    const [a, b] = h.map(c => c >> 2).sort((x, y) => y - x);
    if (a === b) return `Folded pocket ${RANK_WORD[a]}`;
    return `Folded ${rankCh(a)}-${rankCh(b)}${(h[0] & 3) === (h[1] & 3) ? ' suited' : ''}`;
  }

  // "You were 82%. Robbed." / "You were 9%. Suckout." / "9 outs, about 36%." Built from the equity
  // when the money went in (G.allInEq), never from the result alone.
  function buildTag(contested) {
    if (G.allInEq == null || !live(0)) return null;
    const e = G.allInEq, x = Math.round(e * 100);
    const mine = G.pots.filter(pt => pt.elig.length > 1 && pt.elig.indexOf(0) >= 0);
    const scooped = mine.length > 0 && mine.every(pt => pt.winners.length === 1 && pt.winners[0] === 0);
    const lost = contested[0] === 0;
    const o = G.outs;
    const outsTxt = o ? `${o.n} outs, about ${pct(o.rule)}.` : '';
    const outsWhy = o ? `Rule of ${o.per === 4 ? 4 : 2}: with ${o.per === 4 ? 'two cards' : 'one card'} to come, each out is worth about ${o.per}%.` : '';
    if (lost && e >= 0.7) return { kind: 'robbed', tone: 'bad', main: `You were ${pct(e)}. Robbed.`, sub: outsTxt, why: `You win that spot ${x} times in 100. This was one of the other ${100 - x}.` };
    if (scooped && e <= 0.3) return { kind: 'suckout', tone: 'good', main: `You were ${pct(e)}. Suckout.`, sub: outsTxt, why: `You win that spot only ${x} times in 100. Enjoy it.` + (o ? ' ' + outsWhy : '') };
    if (o) return { kind: 'outs', tone: scooped ? 'good' : lost ? 'bad' : '', main: outsTxt + (scooped ? ' Got there.' : lost ? ' Missed.' : ''), sub: '', why: outsWhy };
    return null;
  }

  // ---------- avatars ----------
  // Small portraits (inline SVG, 40x40), no image files and no emoji. Each generated bot gets a look drawn from
  // its table seed: background, skin, hair style and colour, glasses, hat, shirt, beard, mouth, earring.
  const AVP = {
    bg: ['#2b4a6b', '#5a1f2b', '#1f5a57', '#24405f', '#4a3b6b', '#5b4a1f', '#1f4a33', '#603b2a', '#3d2f52', '#20535f'],
    skin: ['#f3d2b3', '#ebc5a0', '#e2b88c', '#d9a77c', '#c68a5c', '#a8714a', '#8a5a3a', '#6b4430'],
    hair: ['#141414', '#3b2a1e', '#6b4423', '#a0672b', '#d9b25a', '#9a9a9a', '#e8e2d0', '#b5502e'],
    cloth: ['#7a5a3a', '#c0392b', '#d4508a', '#2d3e50', '#2f9e6c', '#d6b14a', '#3a6ea5', '#6b4c9a', '#e6e0cf', '#1c1c1c'],
  };
  function genLook(r) {
    const pick = a => a[Math.floor(r() * a.length)];
    const odds = (ws) => { let x = r() * ws.reduce((a, b) => a + b, 0); for (let i = 0; i < ws.length; i++) { x -= ws[i]; if (x < 0) return i; } return 0; };
    return { bg: pick(AVP.bg), skin: pick(AVP.skin), hair: odds([1, 3, 3, 2, 2, 1]), hc: pick(AVP.hair), glasses: odds([5, 2, 2, 1]),
      hat: odds([6, 2, 1, 1]), shirt: pick(AVP.cloth), hatc: pick(AVP.cloth), beard: odds([6, 2, 2]), mouth: odds([3, 2, 2]), ear: r() < 0.18 };
  }
  // Darken a #rrggbb colour by a factor (for hat brims and shadows).
  const shade = (hex, f) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('');
  function avatarSVG(L) {
    const hc = L.hc, sk = L.skin;
    let back = '', front = '';
    if (L.hair === 3) back = `<path d="M10 20c0-7 4.5-11 10-11s10 4 10 11v9h-4v-9H14v9h-4z" fill="${hc}"/>`;
    if (L.hair === 4) back = `<g fill="${hc}"><circle cx="12" cy="18" r="6"/><circle cx="28" cy="18" r="6"/><circle cx="14" cy="11" r="6"/><circle cx="26" cy="11" r="6"/><circle cx="20" cy="9" r="6"/></g>`;
    if (L.hair === 1) front = `<path d="M12 18.5c0-5.8 3.6-8.9 8-8.9s8 3.1 8 8.9c-1.8-2.7-4.6-3.9-8-3.9s-6.2 1.2-8 3.9z" fill="${hc}"/>`;
    if (L.hair === 2) front = `<path d="M11.8 19c0-6.4 3.8-9.6 8.6-9.6 4.6 0 8.2 2.4 8.2 7.4-2.2-2.4-5.2-3.2-8.6-3.2-3.6 0-6.2 2-8.2 5.4z" fill="${hc}"/>`;
    if (L.hair === 3 || L.hair === 4) front = `<path d="M12.6 18c1-4.4 4-6.6 7.4-6.6s6.4 2.2 7.4 6.6c-2.2-2.2-4.4-3.2-7.4-3.2s-5.2 1-7.4 3.2z" fill="${hc}"/>`;
    if (L.hair === 5) front = `<path d="M18.2 8.6h3.6l-.4 6.4h-2.8z" fill="${hc}"/>`;
    const beard = L.beard === 2 ? `<path d="M12.4 21c.4 6 3.6 9 7.6 9s7.2-3 7.6-9c-1.6 2.4-4.4 3-7.6 3s-6-.6-7.6-3z" fill="${hc}"/>`
      : L.beard === 1 ? `<path d="M13.4 23c1.2 3.8 3.6 5.6 6.6 5.6s5.4-1.8 6.6-5.6c-2 1.6-4.2 2.2-6.6 2.2s-4.6-.6-6.6-2.2z" fill="${shade(sk, 0.72)}" opacity=".55"/>` : '';
    const eyes = '<circle cx="17.2" cy="20.8" r=".9" fill="#2a1a12"/><circle cx="22.8" cy="20.8" r=".9" fill="#2a1a12"/>';
    const glasses = L.glasses === 1 ? '<g fill="none" stroke="#d6b14a" stroke-width=".9"><circle cx="17" cy="20.8" r="2.4"/><circle cx="23" cy="20.8" r="2.4"/><path d="M19.4 20.8h1.2"/></g>'
      : L.glasses === 2 ? '<g fill="none" stroke="#1b1b1b" stroke-width="1"><rect x="14.4" y="19" width="5" height="3.6" rx=".6"/><rect x="20.6" y="19" width="5" height="3.6" rx=".6"/><path d="M19.4 20.6h1.2"/></g>'
      : L.glasses === 3 ? '<rect x="13.4" y="18.8" width="6" height="3.4" rx="1.3" fill="#0b0b0b"/><rect x="20.6" y="18.8" width="6" height="3.4" rx="1.3" fill="#0b0b0b"/><path d="M19 19.8h2" stroke="#0b0b0b"/>' : '';
    const mouth = L.mouth === 0 ? '<path d="M17 24.2q3 2.6 6 0" stroke="#7a3328" stroke-width="1.2" fill="none" stroke-linecap="round"/>'
      : L.mouth === 1 ? '<path d="M17.8 25h4.4" stroke="#7a3328" stroke-width="1.1" stroke-linecap="round"/>'
      : '<path d="M17.4 25q3 1.2 5.4-1.2" stroke="#7a3328" stroke-width="1.1" fill="none" stroke-linecap="round"/>';
    const hd = shade(L.hatc, 0.7);
    const hat = L.hat === 1 ? `<path d="M11 17c0-5.2 4-8.4 9-8.4s9 3.2 9 8.4z" fill="${L.hatc}"/><path d="M10 16.3h17.5l3.5 2H10z" fill="${hd}"/>`
      : L.hat === 2 ? `<path d="M11.4 17.5c0-6 3.8-9.2 8.6-9.2s8.6 3.2 8.6 9.2z" fill="${L.hatc}"/><rect x="11" y="15.8" width="18" height="3" rx="1.2" fill="${hd}"/><circle cx="20" cy="8.4" r="1.8" fill="${L.hatc}"/>`
      : L.hat === 3 ? `<path d="M8 17.2h24l-2 1.6H10z" fill="${hd}"/><path d="M13 17c.4-5 3-7.6 7-7.6s6.6 2.6 7 7.6z" fill="${L.hatc}"/><rect x="13" y="14.6" width="14" height="1.6" fill="#111" opacity=".45"/>` : '';
    return `<rect width="40" height="40" fill="${L.bg}"/>${back}<path d="M5 40c1-8 7-11.5 15-11.5S34 32 35 40z" fill="${L.shirt}"/>` +
      `<rect x="17" y="25.5" width="6" height="4.5" fill="${shade(sk, 0.9)}"/><circle cx="20" cy="20.5" r="8" fill="${sk}"/>` +
      (L.hat ? '' : front) + beard + eyes + glasses + mouth + hat + (L.ear ? '<circle cx="12.3" cy="23.2" r="1.1" fill="#FFCB05"/>' : '');
  }
  const AV_YOU = '<rect width="40" height="40" fill="#f3eedf"/><circle cx="20" cy="16" r="7" fill="#00274C"/>' +
    '<path d="M6 40c1.5-9 7-13 14-13s12.5 4 14 13z" fill="#00274C"/>';
  const botById = id => BOTS.find(b => b.id === id) || (id === 'shark' ? SHARK : DAILY_BOT && DAILY_BOT.id === id ? DAILY_BOT : null) || (id === 'tutor-dot' ? TUTOR_BOT : null) || (ROSTER && ROSTER.bots[id]) || cloneBot(id);
  const avatar = id => { const b = id === 'you' ? null : botById(id); return `<svg viewBox="0 0 40 40" aria-hidden="true">${b ? avatarSVG(b.look) : AV_YOU}</svg>`; };

  // ---------- rendering: the table ----------
  // Positions are % of the felt (center of each element). Seat 0 is always you, bottom middle,
  // and the rest go clockwise: left, top-left, top-right, right. `say` is the side the action bubble
  // sticks out of the name plate; `talk` is where the trash-talk bubble goes
  // (a = above the plate, b = below the cards, r = right of the cards).
  const LAYOUT = {
    2: [{ seat: [50, 94], bet: [50, 72], puck: [35, 86], say: 'r' },
      { seat: [50, 6], bet: [50, 28], puck: [38, 15], say: 'r', talk: 'r' }],
    5: [{ seat: [50, 94], bet: [50, 72], puck: [35, 86], say: 'r' },
      { seat: [10, 50], bet: [25, 50], puck: [12, 78], say: 'd', talk: 'a' },
      { seat: [31, 6], bet: [33, 29], puck: [19, 14], say: 'l', talk: 'l' },
      { seat: [69, 6], bet: [67, 29], puck: [81, 14], say: 'r', talk: 'r' },
      { seat: [90, 50], bet: [75, 50], puck: [88, 78], say: 'd', talk: 'a' }],
  };
  // Six players (the Shark unlocked): the same five seats plus one at the bottom right. His bubble lines go to the
  // table-talk feed only (talk: 'none'): a bubble there would cover your cards.
  LAYOUT[6] = LAYOUT[5].concat([{ seat: [81, 87], bet: [70, 70], puck: [64, 79], say: 'r', talk: 'none' }]);
  const LOCKED_AT = [81, 88];
  const at = xy => `left:${xy[0]}%;top:${xy[1]}%`;

  // `seen` remembers which cards are already on screen, so only newly dealt cards animate.
  let seen = { g: null, board: 0, hole: false, rev: [] };
  let sayKey = [], talkKey = [], tagKey = '';
  let tipPinned = -1, resetArmed = 0, wipeArmed = 0;

  function cardHTML(c, hidden, fresh, delay) {
    const st = fresh ? ` style="--d:${delay || 0}ms"` : '', dl = fresh ? ' deal' : '';
    if (hidden) return `<div class="card back${dl}"${st}></div>`;
    const r = E.RK[c >> 2], s = c & 3, red = (s === 1 || s === 2), ch = E.SUIT_CH[s];
    return `<div class="card${red ? ' red' : ''}${dl}"${st}><span class="ix"><b>${r === 'T' ? '10' : r}</b><i>${ch}</i></span><span class="pip">${ch}</span></div>`;
  }

  // A small chip stack: more chips for bigger bets (roughly one more per doubling).
  function chipsHTML(amt, small) {
    if (amt <= 0) return '';
    const n = Math.min(7, 1 + Math.floor(Math.log2(amt / BB + 1)));
    let h = '';
    for (let i = 0; i < n; i++) h += `<i class="chip c${i % 3}" style="--i:${i}"></i>`;
    return `<span class="stackc${small ? ' sm' : ''}">${h}</span>`;
  }

  // Seats are built once per table shape; render() then only fills them in.
  function buildSeats() {
    const box = $('seats'), key = G.mode + ':' + G.n + ':' + G.game + ':' + sharkOpen();
    if (box.getAttribute('data-k') === key) return;
    box.setAttribute('data-k', key);
    sayKey = []; talkKey = [];
    const lay = LAYOUT[G.n], cls = (G.n > 2 ? ' mini' : '') + (G.game === 'plo' ? ' four' : '');
    let h = '';
    for (let p = 0; p < G.n; p++) h += `<div id="bet${p}" class="bet" style="${at(lay[p].bet)}"></div>`;
    for (let p = 0; p < G.n; p++) {
      const say = `<div id="say${p}" class="say ${lay[p].say}"></div>`;
      if (p === 0) {
        h += `<div id="seat0" class="seat you" style="${at(lay[0].seat)}"><div id="cards0" class="cards${G.game === 'plo' ? ' four' : ''}"></div>` +
          `<div class="readwrap"><div id="plaque0" class="plaque you"></div>${say}</div></div>`;
      } else {
        const flip = lay[p].seat[0] > 50 ? ' flip' : lay[p].seat[0] < 50 ? ' west' : '';
        h += `<div id="seat${p}" class="seat bot${flip}" style="${at(lay[p].seat)}">` +
          `<div class="readwrap"><button id="plaque${p}" class="plaque" data-seat="${p}" aria-describedby="tip${p}"></button>${say}` +
          `<div id="tip${p}" class="pop placard tip" role="tooltip"></div><div id="disc${p}" class="disc"></div><div id="hint${p}" class="hintb"></div></div>` +
          `<div id="cards${p}" class="cards${cls}"></div>` +
          `<div id="talk${p}" class="talk ${lay[p].talk}" role="status" aria-live="polite"></div></div>`;
      }
    }
    // The empty 6th seat: locked until you're up 400bb net. The Shark sits there once you get there.
    if (G.mode === 'table' && !sharkOpen()) h += `<div class="seat lockseat" style="${at(LOCKED_AT)}"><div class="plaque lockp" title="Win ${SHARK_NET}bb (net) to unlock this seat">` +
      `<span class="mono av">${LOCK_SVG}</span><span class="pl-id"><b>Empty seat</b><em id="lockprog"></em></span></div></div>`;
    box.innerHTML = h;
  }

  // The line under a bot's name: never its style (that's for you to find out). Until you crack a secret it only says
  // how long you've watched it. A cracked secret shows its label with a small stamp (the latest one you cracked).
  // No "case ready" marker either: judging the evidence is your job.
  function plaqueSub(p) {
    const d = dos(botOf(p).id), b = botOf(p);
    const cr = b.sec ? caseOf(b.id).cracked : {}, ks = Object.keys(cr).sort((x, y) => cr[y].at - cr[x].at);
    if (ks.length) return `<i class="pstamp" title="Cracked">✓</i>${CLAIMS[ks[0]].t}${ks.length > 1 ? ` <span class="pmore">+${ks.length - 1}</span>` : ''}`;
    const rv = rivalryLine(b.id); // a rival: "Up 120bb on you"
    if (rv) return `<span class="riv${rivOf(b.id).net > 0 ? ' dn' : ' up'}">${rv}</span>`;
    const hs = Math.round(d.hands);
    return hs ? `${hs} hand${hs === 1 ? '' : 's'} watched` : 'New face';
  }
  const LOCK_SVG = '<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" fill="#0d1b2a"/><path d="M14 18v-4a6 6 0 0 1 12 0v4" fill="none" stroke="#FFCB05" stroke-width="2.4"/><rect x="11" y="18" width="18" height="13" rx="2.5" fill="#FFCB05"/><circle cx="20" cy="24" r="2" fill="#0d1b2a"/></svg>';
  function plaqueHTML(p) {
    const me = p === 0, b = me ? null : botOf(p);
    const stack = G.stacks[p] === 0 && !G.over ? 'All-in' : fmt(G.stacks[p]);
    const stg = !me && G.mode === 'tower' && b.mood && b.arch !== 'shark' ? tiltStage(b.mood.tilt || 0) : 'calm';
    return `<span class="mono av${!me && b.clown && G.mode === 'tower' ? ' clown' : ''}">${avatar(G.ids[p])}</span><span class="pl-id"><b>${me ? 'You' : b.name}</b><em>${me ? 'Hero' : plaqueSub(p)}</em></span>` +
      (stg !== 'calm' ? `<span class="tstage ${stg}" title="Its real tilt: ${pct(b.mood.tilt)}">${STAGE_WORD[stg]}</span>` : '') +
      `<span class="pl-stack">${stack}</span>${me ? '' : readBadge(p)}` +
      // a chip fiddle (one of the tells, see tellSignals) while it decides
      (G.think && G.think.p === p && G.think.fiddle && G.turn === p && !G.over ? '<span class="fidc" title="Fiddling with chips"><i></i><i></i></span>' : '');
  }

  // The action bubble: pops out of the name plate each time the player does something.
  function renderSay(p) {
    const el = $('say' + p), mucking = G.over && !!(G.peeked && G.peeked[p]), txt = mucking ? '' : G.lastAct[p], kind = G.lastKind[p] || 'blind';
    const key = G.hid + '|' + txt + '|' + kind;
    if (sayKey[p] === key) return;
    sayKey[p] = key;
    const side = LAYOUT[G.n][p].say;
    el.className = 'say ' + side;
    el.textContent = txt;
    if (!txt) return;
    void el.offsetWidth; // restart the pop animation
    el.className = `say ${side} ${kind} on`;
  }

  // Trash-talk bubble: one line, tap it for one sentence of why. Never blocks the game.
  function renderTalk(p) {
    if (!doc || !G) return;
    const el = $('talk' + p);
    if (!el) return;
    const t = bub, on = !!(P.talk && t && t.id === G.ids[p] && !t.gone);
    const key = on ? t.t0 + '|' + t.open : '';
    if (talkKey[p] === key) return;
    const fresh = on && !(talkKey[p] || '').startsWith(t.t0 + '|');
    talkKey[p] = key;
    const side = LAYOUT[G.n][p].talk || 'a';
    if (!on || side === 'none') { el.className = 'talk ' + side; return; }
    el.innerHTML = `<button class="tx" data-tx="1" aria-label="Dismiss">×</button><span class="tl">${t.line}</span><i class="tq">why?</i><span class="tw">${t.why}</span>`;
    if (fresh) { el.className = 'talk ' + side; void el.offsetWidth; } // restart the pop animation
    el.className = `talk ${side} on${t.open ? ' open' : ''}`;
  }

  // All-in stamp under the result message.
  function renderTag() {
    const el = $('tag'), t = G.over && P.tags ? G.tag : null;
    const key = t ? G.hid + '|' + !!t.open : '';
    if (tagKey === key) return;
    const fresh = t && !tagKey.startsWith(G.hid + '|');
    tagKey = key;
    if (!t) { el.className = ''; el.innerHTML = ''; return; }
    el.innerHTML = `<b>${t.main}</b>${t.sub ? `<span class="ts">${t.sub}</span>` : ''}<span class="tw">${t.why}</span>`;
    if (fresh) { el.className = ''; void el.offsetWidth; }
    el.className = `on ${t.tone}${t.open ? ' open' : ''}`;
  }

  function render() {
    if (!G || !doc || headless) return;
    if (seen.g !== G) seen = { g: G, board: 0, hole: false, rev: [] };
    buildSeats();
    if (G.turn === 0 && !G.over && !G.heroWait) G.heroWait = Date.now(); // your decision clock (the tilt detector)
    renderTower();
    const res = G.result, n = G.n;

    $('gamerow').innerHTML = [['nlh', "Hold'em", 'No-limit'], ['plo', 'PLO', 'Pot-limit Omaha']].map(([k, t, s]) =>
      `<button class="gbtn${game === k ? ' on' : ''}" data-game="${k}"><b>${t}</b><small>${s}</small></button>`).join('');
    $('botrow').innerHTML =
      `<button class="botbtn tablebtn${mode === 'table' ? ' on' : ''}" data-mode="table" title="You against every bot at once">` +
      `<span class="mono">${G.n > 2 ? G.n : seatsFor('table').length}</span><span class="bt"><b>Full table</b><small>${seatsFor('table').length} players</small></span></button>` +
      (d => `<button class="botbtn dailybtn${mode === 'daily' ? ' on' : ''}" data-mode="daily" title="Today's suspect: the same bot and the same cards for everyone">` +
        `<span class="mono">#${d.num}</span><span class="bt"><b>Daily case</b><small>${d.done ? (d.ranked ? 'Closed: see result' : 'Replay closed') : d.hands ? `Hand ${d.hands}/${DAILY_MAX}` : 'New suspect'}</small></span></button>`)(ensureDaily()) +
      '<span class="navsep">Heads-up</span>' +
      BOTS.map((b, i) =>
        `<button class="botbtn hu${mode === i ? ' on' : ''}" data-mode="${i}" title="Heads-up vs ${b.name}">` +
        `<span class="mono av">${avatar(b.id)}</span><span class="bt"><b>${b.name}</b></span></button>`).join('') +
      (sharkOpen() ? `<button class="botbtn hu${mode === 4 ? ' on' : ''}" data-mode="4" title="Heads-up vs the Shark"><span class="mono av">${avatar('shark')}</span><span class="bt"><b>Shark</b></span></button>`
        : `<button class="botbtn hu locked" disabled title="Locked: be up ${SHARK_NET}bb net to unlock"><span class="mono av">${LOCK_SVG}</span><span class="bt"><b>Locked</b></span></button>`);
    const net = (W.stacks.you - W.buyins.you) / BB;
    renderWallet(net);

    // seats, cards (dealt one at a time around the table, starting left of the button), bets
    const step = G.game === 'plo' ? 40 : 70, shownNow = [];
    for (let p = 0; p < n; p++) {
      const pl = $('plaque' + p);
      const win = G.over && res && res.winners.indexOf(p) >= 0;
      pl.className = 'plaque' + (p === 0 ? ' you' : '') + (G.turn === p ? ' active' : '') + (win ? ' winner' : '');
      pl.innerHTML = plaqueHTML(p);
      const seat = $('seat' + p);
      const mucking = G.over && !!(G.peeked && G.peeked[p]); // a folded hand you peeked at
      seat.className = 'seat ' + (p === 0 ? 'you' : 'bot') + (p > 0 && LAYOUT[n][p].seat[0] > 50 ? ' flip' : '') + (p > 0 && LAYOUT[n][p].seat[0] < 50 ? ' west' : '') +
        (G.folded[p] ? ' folded' : '') + (mucking ? ' mucking' : '') + (tipPinned === p ? ' pinned' : '');

      const show = p === 0 || G.reveal[p] || mucking;
      shownNow[p] = show;
      const flip = p > 0 && show && !seen.rev[p];
      const order = (p - G.button - 1 + n) % n;
      // While you're busted there are no cards; invisible placeholders keep every seat where it was.
      $('cards' + p).innerHTML = G.idle ? '<div class="card ghost"></div>'.repeat(G.game === 'plo' ? 4 : 2)
        : G.hole[p].map((c, i) => cardHTML(c, !show, !seen.hole || flip, !seen.hole ? (i * n + order) * step : G.over && G.result && G.result.reason === 'showdown' ? order * 300 + i * 110 : i * 90)).join('') +
          (mucking ? `<span class="mcap">${muckLabel(p)}</span>` : '') +
          (p > 0 && G.over && G.folded[p] && !mucking && !G.idle ? (peeksLeft() > 0 ? `<button class="peekb" data-peek="${p}" title="Spend a peek: see this folded hand (counts as evidence)">Peek <small>${peeksLeft()} left</small></button>` : '') : '');
      const hz = p > 0 ? $('hint' + p) : null; // the one first-run hint: the starter bot's plaque, until you open any case file
      if (hz) { const on = !!botOf(p).starter && (TUT ? TUT.step === 4 && !TUT.cracked : !Object.keys(CASES).some(id => CASES[id] && CASES[id].opened)); hz.className = 'hintb' + (on ? ' on' : ''); hz.textContent = on ? 'Psst. I have a secret. Click me.' : ''; }
      const fd = null, dz = $('disc' + p); // style labels stay hidden until you crack a secret (badges are still checked, never shown on the seat)
      if (dz) { dz.className = 'disc' + (fd ? ' on' : ''); dz.innerHTML = fd ? `<b>Discovered</b> ${fd.text}` : ''; }

      $('bet' + p).innerHTML = (!G.over && G.roundBet[p] > 0) ? chipsHTML(G.roundBet[p]) + `<b>${fmt(G.roundBet[p])}</b>` : '';
      renderSay(p);
      if (p > 0) { renderRead(p); renderTalk(p); }
    }
    seen.hole = true; seen.rev = shownNow.slice();
    renderTag();

    let b = '';
    for (let i = 0; i < 5; i++) {
      b += G.board[i] == null ? '<div class="card empty"></div>'
        : cardHTML(G.board[i], false, i >= seen.board, (i - seen.board) * 90);
    }
    $('board').innerHTML = b;
    const lp = $('lockprog');
    if (lp && G.mode === 'table' && !sharkOpen()) lp.textContent = `Up ${SHARK_NET}bb net to unlock · you: ${signed(Math.round(net * 10) / 10)}bb`;
    seen.board = G.board.length;

    $('pot').className = G.pot > 0 ? '' : 'gone';
    $('pot').innerHTML = chipsHTML(G.pot, true) + `<span class="lbl">Pot</span><b>${fmt(G.pot)}</b>`;
    const puck = $('dealer'), pk = LAYOUT[n][G.button].puck;
    puck.style.left = pk[0] + '%'; puck.style.top = pk[1] + '%';
    puck.className = 'puck' + (G.idle ? ' gone' : '');
    $('msg').textContent = G.msg || '';
    $('gameTag').textContent = (G.game === 'plo' ? 'Pot-limit Omaha' : "No-limit Hold'em") + ' · blinds ½/1bb · 100bb buy-in';

    renderActions();
    renderCoach();
    renderFeed();
    renderPopups();
    $('log').innerHTML = G.log.map(x => `<div>${x}</div>`).join('');
    $('logLast').textContent = G.log[G.log.length - 1] || '';

    if (G.over && P.auto && !G.autoQueued && W.stacks.you > 0 && !TUT) {
      const g = G; G.autoQueued = true;
      setTimeout(() => { if (G === g && P.auto) newHand(); }, beatMs());
    }
    if (G.over && !G.slid) { G.slid = true; slideChips(); }
    if (caseId) renderCase();
    renderMirror();
    renderTutor();
  }

  // Pacing: the beat before the next hand (auto-deal) is quick after a small pot and longer after a big pot or
  // a bad beat. It never blocks you: Space deals right away.
  function beatMs() {
    const pot = sum(G.pots.map(pt => pt.amount)) / BB;
    return G.tag && G.tag.kind === 'robbed' ? 4200 : pot >= 40 ? 3600 : pot < 6 ? 1700 : 2600;
  }
  // Chips slide from the pot to each winner (Web Animations). Bigger pots slide slower.
  function slideChips() {
    if (!doc || headless || !G.result || typeof document.createElement !== 'function') return;
    const felt = $('felt'), pot = sum(G.pots.map(pt => pt.amount)) / BB;
    if (!felt || !felt.appendChild) return;
    for (const p of G.result.winners) {
      const el = document.createElement('div'), to = LAYOUT[G.n][p].seat;
      el.className = 'slide';
      el.innerHTML = chipsHTML(Math.max(BB, G.won[p]));
      felt.appendChild(el);
      const a = el.animate ? el.animate([{ left: '50%', top: '33%', opacity: 1 }, { left: to[0] + '%', top: (to[1] > 50 ? to[1] - 14 : to[1] + 10) + '%', opacity: 0.2 }],
        { duration: pot >= 40 ? 1100 : 700, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' }) : null;
      setTimeout(() => el.remove(), pot >= 40 ? 1200 : 800);
      if (!a) el.remove();
    }
  }

  // Chips, net and the skill score. The skill number pops a small +/- each time it moves.
  let skillKey = '';
  function renderWallet(net) {
    // with the live math hidden, the skill number waits for the end of the hand (its tick would give the grade away)
    const lm = liveMath(), sf = lm ? G.skillFlash : null, key = G.hid + ':' + (sf ? sf.n : 0);
    const fresh = sf && sf.v !== 0 && key !== skillKey;
    skillKey = key;
    const shownSkill = lm ? W.skill : W.skill - sum(G.decisions.map(d => d.skill));
    const delta = sf && sf.v !== 0 ? `<i class="skd ${sf.v > 0 ? 'up' : 'dn'}${fresh ? ' on' : ''}">${sf.v > 0 ? '+' : ''}${sf.v}</i>` : '';
    const L0 = W.ladder, R0 = RUNGS[L0.rung];
    const rungChip = `<button class="wl rungb" id="rungBtn" title="The Stakes Ladder: your rung and bankroll. Click for the ladder."><span class="lbl">${R0.name}</span><b>$${Math.round(L0.bank).toLocaleString('en-US')}</b></button>`;
    const html = `<span class="wl"><span class="lbl">Chips</span><b>${fmt(W.stacks.you)}</b></span>` +
      `<span class="wl"><span class="lbl">Net${W.stats.rebuys ? ` · ${W.stats.rebuys} rebuy${W.stats.rebuys === 1 ? '' : 's'}` : ''}</span><b class="${net >= 0 ? 'up' : 'dn'}">${signed(net)}bb</b></span>` +
      luckHTML() +
      `<span class="wl skill" title="Skill: goes up for good decisions, down for mistakes, by how much EV they won or lost. Separate from chips. High score: ${Math.round(W.best.skill).toLocaleString('en-US')}.">` +
      `<span class="lbl">Skill</span><b>${Math.round(shownSkill).toLocaleString('en-US')}</b>${delta}</span>` + rungChip;
    const el = $('wallet');
    if (fresh || el.getAttribute('data-k') !== html) { el.innerHTML = html; el.setAttribute('data-k', html); }
  }

  // Luck meter: a needle from cold to hot, placed at z (luck in standard errors, clamped to +-3). The words only say
  // hot or cold when |z| > 1.645, i.e. the swing is bigger than normal noise.
  function luckHTML() {
    const r = luckRead(), x = Math.max(-3, Math.min(3, r.z)), tone = r.z > 1.645 ? 'hot' : r.z < -1.645 ? 'cold' : '';
    const tip = r.n < 3 ? `Luck: needs 3+ all-ins to say anything (${r.n} so far).`
      : `Luck on ${r.n} all-ins: ${signed(Math.round(r.sum * 10) / 10)}bb vs your equity, give or take ${r.se.toFixed(1)}bb (one standard error). z = ${r.z.toFixed(2)}.`;
    return `<span class="wl luck ${tone}" title="${tip}"><span class="lbl">Luck</span><span class="lmeter"><i style="left:${((x + 3) / 6 * 100).toFixed(1)}%"></i></span><small>${r.label}</small></span>`;
  }

  // ---------- rendering: the coach strip (always reserves its space above the buttons) ----------
  // After each decision: icon + what you did + a word + the skill change; on a mistake, the better play in gold.
  // At the end of the hand it turns into a recap. Tap it (or press W) for the one-line why.
  const bbTxt = x => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(1) + 'bb';
  let coachKey = '';
  function renderCoach() {
    const el = $('coach');
    if (!el) return;
    const c = coach && !coach.gone ? coach : null;
    let cls = 'coach', l1, l2 = '';
    if (!c) {
      cls += ' empty';
      l1 = '<i class="c-ico">·</i><span class="c-idle">Your coach line shows up here after each decision.</span>';
    } else if (c.kind === 'dec' && !liveMath()) {
      // the live math is hidden on this rung: say so, and offer to buy it (Card Room, Casino) for this hand
      const R = RUNG();
      cls += ' hidden';
      l1 = `<i class="c-ico">?</i><b class="c-act">${c.d.label}</b><span class="c-word">Graded after the hand at the ${R.name}.</span>` +
        (R.hud === 'buy' ? `<button class="c-buy" data-buymath="1" title="See the grade, the glow and the numbers live for the rest of this hand">Buy the math · ${bbn(MATH_COST)}bb</button>` : '<span class="c-hint">Live math: post-hand only here</span>');
    } else if (c.kind === 'dec') {
      const d = c.d, sk = d.skill / 10;
      cls += ' ' + d.grade;
      l1 = `<i class="c-ico">${ICON[d.grade]}</i><b class="c-act">${d.label}</b><span class="c-word">${d.word}</span>` +
        `<span class="c-sk ${sk > 0 ? 'up' : sk < 0 ? 'dn' : ''}" title="Skill change">${bbTxt(sk)}</span>` +
        (d.better ? `<span class="c-better">Better: ${d.better.name} (+${d.better.gain.toFixed(1)}bb)</span>` : '');
      l2 = c.open ? `<span class="c-why">${d.say === d.word ? '' : d.say + '. '}${d.why}</span>` : '<span class="c-hint">Tap for why <kbd>W</kbd></span>';
    } else {
      const ds = c.ds, good = ds.filter(d => d.grade === 'good').length, bad = ds.filter(d => d.grade === 'bad').length;
      const sk = sum(ds.map(d => d.skill)) / 10;
      const worst = ds.filter(d => d.grade === 'bad').sort((a, b) => b.loss - a.loss)[0];
      // one line by default (the verdict in a few words); tap for the biggest miss and its why
      cls += ' recap' + (bad ? ' bad' : good ? ' good' : '') + (c.open ? ' open' : '');
      l1 = `<i class="c-ico">${bad ? ICON.bad : good ? ICON.good : ICON.close}</i><b class="c-act">Recap</b>` +
        `<span class="c-word">${good} good · ${bad} mistake${bad === 1 ? '' : 's'}${ds.length - good - bad ? ` · ${ds.length - good - bad} close` : ''}</span>` +
        `<span class="c-sk ${sk > 0 ? 'up' : sk < 0 ? 'dn' : ''}" title="Skill change this hand">${bbTxt(sk)} skill</span>` +
        `<span class="c-chips">${c.delta > 0 ? 'won' : c.delta < 0 ? 'lost' : 'even'}${c.delta ? ' ' + bbn(Math.abs(c.delta)) + 'bb' : ''}</span>` +
        `<span class="c-more">${c.open ? '▾' : '▸'}</span>`;
      const w = worst || ds[ds.length - 1];
      l2 = c.open ? `<span class="c-why">${worst ? `<b>Biggest miss:</b> ${worst.label} → ${worst.better.name} (+${worst.better.gain.toFixed(1)}bb). ` : ''}${STREETS[w.street]} ${w.label}: ${w.say}. ${w.why}</span>` : '';
    }
    const x = c ? '<button class="c-x" data-cx="1" aria-label="Dismiss">×</button>' : '';
    const html = `<div class="c1">${l1}${x}</div><div class="c2">${l2}</div>`;
    if (coachKey === cls + html) return;
    coachKey = cls + html;
    el.className = cls;
    el.innerHTML = html;
  }
  function toggleCoachWhy() {
    if (coach && !coach.gone) { coach.open = !coach.open; renderCoach(); return true; }
    return false;
  }

  // The last 6 lines of table talk. Each one opens to its why.
  let feedKey = '';
  function renderFeed() {
    const el = $('talkfeed');
    if (!el) return;
    const key = P.talk + ':' + feed.map(f => f.t0).join(',');
    if (feedKey === key) return;
    feedKey = key;
    el.className = P.talk ? '' : 'off';
    el.innerHTML = '<div class="tf-head"><span class="ptag">Table talk</span><small>Tap a line for the math</small></div>' +
      (feed.length ? '<div class="tf-list">' + feed.map(f => `<details class="tf-row"><summary><b>${f.name}</b><span>“${f.line}”</span></summary>` +
        `<p>${f.why}</p></details>`).join('') + '</div>'
        : '<p class="tf-none">Quiet so far. Bots speak up when the math says your play was clearly right or wrong.</p>');
  }

  // ---------- rendering: the action deck ----------
  // Your decisions this hand as coloured dots. Tap one for its line of why.
  function pipsHTML() {
    if (!P.glow || !G.decisions.length) return '';
    const ds = G.decisions, last = ds.length - 1;
    if (!liveMath()) return '<div class="pips" aria-label="Your decisions this hand">' + ds.map((d, i) => // no colours until the hand ends
      `<span class="pip hid" title="${d.label}: graded after the hand"><i>·</i>${i === last ? `<span>${d.label}</span>` : ''}</span>`).join('') + '</div>';
    return '<div class="pips" aria-label="Your decisions this hand">' + ds.map((d, i) =>
      `<button class="pip ${d.grade}" data-act="why" data-i="${i}" title="${d.label}: tap for why"><i>${ICON[d.grade]}</i>${i === last ? `<span>${d.label}</span>` : ''}</button>`).join('') + '</div>';
  }

  // Right after you act, a copy of the buttons stays up for ~1.6s while the bots act: the one you pressed glows
  // green / yellow / red (with a check, tilde or cross), and on a mistake the better play glows gold (star).
  // It never blocks you: it only shows while it's NOT your turn, and any click or key cancels it.
  function cancelGlow() {
    if (G && G.glow && !G.glow.off) { G.glow.off = true; render(); }
  }
  function renderGlow(el) {
    const gl = G.glow;
    if (!gl || gl.off || !P.glow || !gl.snap || Date.now() >= gl.until || G.turn === 0 || G.over || !liveMath()) return false;
    el.className = 'deck turn frozen';
    if (el.getAttribute('data-glow') !== String(gl.id)) {
      el.setAttribute('data-glow', gl.id);
      el.innerHTML = gl.snap;
      el.querySelectorAll('input').forEach(i => { i.disabled = true; });
      const mark = (k, c) => {
        const b = el.querySelector(k[0] === 'q' ? `[data-act="q"][data-q="${k.slice(1)}"]` : `[data-act="${k}"]`);
        if (b) b.classList.add('glow', c);
      };
      mark(gl.key, 'g-' + gl.grade);
      gl.gold.forEach(k => mark(k, 'g-gold'));
    }
    if (!gl.timer) { gl.timer = true; const g = G; setTimeout(() => { if (G === g) render(); }, Math.max(0, gl.until - Date.now()) + 20); }
    return true;
  }
  // Pot-limit has no separate all-in button: "Pot" is already the biggest bet allowed.
  const QUICK = () => plo() ? [['½ pot', 0.5], ['¾ pot', 0.75], ['Pot', 1]] : [['½ pot', 0.5], ['¾ pot', 0.75], ['Pot', 1], ['All-in', Infinity]];

  function raiseBounds() {
    const maxTo = maxRaiseTo(0);
    const minTo = Math.min(minRaiseTo(), maxTo);
    const canRaise = othersCanAct(0) && maxTo > G.maxBet;
    return { maxTo, minTo, canRaise };
  }

  // Quick sizes are fractions of the pot *after* you call, added on top of the call.
  // ("Pot" = call + the pot after calling, which is exactly the pot-limit maximum.)
  function quickTo(i) {
    const q = QUICK()[i];
    if (!q) return G.raiseTo;
    const toCall = toCallFor(0), after = G.pot + toCall, base = G.roundBet[0] + toCall;
    return q[1] === Infinity ? 1e9 : base + q[1] * after;
  }

  function raiseLabel() {
    const { maxTo } = raiseBounds();
    const allIn = G.raiseTo >= G.roundBet[0] + G.stacks[0];
    const verb = allIn ? 'All-in' : plo() && G.raiseTo >= maxTo ? (G.maxBet > 0 ? 'Raise pot' : 'Bet pot') : G.maxBet > 0 ? 'Raise to' : 'Bet';
    return `${verb} <b>${fmt(G.raiseTo)}</b>`;
  }

  // The leak card: one habit, one line, one challenge. Sits in the hand-over panel until the next deal.
  const leakHTML = c => `<div class="leakcard ${c.tone}"><span class="ptag">${c.title}</span><p>${c.line}</p>` +
    (c.sub ? `<p class="lc-ch">${c.sub}</p>` : '') + (c.why ? `<small>${c.why}</small>` : '') + '</div>';
  function reviewHTML() {
    const ds = G.decisions;
    if (!ds.length) return '<div class="review"><div class="rv-head"><span class="ptag">Your decisions</span></div>' +
      '<p class="rv-none">Nothing to grade: everyone folded to you.</p></div>';
    const good = ds.filter(d => d.grade === 'good').length, bad = ds.filter(d => d.grade === 'bad').length;
    const rest = ds.length - good - bad;
    const score = `<b class="up">${good}</b> good · <b class="${bad ? 'dn' : ''}">${bad}</b> mistake${bad === 1 ? '' : 's'}` +
      (rest ? ` · ${rest} neutral` : '');
    return `<div class="review"><div class="rv-head"><span class="ptag">Your decisions</span><span class="rv-score">${score}</span></div>` +
      `<div class="rv-list">${decRows(ds)}</div></div>`;
  }
  const decRows = ds => ds.map(d =>
    `<div class="rv-row ${d.grade}"><span class="rv-st">${STREETS[d.street]}</span><i class="vi">${ICON[d.grade]}</i>` +
    `<b class="rv-a">${d.label}</b><span class="rv-say">${d.say}</span><span class="rv-f f">${d.why}</span></div>`).join('');

  function renderActions() {
    const el = $('actions');
    if (renderGlow(el)) return;
    el.removeAttribute('data-glow');
    if (G.over) {
      const broke = W.stacks.you <= 0;
      const d = G.stacks[0] - G.start[0];
      el.className = 'deck over';
      const result = G.idle
        ? '<div class="hand-result"><span class="lbl">Wallet</span><b class="dn">Busted</b></div>'
        : `<div class="hand-result"><span class="lbl">This hand</span><b class="${d > 0 ? 'up' : d < 0 ? 'dn' : ''}">${d > 0 ? '+' : ''}${bbn(d)}bb</b></div>`;
      const mid = G.idle
        ? `<div class="review"><div class="rv-head"><span class="ptag">Out of chips</span></div><p class="rv-none">You've bought in ${W.buyins.you / START} time${W.buyins.you / START === 1 ? '' : 's'} so far. ` +
          'A rebuy adds 100bb to your wallet and counts against your net result.</p></div>'
        : shown('review') ? reviewHTML() : G.leakCard ? leakHTML(G.leakCard) : `<div class="rv-gap">${pipsHTML()}</div>`;
      const btn = broke
        ? '<button class="btn primary deal" data-act="rebuy">Rebuy 100bb<kbd>Space</kbd></button>'
        : `<button class="btn primary deal${P.auto ? ' auto' : ''}" data-act="next">Deal next hand<kbd>Space</kbd></button>`;
      el.innerHTML = result + mid + btn;
      return;
    }
    if (G.turn !== 0) {
      el.className = 'deck wait';
      const who = G.turn > 0 ? `<b>${nameOf(G.turn)}</b> is thinking` : 'Running it out';
      const dots = '<i class="dots"><i></i><i></i><i></i></i>';
      el.innerHTML = pipsHTML() + (G.folded[0]
        ? `<span class="waiting">You folded. ${who}${dots}</span>` +
          (G.ff ? '' : '<button class="btn skip" data-act="ff">Skip to result<kbd>Space</kbd></button>')
        : `<span class="waiting">${who}${dots}</span>`);
      return;
    }
    const toCall = toCallFor(0), callAmt = Math.min(toCall, G.stacks[0]);
    const { maxTo, minTo, canRaise } = raiseBounds();
    if (G.raiseTo == null || G.raiseTo < minTo || G.raiseTo > maxTo) G.raiseTo = minTo;
    // call your shot: optional read chips when a bot bets half the pot or more into you (see shotSpot)
    let h = '';
    const sp = shotSpot();
    if (sp) {
      const cur = (G.shots || []).find(x => x.ai === sp.ai);
      const chip = (k, t) => { const on = cur && cur.pick === k; return `<button class="shotc${on ? ' on' + (cur.conf >= 0.9 ? ' sure' : '') : ''}" data-read="${k}">${t}<small>${on ? (cur.conf >= 0.9 ? 'sure' : 'lean') : '&nbsp;'}</small></button>`; };
      h += `<div class="shot" title="Optional: your read on ${nameOf(sp.p)}'s bet. Tap twice if you're sure. Counts once its cards are shown."><span class="lbl">Read</span>${chip('bluff', 'Bluff')}${chip('value', 'Has it')}</div>`;
    }
    h += '<div class="basic">';
    if (toCall > 0) h += '<button class="btn fold" data-act="fold">Fold<kbd>F</kbd></button>';
    h += `<button class="btn call" data-act="call">${toCall > 0 ? `Call <b>${fmt(callAmt)}</b>` : 'Check'}<kbd>C</kbd></button></div>`;
    if (canRaise) {
      h += '<div class="raisebox"><div class="quick">' +
        QUICK().map((q, i) => `<button class="qs" data-act="q" data-q="${i}">${q[0]}<kbd>${i + 1}</kbd></button>`).join('') + '</div>';
      if (maxTo > minTo) h += `<input type="range" id="rs" min="${minTo}" max="${maxTo}" step="1" value="${G.raiseTo}" aria-label="Bet size">`;
      h += '<div id="meter" class="meter"></div></div>';
      h += `<button class="btn primary raise" data-act="raise"><span id="rl">${raiseLabel()}</span><kbd>R</kbd></button>`;
    }
    el.className = 'deck turn';
    el.innerHTML = h;
    syncSlider();
  }

  function syncSlider() {
    const { maxTo, minTo } = raiseBounds();
    const rs = $('rs'), rl = $('rl');
    if (rs) {
      rs.value = G.raiseTo;
      rs.setAttribute('value', G.raiseTo); // so a snapshot of the deck (the glow) keeps the slider where it was
      rs.style.setProperty('--p', (maxTo > minTo ? (G.raiseTo - minTo) / (maxTo - minTo) * 100 : 100).toFixed(1) + '%');
    }
    if (rl) rl.innerHTML = raiseLabel();
  }

  // Dragging the slider must not rebuild the slider, so this only touches the label and the meter.
  function setRaise(to) {
    if (!G || G.over || G.turn !== 0) return;
    const { maxTo, minTo } = raiseBounds();
    G.raiseTo = Math.max(minTo, Math.min(maxTo, Math.round(to)));
    syncSlider();
    renderMeter();
  }

  // ---------- rendering: training-wheel pop-ups (live hints, off by default) ----------
  function myEquity() {
    const opps = liveCount() - 1;
    const key = G.board.join(',') + '|' + G.street + '|' + opps;
    if (G.eqKey !== key) { G.eq = E.equityVsRandom(G.hole[0], G.board, iters(heroIters), opps); G.eqKey = key; }
    return G.eq;
  }

  function renderPopups() {
    if (!G || !doc) return;
    const mine = !G.over && G.turn === 0;
    const toCall = mine ? toCallFor(0) : 0, callAmt = Math.min(toCall, G.stacks[0]);
    const po = toCall > 0 ? E.potOdds(callAmt, G.pot) : null;
    const eq = mine && shown('eq') ? myEquity() : null;
    renderPotBubble(mine && toCall > 0 && shown('pot'), callAmt, po, eq);
    renderEquity(eq, po);
    renderMeter();
  }

  // Pot-odds bubble, pointing at the pot, only while you face a bet.
  function renderPotBubble(on, callAmt, po, eq) {
    const el = $('potBubble');
    el.className = 'pop placard bubble' + (on ? ' show' : '');
    if (!on) return;
    let h = '<div class="ptag">Pot odds</div>' +
      `<div class="prow"><b class="big">${(po * 100).toFixed(0)}<small>%</small></b>` +
      `<span class="pexp">equity needed to call<span class="f">call ÷ (pot + call)<br>= ${bbn(callAmt)} ÷ (${bbn(G.pot)} + ${bbn(callAmt)})</span></span></div>`;
    if (eq != null) {
      const ok = eq >= po;
      h += `<div class="v ${ok ? 'good' : 'bad'}">${ok ? '✓' : '✗'} Your ${pct(eq)} (vs random) ${ok ? 'clears the price' : 'falls short'}</div>`;
    }
    el.innerHTML = h;
  }

  // Equity bar beside your hole cards, with a tick at the pot-odds price when facing a bet.
  function renderEquity(eq, po) {
    const el = $('eqGauge'), on = eq != null;
    el.className = 'pop placard gauge' + (on ? ' show' : '') + (on && plo() ? ' wide' : '');
    if (!on) return;
    const opps = liveCount() - 1;
    const tone = po == null ? '' : eq >= po ? ' good' : ' bad';
    el.innerHTML =
      `<div class="gtrack${tone}"><i class="gfill" style="height:${(eq * 100).toFixed(1)}%"></i>` +
      (po != null ? `<i class="gneed" style="bottom:${(po * 100).toFixed(1)}%"></i>` : '') + '</div>' +
      `<div class="gread"><span class="ptag">Equity</span><b>${pct(eq)}</b><small>vs ${opps === 1 ? 'a random hand' : opps + ' random hands'}</small>` +
      (po != null ? `<small class="gneedl">price: ${pct(po)}</small>` : '') + '</div>';
  }

  // Break-even fold meter, attached to the bet slider. Updates live while dragging.
  function renderMeter() {
    if (!G || G.over || G.turn !== 0) return;
    const el = $('meter');
    if (!el) return;
    const on = shown('be') && G.raiseTo != null && raiseBounds().canRaise;
    el.className = 'meter' + (on ? ' show' : '');
    if (!on) { el.innerHTML = ''; return; }
    const B = G.raiseTo - G.roundBet[0], pot = G.pot;
    const be = E.breakEvenFold(B, pot), st = foldRead(liveBots(), be), who = st.who;
    let tone = '', verdict;
    if (st.n === 0) verdict = `No reads on ${who} yet. Bet and watch how often they fold.`;
    else if (st.n < 5) verdict = `Only ${st.n} read${st.n > 1 ? 's' : ''} on ${who}. Too few to trust.`;
    else if (st.lo > be) { tone = 'good'; verdict = `Pure bluff looks profitable: even the low end for ${who} (${pct(st.lo)}) beats ${pct(be)}.`; }
    else if (st.hi < be) { tone = 'bad'; verdict = `Pure bluff looks unprofitable: ${who} fold ${pct(st.lo)}–${pct(st.hi)}, short of ${pct(be)}.`; }
    else verdict = `Too close to call: the ${pct(st.lo)}–${pct(st.hi)} range for ${who} straddles ${pct(be)}.`;
    const x = v => (v * 100).toFixed(1) + '%';
    el.innerHTML =
      `<div class="mhead"><span class="ptag">Bluff needs</span><b>${pct(be)}</b><span class="mlbl">folds</span>` +
      `<span class="mf" title="You risk ${bbn(B)}bb to win the ${bbn(pot)}bb pot">bet ÷ (pot + bet) = ${bbn(B)} ÷ (${bbn(pot)} + ${bbn(B)})</span></div>` +
      `<div class="mtrack" style="--be:${x(be)}">` +
      (st.n ? `<i class="rng" style="left:${x(st.lo)};width:${x(st.hi - st.lo)}"></i><i class="dot" style="left:${x(st.mean)}"></i>` : '') +
      `<i class="be" style="left:${x(be)}"></i></div>` +
      `<div class="mfoot ${tone}">${verdict}${st.n >= 5 ? ` <b class="mprof">Chance this bluff profits: ${pct(st.pProfit)}</b>` : ''}</div>`;
  }

  // ---------- bot reads: hover (or click to pin) a bot's plaque ----------
  function readBadge(p) {
    if (!shown('read')) return '';
    const d = dos(botOf(p).id), n = d.fold[0] + d.fold[1] + d.bet[0] + d.bet[1];
    const plus = G.over && G.newReads[p] > 0 ? `<span class="plus">+${G.newReads[p]}</span>` : '';
    return `<span class="reads" title="Observations you have on this bot">${n} read${n === 1 ? '' : 's'}${plus}</span>`;
  }

  function statRow(label, st) {
    const x = v => (v * 100).toFixed(1) + '%';
    return `<div class="stat"><div class="row"><span>${label}</span><b>${st.n ? pct(st.mean) : '–'}</b></div>` +
      `<div class="bar"><i class="rng" style="left:${x(st.lo)};width:${x(st.hi - st.lo)}"></i>` +
      (st.n ? `<i class="dot" style="left:${x(st.mean)}"></i>` : '') + '</div>' +
      `<small>${st.n} obs · ${conf(st.n)} confidence${st.n ? ` · 90% range ${pct(st.lo)}–${pct(st.hi)}` : ''}</small></div>`;
  }

  function renderRead(p) {
    const el = $('tip' + p), on = shown('read');
    el.className = 'pop placard tip' + (on ? ' on' : '') + (on && tipPinned === p ? ' pinned' : '');
    if (!on) return;
    const bot = botOf(p), d = dos(bot.id), net = (W.stacks[bot.id] - W.buyins[bot.id]) / BB;
    el.innerHTML =
      `<div class="th"><span class="ptag">Your read on ${bot.name}</span><span class="dimn">${d.hands} hands</span></div>` +
      (d.hands ? '' : `<p class="blurb">You don't know ${bot.name} yet. Every hand you watch fills this in.</p>`) +
      statRow('Plays the hand (VPIP)', betaStat(d.vpip)) +
      statRow('Folds to your bets', betaStat(d.fold)) +
      statRow('Bets when it has the option', betaStat(d.bet)) +
      statRow('River bets shown down as bluffs', betaStat(d.sd)) +
      (d.badges.length ? `<div class="tbadges">${d.badges.map(b => `<span>${b.t}</span>`).join('')}</div>` : '') +
      `<div class="row res"><span>Your heads-up result vs ${bot.name}</span><b class="${d.profit >= 0 ? 'up' : 'dn'}">${signed(d.profit)}bb</b></div>` +
      `<div class="row"><span>${bot.name}'s overall result</span><b class="${net >= 0 ? 'up' : 'dn'}">${signed(net)}bb</b></div>` +
      `<div class="tfoot"><small>Bands are 90% ranges. They narrow as reads pile up.</small>` +
      `<button class="linkbtn${resetArmed === p ? ' armed' : ''}" data-reset="${p}">${resetArmed === p ? 'Click again to reset' : 'Reset reads'}</button></div>`;
  }

  function renderReads() { if (G && doc) for (let p = 1; p < G.n; p++) { renderRead(p); $('seat' + p).classList.toggle('pinned', tipPinned === p); } }

  // ---------- the Film Room overlay: Practice, Scouting report, Playbook (opt-in; the table just waits) ----------
  let labTab = 'practice', labSess = null, labLast = null, labBusy = false;
  const cardsRow = cs => cs.map(c => cardHTML(c, false, false)).join('');
  function openLab(on, tab) {
    const el = $('lab');
    if (!el) return;
    if (tab) labTab = tab;
    el.className = on ? 'open' : '';
    if (on && labTab === 'playbook' && mirrorTop().length) unlock('leveling', 'the Mirror');
    if (on) renderLab();
  }
  function startLab(kind) {
    if (labBusy) return;
    labBusy = true; labLast = null;
    renderLab(kind);
    setTimeout(() => { // let the "Dealing" screen paint first: building spots plays a few hands in the background
      try { labSess = buildSession(kind); } finally { labBusy = false; }
      if (!labSess.spots.length) labSess = null;
      renderLab();
    }, 30);
  }
  function spotHTML(sess) {
    const s = sess.spots[sess.i], left = Math.max(0, 300 - Math.round((Date.now() - sess.t0) / 1000));
    const ans = labLast && labLast.s === s ? labLast : null, readQ = s.skill === 'reads';
    const head = `<div class="ls-head"><span class="ptag">${sess.kind === 'practice' ? 'Session' : sess.kind === 'placement' ? 'Placement test' : 'Retest'} · spot ${sess.i + 1} of ${sess.spots.length}</span>` +
      `<span class="ls-sk">${SKILLS[s.skill]} · ${s.src === 'bank' ? 'from your own hands' : 'fresh spot'}</span>${sess.kind === 'practice' ? `<span class="ls-t">${Math.floor(left / 60)}:${pad2(left % 60)}</span>` : ''}</div>`;
    const vill = `<div class="ls-v"><span class="mono av">${avatar(s.botId)}</span><div><b>${s.botName}</b><small>${s.log.map(x => x.replace(/\.$/, '')).join(' · ')}</small></div></div>`;
    const tableRow = `<div class="ls-row"><div><span class="lbl">Board</span><div class="cards ls-c">${s.board.length ? cardsRow(s.board) : '<i class="ls-none">Preflop</i>'}</div></div>` +
      `<div><span class="lbl">You</span><div class="cards ls-c">${cardsRow(s.hole)}</div></div>` +
      `<div class="ls-pot"><span class="lbl">Pot</span><b>${bbn(s.pot * BB)}bb</b><span class="lbl">To call</span><b>${s.owe ? bbn(s.owe * BB) + 'bb' : '—'}</b><span class="lbl">Stack</span><b>${bbn(s.stack * BB)}bb</b></div></div>`;
    if (!ans) {
      const q = readQ ? `${s.botName} just bet into you. Bluff, or has it?` : 'Your move. Commit first, then see the numbers.';
      const btns = readQ ? '<button class="btn" data-lread="bluff">Bluff</button><button class="btn" data-lread="value">Has it</button>'
        : s.opts.map(o => `<button class="btn" data-lkey="${o.key}">${o.name}</button>`).join('');
      return head + vill + tableRow + `<p class="ls-q">${q}</p><div class="ls-opts">${btns}</div>`;
    }
    const mx = Math.max(0.5, ...s.opts.map(o => Math.abs(o.ev)));
    const evRows = s.opts.map(o => `<div class="ls-ev${o.key === s.best ? ' best' : ''}${o.key === ans.key ? ' mine' : ''}"><span>${o.key === s.best ? '★ ' : ''}${o.name}${o.key === ans.key ? ' <i>your pick</i>' : ''}</span>` +
      `<span class="ls-bar"><i class="${o.ev >= 0 ? 'p' : 'n'}" style="width:${(Math.abs(o.ev) / mx * 50).toFixed(1)}%"></i></span><b>${o.ev >= 0 ? '+' : ''}${o.ev.toFixed(2)}bb</b></div>`).join('');
    const rule = BOOK.find(r => r.id === ans.rule);
    const verdict = readQ ? (ans.right ? `Right: it was ${s.intent === 'bluff' ? 'a bluff' : 'value'}.` : `Wrong: it was ${s.intent === 'bluff' ? 'a bluff' : 'value'}.`)
      : ans.g.grade === 'bad' ? `Mistake: ${ans.g.best.name} was worth ${ans.g.loss.toFixed(2)}bb more.` : ans.g.grade === 'close' ? 'Close: inside the margin of error.' : 'Good: that was the best play (or within ¼bb of it).';
    const reveal = s.vhole ? `<div class="ls-rev"><span class="lbl">${s.botName} had</span><div class="cards ls-c">${cardsRow(s.vhole)}</div></div>` : '';
    return head + vill + tableRow + `<p class="ls-verdict ${ans.right ? 'good' : 'bad'}">${ans.right ? '✓' : '✗'} ${verdict}${ans.box === 'again' ? ' It comes back next session.' : ans.box === 'later' ? ' Next review in a few sessions.' : ans.box === 'retired' ? ' Graduated: it leaves your bank.' : ''}</p>` +
      `<div class="ls-evs"><span class="lbl">EV of each option against ${s.botName}\x27s real play (vs the safe play)</span>${evRows}</div>` + reveal +
      (rule ? `<p class="ls-rule"><b>${rule.t}</b> ${rule.why}${ans.unlocked ? ' <i class="ls-new">New in your Playbook</i>' : ''}</p>` : '') +
      `<div class="ls-next"><button class="btn primary" data-lnext="1">${sess.i + 1 < sess.spots.length && (sess.kind !== 'practice' || left > 0) ? 'Next spot' : 'Finish'}</button></div>`;
  }
  function practiceHTML(busyKind) {
    if (labBusy) return `<div class="lab-mid"><p class="lab-big">Dealing ${busyKind === 'practice' ? 'your session' : 'fresh spots'}…</p><p class="lab-sub">Playing a few hands against the real bots to find them.</p></div>`;
    if (labSess && labSess.done) {
      const r = labSess.done;
      return `<div class="lab-mid"><p class="lab-big">${r.right} of ${r.n} right</p><p class="lab-sub">${labSess.kind === 'practice' ? `Session ${FILM.sess} done. Missed spots come back next session.` : labSess.kind === 'placement' ? 'Placement saved. Your Scouting report starts here.' : 'Retest saved. See the before and after in the Scouting report.'}</p>` +
        `<div class="ls-next"><button class="btn primary" data-ltab="scout">Scouting report</button><button class="btn" data-lback="1">Back</button></div></div>`;
    }
    if (labSess) return spotHTML(labSess);
    const due = dueSpots().length, w = workOnNext();
    const offer = !FILM.place && !FILM.offered;
    return `<div class="lab-intro"><p class="lab-big">Film Room</p><p class="lab-sub">8 spots, about 5 minutes. Commit to an answer, then see the EV of every option against that bot\x27s real play. ` +
      'Spots you miss come back after 1, 3 and 7 sessions.</p>' +
      `<div class="lab-stats"><div><span class="lbl">In your bank</span><b>${FILM.bank.length}</b><small>table mistakes of 1bb+</small></div><div><span class="lbl">Due now</span><b>${due}</b><small>reviews this session</small></div>` +
      `<div><span class="lbl">Sessions</span><b>${FILM.sess}</b><small>${w ? 'next focus: ' + w.name : 'focus picks itself once you have 10+ spots'}</small></div></div>` +
      (offer ? '<div class="lab-offer"><b>New here?</b> A 12-spot placement test sets your starting skills (about 2 minutes). <button class="btn primary" data-lstart="placement">Take it</button><button class="linkbtn" data-lskip="1">Skip</button></div>' : '') +
      '<div class="ls-next"><button class="btn primary" data-lstart="practice">Start a session</button></div></div>';
  }
  function scoutHTML() {
    const w = workOnNext(), rows = SK_LIST.map(skillStat), x = v => (v * 100).toFixed(1) + '%';
    const pr = proof();
    return `<div class="lab-intro"><p class="lab-big">Scouting report</p><p class="lab-sub">How often you avoid mistakes in each kind of spot (table, Film Room and tests). Bars are 90% ranges; they narrow as spots pile up.</p>` +
      `<p class="lab-focus">${w ? `<b>Work on next:</b> ${w.name} (${pct(w.mean)} good over ${w.n} spots)` : 'Work on next: needs 10+ graded spots in some skill.'}</p>` +
      '<div class="sk-list">' + rows.map(s => `<div class="sk"><span>${s.name}</span><span class="sk-bar"><i class="rng" style="left:${x(s.lo)};width:${x(s.hi - s.lo)}"></i>${s.n ? `<i class="dot" style="left:${x(s.mean)}"></i>` : ''}</span>` +
        `<b>${s.n ? pct(s.mean) : '–'}</b><small>${s.n} spot${s.n === 1 ? '' : 's'}${s.n ? ` · ${pct(s.lo)}–${pct(s.hi)}` : ''}</small></div>`).join('') + '</div>' +
      `<div class="lab-proof"><span class="ptag">Proof: before and after</span>` +
      (!FILM.place ? '<p class="lab-sub">Take the placement test first (Practice tab). Then a retest uses 12 fresh spots you have never seen.</p>'
        : !pr ? '<p class="lab-sub">Placement saved. Play and practise, then retest with 12 fresh spots.</p>'
          : '<div class="pf">' + pr.map(r => `<div class="pf-r"><span>${r.name}</span><span>${r.before[0]}/${r.before[1]} → ${r.after[0]}/${r.after[1]}</span><b class="${/Better/.test(r.verdict) ? 'up' : /Worse/.test(r.verdict) ? 'dn' : ''}">${r.verdict}${r.z != null ? ` (z = ${r.z.toFixed(2)})` : ''}</b></div>`).join('') + '</div>') +
      (FILM.place ? '<div class="ls-next"><button class="btn" data-lstart="retest">Retest (12 fresh spots)</button></div>' : '') + '</div></div>';
  }
  function bookHTML() {
    const got = BOOK.filter(r => FILM.book[r.id]).length;
    return `<div class="lab-intro"><p class="lab-big">Playbook</p><p class="lab-sub">${got} of ${BOOK.length} rules. Each one unlocks the first time you get that kind of spot right, at the table, in a case file or here.</p>` +
      '<div class="bk-list">' + BOOK.map(r => FILM.book[r.id] ? `<div class="bk on"><b>${r.t}</b><p>${r.why}</p><small>Unlocked at the ${FILM.book[r.id].how}</small></div>`
        : `<div class="bk"><b>${r.t}</b><p>Locked. Get one of these spots right to earn it.</p></div>`).join('') + '</div></div>';
  }
  function renderLab(busyKind) {
    const el = $('lab');
    if (!el || el.className !== 'open') return;
    const tabs = [['practice', 'Practice'], ['scout', 'Scouting report'], ['playbook', 'Playbook']].map(([k, t]) => `<button class="lt${labTab === k ? ' on' : ''}" data-ltab="${k}">${t}</button>`).join('');
    el.innerHTML = `<div class="labbox placard"><div class="lab-top"><span class="mark">FILM ROOM</span><nav class="lab-tabs">${tabs}</nav><button class="xbtn" data-lclose="1" aria-label="Close">×</button></div>` +
      `<div class="lab-body">${labTab === 'practice' ? practiceHTML(busyKind) : labTab === 'scout' ? scoutHTML() : bookHTML()}</div></div>`;
  }
  function onLabClick(e) {
    if (closest(e, '[data-lclose]') || e.target.id === 'lab') { openLab(false); return; }
    const t = closest(e, '[data-ltab]'); if (t) { labTab = t.getAttribute('data-ltab'); if (labSess && labSess.done) labSess = null; renderLab(); return; }
    const st = closest(e, '[data-lstart]'); if (st) { startLab(st.getAttribute('data-lstart')); return; }
    if (closest(e, '[data-lskip]')) { FILM.offered = true; saveFilm(); renderLab(); return; }
    if (closest(e, '[data-lback]')) { labSess = null; renderLab(); return; }
    if (!labSess || labSess.done) return;
    const k = closest(e, '[data-lkey]'), r = closest(e, '[data-lread]');
    if ((k || r) && !(labLast && labLast.s === labSess.spots[labSess.i])) {
      labLast = answerSpot(labSess, k ? k.getAttribute('data-lkey') : null, r ? r.getAttribute('data-lread') : null);
      if (labLast) cue(labLast.right ? 'good' : 'bad');
      renderLab(); return;
    }
    if (closest(e, '[data-lnext]')) {
      const left = 300 - (Date.now() - labSess.t0) / 1000;
      labSess.i++;
      if (labSess.i >= labSess.spots.length || (labSess.kind === 'practice' && left <= 0)) { labSess.done = finishFilmSession(labSess); if (labSess.kind === 'placement') FILM.offered = true; }
      labLast = null; renderLab();
    }
  }

  // ---------- nemesis bots: they remember you across sessions ----------
  // ROSTER (key tells_roster): every bot with a history against you, seated or not.
  //  riv[id] = { name, net (bb the bot is up on YOU), hands, bigWon / bigLost (its biggest pot won from / lost to you, with
  //              the hand), notable (last 5 pots of 40bb+), busts (times it busted you), promo (promotions), rung (where it
  //              sits), away (hand number it comes back), base (net when it last came back), adj (what it changed) }
  //  bots[id] = the full bot (traits, look, secrets, memory of you) while it is away from your table.
  // Who gets the chips: in a hand you lose, the bots that came out ahead share your loss in proportion to what they won;
  // in a hand you win, the bots that lost share your win in proportion to what they lost.
  // Example: you lose 30bb; Vera +40bb, Gus +20bb (Kit lost 30bb too): Vera took 30 x 40/60 = 20bb from you, Gus 10bb.
  let ROSTER = store.get('tells_roster', null);
  const RIV_MAX = 40, NOTABLE_BB = 40, PROMO_BB = 60, CRUSH_BB = 150, AWAY_HANDS = 200;
  function validRoster() {
    if (!isObj(ROSTER) || !isObj(ROSTER.riv) || !isObj(ROSTER.bots)) ROSTER = { v: 1, riv: {}, bots: {} };
    for (const id of Object.keys(ROSTER.riv)) {
      const r = ROSTER.riv[id];
      if (!isObj(r) || !Number.isFinite(r.net) || !Number.isFinite(r.hands) || typeof r.name !== 'string') { delete ROSTER.riv[id]; delete ROSTER.bots[id]; continue; }
      if (!Array.isArray(r.notable)) r.notable = [];
      ['busts', 'promo', 'base'].forEach(k => { if (!Number.isFinite(r[k])) r[k] = 0; });
      if (!Number.isInteger(r.rung) || r.rung < 0 || r.rung >= RUNGS.length) r.rung = 0;
    }
    for (const id of Object.keys(ROSTER.bots)) {
      const b = ROSTER.bots[id];
      if (!ROSTER.riv[id] || !isObj(b) || !ARCH[b.arch] || !isObj(b.tr) || !TRAITS.every(k => Number.isFinite(b.tr[k])) || !isObj(b.look) || !isObj(b.mem)) { delete ROSTER.bots[id]; continue; }
      if (!isObj(b.mood)) b.mood = { drift: 0, tilt: 0 };
      if (!isPair(b.mem.pf)) b.mem.pf = [0, 0];
      if (!validSecrets(b.sec)) b.sec = deriveSecrets(b);
      b.p = botParams(b);
    }
  }
  validRoster();
  const saveRoster = () => store.set('tells_roster', ROSTER);
  const rivOf = id => ROSTER.riv[id] || null;
  function rivNew(b) {
    const r = ROSTER.riv[b.id] = { name: b.name, net: 0, hands: 0, bigWon: null, bigLost: null, notable: [], busts: 0, promo: 0, rung: rungIdx(), away: 0, base: 0, adj: null };
    const ids = Object.keys(ROSTER.riv); // keep the 40 with the most history
    if (ids.length > RIV_MAX) {
      const keep = new Set(BOTS.map(x => x.id));
      const drop = ids.filter(i => !keep.has(i)).sort((a, c) => Math.abs(ROSTER.riv[a].net) + ROSTER.riv[a].hands / 10 - Math.abs(ROSTER.riv[c].net) - ROSTER.riv[c].hands / 10)[0];
      if (drop) { delete ROSTER.riv[drop]; delete ROSTER.bots[drop]; }
    }
    return r;
  }
  const handRef = p => ({ you: G.hole[0].map(E.cardStr).join(' '), it: (G.reveal[p] || (G.peeked && G.peeked[p])) ? G.hole[p].map(E.cardStr).join(' ') : null,
    board: G.board.map(E.cardStr).join(' '), hand: W.stats.hands + 1 });
  // After each hand at the table (or heads-up): book who took chips from whom, then promotions and departures.
  function rivalBook() {
    if (!G || G.mode === 'daily' || G.mode === 'tutor') return null;
    const n = G.n, d = p => G.stacks[p] - G.start[p], me = d(0), gain = [];
    let pos = 0, neg = 0;
    for (let p = 1; p < n; p++) { gain[p] = d(p); if (gain[p] > 0) pos += gain[p]; else neg -= gain[p]; }
    let event = null;
    for (let p = 1; p < n; p++) {
      const b = botOf(p);
      if (!b || b.arch === 'shark' || b === DAILY_BOT) continue;
      const r = rivOf(b.id) || rivNew(b);
      r.name = b.name; r.hands++;
      // chips this bot took from you (+) or lost to you (-), in bb
      const t = (me < 0 && gain[p] > 0 ? -me * gain[p] / pos : me > 0 && gain[p] < 0 ? -me * -gain[p] / neg : 0) / BB;
      if (!t) continue;
      r.net += t;
      const ref = Object.assign(handRef(p), { bb: Math.round(Math.abs(t) * 10) / 10 });
      if (t > 0 && (!r.bigWon || t > r.bigWon.bb)) r.bigWon = ref;
      if (t < 0 && (!r.bigLost || -t > r.bigLost.bb)) r.bigLost = ref;
      if (Math.abs(t) >= NOTABLE_BB) { r.notable.push(Object.assign({ won: t > 0 }, ref)); if (r.notable.length > 5) r.notable.shift(); }
      const bust = t > 0 && G.stacks[0] === 0;
      if (bust) r.busts++;
      // promoted: it busted you, or took a 60bb+ pot off you. One rung up (if there is one), a notch sharper, and it brags
      // about that exact hand the next time you meet.
      if (!rivalsOn) continue; // seat changes off (benchmarks): book the history, never promote or send anyone away
      if (!event && (bust || t >= PROMO_BB) && r.promo < 3) {
        r.promo++; b.sharp = (b.sharp || 1) * 0.85; b.tr.attent = clamp(b.tr.attent + 0.1, 0, 0.98); b.p = botParams(b);
        r.brag = Object.assign({ bust }, ref);
        if (rungIdx() < RUNGS.length - 1) { r.rung = rungIdx() + 1; event = { kind: 'promo', p, id: b.id, name: b.name, to: r.rung }; }
        else event = { kind: 'sharper', p, id: b.id, name: b.name };
      }
      // crushed: you've taken 150bb off it since it last sat down. It leaves for a while and comes back adjusted.
      else if (!event && r.net - r.base <= -CRUSH_BB) {
        r.away = W.stats.hands + AWAY_HANDS; r.rung = rungIdx();
        event = { kind: 'crushed', p, id: b.id, name: b.name };
      }
    }
    saveRoster();
    return event;
  }
  // What a crushed bot fixes before it comes back: the leak that cost it the most, by archetype.
  const COMEBACK = {
    station: { tr: { loose: -0.18 }, line: 'stopped calling everything' },
    maniac: { tr: { bluffy: -0.2, aggro: -0.1 }, line: 'stopped bluffing so much' },
    nit: { tr: { loose: 0.12, bluffy: 0.1 }, line: 'opened up a little' },
    regular: { tr: { attent: 0.2, stub: -0.1 }, line: 'is paying closer attention' },
  };
  function comeBack(b) {
    const c = COMEBACK[b.arch] || COMEBACK.regular, r = rivOf(b.id);
    for (const k of Object.keys(c.tr)) b.tr[k] = clamp(b.tr[k] + c.tr[k], 0.02, 0.98);
    b.p = botParams(b);
    r.adj = c.line; r.base = r.net; r.away = 0; r.back = true;
  }
  // A seated bot stands up for good or for now. With a history against you it goes to the roster (keeping its case file
  // and your dossier); without one it's gone.
  function bench(b) {
    const r = rivOf(b.id);
    if (r && (Math.abs(r.net) >= 20 || r.notable.length || r.busts || r.promo || r.away)) { ROSTER.bots[b.id] = JSON.parse(JSON.stringify(b)); return true; }
    delete D[b.id]; delete CASES[b.id]; if (r) delete ROSTER.riv[b.id];
    return false;
  }
  // Roster bots waiting at this rung (not away, not seated).
  function dueRivals() {
    const r0 = rungIdx(), seated = new Set(BOTS.map(b => b.id));
    return Object.keys(ROSTER.bots).filter(id => !seated.has(id) && ROSTER.riv[id] && ROSTER.riv[id].rung === r0 && ROSTER.riv[id].away <= W.stats.hands);
  }
  // Seat a roster bot in place of seat index i (between hands only). The old bot benches and takes its chips with it.
  function seatRival(id, i) {
    const old = BOTS[i], nb = ROSTER.bots[id];
    if (!nb || !old) return null;
    leave(old.id); bench(old);
    delete ROSTER.bots[id];
    BOTS[i] = TBL.bots[i] = nb;
    W.stacks[nb.id] = START; W.buyins[nb.id] = START;
    const r = rivOf(id);
    if (r.away || (r.base === 0 && r.net <= -CRUSH_BB)) comeBack(nb);
    nb.arrived = true; // says hello (with a reference to your history) on its first hand back
    saveTable(); saveWallet(); saveRoster(); save(); saveCases();
    return nb;
  }
  // The line a rival says when it sits down: always about a real pot between you.
  function rivalHello(b) {
    const r = rivOf(b.id);
    if (!r) return null;
    const pot = h => `${h.bb}bb${h.it ? ` with ${h.it}` : ''}${h.board ? ` on ${h.board}` : ''}`;
    if (r.back && r.adj) return { line: `${b.name}'s back. ${b.name} ${r.adj}.`, why: `You took ${Math.round(-(r.net - r.base) || CRUSH_BB)}bb off ${b.name} before, so it changed its game. Old reads may be stale.` };
    if (r.brag) return { line: r.brag.bust ? `Remember me? Busted you for ${pot(r.brag)}.` : `Remember me? Took ${pot(r.brag)} off you.`,
      why: `${b.name} won that pot from you at hand #${r.brag.hand} (you had ${r.brag.you}) and moved up for it.` };
    if (r.net >= 20) return { line: `Up ${Math.round(r.net)}bb on you. Let's keep it going.`, why: `Its record against you over ${r.hands} hands.` };
    if (r.net <= -20) return { line: `Down ${Math.round(-r.net)}bb to you. Not today.`, why: `Its record against you over ${r.hands} hands.` };
    return null;
  }
  // A one-off bubble with a custom line (rival lines; not tied to the trash-talk math).
  function sayLine(p, line, why) {
    if (!P.talk || p <= 0 || !G) return;
    { const b = botOf(p); if (G.mode === 'tower' && b && b.mood && ['red', 'wild'].indexOf(tiltStage(b.mood.tilt || 0)) >= 0) line = line.toUpperCase(); } // steaming: ALL CAPS
    const t = { p, id: G.ids[p], name: nameOf(p), trigger: 'rival', line, why, info: {}, open: false, gone: false, t0: Date.now() };
    G.talk = t; bub = t;
    feed.unshift({ name: t.name, line, why, t0: t.t0 }); if (feed.length > 6) feed.length = 6;
    L(`${nameOf(p)}: "${line}"`);
    if (P.stay === 'short') stayTimer(t, SHORT_MS);
  }
  // The rivalry line on a plaque: only past 10bb either way, from at least 10 hands together.
  function rivalryLine(id) {
    const r = rivOf(id);
    if (!r || r.hands < 10 || Math.abs(r.net) < 10) return '';
    return r.net > 0 ? `Up ${Math.round(r.net)}bb on you` : `Down ${Math.round(-r.net)}bb to you`;
  }
  // Between hands: a waiting rival takes the seat of the bot you have the least history with (at most one every 30 hands).
  let lastSwap = -99;
  function rivalsReturn() {
    if (mode !== 'table' || !BOTS || W.stats.hands - lastSwap < 30) return;
    const due = dueRivals();
    if (!due.length) return;
    const score = b => { const r = rivOf(b.id); return (r ? Math.abs(r.net) + r.notable.length * 20 + r.busts * 50 : 0) + Object.keys(caseOf(b.id).cracked).length * 15; };
    let i = 0; for (let j = 1; j < BOTS.length; j++) if (score(BOTS[j]) < score(BOTS[i])) i = j;
    seatRival(due[0], i);
    lastSwap = W.stats.hands;
  }

  // ---------- the tutorial: 5 scripted hands, about 3 minutes (first launch offers it; ? replays it) ----------
  // A sandbox: nothing is saved while it runs (store.set is off, like the Film Room), and everything it touched is put
  // back when it ends or you skip. Each hand deals a fixed deck (tutorDeck), the tutorial bot Dot follows a script, and
  // one line of text plus a highlight point at the part of the table that matters.
  const TUTOR_BOT = (() => {
    const b = genBot('station', E.makeRng(20261124), 20261124, 9, 'Dot');
    b.id = 'tutor-dot'; b.sec = deriveSecrets(b); makeStarter([b]); // the easy read: plays too many hands
    return b;
  })();
  // Cards: your two, Dot's two, then flop, turn, river. The rest of the deck is a seeded shuffle.
  const TUT_HANDS = [
    { cards: 'Ks Qs 7d 2c Kd 9h 4c 3s Jd', button: 1 },  // 1 actions and blinds: top pair
    { cards: 'Ah 9h Qc Jc Kh 4h 2c 8h Js', button: 1 },  // 2 hand strength: you make a flush
    { cards: 'Th 9h Kc 8d Kh 4h 2s 7h 3c', button: 0 },  // 3 pot odds: a flush draw facing a bet
    { cards: 'Qd Jd 6c 3s As 9d 4h 2c Ts', button: 1 },  // 4 crack your first secret
    { cards: '8c 8s Kd 5h Qh 7d 3c 2s 9c', button: 1 },  // 5 the table reads you back
  ];
  const cardOf = s => '23456789TJQKA'.indexOf(s[0]) * 4 + 'shdc'.indexOf(s[1]);
  function tutorDeck(step) {
    const cs = TUT_HANDS[step - 1].cards.split(' ').map(cardOf); // your 2, Dot's 2, then the board
    const want = [cs[0], cs[2], cs[1], cs[3]].concat(cs.slice(4)); // dealing goes you, Dot, you, Dot
    const rest = E.shuffle(E.newDeck().filter(c => want.indexOf(c) < 0), E.makeRng(E.hash32('tutor:' + step)));
    return rest.concat(want.slice().reverse()); // dealing pops from the end
  }
  const TUT_TEXT = [
    { play: 'Blinds: Dot put in ½bb, you 1bb, before any cards. Your move: Check, Raise, or Fold when facing a bet.', hl: 'actions', done: 'That\x27s a hand. Deal the next one.' },
    { play: 'Best five cards win. The strip shows the order, strongest first. Watch your hearts.', hl: 'board', done: 'A flush beats a straight, a set and anything lower.' },
    { play: 'Dot bet. Price = call ÷ (pot + call). Your flush draw wins about 35%: is that more than the price?', hl: 'pot', done: 'When your chance beats the price, calling makes money over time.' },
    { play: 'Dot plays almost every hand. Click Dot\x27s plaque: the case on "Plays too many hands" is open, 9 of 10. Accuse.', hl: 'plaque', done: 'Cracked: now you know to value-bet Dot thinner.' },
    { play: 'Bots read you too. Open "What the table thinks of you" below the table.', hl: 'mirror', done: 'Do the opposite of what they expect. That\x27s the whole game.' },
  ];
  let TUT = null, tutSnap = null;
  function startTutor() {
    if (TUT) return;
    tutSnap = { W: JSON.stringify(W), D: JSON.stringify(D), CASES: JSON.stringify(CASES), H: H.slice(), FILM: JSON.stringify(FILM), ROSTER: JSON.stringify(ROSTER),
      SESSION: JSON.stringify(SESSION), mode, game, G, coach, bubR: bub, feed: feed.slice(), dot: JSON.stringify({ mem: TUTOR_BOT.mem, mood: TUTOR_BOT.mood }) };
    SANDBOX = true;
    TUT = { step: 1, cracked: false, mirror: false };
    W.stacks.you = Math.max(W.stacks.you, START); // play money: whatever happens here is undone at the end
    game = 'nlh'; mode = 'tutor'; G = null; coach = null;
    // Dot already has a history: 9 of its last 10 hands played (step 4) and a read on you: you folded 8 of 10 (step 5)
    const c = caseOf(TUTOR_BOT.id); c.seen = 10; c.open = { loosePre: 0 }; c.ev = { loosePre: [9, 1] }; c.cracked = {}; c.locked = {}; c.hid = { loosePre: [9, 10] };
    TUTOR_BOT.mem = { fold: [8, 2], sdBluff: [0, 0], aggr: [1, 6], pf: [0, 0] };
    showTitle(false); showHowto(false);
    newHand();
  }
  function endTutor(finished) {
    if (!TUT) return;
    const s = tutSnap;
    TUT = null; tutSnap = null;
    W = JSON.parse(s.W); D = JSON.parse(s.D); CASES = JSON.parse(s.CASES); H = s.H; FILM = JSON.parse(s.FILM); ROSTER = JSON.parse(s.ROSTER);
    SESSION = JSON.parse(s.SESSION); mode = s.mode; game = s.game; coach = null; bub = null; feed.length = 0; s.feed.forEach(f => feed.push(f));
    const dm = JSON.parse(s.dot); TUTOR_BOT.mem = dm.mem; TUTOR_BOT.mood = dm.mood;
    SANDBOX = false;
    store.set('tells_tutor', { done: true, t: Date.now() });
    G = null;
    if (doc && typeof window !== 'undefined') { newHand(); toast(finished ? 'Tutorial done. The real table is yours.' : 'Tutorial skipped. Replay it any time from the ? button.', 3500); }
  }
  // Dot's script: in hand 3 it bets half the pot on the flop (your pot-odds spot); otherwise it just checks and calls.
  function tutorForce(p) {
    if (!TUT || G.mode !== 'tutor') return null;
    const owe = toCallFor(p), canRaise = G.raises < 3 && G.stacks[p] > owe && othersCanAct(p);
    let type = 'call';
    if (TUT.step === 3 && G.street === 1 && owe === 0 && canRaise) type = 'raise';
    const to = type === 'raise' ? botRaiseTo(p, 0.5) : 0;
    return { p, type, to, pr: { raise: type === 'raise' ? 1 : 0, call: type === 'call' ? 1 : 0, fold: 0, line: 0.6 }, adj: 0.6, eq: 0.6, intent: type === 'raise' ? 'value' : null, sig: null };
  }
  // The tutorial bar: one line, a step counter, Skip. Step 3 adds the pot-vs-price picture when you face the bet.
  let tutKey = '';
  function renderTutor() {
    const el = $('tutor');
    if (!el) return;
    doc.querySelectorAll && doc.querySelectorAll('.tut-hl').forEach(x => x.classList.remove('tut-hl'));
    if (!TUT || !G) { el.className = ''; el.innerHTML = ''; tutKey = ''; return; }
    const st = TUT.step, T0 = TUT_TEXT[st - 1], over = G.over;
    let line = over ? T0.done : T0.play;
    if (st === 4 && !over) line = TUT.cracked ? 'Cracked. Finish the hand.' : caseId === TUTOR_BOT.id ? 'Press Accuse… on "Plays too many hands", set its rate (9 of 10 is 90%), then confirm.' : T0.play;
    if (st === 4 && over && !TUT.cracked) line = 'Open Dot\x27s case file and accuse before you deal on.';
    if (st === 5 && TUT.mirror) line = T0.done;
    let pic = '';
    if (st === 3 && !over && G.turn === 0 && toCallFor(0) > 0) {
      const call = toCallFor(0), pot = G.pot, price = call / (pot + call);
      pic = `<span class="tut-pic" title="pot vs price"><i class="tp-pot" style="flex:${pot}">pot ${bbn(pot)}bb</i><i class="tp-call" style="flex:${call}">call ${bbn(call)}</i></span><b class="tut-price">price ${pct(price)}</b>`;
    }
    const dots = TUT_TEXT.map((x, i) => `<i class="${i + 1 < st ? 'd' : i + 1 === st ? 'on' : ''}"></i>`).join('');
    const html = `<span class="tut-step">${dots}</span><span class="tut-line">${line}</span>${pic}` +
      (over ? `<button class="btn primary tut-next" data-tnext="1"${st === 4 && !TUT.cracked ? ' disabled' : ''}>${st < 5 ? 'Next hand' : 'Finish'}</button>` : '') +
      '<button class="linkbtn" data-tskip="1">Skip tutorial</button>';
    if (html !== tutKey) { el.innerHTML = html; tutKey = html; }
    el.className = 'on';
    const target = { actions: 'actions', board: 'board', pot: 'pot', plaque: 'plaque1', mirror: 'mirror' }[T0.hl];
    if (target && $(target) && !(st === 4 && TUT.cracked) && !(st === 5 && TUT.mirror)) $(target).classList.add('tut-hl');
    const rs = $('rankstrip'); if (rs) rs.className = st === 2 ? 'on' : '';
  }
  function tutorNext() {
    if (!TUT || !G || !G.over) return;
    if (TUT.step === 4 && !TUT.cracked) return;
    if (TUT.step >= 5) { endTutor(true); return; }
    TUT.step++;
    newHand();
  }

  // ---------- How to play (behind ?): visual first ----------
  const RANK_EX = [['Royal flush', 'As Ks Qs Js Ts'], ['Straight flush', '9h 8h 7h 6h 5h'], ['Four of a kind', 'Qc Qd Qh Qs 4d'], ['Full house', 'Jh Jd Js 8c 8h'],
    ['Flush', 'Ad Jd 8d 5d 2d'], ['Straight', 'Tc 9d 8h 7s 6c'], ['Three of a kind', '7c 7d 7h Ks 3d'], ['Two pair', 'Ks Kd 5c 5h 9s'], ['One pair', 'As Ad Jc 8h 4s'], ['High card', 'Ah Jd 9c 6s 3h']];
  const miniCards = s => `<span class="cards mini">${s.split(' ').map(x => cardHTML(cardOf(x), false, false)).join('')}</span>`;
  function rankStripHTML() {
    return RANK_EX.slice(1).map(([t, h], i) => `<span class="rs-i"><b>${i + 1}</b>${t}<small>${miniCards(h.split(' ').slice(0, 3).join(' '))}</small></span>`).join('');
  }
  function howtoHTML() {
    const el = (t, d) => `<div class="ht-e"><b>${t}</b><span>${d}</span></div>`;
    return `<div class="labbox placard htbox"><div class="lab-top"><span class="mark">HOW TO PLAY</span><span class="ht-sp"></span>` +
      `<button class="btn primary" data-tstart="1">Play the 3-minute tutorial</button><button class="xbtn" data-hclose="1" aria-label="Close">×</button></div><div class="lab-body ht-body">` +
      `<section><span class="ptag">Hand rankings, strongest first</span><div class="ht-ranks">${RANK_EX.map(([t, h]) => `<div class="ht-r">${miniCards(h)}<b>${t}</b></div>`).join('')}</div>` +
      '<p class="cl-sub">Your best five cards count, from your hole cards and the board. Same category: higher cards win.</p></section>' +
      '<section class="ht-two"><div><span class="ptag">A hand, start to finish</span>' +
      el('Blinds', 'Two players post ½bb and 1bb before the cards. The button moves one seat each hand.') +
      el('Actions', '<kbd>F</kbd> Fold (give up) · <kbd>C</kbd> Check (bet nothing) or Call (match the bet) · <kbd>R</kbd> Bet or Raise (put in more).') +
      el('Streets', 'Preflop (your cards), the flop (3 cards), the turn (1), the river (1). A round of betting after each.') +
      el('Showdown', 'Still in after the river? Cards are shown and the best hand takes the pot. Folded hands stay face down.') + '</div>' +
      '<div><span class="ptag">Hold\x27em vs PLO</span>' +
      el('No-limit Hold\x27em', '2 hole cards. Bet any amount up to your stack. Use any five of your 2 + the board\x27s 5.') +
      el('Pot-limit Omaha', '4 hole cards; you must use exactly 2 of them and 3 from the board. The biggest bet is the pot. Hands run closer: draws matter more.') +
      el('Pot odds', 'Price = call ÷ (pot + call). Call when your chance to win beats the price.') + '</div></section>' +
      '<section><span class="ptag">What you see on the table</span><div class="ht-grid">' +
      el('Plaques', 'Name, stack, and how long you\x27ve watched it. A cracked secret shows with a ✓ stamp. Rivals show the score: "Up 120bb on you".') +
      el('Case files', 'Click a plaque. Each bot has 3-4 real habits hiding among decoys. Open a case on up to 2, judge the counts, accuse, name its rate.') +
      el('Peeks', 'A few times a session, spend a peek to see a folded hand after it ends. Counts as evidence. More peeks on low rungs.') +
      el('The glow and coach line', 'Every decision is graded. Free on low rungs, 0.5bb a hand higher up, after the hand at the top. The recap is always free.') +
      el('Skill', 'Moves 10 points per bb of EV your decisions won or gave up. Separate from your chips.') +
      el('Luck meter', 'Your all-in luck in standard errors. Only called hot or cold past normal swings.') +
      el('The Mirror', '"What the table thinks of you": the bots\x27 reads on you, and what they do about it.') +
      el('Stakes Ladder', 'Five rungs, Basement to High Roller. Move up at 25 buy-ins of the next rung; drop under 15 of yours.') +
      el('Rivals', 'Bots remember you. Bust you and they move up and brag about it; get crushed and they come back changed.') +
      el('Clones', 'A bot fitted from your own play. Share its code; seat a friend\x27s clone; beat your past self.') +
      '</div></section></div></div>';
  }
  function showHowto(on) {
    const el = $('howto');
    if (!el) return;
    el.className = on ? 'open' : '';
    if (on) el.innerHTML = howtoHTML();
  }

  // ---------- the Ladder screen (opt-in from the header): the Stakes Ladder, your rivals, your poker clone ----------
  let clubTab = 'ladder', clubMsg = '';
  const POOL_WORD = { station: 'loose caller', nit: 'tight player', maniac: 'wild bettor', regular: 'solid regular' };
  const RUNG_WORD = ['Beginners: sloppy, call too much, barely adapt to you.', 'Casual players: loose and a bit sloppy.',
    'Regulars with real leaks: the classic TELLS table.', 'Sharp: closer to balanced, and they punish your habits.', 'Pros: mostly balanced, they adapt fast.'];
  const money = x => '$' + Math.round(x).toLocaleString('en-US');
  function poolWords(pool) {
    const n = {}; pool.forEach(a => { n[a] = (n[a] || 0) + 1; });
    return Object.keys(n).map(a => n[a] > 1 ? `${n[a]} ${POOL_WORD[a]}s` : `a ${POOL_WORD[a]}`).join(', ');
  }
  function openClub(on, tab) {
    const el = $('club');
    if (!el) return;
    if (tab) clubTab = tab;
    el.className = on ? 'open' : '';
    if (!on) clubMsg = '';
    if (on) renderClub();
  }
  function rorHTML() {
    const r = W.ladder.rung, x = rorRead(r);
    if (!x.enough) return `<p class="cl-sub">Not enough data yet: ${x.n} of ${ROR_MIN} hands played at the ${RUNGS[r].name}. Your own results drive this, so it needs a real sample.</p>`;
    const wr = x.w * 100, line = `${wr >= 0 ? '+' : ''}${wr.toFixed(1)}bb/100, about ${x.sd.toFixed(1)}bb of swing a hand, bankroll ${Math.round(x.B).toLocaleString('en-US')}bb at these stakes`;
    if (x.w <= 0) return `<p class="cl-sub"><b class="dn">Risk of ruin: 100%.</b> At your results here (${line}), a losing rate eventually loses any bankroll.</p>`;
    return `<p class="cl-sub"><b>About a ${x.ror < 0.001 ? 'less than 0.1' : (x.ror * 100).toFixed(x.ror < 0.1 ? 1 : 0)}% chance of going broke</b> at the ${RUNGS[r].name} if you keep playing like this (${line}, from ${x.n} hands).</p>` +
      `<p class="cl-f">RoR ≈ exp(−2 × winrate × bankroll ÷ variance) = exp(−2 × ${x.w.toFixed(3)} × ${Math.round(x.B)} ÷ ${(x.sd * x.sd).toFixed(0)})</p>`;
  }
  function ladderHTML() {
    const L0 = W.ladder, r = L0.rung, up = upAt(r), down = downAt(r);
    const rows = RUNGS.map((R, i) => ({ R, i })).reverse().map(({ R, i }) => {
      const here = i === r, hud = R.hud === 'free' ? 'free' : R.hud === 'buy' ? `${bbn(MATH_COST)}bb a hand` : 'after the hand';
      return `<div class="lr${here ? ' here' : ''}${i < r ? ' below' : ''}"><div class="lr-n"><b>${R.name}</b>${here ? '<span class="lr-you">You are here</span>' : ''}<small>${RUNG_WORD[i]}</small></div>` +
        `<div class="lr-c"><span class="lbl">Buy-in</span><b>${money(R.buy)}</b><small>1bb = $${(R.buy / 100).toFixed(2)}</small></div>` +
        `<div class="lr-c wide"><span class="lbl">Who sits here</span><small>${poolWords(R.pool)}</small></div>` +
        `<div class="lr-c"><span class="lbl">Peeks</span><b>${R.peeks}</b><small>a session</small></div>` +
        `<div class="lr-c"><span class="lbl">Live math</span><small>${hud}</small></div></div>`;
    }).join('');
    const prog = up == null ? '<p class="cl-sub">Top of the ladder. Stay above the drop line.</p>'
      : `<div class="lprog"><span>Move up to the ${RUNGS[r + 1].name} at <b>${money(up)}</b> (25 buy-ins)</span><span class="lbar"><i style="width:${Math.min(100, L0.bank / up * 100).toFixed(1)}%"></i></span></div>`;
    const canUp = up != null && L0.bank >= up;
    return `<div class="lad-top"><div><span class="lbl">Bankroll</span><b class="lad-bank">${money(L0.bank)}</b><small>peak ${money(L0.peak)}${L0.busts ? ` · ${L0.busts} bust${L0.busts === 1 ? '' : 's'}` : ''}</small></div>` +
      `<div class="lad-mid">${prog}${down != null ? `<p class="cl-sub">Under <b>${money(down)}</b> (15 buy-ins) you drop to the ${RUNGS[r - 1].name}.</p>` : '<p class="cl-sub">The Basement never drops you.</p>'}</div>` +
      `<div class="lad-act">${up != null ? `<button class="btn primary" data-lmove="${r + 1}"${canUp ? '' : ' disabled'}>Move up</button>` : ''}${r > 0 ? `<button class="btn" data-lmove="${r - 1}">Step down</button>` : ''}</div></div>` +
      (clubMsg ? `<p class="cl-msg">${clubMsg}</p>` : '') +
      `<div class="lrows">${rows}</div>` +
      `<details class="cl-ror"><summary>Risk of ruin at this rung ▸</summary>${rorHTML()}</details>`;
  }
  function renderClub() {
    const el = $('club');
    if (!el || el.className !== 'open') return;
    const tabs = [['ladder', 'Stakes Ladder'], ['rivals', 'Rivals'], ['clones', 'Clones']].map(([k, t]) => `<button class="lt${clubTab === k ? ' on' : ''}" data-ctab="${k}">${t}</button>`).join('') + '<button class="lt" data-towergo="1">Tilt Tower</button>';
    const body = clubTab === 'ladder' ? ladderHTML() : clubTab === 'rivals' ? rivalsHTML() : clonesHTML();
    const open = el.querySelector && el.querySelector('details.cl-ror[open]');
    el.innerHTML = `<div class="labbox placard clubbox"><div class="lab-top"><span class="mark">LADDER</span><nav class="lab-tabs">${tabs}</nav><button class="xbtn" data-cclub="1" aria-label="Close">×</button></div>` +
      `<div class="lab-body">${body}</div></div>`;
    if (open && el.querySelector('details.cl-ror')) el.querySelector('details.cl-ror').open = true;
  }
  function goRung(to) {
    const res = moveRung(to);
    if (!res.ok) { clubMsg = res.why; renderClub(); return res; }
    clubMsg = `Welcome to the ${RUNGS[to].name}.`;
    saveWallet();
    if (G && !G.over) { G.rungMove = 'move'; clubMsg += ' Your seat changes after this hand.'; } else { newTable(); G = null; if (doc) newHand(); }
    renderClub(); if (G) render();
    return res;
  }
  function onClubClick(e) {
    if (closest(e, '[data-cclub]') || e.target.id === 'club') { openClub(false); return; }
    if (closest(e, '[data-towergo]')) { openClub(false); showTowerStart(true); return; }
    const t = closest(e, '[data-ctab]'); if (t) { clubTab = t.getAttribute('data-ctab'); clubMsg = ''; renderClub(); return; }
    const mv = closest(e, '[data-lmove]'); if (mv) { goRung(+mv.getAttribute('data-lmove')); return; }
    if (onRivalsClick(e)) return;
    onClonesClick(e);
  }
  // ---------- the Rivals tab ----------
  function rivalsHTML() {
    const ids = Object.keys(ROSTER.riv).filter(id => ROSTER.riv[id].hands >= 10)
      .sort((a, b) => (Math.abs(ROSTER.riv[b].net) + ROSTER.riv[b].busts * 50) - (Math.abs(ROSTER.riv[a].net) + ROSTER.riv[a].busts * 50)).slice(0, 12);
    if (!ids.length) return '<p class="cl-sub">No rivals yet. A bot becomes a rival once it has played 10+ hands with you. Bots that bust you or take big pots move up the ladder and remember it; bots you crush leave for a while and come back changed.</p>';
    const seated = new Set(BOTS.map(b => b.id));
    const pot = h => h ? `${h.bb}bb · you ${h.you}${h.it ? ` vs ${h.it}` : ''}${h.board ? ` · ${h.board}` : ''}` : '—';
    return '<p class="cl-sub">Every bot keeps score against you. Lines and brags only ever quote real hands.</p><div class="rv">' + ids.map(id => {
      const r = ROSTER.riv[id], where = seated.has(id) ? 'At your table' : r.away > W.stats.hands ? `Away for ${r.away - W.stats.hands} more hands` : ROSTER.bots[id] ? `Waiting at the ${RUNGS[r.rung].name}` : 'Gone';
      const b = botById(id), av = b ? `<span class="mono av">${avatar(id)}</span>` : '<span class="mono av"></span>';
      return `<div class="rvr">${av}<div class="rv-m"><b>${r.name}</b><small>${where}${r.promo ? ` · promoted ${r.promo}x` : ''}${r.busts ? ` · busted you ${r.busts}x` : ''}${r.adj ? ` · ${r.adj}` : ''}</small>` +
        `<small>Biggest pot it took: ${pot(r.bigWon)}</small><small>Biggest it lost: ${pot(r.bigLost)}</small></div>` +
        `<div class="rv-n"><b class="${r.net > 0 ? 'dn' : r.net < 0 ? 'up' : ''}">${r.net > 0 ? 'Up ' + Math.round(r.net) + 'bb on you' : r.net < 0 ? 'Down ' + Math.round(-r.net) + 'bb to you' : 'Even'}</b><small>${r.hands} hands together</small></div></div>`;
    }).join('') + '</div>';
  }
  function onRivalsClick() { return false; }

  // ---------- Poker Clones: a bot fitted from YOUR play ----------
  // Your clone's numbers are your own stats (W.me), each pulled toward an average player while the sample is small:
  //   estimate = (hits + 30 x average) / (spots + 30)        (30 = how many "average" spots the prior is worth)
  // Example: you raised preflop in 12 of 40 hands; the average player raises 14%: (12 + 30 x 0.14) / (40 + 30) = 23.1%
  // (your raw rate is 30%, the average is 14%: with 40 hands your clone is 57% you, 43% average). At 400 hands: 28.9%.
  const CLONE_N0 = 30;
  const AVG_ME = { vpip: 0.28, pfr: 0.14, aggr: 0.40, ftb: 0.45, bluff: 0.30, size: 0.65 };
  const CLONE_KEYS = ['vpip', 'pfr', 'aggr', 'ftb', 'bluff', 'size'];
  function fitClone(me) {
    const out = { hands: me.hands, n: {} };
    for (const k of CLONE_KEYS) {
      const m = me[k], n = k === 'size' ? m[1] : m[0] + m[1], hits = m[0];
      out[k] = (hits + CLONE_N0 * AVG_ME[k]) / (n + CLONE_N0);
      out.n[k] = n;
    }
    return out;
  }
  // The style in two words, the usual way: loose if it plays 30%+ of hands (tight under that), aggressive if 45%+ of
  // its actions after the flop are bets or raises.
  const cloneStyle = c => `${c.vpip >= 0.3 ? 'loose' : 'tight'}-${c.aggr >= 0.45 ? 'aggressive' : 'passive'}`;
  const cloneCard = c => `${c.name}-bot: ${cloneStyle(c)}, bluffs rivers ${pct(c.bluff)}`;
  // Which archetype the clone plays from, then traits moved by how far its stats sit from that archetype's measured
  // numbers (benchmark.js "stats": VPIP nit 18%, maniac 46%, station 55%, regular 25%; post-flop bets/raises as a share
  // of bets + calls: 60%, 79%, 24%, 78%). Bet size and folding to bets are copied straight into its playing numbers.
  const ARCH_VPIP = { nit: 0.18, maniac: 0.46, station: 0.55, regular: 0.25 }, ARCH_AFQ = { nit: 0.60, maniac: 0.79, station: 0.24, regular: 0.78 };
  const cloneArch = c => c.vpip >= 0.38 ? (c.aggr >= 0.5 ? 'maniac' : 'station') : c.vpip < 0.19 ? 'nit' : 'regular';
  function makeCloneBot(c) {
    const arch = cloneArch(c), A = ARCH[arch], tr = Object.assign({}, A.t);
    tr.loose = clamp(A.t.loose + (c.vpip - ARCH_VPIP[arch]) / 0.3, 0.02, 0.98);
    tr.aggro = clamp(A.t.aggro + (c.aggr - ARCH_AFQ[arch]) / 0.6, 0.02, 0.98);
    tr.bluffy = clamp(A.t.bluffy + (c.bluff - 0.3) / 0.5, 0.02, 0.98);
    const bot = { id: c.id, name: (c.name + '-bot').slice(0, 16), arch, tr, twist: null, riverBluff: 1, sizeTell: 0, look: genLook(E.makeRng(c.seed >>> 0 || 1)),
      mood: { drift: 0, tilt: 0 }, mem: { fold: [0, 0], sdBluff: [0, 0], aggr: [0, 0], pf: [0, 0] }, clone: { size: c.size, ftb: c.ftb, of: c.name, hands: c.hands } };
    bot.sizeSd = 0.06 + 0.12 * tr.slop;
    bot.p = botParams(bot);
    bot.sec = deriveSecrets(bot); // crackable like any bot: secrets from its archetype, seeded by its id
    return bot;
  }
  // Share codes: "TELLS-" + base64url of [version, name length, name, avatar seed (4 bytes), six stats (1 byte each),
  // hands (2 bytes)] + a 2-byte checksum (the low 16 bits of hash32 of everything before it). A typo changes the bytes,
  // so the checksum stops matching (a random change slips through about 1 time in 65,536).
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64enc(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0), k = Math.min(3, bytes.length - i);
      s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (k > 1 ? B64[(n >> 6) & 63] : '') + (k > 2 ? B64[n & 63] : '');
    }
    return s;
  }
  function b64dec(s) {
    const out = [];
    for (let i = 0; i < s.length; i += 4) {
      const c = [0, 1, 2, 3].map(j => (i + j < s.length ? B64.indexOf(s[i + j]) : -2));
      if (c.slice(0, 2).some(x => x < 0) || c.some(x => x === -1)) return null;
      const n = (c[0] << 18) | (c[1] << 12) | ((c[2] > 0 ? c[2] : 0) << 6) | (c[3] > 0 ? c[3] : 0);
      out.push((n >> 16) & 255); if (c[2] >= 0) out.push((n >> 8) & 255); if (c[3] >= 0) out.push(n & 255);
    }
    return out;
  }
  const byteHash = bytes => E.hash32(bytes.map(b => String.fromCharCode(b)).join('')) & 0xffff;
  const STAT_SCALE = { vpip: 1, pfr: 1, aggr: 1, ftb: 1, bluff: 1, size: 1.5 };
  function encodeClone(c) {
    const name = String(c.name || 'Hero').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 12) || 'Hero';
    const bytes = [1, name.length];
    for (const ch of name) bytes.push(ch.charCodeAt(0));
    const sd = c.seed >>> 0; bytes.push((sd >>> 24) & 255, (sd >>> 16) & 255, (sd >>> 8) & 255, sd & 255);
    for (const k of CLONE_KEYS) bytes.push(Math.round(clamp(c[k] / STAT_SCALE[k], 0, 1) * 255));
    const h = Math.min(65535, Math.round(c.hands || 0)); bytes.push((h >> 8) & 255, h & 255);
    const ck = byteHash(bytes); bytes.push((ck >> 8) & 255, ck & 255);
    return 'TELLS-' + b64enc(bytes);
  }
  function decodeClone(code) {
    const s = String(code || '').trim().replace(/^TELLS-/i, '');
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(s)) return { ok: false, why: "That doesn't look like a TELLS clone code." };
    const b = b64dec(s);
    if (!b || b.length < 2 + 4 + 6 + 2 + 2) return { ok: false, why: 'That code is too short or damaged.' };
    const body = b.slice(0, -2), ck = (b[b.length - 2] << 8) | b[b.length - 1];
    if (byteHash(body) !== ck) return { ok: false, why: 'Checksum mismatch: a character is off. Copy the code again.' };
    if (body[0] !== 1) return { ok: false, why: 'This code is from a newer version of TELLS.' };
    const nl = body[1];
    if (body.length !== 2 + nl + 4 + 6 + 2) return { ok: false, why: 'That code is damaged.' };
    const name = body.slice(2, 2 + nl).map(x => String.fromCharCode(x)).join('');
    let i = 2 + nl;
    const seed = ((body[i] << 24) | (body[i + 1] << 16) | (body[i + 2] << 8) | body[i + 3]) >>> 0; i += 4;
    const c = { name, seed };
    for (const k of CLONE_KEYS) c[k] = body[i++] / 255 * STAT_SCALE[k];
    c.hands = (body[i] << 8) | body[i + 1];
    c.id = 'clone-' + (E.hash32('clone:' + s) >>> 0).toString(36);
    return { ok: true, clone: c };
  }
  // Clone state (key tells_clones): your clone's name and avatar seed, snapshots of past versions, friends' clones.
  let CLONES = store.get('tells_clones', null);
  function validClones() {
    if (!isObj(CLONES)) CLONES = {};
    if (typeof CLONES.name !== 'string' || !CLONES.name) CLONES.name = 'Hero';
    if (!Number.isFinite(CLONES.seed)) CLONES.seed = (E.hash32('me:' + Date.now()) >>> 0) || 1;
    const okC = c => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string' && CLONE_KEYS.every(k => Number.isFinite(c[k])) && Number.isFinite(c.hands);
    CLONES.snaps = Array.isArray(CLONES.snaps) ? CLONES.snaps.filter(okC).slice(-12) : [];
    CLONES.friends = Array.isArray(CLONES.friends) ? CLONES.friends.filter(okC).slice(-12) : [];
    if (!Number.isFinite(CLONES.lastHands)) CLONES.lastHands = 0;
    if (typeof CLONES.lastMonth !== 'string') CLONES.lastMonth = '';
  }
  validClones();
  const saveClones = () => store.set('tells_clones', CLONES);
  const myClone = () => Object.assign(fitClone(W.me), { name: CLONES.name, seed: CLONES.seed, id: 'clone-me' });
  // "Beat your past self": a snapshot every 500 hands, and the first hand of each new month (once you have 50+ hands).
  function cloneSnapCheck(now) {
    const M = W.me, d = now || new Date(), month = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
    if (M.hands < 50) return false;
    if (M.hands - CLONES.lastHands < 500 && month === CLONES.lastMonth) return false;
    const first = !CLONES.lastMonth;
    CLONES.lastMonth = month;
    if (first && M.hands - CLONES.lastHands < 500) { saveClones(); return false; } // just start the monthly clock
    CLONES.lastHands = M.hands;
    const c = myClone();
    CLONES.snaps.push(Object.assign(c, { id: 'clone-past-' + M.hands, label: `${month} · hand ${M.hands.toLocaleString('en-US')}`, t: d.getTime() }));
    if (CLONES.snaps.length > 12) CLONES.snaps.shift();
    saveClones();
    return true;
  }
  function cloneBot(id) {
    if (!CLONES || typeof id !== 'string' || id.indexOf('clone-') !== 0) return null;
    const c = id === 'clone-me' ? myClone() : CLONES.snaps.concat(CLONES.friends).find(x => x.id === id);
    return c ? makeCloneBot(c) : null;
  }
  // Sit a clone at your table (seat 4 of the bots), now or after the current hand.
  function seatClone(c) {
    const bot = makeCloneBot(c);
    if (BOTS.some(b => b.id === bot.id)) return { ok: false, why: `${bot.name} is already at your table.` };
    if (G && !G.over) { G.cloneNext = bot; return { ok: true, later: true, name: bot.name }; }
    replaceSeat(3, bot); G = null; if (doc) newHand();
    return { ok: true, name: bot.name };
  }
  function importClone(code) {
    const d = decodeClone(code);
    if (!d.ok) return d;
    if (!CLONES.friends.some(x => x.id === d.clone.id)) { CLONES.friends.push(d.clone); if (CLONES.friends.length > 12) CLONES.friends.shift(); saveClones(); }
    return d;
  }
  // ---------- the Clones tab ----------
  let cloneMsg = '', cloneDraft = '';
  function cloneRows(c) {
    const lab = { vpip: 'Plays the hand (VPIP)', pfr: 'Raises preflop (PFR)', aggr: 'Bets or raises after the flop', ftb: 'Folds to a bet after the flop', bluff: 'River bets that were bluffs', size: 'Bet size (share of the pot)' };
    return CLONE_KEYS.map(k => {
      const n = c.n ? c.n[k] : null, w = n == null ? null : n / (n + CLONE_N0);
      return `<div class="cn-r"><span>${lab[k]}</span><b>${k === 'size' ? pct(c[k]) + ' pot' : pct(c[k])}</b><small>${n == null ? '' : `${n} spot${n === 1 ? '' : 's'} · ${Math.round(w * 100)}% you, ${100 - Math.round(w * 100)}% average`}</small></div>`;
    }).join('');
  }
  function clonesHTML() {
    const c = myClone(), code = encodeClone(c), b = makeCloneBot(c);
    const list = (xs, kind) => xs.slice().reverse().map(x => `<div class="cn-l"><span class="mono av"><svg viewBox="0 0 40 40" aria-hidden="true">${avatarSVG(genLook(E.makeRng(x.seed >>> 0 || 1)))}</svg></span>` +
      `<div><b>${kind === 'snap' ? 'You, ' + x.label : x.name + '-bot'}</b><small>${cloneStyle(x)} · bluffs rivers ${pct(x.bluff)} · ${x.hands} hands</small></div>` +
      `<button class="accb" data-seatclone="${x.id}">Sit vs ${kind === 'snap' ? 'this version' : 'them'}</button></div>`).join('');
    return `<div class="cn-top"><span class="mono av big">${avatar('clone-me')}</span><div class="cn-id"><span class="lbl">Your clone</span>` +
      `<label class="cn-name"><input id="cloneName" maxlength="12" value="${CLONES.name}" aria-label="Clone name"><b>-bot</b></label>` +
      `<p class="cn-card">${cloneCard(c)}</p><small>Fitted from ${c.hands} hand${c.hands === 1 ? '' : 's'} of your play. Small samples lean toward an average player; it sharpens as you play. It plays as a ${POOL_WORD[b.arch]} underneath, with your numbers.</small></div></div>` +
      `<div class="cn-grid">${cloneRows(c)}</div>` +
      `<div class="cn-share"><span class="lbl">Share code</span><input readonly id="cloneCode" value="${code}" aria-label="Your clone code"><button class="accb" data-copyclone="1">Copy code</button><button class="linkbtn" data-copycard="1">Copy stats card</button></div>` +
      `<div class="cn-share"><span class="lbl">A friend's code</span><input id="cloneIn" placeholder="TELLS-…" value="${cloneDraft}" aria-label="Paste a friend's clone code"><button class="accb" data-importclone="1">Seat their clone</button></div>` +
      (cloneMsg ? `<p class="cl-msg">${cloneMsg}</p>` : '') +
      `<div class="cn-sec"><span class="ptag">Beat your past self</span>${CLONES.snaps.length ? list(CLONES.snaps, 'snap') : '<p class="cl-sub">A snapshot of your clone is saved every 500 hands and at the start of each month (after your first 50 hands).</p>'}</div>` +
      (CLONES.friends.length ? `<div class="cn-sec"><span class="ptag">Friends' clones</span>${list(CLONES.friends, 'friend')}</div>` : '') +
      `<div class="cn-sec"><button class="accb" data-seatclone="clone-me">Sit vs your clone as you play today</button></div>`;
  }
  function onClonesClick(e) {
    const say = (m) => { cloneMsg = m; renderClub(); return true; };
    if (closest(e, '[data-copyclone]')) { copyText(encodeClone(myClone()), 'Clone code copied. Send it to a friend.'); return true; }
    if (closest(e, '[data-copycard]')) { const c = myClone(); copyText(`${cloneCard(c)} · VPIP ${pct(c.vpip)} · PFR ${pct(c.pfr)} · folds to bets ${pct(c.ftb)} · ${c.hands} hands · ${encodeClone(c)}`, 'Stats card copied.'); return true; }
    if (closest(e, '[data-importclone]')) {
      const inp = $('cloneIn'); cloneDraft = inp ? inp.value : '';
      const d = importClone(cloneDraft);
      if (!d.ok) return say(d.why);
      const s = seatClone(d.clone); cloneDraft = '';
      return say(s.ok ? `${s.name} ${s.later ? 'sits down after this hand' : 'sits down'}. Crack its secrets like any bot.` : s.why);
    }
    const sc = closest(e, '[data-seatclone]');
    if (sc) {
      const id = sc.getAttribute('data-seatclone'), c = id === 'clone-me' ? myClone() : CLONES.snaps.concat(CLONES.friends).find(x => x.id === id);
      if (!c) return say('That clone is gone.');
      const s = seatClone(c);
      return say(s.ok ? `${s.name} ${s.later ? 'sits down after this hand' : 'sits down'}.` : s.why);
    }
    return false;
  }
  function onCloneName(e) {
    if (!e.target || e.target.id !== 'cloneName') return;
    const v = e.target.value.replace(/[^A-Za-z0-9 ]/g, '').slice(0, 12);
    if (v) { CLONES.name = v; saveClones(); const cc = $('cloneCode'); if (cc) cc.value = encodeClone(myClone()); }
  }

  // ---------- the Mirror panel (one tap: it's a fold-out under the table talk) ----------
  let mirrorKey = '';
  function renderMirror() {
    const top = $('mirrorTop'), body = $('mirrorBody');
    if (!top || !body) return;
    const bs = mirrorTop();
    const key = bs.map(x => x.id + x.k + x.side + Math.round(x.conf * 100)).join('|');
    if (key === mirrorKey) return;
    mirrorKey = key;
    top.textContent = bs.length ? `· ${bs[0].name}: ${bs[0].text}, ${pct(bs[0].conf)} sure` : '· Nothing firm yet. They are still watching.';
    body.innerHTML = (bs.length ? bs.map(x => `<div class="mb"><span class="mono av">${avatar(x.id)}</span><span style="flex:1;min-width:0"><b>${x.name}: ${x.text}</b>` +
      `<small>${pct(x.conf)} sure (${x.n} hands of evidence) · so it ${x.does}</small>` +
      `<span class="mbar" title="Its estimate of you vs a typical player"><i style="width:${(x.est * 100).toFixed(1)}%"></i><u style="left:${(x.prior * 100).toFixed(1)}%"></u></span></span></div>`).join('')
      : '<p class="mnote">Bots watch how often you fold to bets, how often your bets turn out to be bluffs, and how often you bet or raise. A belief shows up here once a bot is 70% sure.</p>') +
      '<p class="mnote">Leveling: once you know what a bot thinks of you, do the opposite. If it thinks you fold, it bluffs more: call it down.</p>';
  }

  // ---------- the case file drawer (click a bot's plaque). Never pauses the game. ----------
  let caseId = null, caseMsg = null, accArmed = '', caseKey = '', closeArmed = '';
  const estPick = {};   // claim key -> your estimate slider value (0..100) while you size up an accusation
  let estDrag = false;  // a slider in the drawer is being dragged: don't rebuild the drawer under the pointer
  function openCase(id) {
    caseId = caseId === id ? null : id;
    if (caseId) { const b = botById(caseId); if (b && b.sec) caseOf(caseId).opened = true; saveCases(); }
    if (caseId === 'shark' && unlock('fundamentals', "Shark's case file")) saveFilm();
    renderCase(); render();
  }
  // The evidence in plain counts: "6 of 9 spots: it folds". No verdict word and no posterior until you accuse.
  const evLine = r => r.n ? `<b>${r.hits} of ${r.n}</b> spots: ${r.cl.hit}` : 'No evidence yet. Spots count from now on.';
  function caseHTML(b) {
    const head = `<div class="hhead"><span class="cf-id"><span class="mono av">${avatar(b.id)}</span><span><span class="ptag">Case file</span><b>${b.name}</b>` +
      `<small>${b.sec ? caseOf(b.id).seen + ' hands watched' : 'The balanced one'}</small></span></span><button class="xbtn" data-cclose="1" aria-label="Close case file">×</button></div>`;
    if (!b.sec) return head + '<p class="cf-none">Nothing to crack. Fundamentals only.</p>' +
      '<p class="cf-lead">He bluffs just often enough that calling and folding break even, and defends just enough that a pure bluff never prints. ' +
      'No habit to exploit: only pot odds, position and good hand reading beat him.</p>';
    const rows = caseClaims(b), cracked = rows.filter(r => r.cracked).length, c = caseOf(b.id), nOpen = rows.filter(r => r.open).length;
    const msg = caseMsg && caseMsg.id === b.id ? `<div class="cf-msg ${caseMsg.right ? 'right' : 'wrong'}"><p>${caseMsg.line}</p>${caseMsg.lesson ? `<p class="cf-lesson">${caseMsg.lesson}</p>` : ''}</div>` : '';
    const list = rows.map(r => {
      const thr = r.cl.thr, rate = r.n ? r.hits / r.n : 0, key = b.id + '|' + r.k;
      const def = `<details class="cf-def"><summary>What counts ▸</summary><p><b>Spot:</b> ${r.cl.spot}. <b>Hit:</b> ${r.cl.hit}. ` +
        `True when that happens more than ${pct(thr)} of the time.${r.cl.table ? ' Counts at the full table only.' : ''}${r.cl.see === 'cards' ? ' Needs its cards shown (a showdown or a peek).' : ''}</p></details>`;
      const bar = `<span class="cf-bar" style="--r:${(rate * 100).toFixed(1)}%;--thr:${(thr * 100).toFixed(1)}%"><i class="fill"></i><i class="thr"></i></span>`;
      const last = r.last ? `<p class="cf-lesson">P(real) from your evidence was ${pct(r.last.post)} (${r.last.hits} of ${r.last.n}). Its true rate: ${pct(r.last.tr)}; you said ${pct(r.last.guess)}.</p>` : '';
      if (r.cracked) {
        const x = r.cracked, paid = Math.round(x.exploit * 10) / 10;
        const proof = x.proofUntil != null ? `Prove it: win a pot in one of these spots within ${Math.max(0, x.proofUntil - W.stats.hands)} hands for the other ${bbn(x.owed * BB)}bb.`
          : x.proved ? `Proved: +${bbn(x.pay * BB)}bb in all.` : x.lapsed ? `Not proved in time: half bounty (+${bbn(x.paid * BB)}bb).` : `+${bbn(x.pay * BB)}bb.`;
        return `<div class="cf-row cracked"><span class="stamp">CRACKED</span><div class="cf-top"><b class="cf-t">${r.cl.t}</b></div>` +
          `<p class="cf-say">${r.cl.say}</p>${last}<p class="cf-paid">${proof} ` +
          (x.hands ? `This secret has paid you <b class="${paid >= 0 ? 'up' : 'dn'}">${signed(paid)}bb</b> over ${x.hands} hand${x.hands === 1 ? '' : 's'}.` : 'The exploit tracker starts now.') + '</p></div>';
      }
      if (r.lockLeft > 0) return `<div class="cf-row locked"><div class="cf-top"><b class="cf-t">${r.cl.t}</b></div>${def}${last}` +
        `<p class="cf-paid">Wrong call. Reopens in ${r.lockLeft} hand${r.lockLeft === 1 ? '' : 's'}.</p></div>`;
      if (!r.open) {
        const full = nOpen >= MAX_OPEN;
        return `<div class="cf-row shut"><div class="cf-top"><b class="cf-t">${r.cl.t}</b>` +
          `<button class="cf-open" data-open="${r.k}"${full ? ` disabled title="${MAX_OPEN} cases open: close one first"` : ''}>Open case</button></div><p class="cf-freq">${spotsLine(r.k)}</p>${def}${last}</div>`;
      }
      const est = estPick[key];
      const shutBtn = `<button class="linkbtn${closeArmed === key ? ' armed' : ''}" data-shut="${r.k}">${closeArmed === key ? 'Again: drop the evidence' : 'Close case'}</button>`;
      const ev = `<div class="cf-ev">${bar}<span class="cf-n">${evLine(r)}</span></div>`;
      if (est == null) return `<div class="cf-row"><div class="cf-top"><b class="cf-t">${r.cl.t}</b><span class="cf-opened">Open</span></div>${ev}` +
        `<div class="cf-act">${def}${shutBtn}${r.n < MIN_EV ? `<button class="accb" disabled title="Accusing needs ${MIN_EV} spots of evidence">${MIN_EV - r.n} more spot${MIN_EV - r.n === 1 ? '' : 's'} to accuse</button>` : `<button class="accb" data-acc="${r.k}">Accuse…</button>`}</div></div>`;
      // naming the number: your estimate of how often it really does this
      const armed = accArmed === key;
      return `<div class="cf-row aiming"><div class="cf-top"><b class="cf-t">${r.cl.t}</b><span class="cf-opened">Open</span></div>${ev}` +
        `<div class="cf-est"><span class="lbl">How often does it really do this?</span><input type="range" min="0" max="100" step="1" value="${est}" data-est="${r.k}" aria-label="Your estimate of its real rate">` +
        `<b class="cf-estv" id="estv-${r.k}">${est}%</b></div>` +
        `<div class="cf-act"><button class="linkbtn" data-unaim="${r.k}">Not yet</button><button class="accb${armed ? ' armed' : ''}" data-acc="${r.k}">${armed ? `Sure? Stake ${r.stake}bb` : `Accuse at <span id="estb-${r.k}">${est}</span>%`}</button></div>` +
        `<p class="cf-note">Pays more the closer you are and the thinner your evidence. Half now, half when you prove it.</p></div>`;
    }).join('');
    const bountyNet = Math.round(W.bounty / BB * 10) / 10;
    return head + dailyHTML(b) + `<p class="cf-lead">Some of these are real habits, some are decoys. Open a case on up to ${MAX_OPEN} at a time: only open cases collect evidence. ${cracked ? `You've cracked ${cracked}.` : ''}</p>` + msg +
      `<div class="cf-list">${list}</div><div class="cf-foot"><small>Stake ${STAKE_BB}bb · wrong = stake lost, 20-hand lock.</small>` +
      `<small>${c.wrong ? `${c.wrong} wrong · ` : ''}House ${signed(bountyNet)}bb</small></div>`;
  }
  // The daily-case strip at the top of the suspect's case file: progress, or the result with Copy and Replay.
  let dCloseArmed = 0;
  function dailyHTML(b) {
    if (!DAILY_BOT || b.id !== DAILY_BOT.id || !DAILY) return '';
    const d = DAILY, tag = `<span class="ptag">Daily case #${d.num}${d.ranked ? '' : ' · replay, unranked'}</span>`;
    if (!d.done) return `<div class="cf-daily">${tag}<small>Hand ${d.hands} of ${DAILY_MAX} · same suspect and same cards for everyone today</small>` +
      `<button class="linkbtn${dCloseArmed ? ' armed' : ''}" data-dclose="1">${dCloseArmed ? 'Click again: close the case' : 'Close the case'}</button></div>`;
    return `<div class="cf-daily done">${tag}<small>${d.result && d.result.why === 'cracked' ? 'Case cracked.' : d.result && d.result.why === 'time' ? 'Out of hands.' : 'Case closed.'} ` +
      `${d.ranked ? 'Ranked result:' : 'Unranked replay:'}</small><pre class="share">${d.share || dailyShare()}</pre>` +
      `<div class="cf-dact"><button class="accb" data-dcopy="1">Copy result</button><button class="linkbtn" data-dreplay="1">Replay (unranked)</button></div></div>`;
  }
  function renderCase() {
    if (!doc || headless) return;
    const el = $('case');
    if (!el) return;
    const b = caseId ? botById(caseId) : null;
    if (!b) { caseId = null; el.classList.remove('open'); caseKey = ''; return; }
    if (estDrag) return; // finish the drag first
    const html = caseHTML(b);
    if (html !== caseKey) {
      // keep any open "What counts" panels open across re-renders
      const open = Array.from(el.querySelectorAll ? el.querySelectorAll('details[open]') : []).map(d => d.parentNode && d.parentNode.querySelector('.cf-t') ? d.parentNode.querySelector('.cf-t').textContent : '');
      el.innerHTML = html; caseKey = html;
      if (open.length && el.querySelectorAll) el.querySelectorAll('.cf-row').forEach(r => { const t = r.querySelector('.cf-t'); const d = r.querySelector('details'); if (t && d && open.indexOf(t.textContent) >= 0) d.open = true; });
    }
    el.classList.add('open');
  }
  // Two-click arming with a 3-second timeout (accuse, close a case).
  function arm(get, set, key) {
    set(key); renderCase();
    setTimeout(() => { if (get() === key) { set(''); renderCase(); } }, 3000);
  }
  function onCaseInput(e) {
    const s = e.target && e.target.getAttribute && e.target.getAttribute('data-est');
    if (!s || !caseId) return;
    const v = +e.target.value; estPick[caseId + '|' + s] = v;
    const a = $('estv-' + s), bb = $('estb-' + s);
    if (a) a.textContent = v + '%';
    if (bb) bb.textContent = v;
  }
  function onCaseClick(e) {
    if (closest(e, '[data-cclose]')) { caseId = null; renderCase(); render(); return; }
    if (closest(e, '[data-dcopy]')) { copyText(DAILY.share || dailyShare(), 'Copied. Paste it anywhere.'); return; }
    if (closest(e, '[data-dreplay]')) { replayDaily(); if (!G || G.over) setMode('daily'); else { mode = 'daily'; store.set('tells_mode', 'daily'); } renderCase(); render(); return; }
    if (closest(e, '[data-dclose]')) {
      if (!dCloseArmed) { const tok = dCloseArmed = Date.now(); renderCase(); setTimeout(() => { if (dCloseArmed === tok) { dCloseArmed = 0; renderCase(); } }, 3000); return; }
      dCloseArmed = 0; finishDaily('closed'); renderCase(); render(); return;
    }
    if (!caseId) return;
    const op = closest(e, '[data-open]');
    if (op) { const r = openClaim(caseId, op.getAttribute('data-open')); caseMsg = r.ok ? null : { id: caseId, right: false, line: r.why }; renderCase(); return; }
    const sh = closest(e, '[data-shut]');
    if (sh) {
      const k = sh.getAttribute('data-shut'), key = caseId + '|' + k;
      if (closeArmed !== key) { arm(() => closeArmed, v => { closeArmed = v; }, key); return; }
      closeArmed = ''; closeClaim(caseId, k); delete estPick[key]; renderCase(); return;
    }
    const un = closest(e, '[data-unaim]');
    if (un) { delete estPick[caseId + '|' + un.getAttribute('data-unaim')]; accArmed = ''; renderCase(); return; }
    const ab = closest(e, '[data-acc]');
    if (!ab) return;
    const k = ab.getAttribute('data-acc'), key = caseId + '|' + k;
    if (estPick[key] == null) { // first: name the number (the slider starts at what you've seen so far)
      const row = caseClaims(botById(caseId)).find(x => x.k === k);
      estPick[key] = Math.round(row && row.n ? row.hits / row.n * 100 : row ? row.cl.thr * 100 : 50);
      renderCase(); return;
    }
    if (accArmed !== key) { arm(() => accArmed, v => { accArmed = v; }, key); return; }
    accArmed = '';
    const r = accuse(caseId, k, estPick[key] / 100);
    delete estPick[key];
    const later = G && !G.over ? ' (at the next deal)' : '';
    caseMsg = { id: caseId, right: !!r.right, lesson: r.ok ? r.lesson : '',
      line: r.ok ? r.line + (r.right ? ` +${bbn(r.paid * BB)}bb now${later}, ${bbn((r.prize - r.paid) * BB)}bb more if you prove it in ${PROOF_HANDS} hands.` : ` −${r.stake}bb${later}.`) : r.why };
    if (r.ok) cue(r.right ? 'good' : 'bad');
    renderCase(); render();
  }

  // ---------- history drawer ----------
  const cardsInline = s => s ? s.split(' ').map(c => `<span class="ci${/[♥♦]/.test(c) ? ' red' : ''}">${c.replace('T', '10')}</span>`).join('') : '';

  // Leak rate: how much your mistakes cost, per 100 decisions. Each graded decision counts its EV loss if it was a
  // mistake and 0 otherwise. Rate = mean x 100; standard error = sd / sqrt(n) x 100 (how far that average could
  // wobble by chance). The sparkline shows the same rate for each block of 25 decisions, oldest to newest.
  function leakRate() {
    const xs = [];
    for (let i = H.length - 1; i >= 0; i--) for (const d of H[i].dec) xs.push(d.grade === 'bad' ? (d.loss || 0) : 0);
    const n = xs.length;
    if (n < 20) return { n };
    const m = sum(xs) / n, v = sum(xs.map(x => (x - m) * (x - m))) / (n - 1);
    const blocks = [];
    for (let i = 0; i + 25 <= n; i += 25) blocks.push(sum(xs.slice(i, i + 25)) / 25 * 100);
    return { n, rate: m * 100, se: Math.sqrt(v / n) * 100, blocks };
  }
  function sparkline(ys) {
    if (ys.length < 2) return '';
    const w = 150, h = 34, mx = Math.max(...ys, 1);
    const pts = ys.map((y, i) => `${(i / (ys.length - 1) * w).toFixed(1)},${(h - 3 - y / mx * (h - 6)).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-label="Leak rate per block of 25 decisions"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }
  function renderHistory() {
    if (!doc || headless) return;
    const el = $('hist');
    if (!el.classList.contains('open')) return;
    const S = W.stats, net = (W.stacks.you - W.buyins.you) / BB, graded = S.good + S.bad;
    const stat = (k, v, cls) => `<div class="hstat"><span class="lbl">${k}</span><b class="${cls || ''}">${v}</b></div>`;
    const rows = H.map(h => {
      const good = h.dec.filter(d => d.grade === 'good').length, bad = h.dec.filter(d => d.grade === 'bad').length;
      const when = new Date(h.t);
      return `<details class="hrow"><summary>` +
        `<span class="hid">#${h.id}</span><span class="hg ${h.game}">${h.game === 'plo' ? 'PLO' : 'NLH'}</span>` +
        `<span class="hm">${h.mode === 'table' ? 'Table' : 'vs ' + h.opp}</span><span class="hc">${cardsInline(h.hole)}</span>` +
        `<span class="hs">${h.dec.length ? `<b class="up">${good}✓</b> <b class="${bad ? 'dn' : ''}">${bad}✗</b>` : '–'}` +
        `${h.skill ? ` <i class="hsk ${h.skill > 0 ? 'up' : 'dn'}">${h.skill > 0 ? '+' : ''}${h.skill}</i>` : ''}</span>` +
        `<b class="hd ${h.delta > 0 ? 'up' : h.delta < 0 ? 'dn' : ''}">${signed(h.delta)}bb</b></summary>` +
        `<div class="hbody"><div class="hline"><span class="lbl">Board</span>${cardsInline(h.board) || '<i>no flop</i>'}</div>` +
        h.shown.map(s => `<div class="hline"><span class="lbl">${s.name}</span>${cardsInline(s.cards)}</div>`).join('') +
        (h.mucked || []).map(s => `<div class="hline muck"><span class="lbl">${s.name}</span>${cardsInline(s.cards)}<i>folded</i></div>`).join('') +
        `<p class="hmsg">${h.msg}</p>` +
        (h.tag ? `<p class="htag ${h.tag.tone}">${h.tag.main}${h.tag.sub ? ' ' + h.tag.sub : ''}</p>` : '') +
        (h.talk ? `<p class="htalk"><b>${h.talk.name}:</b> “${h.talk.line}” <span>${h.talk.why}</span></p>` : '') + (h.dec.length ? `<div class="rv-list">${decRows(h.dec)}</div>` : '') +
        `<div class="hlog">${h.log.map(x => `<div>${x}</div>`).join('')}</div>` +
        `<small class="hwhen">${when.toLocaleDateString()} ${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div></details>`;
    }).join('');
    el.innerHTML =
      `<div class="hhead"><span class="ptag">Your history</span><button class="xbtn" data-close="1" aria-label="Close history">×</button></div>` +
      '<div class="hstats">' +
      stat('Chips', fmt(W.stacks.you)) + stat('Net', signed(net) + 'bb', net >= 0 ? 'up' : 'dn') +
      stat('Hands', `${S.hands}<small> ${S.nlh || 0} NLH · ${S.plo || 0} PLO</small>`) +
      stat('Skill', Math.round(W.skill).toLocaleString('en-US')) +
      stat('Good decisions', graded ? `${pct(S.good / graded)}<small> of ${graded} graded</small>` : '–') +
      stat('Biggest pot won', fmt(S.biggest)) + stat('Rebuys', S.rebuys) +
      stat('Skill high score', Math.round(W.best.skill).toLocaleString('en-US')) + stat('Best session', signed(Math.round(W.best.session * 10) / 10) + 'bb', W.best.session > 0 ? 'up' : '') +
      (lr => stat('Luck (all-ins)', `${lr.label}<small>${lr.n ? `${signed(Math.round(lr.sum * 10) / 10)}bb ± ${lr.se.toFixed(1)} over ${lr.n}` : 'no all-ins yet'}</small>`))(luckRead()) + '</div>' +
      (lr => `<div class="hleak"><div><span class="lbl">Leak rate</span>` +
        (lr.rate == null ? `<b>Needs 20+ graded decisions</b><small>${lr.n} so far</small>`
          : `<b>Mistakes cost you ${lr.rate.toFixed(1)} ± ${lr.se.toFixed(1)}bb per 100 decisions</b><small>${lr.n} graded decisions · ± is one standard error</small>`) +
        `</div>${lr.blocks ? sparkline(lr.blocks) : ''}</div>`)(leakRate()) +
      `<div class="hlist">${rows || '<p class="rv-none">No hands yet. Play one and it shows up here.</p>'}</div>` +
      `<div class="hfoot"><small>Last ${HIST_MAX} hands are kept.</small>` +
      `<button class="linkbtn${wipeArmed ? ' armed' : ''}" data-wipe="1">${wipeArmed ? 'Click again: wipes chips and history' : 'Reset wallet & history'}</button></div>`;
  }

  function setHist(open) {
    $('hist').classList.toggle('open', open);
    $('histBtn').setAttribute('aria-expanded', String(open));
    if (open) renderHistory();
  }

  function syncPrefs() {
    PREFS.forEach(k => { const el = $('pref-' + k); if (el) el.checked = !!P[k]; });
    ['short', 'act', 'dismiss'].forEach(v => { const el = $('stay-' + v); if (el) { el.className = 'stb' + (P.stay === v ? ' on' : ''); el.setAttribute('aria-pressed', String(P.stay === v)); } });
    const ra = $('resetAllBtn');
    if (ra) { ra.className = 'linkbtn' + (wipeAllArmed ? ' armed' : ''); ra.textContent = wipeAllArmed ? 'Click again: wipe everything' : 'Reset everything'; }
    const nt = $('newTableBtn');
    if (nt) { nt.className = 'linkbtn' + (newTableArmed ? ' armed' : ''); nt.textContent = newTableArmed ? 'Click again: new bots, fresh stacks' : 'New table'; }
    $('hudSubs').classList.toggle('off', !P.hud);
    $('hudBtn').classList.toggle('off', !P.hud);
  }

  function setMenu(open) {
    $('hudMenu').classList.toggle('open', open);
    $('hudBtn').setAttribute('aria-expanded', String(open));
  }

  // After you fold, the bots finish the hand quickly; this skips the waiting entirely.
  function fastForward() {
    if (!G || G.over || !G.folded[0] || G.ff) return;
    G.ff = true;
    render();
  }

  function switchTo(apply) {
    if (G && !G.over) {
      G.msg = G.folded[0] ? 'Finishing this hand first. Press Space to skip ahead.' : 'Finish this hand before switching tables.';
      render();
      return;
    }
    apply();
    tipPinned = -1;
    newHand();
  }
  // New table: four freshly generated bots with 100bb each (two clicks, so it can't happen by accident).
  let newTableArmed = 0;
  function askNewTable() {
    if (!newTableArmed) {
      const tok = newTableArmed = Date.now();
      syncPrefs();
      setTimeout(() => { if (newTableArmed === tok) { newTableArmed = 0; syncPrefs(); } }, 3000);
      return;
    }
    newTableArmed = 0;
    switchTo(() => { newTable(); bub = null; coach = null; feed = []; for (const k of Object.keys(lastSpoke)) delete lastSpoke[k]; G = null; });
    syncPrefs();
  }
  const setMode = m => { if (m !== mode) switchTo(() => { mode = m; store.set('tells_mode', m); }); };
  const setGame = g => { if (g !== game) switchTo(() => { game = g; store.set('tells_game', g); }); };

  // ---------- events ----------
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const arrow = k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowLeft' || k === 'ArrowDown';
    if (e.repeat && !arrow) return;
    const tag = e.target && e.target.tagName;
    if ((tag === 'BUTTON' || tag === 'SUMMARY' || tag === 'LABEL') && (k === ' ' || k === 'Enter')) return; // the focused control handles it
    if (k === 'Escape') { closeWrapped(); showIntro(false); if ($('title') && $('title').className === 'open') showTitle(false); if ($('lab') && $('lab').className === 'open') openLab(false); if ($('club') && $('club').className === 'open') openClub(false); showHowto(false); setMenu(false); setHist(false); tipPinned = -1; renderReads(); if (caseId) { caseId = null; renderCase(); } return; }
    if (k === 'h') { P.hud = !P.hud; savePrefs(); syncPrefs(); render(); return; }
    if (!G) return;
    // the tower's instant restart: X after a bust; mid-run, X twice within 2 seconds abandons the run
    if (k === 'x' && G.mode === 'tower' && TW.run) {
      if (TW.run.done || Date.now() - (TW.xAt || 0) < 2000) { TW.xAt = 0; if (!TW.run.done) towerBust(); restartRun(); }
      else { TW.xAt = Date.now(); toast('Press X again to abandon this run and restart.', 2000); }
      return;
    }
    if (G.glow && !G.glow.off) cancelGlow();
    if (k === 'w') { toggleCoachWhy(); return; } // why?
    if (G.over) {
      if (k === ' '|| k === 'Enter' || k === 'n') { e.preventDefault(); if (TUT) tutorNext(); else if (W.stacks.you <= 0) rebuy(); else newHand(); }
      return;
    }
    if (G.folded[0]) { if (k === ' ' || k === 'Enter') { e.preventDefault(); fastForward(); } return; }
    if (G.turn !== 0) return;
    const toCall = toCallFor(0), { canRaise } = raiseBounds();
    if (k === 'f' && toCall > 0) act(0, 'fold');
    else if (k === 'c' || k === 'k') act(0, 'call');
    else if (canRaise && (k === 'r' || k === 'b' || k === 'Enter')) act(0, 'raise', G.raiseTo);
    else if (canRaise && k >= '1' && k <= '4' && k.length === 1 && +k <= QUICK().length) setRaise(quickTo(+k - 1));
    else if (canRaise && arrow && tag !== 'INPUT') {
      e.preventDefault();
      const dir = (k === 'ArrowRight' || k === 'ArrowUp') ? 1 : -1;
      setRaise(G.raiseTo + dir * (e.shiftKey ? 5 : 1) * BB);
    }
  }

  const closest = (e, sel) => e.target && e.target.closest ? e.target.closest(sel) : null;

  function wire() {
    $('actions').addEventListener('click', e => {
      const rd = closest(e, '[data-read]');
      if (rd) { setRead(rd.getAttribute('data-read')); return; }
      const t = closest(e, '[data-act]');
      if (!t) return;
      const a = t.getAttribute('data-act');
      if ($('actions').classList.contains('frozen')) { cancelGlow(); return; }
      if (a === 'why') { const d = G && G.decisions[+t.getAttribute('data-i')]; if (d) { setCoach({ kind: 'dec', d }); coach.open = true; render(); } return; }
      if (a === 'next') return TUT ? tutorNext() : newHand();
      if (a === 'rebuy') return rebuy();
      if (a === 'ff') return fastForward();
      if (!G || G.over || G.turn !== 0) return;
      if (a === 'fold') act(0, 'fold');
      else if (a === 'call') act(0, 'call');
      else if (a === 'raise') act(0, 'raise', G.raiseTo);
      else if (a === 'q') setRaise(quickTo(+t.getAttribute('data-q')));
    });
    $('actions').addEventListener('input', e => { if (e.target.id === 'rs') setRaise(+e.target.value); });
    $('botrow').addEventListener('click', e => {
      const t = closest(e, '[data-mode]');
      if (!t) return;
      const v = t.getAttribute('data-mode');
      if (v === '4' && !sharkOpen()) return;
      if (v === 'daily' && ensureDaily().done) { openCase(DAILY_BOT.id); return; } // closed: show the result and the replay button
      setMode(v === 'table' || v === 'daily' ? v : +v);
    });
    $('gamerow').addEventListener('click', e => {
      const t = closest(e, '[data-game]');
      if (t) setGame(t.getAttribute('data-game'));
    });
    $('tag').addEventListener('click', () => { if (G && G.tag) { G.tag.open = !G.tag.open; renderTag(); } });
    $('coach').addEventListener('click', e => {
      if (closest(e, '[data-cx]')) { if (coach) coach.gone = true; renderCoach(); return; }
      if (closest(e, '[data-buymath]')) { buyMath(); return; }
      toggleCoachWhy();
    });
    $('seats').addEventListener('click', e => {
      if (closest(e, '.talk')) {
        if (bub && !bub.gone) {
          if (closest(e, '[data-tx]')) bub.gone = true; else bub.open = !bub.open;
          render();
        }
        return;
      }
      const r = closest(e, '[data-reset]');
      if (r) {
        const p = +r.getAttribute('data-reset');
        if (resetArmed !== p) {
          resetArmed = p; renderReads();
          setTimeout(() => { if (resetArmed === p) { resetArmed = 0; renderReads(); } }, 3000);
          return;
        }
        resetArmed = 0;
        D[botOf(p).id] = blankDossier(); save(); render();
        return;
      }
      const pk = closest(e, '[data-peek]');
      if (pk) { peek(+pk.getAttribute('data-peek')); return; }
      const s = closest(e, '[data-seat]');
      if (s && G) { const p = +s.getAttribute('data-seat'); tipPinned = -1; renderReads(); if (G.ids[p]) openCase(G.ids[p]); } // the plaque opens its case file
    });
    $('histBtn').addEventListener('click', () => setHist(!$('hist').classList.contains('open')));
    $('case').addEventListener('click', onCaseClick);
    $('case').addEventListener('input', onCaseInput);
    $('case').addEventListener('pointerdown', e => { if (e.target && e.target.getAttribute && e.target.getAttribute('data-est')) estDrag = true; });
    if (doc.addEventListener) doc.addEventListener('pointerup', () => { if (estDrag) { estDrag = false; renderCase(); } });
    $('labBtn').addEventListener('click', () => openLab(true));
    $('towerBtn').addEventListener('click', () => showTowerStart(true));
    $('tower').addEventListener('click', onTowerClick);
    $('gchat').addEventListener('click', onTowerClick);
    $('tomb').addEventListener('click', onTowerClick);
    $('towerStart').addEventListener('click', onTowerStartClick);
    syncStreamer();
    $('ladderBtn').addEventListener('click', () => openClub(true, 'ladder'));
    $('club').addEventListener('click', onClubClick);
    $('club').addEventListener('input', onCloneName);
    $('wallet').addEventListener('click', e => { if (closest(e, '#rungBtn')) openClub(true, 'ladder'); });
    $('lab').addEventListener('click', onLabClick);
    $('mirror').addEventListener('toggle', () => { if (TUT && $('mirror').open && TUT.step === 5) { TUT.mirror = true; renderTutor(); } if ($('mirror').open && mirrorTop().length && unlock('leveling', 'Mirror')) saveFilm(); });
    $('tutor').addEventListener('click', e => { if (closest(e, '[data-tskip]')) endTutor(false); else if (closest(e, '[data-tnext]')) tutorNext(); });
    $('howto').addEventListener('click', e => { if (closest(e, '[data-hclose]') || e.target.id === 'howto') showHowto(false); else if (closest(e, '[data-tstart]')) startTutor(); });
    $('wrapped').addEventListener('click', e => { if (closest(e, '[data-wclose]') || e.target.id === 'wrapped') closeWrapped(); });
    $('helpBtn').addEventListener('click', () => showHowto(true));
    $('intro').addEventListener('click', e => { if (closest(e, '[data-introclose]')) showIntro(false); });
    $('toast').addEventListener('click', e => { if (closest(e, '[data-copyreport]')) copyText(feedbackReport()); });
    $('narrow').addEventListener('click', e => { if (closest(e, '[data-narrowx]')) $('narrow').classList.add('gone'); });
    $('ver').textContent = `TELLS ${VERSION} · ${buildLabel()}`;
    $('rankstrip').innerHTML = rankStripHTML();
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('error', e => noteError((e.message || 'error') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')));
      window.addEventListener('unhandledrejection', e => noteError('promise: ' + (e.reason && e.reason.message || e.reason)));
    }
    if (!store.get('tells_intro_seen', 0)) showTitle(true); // first run: the title screen (no tutorial wall)
    $('title').addEventListener('click', e => {
      const t = closest(e, '[data-title]');
      if (!t) return;
      showTitle(false);
      if (t.getAttribute('data-title') === 'daily') setMode('daily');
      if (t.getAttribute('data-title') === 'tutor') startTutor();
      if (t.getAttribute('data-title') === 'tower') showTowerStart(true);
    });
    $('hist').addEventListener('click', e => {
      if (closest(e, '[data-close]')) return setHist(false);
      if (!closest(e, '[data-wipe]')) return;
      if (!wipeArmed) {
        const tok = wipeArmed = Date.now();
        renderHistory();
        setTimeout(() => { if (wipeArmed === tok) { wipeArmed = 0; renderHistory(); } }, 3000);
        return;
      }
      wipeArmed = 0;
      W = freshWallet(); H = []; saveWallet(); saveHist();
      G = null; newHand(); renderHistory();
    });
    $('hudBtn').addEventListener('click', () => setMenu(!$('hudMenu').classList.contains('open')));
    $('hudPanel').addEventListener('change', e => {
      const k = (e.target.id || '').replace('pref-', '');
      if (PREFS.indexOf(k) < 0) return;
      P[k] = e.target.checked; savePrefs(); syncPrefs(); render();
      if (k === 'sound' && P.sound) cue('good'); // a sample, so you know what it sounds like
    });
    $('hudPanel').addEventListener('click', e => {
      if (closest(e, '#newTableBtn')) { e.stopPropagation(); askNewTable(); return; }
      if (closest(e, '#wrapBtn')) { setMenu(false); openWrapped(); return; }
      if (closest(e, '#feedbackBtn')) { e.stopPropagation(); copyText(feedbackReport()); return; }
      if (closest(e, '#resetAllBtn')) { e.stopPropagation(); askResetAll(); return; }
      const t = closest(e, '[data-stay]');
      if (!t) return;
      P.stay = t.getAttribute('data-stay'); savePrefs(); syncPrefs(); render();
    });
    if (doc.addEventListener) {
      doc.addEventListener('click', e => {
        if (G && G.glow && !G.glow.off && !closest(e, '#actions')) cancelGlow();
        if (!$('hudMenu').contains(e.target)) setMenu(false);
        if (tipPinned >= 0 && !closest(e, '.readwrap')) { tipPinned = -1; renderReads(); }
      });
      doc.addEventListener('keydown', onKey);
    }
    syncPrefs();
  }

  // test hooks (also handy in the browser console)
  // =====================================================================================================================
  // TILT TOWER (ragebait mode). A run: start at 100bb, climb to 10,000bb. Your stack is your height.
  // Rage comes from the bots, the consequences and the taunts, NEVER from the deck: every hand is dealt by the same
  // seeded Fisher-Yates shuffle as the rest of the game (E.shuffle), whatever mutators are on (simtest checks it with a
  // chi-square test, and the Rigged-o-meter shows you the same test on your own session). Play chips only.
  // The tower reuses the Stakes Ladder rungs for its floors (blend, counter-exploitation, sloppiness), the nemesis
  // roster's "come back later" idea for rage quits, and the clone share code format for challenge codes.
  // The tower is a sandbox: entering it snapshots your real wallet, table, reads and history, and leaving restores
  // them, so nothing in the tower touches your real chips. The run itself is saved under its own key (tells_tower).
  // =====================================================================================================================
  const FLOORS = [
    { name: 'Basement', at: 100, rung: 0 }, { name: 'Dorm', at: 500, rung: 1 }, { name: 'Card Room', at: 1000, rung: 2 },
    { name: 'Casino', at: 2500, rung: 3 }, { name: 'High Roller', at: 5000, rung: 4 }, { name: 'Penthouse', at: 10000, rung: 4, shark: true },
  ];
  const TOWER_START = 100, TOWER_GOAL = 10000;
  // Your floor is the highest one whose height you have reached. Example: 2,600bb -> Casino (2,500 <= 2,600 < 5,000).
  const floorAt = bb => { let f = 0; for (let i = 0; i < FLOORS.length; i++) if (bb >= FLOORS[i].at) f = i; return f; };
  // The tower view is drawn on a log scale, so each doubling is the same climb: y = log10(bb / 100) / 2, from 0 (100bb)
  // to 1 (10,000bb). Example: 1,000bb -> log10(10) / 2 = 0.5, halfway up.
  const towerY = bb => clamp(Math.log10(Math.max(1, bb) / TOWER_START) / 2, -0.15, 1.08);
  // Checkpoints: reaching the Card Room or the High Roller floor banks one restart (half that floor's height) for this
  // run. A bust with a checkpoint banked puts you back on your feet there; Glass Stack turns checkpoints off.
  const CHECKPOINTS = { 2: 500, 4: 2500 };
  // Heat mutators, stackable, each with a score multiplier. Score = peak height x the product of the multipliers.
  // Example: peak 3,200bb with Hecklers (x1.2) and Glass Stack (x1.5): 3,200 x 1.8 = 5,760.
  const HEAT = {
    hecklers: { t: 'Hecklers', mult: 1.2, say: '3x the taunts.' },
    slowroll: { t: 'Slowroll Sunday', mult: 1.1, say: 'Any bot may slowroll you (those slowrolls are taunts, not tank tells: they never count as evidence).' },
    nohud: { t: 'No HUD', mult: 1.3, say: 'No live math, no glow, no coach line.' },
    glass: { t: 'Glass Stack', mult: 1.5, say: 'No checkpoints: one bust ends the run.' },
    cursed: { t: 'Cursed 7-2', mult: 1.4, say: 'You cannot pass the Casino (score caps under 5,000bb) until you win a pot with 7-2.' },
    openbook: { t: 'Open Book', mult: 1.5, say: 'The bots see your stats: they read you as fast as possible and adapt 1.5x harder.' },
  };
  const HEAT_KEYS = Object.keys(HEAT);
  const heatMult = list => (list || []).reduce((m, k) => m * (HEAT[k] ? HEAT[k].mult : 1), 1);
  const towerScore = (peak, heat) => Math.round(peak * heatMult(heat));
  const hasHeat = k => !!(TW && TW.run && TW.run.heat.indexOf(k) >= 0);
  const inTower = () => !!(G && G.mode === 'tower' && TW.run);
  // The tower's save skips SANDBOX on purpose: the run must survive a closed tab while the real wallet stays untouched.
  const rawSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: keep playing */ } };
  const blankTower = () => ({ v: 1, best: { peak: 0, score: 0, heat: [], at: 0 }, runs: [], run: null, heat: [],
    stats: { runs: 0, busts: 0, summits: 0, declined: 0, taken: 0 }, chat: [], muted: false, voice: false,
    streamer: false, chroma: false, twitch: { channel: '', on: { slowroll: true, heckle: true, insurance: true, house: true }, cooldown: 60, votes: 3 } });
  function validRun(r) {
    return isObj(r) && Number.isFinite(r.stack) && r.stack >= 0 && Number.isFinite(r.peak) && Array.isArray(r.heat) && r.heat.every(k => !!HEAT[k]) &&
      Number.isInteger(r.floor) && r.floor >= 0 && r.floor < FLOORS.length && Number.isFinite(r.hands) && Array.isArray(r.falls) && Number.isFinite(r.seed) &&
      isObj(r.ckpt) && Array.isArray(r.bounties) && Array.isArray(r.quit) && Number.isFinite(r.ms);
  }
  function loadTower() {
    const t = store.get('tells_tower', null), b = blankTower();
    if (!isObj(t)) return b;
    for (const k of Object.keys(b)) if (typeof t[k] !== typeof b[k] || Array.isArray(b[k]) !== Array.isArray(t[k])) t[k] = b[k];
    if (!isObj(t.best) || !Number.isFinite(t.best.peak) || !Number.isFinite(t.best.score)) t.best = b.best;
    if (!Array.isArray(t.best.heat)) t.best.heat = [];
    t.heat = t.heat.filter(k => !!HEAT[k]);
    t.runs = t.runs.filter(x => isObj(x) && Number.isFinite(x.peak) && Number.isFinite(x.score)).slice(0, 20);
    t.chat = t.chat.filter(x => isObj(x) && typeof x.text === 'string').slice(-60);
    for (const k of Object.keys(b.stats)) if (!Number.isFinite(t.stats[k])) t.stats[k] = 0;
    if (!isObj(t.twitch) || !isObj(t.twitch.on)) t.twitch = b.twitch;
    if (t.run != null && !validRun(t.run)) t.run = null;
    return t;
  }
  let TW = loadTower(), towerSnap = null;
  const towerSave = () => rawSet('tells_tower', TW);
  // the bounty board: three dares per run, picked from the run's seed
  const DARES = {
    win72: { t: 'Win a pot with 7-2', pay: 50 },
    bluffShark: { t: 'Bluff the Shark off a pair (Penthouse)', pay: 300 },
    survive5: { t: 'Survive 10 hands under 5bb', pay: 25, need: 10 },
    crack2: { t: 'Crack 2 secrets in one run', pay: 40, need: 2 },
    decline5: { t: 'Decline 5 sucker bets', pay: 30, need: 5 },
  };
  function newRun(heat, seed) {
    seed = (seed >>> 0) || ((Date.now() ^ Math.floor(E.rand() * 4294967296)) >>> 0) || 1;
    const r = E.makeRng(E.hash32('dares:' + seed)), keys = E.shuffle(Object.keys(DARES), r).slice(0, 3);
    return { id: Date.now(), seed, heat: (heat || []).filter(k => !!HEAT[k]), stack: TOWER_START * BB, peak: TOWER_START, floor: 0, hands: 0,
      falls: [], worst: null, worstReplay: null, ckpt: {}, used: {}, cursed: (heat || []).indexOf('cursed') >= 0, declined: 0, taken: 0, cracked: 0,
      bounties: keys.map(k => ({ k, done: false, prog: 0 })), quit: [], ms: 0, tick: Date.now(), nextHouse: 8 + Math.floor(8 * r()), jackpot: 0,
      under5: 0, done: false, summit: false, cause: null, ice: 0, visits: [0, 0, 0, 0, 0, 0], challenge: false };
  }
  // ---------- entering and leaving (a sandbox, like the tutorial) ----------
  function enterTower(opts) {
    opts = opts || {};
    if (TUT || towerSnap) return false;
    towerSnap = { W: JSON.stringify(W), D: JSON.stringify(D), CASES: JSON.stringify(CASES), H: H.slice(), ROSTER: JSON.stringify(ROSTER),
      SESSION: JSON.stringify(SESSION), TBL: JSON.stringify(TBL), mode, game, rung: rungOverride, feed: feed.slice() };
    SANDBOX = true;
    if (!TW.run || TW.run.done || opts.fresh) {
      TW.run = newRun(opts.heat || TW.heat, opts.seed);
      TW.run.challenge = !!opts.seed;
      TW.stats.runs++;
      E.setSeed(TW.run.seed); // a challenge run deals the same cards to the same decisions
    }
    mode = 'tower'; game = 'nlh'; G = null; coach = null; bub = null; feed.length = 0;
    W.reads = W.reads || { n: 0 };
    towerFloor(TW.run.floor, true);
    towerSave();
    if (doc) { showTowerStart(false); renderTower(); }
    newHand();
    return true;
  }
  function exitTower() {
    if (!towerSnap) return;
    const s = towerSnap; towerSnap = null;
    if (TW.run) { TW.run.stack = W.stacks.you; towerSave(); }
    W = JSON.parse(s.W); D = JSON.parse(s.D); CASES = JSON.parse(s.CASES); H = s.H; ROSTER = JSON.parse(s.ROSTER); SESSION = JSON.parse(s.SESSION);
    TBL = JSON.parse(s.TBL); rungOverride = s.rung; mode = s.mode === 'tower' ? 'table' : s.mode; game = s.game;
    feed.length = 0; s.feed.forEach(f => feed.push(f));
    SANDBOX = false;
    loadTable();
    G = null; coach = null; bub = null;
    if (doc && typeof window !== 'undefined') { renderTower(); newHand(); } // (tests deal the next hand themselves)
  }
  // Seat the floor: its rung's bots (a fresh table, seeded from the run so a challenge run meets the same bots), the
  // Shark at the Penthouse, your tower stack.
  function towerFloor(f, first) {
    const run = TW.run;
    run.floor = f; run.visits[f] = (run.visits[f] || 0) + 1;
    rungOverride = FLOORS[f].rung;
    W.sharkUnlocked = !!FLOORS[f].shark;
    newTable((E.hash32('tower:' + run.seed + ':' + f + ':' + run.visits[f]) >>> 0) || 1);
    W.stacks.you = run.stack; W.buyins.you = Math.max(W.buyins.you || 0, run.stack);
    if (!first && doc) narrate(f > (run.lastFloor || 0) ? NARR.up(FLOORS[f].name) : NARR.down(FLOORS[f].name));
    run.lastFloor = f;
  }
  // Before each tower hand: a rage-quitter may come back, and the bots cover your stack (the House tops them up so a
  // big pot can really double you: that is how a run climbs 100x).
  function towerBeforeHand(g) {
    const run = TW.run;
    if (!run || run.done) return;
    for (let i = run.quit.length - 1; i >= 0; i--) {
      const q = run.quit[i];
      if (run.hands < q.back || run.floor !== q.floor) continue;
      run.quit.splice(i, 1);
      const seat = BOTS.findIndex(b => b.arch === q.bot.arch);
      if (seat < 0) continue;
      const b = q.bot; b.mood.tilt = 0; b.mood.since = 99; b.arrived = false; b.back = true;
      replaceSeat(seat, b);
    }
    const you = W.stacks.you;
    for (const id of g.ids.slice(1)) if (W.stacks[id] < you) { W.buyins[id] += you - W.stacks[id]; W.stacks[id] = you; }
  }
  // ---------- the House (side bets between hands) ----------
  // Its own random stream (seeded by the run and the hand number), so a side bet never touches the deck's shuffle.
  const houseRng = (tag) => E.makeRng(E.hash32('house:' + TW.run.seed + ':' + TW.run.hands + ':' + tag));
  // Gut Check: "is there an ace or a king on the next flop?" A flop is 3 of 52 cards; with no ace or king it is 3 of the
  // other 44: P(none) = C(44,3) / C(52,3) = 13,244 / 22,100 = 0.5993, so P(yes) = 0.4007. It pays 1.4 to 1.
  // EV per 1bb staked = 0.4007 x 1.4 - 0.5993 = -0.038bb: a small sucker bet.
  const GUT_P = 1 - (44 * 43 * 42) / (52 * 51 * 50);
  function houseOffer() {
    const run = TW.run, r = houseRng('offer'), stake = Math.max(2, Math.min(50, Math.round(run.stack / BB * 0.1))) * BB;
    const k = r() < 0.4 ? 'flip' : r() < 0.7 ? 'gut' : 'jackpot';
    if (k === 'flip') return { k, stake, t: `Double or nothing: a coin flip for ${fmt(stake)}.`, ev: 0,
      why: `Fair coin: you win ${fmt(stake)} half the time and lose ${fmt(stake)} half the time. EV = 0.5 x ${bbn(stake)} - 0.5 x ${bbn(stake)} = 0bb. No edge either way: pure variance.` };
    if (k === 'gut') { const ev = E.sideBetEV(GUT_P, 1.4 * stake, stake);
      return { k, stake, t: `Gut Check: an ace or a king on the next flop? ${fmt(stake)} pays ${fmt(1.4 * stake)}.`, ev,
        why: `P(ace or king on a flop) = 1 - C(44,3)/C(52,3) = ${pct(GUT_P)} (40.07%). EV = 0.4007 x ${bbn(1.4 * stake)} - 0.5993 x ${bbn(stake)} = ${(ev / BB).toFixed(2)}bb. The House wins in the long run: a sucker bet.` }; }
    return { k, stake: 0, t: 'Bad-beat jackpot: free for the next 25 hands. Lose a showdown with quads or better and win 200bb.', ev: 0,
      why: 'Free to enter: it can only add chips, never take them, so its EV is positive (tiny, because losing with quads is very rare). Taking it is never a mistake.' };
  }
  function houseAnswer(yes) {
    const run = TW.run, o = G && G.house;
    if (!o || o.answered) return;
    o.answered = true;
    const sucker = o.k === 'gut';
    if (!yes) { if (sucker) { run.declined++; TW.stats.declined++; } narrate(sucker ? NARR.declined() : 'The House shrugs.'); }
    else {
      run.taken++; TW.stats.taken++;
      if (o.k === 'flip') { const win = houseRng('flip')() < 0.5; towerChips(win ? o.stake : -o.stake); narrate(win ? `Heads. +${bbn(o.stake)}bb. The House frowns.` : `Tails. -${bbn(o.stake)}bb. The House thanks you.`); }
      else if (o.k === 'gut') { run.gut = { stake: o.stake }; towerChips(-o.stake); narrate('Locked in. The flop decides.'); }
      else { run.jackpot = run.hands + 25; narrate('Jackpot active. Now go lose with quads.'); }
    }
    towerSave(); render(); renderTower();
  }
  // chips the tower adds or takes between hands (bonuses, side bets): the House is the other side
  function towerChips(c) {
    W.stacks.you = Math.max(0, W.stacks.you + c);
    if (c > 0) W.buyins.you += 0; // house money: the sandbox wallet is thrown away when you leave
    if (G && G.over) G.stacks[0] = W.stacks.you;
    TW.run.stack = W.stacks.you;
    TW.run.peak = Math.max(TW.run.peak, Math.min(capFor(TW.run), W.stacks.you / BB));
  }
  // Cursed 7-2: until you win a pot with seven-deuce your height counts at most 4,999bb (you can't pass the Casino).
  const capFor = run => run.cursed ? FLOORS[4].at - 1 : Infinity;
  // All-in insurance (offered when you're all-in, ahead, with cards to come): pays what you put in if you lose.
  function insureOffer() {
    if (!inTower() || G.insOffer || !live(0) || G.allInEq == null || G.board.length >= 5) return;
    const forced = TW.run.forceIns; TW.run.forceIns = false;
    if (G.allInEq < 0.5 && !forced) return;
    const payout = G.committed[0], e = G.allInEq, prem = E.insurancePrice(e, payout);
    G.insOffer = { e, payout, prem, taken: false, ev: (1 - e) * payout - prem,
      why: `You're ${pct(e)} to win. Fair price = ${pct(1 - e)} x ${fmt(payout)} = ${fmt((1 - e) * payout)}. The House asks ${fmt(prem)} (30% over fair). ` +
        `EV of buying = ${pct(1 - e)} x ${bbn(payout)} - ${bbn(prem)} = ${(((1 - e) * payout - prem) / BB).toFixed(1)}bb. Always negative: that is the House's edge.` };
  }
  function insureTake() {
    const o = G && G.insOffer;
    if (!o || o.taken || G.over) return false;
    o.taken = true; TW.run.taken++; TW.stats.taken++;
    narrate(NARR.insured());
    render(); renderTower();
    return true;
  }
  // ---------- taunts (ragebait), each tied to a real event, each with its real math on tap ----------
  // Every bot gets a fixed taunt personality from its id (0.3-1.0 per taunt). The chance a taunt fires when its event
  // happens = personality x (0.2 + 0.16 x floor), x3 with Hecklers (or a chat vote), capped at 95%.
  // Example: personality 0.8 on the Casino floor (3): 0.8 x (0.2 + 0.48) = 54%.
  const RAGE_KEYS = ['slowroll', 'showOne', 'rabbit', 'nice', 'clap', 'minclick', 'ggez'];
  function rageOf(b) {
    if (!b._rage) { const r = E.makeRng(E.hash32('rage:' + b.id)); b._rage = {}; for (const k of RAGE_KEYS) b._rage[k] = 0.3 + 0.7 * r(); }
    return b._rage;
  }
  let RAGE_ALL = null; // tests: force every taunt chance to this
  function tauntChance(b, k) {
    if (RAGE_ALL != null) return RAGE_ALL;
    const run = TW.run, heck = (hasHeat('hecklers') ? 3 : 1) * (run && run.heckleUntil > run.hands ? 3 : 1);
    return clamp(rageOf(b)[k] * (0.2 + 0.16 * (run ? run.floor : 0)) * heck, 0, 0.95);
  }
  const TAUNT_LINES = {
    showOne: ['Want to see one?', 'Here, have a look.', 'Just one. For free.'],
    clap: ['*slow clap*', '*claps*', 'Bravo. Great fold.'],
    rabbit: ["Rabbit hunt: you would've hit.", 'Oof. Look what was coming.', "Shouldn't have folded, huh?"],
    nice: ['Nice hand.', 'Wow. Nice hand.', 'Unlucky. Nice hand though.'],
    minclick: ['Min-click.', 'Raise. The minimum.', 'Click.'],
    ggez: ['gg ez', 'gg. ez.', 'gg no re'],
    slowroll: ['Oh... was mine good?', 'Hmm. I guess I call.', 'Wait, is this good?'],
    seven2: ['SEVEN DEUCE?!', 'You played 7-2. And won. Unreal.', 'Seven-deuce. Disgusting.'],
  };
  const oneIn = p => p <= 0 ? 'never' : p >= 0.5 ? `${Math.round(p * 100)}% of the time` : `about 1 time in ${Math.max(2, Math.round(1 / p))}`;
  const handName = (hole, board) => { const c = E.categoryOf(E.evalHand(hole, board)); return E.CAT_NAMES[c].toLowerCase(); };
  function fireTaunt(p, k, why, data) {
    const b = botOf(p);
    if (!b || b.arch === 'shark' && k !== 'nice') return false;
    if (houseRng('taunt' + k + p)() >= tauntChance(b, k)) return false;
    const lines = TAUNT_LINES[k], line = lines[Math.floor(houseRng('tl' + k)() * lines.length)];
    G.taunts.push(Object.assign({ k, p, line, why }, data || {}));
    if (!G.talk || k === 'ggez') sayLine(p, line, why);
    return true;
  }
  // The events. Each check reads only what really happened this hand.
  function tauntEvents(contested, showdown) {
    const out = [], heroLost = contested[0] === 0, n = G.n;
    const heroFold = G.folded[0] && G.decisions.length && G.decisions[G.decisions.length - 1].kind === 'fold' ? G.decisions[G.decisions.length - 1] : null;
    const winner = G.result.winners.length === 1 ? G.result.winners[0] : -1;
    // the last bet or raise before you folded, and who made it
    let lastAgg = null;
    if (heroFold) { const myFold = G.acts.map(a => a.p === 0 && a.type === 'fold').lastIndexOf(true); for (let i = myFold - 1; i >= 0; i--) if (G.acts[i].type === 'raise' && G.acts[i].p > 0) { lastAgg = G.acts[i]; break; } }
    if (!showdown && winner > 0) {
      const str = strengthAt(winner, G.board.length), aggs = G.acts.filter(a => a.p === winner && a.type === 'raise'), last = aggs[aggs.length - 1];
      if (last && last.intent === 'bluff' && str < 0.5) {
        const nm = handName(G.hole[winner], G.board), cardLo = G.hole[winner].slice().sort((a, b) => (a >> 2) - (b >> 2))[0];
        if (heroFold && lastAgg && lastAgg.p === winner) out.push({ p: winner, k: 'clap', why: `It really was a bluff: ${botOf(winner).name} held ${G.hole[winner].map(E.cardStr).join(' ')} (${nm}), beating only ${pct(str)} of hands on this board. ` +
          `Your call needed ${pct(heroFold.po)} equity; the spot model gave you ${pct(heroFold.eq)} against its range, so ${heroFold.grade === 'good' ? 'folding was still the +EV play: it just picked a good moment' : heroFold.grade === 'bad' ? 'calling was better: the math said call' : 'it was close'}.`, card: cardLo });
        out.push({ p: winner, k: 'showOne', why: `It won without a showdown with a weak hand (${nm}, beats ${pct(str)} of hands here). The card it shows is real: ${E.cardStr(cardLo)}.`, card: cardLo });
      }
    }
    if (heroFold && G.board.length < 5 && winner > 0) {
      const need = 5 - G.board.length, rab = G.deck.slice(-need).reverse(), full = G.board.concat(rab);
      const before = E.categoryOf(E.evalHand(G.hole[0], G.board.length >= 3 ? G.board : full.slice(0, 3))), after = E.categoryOf(E.evalHand(G.hole[0], full));
      if (after >= 2 && after > before) out.push({ p: winner, k: 'rabbit', rabbit: rab, why: `The next cards really were ${rab.map(E.cardStr).join(' ')}: you'd have made ${E.CAT_NAMES[after].toLowerCase()}. ` +
        `But when you folded you had ${pct(heroFold.eq)} against its likely range and calling needed ${pct(heroFold.po)}. ${heroFold.eq < heroFold.po ? 'Folding was +EV: hindsight is not a strategy.' : 'Calling was the better price there.'}` });
    }
    if (showdown && live(0) && heroLost && winner > 0) {
      const hAct = G.acts.filter(a => a.p === 0 && a.type !== 'fold'), st = hAct.length ? hAct[hAct.length - 1].street : 0;
      const eqIn = G.allInEq != null ? G.allInEq : E.equityVsHands(G.hole[0], liveBots().map(q => G.hole[q]), G.board.slice(0, BOARD_AT[st]), iters(3000));
      G.eqIn = eqIn;
      if (eqIn >= 0.6) out.push({ p: winner, k: 'nice', eqIn, why: `You were ${pct(eqIn)} to win when the last money went in. It hit a ${pct(1 - eqIn)} shot: that happens ${oneIn(1 - eqIn)}. Same decision again = same profit.` });
    }
    if (G.minClick && G.minClick.length) { const m = G.minClick[0]; out.push({ p: m.p, k: 'minclick', why: `It raised the minimum (${fmt(m.by)} more). That gave you ${pct(m.po)} pot odds: a cheap price, and min-raises at this table come from its real rule (the raise is real, only the size is the taunt).` }); }
    if (G.slowroll != null && showdown && live(G.slowroll)) {
      const p = G.slowroll, str = strengthAt(p, 5), tell = botOf(p).sec && botOf(p).sec.tell;
      out.push({ p, k: 'slowroll', why: `It held ${handName(G.hole[p], G.board)} (beats ${pct(str)} of hands) and took its time anyway. ` +
        (G.slowTell ? 'This bot really does tank with strong hands: it is its tell (crackable).' : 'Slowroll Sunday: this one is a taunt, not its tell. It never counts as tank evidence.') });
    }
    if (G.stacks[0] === 0) {
      const top = [...Array(n).keys()].slice(1).sort((a, b) => contested[b] - contested[a])[0];
      if (top > 0 && contested[top] > 0) out.push({ p: top, k: 'ggez', why: `It took your last ${bbn(G.start[0])}bb${showdown && G.hole[top] ? ` with ${handName(G.hole[top], G.board)}` : ''}.${G.allInEq != null ? ` Your equity when it all went in: ${pct(G.allInEq)}.` : ''}` });
    }
    if (contested[0] > 0 && G.hole[0].length === 2 && is72(G.hole[0])) { const p = liveBots()[0] || 1; out.push({ p, k: 'seven2', why: 'You won with the worst starting hand in Hold\'em (7-2 offsuit wins about 35% heads-up against a random hand). It still counts.' }); }
    return out;
  }
  // seven-deuce: ranks 7 and 2 (card int >> 2: 0 = deuce ... 12 = ace, so 7 = 5), any suits
  const is72 = h => { const r = h.map(c => c >> 2).sort((a, b) => a - b); return h.length === 2 && r[0] === 0 && r[1] === 5; };
  // ---------- bot tilt: needles, stages, rage quits ----------
  // Stages read the bot's real tilt (mood.tilt, which already loosens its play in botEff): calm under 0.2, sweating
  // 0.2-0.45, red (talks in ALL CAPS) 0.45-0.7, wild 0.7-0.95 (plays measurably looser), rage quit at 0.95.
  const tiltStage = t => t >= 0.95 ? 'quit' : t >= 0.7 ? 'wild' : t >= 0.45 ? 'red' : t >= 0.2 ? 'sweat' : 'calm';
  const STAGE_WORD = { calm: '', sweat: 'Sweating', red: 'Steaming', wild: 'WILD', quit: 'RAGE QUIT' };
  // A needle adds tilt in proportion to the bot's hidden tiltiness: +0.04 + 0.16 x tiltiness (one needle per hand).
  // Example: a tiltiness-0.7 bot at 0.30 tilt: 0.30 + 0.04 + 0.112 = 0.452 -> "Steaming".
  const NEEDLES = {
    won: ['Thanks for the chips.', 'Ship it.', 'Is that all you had?'],
    folded: ['Scared?', 'Thought so.', 'Fold again. I dare you.'],
    lost: ['Lucky.', 'Enjoy it while it lasts.', 'You got there. Barely.'],
  };
  function needleTargets() {
    if (!inTower() || !G.over || !G.result || G.needled) return [];
    const won = G.result.winners.indexOf(0) >= 0, out = [];
    for (let p = 1; p < G.n; p++) {
      const b = botOf(p); if (!b || b.arch === 'shark' || !b.mood) continue;
      const lost = G.start[p] > G.stacks[p];
      if (won && lost) out.push({ p, kind: G.folded[p] ? 'folded' : 'won' });
    }
    if (!won) { const w = G.result.winners[0]; if (w > 0 && botOf(w).arch !== 'shark') out.push({ p: w, kind: 'lost' }); }
    return out.slice(0, 2);
  }
  function needle(p, i) {
    const b = botOf(p);
    if (!b || !b.mood || G.needled) return null;
    G.needled = true;
    const kind = (needleTargets().find(x => x.p === p) || { kind: 'won' }).kind, line = NEEDLES[kind][(i || 0) % 3];
    const before = b.mood.tilt || 0;
    b.mood.tilt = clamp(before + 0.04 + 0.16 * (b.tr.tilt || 0), 0, 1);
    L(`You: "${line}"`);
    feed.unshift({ name: 'You', line, why: `Needle: ${b.name}'s tilt ${pct(before)} -> ${pct(b.mood.tilt)} (+0.04 + 0.16 x its hidden tiltiness).`, t0: Date.now() });
    if (feed.length > 6) feed.length = 6;
    if (tiltStage(b.mood.tilt) === 'quit') G.quitNext = p;
    render(); renderTower();
    return { before, after: b.mood.tilt };
  }
  // ---------- your tilt: do you speed up and loosen after a big loss? ----------
  // Baseline: your last 40 hands before the loss: the share you played (VPIP) and your median seconds per decision.
  // After: the next 10 hands. Tilted: VPIP up 20+ points, or up 10+ points while deciding in under 60% of your usual
  // time. Composed: VPIP within 5 points of usual and no faster than 80% of your usual time ("Ice Veins": +10bb in the
  // tower). Example: usually 22% in 4.0s; after losing 60bb, 5 of the next 10 (50%) in 1.8s: +28 points -> tilted.
  // Ten hands is a small sample, so the tap-for-why also shows a two-proportion z (|z| under 1.645 = could be luck).
  function tiltVerdict(base, after) {
    const dv = after.vp - base.vp, fast = base.ms > 0 && after.ms > 0 ? after.ms / base.ms : 1;
    const z = E.twoPropZ(Math.round(after.vp * after.n), after.n, Math.round(base.vp * base.n), base.n);
    const state = dv >= 0.20 || (dv >= 0.10 && fast < 0.6) ? 'tilted' : dv <= 0.05 && fast >= 0.8 ? 'composed' : 'shaky';
    return { state, dv, fast, z };
  }
  const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  function validTilt(t) { return isObj(t) && Array.isArray(t.recent) && (t.watch === null || isObj(t.watch)) && typeof t.state === 'string' && Number.isFinite(t.blood); }
  function blankTilt() { return { recent: [], watch: null, state: 'calm', blood: 0, last: null }; }
  function tiltAfterHand() {
    if (!G || G.mode === 'tutor' || G.mode === 'daily') return;
    if (!validTilt(W.tilt)) W.tilt = blankTilt();
    const T0 = W.tilt, ms = median(G.heroMs || []), row = [G.vp[0] ? 1 : 0, ms || 0];
    const loss = (G.start[0] - G.stacks[0]) / BB, big = loss >= 30 || (inTower() && loss >= 20 && loss >= 0.3 * G.start[0] / BB);
    if (T0.blood > 0) T0.blood--;
    if (T0.watch) {
      T0.watch.after.push(row);
      if (T0.watch.after.length >= 10) {
        const a = T0.watch.after, base = T0.watch.base;
        const after = { vp: sum(a.map(x => x[0])) / a.length, ms: median(a.map(x => x[1]).filter(x => x > 0)), n: a.length };
        const v = tiltVerdict(base, after);
        T0.state = v.state; T0.last = { base, after, v, loss: T0.watch.loss };
        T0.watch = null;
        if (v.state === 'tilted') { T0.blood = 15; G.tiltMsg = 'tilted'; }
        if (v.state === 'composed' && inTower()) { TW.run.ice++; G.iceVeins = true; }
      }
    } else if (big && T0.recent.length >= 10) {
      const r = T0.recent.slice(-40);
      T0.watch = { base: { vp: sum(r.map(x => x[0])) / r.length, ms: median(r.map(x => x[1]).filter(x => x > 0)), n: r.length }, after: [], loss };
      T0.state = 'watch';
    }
    T0.recent.push(row); if (T0.recent.length > 60) T0.recent.splice(0, T0.recent.length - 60);
  }
  function tiltWhy() {
    const t = W.tilt;
    if (!validTilt(t)) return 'Nothing measured yet.';
    if (t.watch) return `Watching: you lost ${Math.round(t.watch.loss)}bb. Usually you play ${pct(t.watch.base.vp)} of hands${t.watch.base.ms ? ` in ${(t.watch.base.ms / 1000).toFixed(1)}s` : ''}. ${t.watch.after.length} of the next 10 hands so far.`;
    if (!t.last) return 'Calm. After a big loss (30bb+), the next 10 hands are compared with your last 40.';
    const L0 = t.last;
    return `After losing ${Math.round(L0.loss)}bb: VPIP ${pct(L0.base.vp)} -> ${pct(L0.after.vp)} (${L0.v.dv >= 0 ? '+' : ''}${Math.round(L0.v.dv * 100)} points, z = ${L0.v.z.toFixed(2)}${Math.abs(L0.v.z) < 1.645 ? ', could be luck' : ''})` +
      (L0.base.ms && L0.after.ms ? `, decisions ${(L0.base.ms / 1000).toFixed(1)}s -> ${(L0.after.ms / 1000).toFixed(1)}s` : '') + `. Verdict: ${L0.v.state}.` +
      (L0.v.state === 'tilted' ? ' The bots smell blood: for 15 hands they value-bet you thinner and bluff you less (a loose caller pays off).' : L0.v.state === 'composed' ? ' Ice Veins.' : '');
  }
  // the bots smell blood: vs a tilted player (looser), thinner value bets and fewer bluffs, for 15 hands
  function bloodAdjust(e) { if (W.tilt && W.tilt.blood > 0 && G && G.mode !== 'daily' && G.mode !== 'tutor') { e.vbHero = (e.vbHero || 0) - 0.05; e.bluffHero = (e.bluffHero || 1) * 0.8; } }
  // ---------- the dealer narrator: deadpan, real events only ----------
  const NARR = {
    fall: (bb, nm) => pick(['Gravity: undefeated.', `Down ${bb}bb. ${nm} says thanks.`, 'That was a staircase, not an elevator.', 'And down we go.']),
    near: () => pick(['Second best pays nothing here.', 'Close. Close is not a hand rank.', 'So near. So broke.']),
    record: bb => pick([`New personal best: ${bb}bb. Frame it.`, `${bb}bb. Highest you've ever been. Don't look down.`]),
    up: f => pick([`Welcome to the ${f}. The bots here read.`, `${f}. The air is thinner up here.`]),
    down: f => pick([`Back to the ${f}. Mind the step.`, `The ${f} again. Familiar faces.`]),
    insured: () => pick(['Insurance bought. The House thanks you for your donation.', 'Insured. The House loves a nervous customer.']),
    declined: () => pick(['Sucker bet declined. The House sulks.', 'No thanks to the House. Correct.']),
    bust: () => pick(['Stack: zero. Height: basement.', 'Run over. The stairs are still there.']),
    summit: () => 'Penthouse. The Shark looks up from his drink.',
    ckpt: bb => `Checkpoint. Back on your feet at ${bb}bb.`,
  };
  const pick = a => a[Math.floor(houseRng('narr' + a.length)() * a.length)];
  function narrate(line) {
    if (!TW.run) return;
    TW.run.narr = line; if (G) G.narr = line;
    if (TW.voice && typeof window !== 'undefined' && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') {
      try { const u = new SpeechSynthesisUtterance(line); u.rate = 0.95; u.pitch = 0.8; window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); } catch (e) { /* no voice: text only */ }
    }
  }
  // ---------- the bots' group chat (between hands, from real data) ----------
  function chatAfterHand(contested) {
    if (TW.muted) return;
    const r = houseRng('chat'), msgs = [], names = liveNames();
    const potBB = Math.round(sum(G.won) / BB);
    const big = [...Array(G.n).keys()].filter(p => p > 0 && contested[p] >= 40 * BB)[0];
    if (big != null) msgs.push({ who: nameOf(big), text: `${potBB}bb pot. Just saying.`, why: `Real: ${nameOf(big)} won ${bbn(contested[big])}bb this hand.` });
    const mt = mirrorTop()[0];
    if (mt) msgs.push({ who: mt.name, text: `${mt.text}. ${pct(mt.conf)} sure.`, why: `${mt.name}'s real belief about you: ${pct(mt.est)} vs a typical ${pct(mt.prior)}, ${pct(mt.conf)} sure. So it ${mt.does}.` });
    for (let p = 1; p < G.n; p++) { const b = botOf(p); if (b && b.mood && tiltStage(b.mood.tilt || 0) !== 'calm' && b.arch !== 'shark') { const o = names.find(x => x !== b.name); if (o) msgs.push({ who: o, text: `${b.name} is ${STAGE_WORD[tiltStage(b.mood.tilt)].toLowerCase()}. Look at them.`, why: `${b.name}'s real tilt is ${pct(b.mood.tilt)}.` }); break; } }
    if (W.tilt && W.tilt.state === 'tilted' && W.tilt.blood > 0) msgs.push({ who: names[0], text: 'They are tilting. Bet everything.', why: tiltWhy() });
    for (let p = 1; p < G.n; p++) { const rl = rivalryLine(G.ids[p]); if (rl) { msgs.push({ who: nameOf(p), text: rl, why: 'From the rivalry book: real chips between you.' }); break; } }
    if (!msgs.length || r() > 0.45) return;
    const k = 1 + Math.floor(r() * Math.min(3, msgs.length));
    for (const m of E.shuffle(msgs, r).slice(0, k)) TW.chat.push(Object.assign({ t: Date.now(), hand: TW.run.hands }, m));
    if (TW.chat.length > 60) TW.chat.splice(0, TW.chat.length - 60);
  }
  const liveNames = () => G.ids.slice(1).map(id => (botById(id) || {}).name).filter(Boolean);
  // ---------- after every tower hand ----------
  function towerAfterHand(contested, showdown) {
    const run = TW.run;
    if (!run || run.done) return;
    G.taunts = G.taunts || [];
    const now = Date.now(); run.ms += Math.min(60000, Math.max(0, now - (run.tick || now))); run.tick = now;
    run.hands++;
    const startBB = G.start[0] / BB, handBB = G.stacks[0] / BB; // the hand's own result, before side bets and bonuses
    let endBB = G.stacks[0] / BB;
    // insurance and the Gut Check settle with the hand
    const ins = G.insOffer;
    if (ins && ins.taken) { const lost = contested[0] === 0; G.stacks[0] += (lost ? ins.payout : 0) - Math.min(ins.prem, G.stacks[0] + (lost ? ins.payout : 0)); G.insMsg = lost ? `Insurance paid ${fmt(ins.payout)}.` : `Insurance cost ${fmt(ins.prem)}.`; }
    else if (ins) { run.declined++; TW.stats.declined++; }
    if (run.gut) { const flop = G.board.length >= 3 ? G.board.slice(0, 3) : G.board.concat(G.deck.slice(-(3 - G.board.length)).reverse()).slice(0, 3);
      const hit = flop.some(c => (c >> 2) >= 11); if (hit) G.stacks[0] += Math.round(2.4 * run.gut.stake); G.gutMsg = `Gut Check: ${flop.map(E.cardStr).join(' ')}: ${hit ? 'ace or king, you win' : 'no ace or king, the House wins'}.`; run.gut = null; }
    if (run.jackpot > run.hands && showdown && live(0) && contested[0] === 0 && E.categoryOf(G.result.scores[0]) >= 7) { G.stacks[0] += 200 * BB; G.jackpotMsg = 'Bad-beat jackpot! +200bb.'; run.jackpot = 0; }

    // bots that busted wear a clown nose until they win a pot
    for (let p = 1; p < G.n; p++) { const b = botOf(p); if (!b) continue; if (G.stacks[p] === 0) b.clown = true; else if (contested[p] > 0) b.clown = false; }
    // inner thoughts: each bot at the showdown, from its real last decision
    if (showdown) G.thoughts = liveBots().map(p => G.thought && G.thought[p] ? Object.assign({ name: nameOf(p) }, G.thought[p]) : null).filter(Boolean);
    // dares
    const dare = k => run.bounties.find(x => x.k === k && !x.done);
    const pay = x => { x.done = true; G.stacks[0] += DARES[x.k].pay * BB; G.dareMsg = `Dare done: ${DARES[x.k].t}. +${DARES[x.k].pay}bb.`; };
    if (contested[0] > 0 && is72(G.hole[0])) { if (dare('win72')) pay(dare('win72')); if (run.cursed) { run.cursed = false; G.curseMsg = 'Curse lifted: 7-2 won a pot. The Casino ceiling is gone.'; } }
    { const x = dare('bluffShark'); if (x) for (let p = 1; p < G.n; p++) if (botOf(p).arch === 'shark' && G.folded[p] && contested[0] > 0 && E.categoryOf(E.evalHand(G.hole[p], G.board.length >= 3 ? G.board : [])) >= 1 && G.acts.some(a => a.p === 0 && a.type === 'raise')) pay(x); }
    { const x = dare('survive5'); if (x) { if (startBB < 5 && G.stacks[0] > 0) { x.prog++; if (x.prog >= DARES.survive5.need) pay(x); } else x.prog = 0; } }
    { const x = dare('crack2'); if (x) { x.prog = run.cracked; if (x.prog >= 2) pay(x); } }
    { const x = dare('decline5'); if (x) { x.prog = run.declined; if (x.prog >= 5) pay(x); } }
    // Ice Veins (from the tilt detector)
    if (G.iceVeins) { G.stacks[0] += 10 * BB; G.iceMsg = 'Ice Veins: you lost big and kept your game. +10bb.'; }
    endBB = G.stacks[0] / BB;
    // taunts (at most one shown, plus gg ez), after the bonuses: a dare that saves your last chips means no "gg ez"
    let fired = false;
    for (const ev of tauntEvents(contested, showdown)) {
      if (fired && ev.k !== 'ggez') continue;
      if (fireTaunt(ev.p, ev.k, ev.why, ev)) { if (ev.k === 'showOne' || ev.k === 'clap') G.showOne = { p: ev.p, card: ev.card }; if (ev.k !== 'ggez') fired = true; }
    }
    // falls: losing 30%+ of your stack (and 20bb+) in one hand
    const loss = startBB - handBB;
    if (loss >= 20 && loss >= 0.3 * startBB) {
      const w = [...Array(G.n).keys()].slice(1).sort((a, b) => contested[b] - contested[a])[0];
      const fall = { hid: G.hid, hand: run.hands, from: Math.round(startBB), to: Math.round(endBB), loss: Math.round(loss * 2) / 2, bot: w > 0 ? nameOf(w) : '?', id: w > 0 ? G.ids[w] : null, arch: w > 0 ? botOf(w).arch : null };
      run.falls.push(fall); if (run.falls.length > 40) run.falls.shift();
      if (!run.worst || loss > run.worst.loss) { run.worst = Object.assign({ street: G.street, cards: G.hole[0].map(E.cardStr).join(' '), board: G.board.map(E.cardStr).join(' '), sk: worstSkill() }, fall); run.worstReplay = buildReplay(); }
      G.fell = fall;
      narrate(NARR.fall(fall.loss, fall.bot));
    } else if (showdown && live(0) && contested[0] === 0 && G.result.winners.length === 1 && E.categoryOf(G.result.scores[0]) >= 2) narrate(NARR.near());
    // benchmarks can pin a floor: the stack goes back to the floor's height every hand and nothing ends the run
    if (TW.lock != null) { G.towerMove = null; G.stacks[0] = FLOORS[TW.lock].at * BB; run.stack = G.stacks[0]; return; }
    // height, records, floors, bust
    const cap = capFor(run);
    if (endBB > run.peak && Math.min(endBB, cap) > run.peak) {
      const oldBest = TW.best.peak;
      run.peak = Math.min(endBB, cap);
      if (run.peak > oldBest && oldBest > 0 && !run.recordSaid) { run.recordSaid = true; narrate(NARR.record(Math.round(run.peak))); }
    }
    if (endBB >= TOWER_GOAL && !run.summit) { run.summit = true; TW.stats.summits++; narrate(NARR.summit()); }
    let f = floorAt(endBB);
    if (run.cursed && f > 3) f = 3;
    for (const k of Object.keys(CHECKPOINTS)) if (f >= +k) run.ckpt[k] = true;
    if (G.stacks[0] === 0) {
      const k = hasHeat('glass') ? null : Object.keys(CHECKPOINTS).filter(x => run.ckpt[x] && !run.used[x]).sort((a, b) => b - a)[0];
      if (k) { run.used[k] = true; G.stacks[0] = CHECKPOINTS[k] * BB; G.ckptMsg = NARR.ckpt(CHECKPOINTS[k]); narrate(G.ckptMsg); f = floorAt(CHECKPOINTS[k]); }
      else towerBust();
    }
    if (!run.done && f !== run.floor) G.towerMove = f;
    if (G.quitNext != null && !run.done) towerRageQuit(G.quitNext);
    for (let p = 1; p < G.n; p++) { const b = botOf(p); if (b && b.mood && b.arch !== 'shark' && tiltStage(b.mood.tilt || 0) === 'quit' && G.quitNext == null && !run.done) towerRageQuit(p); }
    // the House drops by every 8-15 hands
    if (!run.done && run.hands >= run.nextHouse) { G.house = houseOffer(); run.nextHouse = run.hands + 8 + Math.floor(8 * houseRng('next')()); }
    if (run.houseNow && !run.done) { G.house = houseOffer(); run.houseNow = false; }
    chatAfterHand(contested);
    run.stack = G.stacks[0];
    towerSave();
  }
  // the Film Room skill behind your worst fall: the street and kind of your last decision in that hand
  function worstSkill() {
    const d = G.decisions[G.decisions.length - 1];
    if (!d) return 'pre_face';
    return skillOf(d.street, d.call > 0 ? 1 : 0, d.street === 0 && d.call > 0 ? 1 : 0);
  }
  function towerRageQuit(p) {
    const run = TW.run, b = botOf(p);
    if (!b || b.arch === 'shark') return;
    G.quitNext = null;
    G.chairFlip = { p, name: b.name };
    const seat = G.seats[p];
    const copy = JSON.parse(JSON.stringify(b));
    run.quit.push({ bot: copy, back: run.hands + 20 + Math.floor(20 * houseRng('quit')()), floor: run.floor });
    G.quitSeat = seat;
    TW.chat.push({ t: Date.now(), hand: run.hands, who: 'Dealer', text: `${b.name} flipped the chair and left. They'll be back.`, why: `${b.name}'s tilt hit ${pct(b.mood.tilt || 1)}: a rage quit. Nemesis memory: they return to this floor in 20-40 hands, calmer.` });
    narrate(`${b.name} has left the building. Chair: flipped.`);
  }
  function towerBust() {
    const run = TW.run;
    run.done = true; run.stack = 0;
    const score = towerScore(run.peak, run.heat);
    TW.stats.busts++;
    const worstBot = run.worst && run.worst.id ? botById(run.worst.id) : null;
    run.cause = run.worst ? Object.assign({}, run.worst, { tendency: tendencyOf(worstBot) }) : null;
    const summary = { at: Date.now(), peak: Math.round(run.peak), score, heat: run.heat.slice(), hands: run.hands, falls: run.falls.length, ms: run.ms, seed: run.seed, challenge: run.challenge };
    TW.runs.unshift(summary); if (TW.runs.length > 20) TW.runs.length = 20;
    if (score > TW.best.score) TW.best = { peak: Math.round(run.peak), score, heat: run.heat.slice(), at: Date.now() };
    G.tomb = true;
    narrate(NARR.bust());
  }
  // the worst bot's real tendency: one of its true secrets with its true rate (the hidden ledger), now that the run is over
  function tendencyOf(b) {
    if (!b || !b.sec) return b && b.arch === 'shark' ? 'The Shark has no leak: balanced, nothing to exploit.' : '';
    const t = b.sec.claims.filter(c => c.t && !CLAIMS[c.k].ch)[0] || b.sec.claims.find(c => c.t);
    return t ? `${b.name} really ${CLAIMS[t.k].t.charAt(0).toLowerCase() + CLAIMS[t.k].t.slice(1)}: its true rate ${pct(trueRate(b, t.k))} (line ${pct(CLAIMS[t.k].thr)}).` : '';
  }
  const ROASTS = [
    [r => r.falls.length >= 5, 'Fell more times than a toddler on ice.'],
    [r => r.taken >= 3, 'Bought every sucker bet the House had. The House sends its love.'],
    [r => r.peak < 150, 'Peaked in the Basement. The Basement noticed.'],
    [r => r.peak >= 2500, 'Saw the Casino. Touched nothing. Lost everything.'],
    [r => r.hands < 30, 'Speedran the bust. Personal best, kind of.'],
    [() => true, 'Climbed. Fell. Blamed the deck. The deck is fine.'],
  ];
  const roastFor = run => ROASTS.find(x => x[0](run))[1];
  function restartRun() {
    if (!towerSnap) return enterTower({ fresh: true });
    const heat = TW.run ? TW.run.heat : TW.heat;
    TW.run = newRun(heat); TW.stats.runs++;
    E.setSeed(TW.run.seed);
    W.stacks.you = TW.run.stack;
    G = null; coach = null; bub = null;
    towerFloor(0, true);
    towerSave();
    if (doc) { const t = $('tomb'); if (t) t.className = ''; renderTower(); }
    newHand();
  }
  // ---------- replays and reels ----------
  // A compact copy of a hand for the reel maker: who did what on each street, and the bot's cards with its real intent.
  function buildReplay() {
    if (!G || !G.acts) return null;
    const agg = G.acts.filter(a => a.p > 0 && a.type === 'raise'), last = agg[agg.length - 1];
    const vp = last ? last.p : (liveBots()[0] || 1);
    const steps = G.acts.map(a => ({ st: a.street, who: nameOf(a.p), me: a.p === 0, text: a.type === 'fold' ? 'folds' : a.type === 'raise' ? 'bets' : 'calls' }));
    const str = strengthAt(vp, G.board.length);
    return { names: G.ids.map((id, p) => nameOf(p)), hero: G.hole[0].slice(), vName: nameOf(vp), villain: G.hole[vp].slice(), board: G.board.slice(), steps,
      bluff: last ? last.intent === 'bluff' && str < 0.5 : false, vStr: str, vHand: handName(G.hole[vp], G.board.length >= 3 ? G.board : []), delta: (G.stacks[0] - G.start[0]) / BB, pot: Math.round(sum(G.won) / BB) };
  }
  // Draws frame t (seconds) of a reel on a 1080x1920 canvas: the felt, your cards, the board street by street, the action
  // feed, then a freeze on "BLUFF OR NOT?" and the reveal. Small TELLS watermark on every frame.
  const REEL = { w: 1080, h: 1920, step: 0.8, freeze: 2.2, tail: 2.5 };
  const reelLen = rp => rp.steps.length * REEL.step + REEL.freeze + REEL.tail;
  function drawReel(ctx, rp, t, kind) {
    const W0 = REEL.w, H0 = REEL.h;
    ctx.fillStyle = '#00274C'; ctx.fillRect(0, 0, W0, H0);
    ctx.fillStyle = '#0d5e3a'; ctx.beginPath(); ctx.ellipse(W0 / 2, H0 * 0.47, W0 * 0.46, H0 * 0.27, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FFCB05'; ctx.lineWidth = 10; ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillStyle = '#FFCB05'; ctx.font = 'bold 84px Georgia, serif';
    ctx.fillText(kind === 'fall' ? 'WATCH ME FALL' : 'BLUFF OR NOT?', W0 / 2, 170);
    const nAct = Math.min(rp.steps.length, Math.floor(t / REEL.step) + 1), shownSteps = rp.steps.slice(0, nAct);
    const st = shownSteps.length ? shownSteps[shownSteps.length - 1].st : 0, boardN = Math.min(rp.board.length, BOARD_AT[st] || 0);
    const card = (c, x, y, up) => {
      ctx.fillStyle = up ? '#f7f3e8' : '#1c3a5e'; ctx.fillRect(x, y, 130, 180); ctx.strokeStyle = '#FFCB05'; ctx.lineWidth = 4; ctx.strokeRect(x, y, 130, 180);
      if (!up) return;
      const s = E.cardStr(c); ctx.fillStyle = /[♥♦]/.test(s) ? '#b3261e' : '#111'; ctx.font = 'bold 64px Georgia, serif'; ctx.fillText(s, x + 65, y + 110);
    };
    const reveal = t >= rp.steps.length * REEL.step + REEL.freeze;
    rp.villain.slice(0, 2).forEach((c, i) => card(c, W0 / 2 - 140 + i * 150, 420, reveal));
    rp.board.slice(0, Math.max(boardN, reveal ? rp.board.length : 0)).forEach((c, i) => card(c, W0 / 2 - 345 + i * 140, 800, true));
    rp.hero.slice(0, 2).forEach((c, i) => card(c, W0 / 2 - 140 + i * 150, 1170, true));
    ctx.font = '44px Bahnschrift, Arial, sans-serif'; ctx.fillStyle = '#f3eedf';
    ctx.fillText(rp.vName, W0 / 2, 400); ctx.fillText('You', W0 / 2, 1400);
    ctx.font = '40px Bahnschrift, Arial, sans-serif';
    shownSteps.slice(-5).forEach((s, i) => { ctx.fillStyle = s.me ? '#FFCB05' : '#f3eedf'; ctx.fillText(`${STREETS[s.st]}: ${s.who} ${s.text}`, W0 / 2, 1500 + i * 56); });
    if (!reveal && t >= rp.steps.length * REEL.step) { ctx.fillStyle = 'rgba(0,39,76,0.82)'; ctx.fillRect(0, 760, W0, 260); ctx.fillStyle = '#FFCB05'; ctx.font = 'bold 110px Georgia, serif'; ctx.fillText('BLUFF OR NOT? 👇', W0 / 2, 930); }
    if (reveal) {
      ctx.fillStyle = 'rgba(0,39,76,0.85)'; ctx.fillRect(0, 1010, W0, 140);
      ctx.fillStyle = rp.bluff ? '#FFCB05' : '#f3eedf'; ctx.font = 'bold 72px Georgia, serif';
      ctx.fillText(kind === 'fall' ? `-${Math.round(-rp.delta)}bb` : rp.bluff ? `BLUFF (${rp.vHand})` : `NOT A BLUFF (${rp.vHand})`, W0 / 2, 1105);
    }
    ctx.globalAlpha = 0.55; ctx.fillStyle = '#FFCB05'; ctx.font = 'bold 40px Georgia, serif'; ctx.textAlign = 'right'; ctx.fillText('TELLS', W0 - 40, H0 - 40); ctx.globalAlpha = 1; ctx.textAlign = 'center';
  }
  function reelCanvas() { const c = doc.createElement('canvas'); c.width = REEL.w; c.height = REEL.h; return c; }
  function download(href, name) { const a = doc.createElement('a'); a.href = href; a.download = name; doc.body.appendChild(a); a.click(); a.remove(); }
  // Record a reel as a webm video (canvas.captureStream + MediaRecorder); without them, save the reveal frame as a PNG.
  function makeReel(kind, done) {
    const rp = kind === 'fall' ? TW.run && TW.run.worstReplay : LAST_REPLAY;
    if (!rp) { toast(kind === 'fall' ? 'No fall this run yet. Lucky you.' : 'Play a hand with a bet in it first.', 2500); return false; }
    const c = reelCanvas(), ctx = c.getContext('2d'), len = reelLen(rp);
    const png = () => { drawReel(ctx, rp, len, kind); download(c.toDataURL('image/png'), `tells-${kind}.png`); if (done) done('png'); };
    if (!c.captureStream || typeof MediaRecorder === 'undefined') return png(), true;
    let rec; try { rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' }); } catch (e) { return png(), true; }
    const parts = []; rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = () => { download(URL.createObjectURL(new Blob(parts, { type: 'video/webm' })), `tells-${kind}.webm`); if (done) done('webm'); };
    rec.start(); const t0 = Date.now();
    const tick = () => { const t = (Date.now() - t0) / 1000; drawReel(ctx, rp, t, kind); if (t < len) setTimeout(tick, 33); else rec.stop(); };
    tick(); toast('Recording your reel...', 2000);
    return true;
  }
  // The roast card: a PNG of your real tower numbers.
  function roastCard() {
    const run = TW.run; if (!run) return null;
    const c = doc.createElement('canvas'); c.width = 1080; c.height = 1350;
    const x = c.getContext('2d');
    x.fillStyle = '#00274C'; x.fillRect(0, 0, 1080, 1350); x.strokeStyle = '#FFCB05'; x.lineWidth = 12; x.strokeRect(30, 30, 1020, 1290);
    x.textAlign = 'center'; x.fillStyle = '#FFCB05'; x.font = 'bold 90px Georgia, serif'; x.fillText(run.done ? 'R.I.P.' : 'TILT TOWER', 540, 190);
    x.fillStyle = '#f3eedf'; x.font = '50px Bahnschrift, Arial, sans-serif';
    const rows = [`Peak: ${Math.round(run.peak)}bb (${FLOORS[floorAt(run.peak)].name})`, `Score: ${towerScore(run.peak, run.heat)} (heat x${heatMult(run.heat).toFixed(2)})`,
      `Hands: ${run.hands}   Falls: ${run.falls.length}`, `Sucker bets: ${run.taken} taken, ${run.declined} declined`,
      run.worst ? `Worst fall: -${run.worst.loss}bb to ${run.worst.bot}` : 'No falls (yet)'];
    rows.forEach((r, i) => x.fillText(r, 540, 360 + i * 100));
    x.fillStyle = '#FFCB05'; x.font = 'italic 54px Georgia, serif'; wrapText(x, roastFor(run), 540, 960, 900, 66);
    x.globalAlpha = 0.6; x.font = 'bold 44px Georgia, serif'; x.textAlign = 'right'; x.fillText('TELLS', 1020, 1300); x.globalAlpha = 1;
    return c;
  }
  function wrapText(x, text, cx, y, maxW, lh) {
    const words = text.split(' '); let line = '';
    for (const w of words) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > maxW && line) { x.fillText(line, cx, y); y += lh; line = w; } else line = t; }
    if (line) x.fillText(line, cx, y);
  }
  let LAST_REPLAY = null;
  // ---------- the Rigged-o-meter: luck has numbers ----------
  // After a bad beat (you were 60%+ and lost): "You were 82%. That loses about 1 time in 5." Tap for this session's
  // luck z over every all-in (E.luckZ) and a chi-square test of every card dealt this session (E.chiSq, 51 df).
  function riggedHTML() {
    const S0 = SESSION, rows = S0 && S0.allins ? S0.allins : [], cards = S0 && S0.cards ? S0.cards : null;
    const z = E.luckZ(rows), n = cards ? sum(cards) : 0, chi = cards && n ? E.chiSq(cards) : 0, p = n ? E.chiSqP(chi, 51) : 1;
    return `<p><b>All-ins this session:</b> ${rows.length}. You won ${sum(rows.map(r => r[1]))}; expected ${sum(rows.map(r => r[0])).toFixed(1)}. ` +
      `Luck z = ${z.toFixed(2)} ${Math.abs(z) < 2 ? '(ordinary luck)' : '(unusual, but it happens: 1 player in 20 sees |z| > 2)'}.</p>` +
      `<p><b>The shuffle:</b> ${n} cards dealt this session. Chi-square ${chi.toFixed(1)} on 51 degrees of freedom, p = ${p.toFixed(3)} ${p > 0.01 ? '(consistent with a fair deck)' : '(odd: send feedback)'}. ` +
      'Every hand is a seeded Fisher-Yates shuffle (mulberry32); mutators never touch it.</p>';
  }
  function sessionCards() {
    if (!SESSION) return;
    if (!SESSION.cards) SESSION.cards = Array(52).fill(0);
    if (!SESSION.allins) SESSION.allins = [];
    for (let p = 0; p < G.n; p++) for (const c of G.hole[p]) SESSION.cards[c]++;
    for (const c of G.board) SESSION.cards[c]++;
    if (G.allInEq != null && live(0) && G.result) SESSION.allins.push([G.allInEq, G.result.winners.indexOf(0) >= 0 ? 1 : 0]);
  }
  // ---------- challenge codes (seed + heat + result + checksum), like clone codes ----------
  // Layout (bytes): version 1, seed (4), heat bits (1), peak bb (3), hands (2), seconds (3), then a 16-bit FNV checksum of
  // all that. A typo or an edited number breaks the checksum. (Not cryptography: a determined cheat could recompute it.)
  function encodeChallenge(o) {
    const bytes = [1], u = (v, k) => { for (let i = k - 1; i >= 0; i--) bytes.push((v >>> (8 * i)) & 255); };
    u(o.seed >>> 0, 4); u(HEAT_KEYS.reduce((m, k, i) => m | ((o.heat || []).indexOf(k) >= 0 ? 1 << i : 0), 0), 1);
    u(Math.min(16777215, Math.round(o.peak || 0)), 3); u(Math.min(65535, o.hands || 0), 2); u(Math.min(16777215, Math.round((o.ms || 0) / 1000)), 3);
    const h = E.hash32(bytes.join(',')) & 0xffff; bytes.push(h >> 8, h & 255);
    return 'TT-' + b64enc(bytes);
  }
  function decodeChallenge(code) {
    const s = String(code || '').trim().replace(/^TT-/, '');
    let b; try { b = b64dec(s); } catch (e) { return { ok: false, why: "That isn't a challenge code." }; }
    if (!b || b.length !== 16 || b[0] !== 1) return { ok: false, why: "That isn't a challenge code." };
    const body = b.slice(0, 14), h = E.hash32(body.join(',')) & 0xffff;
    if (((b[14] << 8) | b[15]) !== h) return { ok: false, why: 'A character is off (the checksum does not match). Ask for the code again.' };
    const g = (i, k) => { let v = 0; for (let j = 0; j < k; j++) v = v * 256 + b[i + j]; return v; };
    const bits = b[5];
    return { ok: true, seed: g(1, 4), heat: HEAT_KEYS.filter((k, i) => bits & (1 << i)), peak: g(6, 3), hands: g(9, 2), ms: g(11, 3) * 1000 };
  }
  function challengeCode() {
    const r = TW.run || {}; return encodeChallenge({ seed: r.seed || 1, heat: r.heat || [], peak: r.peak || 0, hands: r.hands || 0, ms: r.ms || 0 });
  }
  function beatMyBotCard() {
    let clone = ''; try { clone = encodeClone(myClone()); } catch (e) { clone = ''; }
    return `Beat my bot: ${clone || '(play more hands for a clone)'} · My Tilt Tower best: ${TW.best.score} (peak ${TW.best.peak}bb${TW.best.heat.length ? ', heat ' + TW.best.heat.map(k => HEAT[k].t).join(' + ') : ''}). TELLS`;
  }
  // ---------- Twitch chat curses (read-only, anonymous) ----------
  // Parses one IRC line from Twitch chat. Returns {ping} for a keep-alive, {user, channel, text} for a chat message,
  // or null. Example: ":kappa123!kappa123@kappa123.tmi.twitch.tv PRIVMSG #tells :!heckle" -> user kappa123, text "!heckle".
  function parseIRC(line) {
    line = String(line || '').replace(/\r?\n$/, '');
    if (/^PING/.test(line)) return { ping: line.replace(/^PING/, 'PONG') };
    const m = line.match(/^(?:@\S+ )?:([^!\s]+)![^ ]+ PRIVMSG #(\S+) :(.*)$/);
    return m ? { user: m[1].toLowerCase(), channel: m[2].toLowerCase(), text: m[3] } : null;
  }
  // Votes: a command fires when `votes` different viewers type it within 30 seconds, then rests for `cooldown` seconds.
  // Example: votes 3, cooldown 60: alice, bob, cara type !heckle within 30s -> it fires; nobody can fire it for 60s.
  const CURSES = { slowroll: 'Next river call with a monster gets slowrolled', heckle: 'Taunts x3 for 5 hands', insurance: 'Next all-in gets an insurance offer', house: 'The House visits next hand' };
  function voteTally(state, user, text, now, cfg) {
    const m = String(text).trim().toLowerCase().match(/^!(slowroll|heckle|insurance|house)\b/);
    if (!m || !cfg.on[m[1]]) return null;
    const k = m[1], v = state[k] || (state[k] = { users: {}, rest: 0 });
    if (now < v.rest) return null;
    for (const u of Object.keys(v.users)) if (now - v.users[u] > 30000) delete v.users[u];
    v.users[user] = now;
    if (Object.keys(v.users).length < cfg.votes) return null;
    v.users = {}; v.rest = now + cfg.cooldown * 1000;
    return k;
  }
  let TWITCH = null;
  const VOTES = {};
  function applyCurse(k) {
    const run = TW.run; if (!run) return;
    if (k === 'heckle') run.heckleUntil = run.hands + 5;
    if (k === 'slowroll') run.forceSlow = true;
    if (k === 'insurance') run.forceIns = true;
    if (k === 'house') run.houseNow = true;
    TW.chat.push({ t: Date.now(), hand: run.hands, who: 'Twitch chat', text: `Curse: ${CURSES[k]}.`, why: 'Your viewers voted for it.' });
    if (doc) renderTower();
  }
  function connectTwitch(channel) {
    channel = String(channel || '').trim().toLowerCase().replace(/^#/, '');
    if (!/^[a-z0-9_]{3,25}$/.test(channel)) return { ok: false, why: 'Twitch channel names are 3-25 letters, digits or _.' };
    if (typeof WebSocket === 'undefined') return { ok: false, why: 'This browser has no WebSocket.' };
    try { if (TWITCH) TWITCH.close(); } catch (e) { /* already closed */ }
    TW.twitch.channel = channel; towerSave();
    let ws; try { ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443'); } catch (e) { return { ok: false, why: 'Could not open a connection: ' + e.message }; }
    TWITCH = ws; TWITCH.state = 'connecting';
    ws.onopen = () => { ws.send('PASS SCHMOOPIIE'); ws.send('NICK justinfan' + (10000 + Math.floor(Math.random() * 80000))); ws.send('JOIN #' + channel); ws.state = 'connected'; renderTower(); };
    ws.onmessage = ev => String(ev.data).split('\n').forEach(l => {
      const m = parseIRC(l); if (!m) return;
      if (m.ping) { ws.send(m.ping); return; }
      const k = voteTally(VOTES, m.user, m.text, Date.now(), TW.twitch); if (k) applyCurse(k);
    });
    ws.onerror = () => { ws.state = 'error'; renderTower(); };
    ws.onclose = () => { if (ws.state !== 'error') ws.state = 'closed'; renderTower(); };
    return { ok: true };
  }
  // ---------- the tower's screens ----------
  function showTowerStart(on) {
    const el = doc && $('towerStart'); if (!el) return;
    el.className = on ? 'open' : '';
    if (on) el.innerHTML = towerStartHTML();
  }
  function towerStartHTML() {
    const t = TW, live0 = t.run && !t.run.done;
    const heat = HEAT_KEYS.map(k => `<label class="heat${t.heat.indexOf(k) >= 0 ? ' on' : ''}"><input type="checkbox" data-heat="${k}"${t.heat.indexOf(k) >= 0 ? ' checked' : ''}><b>${HEAT[k].t}</b><span class="mult">x${HEAT[k].mult}</span><small>${HEAT[k].say}</small></label>`).join('');
    const runs = t.runs.slice(0, 5).map(r => `<li><b>${r.score}</b> · peak ${r.peak}bb · ${r.hands} hands${r.heat.length ? ' · ' + r.heat.map(k => HEAT[k].t).join(', ') : ''}</li>`).join('');
    return `<div class="tsbox placard"><button class="xbtn" data-tw="close" aria-label="Close">×</button><span class="ptag">Ragebait mode</span><h2>Tilt Tower</h2>` +
      `<p class="lead">Start at 100bb. Climb to 10,000bb. Every floor's bots are stronger and ruder. Bust and you slide back to the Basement.</p>` +
      `<p class="fair">The deck is never rigged: the same seeded shuffle as every other hand. The Rigged-o-meter proves it. Play chips only.</p>` +
      `<div class="floors">${FLOORS.map(f => `<span>${f.name} <b>${f.at.toLocaleString()}</b></span>`).join('')}</div>` +
      `<h3>Heat <small>score = peak x ${heatMult(t.heat).toFixed(2)}</small></h3><div class="heats">${heat}</div>` +
      `<div class="tsrow"><button class="btn primary sm" data-tw="start">${live0 ? 'New run' : 'Start the climb'}</button>${live0 ? `<button class="btn sm" data-tw="resume">Resume (${Math.round(t.run.stack / BB)}bb)</button>` : ''}</div>` +
      `<div class="tsrow chal"><input id="chalCode" placeholder="Challenge code (TT-...)" spellcheck="false"><button class="btn sm" data-tw="chal">Play this challenge</button></div>` +
      `<p class="best">Best: <b>${t.best.score}</b>${t.best.peak ? ` (peak ${t.best.peak}bb)` : ''} · ${t.stats.runs} runs · ${t.stats.summits} summits · ${t.stats.declined} sucker bets declined</p>${runs ? `<ul class="runs">${runs}</ul>` : ''}` +
      `<details class="tset"><summary>Streamer pack</summary>` +
      `<label><input type="checkbox" data-tw="voice"${t.voice ? ' checked' : ''}> Dealer voice (your browser's speech)</label>` +
      `<label><input type="checkbox" data-tw="streamer"${t.streamer ? ' checked' : ''}> Streamer mode (big text, hides bankroll and codes)</label>` +
      `<label><input type="checkbox" data-tw="chroma"${t.chroma ? ' checked' : ''}> Chroma green behind the table</label>` +
      `<div class="tsrow"><input id="twitchCh" placeholder="Twitch channel" value="${t.twitch.channel}" spellcheck="false"><button class="btn sm" data-tw="twitch">Connect chat</button><span class="tstate">${TWITCH ? TWITCH.state : 'off'}</span></div>` +
      `<div class="cmds">${Object.keys(CURSES).map(k => `<label><input type="checkbox" data-cmd="${k}"${t.twitch.on[k] ? ' checked' : ''}> !${k}<small>${CURSES[k]}</small></label>`).join('')}</div>` +
      `<p class="note">Read-only and anonymous: no login, no server. ${t.twitch.votes} viewers must vote within 30s; then a ${t.twitch.cooldown}s cooldown. If it won't connect from a local file, open TELLS from a web address (GitHub Pages).</p></details></div>`;
  }
  function onTowerStartClick(e) {
    const b = closest(e, '[data-tw]'), h = closest(e, '[data-heat]'), c = closest(e, '[data-cmd]');
    if (h) { const k = h.getAttribute('data-heat'), i = TW.heat.indexOf(k); if (i >= 0) TW.heat.splice(i, 1); else TW.heat.push(k); towerSave(); showTowerStart(true); return; }
    if (c) { const k = c.getAttribute('data-cmd'); TW.twitch.on[k] = !TW.twitch.on[k]; towerSave(); return; }
    if (!b) return;
    const a = b.getAttribute('data-tw');
    if (a === 'close') showTowerStart(false);
    else if (a === 'start') { if (towerSnap) { TW.run = null; restartRun(); showTowerStart(false); } else enterTower({ fresh: true, heat: TW.heat.slice() }); }
    else if (a === 'resume') { if (!towerSnap) enterTower({}); showTowerStart(false); }
    else if (a === 'chal') { const d = decodeChallenge($('chalCode').value); if (!d.ok) { toast(d.why, 3000); return; } if (towerSnap) exitTower(); enterTower({ fresh: true, heat: d.heat, seed: d.seed }); toast(`Challenge: beat ${d.peak}bb peak in ${d.hands} hands. Same seed, same first cards.`, 4000); }
    else if (a === 'voice') { TW.voice = !TW.voice; towerSave(); }
    else if (a === 'streamer') { TW.streamer = !TW.streamer; towerSave(); syncStreamer(); }
    else if (a === 'chroma') { TW.chroma = !TW.chroma; towerSave(); syncStreamer(); }
    else if (a === 'twitch') { const r = connectTwitch($('twitchCh').value); if (!r.ok) toast(r.why, 3500); showTowerStart(true); }
  }
  function syncStreamer() { if (!doc || !doc.body || !doc.body.classList) return; doc.body.classList.toggle('streamer', !!TW.streamer); doc.body.classList.toggle('chroma', !!TW.chroma); }
  let chatOpen = false, riggedOpen = false;
  function renderTower() {
    const el = doc && $('tower'), gc = doc && $('gchat');
    if (!el) return;
    const on = inTower();
    if (doc.body && doc.body.classList) doc.body.classList.toggle('towermode', on);
    if (!on) { el.innerHTML = ''; el.className = ''; if (gc) { gc.innerHTML = ''; gc.className = ''; } return; }
    const run = TW.run, bb = Math.round(W.stacks.you / BB), f = floorAt(bb), y = v => (100 - towerY(v) * 88 - 6).toFixed(1);
    const floors = FLOORS.map((fl, i) => `<div class="tfl${i === run.floor ? ' here' : ''}${i === 5 ? ' top' : ''}" style="top:${y(fl.at)}%"><span>${fl.name}</span><b>${fl.at >= 1000 ? fl.at / 1000 + 'k' : fl.at}</b></div>`).join('');
    const ghost = TW.best.peak > 0 ? `<div class="tghost" style="top:${y(TW.best.peak)}%" title="Your best peak: ${TW.best.peak}bb"><span>PB ${TW.best.peak}</span></div>` : '';
    const me = `<div class="tme${G && G.fell ? ' falling' : ''}" style="top:${y(Math.max(1, bb))}%"><span>${bb}bb</span></div>`;
    const tilt = W.tilt || blankTilt(), tState = tilt.watch ? 'watch' : tilt.state;
    const dares = run.bounties.map(x => `<li class="${x.done ? 'done' : ''}">${DARES[x.k].t}${DARES[x.k].need && !x.done ? ` <small>${x.prog}/${DARES[x.k].need}</small>` : ''}<b>+${DARES[x.k].pay}</b></li>`).join('');
    const ho = G && G.over && G.house && !G.house.answered ? `<div class="house"><span class="ptag">The House</span><p>${G.house.t}</p><details><summary>EV ▸</summary><p>${G.house.why}</p></details>` +
      `<div class="hrow"><button class="btn sm" data-tw2="hno">No thanks</button><button class="btn primary sm" data-tw2="hyes">${G.house.k === 'jackpot' ? 'Enter free' : 'Take it'}</button></div></div>` : '';
    const ins = G && G.insOffer && !G.over ? `<div class="house ins"><span class="ptag">Insurance</span><p>Insure ${fmt(G.insOffer.payout)} for ${fmt(G.insOffer.prem)}?</p><details><summary>EV ▸</summary><p>${G.insOffer.why}</p></details>` +
      (G.insOffer.taken ? '<p><b>Insured.</b></p>' : '<div class="hrow"><button class="btn primary sm" data-tw2="ins">Buy</button></div>') + '</div>' : '';
    const nd = needleTargets().map(x => NEEDLES[x.kind].map((l, i) => `<button class="needle" data-needle="${x.p}:${i}">${l}<small>to ${nameOf(x.p)}</small></button>`).join('')).join('');
    const msgs = [G && G.insMsg, G && G.gutMsg, G && G.jackpotMsg, G && G.dareMsg, G && G.iceMsg, G && G.curseMsg, G && G.ckptMsg].filter(Boolean).map(m => `<p class="tmsg">${m}</p>`).join('');
    const rig = G && G.over && G.result && G.eqIn != null && G.eqIn >= 0.6 && G.result.winners.indexOf(0) < 0 ? `<button class="rigged" data-tw2="rig">Rigged? You were ${pct(G.eqIn)}. That loses ${oneIn(1 - G.eqIn)}.</button>` : '';
    const th = G && G.over && G.thoughts && G.thoughts.length ? `<details class="thoughts"><summary>Inner thoughts ▸</summary>${G.thoughts.map(t => `<p><b>${t.name}</b>: "${t.say}"</p>`).join('')}</details>` : '';
    el.className = 'on';
    el.innerHTML = `<div class="thead"><span class="ptag">Tilt Tower</span><b>${FLOORS[run.floor].name}</b><small>${bb}bb · score ${towerScore(run.peak, run.heat)}</small></div>` +
      `<div class="tshaft">${floors}${ghost}${me}</div>` +
      `<div class="tstats"><span>Peak <b>${Math.round(run.peak)}</b></span><span>Falls <b>${run.falls.length}</b></span><span>${fmtClock(run.ms)}</span></div>` +
      `<button class="tiltm ${tState}" data-tw2="tilt" title="Your tilt meter: tap for the stats"><i></i>You: ${tState === 'watch' ? 'watching…' : tState}</button>` +
      (riggedOpen ? `<div class="rigbox">${riggedHTML()}<button class="linkbtn" data-tw2="rig">Close</button></div>` : '') +
      (G && G.tiltWhyOpen ? `<p class="tmsg">${tiltWhy()}</p>` : '') + rig + ins + ho + msgs +
      (nd ? `<div class="needles"><span class="lbl">Needle</span>${nd}</div>` : '') + th +
      `<ul class="dares">${dares}</ul>` + (run.narr ? `<p class="narr">Dealer: ${run.narr}</p>` : '') +
      `<div class="trow"><button class="linkbtn" data-tw2="reel">Bluff or not? reel</button><button class="linkbtn" data-tw2="fall">Fall clip</button><button class="linkbtn" data-tw2="roast">Roast card</button><button class="linkbtn" data-tw2="code">Challenge code</button><button class="linkbtn" data-tw2="beat">Beat my bot</button><button class="linkbtn" data-tw2="heat">Heat & settings</button><button class="linkbtn" data-tw2="leave">Leave tower</button></div>`;
    if (gc) {
      const last = TW.chat.slice(chatOpen ? -60 : -3);
      gc.className = 'on' + (chatOpen ? ' open' : '') + (TW.muted ? ' muted' : '');
      gc.innerHTML = `<div class="ghd"><b>The table · group chat</b><button class="linkbtn" data-gc="mute">${TW.muted ? 'Unmute' : 'Mute'}</button><button class="linkbtn" data-gc="open">${chatOpen ? 'Less' : 'All'}</button></div>` +
        (TW.muted ? '<p class="gm">Muted.</p>' : last.map(m => `<details class="gm"><summary><b>${m.who}</b> ${m.text}</summary><small>${m.why}</small></details>`).join('') || '<p class="gm">Nobody is talking. Yet.</p>');
    }
    if (G && G.tomb) renderTomb();
  }
  const fmtClock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${pad2(s % 60)}`; };
  function renderTomb() {
    const el = $('tomb'), run = TW.run; if (!el || !run) return;
    const c = run.cause;
    el.className = 'open';
    el.innerHTML = `<div class="stone placard"><span class="rip">R.I.P.</span><h2>Here lies your stack</h2><p class="peak">Peak <b>${Math.round(run.peak)}bb</b> · ${FLOORS[floorAt(run.peak)].name} · score <b>${towerScore(run.peak, run.heat)}</b></p>` +
      (c ? `<p><b>Cause of death:</b> -${c.loss}bb to ${c.bot} (hand ${c.hand}: you held ${c.cards}${c.board ? ', board ' + c.board : ''}).</p><p>${c.tendency || ''}</p>` : '<p>No single hand did it. Death by a thousand blinds.</p>') +
      `<p>Falls this run: <b>${run.falls.length}</b> · ${run.hands} hands · ${fmtClock(run.ms)}</p><p class="roast">"${roastFor(run)}"</p>` +
      `<div class="hrow"><button class="btn sm" data-tb="png">Download PNG</button>${c && c.sk ? `<button class="btn sm" data-tb="drill" data-sk="${c.sk}">Drill it: ${SKILLS[c.sk]}</button>` : ''}<button class="btn primary sm" data-tb="again">Climb again <kbd>X</kbd></button></div></div>`;
  }
  function onTowerClick(e) {
    const b = closest(e, '[data-tw2]'), nd = closest(e, '[data-needle]'), gc = closest(e, '[data-gc]'), tb = closest(e, '[data-tb]');
    if (nd) { const [p, i] = nd.getAttribute('data-needle').split(':').map(Number); needle(p, i); return; }
    if (gc) { const a = gc.getAttribute('data-gc'); if (a === 'mute') { TW.muted = !TW.muted; towerSave(); } else chatOpen = !chatOpen; renderTower(); return; }
    if (tb) { const a = tb.getAttribute('data-tb');
      if (a === 'again') restartRun();
      else if (a === 'png') { const c = roastCard(); if (c) download(c.toDataURL('image/png'), 'tells-tombstone.png'); }
      else if (a === 'drill') { const sk = tb.getAttribute('data-sk'); exitTower(); FILM_FOCUS = sk; openLab(true); startLab('practice'); }
      return; }
    if (!b) return;
    const a = b.getAttribute('data-tw2');
    if (a === 'hyes' || a === 'hno') houseAnswer(a === 'hyes');
    else if (a === 'ins') insureTake();
    else if (a === 'tilt') { if (G) G.tiltWhyOpen = !G.tiltWhyOpen; renderTower(); }
    else if (a === 'rig') { riggedOpen = !riggedOpen; renderTower(); }
    else if (a === 'reel') makeReel('bluff');
    else if (a === 'fall') makeReel('fall');
    else if (a === 'roast') { const c = roastCard(); if (c) download(c.toDataURL('image/png'), 'tells-roast.png'); }
    else if (a === 'code') copyText(challengeCode(), 'Challenge code copied. Anyone who plays it gets your seed and heat.');
    else if (a === 'beat') copyText(beatMyBotCard(), 'Beat-my-bot card copied.');
    else if (a === 'heat') showTowerStart(true);
    else if (a === 'leave') exitTower();
  }
  root.Tells = {
    humanAct: (t, to) => act(0, t, to), state: () => G, newHand, rebuy,
    setMode: m => { mode = m; }, setBot: i => { mode = i; }, setGame: g => { game = g; },
    dossier: () => D, wallet: () => W, history: () => H, resetWallet: () => { W = freshWallet(); H = []; G = null; },
    setBotIters: n => { botIters = n; }, setHeroIters: n => { heroIters = n; },
    setSpotIters: (k, r) => { smK = k; smR = r; }, prefs: () => P, botPolicy: (i, adj, ctx, s) => botPolicy(Object.assign({}, BOTS[i].p, s == null ? {} : { s }), adj, ctx),
    unlockShark: on => { W.sharkUnlocked = on !== false; }, SHARK, sharkPolicy: (adj, ctx) => sharkPolicy(SHARK.p, adj, ctx),     graderEq,     setGrading: on => { grading = !!on; }, setHeadless: on => { headless = !!on; }, setMemory: on => { memoryOn = !!on; }, bestAction: () => { const A = evalOptions('call'); const b = A.best; return { type: b.kind === 'fold' ? 'fold' : b.kind === 'raise' ? 'raise' : 'call', to: b.X, A }; },
    spotCtx: (p, owe, pot, cr, vh) => spotCtx(p, owe, pot, cr, vh), readOnYou: b => readOnYou(b),
    towerLock: f => { TW.lock = f == null ? null : f; if (f != null && TW.run) { TW.run.stack = FLOORS[f].at * BB; W.stacks.you = TW.run.stack; towerFloor(f, true); G = null; } },
    FLOORS, HEAT, floorAt, towerY, heatMult, towerScore, enterTower: o => enterTower(o), exitTower: () => exitTower(), restartRun: () => restartRun(), tower: () => TW, towerSnap: () => towerSnap,
    tiltStage, needle: (p, i) => needle(p, i), needleTargets: () => needleTargets(), tiltVerdict, tiltWhy: () => tiltWhy(), houseOffer: () => houseOffer(), houseAnswer: y => houseAnswer(y),
    insureTake: () => insureTake(), GUT_P, setRageAll: x => { RAGE_ALL = x; }, tauntChance: (b, k) => tauntChance(b, k), rageOf, buildReplay: () => buildReplay(), drawReel, reelLen, REEL,
    lastReplay: () => LAST_REPLAY, roastCard: () => roastCard(), riggedHTML: () => riggedHTML(), encodeChallenge, decodeChallenge, challengeCode: () => challengeCode(), beatMyBotCard: () => beatMyBotCard(),
    parseIRC, voteTally, applyCurse: k => applyCurse(k), CURSES, is72, towerBust: () => towerBust(), DARES, CHECKPOINTS, setHeroMs: ms => { if (G) G.heroMs = [ms]; }, makeReel: (k, d) => makeReel(k, d),
    CLAIMS, ALLOW, SPOTS_PER_100, EASY, EASY_HU, deriveSecrets: (b, hu) => deriveSecrets(b, hu), truthOn: on => { TRUTH = on ? {} : null; }, truth: () => TRUTH,
    setTellStr: x => { TELL_STR = x; }, moveRaise,
    RUNGS, setRung: r => { rungOverride = r == null ? null : r; }, rung: () => rungIdx(), ladder: () => W.ladder, freshLadder: n => freshLadder(n), moveRung: r => moveRung(r), ladderCheck: () => ladderCheck(),
    RoR, rorRead: r => rorRead(r), upAt, downAt, bbValue, FADE, decayEvidence: () => decayEvidence(), shiftGears: () => shiftGears(), fishPolicy, secretSpot, archPolicy: (i, adj, ctx) => archPolicy(Object.assign({}, BOTS[i].p), adj, ctx), botEff: b => botEff(b),
    makeDailyBot: ds => makeDailyBot(ds), dailyDeck: (ds, i) => dailyDeck(ds, i), ensureDaily: () => ensureDaily(), daily: () => DAILY, dailyBot: () => DAILY_BOT,
    dailyShare: () => dailyShare(), replayDaily: () => replayDaily(), finishDaily: w => finishDaily(w), todayStr: () => todayStr(), dailyNum: ds => dailyNum(ds),
    tellSignals: (bot, s1, type) => tellSignals(bot, s1, type),
    caseHTML: id => caseHTML(botById(id)),
    resetFilm: () => { FILM = filmBlank(); },
    film: () => FILM, genSpot: (k, bi) => genSpot(k, bi), buildSession: k => buildSession(k), answerSpot: (s, k, r) => answerSpot(s, k, r), finishFilmSession: s => finishFilmSession(s),
    leitner: (s, r) => leitner(s, r), proof: () => proof(), skillStat: k => skillStat(k), workOnNext: () => workOnNext(), SKILLS, BOOK, gradeSpot: (s, k) => gradeSpot(s, k),
    beliefsOf: b => beliefsOf(b), mirrorTop: () => mirrorTop(), readOnYouFor: b => readOnYou(b),
    setRead: k => setRead(k), shotSpot: () => shotSpot(), reads: () => W.reads,
    roster: () => ROSTER, rivalBook: () => rivalBook(), rivOf: id => rivOf(id), setRivals: on => { rivalsOn = !!on; }, seatRival: (id, i) => seatRival(id, i), rivalHello: b => rivalHello(b), rivalryLine: id => rivalryLine(id), dueRivals: () => dueRivals(), bench: b => bench(b), comeBack: b => comeBack(b),
    fitClone, encodeClone, decodeClone, makeCloneBot, cloneSnapCheck: d => cloneSnapCheck(d), clones: () => CLONES, myClone: () => myClone(), seatClone: c => seatClone(c), importClone: c => importClone(c), me: () => W.me, cloneStyle, cloneCard, CLONE_N0, AVG_ME,
    liveMath: () => liveMath(), buyMath: () => buyMath(), peek: p => peek(p), peeksLeft: () => peeksLeft(), plaqueSub: p => plaqueSub(p),
    policy: (b, adj, ctx) => botPolicy(b, adj, ctx), archPolicyOf: (b, adj, ctx) => archPolicy(b, adj, ctx), sharkOf: (b, adj, ctx) => sharkPolicy(b, adj, ctx), ploSee: (h, b, o) => ploSee(h, b, o), nutDraw, rangeShare,
    MIN_EV, giveEvidence: (id, k, hits, misses) => { const c = caseOf(id), e = c.ev[k] || (c.ev[k] = [0, 0]); e[0] += hits || 0; e[1] += misses || 0; }, // tests only
    accuse: (id, k, g) => accuse(id, k, g), openClaim: (id, k) => openClaim(id, k), closeClaim: (id, k) => closeClaim(id, k), trueRate: (b, k) => trueRate(b, k), STAKE_BB, MAX_OPEN, PROOF_HANDS, closeness, caseOf: id => caseOf(id), caseClaims: b => caseClaims(b), cases: () => CASES, BOUNTY_BB, settleBounty: a => settleBounty(a), topUp: n => { W.stacks.you += n; W.buyins.you += n; saveWallet(); }, // tests: a buy-in, so the books stay balanced
    botDecide: p => botDecide(p),     TALK, claimOK: (id, c) => claimOK(id, c),     reloadSaved,     wrappedHTML: () => wrappedHTML(), finishSession: () => finishSession(), session: () => SESSION, BADGES,
    startTutor: () => startTutor(), endTutor: f => endTutor(f), tutorNext: () => tutorNext(), tutorDeck: s => tutorDeck(s), tut: () => TUT, TUTOR_BOT, TUT_HANDS, howtoHTML: () => howtoHTML(),
    feedbackReport: () => feedbackReport(), VERSION, perf: () => perf, noteError: m => noteError(m),
    get BOTS() { return BOTS; }, table: () => TBL, newTable: (s, starter) => { newTable(s, starter); G = null; }, render, fastForward, maxRaiseTo: p => maxRaiseTo(p), avatar,
    // screenshot / test helpers
    coach: () => coach, setCoach: c => { const o = !!c.open; setCoach(c); coach.open = o; render(); }, feed: () => feed, bubble: () => bub,
    forceTalk: (p, trigger, why) => { G.talk = null; delete lastSpoke[G.ids[p]]; talk(p, trigger, why, {}); render(); },
  };

  // Re-read everything from storage (used at start-up and by the save tests). Bad or old data never throws:
  // each piece is checked and replaced with a fresh default when it doesn't look right.
  function reloadSaved() {
    TW = loadTower(); towerSnap = null;
    FILM = store.get('tells_film', null); validFilm();
    DAILY = store.get('tells_daily', null); DAILY_BOT = null;
    CASES = store.get('tells_cases', {}); if (!isObj(CASES)) CASES = {};
    D = store.get('tells_dossier2', {}); if (!isObj(D)) D = {};
    W = store.get('tells_wallet', null); migrateWallet();
    TBL = store.get('tells_table', null); loadTable();
    H = store.get('tells_hist', []); if (!Array.isArray(H)) H = [];
    H = H.filter(h => isObj(h) && Array.isArray(h.dec) && Array.isArray(h.log) && Array.isArray(h.shown) && typeof h.msg === 'string');
    G = null;
    newSession();
  }
  loadTable();
  newSession();
  if (doc) { wire(); newHand(); }
})(typeof window !== 'undefined' ? window : globalThis);
