# TELLS

**Every bot has a secret.** A detective game played through normal poker: No-Limit Hold'em or Pot-Limit Omaha
against four generated bots (or heads-up against one) in a plain web page. Each bot hides 3 or 4 real habits among
a couple of decoys. Watch ordinary hands, prove a habit with the evidence you saw, accuse, and use it to win chips.
Meanwhile the bots are building a file on you.

## How to play
- Open `tells.html` (or `index.html`) in a browser. Works straight from the file system, offline.
- It's normal poker: fold, call, raise, keyboard shortcuts (F, C, R, 1-4, Space). Nothing ever stops a hand.
- **New here?** The title screen offers a 3-minute tutorial (5 scripted hands); **?** opens How to play (hand
  rankings, actions, Hold'em vs PLO, what everything on screen means) and replays the tutorial.
- **Case files.** Click a bot's name plate. You see its suspected habits ("Folds to big river bets", "Tanks with a
  strong hand"...), some real, some decoys. **Open a case** on up to 2 per bot: only open cases collect evidence,
  shown as plain counts ("6 of 9 spots: it folds"). No verdict, no percentage: you judge. **Accuse** and name its real
  rate with a slider. Right: CRACKED, prize = 4bb x (thinner evidence pays more: 1x / 2x / 3x) x (0.5 + how close your
  number was), half now and half when you win a pot using it within 15 hands. Wrong: 16bb gone, 20-hand lock. Either
  way you then see what your evidence was really worth and the bot's true rate.
- **Plaques** show a bot's name, stack and how long you've watched it. No style labels until you crack one (then it
  shows with a stamp). Rivals show the score: "Up 120bb on you".
- **Peeks.** Folded hands stay face down. A few times a session (more on low rungs) spend a peek to see one after the
  hand: it counts as evidence.
- **Live math** (the glow, the coach line, the decision dots) is free in the Basement and the Dorm, costs 0.5bb a hand
  in the Card Room and the Casino ("Buy the math"), and comes only after the hand at the High Roller table. The one-line
  recap is always free; tap it for details.
- **Stakes Ladder** (the rung chip in the header, or Ladder). Five rungs: Basement, Dorm, Card Room, Casino, High
  Roller. Same rules, stronger bots going up. Your bankroll is in dollars; move up at 25 buy-ins of the next rung, drop
  under 15 of yours. Risk of ruin from your own results, once there are 200 hands of them.
- **Rivals.** Bots remember you across sessions. One that busts you or takes a big pot moves up a rung and brags
  about that exact hand when you meet again; one you crush leaves for a while and comes back changed.
- **Clones.** Ladder -> Clones: a bot fitted from your own play (with honest sample sizes), a share code for friends,
  their clones at your table, and snapshots of your past self to beat.
- **Reads.** When a bot bets half the pot or more into you, two small chips appear by your buttons: **Bluff** or
  **Has it**. Tap once to lean, twice if you're sure. It's scored when the bot's cards are shown ("Called it: 7-high
  bluff"). Your accuracy and calibration (Brier score) are tracked.
- **Tells.** Every bot has one real tell: it thinks longer, chats, fiddles with its chips, or sizes its bets with
  hand strength (some run backwards). Everybody does these things sometimes for no reason; only one channel means
  something. Tells are accusable secrets.
- **The Mirror.** "What the table thinks of you" (fold-out under the table talk): each bot's strongest belief about
  you ("Rico: you fold too much, 80% sure") and what it does about it. The bots really play by these beliefs, so
  doing the opposite pays.
- **Daily case.** The **#n** button: today's suspect, the same bot and the same cards for everyone. Crack it, then
  copy a result like `TELLS #42 · Cracked 3/4 in 58 hands · 🟩🟩🟨⬛ · Reads 7/10 · +31bb`. One ranked try per day;
  replays are unranked.
- **Film Room** (top bar). Optional practice: 8 spots, about 5 minutes. Spots come from your own mistakes (1bb or
  more) and from fresh hands played against the real bots. Commit to an answer, then see the EV of every option
  against that bot's real play. Missed spots come back after 1, 3 and 7 sessions.
- **Scouting report** (in the Film Room). Ten skills, each with a 90% range and a sample size, and "work on next".
  A 12-spot placement test and a retest on fresh spots show before vs after, with a significance test.
- **Playbook** (in the Film Room). 21 poker rules that work anywhere, each unlocked by getting that kind of spot right.
- The **Shark** (unlocks at +400bb) has no secrets: "Nothing to crack. Fundamentals only."
- **Easy reads.** Every bot has one habit you can see almost every time it plays, and each case file says how often each
  claim's spot comes up ("about 23 spots per 100 hands"). Accusing needs 10 spots of evidence.

## Tilt Tower (ragebait mode)
**Tower** in the header (or Ladder -> Tilt Tower, or the title screen). A run: start at 100bb, climb to 10,000bb. Your stack
is your height on the tower beside the table. Floors: Basement 100, Dorm 500, Card Room 1,000, Casino 2,500, High Roller
5,000, Penthouse 10,000 (the Shark). Higher floors = the Stakes Ladder's stronger bots, and ruder ones. Bots cover your
stack, so one pot can double you or drop you a floor. Bust and you slide back to the Basement (checkpoints at the Card Room
and the High Roller save you once each). **X** restarts. Your best peak shows as a ghost line.
- **Heat** before a run: Hecklers, Slowroll Sunday, No HUD, Glass Stack, Cursed 7-2, Open Book. Score = peak x multipliers.
- **Taunts** only on real events, each with the real math on tap: show-one-card and a slow clap after a real bluff, rabbit
  hunts with the real next cards, "nice hand" after a real suckout, min-clicks, slowrolls, "gg ez".
- **Needle** a bot after a hand. Bots go calm -> sweating -> steaming (ALL CAPS) -> WILD (really plays looser) -> rage quit
  (and come back later). Their **group chat** gossips between hands, from real data. Mute it any time.
- **Your tilt meter**: after a big loss the next 10 hands are compared with your usual VPIP and speed. Tilt and the bots smell
  blood; stay composed and earn Ice Veins.
- **The House** offers side bets between hands (a fair flip, a Gut Check, a free bad-beat jackpot) and all-in insurance;
  every offer shows its EV. Declined sucker bets are counted. **Bounty board**: three dares per run.
- **Dealer narrator** (optional voice), **tombstone** on bust (PNG, cause of death, a Film Room drill for the habit behind it),
  **reels** (a vertical "Bluff or not?" video, your biggest fall, a roast card), and the **Rigged-o-meter** (your session's
  luck z and a chi-square test of every card dealt).
- **Streamer pack**: big text, hidden bankroll, chroma green, Twitch chat curses (!slowroll, !heckle, !insurance, !house; votes
  and cooldowns), challenge codes (seed + heat + result + checksum), a run clock, and a Beat-my-bot card.

## How to run and test
- **Build the single file:** `node build.js`, or without Node `powershell -ExecutionPolicy Bypass -File build.ps1`.
- **Tests:** `node test.js` (engine and math) and `node simtest.js` (plays thousands of hands; checks chips, side
  pots, saves, secrets, case files, reads, the Mirror, the daily case, the Film Room, the ladder, rivals, clones, the
  tutorial, the Tilt Tower). `node simtest.js <seed> <n>`
  repeats a run exactly.
- **Reel maker test** (real page, canvas, PNG, webm): `powershell -ExecutionPolicy Bypass -File reeltest.ps1`.
- **Benchmarks:** `node benchmark.js <section> [scale]`, sections `stats naive adapt repeat grader secrets tells ladder maniac
  detective crackpace freq tower student all`. Every number in the docs comes from these.
- Zero dependencies: plain HTML, CSS and JavaScript.

## How it works
- `engine.js`: pure functions. Card ints, a fast 5-7 card evaluator, Omaha rules, Monte Carlo equity, EV formulas,
  Bayes, exact Beta quantiles, the claim posterior, bounty tiers, Brier score, two-proportion z-test, FNV hash,
  a seeded mulberry32 random generator.
- `app.js`: the game. Hand state machine, side pots, the wallet, bots, secrets, case files, the grader, the Film
  Room, all rendering.
- **Bots** come from four archetypes with hidden traits, soft (logistic) decisions, context, mood and a memory of you.
  **Secrets** are pushes and pulls inside the same rule (botPolicy) the grader reads, so the coach's EV already
  includes every secret, and benchmark.js checks in real play that true secrets are true and decoys are false.
- **Honest claims.** Case strength is the Beta posterior of what you saw. Skills, leaks, luck and the Mirror all
  show uncertainty, and say "not enough data" when that's the truth.

See `LEARN.md` for every formula in plain words with worked examples and measured results, and `DESIGN.md` for the
design rules.

## Files
`index.html` layout and CSS · `engine.js` math · `app.js` game · `test.js` engine tests · `simtest.js` game
simulation tests · `benchmark.js` benchmarks · `build.js` / `build.ps1` single-file build · `tells.html` the built
game · `PLAYTEST.md` how to run a playtest · `DESIGN.md` design rules · `LEARN.md` the math.
