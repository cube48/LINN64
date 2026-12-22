/* Pinball, played from the instrument's left end (the far end is the top of the table).
 *
 * Table coordinates: u = along the instrument (column number, grows away from the player),
 * v = across (row number: row 7 is the player's left, row 0 the right). Gravity pulls toward column 1.
 * The ball moves smoothly and is drawn at the nearest pixel.
 *  - Row 0 is the plunger lane. The lit "spring" fills its lower half; the ball waits on its tip and
 *    has to drive up the empty upper half to the rounded corner. Hold c2r1 (blinking) to pull the
 *    spring back, let go to shoot; a weak shot falls back onto the spring. An invisible guide keeps
 *    the lane apart from the table.
 *  - Flippers near columns 2-4: the red pads c1r8 and c1r1 work the left and right one (they flash when pressed).
 *  - SPLIT (green) pauses; resuming carries straight on, without a countdown.
 *  - Both far corners are rounded; cyan pixels are bumpers that kick the ball away.
 *  - Column 0 rows c0r7..c0r3 is the ball magazine (white, from the top).
 */
'use strict';
const Pinball = (() => {
  const { ROWS, C, clamp } = LS;
  const { WHITE, CYAN, BLUE, ORANGE, LIME, RED } = C;

  const G = 10;                 // gravity, cells/s²
  const MAX_SPEED = 34;
  const R = 0.45;               // ball radius (cells)
  const E_WALL = 0.55, E_FLIPPER = 0.2, E_BUMPER = 0.9;
  const BUMPER_R = 0.4, BUMPER_KICK = 7, BUMPER_POINTS = 10;
  const SIDE_KICK = 9;          // the kickers on the side walls push a little harder
  const FLIP_LEN = 2.5, FLIP_RAD = 0.3, FLIP_SPEED = 18;    // rad/s
  const COMPRESS_MS = 1000;     // full pull of the spring
  const LAUNCH_MIN = 10, LAUNCH_MAX = 34;
  const SUBSTEP = 0.002;        // s
  const BALLS = 3, MAX_SPARES = 5, EXTRA_BALL_EVERY = 1000;
  const DRAIN_MS = 1300;
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;
  const BUTTONS = { 7: 'left', 0: 'right' };                // c1r8, c1r1 (row index from the bottom)
  const PLUNGER = 2;                                        // c2r1: the plunger button; the spring starts above it
  const FLASH_MS = 120;                                     // a flipper button flashes white this long when pressed
  const MAGAZINE = [6, 5, 4, 3, 2];                         // c0r7 .. c0r3
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };
  // Flippers: hinged just inside the side walls (so a ball can't balance on the hinge); angles in the (u, v) plane.
  // Rest points down toward the drain.
  const FLIPPERS = {
    left:  { pivot: { u: 3.6, v: 7.25 }, rest: Math.atan2(-0.894, -0.447), active: Math.atan2(-0.894, 0.447) },
    right: { pivot: { u: 3.6, v: 0.75 }, rest: Math.atan2(0.894, -0.447),  active: Math.atan2(0.894, 0.447) },
  };

  // Ball against a segment a-b of thickness rad. segVel(qu, qv) gives the surface speed at the contact.
  function collideSeg(b, a, c, rad, e, segVel) {
    const abu = c.u - a.u, abv = c.v - a.v, len2 = abu * abu + abv * abv;
    const t = clamp(((b.u - a.u) * abu + (b.v - a.v) * abv) / len2, 0, 1);
    const qu = a.u + t * abu, qv = a.v + t * abv;
    const du = b.u - qu, dv = b.v - qv, d = Math.hypot(du, dv), min = R + rad;
    if (d >= min) return 0;
    const L = Math.sqrt(len2);
    const nu = d > 1e-6 ? du / d : -abv / L, nv = d > 1e-6 ? dv / d : abu / L;
    b.u = qu + nu * min; b.v = qv + nv * min;
    const sv = segVel ? segVel(qu, qv) : { u: 0, v: 0 };
    const vn = (b.vu - sv.u) * nu + (b.vv - sv.v) * nv;
    if (vn >= 0) return 0;
    b.vu -= (1 + e) * vn * nu; b.vv -= (1 + e) * vn * nv;
    return -vn;
  }
  // Pixels along a segment (for drawing).
  function rasterize(a, c, n = 8) {
    const out = new Set();
    for (let i = 0; i <= n; i++) {
      const u = Math.round(a.u + (c.u - a.u) * i / n), v = Math.round(a.v + (c.v - a.v) * i / n);
      if (v >= 0 && v < ROWS) out.add(u + ',' + v);
    }
    return [...out].map(s => s.split(',').map(Number));
  }

  class PinballGame {
    constructor() {
      this.id = 'pinball'; this.title = 'Pinball'; this.menuTitle = 'PBALL'; this.rotatedView = true;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.pinball.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) {
      const N = this.N = geo.N;
      this.restTip = Math.floor(N / 2) - 1;                  // spring at rest fills the lower half; the ball waits just above
      this.travel = Math.round((this.restTip - 2) * 0.6);    // how far a full pull moves it back
      this.corners = [
        [{ u: N - 2, v: -0.5 }, { u: N + 0.6, v: 2.1 }],     // lane side: turns the launched ball into the table
        [{ u: N + 0.6, v: 4.9 }, { u: N - 2, v: 7.5 }],
      ];
      this.cornerPx = this.corners.flatMap(([a, c]) => rasterize(a, c)).filter(([u]) => u <= N);
      const raw = [[N - 3, 3], [N - 3, 5], [N - 6, 4], [N - 9, 2], [N - 9, 6]];
      this.bumpers = raw.filter(([u]) => u > 6).map(([u, v]) => ({ u, v, flash: -1e9, kick: BUMPER_KICK }));
      // one kicker on each side wall, a little above the middle
      const side = Math.round(N / 2) + 1;
      this.bumpers.push({ u: side, v: ROWS - 1, flash: -1e9, kick: SIDE_KICK, side: true },
                        { u: side, v: 1, flash: -1e9, kick: SIDE_KICK, side: true });
    }
    cellZone(c, r) {
      if (c === 0) return 'system';
      if (c === 1) return BUTTONS[r] ? 'pad' : 'dead';
      if (c === PLUNGER && r === 0) return 'pad';
      if (c <= 3) return 'dead';
      return '';
    }
    cellTitle(c, r) {
      if (c === 0) return MAGAZINE.includes(r) ? 'Ball magazine' : '';
      if (c === 1) return BUTTONS[r] === 'left' ? 'c1r8: left flipper' : BUTTONS[r] === 'right' ? 'c1r1: right flipper' : '';
      return c === PLUNGER && r === 0 ? 'c2r1: plunger (hold, then let go)' : '';
    }
    labels() { return [[1, 3, 'plunger · flippers'], [4, this.N, 'table · tap to pause']]; }

    /* ---- state */
    start() {
      this.score = 0; this.balls = BALLS; this.nextExtra = EXTRA_BALL_EVERY;
      this.flip = {};
      for (const [k, f] of Object.entries(FLIPPERS)) this.flip[k] = { ...f, ang: f.rest, omega: 0, held: false, pressAt: -1e9 };
      this.paused = false; this.resuming = false; this.exitHold = null; this.menuShown = false;
      this.ball = null; this.comp = 0; this.holding = false;
      this.state = 'ready';
    }
    load() {
      this.ball = { u: this.restTip + 1, v: 0, vu: 0, vv: 0, lane: true };
      this.comp = 0; this.holding = false;
      this.state = 'load';
    }
    begin() { LS.sfx('start'); this.load(); }
    tipU() { return this.restTip - this.comp * this.travel; }
    pull(on) {
      if (on) {
        if (this.state !== 'load' || this.holding || !this.canPlay()) return;
        this.holding = true; this.holdStart = this.t; this.lastTick = 0;
      } else if (this.holding) {
        this.holding = false;
        const b = this.ball;
        b.u = this.tipU() + 1; b.vu = LAUNCH_MIN + (LAUNCH_MAX - LAUNCH_MIN) * this.comp;
        LS.sfx('launch', this.comp);
        this.comp = 0; this.state = 'play';
      }
    }
    drain() {
      LS.sfx('lose');
      this.balls--; this.ball = null; this.state = 'drained'; this.drainedAt = this.t;
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.pinball.best', String(this.best)); } catch (e) {} }
    }
    addScore(n) {
      this.score += n;
      if (this.score >= this.nextExtra) { this.nextExtra += EXTRA_BALL_EVERY; if (this.balls - 1 < MAX_SPARES) { this.balls++; LS.sfx('powerCatch'); } }
    }
    pause() { this.paused = true; this.resuming = false; this.holding = false; this.comp = 0; }
    exit() { LS.sfx('exit'); this.paused = false; this.resuming = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['load', 'play', 'drained'].includes(this.state)) this.pause(); }
    canPlay() { return !this.paused && !this.resuming && ['load', 'play'].includes(this.state); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }
    setFlipper(side, on) {
      const f = this.flip[side];
      if (!f || f.held === on) return;
      f.held = on && this.canPlay();
      if (f.held) { LS.sfx('flip'); f.pressAt = performance.now(); }
    }

    /* ---- clock and physics */
    update(now) {
      const dt = Math.min(50, now - this.lastReal); this.lastReal = now;
      LS.resumeTick(this, now);
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.resuming || this.state === 'exited' || this.state === 'ready') return;
      const t = (this.t += dt);
      switch (this.state) {
        case 'load':
        case 'play': {
          if (this.state === 'load' && this.holding) {
            this.comp = Math.min(1, (t - this.holdStart) / COMPRESS_MS);
            this.ball.u = this.tipU() + 1;
            if (t - this.lastTick >= 90 && this.comp < 1) { this.lastTick = t; LS.sfx('spring', this.comp); }
          }
          const n = Math.ceil(dt / 1000 / SUBSTEP);
          for (let i = 0; i < n && ['load', 'play'].includes(this.state); i++) this.physics(dt / 1000 / n);
          break;
        }
        case 'drained': if (t - this.drainedAt >= DRAIN_MS) { if (this.balls > 0) this.load(); else this.gameOver(); } break;
        case 'gameover':
          if (!this.menuShown && t >= this.scoreDoneAt()) this.menuShown = true;
          break;
      }
    }
    physics(h) {
      for (const f of Object.values(this.flip)) {
        const target = f.held ? f.active : f.rest, prev = f.ang;
        const step = FLIP_SPEED * h;
        f.ang = Math.abs(target - f.ang) <= step ? target : f.ang + Math.sign(target - f.ang) * step;
        f.omega = (f.ang - prev) / h;
      }
      if (this.state !== 'play') return;
      const b = this.ball, N = this.N;
      b.vu -= G * h;
      const sp = Math.hypot(b.vu, b.vv);
      if (sp > MAX_SPEED) { b.vu *= MAX_SPEED / sp; b.vv *= MAX_SPEED / sp; }
      b.u += b.vu * h; b.v += b.vv * h;

      if (b.lane) {                                         // in the plunger lane: straight up and down
        b.v = 0; b.vv = 0;
        if (b.u <= this.restTip + 1 && b.vu <= 0) {          // fell back onto the spring: shoot again
          b.u = this.restTip + 1; b.vu = 0; this.state = 'load'; return;
        }
        if (b.u > N - 2.4) b.lane = false;                   // reaches the rounded corner
        return;
      }
      // table walls: top, left side, and the spring row on the right (open at the top into the lane)
      const bounce = v => { if (Math.abs(v) > 6) LS.sfx('wall'); return -v * E_WALL; };
      if (b.u > N) { b.u = N; if (b.vu > 0) b.vu = bounce(b.vu); }
      if (b.v > ROWS - 1) { b.v = ROWS - 1; if (b.vv > 0) b.vv = bounce(b.vv); }
      const top = b.u >= N - 2.5;
      if (top && b.v < 0.5 && b.vu < 0 && Math.abs(b.vv) < 2) { b.lane = true; b.v = 0; b.vv = 0; return; }   // back down the lane
      if (!top && b.v < 1) { b.v = 1; if (b.vv < 0) b.vv = bounce(b.vv); }
      if (b.v < 0) { b.v = 0; if (b.vv < 0) b.vv = bounce(b.vv); }
      for (const [a, c] of this.corners) collideSeg(b, a, c, 0, E_WALL);
      for (const f of Object.values(this.flip)) {
        const tip = { u: f.pivot.u + FLIP_LEN * Math.cos(f.ang), v: f.pivot.v + FLIP_LEN * Math.sin(f.ang) };
        collideSeg(b, f.pivot, tip, FLIP_RAD, E_FLIPPER, (qu, qv) => ({ u: -f.omega * (qv - f.pivot.v), v: f.omega * (qu - f.pivot.u) }));
      }
      this.bumpers.forEach((p, i) => {
        const du = b.u - p.u, dv = b.v - p.v, d = Math.hypot(du, dv), min = R + BUMPER_R;
        if (d >= min || d < 1e-6) return;
        const nu = du / d, nv = dv / d;
        b.u = p.u + nu * min; b.v = p.v + nv * min;
        const vn = b.vu * nu + b.vv * nv;
        if (vn < 0) { b.vu -= (1 + E_BUMPER) * vn * nu; b.vv -= (1 + E_BUMPER) * vn * nv; }
        b.vu += nu * p.kick; b.vv += nv * p.kick;
        if (this.t - p.flash > 80) { p.flash = this.t; this.addScore(BUMPER_POINTS); LS.sfx('bump', i); }
      });
      if (b.u < 1.2) this.drain();
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited') return;
      if (c === 0) { if (this.state === 'ready') this.begin(); return; }
      if (c === 1 && BUTTONS[r]) { if (this.state === 'ready') return this.begin(); return this.setFlipper(BUTTONS[r], true); }
      if (c === PLUNGER && r === 0) { if (this.state === 'ready') return this.begin(); return this.pull(true); }
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (c <= 3) return;
      if (this.state === 'ready') return this.begin();
      LS.sfx('ui');
      if (this.state === 'gameover') { this.menuShown = true; return; }
      this.pause();
    }
    touchUp(c, r) {
      if (c === 1 && BUTTONS[r]) return this.setFlipper(BUTTONS[r], false);
      if (c === PLUNGER && r === 0) return this.pull(false);
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; break;        // straight on, no countdown
        case 'restart': case 'newgame': this.start(); this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'KeyZ': case 'ArrowLeft': if (!e.repeat) this.setFlipper('left', true); return true;
        case 'Slash': case 'ArrowRight': if (!e.repeat) this.setFlipper('right', true); return true;
        case 'ArrowDown': case 'Space': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause' && e.code === 'Space') this.doAction('resume', now);
          else if (kind === 'gameover' && e.code === 'Space') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else this.pull(true);
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (['load', 'play', 'drained'].includes(this.state)) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }
    keyUp(e) {
      switch (e.code) {
        case 'KeyZ': case 'ArrowLeft': this.setFlipper('left', false); return true;
        case 'Slash': case 'ArrowRight': this.setFlipper('right', false); return true;
        case 'ArrowDown': case 'Space': this.pull(false); return true;
      }
      return false;
    }

    /* ---- final score: digits stacked along the table, upright for the player, sliding down from the far end */
    scoreLayout() {
      const str = String(this.score), H = LS.stackedHeight(str);
      return { H, target: LS.stackedTop(str, this.N), fits: H <= this.N };    // target: the top column when centered
    }
    scoreTop() {
      const { H, target, fits } = this.scoreLayout();
      const top = this.N + H - Math.floor((this.t - this.goStart - 600) / SCORE_SLIDE_MS);
      return fits ? Math.max(target, top) : top;
    }
    scoreDoneAt() {
      const { H, target, fits } = this.scoreLayout();
      const steps = fits ? this.N + H - target : this.N + H;          // too long (128): it slides all the way through
      return this.goStart + 600 + steps * SCORE_SLIDE_MS + (fits ? SCORE_HOLD_MS : 0);
    }
    drawScore(s) {
      s.drawStacked(String(this.score), this.scoreTop(), () => WHITE, 1, this.N);
    }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      if (this.state === 'gameover') {
        if (!this.menuShown && this.t - this.goStart > 600) this.drawScore(s);
      } else {
        // spring (row 0); while loading it shrinks back toward c1r1
        const tip = Math.round(this.state === 'load' ? this.tipU() : this.restTip);
        for (let c = PLUNGER + 1; c <= tip; c++) s.set(c, 0, this.color || LIME);
        if (this.state === 'load' && blink(200)) s.set(PLUNGER, 0, this.color || LIME);
        for (const [u, v] of this.cornerPx) s.set(u, v, BLUE);
        for (const p of this.bumpers) s.set(p.u, p.v, this.t - p.flash < 120 ? WHITE : p.side ? C.MAGENTA : CYAN);
        for (const f of Object.values(this.flip)) {
          const tipP = { u: f.pivot.u + FLIP_LEN * Math.cos(f.ang), v: f.pivot.v + FLIP_LEN * Math.sin(f.ang) };
          for (const [u, v] of rasterize(f.pivot, tipP, 6)) s.set(u, v, ORANGE);
        }
        if (this.ball) s.set(Math.round(this.ball.u), clamp(Math.round(this.ball.v), 0, ROWS - 1), WHITE);
        if (this.state === 'ready') LS.startButton.draw(s, (1 + this.N) / 2, now);
        // column 1: the flipper buttons (red, a short white flash when pressed); column 0: the ball magazine
        for (const [r, side] of Object.entries(BUTTONS)) { const f = this.flip[side]; s.set(1, +r, f.held && now - f.pressAt < FLASH_MS ? WHITE : RED); }
        MAGAZINE.forEach((r, i) => { if (i < this.balls - 1) s.set(0, r, WHITE); });
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Balls ${this.balls}` }; }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the green square, the table or a flipper button to start · Best ${this.best}`;
        case 'gameover': return `Game over · Score ${this.score} · Best ${this.best}`;
      }
      const what = this.state === 'load' ? 'Hold c2r1 and let go to shoot' : this.state === 'drained' ? 'Ball lost' : 'Playing';
      return (this.paused ? 'Paused · ' : '') + `${what} · Balls ${this.balls} · Score ${this.score} · Best ${this.best}`;
    }
  }
  return new PinballGame();
})();
