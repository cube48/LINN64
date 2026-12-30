/* LinnStrument games: shared core.
 * MIDI link, device handling (incl. firmware 2.3.x), LED surface with diffing,
 * pixel font, on-screen mirror/simulator, and the host that runs one game at a time.
 *
 * A game is an object with:
 *   id, title, rotatedView (bool)
 *   setGeometry(g)          g = { model, N, cols }; N = last playing column
 *   start()                 (re)start from the game's first screen
 *   update(now), render(surface, now)
 *   touchDown(c, r), touchUp(c, r), touchY(c, r, v)   v = 0 (bottom edge of the pad) .. 127 (top edge)
 *   optional: wantsX = true and touchX(c, r, v)       v = 0 (left edge of the pad) .. 127 (right edge)
 *   optional: wantsZ = true and touchZ(c, r, v)       pressure, v = 0 (lightest touch) .. 127 (firmest)
 *   touchDown also gets the strike velocity (1..127) as a third argument when it comes from the instrument
 *   key(e) -> true if handled
 *   deviceLeft()            the instrument left User Firmware Mode: pause
 *   describe() -> status text
 *   cellZone(c, r) -> 'pad' | 'dead' | 'ctrl' | 'system' | ''   (mirror shading)
 *   labels() -> [[c0, c1, text], ...]                           (mirror labels, normal view)
 *   state === 'exited'      the player chose Exit on the instrument
 *   ownsSplit = true        the game uses the SPLIT button (c0r2) itself. Otherwise the host makes SPLIT a green
 *                           pause button (blinking while paused): it acts like the game's P key.
 * The host gives each game: host.geom, host.exit(), host.selectGame(id).
 */
