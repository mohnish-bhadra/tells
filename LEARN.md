# LEARN: every formula in TELLS, in plain words

Each section: the idea, the formula, one worked example, two self-test questions (answers at the bottom).
Numbers in "Measured results" come from runs of `benchmark.js`, `test.js` and `simtest.js`. Nothing is invented.

---

## 1. Pot odds
**Idea.** When you call, your call becomes part of the final pot. The share it makes up is the equity you need to
break even.
**Formula.** `needed = call / (pot + call)` where `pot` already includes the bet you face.
**Example.** Pot is 10 after the bet, you must call 4: 4 / 14 = 28.6%. If you win more than 28.6% of the time, calling
makes money in the long run.
**Q1.** Pot 30 (including the bet), call 10: what equity do you need?
**Q2.** Why does a pot-sized bet always ask for 33% from the caller?

## 2. Break-even fold rate (bluffing)
**Idea.** A pure bluff risks `bet` to win `pot`. It pays when they fold often enough.
**Formula.** Average result = `f·pot − (1−f)·bet`. Set it to 0: `f = bet / (pot + bet)`.
**Example.** Bluff 5 into 10: 5 / 15 = 33% folds needed.
**Q3.** What fold rate does a 2x-pot overbet bluff need?
**Q4.** Why do small bluffs need fewer folds?

## 3. Expected value of putting chips in
**Idea.** Average result, counted from now. Everyone folds with chance F (you take the pot). Otherwise someone calls,
the pot grows, and you win your share of it.
**Formula.** `EV = F·pot + (W − F)·R·(pot + risk + called) − (1 − F)·risk`
(W = chance you end up with the pot, R = equity realisation: 0.85 out of position preflop, else 1).
A plain call is F = 0, W = equity: `EV = eq·(pot + call) − call`.
**Example.** Call 10 into a 30 pot with 30% equity: 0.30 × 40 − 10 = +2 chips.
**Q5.** Same call with 20% equity: EV?
**Q6.** Show that EV = 0 for the call in Q5's pot exactly at the pot-odds price.

## 4. Monte Carlo equity and its error
**Idea.** Deal the unknown cards at random thousands of times and count how often you win. The average is the equity.
**Standard error.** `SE = sqrt(p(1 − p) / N)`.
**Example.** 1,000 deals, win 600: p = 60%, SE = sqrt(0.6·0.4/1000) = 1.5%, so "60% give or take 1.5%".
**Q7.** How many deals make the SE about 0.5% at p = 50%?
**Q8.** Why do bots using 500 deals make slightly noisy decisions?

## 5. Bayes' theorem (what does the bot hold?)
**Idea.** Start with every possible hand equally likely. Each time the bot acts, multiply each hand's weight by the
chance the bot's rule does that with it, then rescale to add up to 1.
**Formula.** `P(hand | action) ∝ P(action | hand) × P(hand)`
**Example.** 30% of hands are strong. A bot bets strong hands 80%, weak 35%: strong 0.3×0.8 = 0.24, weak 0.7×0.35 =
0.245, so P(strong | bet) = 0.24 / 0.485 = 49%. If it bluffs weak hands only 2%: 0.105 / 0.119 = 88%.
**Q9.** A bot bets strong 90%, weak 10%, 20% of hands are strong. P(strong | bet)?
**Q10.** Why does a bot that never bluffs make your calls easy?

## 6. Effective sample size
**Idea.** After Bayes, a few hands may carry most of the weight. Weighted samples count for less.
**Formula.** `n_eff = (Σw)² / Σw²`.
**Example.** Weights 1,1,1,1: 16/4 = 4. Weights 1,0,0,0: 1.
**Q11.** Weights 2,1,1: n_eff?
**Q12.** Why does the grader's error band widen when n_eff is small?

## 7. Beta posterior and the exact 90% range
**Idea.** After h folds and m non-folds, our belief about the fold rate is Beta(1+h, 1+m). Its CDF is the regularized
incomplete beta function I_x(a, b): the chance the true rate is below x. The 90% range is where I_x = 5% and 95%,
found by bisection (halve the interval 60 times). `engine.js: ibeta, betaQuantile`.
**Example.** 2 folds in 14 tries: Beta(3, 13), 90% range 5.7%–36.3% (test.js checks this).
**Checks.** I_x(1,1) = x; I_0.5(a,a) = 0.5; I_x(1,b) = 1 − (1−x)^b.
**Q13.** Mean of Beta(3, 13)?
**Q14.** Why is the range so wide after 14 observations?

## 8. Everyone folding (several players)
**Idea.** A bluff into three players needs all three to fold. Treating them as independent, multiply.
With uncertain rates, draw a rate for each from its Beta posterior, multiply, repeat 2,000 times; the 5th–95th
percentiles are the range and the share above the break-even rate is "chance this bluff profits".
**Example.** 60% and 30% folders: 0.6 × 0.3 = 18%.
**Q15.** Three players each fold 50%: chance all fold?
**Q16.** Why simulate instead of multiplying the three 90% bounds?

## 9. Grading a decision
**Idea.** Loss = EV of the best option − EV of yours. It has an error band (± 1.645 SE = 90%).
Mistake (red) only if the whole band is above 0 and loss ≥ ½bb. Good (green) within ¼bb. Otherwise close (yellow).
**Example.** Loss 2bb with SE 0.5bb: 2 − 0.82 > 0 → mistake. Loss 2bb with SE 1.5bb: 2 − 2.47 < 0 → close.
**Q17.** Loss 0.4bb, tiny SE: grade?
**Q18.** Why use the band, not just the loss?

## 10. Skill score
Mistakes subtract the EV given up, good plays add the EV gained over the safe play (check or fold), close spots move
nothing; 10 points per bb, capped at 10bb per decision. Starts at 1000.
**Q19.** A 3bb mistake moves skill how much?  **Q20.** Why does a correct fold add 0?

## 11. Soft decisions (logit quantal response)
**Idea.** People don't switch from "always fold" to "always call" at one equity. The chance of continuing rises
smoothly. `P = 1 / (1 + e^(−(adj − need)/s))`, s from the bot's sloppiness.
**Example.** s = 0.02: 2 points above the line → 73%; 6 points → 95%. At the line: 50%.
**Q21.** What happens as s → 0?  **Q22.** Why does softness make bots harder to exploit with one trick?

## 12. Bots adjusting equity for the crowd
`adj = eq × sqrt((opps + 1)/2)`. AA is 85% vs one random hand but 56% vs four; scaling by sqrt (not the full
factor) makes bots tighten in big pots like people do. PLO equities are stretched away from 50% by 1.5x.
**Q23.** eq 30% vs 3 opponents: adj?  **Q24.** Why would the full factor (opps+1)/2 make bots too loose?

## 13. Mood: drift and tilt
Drift is a mean-reverting random walk: `drift = 0.92·drift + 0.08·noise`. Tilt jumps after a 40bb+ loss or a lost
showdown with two pair or better (by tiltiness), then fades 15% per hand: `tilt = 0.85·tilt` (exponential decay).
Mood m = ½ drift + tilt makes a bot need less to continue and bluff more.
**Q25.** Tilt 0.5 now: about how many hands until it's under 0.1?  **Q26.** Why does "mean-reverting" matter?

