# Playtesting TELLS with friends

## Sending the game
1. Build the single file (only needed after you change the code):
   - With Node: `node build.js`
   - Without Node (Windows): `powershell -ExecutionPolicy Bypass -File build.ps1`
   This writes `tells.html`: the whole game in one file, no internet needed, no install.
2. Send `tells.html` to your friends (Discord, WhatsApp, email, a USB stick, anything).
3. They save it and double-click it. It opens in their browser and that's it.

Each friend's chips, skill, history and bot reads are saved in **their own browser** (localStorage). Nothing is
sent anywhere. Two friends never share progress, and clearing browser data wipes it. If they open the file from a
different folder or browser, it starts fresh.

Best on a laptop or desktop at 1100px wide or more. Phones will show a "best on a laptop" note.

## Sending your clone to friends
Your clone is a bot fitted from how you play (Ladder button -> **Clones**).
1. Play a few hundred hands first: with a small sample the clone leans toward an average player, and the Clones tab
   says how much of each number is really you ("57% you, 43% average").
2. Give it a name (up to 12 letters) and press **Copy code**. You get a short code like `TELLS-AQJNb...`. Paste it
   into any message. **Copy stats card** adds a one-line summary ("Mo-bot: loose-aggressive, bluffs rivers 31%").
3. Your friend opens TELLS, goes to Ladder -> Clones, pastes the code under "A friend's code" and presses **Seat their
   clone**. It sits at their table (between hands) and plays like you: crack its secrets, take its chips.
4. A typo is caught by the code's checksum ("a character is off"): ask for the code again rather than fixing it by hand.
   Nothing goes over the internet; the code is the whole clone.
Your own past versions are saved every 500 hands and each month: "Sit vs this version" to see if you've improved.

## Tilt Tower: challenge runs and reels
**A challenge run (same seed for everyone):**
1. Play a tower run. While it's going (or right after you bust), press **Challenge code** in the tower panel. You get a code
   like `TT-AQAB...`: it holds the run's seed, its heat mutators, your peak, hands and time, plus a checksum.
2. Send the code. Your friend opens TELLS, clicks **Tower**, pastes it under "Challenge code" and presses **Play this
   challenge**. Their run starts with your seed and your heat. They are dealt the same first cards; once anyone decides
   differently, the cards diverge (the bots' decisions use the same random stream).
3. A typo or an edited number breaks the checksum ("a character is off"). The checksum catches mistakes and casual edits;
   it is not cryptography, so treat scores between friends as honour-system.

**Reels (short vertical videos):**
- **Bluff or not? reel** replays your last hand that had a bot bet in it, freezes on "BLUFF OR NOT? 👇", then reveals the bot's
  cards and its real intent. Saved as a `.webm` video (Chrome / Edge record it with MediaRecorder); browsers without it
  save the reveal frame as a PNG instead.
- **Fall clip** does the same for your biggest fall this run. **Roast card** saves a PNG of your run's real numbers.
- Everything carries a small TELLS watermark and is made on your computer; nothing is uploaded.

**Streaming:** Heat & settings -> Streamer pack. Streamer mode makes text bigger and hides your bankroll, history button
and codes; chroma green puts a key-able green behind the table. **Twitch chat curses**: type your channel name and press
Connect chat. It joins your chat read-only and anonymously (no login, no server, nothing posted). When 3 different viewers
type the same command within 30 seconds it fires, then rests for 60 seconds: `!slowroll`, `!heckle`, `!insurance`,
`!house`. Untick any command to switch it off. **Opening the file directly (file://) may block the connection in some
browsers**; if the status says "error", open TELLS from a web address instead (GitHub Pages, below) and connect again.
The chat parser and vote counting are tested on sample chat lines; the live connection to Twitch was not tested in this build
(the tests never touch the network).

## The friend protocol (about 60-75 minutes over a few days)
Send this with the file. Each step is short; the order matters because it measures whether they got better.

> 1. **Placement (2 minutes).** Open the game, click **Film Room**, take the 12-spot placement test.
> 2. **Three daily cases** (on three different days, about 15 minutes each). Click the **#n** button for today's
>    suspect. Play until you crack it or run out of hands, then **Copy result** and send me the line.
> 3. **Three Film Room sessions** (about 5 minutes each), any time after a daily case.
> 4. **Retest (2 minutes).** Film Room, Scouting report, **Retest**. Screenshot the "before and after" table.
> 5. Then tell me: Did it feel like normal poker or homework? Which secret did you crack first, and how did you know?
>    Did any accusation feel unfair? Did you use the Bluff / Has it chips? Did the Mirror change how you played?
> 6. Anything broke: **HUD -> Send feedback** and paste what it copies.

### What to record for each friend
| Measure | Where it comes from |
|---|---|
| Read accuracy | The "Reads r/n" part of each daily share line, and Session Wrapped ("Your reads", with calibration) |
| Hands to crack | Each daily share line ("Cracked x/y in h hands"); Wrapped shows the average per secret |
| Retest change | The Scouting report's before/after table: overall row and any skill with 5+ spots on both sides |
| Wrong accusations | Case files (footer) and Wrapped ("wrong calls") |

Be honest when you summarise: 12 spots before and 12 after is a small sample. The table says "not enough data"
for most single skills, and even the overall row needs a z above 1.645 before you can call it real improvement.
The simulated student in benchmark.js showed no measurable change after 6 sessions, so real people are the test.

**Send feedback** (in the HUD menu) copies a plain-text report: version, browser, table seed, settings, the bots'
hidden traits, the last 10 hands with every graded decision, and any errors the page caught. If something breaks,
a small "Something broke: Copy report" note appears at the bottom; clicking it copies the same report.

## Putting it on GitHub Pages (do this yourself)
This gives you a link like `https://YOURNAME.github.io/tells/` instead of a file.
1. Create a free account at github.com if you don't have one.
2. Click **New repository**. Name it `tells`. Set it to **Public**. Click **Create repository**.
3. On the new repository page click **uploading an existing file**. Drag in `tells.html`.
4. Rename it on upload, or afterwards: open the file, click the pencil, change the name to `index.html`, commit.
   (GitHub Pages serves `index.html` at the site root.)
5. Click **Commit changes**.
6. Go to **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, branch
   `main`, folder `/ (root)`. Click **Save**.
7. Wait a minute or two, refresh the Pages settings page, and it shows your link. Open it to check.
8. To update later: upload a new `tells.html` renamed to `index.html` over the old one.

Progress is still saved per browser, per site: the GitHub Pages version and a local `tells.html` keep separate saves.
