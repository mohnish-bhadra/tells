// Reel maker test in a real browser page (canvas, PNG export, MediaRecorder). Run: powershell -ExecutionPolicy Bypass -File reeltest.ps1
// It loads after app.js on the real page, draws a replay on a 1080x1920 canvas, checks the frames really have pixels,
// exports the PNG, records a short webm when MediaRecorder exists, and writes the results into <pre id="errdump">.
(function () {
  const out = [], T = window.Tells;
  let fails = 0;
  const check = (c, m) => { out.push((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
  const finish = () => { const p = document.createElement('pre'); p.id = 'errdump'; p.textContent = out.join('\n') + '\nEXIT CODE ' + (fails ? 1 : 0); document.body.appendChild(p); };
  try {
    const rp = { names: ['You', 'Rico'], hero: [48, 44], vName: 'Rico', villain: [1, 22], board: [8, 17, 26, 35, 40],
      steps: [{ st: 0, who: 'Rico', text: 'bets' }, { st: 0, who: 'You', me: true, text: 'calls' }, { st: 1, who: 'Rico', text: 'bets' }, { st: 1, who: 'You', me: true, text: 'calls' }, { st: 3, who: 'Rico', text: 'bets' }],
      bluff: true, vStr: 0.31, vHand: 'high card', delta: -40, pot: 80 };
    const c = document.createElement('canvas'); c.width = T.REEL.w; c.height = T.REEL.h;
    const x = c.getContext('2d');
    const lit = () => { const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] > 200 && d[i + 1] > 170) n++; return n; };
    T.drawReel(x, rp, 0.1, 'bluff'); const a = lit();
    T.drawReel(x, rp, rp.steps.length * T.REEL.step + 0.5, 'bluff'); const b = lit();
    T.drawReel(x, rp, T.reelLen(rp), 'bluff'); const png = c.toDataURL('image/png');
    check(c.width === 1080 && c.height === 1920, 'reel canvas is vertical 1080x1920');
    check(a > 50 && b > a, `frames have pixels, and the "BLUFF OR NOT?" freeze adds its banner (${a} -> ${b} maize samples)`);
    check(/^data:image\/png;base64,/.test(png) && png.length > 20000, `PNG export works (${png.length} chars)`);
    const hasRec = !!c.captureStream && typeof MediaRecorder !== 'undefined';
    out.push('info MediaRecorder ' + (hasRec ? 'available' : 'missing: the PNG fallback is used'));
    if (!hasRec) return finish();
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' }), parts = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = () => { const size = parts.reduce((s, p) => s + p.size, 0); check(size > 0, `webm recording produced ${size} bytes`); finish(); };
    rec.start(100); const t0 = performance.now();
    const tick = () => { const t = (performance.now() - t0) / 1000; T.drawReel(x, rp, t * 4, 'bluff'); if (t < 1.2) setTimeout(tick, 33); else rec.stop(); };
    tick();
  } catch (e) { check(false, 'reel test crashed: ' + (e && e.stack || e)); finish(); }
})();
