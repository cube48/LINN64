/* GOLF: golf for 1 to 6 players, played from the front of the instrument.
 *
 * Setup: the LinnStrument shows "P2 H8". The number of players blinks first: swipe up or down to change it
 * (1-6), tap it to confirm; then the number of holes blinks (8-16), set it the same way and tap it.
 * Then the blinking green start square tees off.
 * Holes come in order of difficulty: the later ones (10-16) are harder.
 *
 * Course: columns L..N, all 8 rows (L = 3). The ball (white) starts at the tee on the left; the hole (green)
 * sits in open space near the right. Blue walls stick out from the long edges (and some stand free or box
 * the hole in); the ball bounces off them and off the course edges, losing some speed.
 * Aim and shoot as in Pool: tap the course to aim at that exact point (X and Y inside the pad), hold
 * column 1 to charge (green, yellow, red), let go to putt. Column 2 pauses (so does SPLIT).
 *
 * Players take turns per hole: each plays the hole out in order. Column 0 counts the current player's strokes.
 * A ball rolling too fast lips out over the hole. After 6 strokes the turn ends with 6.
 * With 2 or more players the fewest strokes win the hole (a shared best wins nothing); holes won add up to
 * the total score, ties broken by fewer strokes in total. Alone, the score is the total of strokes (lower is better).
 */
