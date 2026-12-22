/* DREAM: a generative meditation visualiser for the LinnStrument's LEDs.
 *
 * Every frame each pad gets a value from a pattern field f(x, y, t) around the center; the value, cut
 * into bands, picks colors from the current palette in turn, so bands of color flow through the shapes.
 * Patterns are built at random from families (spirals, rings, rotating squares and diamonds, plasma,
 * Julia-set fractals, interference, roses, tunnels, and lines: turning and breathing stripes, blinds that
 * open and close, woven lines, zigzags), each with random parameters, and wrapped at random
 * in a kaleidoscope fold and/or a swirl; speeds and the center drift slowly, so it rarely repeats.
 * Palettes are drawn from the LEDs' colors as harmonies (neighbors, opposites, triads, rainbow),
 * sometimes with dark gaps or a white highlight.
 * Changes are never a hard cut: each pad switches at its own moment along a sweep (from the center,
 * from the edges, side to side, around, or as sparkles), so new colors and shapes grow in smoothly.
 *
 * Touch zones (two columns at each end): upper left = new colors, lower left = new pattern, upper right = faster,
 * lower right = slower. The middle is water: a touch makes waves that run out from the finger, stronger the
 * harder the strike and the press; a finger moving across sends them ahead of it, like a wake.
 * SPLIT (green) opens the menu. Colors also change on their own every 20-45 s, patterns every 40-80 s.
 * Presets: the six upper column-0 buttons (c0r8..c0r3). Hold one 2 s to store the current pattern, colors and
 * speed (it blinks, then stays lit in its rainbow color); tap it to bring the preset back, grown in like any change.
 * A pattern is rebuilt exactly from its seed, so a preset is just { seed, colors, speed } in the browser's storage.
 * Sound (optional): with a tab or microphone chosen on the page (core/audioin.js, shared with Bands) the patterns
 * follow the music, gently: each beat pushes the flow a little forward (a smooth surge, not a jump), and louder
 * passages flow somewhat faster than quiet ones (compared with the music's own recent level, so any input
 * volume works). 'Lively' also sends a soft ring out from the center on the stronger beats.
 */