## 14. Bot memory of you
Each bot counts your folds-to-bets, showdown bluffs and aggression. Estimate = `(hits + n0·prior)/(n + n0)`,
n0 = 6 + 50(1 − attentiveness). It moves toward the best response, damped by `w = 1 − 0.6·stubbornness`: you fold a lot
→ it bluffs more; you never bluff → it folds more and re-raises you only with more.
**Example.** prior 45%, n0 = 30, you folded 40 of 50: (40 + 13.5)/80 = 67%.
**Q27.** Same data with n0 = 6?  **Q28.** Why use a prior at all?

## 15. The Shark (balanced play)
Betting size s (fraction of pot): bluffs should be `s/(1+2s)` of bets, so a bluff-catcher breaks even calling.
Facing a bet of size b: defend `1/(1+b)` of the range (minimum defence frequency), so your bluffs can't win
automatically. **Example.** s = 3/4: 0.75/2.5 = 30% bluffs; vs a pot bet (b = 1): defend 50%.
simtest measures 30.0% and 50.0%.
**Q29.** Bluff share for a half-pot bet?  **Q30.** Defence vs a half-pot bet?

## 16. Luck meter
Only all-ins count. Expected = equity × pot; luck = won − expected. Variance per all-in = e(1−e)·pot²; z = luck / sqrt(Σvar).
"Hot" or "cold" only if |z| > 1.645.
**Example.** 80% for a 100bb pot and lose: luck −80bb, SE sqrt(0.16·10000) = 40bb, z = −2 (one hand!).
**Q31.** Why one all-in can already read "cold"?  **Q32.** Why aren't non-all-in hands counted?

## 17. Leak rate, leak card and the challenge
Leak rate: each graded decision counts its EV loss if a mistake, else 0. `rate = mean × 100`, `SE = sd/sqrt(n) × 100`.
Leak card: a spot type is a leak only with 8+ spots, 3bb+ lost and the Beta 90% lower bound of the mistake rate above
25%. Challenge result: two-proportion z-test `z = (p1 − p2)/sqrt(p(1−p)(1/n1 + 1/n2))`, fixed if z > 1.645.
**Example.** 6 of 10 mistakes before, 2 of 12 after: p = 8/22 = 0.364, z = (0.6 − 0.167)/0.206 ≈ 2.1 → fixed.
**Q33.** Why the lower bound, not the average?  **Q34.** Why might "Getting better" show even when the rate dropped?

## 18. Shuffling and seeded randomness
Fisher–Yates: for i from the end, swap card i with a random card 0..i. Every order equally likely. mulberry32: a
32-bit generator; the same seed replays the same game. Chi-square check: 24,000 shuffles of 4 cards, 24 orders,
`χ² = Σ(obs − 1000)²/1000`, pass below 35.17 (df 23, 95%).
**Q35.** Expected count per order?  **Q36.** Why a seed?

## 19. Brier score (is the grader honest?)
`Brier = mean (predicted − outcome)²`, outcome 1 if everyone folded to your bet. Compare with always predicting the
average rate. Lower is better.
**Q37.** Predict 0.9, it happens: Brier for that bet?  **Q38.** Why compare to a baseline?

## 20. Win rate in bb/100
Mean result per hand × 100, `SE = sd/sqrt(n) × 100`. Poker results are very noisy, so 20,000 hands still leave a few bb/100.
**Q39.** sd 10bb per hand, 10,000 hands: SE in bb/100?  **Q40.** Why test "mean − 1.645 SE > 5" instead of "mean > 5"?

## 21. Think time (entropy)
`H = −Σ p ln p / ln 3` (0 = sure, 1 = coin flip over three actions). Delay grows with H: close decisions take longer.
**Q41.** H for {fold 1, call 0, raise 0}?  **Q42.** H for {⅓, ⅓, ⅓}?

## 22. Rule of 2 and 4, side pots
Outs × 4 with two cards to come, × 2 with one: 9 outs on the flop ≈ 36%. Shown only within 6 points of the real equity.
Side pots: build the pot in layers at each all-in amount; only players who reached a layer can win it.
**Q43.** 15 outs on the turn?  **Q44.** You're all-in for 30; two others put in 80 each. Main and side pot?

## 23. Secrets: a claim, a spot, a line
A secret is a claim you can check from what you see: which moments count (the spot), what counts as the habit
showing (a hit), and a line. The claim is true when the bot's real hit rate is above the line.
Example: "Folds to big river bets": spot = it faces a river bet of half the pot or more, hit = it folds, line = 45%.
True secrets get a push inside the bot's rule (botPolicy); decoys get a pull. The grader reads the same rule.
**Q45.** A bot folded to 3 of 5 big river bets. Is "folds to big river bets" proven?

## 24. How strong is the case? (claim posterior)
Start from "any rate is equally likely". After h hits and m misses the rate's posterior is Beta(1 + h, 1 + m).
The chance the real rate is above the line is 1 - I_line(1 + h, 1 + m), the area of the Beta to the right of the line.
Example: 7 hits of 9 against a 55% line: Beta(8, 3), P(rate > 55%) = 0.90. With no evidence it is 1 - line.
Words: above 0.9 "strong case", 0.75-0.9 "decent case", below 0.75 "thin case" (a hunch). Since the hard-mode run the
game no longer shows these words or the number before you accuse: you judge the raw counts yourself (section 32).
Careful: with a low line, a couple of hits already pass 0.9 (2 of 2 against 45%: 1 - 0.45^3 = 0.91).
**Q46.** 1 hit, 0 misses, line 50%. What is P(rate > 50%)?

## 25. Bounties: why guessing doesn't pay
(The secrets-run rules; the hard-mode run changed the prize and stake, see section 32.)
Prize = 4bb x tier (strong 1x, decent 2x, hunch 3x). Stake = twice the prize. EV of an accusation you're right about
with chance p, at prize P: EV = p x P - (1 - p) x 2P = P(3p - 2). That is 0 at p = 2/3.
About 2 in 3 listed claims are true, so a blind hunch breaks even at best; evidence is what makes it pay.
Example: hunch, p = 0.6: 12 x (1.8 - 2) = -2.4bb. Strong case, p = 0.95: 4 x (2.85 - 2) = +3.4bb.
**Q47.** At what accuracy does a decent-case (2x) accusation break even?

## 26. Reads and calibration (Brier score)
A read is a forecast: "Bluff, sure" = 90% bluff, "Bluff" (one tap) = 65%, "Has it" = 1 - that. When the cards are
shown, the outcome is 1 (bluff) or 0 (value). Brier = average of (forecast - outcome)^2: 0 is perfect, always saying
50% scores 0.25. Example: sure-bluff and right: (0.9 - 1)^2 = 0.01; sure-bluff and wrong: 0.81. Unresolved reads
(cards never shown) don't count: no outcome, no score.
**Q48.** Two reads, both "lean bluff" (65%); one was a bluff, one wasn't. Brier?