'use strict';
const LS = (() => {
  const ROWS = 8;
  const SPLIT_ROW = 1;          // c0r2, the SPLIT button
  const C = { OFF: 7, RED: 1, YELLOW: 2, GREEN: 3, CYAN: 4, BLUE: 5, MAGENTA: 6, WHITE: 8, ORANGE: 9, LIME: 10, PINK: 11 };
  const LED_CSS = { 1:'#ff2d2d', 2:'#ffe14d', 3:'#2fe05a', 4:'#2fe0e0', 5:'#3a6bff', 6:'#e040ff',
                    8:'#ffffff', 9:'#ff8a1e', 10:'#a8ff2e', 11:'#ff8fc8' };
  const COLOR_NAMES = { 1:'Red', 2:'Yellow', 3:'Green', 4:'Cyan', 5:'Blue', 6:'Magenta', 8:'White', 9:'Orange', 10:'Lime', 11:'Pink' };
  // The rainbow, top to bottom. Game n in the menu owns color n; Pong's color picker uses the same order.
  const RAINBOW = [C.RED, C.ORANGE, C.YELLOW, C.LIME, C.GREEN, C.CYAN, C.BLUE, C.MAGENTA];
  const NRPN_MODE = 245, NRPN_QUERY = 299, NRPN_MODEL = 272, NRPN_FW = 273, NRPN_BUILD = 274;

  const FONT = {
    '0':['111','101','101','101','111'], '1':['010','110','010','010','111'],
    '2':['111','001','111','100','111'], '3':['111','001','111','001','111'],
    '4':['101','101','111','001','001'], '5':['111','100','111','001','111'],
    '6':['111','100','111','101','111'], '7':['111','001','001','001','001'],
    '8':['111','101','111','101','111'], '9':['111','101','111','001','111'],
    ':':['0','1','0','1','0'], ' ':['00','00','00','00','00'],
    '-':['000','000','111','000','000'],
    '+':['000','010','111','010','000'],
    'A':['010','101','111','101','101'], 'B':['110','101','110','101','110'], 'C':['011','100','100','100','011'],
    'D':['110','101','101','101','110'], 'E':['111','100','110','100','111'], 'F':['111','100','110','100','100'],
    'G':['0111','1000','1011','1001','0111'], 'H':['101','101','111','101','101'], 'I':['111','010','010','010','111'],
    'J':['001','001','001','101','010'], 'K':['101','101','110','101','101'], 'L':['100','100','100','100','111'],
    'M':['10001','11011','10101','10001','10001'], 'N':['1001','1101','1011','1001','1001'], 'O':['010','101','101','101','010'],
    'P':['110','101','110','100','100'], 'Q':['010','101','101','110','011'], 'R':['110','101','110','101','101'],
    'S':['011','100','010','001','110'], 'T':['111','010','010','010','010'], 'U':['101','101','101','101','111'],
    'V':['101','101','101','101','010'], 'W':['10001','10001','10101','10101','01010'], 'X':['101','101','010','101','101'],
    'Y':['101','101','010','010','010'], 'Z':['111','001','010','100','111'],
  };
  const glyphOf = ch => FONT[ch] || FONT[ch.toUpperCase()] || FONT[' '];
  const textWidth = s => [...s].reduce((w, ch) => w + glyphOf(ch)[0].length, 0) + Math.max(0, s.length - 1);
  // End-of-game scores stop in the middle of the surface (columns 1..N, the start button's middle):
  // textCenterX: the left column for text read from the front; stackedTop: the top column for digits stacked
  // along the surface, upright for a player at the left end (Surface.drawStacked)
  const textCenterX = (str, N) => 1 + Math.floor((N - textWidth(str)) / 2);
  const stackedHeight = str => 6 * str.length - 1;
  const stackedTop = (str, N) => 1 + Math.floor((N - stackedHeight(str)) / 2) + stackedHeight(str) - 1;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const geometry = model => { const N = model === 128 ? 16 : 25; return { model, N, cols: N + 1 }; };

  /* ---------------------------------------------------------------- sound */
  // Small synthesized beeps. Browsers start audio only after a click or key press on the page,
  // so the first one of those unlocks sound (touches on the instrument cannot).
  const MASTER = 0.45;   // was 0.22 before loudness normalization (2026-12-20)
  const sound = {
    ctx: null, master: null,
    muted: (() => { try { return localStorage.getItem('lsgames.muted') === '1'; } catch (e) { return false; } })(),
    unlock() {
      if (!this.ctx) {
        const A = window.AudioContext || window.webkitAudioContext;
        if (!A) return;
        this.ctx = new A();
        this.buildOutput();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },
    get status() { return this.muted ? 'muted' : !this.ctx ? 'locked' : this.ctx.state === 'running' ? 'on' : 'locked'; },
    setMuted(m) {
      this.muted = m;
      try { localStorage.setItem('lsgames.muted', m ? '1' : '0'); } catch (e) {}
      if (!m) sfx('unmute');
    },
    toggle() { this.setMuted(!this.muted); },
    // The output: master volume, then a soft clipper, so several notes at once never clip hard. Unchanged up
    // to 0.7, then rounded off toward 1. (The browser's compressor was tried: its slow attack and automatic
    // make-up gain made short beeps 10 dB quieter than long ones.)
    buildOutput() {
      const ctx = this.ctx;
      this.master = ctx.createGain(); this.master.gain.value = MASTER;
      const clip = ctx.createWaveShaper(), n = 2048, curve = new Float32Array(n), K = 0.7;
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1) * 2 - 1, a = Math.abs(x);
        curve[i] = Math.sign(x) * (a <= K ? a : K + (1 - K) * Math.tanh((a - K) / (1 - K)));
      }
      clip.curve = curve; clip.oversample = '2x';
      this.master.connect(clip); clip.connect(ctx.destination);
    },
    // Loudness normalization: each game asks for a volume (0..1), but the same number sounds different by
    // waveform and pitch. A triangle or sine wave carries less energy than a square wave at the same peak,
    // and low notes sound quieter (and small speakers barely play them), so those get boosted. The requested
    // volumes are also drawn closer together (square root), so soft effects stay softer but not inaudible.
    level(f, type, vol) {
      const wave = { square: 1, sawtooth: 1.73 / 1.41, triangle: 1.73, sine: 1.41 }[type] || 1;
      const low = Math.min(2, Math.max(1, Math.sqrt(400 / f)));
      return 0.5 * Math.sqrt(Math.max(0, vol) / 0.5) * wave * low;
    },
    // One note: frequency f (Hz), length ms; optional slide to `to` Hz, start delay `at` ms.
    tone(f, ms, { type = 'square', vol = 0.5, to = null, at = 0 } = {}) {
      const ctx = this.ctx;
      if (this.muted || !ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime + at / 1000, d = ms / 1000;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
      const v = this.level(to ? Math.sqrt(f * to) : f, type, vol);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + d + 0.03);
    },
    notes(fs, step, opts = {}) { fs.forEach((f, i) => this.tone(f, step * 1.3, { ...opts, at: (opts.at || 0) + i * step })); },
  };
  // Named effects, shared by all games so they sound like one set.
  const NOTE = n => 440 * Math.pow(2, (n - 69) / 12);            // MIDI note number to Hz
  const SFX = {
    ui:      () => sound.tone(880, 45, { vol: .35 }),
    back:    () => sound.notes([660, 440], 45, { vol: .3 }),
    unmute:  () => sound.notes([660, 990], 50, { vol: .3 }),
    select:  i => sound.tone(NOTE(72 + [0, 2, 4, 5, 7, 9, 11, 12][i % 8]), 50, { vol: .3 }),
    start:   () => sound.notes([523, 784, 1046], 60, { vol: .35 }),
    exit:    () => sound.notes([523, 392, 262], 80, { type: 'triangle', vol: .5 }),
    pick:    i => sound.tone(NOTE(60 + [0, 2, 4, 5, 7, 9, 11, 12][i % 8]), 60, { type: 'triangle', vol: .5 }),
    confirm: () => sound.notes([660, 990], 60, { vol: .35 }),
    count:   () => sound.tone(440, 90, { type: 'triangle', vol: .6 }),
    go:      () => sound.tone(880, 160, { type: 'triangle', vol: .6 }),
    serve:   () => sound.tone(1320, 30, { vol: .2 }),
    hit:     side => sound.tone(side ? 587 : 494, 55, { vol: .45 }),
    wall:    () => sound.tone(247, 30, { type: 'triangle', vol: .45 }),
    goal:    () => { sound.tone(880, 260, { to: 110, vol: .35 }); sound.notes([523, 659, 784, 1046], 70, { vol: .3, at: 300 }); },
    win:     () => sound.notes([523, 659, 784, 1046, 784, 1046, 1318], 110, { vol: .35 }),
    move:    () => sound.tone(330, 22, { vol: .22 }),
    rotate:  () => sound.tone(523, 50, { to: 880, vol: .3 }),
    fast:    () => sound.tone(392, 70, { to: 196, vol: .3 }),
    tick:    () => sound.tone(150, 18, { type: 'triangle', vol: .25 }),
    land:    () => sound.tone(130, 70, { type: 'triangle', to: 70, vol: .6 }),
    clear:   n => sound.notes([523, 659, 784, 1046, 1318, 1568].slice(0, n + 2), 55, { vol: .35 }),
    level:   () => sound.notes([784, 988, 1175, 1568], 70, { vol: .3, at: 250 }),
    brick:   j => sound.tone(NOTE(76 + [0, 3, 7, 10][j & 3]), 45, { vol: .4 }),
    tough:   () => sound.tone(1568, 25, { type: 'triangle', vol: .45 }),
    powerDrop:  () => sound.tone(1200, 90, { to: 500, vol: .3 }),
    powerCatch: () => sound.notes([784, 988, 1318, 1568], 45, { vol: .35 }),
    flip:    () => sound.tone(140, 30, { to: 70, vol: .4 }),
    bump:    i => sound.tone(NOTE(79 + [0, 4, 7, 12, 16][i % 5]), 60, { vol: .4 }),
    spring:  c => sound.tone(180 + 420 * c, 15, { vol: .15 }),
    launch:  c => sound.tone(220, 120 + 120 * c, { to: 500 + 900 * c, vol: .35 }),
    swap:    () => sound.tone(660, 35, { to: 880, vol: .25 }),
    gem:     (combo = 1) => { const b = 523 * Math.pow(2, Math.min(combo - 1, 6) / 6); sound.notes([b, b * 1.26, b * 1.5], 45, { vol: .3 }); },
    shuffle: () => sound.notes([392, 523, 392, 523, 659], 50, { type: 'triangle', vol: .35 }),
    dreamShape: () => sound.notes([392, 587], 160, { type: 'sine', vol: .25 }),
    dreamColor: () => sound.notes([659, 880], 160, { type: 'sine', vol: .22 }),
    shot:    () => sound.tone(1500, 45, { to: 700, vol: .2 }),
    eshot:   () => sound.tone(330, 70, { to: 200, vol: .25 }),
    boom:    () => { sound.tone(180, 140, { type: 'triangle', to: 50, vol: .6 }); sound.tone(90, 90, { to: 40, vol: .25 }); },
    eat:     n => sound.tone(NOTE(72 + [0, 4, 7, 12][n & 3]), 60, { to: NOTE(79 + [0, 4, 7, 12][n & 3]), vol: .35 }),
    step:    () => sound.tone(110, 12, { type: 'triangle', vol: .15 }),
    cue:     p => sound.tone(300 + 500 * p, 35, { type: 'triangle', vol: .3 + .3 * p }),
    clack:   v => sound.tone(1900, 18, { type: 'triangle', vol: Math.min(.6, .12 + v / 40) }),
    cushion: v => sound.tone(160, 40, { type: 'triangle', vol: Math.min(.5, .08 + v / 50) }),
    pocket:  () => sound.notes([330, 247, 196], 55, { type: 'triangle', vol: .5 }),
    scratch: () => sound.tone(300, 260, { to: 90, vol: .3 }),
    lose:    () => sound.tone(440, 420, { to: 80, type: 'triangle', vol: .55 }),
    over:    () => sound.notes([392, 330, 262, 196], 160, { type: 'triangle', vol: .55 }),
    // intro: a soft blip per pixel (higher rows sound higher), a melody note per letter, a closing arpeggio
    introPixel: r => sound.tone(NOTE(84 + [0, 2, 4, 7, 9, 12, 14, 16][r & 7]), 14, { vol: .09 }),
    introNote:  n => sound.tone(NOTE(n), 240, { type: 'triangle', vol: .55 }),
    introEnd:   () => sound.notes([72, 76, 79, 84, 88].map(NOTE), 70, { vol: .3 }),
  };
  const sfx = (name, arg) => { const f = SFX[name]; if (f) f(arg); };
  // Resume countdown (game.resuming until game.resumeEnd, a digit per 500 ms: 3, 2, 1): a beep with each digit,
  // then a higher one, with no digit, when play goes on. Call from update(now) every frame.
  const resumeTick = (g, now) => {
    if (!g.resuming) { g.resumeCount = null; return; }
    if (now >= g.resumeEnd) { g.resuming = false; g.resumeCount = null; sfx('go'); return; }
    const n = Math.ceil((g.resumeEnd - now) / 500);
    if (n !== g.resumeCount) { g.resumeCount = n; sfx('count'); }
  };
  /* ---------------------------------------------------------------- pause menu */
  // 2x2 squares along the instrument's long edges (rows 6-7 and 0-1), three per edge, centered on
  // column cx. The middle rows stay empty, so a second tap where the player paused hits nothing.
  // spec: { top: [a, b, c], bottom: [d, e, f] }, left to right (column order); null leaves a gap.
  const MENU_COLORS = { resume: C.GREEN, rematch: C.GREEN, newgame: C.GREEN, restart: C.YELLOW, colors: C.BLUE,
                        games: C.CYAN, mute: C.WHITE, exit: C.RED };
  const RESUME_BLINK_MS = 600;
  const resumeLit = now => Math.floor(now / RESUME_BLINK_MS) % 2 === 0;
  const menu = {
    squares(cx, spec) {
      const s0 = Math.round(cx - 3.5), out = [];
      for (const [edge, r0] of [['top', 6], ['bottom', 0]])
        (spec[edge] || []).forEach((action, i) => { if (action) out.push({ action, c0: s0 + 3 * i, r0 }); });
      return { s0, list: out };
    },
    at(sq, c, r) { const q = sq.list.find(q => c >= q.c0 && c <= q.c0 + 1 && r >= q.r0 && r <= q.r0 + 1); return q ? q.action : null; },
    // 12 columns: a white divider at s0-2 and s0+9, an empty column inside each, the squares in s0..s0+7.
    // Column 0 (the switches) is never painted. A held exit blinks; mute is half lit when muted.
    draw(s, sq, now, exitHeld) {
      const l = Math.max(1, sq.s0 - 2), r = Math.min(s.cols - 1, sq.s0 + 9);
      s.fillRect(l, r, 0, ROWS - 1, C.OFF);
      for (const c of [sq.s0 - 2, sq.s0 + 9]) if (c >= 1 && c < s.cols) s.fillCol(c, C.WHITE);
      for (const q of sq.list) {
        if (q.action === 'exit' && exitHeld && Math.floor(now / 90) % 2) continue;
        if (q.action === 'resume' && !resumeLit(now)) continue;          // the game is paused: resume blinks slowly
        for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
          if (!(q.action === 'mute' && sound.muted && (i + j) % 2)) s.set(q.c0 + i, q.r0 + j, MENU_COLORS[q.action]);
      }
    },
  };

  // Start button: every game uses the same green 2x2 square, in rows 3-4 at the middle of its area
  // (the same place as the pause menu's middle squares, see menu.squares).
  const START_BLINK_MS = 400;
  const startButton = {
    col: cx => Math.round(cx - 3.5) + 3,
    // it blinks, calling for a tap
    draw(s, cx, now = performance.now()) { if (Math.floor(now / START_BLINK_MS) % 2) return; const c0 = this.col(cx); s.fillRect(c0, c0 + 1, 3, 4, C.GREEN); },
    at(cx, c, r) { const c0 = this.col(cx); return c >= c0 && c <= c0 + 1 && r >= 3 && r <= 4; },
  };

  /* ---------------------------------------------------------------- setup screen */
  // A short line of settings shown before a game, e.g. "P1 H8" (label letters white, numbers yellow).
  // The number being set blinks: swipe up or down anywhere on the text to change it (up = more), tap it to
  // confirm; then the next one blinks. Tapping an earlier number goes back to it. After the last one, done().
  // If the whole line does not fit, only the setting being set is shown (without its label if need be).
  // fields: [{ label, values: [...], get(), set(v) }]. The game calls draw() from render, update() from
  // update, and passes its touches and keys while setting up.
  const SETUP_SWIPE_ROWS = 1.4, SETUP_TAP_ROWS = 0.8, SETUP_REJOIN_MS = 120, SETUP_BLINK_MS = 250;
  class Setup {
    constructor(fields, done) { this.fields = fields; this.done = done; this.reset(); }
    reset() { this.idx = 0; this.gest = null; this.area = null; }
    get field() { return this.fields[this.idx]; }
    step(d) {
      const f = this.field, vs = f.values, i = Math.max(0, vs.indexOf(f.get())), j = clamp(i + d, 0, vs.length - 1);
      if (j !== i || vs.indexOf(f.get()) < 0) { f.set(vs[j]); sfx('select', j); } else sfx('back');
    }
    confirm() {
      sfx('confirm');
      if (++this.idx >= this.fields.length) { this.idx = 0; this.gest = null; this.done(); }
    }
    // Which characters to show, where they go, and which columns each number covers.
    layout(x0, x1) {
      const room = x1 - x0 + 1, idx = this.idx;
      const make = list => {
        let str = '';
        const spans = [];
        list.forEach(({ i, label }, k) => {
          if (k) str += ' ';
          const v = String(this.fields[i].get());
          if (label) str += this.fields[i].label;
          const a = str.length; str += v; spans.push({ i, a, b: str.length });
        });
        return { str, spans };
      };
      let L = make(this.fields.map((f, i) => ({ i, label: true })));
      if (textWidth(L.str) > room) L = make([{ i: idx, label: true }]);
      if (textWidth(L.str) > room) L = make([{ i: idx, label: false }]);
      const x = x0 + Math.max(0, Math.floor((room - textWidth(L.str)) / 2));
      // columns of each character
      const cols = []; let cx = x;
      for (const ch of L.str) { const w = glyphOf(ch)[0].length; cols.push([cx, cx + w - 1]); cx += w + 1; }
      for (const sp of L.spans) { sp.c0 = cols[sp.a][0]; sp.c1 = cols[sp.b - 1][1]; }
      return { ...L, x };
    }
    draw(s, x0, x1, now) {
      this.area = [x0, x1];
      const L = this.layout(x0, x1), lit = Math.floor(now / SETUP_BLINK_MS) % 2 === 0;
      const valueAt = ci => L.spans.find(sp => ci >= sp.a && ci < sp.b);
      s.drawText(L.str, L.x, ci => {
        const sp = valueAt(ci);
        if (!sp) return C.WHITE;
        return sp.i === this.idx && !lit ? C.OFF : C.YELLOW;
      }, x0, x1);
    }
    tapAt(c) {
      if (!this.area) return;
      const L = this.layout(...this.area);
      const sp = L.spans.find(p => c >= p.c0 - 1 && c <= p.c1 + 1);
      if (!sp) return;
      if (sp.i === this.idx) this.confirm();
      else if (sp.i < this.idx) { this.idx = sp.i; sfx('back'); }
    }
    touchDown(c, r, now = performance.now()) {
      const g = this.gest;
      if (g && (g.touches.size || now - g.liftedAt < SETUP_REJOIN_MS)) g.liftedAt = null;
      else this.gest = { c, origin: null, start: null, moved: false, far: false, seq: 0, liftedAt: null, touches: new Map() };
      this.gest.touches.set(c * ROWS + r, { r, y: null, seq: ++this.gest.seq });
      this.track();
    }
    touchY(c, r, v) {
      const g = this.gest, t = g && g.touches.get(c * ROWS + r);
      if (!t) return;
      const first = t.y == null && g.touches.size === 1 && g.start === r + 0.5 && !g.moved;
      t.y = v;
      if (first) g.origin = g.start = r + v / 127;   // the first exact position replaces the cell's middle
      this.track();
    }
    touchUp(c, r, now = performance.now()) {
      const g = this.gest;
      if (!g || !g.touches.delete(c * ROWS + r)) return;
      if (!g.touches.size) g.liftedAt = now;
    }
    track() {
      const g = this.gest;
      let last = null;
      for (const t of g.touches.values()) if (!last || t.seq > last.seq) last = t;
      if (!last) return;
      const pos = last.r + (last.y == null ? 0.5 : last.y / 127);
      if (g.start == null) g.origin = g.start = pos;
      if (Math.abs(pos - g.origin) > SETUP_TAP_ROWS) g.far = true;
      while (Math.abs(pos - g.start) >= SETUP_SWIPE_ROWS) {
        const up = pos > g.start;
        this.step(up ? 1 : -1);
        g.start += up ? SETUP_SWIPE_ROWS : -SETUP_SWIPE_ROWS;
        g.moved = true;
      }
    }
    // A touch that lifted without travelling is a tap, once it is clear no swipe continues from it.
    update(now) {
      const g = this.gest;
      if (!g || g.liftedAt == null || now - g.liftedAt < SETUP_REJOIN_MS) return;
      this.gest = null;
      if (!g.moved && !g.far) this.tapAt(g.c);
    }
    key(e) {
      switch (e.code) {
        case 'ArrowUp': case 'ArrowRight': this.step(1); return true;
        case 'ArrowDown': case 'ArrowLeft': this.step(-1); return true;
        case 'Enter': case 'Space': if (!e.repeat) this.confirm(); return true;
        case 'Backspace': if (this.idx > 0) { this.idx--; sfx('back'); } return true;
      }
      return false;
    }
    describe() {
      return 'Setup: ' + this.fields.map((f, i) => `${f.name || f.label} ${f.get()}${i === this.idx ? ' (swipe ↕ to change, tap to confirm)' : ''}`).join(', ');
    }
  }

  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => sound.unlock(), true);

  /* ---------------------------------------------------------------- MIDI link */
  class MidiLink {
    constructor() {
      this.in = null; this.out = null;
      this.nrpnState = Array.from({ length: 16 }, () => ({ pm: null, pl: null, vm: null }));
      this.onNote = () => {}; this.onCC = () => {}; this.onNrpn = () => {}; this.onPressure = () => {};
    }
    send(bytes) { if (this.out) { try { this.out.send(bytes); } catch (e) { console.warn('MIDI send failed', e); } } }
    cc(ch, cc, v) { this.send([0xB0 | ch, cc & 127, v & 127]); }           // ch is 0-based
    nrpn(param, value, ch = 0) {
      this.cc(ch, 99, param >> 7); this.cc(ch, 98, param & 127);
      this.cc(ch, 6, value >> 7);  this.cc(ch, 38, value & 127);
      this.cc(ch, 101, 127);       this.cc(ch, 100, 127);
    }
    handle(d) {
      const st = d[0] & 0xF0, ch = d[0] & 0x0F;
      if (st === 0x90 && d[2] > 0) return this.onNote(true, ch, d[1], d[2]);
      if (st === 0x80 || st === 0x90) return this.onNote(false, ch, d[1], d[2]);
      if (st === 0xA0) return this.onPressure(ch, d[1], d[2]);         // Z: poly pressure, note = column
      if (st !== 0xB0) return;
      const [cc, v] = [d[1], d[2]], s = this.nrpnState[ch];
      switch (cc) {
        case 99: s.pm = v; s.pl = null; s.vm = null; return;
        case 98: s.pl = v; s.vm = null; return;
        case 6:  if (s.pm !== null && s.pl !== null) { s.vm = v; return; } break;
        case 38: if (s.vm !== null) { this.onNrpn((s.pm << 7) | s.pl, (s.vm << 7) | v, ch); s.vm = null; return; } break;
        case 101: case 100:
          if (v === 127) {
            if (s.vm !== null) this.onNrpn((s.pm << 7) | s.pl, s.vm << 7, ch);
            s.pm = s.pl = s.vm = null; return;
          }
          break;
      }
      this.onCC(ch, cc, v);
    }
  }

  /* ---------------------------------------------------------------- LED surface */
  class Surface {
    constructor(g) { this.resize(g); }
    resize(g) {
      this.cols = g.cols;
      this.want = new Uint8Array(this.cols * ROWS).fill(C.OFF);
      this.sent = new Int16Array(this.cols * ROWS).fill(-1);
      this.cur = [-1, -1];
    }
    clear() { this.want.fill(C.OFF); }
    set(c, r, color) { if (c >= 0 && c < this.cols && r >= 0 && r < ROWS) this.want[r * this.cols + c] = color; }
    get(c, r) { return this.want[r * this.cols + c]; }
    fillCol(c, color, r0 = 0, r1 = ROWS - 1) { for (let r = r0; r <= r1; r++) this.set(c, r, color); }
    fillRect(c0, c1, r0, r1, color) { for (let c = c0; c <= c1; c++) this.fillCol(c, color, r0, r1); }
    // Text the right way up for a player at the front edge: rows 6..2 (moved up by dy), left to right along columns.
    drawText(str, x0, colorOf, clipL, clipR, dy = 0) {
      let x = x0;
      [...str].forEach((ch, i) => {
        const glyph = glyphOf(ch);
        for (let gy = 0; gy < 5; gy++)
          for (let gx = 0; gx < glyph[gy].length; gx++)
            if (glyph[gy][gx] === '1' && x + gx >= clipL && x + gx <= clipR) this.set(x + gx, 6 - gy + dy, colorOf(i));
        x += glyph[0].length + 1;
      });
    }
    // digits stacked along the surface from column `top` down, upright for a player at the left end (rows 5..3)
    drawStacked(str, top, colorOf, clipL, clipR) {
      [...str].forEach((ch, i) => {
        const g = glyphOf(ch);
        for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < g[gy].length; gx++)
          if (g[gy][gx] === '1') { const u = top - gy; if (u >= clipL && u <= clipR) this.set(u, ROWS - 1 - (2 + gx), colorOf(i)); }
        top -= 6;
      });
    }
    invalidate() { this.sent.fill(-1); this.cur = [-1, -1]; }
    // Send only changed cells. Cell (0,0) is the Global Settings switch: never touched.
    flush(midi, bulkOK) {
      if (!midi.out) return;
      const { cols, want, sent } = this;
      sent[0] = want[0];
      let dirty = 0;
      for (let i = 0; i < want.length; i++) if (want[i] !== sent[i]) dirty++;
      if (!dirty) return;
      if (bulkOK && dirty > 100) {
        // CC 25 (firmware 2.4.0+) writes a cell and steps right, wrapping to column 0 of the next row up.
        midi.cc(0, 20, 1); midi.cc(0, 21, 0);
        for (let i = 1; i < want.length; i++) midi.cc(0, 25, want[i]);
        sent.set(want); this.cur = [-1, -1];
        return;
      }
      let budget = 40;   // cells per tick: keeps the instrument's MIDI input from flooding
      for (let r = 0; r < ROWS && budget; r++) for (let c = 0; c < cols && budget; c++) {
        const i = r * cols + c;
        if (want[i] === sent[i]) continue;
        if (this.cur[0] !== c) { midi.cc(0, 20, c); this.cur[0] = c; }
        if (this.cur[1] !== r) { midi.cc(0, 21, r); this.cur[1] = r; }
        midi.cc(0, 22, want[i]);
        sent[i] = want[i]; budget--;
      }
    }
  }

  /* ---------------------------------------------------------------- host */
  const FAST_REPEAT_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
  const KEY_REPEAT_DELAY_MS = 150, KEY_REPEAT_MS = 100;
  class Host {
    constructor(games, ui) {
      this.games = games; this.ui = ui;
      this.midi = new MidiLink();
      this.dev = { access: null, modeOn: false, fw: null, build: null, alive: null, modelSource: 'sim', pending: {},
                   midiState: 'idle', since: 0, perm: null, error: null, received: 0, events: [] };
      this.geom = geometry(200);
      this.surface = new Surface(this.geom);
      this.rotatePref = {};          // per game: user's "rotate view" choice
      this.logLines = [];
      this.simTouches = new Map();
      this.midi.onNrpn = (p, v) => this.onNrpn(p, v);
      this.midi.onNote = (on, ch, note, vel) => this.onNote(on, ch, note, vel);
      this.midi.onPressure = (ch, note, v) => {
        const g = this.game;
        if (ch < ROWS && note >= 1 && note < this.geom.cols && g && g.wantsZ && g.touchZ) g.touchZ(note, ch, v);
      };
      // X arrives (only for games with wantsX) as 14 bits across the whole surface: LSB on CC 32+column, then
      // MSB on CC column. It is turned into the position inside the touched pad, like Y.
      this.xLsb = Array.from({ length: ROWS }, () => []);
      this.midi.onCC = (ch, cc, v) => {
        if (ch >= ROWS || !this.game) return;
        const cols = this.geom.cols;
        if (cc >= 65 && cc < 64 + cols) return this.game.touchY(cc - 64, ch, v);
        if (!this.game.wantsX || !this.game.touchX) return;
        if (cc >= 33 && cc < 32 + cols) { this.xLsb[ch][cc - 32] = v; return; }
        if (cc >= 1 && cc < cols) {
          const col = cc, x = (v << 7) | (this.xLsb[ch][col] || 0);
          const perPad = (this.geom.model === 128 ? 2660 : 4265) / (cols - 1);   // 0 = left edge of column 1
          this.game.touchX(col, ch, clamp(Math.round(127 * (x / perPad - (col - 1))), 0, 127));
        }
      };
      for (const g of games) g.host = this;
    }

    /* ---- games */
    get rotated() { const g = this.game; return !!(g && g.rotatedView && this.rotatePref[g.id] !== false); }
    selectGame(id) {
      const g = this.games.find(x => x.id === id) || this.games[0];
      this.game = g;
      if (g.id !== 'home') try { localStorage.setItem('lsgames.game', g.id); } catch (e) {}   // last game played
      if (location.hash !== '#' + g.id) history.replaceState(null, '', '#' + g.id);
      this.simTouches.clear();
      if (this.midi.out && this.dev.modeOn) this.setupRows();
      g.setGeometry(this.geom);
      g.start();
      this.buildMirror();
      this.ui.onGameChanged(g);
    }
    setModel(m) {
      try { localStorage.setItem('lsgames.model', String(m)); } catch (e) {}
      this.geom = geometry(m);
      this.surface.resize(this.geom);
      if (this.game) { this.game.setGeometry(this.geom); this.game.start(); }
      this.buildMirror();
      this.ui.onModelChanged(m);
    }
    exit() { this.releaseDevice(); }
    playAgain() { if (this.midi.out) this.enterMode(); this.game.start(); }

    /* ---- device */
    query(param, timeout = 600) {
      return new Promise(res => {
        this.dev.pending[param] = res;
        this.midi.nrpn(NRPN_QUERY, param);
        setTimeout(() => { if (this.dev.pending[param]) { delete this.dev.pending[param]; res(null); } }, timeout);
      });
    }
    onNrpn(param, value) {
      const p = this.dev.pending;
      if (p[param]) { const r = p[param]; delete p[param]; r(value); return; }
      if (param === NRPN_MODE) {
        if (value === 1) { this.dev.modeOn = true; this.setupRows(); this.surface.invalidate(); }
        else if (value === 0 && this.dev.modeOn) { this.dev.modeOn = false; this.game.deviceLeft(); }
      }
    }
    setupRows() {   // Y data on for every row, X and Z (pressure) only for games that want them; slide off
      const x = this.game && this.game.wantsX ? 1 : 0, z = this.game && this.game.wantsZ ? 1 : 0;
      for (let ch = 0; ch < ROWS; ch++) { const m = this.midi; m.cc(ch, 9, 0); m.cc(ch, 10, x); m.cc(ch, 11, 1); m.cc(ch, 12, z); }
    }
    enterMode() {
      if (!this.midi.out) return;
      this.midi.nrpn(NRPN_MODE, 1);
      this.dev.modeOn = true; this.setupRows(); this.surface.invalidate();
    }
    releaseDevice() {
      if (this.midi.out && this.dev.modeOn) this.midi.nrpn(NRPN_MODE, 0);
      this.dev.modeOn = false;
    }
    // Where the WebMIDI connection stands (core/midihelp.js has the words and the advice for each):
    //   idle, unsupported, insecure   not asked yet, or this browser or address has no WebMIDI
    //   waiting, starting             the browser is asking for permission; allowed, its MIDI system is starting
    //   blocked, dismissed, embedded  refused: by a setting, by closing the question, or inside another page
    //   failed, ready                 the computer's MIDI system did not start; or it all works
    setMidiState(state, note = '') {
      const dev = this.dev;
      if (dev.midiState !== state) { dev.midiState = state; dev.since = performance.now(); }
      this.midiEvent(state + (note ? ': ' + note : ''));
    }
    midiEvent(text) {
      this.dev.events.push(`${(performance.now() / 1000).toFixed(1)} s  ${text}`);
      if (this.dev.events.length > 30) this.dev.events.shift();
    }
    // The browser's permission for MIDI on this page: granted, prompt (it will ask), denied, or null (not known)
    async midiPermission() {
      const dev = this.dev;
      if (!dev.perm && navigator.permissions) {
        try {
          dev.perm = await navigator.permissions.query({ name: 'midi' });
          dev.perm.onchange = () => {
            this.midiEvent('permission is now ' + dev.perm.state);
            if (dev.perm.state === 'denied' && dev.midiState === 'dismissed') this.setMidiState('blocked');
            if (dev.perm.state !== 'granted' || dev.access) return;
            if (dev.midiState === 'waiting') this.setMidiState('starting');
            else if (dev.midiState === 'blocked' || dev.midiState === 'dismissed') this.connect();   // allowed after all
          };
        } catch (e) {}
      }
      return dev.perm ? dev.perm.state : null;
    }
    async connect() {
      const dev = this.dev;
      if (dev.access || dev.midiState === 'waiting' || dev.midiState === 'starting') return;
      if (!navigator.requestMIDIAccess) { this.setMidiState(window.isSecureContext ? 'unsupported' : 'insecure'); return; }
      dev.error = null;
      this.setMidiState('waiting');
      if (await this.midiPermission() === 'granted') this.setMidiState('starting');
      let access;
      try { access = await navigator.requestMIDIAccess({ sysex: false }); }
      catch (e) {
        dev.error = `${e.name}: ${e.message}`;
        // ask afresh: right after a refusal the status object held here may still have the old value
        const perm = await navigator.permissions.query({ name: 'midi' }).then(s => s.state).catch(() => null), inFrame = window.top !== window;
        const refused = e.name === 'NotAllowedError' || e.name === 'SecurityError';
        this.setMidiState(!refused ? 'failed' : e.name === 'SecurityError' && inFrame ? 'embedded'
                          : perm === 'prompt' ? 'dismissed' : 'blocked', dev.error);
        return;
      }
      dev.access = access;
      this.setMidiState('ready');
      dev.access.onstatechange = e => {
        if (e.port) this.midiEvent(`${e.port.type} "${e.port.name}" ${e.port.state}, ${e.port.connection}`);
        this.refreshPorts();
      };
      this.refreshPorts();
    }
    // The connected ports; a port without a name (it may be missing) gets a stand-in, so it can be listed and chosen
    ports(kind) {
      const a = this.dev.access;
      return a ? [...a[kind].values()].filter(p => p.state === 'connected').map((port, i) => ({ port, name: port.name || `Unnamed port ${i + 1}` })) : [];
    }
    refreshPorts() {
      if (!this.dev.access) return;
      const outs = this.ports('outputs'), ins = this.ports('inputs');
      const chosen = this.ui.setPorts(outs.map(o => o.name));
      const out = chosen ? outs.find(o => o.name === chosen) : outs.find(o => /linnstrument/i.test(o.name));
      const inp = out && (ins.find(i => i.name === out.name) || ins.find(i => /linnstrument/i.test(i.name)) ||
                          ins.find(i => i.name.split(' ')[0] === out.name.split(' ')[0]));
      if (out && inp) { if (this.midi.out !== out.port || this.midi.in !== inp.port) this.attach(inp.port, out.port); }
      else if (this.midi.out) this.detach();
    }
    async attach(inp, out) {
      const midi = this.midi, dev = this.dev;
      if (midi.in) midi.in.onmidimessage = null;
      midi.in = inp; midi.out = out;
      inp.onmidimessage = e => this.onMidiIn(e.data);
      dev.alive = null; dev.fw = dev.build = null; dev.modelSource = 'probing';
      this.enterMode();
      // Every firmware with User Firmware Mode answers a query for NRPN 245 (mode state).
      // Model and firmware queries (272-274) exist from firmware 2.4.0 on; 2.3.x stays silent.
      const state = await this.query(NRPN_MODE);
      dev.alive = state != null;
      this.midiEvent(dev.alive ? 'the LinnStrument answers' : 'no answer from the port');
      if (state === 0) this.enterMode();
      const model = await this.query(NRPN_MODEL);
      dev.fw = await this.query(NRPN_FW);
      dev.build = dev.fw != null ? await this.query(NRPN_BUILD) : null;
      if (model === 128 || model === 200) { dev.modelSource = 'device'; if (model !== this.geom.model) this.setModel(model); }
      else dev.modelSource = 'manual';
      this.surface.invalidate();
      if (this.ui.onDeviceReady) this.ui.onDeviceReady();
    }
    detach() {
      const midi = this.midi, dev = this.dev;
      if (midi.in) midi.in.onmidimessage = null;
      midi.in = midi.out = null; dev.modeOn = false; dev.fw = dev.build = null; dev.modelSource = 'sim'; dev.alive = null;
      this.game.deviceLeft();
    }
    onMidiIn(data) { this.dev.received++; this.logMidi(data); this.midi.handle(data); }
    onNote(on, ch, note, vel) {
      // Column 0 = control switches (note 0). The bottom one (Global Settings) never reports.
      if (ch >= ROWS || (note === 0 && ch === 0)) return;
      // Firmware before 2.4.0 cannot report its model. A touch beyond column 16 proves a 200.
      if (note > 16 && this.geom.model === 128 && this.dev.modelSource !== 'device') { this.setModel(200); return; }
      if (note >= this.geom.cols) return;
      this.touch(on, note, ch, vel);
    }
    /* ---- SPLIT (c0r2) as a pause button, for games that don't use it */
    get splitPauses() { const g = this.game; return !!g && g.id !== 'home' && !g.ownsSplit && !!g.key; }
    splitLit() {
      const g = this.game;
      if (g.paused) return true;
      return !['ready', 'gameover', 'exited', 'dying'].includes(g.state) && !g.resuming;
    }
    touch(on, c, r, vel) {
      if (c === 0 && r === SPLIT_ROW && this.splitPauses) {
        if (on && this.splitLit()) this.game.key({ code: 'KeyP', key: 'p', repeat: false, shiftKey: false, preventDefault() {} });
        return;
      }
      on ? this.game.touchDown(c, r, vel) : this.game.touchUp(c, r);
    }

    /* ---- loop */
    tick() {
      const now = performance.now();
      this.game.update(now);
      this.keepBest();
      this.game.render(this.surface, now);
      if (this.splitPauses && this.splitLit())
        this.surface.set(0, SPLIT_ROW, !this.game.paused || resumeLit(now) ? C.GREEN : C.OFF);
      if (this.dev.modeOn) this.surface.flush(this.midi, this.dev.fw != null && this.dev.fw >= 240);
    }
    // A best score is stored in the browser the moment it is beaten, so leaving mid-game or closing the page keeps it.
    keepBest() {
      const g = this.game;
      if (typeof g.score !== 'number' || typeof g.best !== 'number' || g.score <= g.best) return;
      g.best = g.score;
      try { localStorage.setItem(`lsgames.${g.id}.best`, String(g.best)); } catch (e) {}
    }
    run() {
      // A worker ticks so the game keeps time while the browser is in the background.
      let fallback = () => setInterval(() => this.tick(), 8);
      try {
        const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),8)'], { type: 'text/javascript' })));
        w.onmessage = () => this.tick();
        w.onerror = () => { w.terminate(); fallback(); fallback = () => {}; };
      } catch (e) { fallback(); }
      const paint = () => { this.paintMirror(); requestAnimationFrame(paint); };
      requestAnimationFrame(paint);
      window.addEventListener('pagehide', () => this.releaseDevice());
    }

    /* ---- log */
    logMidi(d) {
      if (!this.ui.logEnabled()) return;
      const st = d[0] & 0xF0, ch = (d[0] & 0x0F) + 1;
      let s;
      if (st === 0x90 && d[2]) s = `Note On   row ${ch - 1} col ${d[1]} vel ${d[2]}`;
      else if (st === 0x80 || st === 0x90) s = `Note Off  row ${ch - 1} col ${d[1]}`;
      else if (st === 0xB0 && d[1] >= 64 && d[1] < 90 && ch <= 8) s = `Y         row ${ch - 1} col ${d[1] - 64} = ${d[2]}`;
      else s = `ch ${ch} ` + [...d].map(b => b.toString(16).padStart(2, '0')).join(' ');
      this.logLines.push(`${(performance.now() / 1000).toFixed(3).padStart(9)}  ${s}`);
      if (this.logLines.length > 200) this.logLines.splice(0, this.logLines.length - 200);
      this.ui.showLog(this.logLines.join('\n'));
    }

    /* ---- mirror and simulator */
    buildMirror() {
      const g = this.geom, game = this.game, rot = this.rotated;
      const surf = this.ui.surfaceEl, zones = this.ui.zonesEl;
      surf.innerHTML = ''; this.cellEls = [];
      surf.classList.toggle('rotated', rot);
      // Every cell has a fixed place in the grid. Column 0 (the control switches) sits behind a gap track.
      if (rot) {
        // Seen from the left end: the instrument's right end is at the top, row 7 is on the left.
        const size = clamp(Math.floor((window.innerHeight * 0.82 - 40) / g.cols), 16, 30) + 'px';
        surf.style.gridTemplateColumns = `repeat(${ROWS}, ${size})`;
        surf.style.gridTemplateRows = `repeat(${g.N}, ${size}) 12px ${size}`;
        surf.style.maxWidth = '';
        this.place = (c, r) => [ROWS - r, c === 0 ? g.N + 2 : g.N - c + 1];
        zones.innerHTML = ''; zones.style.display = 'none';
      } else {
        const tracks = `minmax(0,1fr) 16px repeat(${g.N}, minmax(0,1fr))`;
        surf.style.gridTemplateColumns = tracks; surf.style.gridTemplateRows = '';
        surf.style.maxWidth = (g.cols * 44 + 62) + 'px';
        this.place = (c, r) => [c === 0 ? 1 : c + 2, ROWS - r];
        zones.style.display = ''; zones.style.gridTemplateColumns = tracks; zones.style.setProperty('--cols', g.N + 1.3);
        zones.style.maxWidth = surf.style.maxWidth;
        this.refreshLabels();
      }
      for (let r = ROWS - 1; r >= 0; r--) for (let c = 0; c < g.cols; c++) this.addCell(c, r);
      this.mirrorCache = new Int16Array(g.cols * ROWS).fill(-1);
    }
    // The labels under the simulated surface; a game whose labels change calls this (host.refreshLabels)
    refreshLabels() {
      const zones = this.ui.zonesEl;
      if (this.rotated || !this.game) return;
      const at = c => c === 0 ? 1 : c + 2;
      // keep each arrow with its word, so labels wrap between items (e.g. '↑ colors' / '↓ pattern')
      const wrap = l => l.replace(/([↑↓←→]) /g, '$1\u00a0');
      zones.innerHTML = this.game.labels().map(([a, b, l]) => `<span style="grid-column:${at(a)} / ${at(b) + 1}">${wrap(l)}</span>`).join('');
    }
    addCell(c, r) {
      const d = document.createElement('div');
      const z = this.game.cellZone(c, r);
      d.className = `cell${z ? ' z-' + z : ''}` + (c === 0 ? ' c0' : '') + (c === 0 && r === 0 ? ' gs' : '');
      d.dataset.c = c; d.dataset.r = r;
      const [gc, gr] = this.place(c, r);
      d.style.gridColumn = gc; d.style.gridRow = gr;
      if (c === 0) d.title = r === 0 ? 'Global Settings switch (not used)' : r === SPLIT_ROW && this.splitPauses ? 'SPLIT: pause / resume' : (this.game.cellTitle && this.game.cellTitle(c, r)) || 'Control switch (not used)';
      else if (this.game.cellTitle) { const t = this.game.cellTitle(c, r); if (t) d.title = t; }
      this.ui.surfaceEl.appendChild(d); this.cellEls[r * this.geom.cols + c] = d;
    }
    paintMirror() {
      const w = this.surface.want, cache = this.mirrorCache;
      if (!cache) return;
      for (let i = 0; i < w.length; i++) {
        if (w[i] === cache[i] || !this.cellEls[i]) continue;
        const css = LED_CSS[w[i]] || '', el = this.cellEls[i];
        el.style.backgroundColor = css; el.style.color = css;
        el.classList.toggle('lit', !!css);
        cache[i] = w[i];
      }
    }
    bindSimulator() {
      const surf = this.ui.surfaceEl;
      const cellAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.classList.contains('cell') && surf.contains(el) ? el : null; };
      // Y = position across the row: toward the next row up is 127.
      const yIn = (el, e) => {
        const rc = el.getBoundingClientRect();
        const f = this.rotated ? (e.clientX - rc.left) / rc.width : (e.clientY - rc.top) / rc.height;
        return clamp(Math.round(127 * (1 - f)), 0, 127);
      };
      // X = position along the row: the pad's right edge is 127.
      const xIn = (el, e) => {
        const rc = el.getBoundingClientRect();
        const f = this.rotated ? 1 - (e.clientY - rc.top) / rc.height : (e.clientX - rc.left) / rc.width;
        return clamp(Math.round(127 * f), 0, 127);
      };
      const sendX = (el, e, c, r) => {
        if (this.game.wantsX && this.game.touchX) this.game.touchX(c, r, xIn(el, e));
        // pressure: pens and touch screens report it; a mouse button counts as a medium press
        if (this.game.wantsZ && this.game.touchZ) this.game.touchZ(c, r, clamp(Math.round((e.pressure || 0.5) * 127), 0, 127));
      };
      // Shift+click adds a second simulated finger two rows away (a two-finger tap).
      surf.addEventListener('pointerdown', e => {
        const el = cellAt(e.clientX, e.clientY); if (!el) return;
        e.preventDefault(); surf.setPointerCapture(e.pointerId);
        const c = +el.dataset.c, r = +el.dataset.r;
        if (c === 0 && r === 0) return;                 // Global Settings
        const t = { c, r, extra: null };
        this.simTouches.set(e.pointerId, t);
        this.touch(true, c, r); if (c > 0) { sendX(el, e, c, r); this.game.touchY(c, r, yIn(el, e)); }
        if (e.shiftKey) { t.extra = { c, r: r >= 4 ? r - 3 : r + 3 }; this.game.touchDown(t.extra.c, t.extra.r); }
      });
      surf.addEventListener('pointermove', e => {
        const t = this.simTouches.get(e.pointerId); if (!t) return;
        const el = cellAt(e.clientX, e.clientY); if (!el) return;
        const c = +el.dataset.c, r = +el.dataset.r;
        if (c === 0) return;
        if (c !== t.c || r !== t.r) { this.game.touchDown(c, r); this.game.touchUp(t.c, t.r); t.c = c; t.r = r; }
        sendX(el, e, c, r); this.game.touchY(c, r, yIn(el, e));
      });
      const up = e => {
        const t = this.simTouches.get(e.pointerId); if (!t) return;
        if (t.extra) this.game.touchUp(t.extra.c, t.extra.r);
        this.touch(false, t.c, t.r); this.simTouches.delete(e.pointerId);
      };
      surf.addEventListener('pointerup', up);
      surf.addEventListener('pointercancel', up);
      // Movement keys repeat quickly while held, by our own timer (the system's repeat waits about half a
      // second): once at once, again after KEY_REPEAT_DELAY_MS, then every KEY_REPEAT_MS. The repeats reach the
      // game with repeat = true, like the system's, so keys that must not repeat can still ignore them.
      let rep = null;
      const stopRepeat = () => { if (rep) { clearTimeout(rep.timer); rep = null; } };
      const fire = () => {
        if (!rep) return;
        const { e } = rep;
        this.game.key({ code: e.code, key: e.key, repeat: true, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey,
                        metaKey: e.metaKey, target: e.target, preventDefault() {} });
        rep.timer = setTimeout(fire, KEY_REPEAT_MS);
      };
      document.addEventListener('keydown', e => {
        if (['SELECT', 'INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
        if (rep && e.key === 'Shift') rep.e = { ...rep.e, shiftKey: true };
        if (FAST_REPEAT_KEYS.has(e.code)) {
          if (e.repeat) { e.preventDefault(); return; }            // ours instead
          stopRepeat();
          if (this.game.key(e)) e.preventDefault();
          rep = { e: { code: e.code, key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, target: e.target } };
          rep.timer = setTimeout(fire, KEY_REPEAT_DELAY_MS);
          return;
        }
        if (this.game.key(e)) e.preventDefault();
      });
      document.addEventListener('keyup', e => {
        if (rep && e.code === rep.e.code) stopRepeat();
        if (rep && e.key === 'Shift') rep.e = { ...rep.e, shiftKey: false };
        if (['SELECT', 'INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
        if (this.game.keyUp && this.game.keyUp(e)) e.preventDefault();
      });
      window.addEventListener('blur', stopRepeat);
    }
  }

  return { sound, sfx, resumeTick, menu, startButton, Setup, MENU_COLORS, ROWS, C, RAINBOW, LED_CSS, COLOR_NAMES, FONT, textWidth, textCenterX, stackedHeight, stackedTop, clamp, geometry, MidiLink, Surface, Host };
})();