'use strict';
// The game was called Mini Golf (MGOLF, id mgolf) at first: carry its saved settings and best scores over once.
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith('lsgames.golf.')) {
      const nk = 'lsgames.golf.' + k.slice(14);
      if (localStorage.getItem(nk) == null) localStorage.setItem(nk, localStorage.getItem(k));
      localStorage.removeItem(k);
    }
  }
  if (localStorage.getItem('lsgames.game') === 'mgolf') localStorage.setItem('lsgames.game', 'golf');
} catch (e) {}
const Golf = (() => {
  const { ROWS, C, textWidth, clamp } = LS;
  const { WHITE, GREEN, YELLOW, RED, BLUE, CYAN, LIME, ORANGE, PINK, MAGENTA, OFF } = C;

  const PLAYER_COLORS = [CYAN, LIME, ORANGE, PINK, MAGENTA, RED];
  const COLOR_WORDS = ['cyan', 'lime', 'orange', 'pink', 'magenta', 'red'];
  const PLAYERS = [1, 2, 3, 4, 5, 6], HOLE_COUNTS = [8, 9, 10, 11, 12, 13, 14, 15, 16];
  const WALL = BLUE, HOLE = GREEN, BALL = WHITE;
  const CHARGE_MS = 1200, V_MIN = 1.5, V_MAX = 26;   // full power rolls about 42 pads (two course lengths)
  const DECEL = 4, DRAG = 0.25;            // rolling friction: dv/dt = -(DECEL + DRAG * v)
  const BOUNCE = 0.72;                     // walls and edges keep this much of the speed
  const RADIUS = 0.3;                      // ball radius, in pads
  const CUP_R = 0.45, CUP_MAX_V = 5;       // the ball drops when this close to the hole's middle and slower than this
                                           // (a ball that would stop within about 2.5 pads)
  const STEP_S = 0.002;
  const MAX_STROKES = 6;
  const MAGAZINE = [7, 6, 5, 4, 3, 2];     // stroke counter, PER-SPL-SET .. SWITCH 2 (SPLIT pauses)
  const TURN_MS = 1000, HOLED_MS = 1100, RESULT_MS = 2200;
  const SLIDE_MS = 70, HOLD_MS = 2400;
  const MENUS = {
    setup:    { top: ['resume', null, null],          bottom: ['mute', 'games', 'exit'] },
    pause:    { top: ['resume', 'restart', 'newgame'], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['rematch', null, 'newgame'],     bottom: ['mute', 'games', 'exit'] },
  };

  // Holes. x is a fraction of the course width (0 = first column, 1 = last), rows count from the bottom (0..7).
  // top: walls hanging from the top edge [x, length]; bot: walls standing on the bottom edge [x, length];
  // free: free-standing walls [x, row0, row1]. tee and cup: [x, row].
  // box: walls on the 8 pads around the hole except one side ('left', 'right', 'top', 'bottom'), which stays open.
  // In order of difficulty: a game of n holes plays the first n.
  const HOLES = [
    { tee: [0.04, 4], cup: [0.86, 3], top: [[0.40, 2]], bot: [[0.62, 2]] },
    { tee: [0.04, 2], cup: [0.86, 5], top: [[0.30, 5]], bot: [[0.58, 5]] },
    { tee: [0.04, 1], cup: [0.82, 2], top: [[0.50, 1]], bot: [[0.50, 5]] },          // the gap is high up: bank it
    { tee: [0.04, 4], cup: [0.88, 6], top: [[0.45, 5]], bot: [[0.24, 5], [0.68, 5]] },
    { tee: [0.04, 4], cup: [0.84, 4], top: [[0.30, 2]], bot: [[0.30, 2]], free: [[0.62, 2, 5]] },
    { tee: [0.04, 1], cup: [0.90, 3], top: [[0.40, 2], [0.70, 3]], bot: [[0.70, 3]] },
    { tee: [0.04, 4], cup: [0.88, 1], top: [[0.20, 3], [0.44, 3], [0.68, 3]], bot: [[0.32, 3], [0.56, 3], [0.80, 3]] },
    { tee: [0.04, 4], cup: [0.84, 4], top: [[0.84, 2]], bot: [[0.84, 2]], free: [[0.94, 2, 5], [0.58, 3, 4]] },
    { tee: [0.04, 6], cup: [0.86, 6], top: [[0.34, 6]], bot: [[0.64, 6]] },
    // harder: three long walls to zigzag through
    { tee: [0.04, 6], cup: [0.92, 6], top: [[0.28, 6], [0.76, 6]], bot: [[0.52, 6]] },
    // a field of blocks, the last one right in front of the hole
    { tee: [0.04, 4], cup: [0.92, 4], free: [[0.20, 3, 4], [0.36, 1, 2], [0.36, 5, 6], [0.52, 3, 4], [0.66, 1, 2], [0.66, 5, 6], [0.80, 3, 4]] },
    // the hole is boxed in, open to the back: bank it off the far edge
    { tee: [0.04, 4], cup: [0.80, 4], top: [[0.42, 3]], bot: [[0.42, 3]], box: 'right' },
    // two gates at different heights, then a block
    { tee: [0.04, 6], cup: [0.92, 5], top: [[0.28, 3], [0.58, 5]], bot: [[0.28, 3], [0.58, 1]], free: [[0.80, 3, 6]] },
    // the hole is boxed in, open at the top: come down onto it
    { tee: [0.04, 1], cup: [0.74, 3], top: [[0.42, 5]], box: 'top' },
    // a maze of four walls
    { tee: [0.04, 1], cup: [0.94, 1], top: [[0.22, 5], [0.62, 5]], bot: [[0.42, 5], [0.82, 5]] },
    // the finale: a block, a gate, and the hole boxed in, open to the back
    { tee: [0.04, 4], cup: [0.82, 4], top: [[0.50, 3]], bot: [[0.50, 3]], free: [[0.26, 2, 5]], box: 'right' },
  ];

  class GolfGame {
    constructor() {
      this.id = 'golf'; this.title = 'Golf'; this.rotatedView = false; this.wantsX = true;
      this.t = 0; this.lastReal = performance.now();
      const saved = (k, list, def) => { try { const v = +localStorage.getItem(`lsgames.golf.${k}`); return list.includes(v) ? v : def; } catch (e) { return def; } };
      this.nPlayers = saved('players', PLAYERS, 2);
      this.nHoles = saved('holes', HOLE_COUNTS, 8);
      this.setup = new LS.Setup([
        { label: 'P', name: 'players', values: PLAYERS, get: () => this.nPlayers, set: v => this.configure({ players: v }) },
        { label: 'H', name: 'holes', values: HOLE_COUNTS, get: () => this.nHoles, set: v => this.configure({ holes: v }) },
      ], () => { this.state = 'ready'; });
    }
    // Settings from the setup screen or the page; a game in progress keeps its own until the next one.
    configure({ players, holes }) {
      if (PLAYERS.includes(players)) { this.nPlayers = players; try { localStorage.setItem('lsgames.golf.players', String(players)); } catch (e) {} }
      if (HOLE_COUNTS.includes(holes)) { this.nHoles = holes; try { localStorage.setItem('lsgames.golf.holes', String(holes)); } catch (e) {} }
    }
    bestKey() { return `lsgames.golf.best${this.holeCount}`; }
    setGeometry(geo) { this.N = geo.N; this.L = 3; this.R = geo.N; }
    cellZone(c) { return c === 0 ? 'system' : c === 1 ? 'pad' : c < this.L ? 'dead' : 'ctrl'; }
    cellTitle(c, r) {
      if (c === 1) return 'Hold to charge, let go to putt';
      if (this.state === 'setup' && c >= 1) return 'Swipe ↕ to change the blinking number, tap it to confirm';
      if (c > 1 && c < this.L) return 'Tap to pause';
      if (c === 0) return MAGAZINE.includes(r) ? 'Strokes on this hole' : '';
      return '';
    }
    labels() { return [[1, 1, 'putt'], [2, this.L - 1, 'pause'], [this.L, this.N, 'course: tap to aim']]; }

    /* ---- course */
    colAt(f) { return this.L + Math.round(f * (this.R - this.L)); }
    buildHole(i) {
      const h = HOLES[i], walls = new Set(), key = (c, r) => c * ROWS + r;
      for (const [f, len] of h.top || []) for (let k = 0; k < len; k++) walls.add(key(this.colAt(f), ROWS - 1 - k));
      for (const [f, len] of h.bot || []) for (let k = 0; k < len; k++) walls.add(key(this.colAt(f), k));
      for (const [f, r0, r1] of h.free || []) for (let r = r0; r <= r1; r++) walls.add(key(this.colAt(f), r));
      this.walls = walls;
      this.tee = { x: this.colAt(h.tee[0]), y: h.tee[1] };
      this.cup = { x: this.colAt(h.cup[0]), y: h.cup[1] };
      if (h.box) {
        const open = { left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] }[h.box];
        for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
          if (!dc && !dr) continue;
          if ((open[0] && dc === open[0]) || (open[1] && dr === open[1])) continue;
          const c = this.cup.x + dc, r = this.cup.y + dr;
          if (c >= this.L && c <= this.R && r >= 0 && r < ROWS) walls.add(key(c, r));
        }
      }
      walls.delete(key(this.tee.x, this.tee.y)); walls.delete(key(this.cup.x, this.cup.y));
    }
    isWall(c, r) { return this.walls.has(c * ROWS + r); }

    /* ---- state */
    start() {
      this.paused = false; this.exitHold = null; this.menuShown = false;
      this.charge = null; this.chargeTouches = new Set(); this.keyCharge = false; this.touchCell = null;
      this.hole = 0; this.ball = null;
      this.newGame();
      this.buildHole(0);
      this.setup.reset();
      this.state = 'setup';
    }
    newGame() {
      const n = this.players = this.nPlayers;
      this.holeCount = this.nHoles;
      this.wins = Array(n).fill(0); this.totals = Array(n).fill(0); this.strokes = PLAYERS.slice(0, n).map(() => []);
      try { this.best = +localStorage.getItem(this.bestKey()) || null; } catch (e) { this.best = null; }
      this.newBest = false;
    }
    begin() { this.paused = false; this.menuShown = false; this.newGame(); LS.sfx('start'); this.startHole(0); }
    startHole(i) {
      this.hole = i; this.buildHole(i);
      this.player = 0; this.startTurn(true);
    }
    startTurn(newHole) {
      this.count = 0;
      this.ball = { x: this.tee.x, y: this.tee.y, vx: 0, vy: 0 };
      this.aim = { x: this.cup.x, y: this.cup.y };
      this.state = 'turn'; this.turnEnd = this.t + TURN_MS * (newHole ? 2 : 1); this.newHole = newHole;
    }
    pause() { this.paused = true; this.charge = null; this.chargeTouches.clear(); this.keyCharge = false; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['setup', 'turn', 'aim', 'roll', 'holed', 'result'].includes(this.state)) this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return this.state === 'setup' || this.state === 'ready' ? 'setup' : 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    /* ---- aiming and putting (as in Pool) */
    aimAt(x, y) { if (Math.hypot(x - this.ball.x, y - this.ball.y) >= 0.6) this.aim = { x, y }; }
    aimDir() {
      const dx = this.aim.x - this.ball.x, dy = this.aim.y - this.ball.y, d = Math.hypot(dx, dy) || 1;
      return [dx / d, dy / d];
    }
    rotateAim(deg) {
      const [ux, uy] = this.aimDir(), a = Math.atan2(uy, ux) + deg * Math.PI / 180;
      this.aim = { x: this.ball.x + 6 * Math.cos(a), y: this.ball.y + 6 * Math.sin(a) };
    }
    power() { return this.charge == null ? 0 : clamp((this.t - this.charge) / CHARGE_MS, 0, 1); }
    startCharge() { if (this.state === 'aim' && this.charge == null) { this.charge = this.t; this.lastTick = -1; } }
    release() {
      if (this.state !== 'aim' || this.charge == null || this.paused) { this.charge = null; return; }
      const p = this.power(), [ux, uy] = this.aimDir(), v = V_MIN + (V_MAX - V_MIN) * p;
      this.charge = null;
      this.ball.vx = ux * v; this.ball.vy = uy * v;
      this.count++;
      LS.sfx('cue', p);
      this.state = 'roll';
    }

    /* ---- physics */
    simulate(seconds) {
      const b = this.ball, xl = this.L - 0.5 + RADIUS, xr = this.R + 0.5 - RADIUS, yb = -0.5 + RADIUS, yt = ROWS - 0.5 - RADIUS;
      let steps = Math.ceil(seconds / STEP_S);
      const dt = seconds / steps;
      while (steps--) {
        const v = Math.hypot(b.vx, b.vy);
        if (v === 0) return;
        const nv = Math.max(0, v - (DECEL + DRAG * v) * dt);
        if (nv < 0.12) { b.vx = b.vy = 0; return; }
        b.vx *= nv / v; b.vy *= nv / v;
        b.x += b.vx * dt; b.y += b.vy * dt;
        // the cup: a slow ball drops in, a fast one rolls over it
        if (Math.hypot(b.x - this.cup.x, b.y - this.cup.y) < CUP_R) {
          if (nv < CUP_MAX_V) return this.holed();
          if (!this.lipped) { this.lipped = true; LS.sfx('clack', 4); }
        } else this.lipped = false;
        let hit = 0;
        if (b.x < xl) { b.x = 2 * xl - b.x; b.vx = -b.vx * BOUNCE; b.vy *= BOUNCE; hit = Math.abs(b.vx); }
        if (b.x > xr) { b.x = 2 * xr - b.x; b.vx = -b.vx * BOUNCE; b.vy *= BOUNCE; hit = Math.abs(b.vx); }
        if (b.y < yb) { b.y = 2 * yb - b.y; b.vy = -b.vy * BOUNCE; b.vx *= BOUNCE; hit = Math.abs(b.vy); }
        if (b.y > yt) { b.y = 2 * yt - b.y; b.vy = -b.vy * BOUNCE; b.vx *= BOUNCE; hit = Math.abs(b.vy); }
        // walls: each wall pad is a unit square; push the ball out along the nearest point and reflect
        const c0 = Math.round(b.x), r0 = Math.round(b.y);
        for (let c = c0 - 1; c <= c0 + 1; c++) for (let r = r0 - 1; r <= r0 + 1; r++) {
          if (!this.isWall(c, r)) continue;
          const px = clamp(b.x, c - 0.5, c + 0.5), py = clamp(b.y, r - 0.5, r + 0.5);
          let dx = b.x - px, dy = b.y - py, d = Math.hypot(dx, dy);
          if (d >= RADIUS) continue;
          if (d === 0) {           // center inside the square: leave the way it came
            const sp = Math.hypot(b.vx, b.vy) || 1; dx = -b.vx / sp; dy = -b.vy / sp; d = 1;
            b.x = px + dx * RADIUS; b.y = py + dy * RADIUS;
          } else { b.x = px + dx / d * RADIUS; b.y = py + dy / d * RADIUS; }
          const nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx -= (1 + BOUNCE) * vn * nx; b.vy -= (1 + BOUNCE) * vn * ny;
            b.vx *= 0.92; b.vy *= 0.92;
            hit = Math.max(hit, -vn);
          }
        }
        if (hit > 1) LS.sfx('cushion', hit);
      }
    }
    holed() {
      const b = this.ball;
      b.x = this.cup.x; b.y = this.cup.y; b.vx = b.vy = 0;
      LS.sfx('pocket'); setTimeout(() => LS.sfx('confirm'), 200);
      this.inCup = true;
      this.endTurn();
    }
    // The ball stopped (or dropped): next stroke, or the turn is over.
    settled() {
      if (this.count >= MAX_STROKES) { LS.sfx('back'); this.inCup = false; return this.endTurn(); }
      this.state = 'aim';
      const [ux, uy] = this.lastDir || [1, 0];
      this.aim = { x: this.ball.x + 6 * ux, y: this.ball.y + 6 * uy };
    }
    endTurn() {
      this.strokes[this.player][this.hole] = this.count;
      this.totals[this.player] += this.count;
      this.state = 'holed'; this.phaseEnd = this.t + HOLED_MS;
    }
    afterHoled() {
      if (this.player + 1 < this.players) { this.player++; return this.startTurn(false); }
      const st = this.strokes.map(s => s[this.hole]), low = Math.min(...st);
      // fewest strokes win the hole; a shared best wins nothing (and alone there is nobody to beat)
      this.holeWinner = this.players > 1 && st.filter(v => v === low).length === 1 ? st.indexOf(low) : -1;
      if (this.holeWinner >= 0) { this.wins[this.holeWinner]++; LS.sfx('win'); } else LS.sfx('confirm');
      this.state = 'result'; this.phaseEnd = this.t + RESULT_MS;
    }
    afterResult() {
      if (this.hole + 1 < this.holeCount) return this.startHole(this.hole + 1);
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.players === 1) {
        this.winner = 0;
        this.newBest = this.best == null || this.totals[0] < this.best;
        if (this.newBest) { this.best = this.totals[0]; try { localStorage.setItem(this.bestKey(), String(this.best)); } catch (e) {} }
        LS.sfx(this.newBest ? 'win' : 'over');
        return;
      }
      // most holes won; equal: fewest strokes; still equal at the top: a tie
      const order = PLAYERS.slice(0, this.players).map(p => p - 1)
        .sort((a, b) => this.wins[b] - this.wins[a] || this.totals[a] - this.totals[b]);
      const [a, b] = order;
      this.winner = this.wins[a] === this.wins[b] && this.totals[a] === this.totals[b] ? -1 : a;
      LS.sfx(this.winner >= 0 ? 'win' : 'over');
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.state === 'setup' && !this.paused) this.setup.update(now);
      if (this.paused || this.state === 'exited' || this.state === 'setup') return;
      const t = (this.t += dt);
      switch (this.state) {
        case 'gameover': if (!this.menuShown && t >= this.endDoneAt()) this.menuShown = true; break;
        case 'turn': if (t >= this.turnEnd) { this.state = 'aim'; this.inCup = false; } break;
        case 'aim':
          if (this.charge != null) {
            const tick = Math.floor(this.power() * 8);
            if (tick !== this.lastTick) { this.lastTick = tick; LS.sfx('spring', tick / 8); }
          }
          break;
        case 'roll':
          this.simulate(dt / 1000);
          if (this.state === 'roll' && this.ball.vx === 0 && this.ball.vy === 0) this.settled();
          break;
        case 'holed': if (t >= this.phaseEnd) this.afterHoled(); break;
        case 'result': if (t >= this.phaseEnd) this.afterResult(); break;
      }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (this.state === 'gameover') { LS.sfx('ui'); this.menuShown = true; return; }
      if (this.state === 'setup') { this.setup.touchDown(c, r, now); return; }
      if (this.state === 'ready') { if (LS.startButton.at((1 + this.N) / 2, c, r)) this.begin(); else if (c === 2) { LS.sfx('ui'); this.pause(); } return; }
      if (c === 1) { this.chargeTouches.add(r); this.startCharge(); return; }
      if (c < this.L) { LS.sfx('ui'); this.pause(); return; }
      if (this.state === 'aim') { this.touchCell = { c, r, x: c, y: r }; this.aimAt(c, r); }
    }
    // exact finger position inside the pad (0..127 edge to edge), as in Pool
    touchX(c, r, v) { this.touchFine(c, r, 'x', c - 0.5 + clamp(v, 0, 127) / 127); }
    touchY(c, r, v) { if (this.state === 'setup' && !this.menuKind()) this.setup.touchY(c, r, v); else this.touchFine(c, r, 'y', r - 0.5 + clamp(v, 0, 127) / 127); }
    touchFine(c, r, axis, pos) {
      const t = this.touchCell;
      if (this.state !== 'aim' || !t || t.c !== c || t.r !== r || this.menuKind()) return;
      t[axis] = pos; this.aimAt(t.x, t.y);
    }
    touchUp(c, r) {
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
      if (this.state === 'setup') { this.setup.touchUp(c, r); return; }
      if (this.touchCell && this.touchCell.c === c && this.touchCell.r === r) this.touchCell = null;
      if (c === 1 && this.chargeTouches.delete(r) && !this.chargeTouches.size && !this.keyCharge) this.putt();
    }
    putt() { if (this.state === 'aim' && this.charge != null) this.lastDir = this.aimDir(); this.release(); }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; break;
        case 'restart': case 'rematch': this.begin(); break;
        case 'newgame': this.start(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      if (this.state === 'setup' && !this.paused && this.setup.key(e)) return true;
      const rot = { ArrowLeft: 1, ArrowRight: -1, ArrowUp: 1, ArrowDown: -1 }[e.code];
      if (rot && this.state === 'aim' && !this.paused) { this.rotateAim(rot * (e.shiftKey ? 0.5 : 3)); return true; }
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (kind === 'pause' || kind === 'setup') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('rematch', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else if (this.state === 'ready') this.begin();
          else if (this.state === 'aim') { this.keyCharge = true; this.startCharge(); }
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (!['gameover', 'exited'].includes(this.state)) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }
    keyUp(e) {
      if (e.code === 'Space' && this.keyCharge) { this.keyCharge = false; if (!this.chargeTouches.size) this.putt(); return true; }
      return false;
    }

    /* ---- texts */
    centerX(str) { return 2 + Math.floor((this.N - 1 - textWidth(str)) / 2); }
    endText() { return this.players === 1 ? String(this.totals[0]) : this.winner >= 0 ? `P${this.winner + 1}` : 'TIE'; }
    endX() { return Math.max(LS.textCenterX(this.endText(), this.N), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SLIDE_MS)); }
    endDoneAt() { return this.goStart + 600 + (this.N + 1 - LS.textCenterX(this.endText(), this.N)) * SLIDE_MS + HOLD_MS; }

    /* ---- rendering */
    aimCells() {
      const [ux, uy] = this.aimDir(), out = [], seen = new Set(), b = this.ball;
      const bc = Math.round(b.x), br = Math.round(b.y);
      for (let d = 0.5; d < 40; d += 0.25) {
        const x = b.x + ux * d, y = b.y + uy * d, c = Math.round(x), r = Math.round(y);
        if (c < this.L || c > this.R || r < 0 || r >= ROWS || this.isWall(c, r)) break;
        const k = c * ROWS + r;
        if (Math.max(Math.abs(c - bc), Math.abs(r - br)) <= 1 || seen.has(k)) continue;
        seen.add(k); out.push([c, r]);
      }
      return out;
    }
    drawCourse(s, now) {
      for (const k of this.walls) s.set(Math.floor(k / ROWS), k % ROWS, WALL);
      s.set(this.cup.x, this.cup.y, HOLE);
    }
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const blink = ms => Math.floor(now / ms) % 2 === 0, pc = PLAYER_COLORS[this.player] ?? CYAN;
      switch (this.state) {
        case 'setup': this.setup.draw(s, 2, this.N, now); break;
        case 'ready': LS.startButton.draw(s, (1 + this.N) / 2, now); break;
        case 'turn': {
          // a new hole shows its number (yellow) first, then whose turn it is (alone: just the number)
          const showHole = this.newHole && (this.players === 1 || this.turnEnd - this.t > TURN_MS);
          const str = showHole ? String(this.hole + 1) : `P${this.player + 1}`;
          s.drawText(str, this.centerX(str), () => showHole ? YELLOW : pc, 2, this.N);
          break;
        }
        case 'result': {
          // this hole's strokes in the players' colors (with colons if they fit); the winner's number blinks.
          // Too many players for the width: only the winner (or a white "-" for no winner).
          const st = this.strokes.map(v => v[this.hole]), w = this.holeWinner;
          let str = st.join(':');
          if (textWidth(str) > this.N - 1) str = st.join('');
          if (textWidth(str) > this.N - 1) {
            str = w >= 0 ? `P${w + 1}` : '-';
            s.drawText(str, this.centerX(str), () => w >= 0 ? (blink(200) ? PLAYER_COLORS[w] : OFF) : WHITE, 2, this.N);
            break;
          }
          const digitOf = []; [...str].forEach((ch, i) => { if (ch !== ':') digitOf[i] = digitOf.filter(x => x != null).length; });
          s.drawText(str, this.centerX(str), i => {
            const p = digitOf[i];
            if (p == null) return WHITE;
            return p === w && !blink(200) ? OFF : PLAYER_COLORS[p];
          }, 2, this.N);
          break;
        }
        case 'gameover':
          if (!this.menuShown && this.t - this.goStart > 600)
            s.drawText(this.endText(), this.endX(), () => this.players === 1 ? (this.newBest ? YELLOW : CYAN) : this.winner >= 0 ? PLAYER_COLORS[this.winner] : WHITE, 1, this.N);
          break;
        default: {   // aim, roll, holed
          this.drawCourse(s, now);
          if (this.state === 'aim') {
            const shift = Math.floor(now / 110);
            this.aimCells().forEach(([c, r], i) => { if ((i + shift) % 3 !== 0) s.set(c, r, WHITE); });
          }
          const b = this.ball;
          if (this.state === 'holed' && this.inCup) { if (blink(120)) s.set(this.cup.x, this.cup.y, BALL); }
          else s.set(Math.round(b.x), Math.round(b.y), BALL);
          if (this.state === 'aim') {
            if (this.charge == null) { s.fillCol(1, pc); if (Math.floor(now / 300) % 2) s.set(1, 0, OFF); }   // the bottom pad blinks: hold here
            else {
              const lit = Math.max(1, Math.ceil(this.power() * ROWS));
              for (let r = 0; r < lit; r++) s.set(1, r, r < 3 ? GREEN : r < 6 ? YELLOW : RED);
            }
          }
          MAGAZINE.forEach((r, i) => { if (i < this.count) s.set(0, r, pc); });
        }
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() {
      const c = i => LS.LED_CSS[PLAYER_COLORS[i]];
      if (this.state === 'setup' || this.state === 'ready') return { parts: [{ text: '-' }], sub: `${this.nPlayers} player${this.nPlayers > 1 ? 's' : ''} · ${this.nHoles} holes` };
      const where = `Hole ${this.hole + 1}/${this.holeCount}`;
      if (this.players === 1)
        return { value: this.totals[0], best: this.best ?? undefined, sub: `${where} · strokes (fewer is better)` };
      const parts = [];
      this.wins.forEach((w, i) => { if (i) parts.push({ text: ':' }); parts.push({ text: String(w), color: c(i) }); });
      return { parts, sub: `${where} · holes won · strokes ${this.totals.join(':')}` };
    }
    describe() {
      const n = this.players;
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'setup': return (this.paused ? 'Menu · ' : '') + this.setup.describe();
        case 'ready': return (this.paused ? 'Menu · ' : '') + `${this.nPlayers} player${this.nPlayers > 1 ? 's' : ''}, ${this.nHoles} holes: tap the green square to tee off`;
        case 'gameover':
          if (n === 1) return `Done: ${this.totals[0]} strokes over ${this.holeCount} holes` + (this.newBest ? ' · new best!' : this.best != null ? ` · best ${this.best}` : '');
          return this.winner >= 0 ? `Player ${this.winner + 1} wins with ${this.wins[this.winner]} hole${this.wins[this.winner] === 1 ? '' : 's'} (holes won ${this.wins.join(':')})`
                                  : `Tie: holes won ${this.wins.join(':')}, strokes ${this.totals.join(':')}`;
        case 'result': return `Hole ${this.hole + 1}: strokes ${this.strokes.map(v => v[this.hole]).join(':')} · ` +
                              (n === 1 ? `total ${this.totals[0]}` : this.holeWinner >= 0 ? `player ${this.holeWinner + 1} wins the hole` : 'nobody wins the hole');
      }
      const who = `Hole ${this.hole + 1}/${this.holeCount} · ` + (n > 1 ? `Player ${this.player + 1} (${COLOR_WORDS[this.player]}) · ` : '') + `stroke ${this.count}`;
      if (this.paused) return 'Paused · ' + who;
      if (this.state === 'roll') return who + ' · rolling…';
      if (this.state === 'aim') return who + (this.charge != null ? ` · power ${Math.round(this.power() * 100)}%` : ' · tap to aim, hold column 1 to putt');
      return who;
    }
  }
  return new GolfGame();
})();
