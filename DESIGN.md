# TELLS: design direction

## The concept: every bot has a secret
TELLS is a detective game played through normal poker. Every bot carries 3 or 4 hidden habits (one of them a
physical tell), listed in its case file next to 2 believable decoys. You crack them by watching ordinary hands,
prove them with the evidence you actually saw, use them to win chips, and see what the bots believe about YOU.
A practice loop (the Film Room) turns your own mistakes into short sessions, and a Scouting report says, with
honest error bars, whether you're getting better.

The table itself stays a normal, fast poker game: a hand is never interrupted, nothing must be dismissed, and every
learning feature is optional and one tap away.

### Rules for the detective layer (on top of the design rules below)
1. **Secrets are real.** A true secret is true in the bot's actual play, measured over real hands (benchmark.js
   "secrets"); a decoy is false the same way. Bots and the grader share one rule (botPolicy), so the EV the coach
   shows already includes every secret.
2. **Evidence is only what you saw, and only what you chose to watch.** Case files count actions (always public) and hands whose cards were shown
   (showdown or a peek), and only on claims with an open case (2 per bot). The verdict stays hidden until you accuse.
3. **Evidence must pay more than guessing.** Thin evidence pays more (1x / 2x / 3x) and a closer estimate pays more,
   but the stake is a flat 16bb and half the prize waits for proof, so a blind hunch loses (LEARN section 33). See
   LEARN.md ("Measured results") for the measured patient vs jumpy numbers.
4. **Never pause play.** Case files are a side drawer; read chips sit beside the buttons; the Mirror is a fold-out;
   the Film Room is a place you choose to go.
5. **Stable characters.** Secrets are seeded from the bot's id and applied after mood, so tilt never flips one.

### Hard mode (built in the hard-mode run)
Goal: genuinely hard at the top, fun at the bottom, and the player does the judging.
- **No freebies.** Plaques never name a style until you crack it. Folded hands stay face down; peeks (5 / 4 / 3 / 2 / 1
  a session by rung) show one after the hand. The live grade (glow, coach line, dots, skill tick, sound) is free on the
  two low rungs, 0.5bb a hand in the Card Room and Casino, post-hand only at the High Roller table. Recaps are one line.
- **Stakes Ladder.** Basement, Dorm, Card Room, Casino, High Roller. The Card Room is the old game exactly. Lower rungs
  blend the bots toward a passive fish (maniacs excepted) with more decision noise and slower adaptation; higher rungs
  blend toward the Shark's balanced frequencies, with less noise and stronger counter-exploitation. Spots a secret
  covers are never blended. Bankroll in dollars, up at 25 buy-ins of the next rung, down under 15, risk of ruin in plain
  words from your own results. Opt-in screen from the header, never a popup.
- **Adaptive bots.** Counter-exploitation scales with the rung (bluff an over-folder, value-bet thinner into a caller,
  call a bluffer lighter, steal from a player who folds to raises). Evidence fades (half-life 150 hands) and bots change
  gears every 30-80 hands, so reads go stale. Preflop open-raises make c-bet spots real.
- **PLO bots** read hands against a range (top 65% at showdown) plus a nut-draw bonus, in the bot and the grader alike.
- **Nemesis bots.** A roster that persists: who took whose chips, biggest pots, notable hands, busts. Promotion on a
  bust or a 60bb+ pot (moves up, sharper, brags about that hand); crushed bots leave for 200 hands and return patched.
  Lines only quote real hands.
- **Poker Clones.** Your stats, shrunk toward an average player by sample size, become a bot (archetype + traits + your
  bet size and fold rate) with its own secrets. Share code with a checksum; friends' clones; snapshots of past you.
- **Tutorial and How to play.** 5 scripted hands, sandboxed, one line and one highlight per step; How to play is visual.

### What's built (secrets run)
- **Secrets**: 14 habit claims + 4 tell channels (normal or reverse), each with a precise spot, hit and line.
- **Case files**: click a plaque. Evidence per claim, a plain-words case strength (number on tap), Accuse, CRACKED
  stamp, exploit tracker ("This secret has paid you +38bb"), 20-hand lock on a wrong call.
- **Call your shot**: "Bluff" / "Has it" chips when a bot bets half the pot or more; scored by the bot's intent once
  its cards are shown; accuracy and a Brier calibration score.
- **Real tells**: tanking (longer think), chatter, chip fiddling, bet size. Measured likelihood ratios 6.8-19.
- **The Mirror**: "What the table thinks of you", read straight from the bots' memory, which is what they adapt to.
  Bots sometimes say a belief out loud. Leveling is a Playbook rule.
- **Daily case**: one date-seeded suspect and deck sequence for everyone, share text, one ranked try per date.
- **First three minutes**: title screen ("Every bot has a secret."), a starter bot with a fast first secret, one hint.
- **Film Room**: a bank of your 1bb+ mistakes, 8-spot sessions with Leitner review (1, 3, 7 sessions), fresh spots
  generated by playing real hands against the real bots in a sandbox. Commit first, then see every option's EV.