## 27. Tells: the likelihood ratio
A tell's strength is how much more often the signal shows up with a strong hand than a weak one:
LR = P(signal | strong) / P(signal | weak). On the bot's real channel P(signal) = base + 2.5 x (s - 0.6) x direction,
kept between 1% and 85%, where s = its chance to beat one random hand (its equity vs k hands is about s^k).
Example: tank base 15%, aces (s = 0.85): 15% + 62.5% = 77.5%; 7-2 (s = 0.35): 1%. Bayes with odds: prior odds x LR =
posterior odds. If strong vs weak was 1:1, a tank with LR 16 makes it 16:1, still not certain.
**Q49.** Prior odds strong:weak = 1:2. The bot tanks (LR 8). New odds?

## 28. The Mirror: what a bot believes about you
Each bot's memory of you is Beta(n0 x prior + hits, n0 x (1 - prior) + misses), n0 = 6 + 50 x (1 - attentiveness).
Its mean is exactly the estimate the bot plays by. Confidence you're above a typical player = P(rate > prior).
Example: n0 = 18.5, you folded 14 of 20: Beta(22.3, 16.2), mean 58% vs typical 45%, 94.8% sure ("you fold too much").
It then bluffs you more. Leveling: once you know its belief, do the opposite (call more).
**Q50.** A bot with attentiveness 1.0 has n0 = 6. Why does it change its mind faster than one with n0 = 56?

## 29. Daily seed (hashing)
FNV-1a turns text into a 32-bit number: start at 2166136261, and for each character XOR it in and multiply by
16777619 (keep 32 bits). The date seeds the suspect (hash of "daily:2026-11-23") and each hand's deck (hash of
"deck:2026-11-23:5" for hand 5), so everyone gets the same suspect and the same cards on hand #n, with no server.
**Q51.** Why seed each hand's deck separately instead of one shuffle stream for the whole day?

## 30. Spaced repetition (Leitner boxes)
Missed spots go in box 1 and come back next session. Right in box 1 -> box 2, back in 3 sessions; right in box 2 ->
box 3, back in 7; right in box 3 -> graduated. Wrong at any point -> box 1. Example: missed in session 4: due 5; right
in 5: due 8; right in 8: due 15; right in 15: gone. Spacing makes each review a little harder than the last.
**Q52.** A spot in box 3 is answered wrong in session 20. When does it come back?

