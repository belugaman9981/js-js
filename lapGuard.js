// Lap Guard: watches a Browser GP session and says whether each lap looks driven by a bot.
// It only reads the game's state. It sends nothing anywhere and never blocks or bans: use LapGuard.onLap to act on results.
(() => {
  if (window.LapGuard) return;
  const BOTS = {}; // unpacked when a circuit is first needed
  const bots = (id) => BOTS[id] || (BOTS[id] = ((window.LapGuardBots || {})[id] || []).map((b) => ({ ...b, p: b.p.split(" ").map((q) => q.split(",").map((n) => n / 10)) })));
  const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

  // ---- 1. Is anyone touching the controls? Only real device events count, not ones made by a script.
  const keys = new Set(); let touches = 0, tilt = 0;
  addEventListener("keydown", (e) => { if (e.isTrusted) keys.add(e.code); }, true);
  addEventListener("keyup", (e) => { if (e.isTrusted) keys.delete(e.code); }, true);
  addEventListener("blur", () => { keys.clear(); touches = 0; });
  for (const n of ["touchstart", "touchmove", "touchend", "touchcancel"]) addEventListener(n, (e) => { if (e.isTrusted) touches = e.touches.length; }, { capture: true, passive: true });
  addEventListener("deviceorientation", (e) => { if (e.isTrusted && e.gamma != null) tilt = performance.now(); });
  function padHeld() {
    try { for (const p of navigator.getGamepads()) if (p && p.connected && (p.buttons.some((b) => b.pressed || b.value > 0.05) || p.axes.some((v) => Math.abs(v) > 0.08))) return true; } catch {}
    return false;
  }
  const touching = () => keys.size > 0 || touches > 0 || padHeld() || performance.now() - tilt < 1000;

  // ---- 2. Has the game's driving code been replaced?
  const seen = new WeakMap(), WATCH = ["step", "autoInput", "setSens"];
  function watch(tc) { if (tc && !seen.has(tc)) seen.set(tc, Object.fromEntries(WATCH.map((k) => [k, tc[k]]))); }
  const changed = (tc) => { const o = seen.get(tc); return o ? WATCH.filter((k) => tc[k] !== o[k]) : []; };

  // ---- 3. Does the lap follow a known bot's line, or repeat an earlier lap?
  function points(X, Z, V, step = 20) {
    const o = [[X[0], Z[0], V[0]]]; let a = 0;
    for (let i = 1; i < X.length; i++) {
      const L = Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]); if (L < 1e-6) continue;
      let p = 0;
      while (a + L - p >= step) { p += step - a; const f = p / L; o.push([X[i - 1] + (X[i] - X[i - 1]) * f, Z[i - 1] + (Z[i] - Z[i - 1]) * f, V[i - 1] + (V[i] - V[i - 1]) * f]); a = 0; }
      a += L - p;
    }
    return o;
  }
  function compare(P, Q) {
    const n = Q.length, D = []; let j = 0, b0 = Infinity;
    Q.forEach((q, k) => { const e = (q[0] - P[0][0]) ** 2 + (q[1] - P[0][1]) ** 2; if (e < b0) { b0 = e; j = k; } });
    for (const [x, z] of P) {
      let e0 = Infinity, k0 = j;
      for (let k = j - 3; k < j + 6; k++) {
        const a = Q[(k + n) % n], c = Q[(k + 1 + n) % n], dx = c[0] - a[0], dz = c[1] - a[1], L = dx * dx + dz * dz; if (L < 1 || L > 3000) continue;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L)), e = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
        if (e < e0) { e0 = e; k0 = k; }
      }
      if (e0 < 30) j = (k0 + n) % n;
      D.push(Math.min(e0, 999));
    }
    return { off: median(D), share: D.filter((d) => d < 0.4).length / D.length };
  }

  // ---- Put together. "bot" needs direct evidence; anything a real player could also cause is only "look".
  function judge(l, earlier) {
    const why = [], P = points(l.x, l.z, l.v); let score = "clear";
    const look = (t) => { if (score === "clear") score = "look"; why.push(t); }, bot = (t) => { score = "bot"; why.push(t); };
    const idle = l.gas ? l.idleGas / l.gas : 0;
    if (l.gas > 60 && idle > 0.3) bot("The car was on the throttle with no key, controller or touch for " + Math.round(idle * 100) + "% of the time.");
    let best = null;
    for (const b of bots(l.circuit)) { const m = compare(P, b.p); if (!best || m.share > best.share) best = { ...m, name: b.name, fromPlayer: !!b.fromPlayer }; }
    if (best && best.off < 0.3 && best.share >= 0.85) {
      const t = "Follows a known bot's line (" + best.name + ") for " + Math.round(best.share * 100) + "% of the lap.";
      if (best.fromPlayer) look(t + " That line was learned from a real player's lap, so this alone proves nothing."); else bot(t);
    }
    if (l.changed.length) look("The game's driving code was replaced (" + l.changed.join(", ") + "). Some add-ons do this without driving.");
    if (l.late) look("Lap Guard started after the car was loaded, so changes made before that can't be seen.");
    if (earlier.some((q) => { const m = compare(P, q); return m.off < 0.1 && m.share >= 0.97; })) look("Almost exactly the same line as an earlier lap.");
    return { score, why, circuit: l.circuit, time: l.time, idle: +idle.toFixed(2), line: best && { name: best.name, off: +best.off.toFixed(2), share: +best.share.toFixed(2) }, P };
  }

  const G = window.LapGuard = { version: "1.0.0", onLap: null, laps: [], watch, judge, compare, points };
  let lap = null, prev = null, cur = null, old = [], first = true;
  const autoOn = () => { const e = document.getElementById("autoTag"); return !!e && !e.classList.contains("hidden"); };
  function frame() {
    requestAnimationFrame(frame);
    let a, D; try { a = window.__apx; D = a && a.S; } catch {}
    if (!D || !D.car || !D.T || !D.tc) return;
    if (!seen.has(D.tc)) { watch(D.tc); D.tc.__guardLate = first && document.readyState === "complete" && performance.now() - born > 5000 && born > 5000; }
    first = false;
    if (cur !== D) { cur = D; lap = prev = null; old = []; }
    if (a.state === "grid") { lap = prev = null; return; }
    if (a.state !== "drive") return;
    const c = D.car, L = D.T.len;
    if (prev != null && prev > L * 0.75 && c.s < L * 0.25 && c.vx > 0) {
      if (lap && lap.x.length > 100) {
        lap.time = a.last || null;
        if (!lap.auto) { const r = judge(lap, old), P = r.P; delete r.P; old.push(P); if (old.length > 5) old.shift(); G.laps.push(r); if (G.laps.length > 50) G.laps.shift(); show(r); try { G.onLap && G.onLap(r); } catch (e) { console.error(e); } }
      }
      lap = { circuit: D.c.id, x: [], z: [], v: [], gas: 0, idleGas: 0, changed: [], late: !!D.tc.__guardLate, auto: false };
    }
    prev = c.s; if (!lap) return;
    lap.x.push(c.x); lap.z.push(c.z); lap.v.push(c.vx);
    if (autoOn()) lap.auto = true; // the game already refuses to count its own auto drive
    if (c.thr > 0.3) { lap.gas++; if (!touching()) lap.idleGas++; }
    for (const k of changed(D.tc)) if (!lap.changed.includes(k)) lap.changed.push(k);
  }
  const born = performance.now();
  requestAnimationFrame(frame);

  // A small box with the last result, for testing. Remove it, or set LapGuard.quiet = true, when building this into the game.
  let box = null; const NAME = { bot: "Looks like a bot", look: "Worth a look", clear: "Nothing found" }, COLOUR = { bot: "#d43f3f", look: "#d99a1c", clear: "#4a9a5b" };
  function show(r) {
    if (G.quiet || !document.body) return;
    if (!box) { box = document.createElement("div"); box.id = "lapGuard"; box.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:99999;max-width:320px;padding:8px 12px;border-radius:8px;border-left:5px solid;background:rgba(14,16,22,.9);color:#eee;font:12px/1.4 system-ui,sans-serif;pointer-events:none"; document.body.append(box); }
    box.style.borderLeftColor = COLOUR[r.score]; box.replaceChildren();
    const b = document.createElement("b"); b.textContent = "Lap Guard: " + NAME[r.score] + (r.time ? " (" + r.time.toFixed(3) + " s)" : ""); box.append(b);
    for (const t of r.why) { const d = document.createElement("div"); d.textContent = "• " + t; box.append(d); }
  }
})();