- **Playbook**: 21 transferable rules, each unlocked by getting that kind of spot right.
- **Scouting report**: 10 skills as Beta posteriors with 90% ranges, "work on next", placement test, fresh retest,
  before/after with a two-proportion z-test ("not enough data" when it isn't).
- **The Shark**: no secrets. "Nothing to crack. Fundamentals only."
- **Session Wrapped**: secrets cracked, hands to crack, read accuracy, calibration, exploit bb, best read.

---

**Learning is the core selling point.** TELLS should feel like a normal, fun poker game, and almost
every decision should still teach something without the player having to read.
The learning hides inside things poker players already love: trash talk, bad-beat stories, seeing cards,
stats about themselves, and a score to chase.
Most players are degens who don't want lessons. Build for them, not for number nerds.

## Design rules (every feature must follow these)
1. **Never stop the game.** Nothing pops up that the player has to click away. (The one exception is
   Session Wrapped, which only appears when the player chooses to stop.)
2. **Show, don't tell.** Seeing cards beats reading sentences. A colour beats a sentence.
3. **One line max**, written like a friend at the table, not a teacher.
4. **Personality over numbers.** The math decides what gets said. The player never has to see it.
5. **Depth is opt-in.** Any glow, line or badge can be tapped for a one-sentence "why". Players who
   don't care never see it.
6. **Endless, not a campaign.** No levels, no completion. Just keep playing.
7. **Honest claims only.** Never call something a leak, luck or a bot habit until the evidence is
   strong (Beta posterior or standard-error band). Silence beats a wrong claim.

## Already built (playtest-v1)
Everything in Phases 1-5 below is built. Phase 4 was replaced by the human-like bots described here:
- **Generated bots.** Every table samples four bots from four archetypes with hidden traits (looseness, aggression,
  bluffiness, stubbornness, attentiveness, sloppiness, tiltiness, trapping) and sometimes a twist. No style labels
  anywhere: the player discovers them. Soft (logistic) decisions, context (position, commitment, board, bet size),
  a hidden mood, and a memory of the player that moves each bot toward the best response.
- **Feedback that stays.** A coach strip above the buttons, a non-blocking glow with shapes, trash talk that stays
  until the deal, a table-talk feed of the last 6 lines, and a "Feedback stays" setting.
- Verdict chips and the end-of-hand review ("coach mode") are OFF by default.
- **Bot trash talk.** Bots needle the player in short chat bubbles, and the line IS the lesson.
  A line fires only when the EV analysis says the play was clearly wrong (or right) against THAT bot.
  Tapping the bubble shows one sentence of math.
- **Mucked cards.** After a hand, folded bot cards flip face up until the next deal ("Folded K-9").
- **Bad-beat and suckout tags.** "You were 82%. Robbed." Outs are added when the rule of 2 and 4 is close.

## Phase 1: feedback on every decision (built)
- **Glow buttons.** Right after the player acts, the pressed button flashes for about half a second:
  green = good, yellow = close, red = mistake. On red, the better action's button glows gold briefly.
  Tapping the glow shows one line of why. This is on by default and replaces the verdict chip as the
  main feedback channel.
- **Grade every spot.** Preflop (position and hand strength vs the bots' likely ranges), raises over bets,
  checks, and multi-way pots, not only the first bet after the flop. One EV analysis against the bots'
  real rules grades every action. The glow, the skill score, the chip and the trash talk all read from it.
- **Skill score** in the top bar, separate from chips. It goes up for good decisions and down for
  mistakes, scaled by how much EV was gained or lost. It is saved with the wallet and history.

## Phase 2: pacing and stakes (built)
- **A beat between hands.** Slower showdown flips, chips slide to the winner, a slightly longer pause on
  big pots and bad beats, quick on small pots. No text pop-ups.
- **Losing matters.** Show the rebuy count clearly. Track best session and the skill high score.

## Phase 3: luck meter and leak card (built)
- **Luck meter** in the top bar, from cold to hot. It compares chips won with chips expected
  (all-in equity x pot), with a standard-error band, so it only says "running cold" or "running hot"
  when the swing is bigger than normal noise.
- **Leak card (about every 25 hands).** One habit, written like a friend roasting you:
  "You paid off river bets with weak pairs 6 times. That's 14bb gone."
  A leak is flagged only when the evidence is strong (Beta posterior). It comes with a challenge
  ("Next 25 hands: fold those.") and the next card reports whether the leak improved.

## Phase 4: smarter bots (built, as the generated human-like bots above)
- **Bots read the player with Bayes' theorem.** They estimate the player's range from their bets
  instead of comparing against a random hand.
- **Mixed play.** Occasional slow-plays and bluffs, so no bot can be read perfectly.
- **The Shark.** One near-optimal bot (balanced bluffs, defends the right share of its range) that is
  genuinely hard to beat. He gets his own new seat at the table (you + 5 bots), but stays locked
  and out of the game until the player is up 400bb (net result = stack − buy-ins). Unlocking him is the
  reward for beating the table.
- **Bots punish your leak.** If the player over-calls, bots slowly value-bet thinner and bluff less.
  The player feels the leak in their stack before the card names it.

## Phase 5: discoveries and Session Wrapped (built)
- **Bot discovery badges.** When the data is strong enough, a small badge pops by the bot's seat:
  "Discovered: Barb rarely bluffs the river". It is saved to that bot's profile.
- **Session Wrapped** when the player stops: play-style label (from VPIP, PFR, aggression), luckiest hand,
  worst beat, biggest leak, and the skill trend over past sessions.

## Later
- **Gut Check side bet.** Before the river in a big pot, a one-tap prop: "Over or under 50% to win this?"
  Scored with a Brier score. Never more than about once every 8 hands.
- "Show the math" on payouts, daily seed, deploy on GitHub Pages.

## Math behind the scenes (resume material; player never sees it)
| Feature | Math | Plain words |
|---|---|---|
| Glow, skill, trash talk | EV of each legal action vs the bots' real rules, with a 90% band | "Was that the best play against THESE bots?" |
| Bot ranges (for grading) | Bayes' theorem: P(hand given action) is proportional to P(action given hand) x P(hand) | "Barb bet, so here's what she probably holds" |
| Bots reading the player | Same Bayes update, using the player's own betting frequencies | "The bots learn what your bets mean" |
| Preflop grading | Equity vs the bots' opening ranges x equity realisation (position) | "Is this hand good enough to play from here?" |
| Skill score | EV of your choice minus EV of the best alternative | "How much better or worse than the next best play" |
| Luck meter | Actual - (all-in equity x pot), compared with its standard error | "Unlucky, or just normal swings?" |
| Leak finder | Mistake rate per spot type as a Beta posterior, plus EV lost | "Don't call one unlucky hand a leak" |
| Leak challenge | Before vs after mistake rate, two-proportion z-test | "Did you actually fix it?" |
| The Shark | Bluff share s/(1+2s) of bets, defend 1/(1+s) | "Bluff and call just often enough" |
| Bot adaptation | Shift a bot's thresholds by the posterior strength of your leak | "The bots learn your habits" |
| Discovery badges | Beta posterior 90% bound on a bot's habit | "Only claim it when it's real" |
| Play-style label | VPIP, PFR, aggression factor | "How often you play, raise and bet" |
| Equity numbers | Monte Carlo with standard error | "62%, give or take 2%" |
| Bot decisions | Logit quantal response: P = 1 / (1 + e^(-(adj - cutoff) / s)) | "Close calls go either way" |
| Bot memory | Beta posterior on your habits, shrunk to a prior worth n0 hands | "The bots learn what your bets mean" |
| Bot mood | Mean-reverting random walk plus exponentially decaying tilt | "Bad beats make them loose for a while" |
| Exact intervals | Regularized incomplete beta function, inverted by bisection | "90% sure the rate is in here" |
| Multi-bot fold read | Monte Carlo product of Beta draws | "Chance this bluff profits" |
| Leak rate | Mean EV lost per decision, with standard error | "12 ± 3 bb per 100 decisions" |
| Grader check | Brier score of predicted fold chances | "Are the predictions honest?" |

## Learning principles behind the design
- Feedback right away (glow, trash talk, tags), but only one line.
- One thing to fix at a time (leak card).
- Practice it again with a goal (leak challenge).
- See yourself improve (skill score, Session Wrapped trend).

## Tilt Tower (ragebait mode, tilt-tower run)
- **Rage comes from the bots, the consequences and the taunts, never from the deck.** Every tower hand is dealt by the same
  seeded Fisher-Yates shuffle as any other hand; side bets and taunts draw from their own seeded stream, so they can't even
  shift the deck. The Rigged-o-meter shows the player the chi-square test on their own session; simtest runs it under every mutator.
- **Play chips only.** No real money, no purchases, no paid currency, ever. The tower is a sandbox: your real wallet, reads,
  roster and history are restored exactly when you leave.
- **Every taunt is tied to a real event and has a real "why"**: the fold's equity vs the price, the equity when the money
  went in, the bot's real hand and intent. A slowroll is either the bot's real tank tell (only bots whose tell is "tanks when
  strong", only when that signal fired) or a labelled Slowroll Sunday taunt that never counts as evidence.
- **Visible bot tilt is its real tilt.** Needles and losses move mood.tilt, which already drives looser play; stages read it.
- **Your tilt is measured, not guessed**: VPIP and decision time after a big loss vs your own baseline, with the sample-size
  caveat on tap. Composure pays (Ice Veins); tilting gets punished by bots that really change how they play.
- Floors reuse the Stakes Ladder rungs; rage quits reuse the nemesis "come back later" idea; challenge codes reuse the clone
  code format (bytes + 16-bit FNV checksum, tamper-evident but not cryptographic).
- Never interrupt a hand: side bets come between hands; all-in insurance is a chip during the runout that the runout doesn't wait for.
- Streamer features are optional and local: Twitch chat is read anonymously over a WebSocket (no login, no server); viewers
  vote, commands cool down, the streamer can switch any of them off.