'use strict';
const Dream = (() => {
  const { ROWS, C } = LS;
  const RING = [C.RED, C.ORANGE, C.YELLOW, C.LIME, C.GREEN, C.CYAN, C.BLUE, C.MAGENTA, C.PINK];
  const BANDS = 2.5;                         // color bands per unit of pattern value: keeps bands about 1-3 pads wide
  const FRAME_MS = 80;                       // 12.5 frames a second: well within the LED update rate
  const PATTERN_FADE_MS = 3200, PALETTE_FADE_MS = 2600;
  const MENU = { top: ['resume', null, null], bottom: ['mute', 'games', 'exit'] };
  const TAU = Math.PI * 2;
  // Random source: Math.random, or a seeded generator while a pattern is built from its seed.
  let rnd = Math.random;
  const seeded = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const R = (a, b) => a + rnd() * (b - a);
  const RI = (a, b) => Math.floor(R(a, b + 1));
  const pick = a => a[Math.floor(rnd() * a.length)];
  const sgn = () => (rnd() < 0.5 ? -1 : 1);
  const SPEED_MIN = 0.25, SPEED_MAX = 4, SPEED_STEP = 1.3;
  const PRESET_ROWS = [7, 6, 5, 4, 3, 2];         // c0r8 .. c0r3 (SPLIT is the menu)
  const SIDE = 2;                                 // width of the control zones at each end
  // Waves: rings running out from a touch at WAVE_SPEED pads/s, WAVE_LEN pads apart, with a few ripples
  // behind the front (WAVE_TRAIL pads); they fade smoothly to nothing in WAVE_LIFE_MS and run off the edges
  const WAVE_SPEED = 3.5, WAVE_LEN = 2.6, WAVE_WIDTH = 1.1, WAVE_TRAIL = 2.2, WAVE_LIFE_MS = 7000, MAX_WAVES = 96;
  const EMIT_MS = 110, PRESS_EMIT_MS = 380;
  const HOLD_MS = 2000, SAVED_BLINK_MS = 1000;
  const STORE = 'lsgames.dream.presets';
  const frac = v => v - Math.floor(v);
  // Sound response. Beats: a rise of the low (40-250 Hz) or mid (250 Hz-4 kHz) band over its own recent average.
  const REACT = ['off', 'gentle', 'lively'];
  const BEAT_DB = 5, REARM_DB = 2, BEAT_GAP_MS = 250, SILENCE_DB = -62;
  const AVG_MS = 800;                        // the bands' recent average (beats stand out from it)
  const SMOOTH_MS = 35;                      // band power smoothing before looking for beats
  const PULSE_MS = 180;                      // a beat's surge dies away with this time constant
  const SURGE = { gentle: 1.6, lively: 2.6 };  // pattern time a full-strength beat adds: SURGE * 0.18 s
  const LOUD_MS = 2500, REF_MS = 20000;      // loudness now vs the music's own level over the last 20 s
  const SPEED_SPAN = { gentle: [0.8, 1.2], lively: [0.7, 1.3] };   // quiet .. loud; steady music: 1
  const RING_EVERY_MS = 400;

  /* ---- pattern families: each returns { name, f(x, y, t) } with random parameters; x, y in pads from the center */
  const FAMILIES = {
    spiral() {
      const k = RI(1, 5), s = R(0.07, 0.3) * sgn(), w = R(0.15, 0.5) * sgn();
      return { name: `${k}-arm spiral`, f: (x, y, t) => k * Math.atan2(y, x) / TAU + Math.hypot(x, y) * s - t * w };
    },
    rings() {
      const e = R(0.45, 1.3), s = R(0.12, 0.35), w = R(0.2, 0.6) * sgn();
      return { name: 'rings', f: (x, y, t) => Math.hypot(x * e, y) * s - t * w };
    },
    squares() {
      const diamond = rnd() < 0.4, a = R(0.6, 1.4), s = R(0.12, 0.35), rw = R(0.1, 0.45) * sgn(), w = R(0.15, 0.5) * sgn();
      return { name: diamond ? 'turning diamonds' : 'turning squares', f: (x, y, t) => {
        const c = Math.cos(t * rw), n = Math.sin(t * rw), u = (x * c - y * n) * a, v = x * n + y * c;
        return (diamond ? Math.abs(u) + Math.abs(v) : Math.max(Math.abs(u), Math.abs(v))) * s - t * w;
      } };
    },
    plasma() {
      const p = Array.from({ length: 4 }, () => [R(0.15, 0.55), R(0.2, 0.8) * sgn()]), k = R(0.6, 1.4);
      return { name: 'plasma', f: (x, y, t) => k * (Math.sin(x * p[0][0] + t * p[0][1]) + Math.sin(y * p[1][0] * 1.6 + t * p[1][1])
        + Math.sin((x + y) * p[2][0] + t * p[2][1]) + Math.sin(Math.hypot(x, y) * p[3][0] * 1.5 - t * p[3][1])) / 4 };
    },
    julia() {
      const a0 = R(0, TAU), w = R(0.02, 0.06) * sgn(), rad = R(0.72, 0.79), zoom = R(0.08, 0.13), period = R(3.5, 6), flow = R(0.1, 0.3);
      return { name: 'Julia fractal', f: (x, y, t) => {
        const cr = rad * Math.cos(a0 + t * w), ci = rad * Math.sin(a0 + t * w);
        let zr = x * zoom, zi = y * zoom * 1.4, i = 0;
        for (; i < 28 && zr * zr + zi * zi < 16; i++) { const q = zr * zr - zi * zi + cr; zi = 2 * zr * zi + ci; zr = q; }
        // smooth escape count: contours instead of one step per iteration
        const mu = i < 28 ? i + 1 - Math.log2(Math.log2(zr * zr + zi * zi) / 2) : 28;
        return mu / period - t * flow;
      } };
    },
    interference() {
      const d = R(2, 6), w1 = R(0.1, 0.35), s = R(0.18, 0.35), w = R(0.2, 0.5) * sgn(), sum = rnd() < 0.5;
      return { name: 'interference', f: (x, y, t) => {
        const ax = d * Math.cos(t * w1), ay = 1.5 * Math.sin(t * w1 * 1.3);
        const r1 = Math.hypot(x - ax, y - ay), r2 = Math.hypot(x + ax, y + ay);
        return (sum ? r1 + r2 : r1 - r2) * s - t * w;
      } };
    },
    rose() {
      const k = RI(2, 7), s = R(0.12, 0.3), amp = R(0.25, 0.7), w = R(0.15, 0.45) * sgn(), w2 = R(0.2, 0.8) * sgn();
      return { name: `${k}-petal rose`, f: (x, y, t) => Math.hypot(x, y) * s + amp * Math.cos(k * Math.atan2(y, x) + t * w2) - t * w };
    },
    stripes() {
      const a0 = R(0, Math.PI), rw = rnd() < 0.65 ? R(0.05, 0.3) * sgn() : 0, s0 = R(0.15, 0.4);
      const ba = R(0.3, 0.75), bw = R(0.1, 0.35), w = R(0.15, 0.5) * sgn();
      return { name: rw ? 'turning stripes' : 'breathing stripes', f: (x, y, t) => {
        const a = a0 + t * rw, u = x * Math.cos(a) + y * Math.sin(a);
        return u * s0 * (1 + ba * Math.sin(t * bw)) - t * w;       // the stripes grow thicker and thinner
      } };
    },
    blinds() {
      const a0 = pick([0, Math.PI / 2, R(0, Math.PI)]), rw = rnd() < 0.35 ? R(0.03, 0.15) * sgn() : 0;
      const P = R(2.5, 5), bw = R(0.15, 0.45), w = R(0.05, 0.25) * sgn();
      return { name: 'blinds', f: (x, y, t) => {
        const a = a0 + t * rw, u = (x * Math.cos(a) + y * Math.sin(a)) / P - t * w;
        // the slats open and close: the bands inside each slat widen and narrow in turn
        return u + 0.95 * Math.sin(t * bw) * Math.sin(TAU * u) / TAU;
      } };
    },
    woven() {
      const a0 = R(0, Math.PI), da = pick([Math.PI / 2, Math.PI / 3, R(0.3, 1.2)]), rw = R(0.03, 0.2) * sgn();
      const s1 = R(0.4, 0.9), s2 = R(0.4, 0.9), w1 = R(0.3, 0.9) * sgn(), w2 = R(0.3, 0.9) * sgn(), k = R(0.6, 1.1);
      return { name: 'woven lines', f: (x, y, t) => {
        const a = a0 + t * rw, u1 = x * Math.cos(a) + y * Math.sin(a), u2 = x * Math.cos(a + da) + y * Math.sin(a + da);
        return k * (Math.sin(u1 * s1 - t * w1) + Math.sin(u2 * s2 - t * w2));
      } };
    },
    zigzag() {
      const a0 = pick([0, Math.PI / 2, R(0, Math.PI)]), P = R(2, 5), amp = R(0.6, 1.6), bw = R(0.1, 0.4), s = R(0.2, 0.4), w = R(0.2, 0.5) * sgn();
      return { name: 'zigzag', f: (x, y, t) => {
        const u = x * Math.cos(a0) + y * Math.sin(a0), v = -x * Math.sin(a0) + y * Math.cos(a0);
        const tri = Math.abs(frac(v / P + t * 0.05) - 0.5) * 2 - 0.5;          // -0.5..0.5, a triangle wave across
        return (u + amp * P * Math.sin(t * bw) * tri) * s - t * w;            // the zigzag sharpens and flattens
      } };
    },
    tunnel() {
      const k = RI(0, 4), s = R(1.2, 3.5), w = R(0.3, 0.8);
      return { name: k ? `${k}-twist tunnel` : 'tunnel', f: (x, y, t) => s / (Math.hypot(x, y * 1.3) + 0.6) + k * Math.atan2(y, x) / TAU - t * w };
    },
  };

  // A full pattern, rebuilt exactly from its seed: a family plus random wrappers (kaleidoscope fold, swirl)
  // and a wandering, turning center.
  function makePattern(seed) {
    rnd = seeded(seed);
    try { return buildPattern(seed); } finally { rnd = Math.random; }
  }
  // A new pattern, usually of another family than `avoid`.
  function randomPattern(avoid) {
    let p;
    do p = makePattern(Math.floor(Math.random() * 2 ** 31)); while (p.fam === avoid && Math.random() < 0.85);
    return p;
  }
  function buildPattern(seed) {
    const fam = pick(Object.keys(FAMILIES));
    const base = FAMILIES[fam]();
    const fold = rnd() < 0.35 ? RI(3, 8) : 0;
    const swirl = rnd() < 0.3 ? R(0.08, 0.3) * sgn() : 0;
    const spin = rnd() < 0.5 ? R(0.05, 0.25) * sgn() : 0;
    const wx = R(0.03, 0.09), wy = R(0.04, 0.11), ax = R(0, 3), ay = R(0, 1.2), px = R(0, TAU), py = R(0, TAU);
    const f = (x, y, t) => {
      x -= ax * Math.sin(t * wx + px); y -= ay * Math.sin(t * wy + py);
      if (spin || swirl || fold) {
        let r = Math.hypot(x, y), th = Math.atan2(y, x) + t * spin + r * swirl;
        if (fold) { const seg = TAU / fold; th = Math.abs(frac(th / seg + 0.5) - 0.5) * seg; }
        x = r * Math.cos(th); y = r * Math.sin(th);
      }
      return base.f(x, y, t);
    };
    const name = base.name + (fold ? `, ${fold}-fold kaleidoscope` : '') + (swirl ? ', swirled' : '');
    return { fam, f, name, seed };
  }

  // A palette of LED colors in harmony; sometimes with dark gaps or a white highlight.
  function makePalette(avoidKey) {
    let p, kind;
    do {
      const h = RI(0, RING.length - 1), at = i => RING[((h + i) % RING.length + RING.length) % RING.length];
      kind = pick(['neighbors', 'neighbors', 'opposites', 'triad', 'rainbow', 'duo']);
      switch (kind) {
        case 'neighbors': { const n = RI(3, 4); p = Array.from({ length: n }, (_, i) => at(i)); break; }
        case 'opposites': p = [at(0), at(1), at(4), at(5)]; break;
        case 'triad': p = [at(0), at(3), at(6)]; break;
        case 'rainbow': p = sgn() > 0 ? RING.slice() : RING.slice().reverse(); break;
        case 'duo': p = [at(0), at(RI(3, 5))]; break;
      }
      if (kind !== 'rainbow' && p.length > 2 && Math.random() < 0.5) p = p.concat(p.slice(1, -1).reverse());   // back and forth: no hard seam
      const extra = Math.random();
      if (extra < 0.35) p = p.flatMap(c => [c, c, C.OFF]).slice(0, -1).concat([C.OFF]);   // dark gaps between bands
      else if (extra < 0.5) p = p.concat([C.WHITE]);
    } while (p.join() === avoidKey);
    return { colors: p, kind, key: p.join() };
  }

  // Order in which pads switch during a change (0..1 per pad).
  function makeSweep(N) {
    const kind = pick(['out', 'in', 'side', 'around', 'sparkle']), dir = sgn(), cx = (1 + N) / 2, maxR = Math.hypot(N / 2, 4);
    const map = new Float32Array((N + 1) * ROWS);
    for (let c = 1; c <= N; c++) for (let r = 0; r < ROWS; r++) {
      const x = c - cx, y = r - 3.5, n = Math.random() * 0.15;
      let v;
      switch (kind) {
        case 'out': v = Math.hypot(x, y) / maxR; break;
        case 'in': v = 1 - Math.hypot(x, y) / maxR; break;
        case 'side': v = dir > 0 ? (c - 1) / N : 1 - (c - 1) / N; break;
        case 'around': v = frac(Math.atan2(y, x) / TAU + 0.5); break;
        default: v = Math.random();
      }
      map[c * ROWS + r] = Math.min(0.999, v * 0.85 + n);
    }
    return map;
  }

  class DreamGame {
    constructor() {
      this.id = 'dream'; this.title = 'Dream'; this.rotatedView = false; this.wantsX = true; this.wantsZ = true;
      this.t = 0; this.lastReal = performance.now();
      try { this.presets = JSON.parse(localStorage.getItem(STORE)) || []; } catch (e) { this.presets = []; }
      let rc = null;
      try { rc = localStorage.getItem('lsgames.dream.react'); } catch (e) {}
      this.react = REACT.includes(rc) ? rc : 'gentle';
      this.ear = null;
    }
    configure({ react }) {
      if (!REACT.includes(react)) return;
      this.react = react;
      try { localStorage.setItem('lsgames.dream.react', react); } catch (e) {}
    }
    get hearing() { return this.react !== 'off' && AudioIn.listening; }
    setGeometry(geo) {
      this.N = geo.N; this.frame = new Uint8Array((geo.N + 1) * ROWS).fill(C.OFF); this.nextFrame = 0;
    }
    // 'colors' | 'pattern' | 'faster' | 'slower' | 'water' for a pad in columns 1..N
    zoneAt(c, r) {
      if (c <= SIDE) return r >= 4 ? 'colors' : 'pattern';
      if (c > this.N - SIDE) return r >= 4 ? 'faster' : 'slower';
      return 'water';
    }
    cellZone(c, r) { return c === 0 ? (PRESET_ROWS.includes(r) ? 'pad' : 'system') : this.zoneAt(c, r) === 'water' ? 'ctrl' : 'pad'; }
    cellTitle(c, r) {
      if (c === 0) return PRESET_ROWS.includes(r) ? `Preset ${PRESET_ROWS.indexOf(r) + 1}: tap to recall, hold 2 s to store` : '';
      return { colors: 'Tap: new colors', pattern: 'Tap: new pattern', faster: 'Tap: faster', slower: 'Tap: slower', water: 'Touch: make waves (press harder, or move, for more)' }[this.zoneAt(c, r)];
    }
    labels() { return [[1, SIDE, '↑ colors ↓ pattern'], [SIDE + 1, this.N - SIDE, 'water: touch to make waves'], [this.N - SIDE + 1, this.N, '↑ faster ↓ slower']]; }

    start() {
      this.vt = R(0, 500);                     // pattern time: runs at a slowly breathing speed
      this.pattern = randomPattern(); this.oldPattern = null;
      this.palette = makePalette(); this.oldPalette = null;
      this.patternAt = -1e9; this.paletteAt = -1e9;
      this.speed = 1; this.targetSpeed = 1;
      this.nextPatternAuto = this.t + R(40000, 80000); this.nextPaletteAuto = this.t + R(20000, 45000);
      this.holds = new Map(); this.savedAt = new Map(); this.recalledAt = new Map();
      this.waves = []; this.fingers = new Map(); this.lifted = [];
      this.paused = false; this.exitHold = null;
      this.pulse = 0; this.soundSpeed = 1; this.beats = 0;
      this.state = 'play';
    }
    setPattern(p) {
      this.oldPattern = this.pattern; this.pattern = p;
      this.patternSweep = makeSweep(this.N); this.patternAt = this.t;
      this.nextPatternAuto = this.t + R(40000, 80000);
    }
    setPalette(pal) {
      this.oldPalette = this.palette; this.palette = pal;
      this.paletteSweep = makeSweep(this.N); this.paletteAt = this.t;
      this.nextPaletteAuto = this.t + R(20000, 45000);
    }
    newPattern() { this.setPattern(randomPattern(this.pattern.fam)); }
    newPalette() { this.setPalette(makePalette(this.palette.key)); }
    changeSpeed(f) {
      this.targetSpeed = Math.min(SPEED_MAX, Math.max(SPEED_MIN, this.targetSpeed * f));
      LS.sound.tone(440 * Math.sqrt(this.targetSpeed), 120, { type: 'sine', vol: .22 });
    }

    /* ---- presets */
    savePresets() { try { localStorage.setItem(STORE, JSON.stringify(this.presets)); } catch (e) {} }
    store(i) {
      this.presets[i] = { seed: this.pattern.seed, colors: this.palette.colors.slice(), kind: this.palette.kind, speed: this.targetSpeed };
      this.savePresets(); this.savedAt.set(i, performance.now());
      LS.sfx('confirm');
    }
    recall(i) {
      const p = this.presets[i];
      if (!p) { LS.sfx('back'); return; }
      LS.sfx('dreamShape');
      this.recalledAt.set(i, performance.now());
      if (p.seed !== this.pattern.seed) this.setPattern(makePattern(p.seed));
      if (p.colors.join() !== this.palette.key) this.setPalette({ colors: p.colors.slice(), kind: p.kind, key: p.colors.join() });
      this.targetSpeed = p.speed;
    }

    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() {}
    menuKind() { return this.paused ? 'pause' : null; }
    menuSquares() { return LS.menu.squares((1 + this.N) / 2, MENU); }

    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.state !== 'play') return;
      // a column-0 button held 2 s stores a preset (works while paused too)
      for (const [i, h] of this.holds) if (!h.done && now - h.t >= HOLD_MS) { h.done = true; this.store(i); }
      if (this.paused) return;
      this.t += dt;
      this.speed += (this.targetSpeed - this.speed) * Math.min(1, dt / 400);      // glide to a new speed
      this.listen(dt);
      this.vt += dt / 1000 * this.speed * (0.8 + 0.35 * Math.sin(this.t / 23000) + 0.15 * Math.sin(this.t / 7100)) * this.soundSpeed;
      this.vt += dt / 1000 * this.speed * this.pulse * (SURGE[this.react] || 0);     // the beat's surge
      if (this.t >= this.nextPatternAuto) this.newPattern();
      if (this.t >= this.nextPaletteAuto) this.newPalette();
      this.emitWaves();
      if (this.t >= this.nextFrame) { this.nextFrame = this.t + FRAME_MS; this.compute(); }
    }
    /* ---- sound: beats push the flow, loudness sets its pace (all smoothed: it follows, never jumps) */
    listen(dt) {
      const an = this.hearing ? AudioIn.fast : null;
      this.pulse *= Math.exp(-dt / PULSE_MS);
      if (!an) { this.soundSpeed += (1 - this.soundSpeed) * Math.min(1, dt / 1500); this.ear = null; return; }
      const e = this.ear && this.ear.an === an ? this.ear : (this.ear = { an, spec: new Float32Array(an.frequencyBinCount),
        pl: 0, pm: 0, low: null, mid: null, loud: null, ref: null, heard: 0, armed: true, last: -1e9, ringAt: -1e9 });
      an.getFloatFrequencyData(e.spec);
      const hz = AudioIn.sampleRate / an.fftSize;
      const power = (f0, f1) => {
        let p = 0;
        for (let k = Math.max(1, Math.round(f0 / hz)); k <= Math.round(f1 / hz); k++) p += Math.pow(10, e.spec[k] / 10);
        return p;
      };
      const ema = (avg, x, ms) => avg == null ? x : avg + (x - avg) * Math.min(1, dt / ms);
      const dB = p => 10 * Math.log10(p + 1e-20);
      // the bands' power, smoothed over a few frames: noise flickers less, a beat still stands out at once
      e.pl = ema(e.pl, power(40, 250), SMOOTH_MS); e.pm = ema(e.pm, power(250, 4000), SMOOTH_MS);
      const low = dB(e.pl), mid = dB(e.pm), all = dB(power(40, 12000));
      // a beat: a band jumps above its recent average; it must fall back before the next one counts
      const rise = Math.max(e.low == null ? 0 : low - e.low, e.mid == null ? 0 : (mid - e.mid) * 0.8);
      e.low = ema(e.low, low, AVG_MS); e.mid = ema(e.mid, mid, AVG_MS);
      if (rise < REARM_DB) e.armed = true;
      if (e.armed && rise > BEAT_DB && all > SILENCE_DB && this.t - e.last > BEAT_GAP_MS) {
        e.armed = false; e.last = this.t; this.beats++;
        const k = Math.min(1, Math.max(0.3, (rise - 3) / 8));
        this.pulse = Math.min(1.5, this.pulse + k);
        if (this.react === 'lively' && k > 0.5 && this.t - e.ringAt > RING_EVERY_MS) {
          e.ringAt = this.t; this.addWave((1 + this.N) / 2, 3.5, 0.3 * k);
        }
      }
      // pace: loudness of the last seconds against the music's own level of the last 20 s
      // (silence is left out, so pauses between songs don't count; steady music keeps the normal pace)
      if (all > SILENCE_DB) {
        e.heard += dt;                    // the reference settles quickly at first, then follows the last 20 s
        e.loud = ema(e.loud, all, LOUD_MS); e.ref = ema(e.ref, e.loud, Math.min(REF_MS, Math.max(300, e.heard / 2)));
      }
      const [lo, hi] = SPEED_SPAN[this.react];
      const energy = e.loud != null && all > SILENCE_DB ? Math.min(1, Math.max(0, 0.5 + (e.loud - e.ref) / 12)) : 0.5;
      this.soundSpeed += (lo + (hi - lo) * energy - this.soundSpeed) * Math.min(1, dt / 1500);
    }
    compute() {
      const N = this.N, cx = (1 + N) / 2, t = this.vt;
      const pp = Math.min(1, (this.t - this.patternAt) / PATTERN_FADE_MS), cp = Math.min(1, (this.t - this.paletteAt) / PALETTE_FADE_MS);
      if (pp >= 1) this.oldPattern = null;
      this.waves = this.waves.filter(w => this.t - w.t0 < WAVE_LIFE_MS);
      if (cp >= 1) this.oldPalette = null;
      for (let c = 1; c <= N; c++) for (let r = 0; r < ROWS; r++) {
        const i = c * ROWS + r, x = c - cx, y = r - 3.5;
        const pat = this.oldPattern && this.patternSweep[i] >= pp ? this.oldPattern : this.pattern;
        const pal = (this.oldPalette && this.paletteSweep[i] >= cp ? this.oldPalette : this.palette).colors;
        const v = pat.f(x, y, t) + this.waveAt(c, r);
        const n = pal.length, k = Math.floor(v * BANDS);
        this.frame[i] = Number.isFinite(v) ? pal[((k % n) + n) % n] : C.OFF;
      }
    }

    /* ---- water: waves from touches in the middle */
    // A wave: rings running out from (x, y); amp from the strike or the pressure; (dx, dy) and m: the finger's
    // direction and how much of the wave goes that way (0 = all round, 1 = only ahead, like a wake).
    addWave(x, y, amp, dx = 0, dy = 0, m = 0) {
      this.waves.push({ x, y, amp, dx, dy, m, t0: this.t });
      if (this.waves.length > MAX_WAVES) this.waves.shift();
    }
    waveAt(c, r) {
      let sum = 0;
      for (const w of this.waves) {
        const age = (this.t - w.t0) / 1000, front = WAVE_SPEED * age, ex = c - w.x, ey = r - w.y, d = Math.hypot(ex, ey);
        const off = d - front, life = 1 - age * 1000 / WAVE_LIFE_MS;
        if (life <= 0 || off > 2.5 * WAVE_WIDTH || off < -4 * WAVE_TRAIL) continue;
        // the front: a sharp rise ahead, ripples dying out behind; it fades smoothly to 0 at the end of its life
        const shape = off > 0 ? Math.exp(-(off * off) / (2 * WAVE_WIDTH * WAVE_WIDTH)) : Math.exp(off / WAVE_TRAIL);
        let k = w.amp * life * life * shape;
        if (w.m && d > 0.01) k *= Math.max(0, (1 + 2 * w.m * (ex * w.dx + ey * w.dy) / d) / (1 + 2 * w.m));
        sum += k * Math.cos(TAU * off / WAVE_LEN);
      }
      return sum;
    }
    pressAmp(z) { return 0.35 + 1.1 * (z / 127); }
    // fingers in the water: position (exact, from X and Y), pressure, and a smoothed velocity
    fingerMoved(f, x, y) {
      const now = this.t, dt = Math.max(16, now - f.at) / 1000;
      const vx = (x - f.x) / dt, vy = (y - f.y) / dt;
      f.vx = f.vx * 0.6 + vx * 0.4; f.vy = f.vy * 0.6 + vy * 0.4;
      f.x = x; f.y = y; f.at = now;
    }
    emitWaves() {
      for (const f of this.fingers.values()) {
        const since = this.t - f.lastEmit, sp = Math.hypot(f.vx, f.vy);
        if (since >= EMIT_MS && sp > 2.5) {   // above the jitter of a finger held still
          const m = Math.min(1, sp / 10);
          this.addWave(f.x, f.y, this.pressAmp(f.z) * (0.55 + 0.45 * m), f.vx / sp, f.vy / sp, m);
          f.lastEmit = this.t;
        } else if (since >= PRESS_EMIT_MS && f.z > 50) {      // pressing hard without moving: it keeps welling up
          this.addWave(f.x, f.y, this.pressAmp(f.z) * 0.6);
          f.lastEmit = this.t;
        }
        f.vx *= 0.85; f.vy *= 0.85;
      }
    }
    waterDown(c, r, vel) {
      const key = c * ROWS + r;
      // a finger sliding into the next pad arrives as a new touch next to one that just lifted: it is the same finger
      const prev = this.lifted.find(l => this.t - l.at < 150 && Math.hypot(l.f.x - c, l.f.y - r) <= 1.6);
      if (prev) {
        this.lifted = this.lifted.filter(l => l !== prev);
        const f = prev.f; this.fingers.set(key, f); this.fingerMoved(f, c, r);
        return;
      }
      const f = { x: c, y: r, vx: 0, vy: 0, at: this.t, z: vel ?? 64, lastEmit: this.t, fx: null, fy: null };
      this.fingers.set(key, f);
      this.addWave(c, r, this.pressAmp(vel ?? 80));          // the splash: as strong as the strike
    }
    waterUp(c, r) {
      const key = c * ROWS + r, f = this.fingers.get(key);
      if (!f) return;
      this.fingers.delete(key);
      this.lifted.push({ f, at: this.t });
      this.lifted = this.lifted.filter(l => this.t - l.at < 300);
    }
    touchX(c, r, v) { const f = this.fingers.get(c * ROWS + r); if (f) this.fingerMoved(f, c - 0.5 + v / 127, f.y); }
    touchY(c, r, v) { const f = this.fingers.get(c * ROWS + r); if (f) this.fingerMoved(f, f.x, r - 0.5 + v / 127); }
    touchZ(c, r, v) { const f = this.fingers.get(c * ROWS + r); if (f) f.z = v; }

    touchDown(c, r, vel) {
      const now = performance.now();
      if (this.state === 'exited') return;
      if (c === 0) { const i = PRESET_ROWS.indexOf(r); if (i >= 0) this.holds.set(i, { t: now, done: false }); return; }
      if (this.paused) { const a = LS.menu.at(this.menuSquares(), c, r); if (a) this.doAction(a, now, c, r); return; }
      switch (this.zoneAt(c, r)) {
        case 'water': this.waterDown(c, r, vel); break;
        case 'colors': LS.sfx('dreamColor'); this.newPalette(); break;
        case 'pattern': LS.sfx('dreamShape'); this.newPattern(); break;
        case 'faster': this.changeSpeed(SPEED_STEP); break;
        case 'slower': this.changeSpeed(1 / SPEED_STEP); break;
      }
    }
    touchUp(c, r) {
      if (c === 0) {
        const i = PRESET_ROWS.indexOf(r), h = this.holds.get(i);
        if (h) { this.holds.delete(i); if (!h.done) this.recall(i); }       // a short press recalls
        return;
      }
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
      this.waterUp(c, r);
    }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; this.lastReal = performance.now(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      const m = /^Digit([1-6])$/.exec(e.code);
      if (m) {   // 1-6: recall a preset; Shift+1-6: store it
        if (!e.repeat && !this.paused) { const i = +m[1] - 1; if (e.shiftKey) this.store(i); else this.recall(i); }
        return true;
      }
      if (this.paused && !['Space', 'KeyP', 'Escape', 'KeyM'].includes(e.code)) return false;
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'Enter': if (!e.repeat) AudioIn.chooseTab(); return true;       // a key press may open the share picker
        case 'KeyI': if (!e.repeat) AudioIn.chooseMic(AudioIn.deviceId || 'default'); return true;
        case 'ArrowLeft': case 'KeyA': if (!e.repeat) { LS.sfx('dreamShape'); this.newPattern(); } return true;
        case 'KeyC': LS.sfx('dreamColor'); this.newPalette(); return true;
        case 'ArrowUp': case 'KeyW': this.changeSpeed(SPEED_STEP); return true;
        case 'ArrowDown': case 'KeyS': this.changeSpeed(1 / SPEED_STEP); return true;
        case 'ArrowRight': case 'KeyD': if (!e.repeat) { LS.sfx('dreamColor'); this.newPalette(); } return true;
        case 'Space': case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now); else { LS.sfx('ui'); this.paused = true; this.fingers.clear(); }
          return true;
      }
      return false;
    }

    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      for (let c = 1; c <= this.N; c++) for (let r = 0; r < ROWS; r++) s.set(c, r, this.frame[c * ROWS + r]);
      // presets: lit in their rainbow color; blink after storing, flash white when recalled
      PRESET_ROWS.forEach((r, i) => {
        const saved = this.savedAt.get(i), rec = this.recalledAt.get(i);
        let color = this.presets[i] ? LS.RAINBOW[i] : C.OFF;
        if (saved != null && now - saved < SAVED_BLINK_MS) color = Math.floor((now - saved) / 100) % 2 ? C.OFF : LS.RAINBOW[i];
        else if (rec != null && now - rec < 200) color = C.WHITE;
        s.set(0, r, color);
      });
      if (this.paused) LS.menu.draw(s, this.menuSquares(), now, !!this.exitHold);
    }
    describe() {
      if (this.state === 'exited') return 'Exited';
      const names = this.palette.colors.filter(c => c !== C.OFF).map(c => LS.COLOR_NAMES[c]).filter((v, i, a) => a.indexOf(v) === i);
      const stored = this.presets.slice(0, PRESET_ROWS.length).filter(Boolean).length;
      const ear = this.hearing ? ` · listening to ${AudioIn.source} (${this.react})` : AudioIn.error ? ` · ${AudioIn.error}` : '';
      return (this.paused ? 'Paused · ' : '') + `${this.pattern.name} · ${this.palette.kind} colors: ${names.join(', ')} · speed ×${this.targetSpeed.toFixed(2)} · ${stored} preset${stored === 1 ? '' : 's'} stored${ear}`;
    }
  }
  return new DreamGame();
})();