## 31. Skills, "work on next", and proving improvement
Each skill is Beta(1 + good, 1 + bad) over graded spots (good = not a mistake), with an exact 90% range.
"Work on next" = the lowest posterior mean among skills with 10+ spots (so a 1-of-2 skill can't hijack it).
Before vs after: the two-proportion z-test on mistake rates (section 17's formula, E.twoPropZ):
z = (p1 - p2) / sqrt(p(1 - p)(1/n1 + 1/n2)). Example: 30/100 mistakes before, 15/100 after: z = 2.54, beyond noise.
With 12 spots split over 10 skills, most skills say "not enough data" (fewer than 5 on a side). That is the honest answer.
**Q53.** 3 mistakes in 12 before, 1 in 12 after. Is that proof?


## 32. Case files you judge (hard-mode run)
Before you accuse, the case file shows only counts ("6 of 9 spots: it folds") and the line. Only claims you open a
case on collect evidence (2 open per bot; closing one throws its evidence away). Accusing means naming a number, your
estimate of its real rate. Afterwards the game shows what your evidence was worth (section 24's posterior) and the
bot's TRUE rate: every spot it played, seen or not, steadied by 20 spots of the measured average for that habit:
true = (hits + 20 x avg) / (spots + 20). Example: 30 of 50, avg 62.4% -> (30 + 12.48) / 70 = 60.7%.
Closeness q = max(0, 1 - |guess - true| / 0.30). Prize = 4bb x tier x (0.5 + q), tier from the posterior (1x / 2x / 3x).
Stake = 16bb always (a stake that grew with the tier would tell you the tier). Example: posterior 0.81 (2x), you say
60%, true 68%: q = 0.73, prize = 4 x 2 x 1.23 = 9.9bb, rounded to whole chips (0.5bb).
**Q54.** True rate 50%, you say 80%. What is q, and what share of the full prize do you get?

## 33. Prove it
A right accusation pays half the prize at once. The other half pays only if you then WIN a pot in a hand where that
habit's spot came up (and you were still deciding) within 15 hands; otherwise it lapses. Why: knowing a habit is worth
nothing until you use it. A blind hunch now loses: 0.62 x 6 - 0.38 x 16 = -2.4bb (about 62% of listed claims are real,
3x tier, fair estimate, no proof). A strong, proved case: 0.97 x 4 - 0.03 x 16 = +3.4bb.
**Q55.** Hunch (3x), estimate spot on (q = 1), proved. Prize?

## 34. The Stakes Ladder: blending a bot toward a baseline
Each rung mixes the bot's archetype rule with a baseline, action by action: probs = (1 - a) x archetype + a x baseline.
Casino a = 0.35 and High Roller a = 0.65 toward the balanced baseline (the Shark: bluffs s/(1+2s) of bets, defends
1/(1+b)); Basement 0.35 and Dorm 0.18 toward a passive "fish" instead. Maniacs never become fish (they get sloppier).
The Card Room is the old game: no blend. Never in a spot one of the bot's secrets covers, so secrets stay true.
Example: archetype calls 80%, balanced calls 50%, a = 0.35: 0.65 x 80% + 0.35 x 50% = 69.5%.
Sloppiness (the logistic softness s) is multiplied by 1.5 / 1.25 / 1 / 0.75 / 0.5 going up the rungs.
**Q56.** At the High Roller table (a = 0.65), archetype folds 30%, balanced folds 50%. Blended fold chance?

## 35. Counter-exploitation, scaled by the rung
A bot's read on you (section 28) turns into a best response: you over-fold -> it bluffs more (bluffHero), you call a lot
-> it value-bets thinner and bluffs less, you bluff or bet a lot -> it calls lighter (needHero). The pull is
w = (1 - 0.6 x stubbornness) x counter, counter = 0.3 / 0.6 / 1 / 1.4 / 1.8 up the rungs (the caps scale too).
Example: Casino regular (stubbornness 0.3) thinks you fold 60%: w = 0.82 x 1.4 = 1.15, bluffs x (1 + 3 x 0.15 x 1.15) = x1.52.
New this run: it also tracks how often you fold to a raise before the flop, and opens wider from late position against
a player who folds a lot (its open line drops by up to 0.06).
**Q57.** Same bot at the Basement (counter 0.3). Bluff multiplier?

## 36. Old reads go stale (exponential forgetting)
Every count in your dossier and in each bot's memory of you is multiplied by 2^(-1/150) = 0.99539 each hand: a half-life
of 150 hands. 100 folds seen 150 hands ago weigh like 50 today; 300 hands ago, like 25. With gear changes every 30-80
hands (a small step in looseness, aggression and bluffing), a read has to be kept up. Case files (secrets) never fade.
**Q58.** How many hands until an observation weighs 10% of its first weight?

## 37. Bankroll and risk of ruin
Bankroll in dollars; a hand won at a rung adds bb x buy-in / 100. Move up at 25 buy-ins of the next rung; drop under 15
of yours. Risk of ruin (the diffusion approximation): RoR = exp(-2 w B / v), w = win rate per hand, v = variance per
hand, B = bankroll in bb at that rung. Losing or break-even means ruin is certain eventually. Shown only after 200
hands at the rung. Example: +5bb/100 (w = 0.05), sd 10bb a hand (v = 100), B = 2,500bb: exp(-2.5) = 8.2%.
**Q59.** Same player, bankroll doubled to 5,000bb. RoR?

## 38. Rivals: who took your chips
In a hand you lose L, each bot that came out ahead took a share of L in proportion to what it won; in a hand you win,
each bot that lost gave you a share in proportion to what it lost. Example: you lose 30bb; Vera +40, Gus +20: Vera took
30 x 40/60 = 20bb, Gus 10bb. Promotion: a bot that busts you or takes 60bb+ in one hand moves up a rung and its
decision noise shrinks 15%. Crushed: 150bb lost to you since it last sat down -> away 200 hands, back with its leak
patched (a station loosens 0.18 less, and so on). Every line it says quotes a real hand.

## 39. Your clone: shrinkage, and a checksum
Each of your stats is pulled toward an average player while the sample is small:
estimate = (hits + 30 x average) / (spots + 30). Example: 12 raises in 40 hands, average 14%: (12 + 4.2) / 70 = 23.1%;
at 400 hands (120 raises) it is 28.9%. The weight on you is n / (n + 30) (40 hands: 57%).
Share code: bytes (version, name, avatar seed, six stats as 0-255, hands) + 2 checksum bytes (low 16 bits of the FNV-1a
hash of the rest), written in base64url. A typo changes the bytes, so the checksum fails, except by chance 1 in 65,536.
**Q60.** 100 bluffs-at-showdown checks, 40 bluffs, average 30%. Clone estimate?

## 40. PLO: a hand against a range
In PLO almost every hand has something, so the hands still in a pot are the better ones. A PLO bot's read: on each
runout q = the share of random hands it beats at showdown; against one hand from the "top 65%" range its chance is
max(0, (q - 0.35) / 0.65). adj = 0.2 + 0.8 x average - 0.03 x (opponents - 1), +0.06 holding the nut flush draw.
Example: q = 0.80 on average -> 0.69 -> adj 0.75; a middling q = 0.55 -> 0.31 -> adj 0.45 (worth much less than vs random).
The spot model uses the same q values and the same formula, so the grader and the bot agree.

---

## 41. The easy secret, and why accusing needs 10 spots (tilt-tower run)
Every bot carries one real habit whose spot comes up almost every time it plays: "plays too many hands" (loose bots, a
spot every full-table hand, line 40%) or "raises almost every hand it plays" (tight and solid bots, line 55%). The case
file says how often each claim's spot comes up, measured in real play: hands to collect n spots = n / (spots per hand).
Example: about 23 spots per 100 hands -> 10 spots take about 10 / 0.23 = 43 hands.
Why a minimum of 10 spots: with a flat prior, 2 hits out of 2 already give P(rate > 45%) = 1 - 0.45^3 = 91%. A decoy that
really does it 30% of the time shows 10 of 10 only 0.3^10 = 0.0006% of the time, so 10 spots can't be a lucky streak.
**Q61.** A decoy really does it 30% of the time. Chance it shows exactly 8 hits in 10 spots?
**Q62.** A claim's spot comes up about 13 times per 100 hands. Roughly how many hands until you can accuse?

## 42. Is the deck rigged? The chi-square test
Count how often each of the 52 cards was dealt. If the deck is fair, each count is near the expected n / 52.
chi2 = sum of (seen - expected)^2 / expected. A fair deck gives about 51 (the degrees of freedom, 52 - 1). The p-value
is how often a FAIR deck gives a chi2 this big or bigger (the chi-square distribution, computed in engine.js through
the regularized incomplete gamma function). Example: 5,200 cards, expected 100 each; 26 cards at 110 and 26 at 90:
chi2 = 52 x 10^2 / 100 = 52, p = 0.43 (nothing odd). The Rigged-o-meter runs this on every card of your session, and
simtest runs it under every tower mutator: the shuffle is the same seeded Fisher-Yates shuffle (section 18) every time.
**Q63.** 12 cards came up 115 times and 40 came up 95.5 times (expected 100). chi2? Suspicious?

## 43. Side bets: expected value, and the House's edge
EV = p x win - (1 - p) x stake. A fair coin flip: 0.5 x 10 - 0.5 x 10 = 0. The Gut Check ("an ace or a king on the
flop?"): a flop with neither is 3 of the 44 other cards: C(44,3) / C(52,3) = 13,244 / 22,100 = 0.5993, so P(yes) =
0.4007; paid 1.4 to 1: EV = 0.4007 x 1.4 - 0.5993 = -0.038 per 1 staked. All-in insurance pays what you put in if you
lose; the fair price is (1 - your equity) x payout, and the House charges 30% more, rounded up: you're 80% to win on
100 chips -> fair 20, price ceil(26) = 26, EV of buying = 20 - 26 = -6 chips. Insurance is always -EV.
**Q64.** You're 70% to win and insure 150 chips. Price? EV of buying?

## 44. Luck over a session (z-score)
Each all-in has your equity e when the money went in. Expected wins = sum of e; the spread of the win count is
sqrt(sum of e x (1 - e)) (each all-in is a weighted coin). z = (wins - expected) / spread. |z| under 2 is ordinary luck.
Example: 10 all-ins at 80%, you won 5: expected 8, spread sqrt(10 x 0.16) = 1.26, z = -2.37 (unlucky: about 1 time in 100).
**Q65.** 20 all-ins at 60% each, you won 8. z?

## 45. Are you tilting? (before and after a big loss)
After a loss of 30bb or more, your next 10 hands are compared with your last 40: the share of hands you played (VPIP)
and your median seconds per decision. Tilted = VPIP up 20+ points, or up 10+ points while deciding in under 60% of your
usual time. Composed = VPIP within 5 points and no faster than 80% of usual (Ice Veins). A two-proportion z (section 31)
is shown too, because 10 hands is a small sample. Example: usually 22% in 4.0s, then 5 of 10 (50%) in 1.8s: +28 points:
tilted (z = 1.73).
**Q66.** Usually 25% of hands in 3.0s; after the loss, 4 of 10 hands in 1.5s. Verdict?

## 46. The tower: a log scale and a score
Height is drawn on a log scale so every doubling is the same climb: y = log10(bb / 100) / 2 (100bb -> 0, 1,000bb -> 0.5,
10,000bb -> 1; 2,500bb -> 0.70). Score = peak x the product of the heat multipliers. Example: peak 3,200 with Hecklers
(x1.2) and Glass Stack (x1.5) = 3,200 x 1.8 = 5,760. The bots cover your stack each hand, so one pot can double you
(that is what makes 100x possible) and one pot can also halve you: a fall is losing 30%+ of your stack (and 20bb+) in a hand.
**Q67.** Peak 2,000bb with No HUD (x1.3) and Open Book (x1.5). Score?

## 47. Needles and tilt stages
A needle adds 0.04 + 0.16 x the bot's hidden tiltiness to its tilt (0 to 1); tilt also jumps after big losses and fades
15% a hand (tilt x 0.85). Stages: calm under 0.2, sweating, steaming from 0.45 (ALL CAPS), wild from 0.7 (plays 10
points looser before the flop: its preflop line drops by 0.10), rage quit at 0.95. Example: a bot with tiltiness 0.7 at
0.30: 0.30 + 0.04 + 0.112 = 0.452: steaming.
**Q68.** Tiltiness 0.5, tilt 0.40, one needle. New tilt, and its stage?



## Measured results: the tilt-tower run (2026-11-30)
All from benchmark.js on this run's code (seeded; "±" is one standard error). Several Edge lanes ran in parallel and
tuneSpeed adapts bot iterations to timing, so repeat runs can differ by more than their seeds suggest. Pooled numbers
combine independent runs (different seed offsets) by inverse-variance weighting: mean = sum(m / se^2) / sum(1 / se^2),
SE = 1 / sqrt(sum(1 / se^2)).

**Difficulty per rung, full table, bb/100 for you** (benchmark.js ladder; NLH 18,000 hands per naive/reader cell and 4,500
for bestEV; PLO 6,000 / 1,600):

| Rung | always call | always raise | tight-passive | random | honest reader | oracle (bestEV) |
|---|---|---|---|---|---|---|
| NLH Basement | -690 ± 30 | -4,697 ± 199 | -9 ± 8 | -701 ± 33 | +192 ± 44 | +981 ± 143 |
| NLH Dorm | -1,023 ± 58 | -4,358 ± 323 | +22 ± 11 | -770 ± 35 | +172 ± 36 | +1,012 ± 144 |
| NLH Card Room | -815 ± 30 | -4,754 ± 274 | +13 ± 16 | -765 ± 38 | +108 ± 32 | +979 ± 133 |
| NLH Casino | -854 ± 32 | -3,944 ± 298 | +12 ± 11 | -711 ± 35 | +45 ± 28 | +552 ± 316 |
| NLH High Roller | -1,047 ± 40 | -3,792 ± 285 | +5.0 ± 6.3 (pooled, 90,000 hands) | -744 ± 40 | **+30.0 ± 16.0** (pooled, 90,000 hands) | +526 ± 155 |
| PLO Basement | -889 ± 64 | -5,166 ± 730 | -9 ± 11 | -861 ± 99 | +333 ± 73 | +1,402 ± 431 |
| PLO Dorm | -1,322 ± 125 | -4,269 ± 967 | -17 ± 10 | -793 ± 84 | +259 ± 78 | +1,085 ± 338 |
| PLO Card Room | -1,042 ± 84 | -4,213 ± 905 | +37 ± 18 | -769 ± 125 | +132 ± 61 | +892 ± 271 |
| PLO Casino | -1,010 ± 99 | -2,902 ± 714 | **-20.5 ± 8.9** | -508 ± 70 | +83 ± 48 | +549 ± 166 |
| PLO High Roller | -923 ± 74 | -3,360 ± 607 | **-27.7 ± 5.0** (pooled, 18,000 hands) | -584 ± 72 | **+19.7 ± 24.1** (pooled, 18,000 hands) | +232 ± 211 |

The three NLH High Roller samples (30,000 hands each): reader +1.7 ± 28.5, +68.1 ± 27.1, +16.9 ± 27.6; tight-passive
+9.5 ± 12.3, -9.6 ± 9.8, +20.7 ± 11.3. PLO High Roller (6,000 each): reader -29.5 ± 38.3, +45.0 ± 44.4, +58.6 ± 43.3;
tight-passive -26.9 ± 10.2, -34.3 ± 8.3, -21.9 ± 8.1. Naive agents' SEs stay large (their single hands swing by whole
stacks) but every one of them loses by many SEs on every rung.

**Cracking pace** (benchmark.js crackpace: patient detective, most frequent spots first, accuses at P(real) > 0.9 with
10+ spots; first cracked secret per bot; 10 fresh tables x 300 hands per rung). Median hands:

| Rung | nit | maniac | station | regular |
|---|---|---|---|---|
| Basement | 48 | 14 | 12 | - |
| Dorm | **97** | 37 | 10 | 61 |
| Card Room | 99 | 72 | 26 | 112 |
| Casino | 115 | 170 | - | 103 |
| High Roller | - | 91 | - | 188 |

Starter bot (a new player's first table): median 10 hands (the minimum), 75th percentile 10. Daily-style suspects
(heads-up, heads-up-only secrets, never a station): median 19, 75th percentile 25. Before this run: median hands to crack
a true secret were station 80, maniac 110, regular 213, nit 289 (a different bench: first two listed claims, no minimum).

**Spot frequency** (benchmark.js freq, Card Room, 8 tables x 1,500 hands, spots you can see per 100 hands): plays too
many hands / folds almost every hand 100, tilt 33, flop calls 24, raises almost every hand it plays 23, check-raise 21,
tank tells 14-15, river bluff, scare bet 13, river fold, fold to raise 12, chat/fiddle tells 8-13, c-bet 8, give up 7,
light call 7, slow play 5, overbet / size tells 4.

**Secrets still real** (benchmark.js secrets, Card Room, final margins): 733/733 listed claims on the right side of their
line (claims with 30+ spots), 342/342 in moody hands. The new claim "raises almost every hand it plays": true secrets
94.0% over 79,901 spots vs its 55% line, decoys 4.3% over 30,069. "Plays too many hands" (line now 40%): true 61.8%, decoys 19.7%.
**Realism** (Card Room, 6,000 hands each): VPIP nit 17.7%, maniac 58.5%, station 62.9%, regular 24.7% (all inside their bands).
**Detectives** (Card Room, 20 tables x 400 hands, 10-spot minimum): patient +5.11 ± 0.47bb per case (+10.82 ± 0.73 if every
bounty were proved), 98.5% right; jumpy (accuses as soon as 10 spots allow) -15.06 ± 1.01.

**Tilt Tower** (benchmark.js tower). Honest reader per floor, stack reset to the floor's height each hand, 3,000 hands:
Basement +193 ± 55, Dorm +198 ± 112, Card Room -68 ± 167, Casino +2 ± 190, High Roller +295 ± 328, Penthouse -38 ± 1,251
bb/100. The bots cover your stack, so pots are deep and these numbers are far too noisy to rank the floors (the check
"reader earns less at the High Roller than in the Basement" failed on noise). Whole runs from 100bb (24 each, up to 600
hands): calm reader median peak 219bb, mean peak 586bb, 96% bust, mean 99 hands; tilting reader (loose for 15 hands after
a 20bb+ loss) median peak 201bb, mean peak 336bb, 100% bust, mean 60 hands.

**Still too easy / too hard (honest):**
- NLH tight-passive play still breaks even on the top two rungs (Casino +12 ± 11, High Roller +5.0 ± 6.3): fix B's
  target is missed in Hold'em. In PLO it now loses clearly on both (Casino -20.5 ± 8.9, High Roller -27.7 ± 5.0).
- The honest reader is a modest winner at the NLH High Roller (+30 ± 16) and near break-even to modest in PLO (+20 ± 24).
- Cracking pace: the Dorm nit misses the 40-80 goal (median 97: its easy habit only shows when it enters, about 18 hands
  in 100); the Card Room and higher stay slow on purpose.
- The tower is brutal: even the calm reader busts in almost every run (bots covering your stack means one pot can end it).
  Calm play does climb higher on average than tilting play, but nobody in the benchmark reached the Penthouse.

## Measured results: the hard-mode run (2026-11-24)
All from benchmark.js runs (seeded; "±" is one standard error). The ladder table ran on commit 6ceaeb2 (before the low-rung
maniac and secret-spot fixes), maniac/detective on 315ba93, secrets and realism on the final 7db4f2a; the later commits only
change a bot's play in a secret's own spot and the low-rung maniac. Three lanes ran in parallel, and
tuneSpeed adapts bot iterations to timing, so two runs of the same section can differ by more than their seeds suggest.

**Difficulty per rung, full table, bb/100 for you** (benchmark.js ladder; NLH 6,000 hands per naive/reader cell and
1,500 for bestEV; PLO half that):

| Rung | always call | always raise | tight-passive | random | honest reader | oracle (bestEV) |
|---|---|---|---|---|---|---|
| NLH Basement | -601 ± 41 | -3,825 ± 206 | -5 ± 17 | -626 ± 43 | +366 ± 63 | +998 ± 208 |
| NLH Dorm | -1,023 ± 91 | -4,120 ± 299 | -1 ± 21 | -623 ± 51 | +233 ± 63 | +865 ± 265 |
| NLH Card Room | -969 ± 97 | -4,666 ± 393 | -4 ± 21 | -624 ± 49 | +159 ± 43 | +873 ± 211 |
| NLH Casino | -882 ± 86 | -3,883 ± 494 | -8 ± 20 | -774 ± 52 | +17 ± 40 | +351 ± 126 |
| NLH High Roller | -856 ± 69 | -3,484 ± 583 | -6 ± 17 | -865 ± 63 | +90 ± 43 | +519 ± 116 |
| PLO Basement | -808 ± 166 | -4,201 ± 889 | -41 ± 21 | -837 ± 149 | +507 ± 137 | +1,581 ± 608 |
| PLO Dorm | -1,630 ± 247 | -3,565 ± 1,401 | +33 ± 21 | -551 ± 145 | +486 ± 166 | +549 ± 302 |
| PLO Card Room | -1,026 ± 186 | -3,798 ± 2,210 | +17 ± 20 | -767 ± 166 | +145 ± 77 | +1,286 ± 359 |
| PLO Casino | -826 ± 203 | -3,207 ± 1,103 | +42 ± 27 | -350 ± 200 | +150 ± 73 | +641 ± 357 |
| PLO High Roller | -992 ± 168 | -4,086 ± 1,413 | -19 ± 14 | -850 ± 204 | +105 ± 67 | +515 ± 372 |

Larger reader-only samples (NLH): an earlier 18,000-hand run (same code apart from the rival bookkeeping, which is off in
benchmarks) gave Basement +182 ± 21, Dorm +112 ± 13, Card Room +83 ± 14, Casino +26 ± 11, High Roller +1.7 ± 17; a
30,000-hand run on the top two rungs gave Casino +44 ± 21, High Roller +16 ± 24. The PLO and NLH tables above were run
before the last fix (secret spots keep unscaled noise; maniacs no sloppier than the Card Room), which changes only the
Basement and Dorm.

**Maniac vs honest value betting, heads-up** (benchmark.js maniac, 20,000 hands each): Basement +78 ± 51, Dorm +108 ± 26,
Card Room +71 ± 20, Casino +39 ± 19, High Roller -48 ± 27 (was +340 ± 64 before this run).

**Realism** (benchmark.js stats, Card Room, 4,000 hands each): VPIP nit 20.0%, maniac 48.0%, station 57.0%, regular 24.1%
(bands 12-20 / 45-60 / 40-65 / 20-28); PFR 12.1 / 34.0 / 4.3 / 17.1% (was 1.8 / 14.1 / 1.9 / 3.8%).

**Detectives** (benchmark.js detective, Card Room, 20 tables x 400 hands, open-case rules): patient +4.93 ± 0.51bb per
case without proof (+11.05 ± 0.66 if every bounty were proved), 97.4% right; jumpy -16.30 ± 0.64 (-1.20 ± 1.11), 63.9%
right. Median hands to crack: station 80, maniac 110, regular 213, nit 289 (before this run: 19, 26, 81, 143). C-bet
secrets: median 280 hands (before: more than 400; preflop raises were too rare for c-bet spots).

**Secrets still real, at every rung** (benchmark.js secrets, scale 1, final code; 16 tables x 4,000 full-table hands + 6
tables x 4 bots x 2,000 heads-up, probe player, truth logger counts every spot seen or not): Basement 740/741, Card Room
732/733, High Roller 743/743 listed claims on the right side of their line (claims with 30+ spots). Misses: Basement, a
station's true "pays off river bets light" at 44.1% vs 45% (n = 639); Card Room, a maniac's decoy "fiddles with chips when
weak" (a fake tell) at 59.2% vs 58% heads-up (n = 424). Moody hands: 371/373, 310/313, 172/172. Getting here took three
fixes in this run: a secret's own spot is never blended, keeps Card Room noise and a Card Room-strength read on you, and
four secrets got wider margins (blending on earlier streets changes which hands reach their spots). After those fixes,
realism (Card Room): VPIP nit 18.5%, maniac 52.8%, station 57.0%, regular 24.7%, all inside their bands.

**Still too easy / too hard (honest):** tight-passive play is about break-even on every rung (NLH -8 to -1 ± 17-21,
PLO -41 to +42) instead of losing on the top three: the bots don't punish fit-or-fold passivity (a stab term made it
worse, a preflop steal didn't help). The honest reader's High Roller number swings with the sample (+1.7 ± 17 over
18,000 hands, +16 ± 24 over 30,000, +90 ± 43 over 6,000): near break-even to a modest win. PLO's top rung is easier than
NLH's for the reader (+105 ± 67). Basement and Dorm maniac numbers are noisy (± 26-51); Dorm (+108) is not clearly
below Basement (+78).

---

## Measured results: the secrets run (2026-11-23)
All from runs of test.js, simtest.js and benchmark.js on 2026-11-23 (seeded; "±" is one standard error).

**Secrets are real (benchmark.js secrets, scale 1).** 16 generated tables x 4,000 full-table hands plus 6 tables x 4
bots x 2,000 heads-up hands, with a probe player making every kind of spot happen; the truth logger counts every spot,
seen or not. 717 of 717 listed claims (with 30+ spots, final run) land on the right side of their line: every true secret is
true and every decoy is false. 73 individual claims reached 2,000+ spots (final run); pooled per claim type, every type passes
2,000 spots except a few decoy types (c-bet 225, light call 1,031, overbet 1,818, big-bets-mean-strength 1,989).
Pooled true-secret rates vs decoy rates (line in brackets): plays too many hands 86.0% vs 13.4% [45%] · folds almost
every hand 95.1% vs 21.5% [80%] · c-bets 88.3% vs 17.8% [70%] · gives up on the turn 91.3% vs 23.8% [60%] · never folds
the flop 97.1% vs 38.8% [70%] · check-raises 52.0% vs 5.2% [25%] · folds to raises 48.3% vs 3.2% [30%] · folds to big
river bets 59.8% vs 14.1% [45%] · bluffs the river 49.4% vs 3.3% [30%] · pays off light 58.6% vs 11.3% [45%] ·
slow-plays 80.9% vs 13.2% [45%] · overbets only the nuts 92.8% vs 22.4% [50%] · bets scare cards 74.5% vs 8.8% [50%] ·
goes wild after a big loss 90.7% vs 10.9% [50%] · tells (strong-hand versions) 68.5-87.2% vs 31.0-46.0% [48-60%] ·
tells (weak-hand versions) 67.1-75.3% vs 48.9-49.4% [50-58%].
Mood: in hands played tilted or running hot, 339 of 339 claims (100+ such spots) stay on the right side. (After the
preflop pushes were shrunk, one run had 2 nits dip to 78.6% and 79.0% against the 80% "folds almost every hand" line
in moody hands; that secret now cancels mood's preflop loosening, and the re-run is clean.)
The first full run missed 2 of 719 (a station's decoy overbet at 51.7%, a nit's reverse size tell at 44.7%); both
were fixed by rules (stations never get that decoy; tight bots only get forward size tells), then re-measured clean.

**Tells (benchmark.js tells, scale 0.5, roughly 70,000-110,000 decisions per strength).** At the default strength:
| channel | P(signal given strong) | P(signal given weak) | likelihood ratio |
|---|---|---|---|
| tank, real / reverse | 56.3% / 6.4% | 3.4% / 55.5% | 16.5 / 8.7 |
| chat, real / reverse | 48.6% / 6.9% | 2.5% / 51.4% | 19.2 / 7.4 |
| fiddle, real / reverse | 52.8% / 8.2% | 2.8% / 55.9% | 19.0 / 6.8 |
| bet size, real / reverse | 57.1% / 5.3% | 4.8% / 69.9% | 11.9 / 13.3 |
Noise channels (bots without that tell): LR 0.99-1.02; bet size without a tell 0.73 (everybody's big bets lean
slightly weak). Half or quarter strength (TELL_STR 0.5 / 1.5) changes how often the signal shows with a strong hand
(tank 36.5% / 56.3% / 62.2%) far more than the ratio (6.3-20.6 across all strengths).

**Detectives (benchmark.js detective, scale 1: 20 tables x 400 hands, 80 case files, one accusation per claim).**
Patient (accuses at posterior > 0.9): +11.55 ± 0.35bb bounty per case, 98.4% right, 2.99 secrets cracked per case.
Jumpy (accuses after 3 spots): -18.05 ± 1.09bb per case, 63.1% right, 60% of accusations at the hunch tier.
Hands to crack (true secrets, until the posterior first passes 0.9), median: maniac 26, station 19, regular 81,
nit 143 (81% of a nit's secrets cracked within 400 hands). Fastest claims: plays too many hands 5, goes wild 10,
never folds the flop 14, bluffs the river 14; slowest: c-bets (over 400: bots rarely raise preflop, so c-bet spots
are rare), overbets 169, gives up on the turn 167.

**First three minutes (simtest, 10 first tables).** Hands until the starter bot's first secret is a strong case:
2, 2, 5, 5, 5, 7, 10, 16, 20, 26 (median 7). Within the 15-hand target for most tables; 2 straight hits against a
45% line already give P = 0.91, so a strong case can come early.

**Film Room student (benchmark.js student, scale 10: 60 simulated students per group).** Placement, 6 practice
sessions of 8 spots, retest on 12 fresh spots. Follows feedback (step 0.05): mistakes 16.8% -> 17.1% (z -0.11);
eager follower (step 0.15): 18.2% -> 19.9% (z -0.78); ignores feedback: 18.3% -> 17.4% (z 0.41). No measurable
improvement for any group. The follower's biases barely move (only about 7 red-graded spots in 48), so this
equity-threshold student is too crude to learn from one bias per skill. It is not evidence about real people either
way: that needs the PLAYTEST.md protocol.

**Bot realism after secrets (benchmark.js stats, scale 0.5, 4,000 hands per archetype, 5-handed).** VPIP: nit
11.4% ±0.5 (band 12-20%, missed; it was 11.8% before secrets), maniac 60.2% ±0.8 (35-60%, just over), station 70.0%
±0.7 (40-65%, missed; 63.2% before), regular 21.9% ±0.7 (20-28%). The first re-run was worse (7.4 / 68.5 / 72.9 / 18.6%)
until the preflop secrets were turned down to small nudges. Stations stay loose because they keep calling after losses.

**Naive strategies after secrets (benchmark.js naive, scale 0.25, 5,000 hands each, heads-up).** Still nothing
profits from folding, calling, raising or bluffing every river. Honest value betting ("never bluff") beats the maniac
by +340.5 ±64.1 bb/100 (it was +22.0 ±45.3 before secrets) and the station by +43.8 ±8.6 (+42.8 before). The maniac
regression is real: its true habits (never folds the flop, pays off light, plays too many hands) are exactly what value
betting farms, so a player can profit from a maniac without cracking anything. Known weakness, not fixed in this run.
The best-EV follower beats every naive strategy against every archetype (+239 to +1280 bb/100, 500 hands).

**Simulation (simtest.js, default seed).** No invariant violations, including: 40 tables x 4 bots of well-formed,
repeatable secrets; case payouts, stakes, the 20-hand lock and mid-hand settlement keep the chip books balanced
(stacks + gone = buy-ins + bounties); 41 of 41 reads resolved and scored by intent; Mirror beliefs equal the bots'
own estimates (12 of 12); the daily suspect and decks repeat exactly by date and hand number; v3 wallets and v2 tables
migrate (same secrets as a fresh derivation); corrupted case, daily and Film Room saves never crash the game.

---

## Measured results: playtest-v1 (2026-11-12, BEFORE secrets)
These were measured before the secrets changed how the bots play; the realism and naive-strategy rows were re-run
below where marked. All from runs on 2026-11-12 (benchmark.js at scale 1, seeded; bots use 200 deals, grader K=120 R=8).
"±" is one standard error. bb/100 = big blinds won per 100 hands by YOU (positive = you beat the bot).

**Engine tests (test.js).** All 2,598,960 five-card hands land in the textbook counts (high card 1,302,540 · pair
1,098,240 · two pair 123,552 · trips 54,912 · straight 10,200 · flush 5,108 · full house 3,744 · quads 624 · straight
flush 40). Fast evaluator equals the 21-subset method on 30,000 random hands. Shuffle chi-square 24.83 (pass < 35.17).
Beta(3,13) 90% range 5.7%–36.3%.

**Simulation (simtest.js, seed 777, 500 hands in each of 10 modes + 60 Shark hands).** No invariant violations:
chips conserved, 111 side-pot hands, 3,567 pot-limit cap checks, 14,144 graded decisions, 200 leak cards (each backed
by evidence), 9 corrupted/old saves loaded without a crash. The Shark bluffs 30.0% of his bets (target 30.0%) and
defends 50.0% vs a pot-size bet (target 50%).

**(a) Bot realism, 5-handed, 6,000 hands per archetype.** VPIP: nit 11.8% ±0.4 (target 12–20%: just missed),
regular 25.9% ±0.6 (20–28%), maniac 48.1% ±0.6 (35–60%), station 63.2% ±0.6 (40–65%) with PFR 1.6%.
Fold to a bet after the flop: nit 38.6%, regular 35.3%, maniac 19.8%, station 16.2%.

**(b) Naive strategies, heads-up, 20,000 hands each (you vs nit / maniac / station / regular).**
| strategy | nit | maniac | station | regular |
|---|---|---|---|---|
| always fold to bets | −29.0 ±0.4 | −71.3 ±0.2 | −38.4 ±0.5 | −54.9 ±0.4 |
| always call | −52.2 ±2.5 | −307.7 ±12.7 | −43.0 ±2.2 | −137.1 ±5.8 |
| always raise | −2548 ±135 | −3993 ±728 | −2037 ±106 | −3788 ±265 |
| bluff every river | −277.9 ±9.3 | −1641 ±55 | −162.3 ±5.8 | −790.6 ±24.7 |
| never bluff (honest) | −5.8 ±6.1 | +22.0 ±45.3 | **+42.8 ±3.8** | −16.3 ±9.2 |
| best-EV follower (2,000 hands) | +208 ±60 | +1023 ±166 | +592 ±67 | +384 ±67 |
Target "no naive strategy beats a bot by more than 5 bb/100": met everywhere except honest value betting vs the
calling station (+42.8). The best-EV follower beats every naive strategy against every archetype.

**(c) Adaptation, 40 sessions x 500 hands, honest strategy, late-session (hands 401–500) win rate, memory on vs off.**
nit −22.7 ±13.3 vs +80.8 ±37.1 · maniac +161.6 ±137.4 vs +504.8 ±114.6 · station +30.4 ±9.7 vs +42.1 ±27.7 ·
regular +61.4 ±27.8 vs −45.3 ±92.8 (missed; the control is too noisy to tell).

**(d) Variety.** 112 of 120 frozen bot decisions (93.3%) produced at least two different actions in 1,000 tries.

**Grader validation (C3).** Full table: best-EV follower +1283.8 ±238.8 (1,500 hands) vs random −1002.5 ±118.7,
always call −772.4 ±46.7, always fold −21.6 ±0.6 (6,000 hands each). Calibration on 6,514 bets: Brier 0.0532 vs a
no-skill baseline of 0.0664 (predicted 28.8% → observed 28.5%; predicted 48.0% → observed 44.2%). Equity gap vs a
20,000-deal estimate (300 spots): bots 1.31 points, the grader's shortcut 3.24 points.

**Speed (real page, full sizes, 197 decisions).** Grading mean 1.6ms, 90th percentile 2.5ms, worst 71ms.
Bot decision mean 0.4ms. Targets were 150ms and 100ms.


---

## Answers
1. 10/40 = 25%. 2. call x into pot 2x: x/3x. 3. 2/3 = 67%. 4. less risked for the same pot. 5. 0.2·40 − 10 = −2.
6. eq = 10/40 = 25% gives 0.25·40 − 10 = 0. 7. 0.25/N = 0.005² → N = 10,000. 8. ±2.2% noise on each estimate.
9. 0.18/(0.18+0.08) = 69%. 10. its bets are almost always strong, so fold more. 11. 16/6 = 2.67. 12. SE ∝ 1/sqrt(n_eff).
13. 3/16 = 18.75%. 14. few observations leave a lot of uncertainty. 15. 12.5%. 16. multiplying bounds is not a 90%
interval of the product. 17. good. 18. a "mistake" inside the noise would be unfair. 19. −30 points. 20. it only
avoided a loss. 21. it becomes the hard cutoff. 22. the same trick gets different answers. 23. 0.3·sqrt2 = 42%.
24. a 5-way pot would feel like heads-up. 25. 0.85^k < 0.2 → k ≈ 10. 26. moods return to normal instead of drifting
forever. 27. (40 + 2.7)/56 = 76%. 28. 3 hands shouldn't flip a bot's strategy. 29. 0.5/2 = 25%. 30. 1/1.5 = 67%.
31. big pot, big swing relative to its SE. 32. only all-ins are pure luck with known equity. 33. silence beats a wrong
claim. 34. the drop is within normal noise. 35. 1,000. 36. repeatable tests and bug reports. 37. 0.01.
38. predicting the average already scores well. 39. 10/100·100 = 10 bb/100. 40. noise alone can push a mean past 5.
41. 0. 42. 1. 43. ≈ 30%. 44. main 90 (all three), side 100 (the other two).
45. No: Beta(4, 3), P(rate > 45%) = 0.745, still a thin case (under 0.75). 46. 0.75. 47. P(3p - 2) = 0 again: p = 2/3 (the stake is always 2x).
48. ((0.65 - 1)^2 + 0.65^2) / 2 = (0.1225 + 0.4225) / 2 = 0.2725, slightly worse than always saying 50%. 49. 8:2 = 4:1.
50. 20 observations outweigh a prior worth 6 imaginary hands, but not one worth 56. 51. Bots' choices use other random
numbers, so a single stream would drift apart between players; per-hand seeds keep hand #n identical. 52. Session 21
(box 1). 53. No: z is about 1.1 (pooled 4/24), below 1.645, and 12 is tiny.
54. q = max(0, 1 - 0.30 / 0.30) = 0, so the prize is 0.5x the tier's base (a perfect estimate gets 1.5x): a third of the best.
55. 4 x 3 x 1.5 = 18bb (9bb at once, 9bb on proof). 56. 0.35 x 30% + 0.65 x 50% = 43%. 57. w = 0.82 x 0.3 = 0.246:
1 + 3 x 0.15 x 0.246 = x1.11. 58. 2^(-n/150) = 0.1 -> n = 150 x log2(10) = 498 hands. 59. exp(-5) = 0.67%.
60. (40 + 30 x 0.3) / (100 + 30) = 49 / 130 = 37.7%.
61. C(10,8) x 0.3^8 x 0.7^2 = 45 x 0.0000656 x 0.49 = 0.14%. 62. 10 / 0.13 = about 77 hands. 63. 12 x 15^2 / 100 +
40 x 4.5^2 / 100 = 27 + 8.1 = 35.1 on 51 df: p = 0.96, below the fair-deck average of 51, so nothing suspicious (too even,
if anything). 64. fair 0.3 x 150 = 45, price ceil(45 x 1.3) = 59, EV = 45 - 59 = -14 chips. 65. expected 12, spread
sqrt(20 x 0.24) = 2.19, z = (8 - 12) / 2.19 = -1.83: unlucky but ordinary. 66. +15 points and 1.5 / 3.0 = 50% of the
usual time (under 60%): tilted. 67. 2,000 x 1.95 = 3,900. 68. 0.40 + 0.04 + 0.08 = 0.52: steaming (ALL CAPS).
