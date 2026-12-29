// Lap Guard: watches a Browser GP session and says whether each lap looks like a bot or another cheat.
// It only reads the game's state. It sends nothing anywhere and never blocks or bans: use LapGuard.onLap to act on results.
(() => {
  if (window.LapGuard) return;
  const BOTS = {}; // unpacked when a circuit is first needed
  const bots = (id) => BOTS[id] || (BOTS[id] = ((window.LapGuardBots || {})[id] || []).map((b) => ({ ...b, p: b.p.split(" ").map((q) => q.split(",").map((n) => n / 10)) })));
  const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

  // ---- 1. Is anyone touching the controls? Only real device events count, not ones made by a script.
  const keys = new Set(); let touches = 0, tilt = 0, fake = 0, moved = 0, sign = "";
  addEventListener("keydown", (e) => { if (e.isTrusted) keys.add(e.code); else fake++; }, true);
  addEventListener("keyup", (e) => { if (e.isTrusted) keys.delete(e.code); }, true);
  addEventListener("blur", () => { keys.clear(); touches = 0; });
  for (const n of ["touchstart", "touchmove", "touchend", "touchcancel"]) addEventListener(n, (e) => { if (e.isTrusted) { touches = e.touches.length; moved = performance.now(); } else fake++; }, { capture: true, passive: true });
  addEventListener("deviceorientation", (e) => { if (e.isTrusted && e.gamma != null) tilt = moved = performance.now(); });
  function padHeld() {
    try { for (const p of navigator.getGamepads()) if (p && p.connected && (p.buttons.some((b) => b.pressed || b.value > 0.05) || p.axes.some((v) => Math.abs(v) > 0.08))) return true; } catch {}
    return false;
  }
  const touching = () => keys.size > 0 || touches > 0 || padHeld() || performance.now() - tilt < 1000;

  // Notes when any control last changed, so steering can be matched with real movements.
  function controls(now) {
    let q = [...keys].sort().join();
    try { for (const p of navigator.getGamepads()) if (p && p.connected) q += "|" + p.buttons.map((b) => Math.round(b.value * 25)).join() + "/" + p.axes.map((v) => Math.round(v * 25)).join(); } catch {}
    if (q !== sign) { sign = q; moved = now; }
  }
  const native = (f) => { try { return /\[native code\]/.test(Function.prototype.toString.call(f)); } catch { return false; } };
  const replaced = () => [["the clock", performance.now], ["the clock", Date.now], ["the controller reader", navigator.getGamepads], ["the frame timer", window.requestAnimationFrame]].filter(([, f]) => f && !native(f)).map(([n]) => n).filter((n, i, a) => a.indexOf(n) === i);

  // ---- 2. Has the game's driving code been replaced?
  const seen = new WeakMap(), WATCH = ["step", "autoInput", "setSens"];
  function watch(tc) { if (tc && !seen.has(tc)) seen.set(tc, Object.fromEntries(WATCH.map((k) => [k, tc[k]]))); }
  const changed = (tc) => { const o = seen.get(tc); return o ? WATCH.filter((k) => tc[k] !== o[k]) : []; };

  // Car settings a player can't change from the setup menu, and what the physics really uses.
  const LOCKED = ["grip", "power", "tow", "steer"];
  function carState(D) {
    const o = {}; try { const v = D.tc.tune.values, l = D.tc.tune.live; for (const k of LOCKED) if (v && Number.isFinite(v[k])) o[k] = v[k]; if (l && Number.isFinite(l.grip)) o.real = l.grip * 100; } catch {}
    return o;
  }
  const battery = (D) => { try { const e = D.tc.raw.vehicle.ersEnergyJ; return Number.isFinite(e) ? e / 1e6 : null; } catch { return null; } };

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

  // ---- Put together. "cheat" needs direct evidence; anything a real player could also cause is only "look".
  function judge(l, earlier) {
    const why = [], P = points(l.x, l.z, l.v); let score = "clear";
    const look = (t) => { if (score === "clear") score = "look"; why.push(t); }, bot = (t) => { score = "cheat"; why.push(t); };
    const idle = l.gas ? l.idleGas / l.gas : 0;
    if (l.gas > 60 && idle > 0.3) bot("The car was on the throttle with no key, controller or touch for " + Math.round(idle * 100) + "% of the time.");
    if (l.swaps >= 6 && l.blind / l.swaps > 0.6) bot("The car steered from one side to the other " + l.blind + " times while the controls weren't moving.");
    if (l.car.length) bot("The car was changed during the session (" + l.car.join(", ") + ").");
    if (l.charge) bot("The battery jumped up faster than the car can charge it.");
    if (l.length && l.dist < l.length * 0.93) bot("Part of the track was skipped: only " + Math.round(l.dist) + " of " + Math.round(l.length) + " m were driven.");
    if (l.top > 110) look("Very high top speed: " + Math.round(l.top * 3.6) + " km/h.");
    if (l.jumps) look("The car jumped to another place " + l.jumps + " time(s) during the lap.");
    if (l.time && l.real > l.time * 1.15 + 1) look("The lap took " + l.real.toFixed(0) + " s in real time but counted as " + l.time.toFixed(0) + " s: slow motion, or a slow computer.");
    if (l.fake > 3) look("A script sent " + l.fake + " fake key presses or touches.");
    if (l.replaced.length) look("Something replaced " + l.replaced.join(" and ") + " in the browser. Virtual controllers do this too.");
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

  const G = window.LapGuard = { version: "1.1.0", onLap: null, laps: [], watch, judge, compare, points };
  let lap = null, prev = null, cur = null, old = [], first = true;
  const autoOn = () => { const e = document.getElementById("autoTag"); return !!e && !e.classList.contains("hidden"); };
  function frame() {
    requestAnimationFrame(frame);
    let a, D; try { a = window.__apx; D = a && a.S; } catch {}
    if (!D || !D.car || !D.T || !D.tc) return;
    if (!seen.has(D.tc)) { watch(D.tc); D.tc.__guardLate = first && document.readyState === "complete" && performance.now() - born > 5000 && born > 5000; }
    first = false;
    const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now; controls(now);
    if (cur !== D) { cur = D; lap = prev = base = null; old = []; }
    if (a.state === "grid") { lap = prev = null; return; }
    if (a.state !== "drive") return;
    const c = D.car, L = D.T.len;
    if (!base) base = carState(D);
    if (prev != null && prev > L * 0.75 && c.s < L * 0.25 && c.vx > 0) {
      if (lap && lap.x.length > 100) {
        lap.time = a.last || null; lap.fake = fake - lap.fake0; lap.replaced = replaced(); lap.length = L;
        if (!lap.auto && !lap.void) { const r = judge(lap, old), P = r.P; delete r.P; old.push(P); if (old.length > 5) old.shift(); G.laps.push(r); if (G.laps.length > 50) G.laps.shift(); show(r); try { G.onLap && G.onLap(r); } catch (e) { console.error(e); } }
      }
      lap = { circuit: D.c.id, x: [], z: [], v: [], gas: 0, idleGas: 0, changed: [], late: !!D.tc.__guardLate, auto: false, void: false,
        swaps: 0, blind: 0, side: 0, car: [], charge: false, volts: battery(D), dist: 0, top: 0, jumps: 0, real: 0, fake0: fake };
    }
    prev = c.s; if (!lap) return;
    const n = lap.x.length, far = n ? Math.hypot(c.x - lap.x[n - 1], c.z - lap.z[n - 1]) : 0;
    if (far > 40) lap.jumps++; else lap.dist += far;
    lap.real += dt; lap.top = Math.max(lap.top, c.vx);
    lap.x.push(c.x); lap.z.push(c.z); lap.v.push(c.vx);
    const side = c.delta > 0.015 ? 1 : c.delta < -0.015 ? -1 : 0; // which way the front wheels point
    if (side && c.vx > 8) { if (lap.side && side !== lap.side) { lap.swaps++; if (now - moved > 1000) lap.blind++; } lap.side = side; }
    const e = battery(D); if (e != null && lap.volts != null && e - lap.volts > 0.25) lap.charge = true; lap.volts = e;
    if (n % 30 === 0) {
      const s = carState(D), add = (t) => { if (!lap.car.includes(t)) lap.car.push(t); };
      for (const k of LOCKED) if (k in base && k in s && s[k] !== base[k]) add(k + " " + base[k] + " to " + s[k]);
      if ("real" in s && "grip" in s && Math.abs(s.real - s.grip) > 1) add("real grip " + Math.round(s.real) + "%, should be " + Math.round(s.grip) + "%");
    }
    if (autoOn()) lap.auto = true; // the game already refuses to count its own auto drive
    try { if (a.lapClock.valid === false) lap.void = true; } catch {} // off track or put back: the game doesn't count it either
    if (c.thr > 0.3) { lap.gas++; if (!touching()) lap.idleGas++; }
    for (const k of changed(D.tc)) if (!lap.changed.includes(k)) lap.changed.push(k);
  }
  const born = performance.now(); let last = born, base = null;
  requestAnimationFrame(frame);

  // A small box with the last result, for testing. Remove it, or set LapGuard.quiet = true, when building this into the game.
  let box = null; const NAME = { cheat: "Looks like cheating", look: "Worth a look", clear: "Nothing found" }, COLOUR = { cheat: "#d43f3f", look: "#d99a1c", clear: "#4a9a5b" };
  function show(r) {
    if (G.quiet || !document.body) return;
    if (!box) { box = document.createElement("div"); box.id = "lapGuard"; box.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:99999;max-width:320px;padding:8px 12px;border-radius:8px;border-left:5px solid;background:rgba(14,16,22,.9);color:#eee;font:12px/1.4 system-ui,sans-serif;pointer-events:none"; document.body.append(box); }
    box.style.borderLeftColor = COLOUR[r.score]; box.replaceChildren();
    const b = document.createElement("b"); b.textContent = "Lap Guard: " + NAME[r.score] + (r.time ? " (" + r.time.toFixed(3) + " s)" : ""); box.append(b);
    for (const t of r.why) { const d = document.createElement("div"); d.textContent = "• " + t; box.append(d); }
  }
})();
