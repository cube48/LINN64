/* POOL: a small pool table, for 1 or 2 players, played from the front of the instrument.
 *
 * Table: the felt (dark) fills columns L..N, all 8 rows (L = 3, or 4 when that makes the width odd, so the
 * middle pockets sit on a column). Six pockets, lit green: the four corners and the middle of both long edges.
 * Balls: the white cue ball and seven object balls (cyan, yellow, blue, orange, pink, magenta, and the
 * "black" ball, shown red: the LEDs have no black), racked as a diamond at the far end.
 *
 * Setup (as in Golf and Memo): "P1" blinks: swipe up or down for 1 or 2 players, tap it to confirm, then tap
 * the blinking green start square.
 * Aim: tap anywhere on the table: the cue aims at the exact point touched (the finger's X and Y inside the
 * pad, from the LinnStrument's X and Y data). Dashed white dots show the line up to the cushion, through the balls
 * (their pads keep their own color).
 * Shoot: hold column 1: the power bar climbs (green, yellow, red) for 1.2 s; let go to shoot.
 * Column 2 (and 3 when the felt starts at 4) pauses.
 *
 * 1 player: every ball scores 10 (the black, red, 30), times the run of potting shots in a row. A shot that pots
 * nothing, or pots the cue ball, costs a miss; five misses (white in column 0) end the game. Clearing the
 * table racks a new one and gives a miss back.
 * 2 players (cyan and lime): each ball is a point. Pot one and you shoot again; otherwise the other player
 * shoots. Column 0 tallies the points: player 1 from the top, player 2 from SWITCH 2 up. Four points win.
 */
'use strict';
const Pool = (() => {
  const { ROWS, C, textWidth, clamp } = LS;
  const { WHITE, GREEN, YELLOW, RED, BLUE, ORANGE, PINK, MAGENTA, CYAN, LIME, OFF } = C;

  const BALL_COLORS = [CYAN, YELLOW, BLUE, ORANGE, PINK, MAGENTA];  // plus the black ball, shown red (the only red one)
  const PLAYER_COLORS = [CYAN, LIME];
  const CHARGE_MS = 1200;                  // power bar from empty to full
  const V_MIN = 3, V_MAX = 30;             // cue ball speed (cells/s) at no and full power
  const DECEL = 5, DRAG = 0.4;             // rolling friction: dv/dt = -(DECEL + DRAG * v)
  const CUSHION = 0.78, BALL_E = 0.95;     // restitution
  const POCKET_CORNER = 0.75, POCKET_SIDE = 0.62;   // capture radius, in cells
  const STEP_S = 0.002;                    // physics sub-step
  const LIVES = 5, MAX_LIVES = 6, WIN_POINTS = 4;   // SPLIT (c0r2) is the pause button, so 6 slots in column 0
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;
  const MAGAZINE = [7, 6, 5, 4, 3, 2];     // PER-SPL-SET .. SWITCH 2
  const MENUS = {
    setup:    { top: ['resume', null, null], bottom: ['mute', 'games', 'exit'] },
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['rematch', null, 'newgame'], bottom: ['mute', 'games', 'exit'] },
  };

  class PoolGame {
    constructor() {
      this.id = 'pool'; this.title = 'Pool'; this.rotatedView = false; this.wantsX = true;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.pool.best') || 0; } catch (e) { this.best = 0; }
      try { this.players = +localStorage.getItem('lsgames.pool.players') === 2 ? 2 : 1; } catch (e) { this.players = 1; }
      // Setup, as in Golf and Memo: "P1" blinks, swipe up or down for 1 or 2 players, tap it to confirm
      this.setup = new LS.Setup([{ label: 'P', name: 'players', values: [1, 2], get: () => this.players, set: v => this.setPlayers(v) }],
                                () => { this.state = 'ready'; });
    }
    setGeometry(geo) {
      this.N = geo.N;
      this.R = geo.N; this.L = (this.R - 3 + 1) % 2 ? 3 : 4;
      this.M = (this.L + this.R) / 2;
      const { L, R, M } = this;
      this.pockets = [[L, 0, POCKET_CORNER], [L, ROWS - 1, POCKET_CORNER], [R, 0, POCKET_CORNER], [R, ROWS - 1, POCKET_CORNER],
                      [M, 0, POCKET_SIDE], [M, ROWS - 1, POCKET_SIDE]];
    }
    cellZone(c) { return c === 0 ? 'system' : c === 1 ? 'pad' : c < this.L ? 'dead' : 'ctrl'; }
    cellTitle(c, r) {
      if (this.state === 'setup' && c >= 1) return 'Swipe ↕ to change the blinking number, tap it to confirm';
      if (this.state === 'ready') return LS.startButton.at((1 + this.N) / 2, c, r) ? 'Tap to start' : c >= 1 ? 'Tap to open the menu' : '';
      if (c === 1) return 'Hold to charge, let go to shoot';
      if (c > 1 && c < this.L) return 'Tap to pause';
      if (c === 0) return this.players === 1 ? (MAGAZINE.includes(r) ? 'Misses left' : '') : 'Points';
      return '';
    }
    labels() { return [[1, 1, 'cue'], [2, this.L - 1, 'pause'], [this.L, this.N, 'table: tap to aim']]; }

    /* ---- state */
    start() {
      this.paused = false; this.exitHold = null; this.menuShown = false;
      this.charge = null; this.chargeTouches = new Set(); this.keyCharge = false;
      this.setup.reset();
      this.state = 'setup';
      this.rack();
    }
    headSpot() { return { x: this.L + Math.round((this.R - this.L) * 0.25), y: 3.5 }; }
    rack() {
      const ax = this.L + Math.round((this.R - this.L) * 0.68);
      const spots = [[0, 3.5], [1, 2.5], [1, 4.5], [2, 1.5], [2, 5.5], [3, 3.5]];
      const colors = BALL_COLORS.slice().sort(() => Math.random() - 0.5);
      this.balls = spots.map(([dx, y], i) => ({ x: ax + dx, y, vx: 0, vy: 0, color: colors[i], black: false, cue: false, in: false }));
      this.balls.push({ x: ax + 2, y: 3.5, vx: 0, vy: 0, color: RED, black: true, cue: false, in: false });   // the black in the middle
      const h = this.headSpot();
      this.cue = { x: h.x, y: h.y, vx: 0, vy: 0, color: WHITE, cue: true, in: false };
      this.balls.unshift(this.cue);
      this.aim = { x: ax, y: 3.5 };
    }
    begin() {
      LS.sfx('start');
      this.score = 0; this.lives = LIVES; this.run = 0; this.racks = 1;
      this.points = [0, 0]; this.turn = 0;
      this.rack();
      this.state = 'aim';
    }
    setPlayers(n) {
      this.players = n;
      try { localStorage.setItem('lsgames.pool.players', String(n)); } catch (e) {}
    }
    pause() { this.paused = true; this.charge = null; this.chargeTouches.clear(); this.keyCharge = false; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['setup', 'ready', 'aim', 'roll'].includes(this.state)) this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return this.state === 'setup' || this.state === 'ready' ? 'setup' : 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }
    get onTable() { return this.balls.filter(b => !b.in); }
    get playerColor() { return this.players === 2 ? PLAYER_COLORS[this.turn] : CYAN; }

    /* ---- aiming and shooting */
    aimAt(x, y) {
      if (Math.hypot(x - this.cue.x, y - this.cue.y) < 0.6) return;
      this.aim = { x, y };
    }
    aimDir() {
      const dx = this.aim.x - this.cue.x, dy = this.aim.y - this.cue.y, d = Math.hypot(dx, dy) || 1;
      return [dx / d, dy / d];
    }
    rotateAim(deg) {
      const [ux, uy] = this.aimDir(), a = Math.atan2(uy, ux) + deg * Math.PI / 180;
      this.aim = { x: this.cue.x + 6 * Math.cos(a), y: this.cue.y + 6 * Math.sin(a) };
    }
    power() { return this.charge == null ? 0 : clamp((this.t - this.charge) / CHARGE_MS, 0, 1); }
    startCharge() { if (this.state === 'aim' && this.charge == null) { this.charge = this.t; this.lastTick = -1; } }
    shoot() {
      if (this.charge == null) return;
      const p = this.power(), [ux, uy] = this.aimDir(), v = V_MIN + (V_MAX - V_MIN) * p;
      this.charge = null;
      this.cue.vx = ux * v; this.cue.vy = uy * v;
      LS.sfx('cue', p);
      this.shot = { potted: [], scratch: false };
      this.state = 'roll';
    }

    /* ---- physics */
    simulate(seconds) {
      const { L, R } = this, top = ROWS - 1;
      let steps = Math.ceil(seconds / STEP_S);
      const dt = seconds / steps;
      while (steps--) {
        const live = this.onTable;
        for (const b of live) {
          const v = Math.hypot(b.vx, b.vy);
          if (v === 0) continue;
          const nv = Math.max(0, v - (DECEL + DRAG * v) * dt);
          if (nv < 0.15) { b.vx = b.vy = 0; continue; }
          b.vx *= nv / v; b.vy *= nv / v;
          b.x += b.vx * dt; b.y += b.vy * dt;
          // pockets first, so a ball heading into a corner drops instead of bouncing out
          for (const [px, py, rad] of this.pockets) if (Math.hypot(b.x - px, b.y - py) < rad) { this.pot(b); break; }
          if (b.in) continue;
          let hit = 0;
          if (b.x < L) { b.x = 2 * L - b.x; b.vx = -b.vx * CUSHION; b.vy *= CUSHION; hit = Math.abs(b.vx); }
          if (b.x > R) { b.x = 2 * R - b.x; b.vx = -b.vx * CUSHION; b.vy *= CUSHION; hit = Math.abs(b.vx); }
          if (b.y < 0) { b.y = -b.y; b.vy = -b.vy * CUSHION; b.vx *= CUSHION; hit = Math.abs(b.vy); }
          if (b.y > top) { b.y = 2 * top - b.y; b.vy = -b.vy * CUSHION; b.vx *= CUSHION; hit = Math.abs(b.vy); }
          if (hit > 1) LS.sfx('cushion', hit);
        }
        for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
          const a = live[i], b = live[j];
          if (a.in || b.in) continue;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          if (d >= 1 || d === 0) continue;
          const nx = dx / d, ny = dy / d, vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          const push = (1 - d) / 2;
          a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
          if (vn <= 0) continue;
          const j2 = (1 + BALL_E) / 2 * vn;
          a.vx -= j2 * nx; a.vy -= j2 * ny; b.vx += j2 * nx; b.vy += j2 * ny;
          if (vn > 0.8) LS.sfx('clack', vn);
        }
      }
    }
    pot(b) {
      b.in = true; b.vx = b.vy = 0;
      if (b.cue) { this.shot.scratch = true; LS.sfx('scratch'); return; }
      this.shot.potted.push(b); LS.sfx('pocket');
      this.flash = { x: Math.round(b.x), y: Math.round(b.y), color: b.color, until: this.t + 500 };
    }
    // Put the cue ball back on the head spot, or the nearest free place behind it.
    respot() {
      const h = this.headSpot();
      for (let k = 0; k < 40; k++) {
        const x = h.x - (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5, y = h.y;
        if (x < this.L || x > this.R) continue;
        if (this.onTable.every(o => o === this.cue || Math.hypot(o.x - x, o.y - y) >= 1.05)) {
          Object.assign(this.cue, { x, y, vx: 0, vy: 0, in: false });
          return;
        }
      }
      Object.assign(this.cue, { x: h.x, y: h.y, vx: 0, vy: 0, in: false });
    }
    settle() {
      const { potted, scratch } = this.shot;
      const good = potted.length > 0 && !scratch;
      if (scratch) this.respot();
      if (this.players === 1) {
        if (potted.length) {
          this.run = good ? this.run + 1 : 0;
          const mult = Math.max(1, this.run);
          for (const b of potted) this.score += (b.black ? 30 : 10) * mult;
        }
        if (!good) { this.run = 0; this.lives--; LS.sfx('back'); }
        if (this.onTable.length === 1) {          // only the cue ball left: new rack
          this.score += 50; this.racks++; this.lives = Math.min(MAX_LIVES, this.lives + 1);
          LS.sfx('level');
          const cue = { x: this.cue.x, y: this.cue.y };
          this.rack(); Object.assign(this.cue, cue);
          if (this.balls.some(o => o !== this.cue && Math.hypot(o.x - cue.x, o.y - cue.y) < 1.05)) this.respot();
        }
        if (this.lives <= 0) return this.gameOver();
      } else {
        this.points[this.turn] += potted.length;
        if (this.points[this.turn] >= WIN_POINTS || this.onTable.length === 1) return this.gameOver();
        if (!good) this.turn = 1 - this.turn;
      }
      // keep aiming the same way from the cue ball's new place
      const [ux, uy] = this.lastDir || [1, 0];
      this.aim = { x: this.cue.x + 6 * ux, y: this.cue.y + 6 * uy };
      this.state = 'aim';
    }
    gameOver() {
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.players === 2) { this.winner = this.points[0] > this.points[1] ? 0 : 1; LS.sfx('win'); }
      else {
        LS.sfx('over');
        if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.pool.best', String(this.best)); } catch (e) {} }
      }
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.state === 'setup' && !this.paused) this.setup.update(now);
      if (this.paused || this.state === 'exited' || this.state === 'setup') return;
      const t = (this.t += dt);
      if (this.state === 'gameover') { if (!this.menuShown && t >= this.endDoneAt()) this.menuShown = true; return; }
      if (this.state === 'aim' && this.charge != null) {
        const tick = Math.floor(this.power() * 8);
        if (tick !== this.lastTick) { this.lastTick = tick; LS.sfx('spring', tick / 8); }
      }
      if (this.state === 'roll') {
        this.simulate(dt / 1000);
        if (this.onTable.every(b => b.vx === 0 && b.vy === 0)) this.settle();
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
      if (this.state === 'ready') {
        if (LS.startButton.at((1 + this.N) / 2, c, r)) this.begin();
        else { LS.sfx('ui'); this.pause(); }                          // any other tap opens the menu
        return;
      }
      if (c === 1) { this.chargeTouches.add(r); this.startCharge(); return; }
      if (c < this.L) { LS.sfx('ui'); this.pause(); return; }
      if (this.state === 'aim') { this.touchCell = { c, r, x: c, y: r }; this.aimAt(c, r); }
    }
    // The finger's exact place inside the pad (X across, Y up; 0..127 edge to edge) makes the aim precise.
    // A pad's middle is at (c, r) in table units, so its edges are half a unit either side.
    touchX(c, r, v) { this.touchFine(c, r, 'x', c - 0.5 + clamp(v, 0, 127) / 127); }
    touchY(c, r, v) {
      if (this.state === 'setup') { if (!this.menuKind()) this.setup.touchY(c, r, v); return; }
      this.touchFine(c, r, 'y', r - 0.5 + clamp(v, 0, 127) / 127);
    }
    touchFine(c, r, axis, pos) {
      const t = this.touchCell;
      if (this.state !== 'aim' || !t || t.c !== c || t.r !== r || this.menuKind()) return;
      t[axis] = pos; this.aimAt(t.x, t.y);
    }
    touchUp(c, r) {
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
      if (this.state === 'setup') { this.setup.touchUp(c, r); return; }
      if (this.touchCell && this.touchCell.c === c && this.touchCell.r === r) this.touchCell = null;
      if (c === 1 && this.chargeTouches.delete(r) && !this.chargeTouches.size && !this.keyCharge) this.release();
    }
    release() { if (this.state === 'aim' && this.charge != null && !this.paused) { this.lastDir = this.aimDir(); this.shoot(); } else this.charge = null; }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; break;
        case 'restart': case 'rematch': this.start(); this.begin(); break;
        case 'newgame': this.start(); break;               // back to choosing 1 or 2 players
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
          else if (this.state === 'ready') this.begin();
          else if (this.state === 'gameover') this.menuShown = true;
          else if (this.state === 'aim') { this.keyCharge = true; this.startCharge(); }
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (['setup', 'ready', 'aim', 'roll'].includes(this.state)) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }
    keyUp(e) {
      if (e.code === 'Space' && this.keyCharge) { this.keyCharge = false; if (!this.chargeTouches.size) this.release(); return true; }
      return false;
    }

    /* ---- end text: the score (1 player) or the winner (P1 / P2), sliding in to the middle */
    endText() { return this.players === 2 ? `P${this.winner + 1}` : String(this.score); }
    endTargetX() { return LS.textCenterX(this.endText(), this.N); }
    endX() { return Math.max(this.endTargetX(), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SCORE_SLIDE_MS)); }
    endDoneAt() { return this.goStart + 600 + (this.N + 1 - this.endTargetX()) * SCORE_SLIDE_MS + SCORE_HOLD_MS; }

    /* ---- rendering */
    aimCells() {
      // cells along the aim line, from next to the cue ball to the cushion. It runs on through the balls,
      // so a ball close to the cue ball doesn't hide it; the balls' own pads are left out (they keep their color).
      const [ux, uy] = this.aimDir(), out = [], seen = new Set();
      const cc = Math.round(this.cue.x), cr = Math.round(this.cue.y);
      const balls = new Set(this.onTable.map(b => Math.round(b.x) * ROWS + Math.round(b.y)));
      for (let d = 0.5; d < 40; d += 0.25) {
        const x = this.cue.x + ux * d, y = this.cue.y + uy * d;
        if (x < this.L - 0.5 || x > this.R + 0.5 || y < -0.5 || y > ROWS - 0.5) break;
        const c = Math.round(x), r = Math.round(y), k = c * ROWS + r;
        if (Math.max(Math.abs(c - cc), Math.abs(r - cr)) <= 1 || seen.has(k)) continue;   // leave the cue ball's neighbors dark
        seen.add(k);
        if (balls.has(k)) continue;
        out.push([c, r]);
      }
      return out;
    }
    drawTable(s) {   // dark felt, green pockets
      for (const [px, py] of this.pockets) s.set(px, py, GREEN);
    }
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      if (this.state === 'setup') this.setup.draw(s, 1, this.N, now);
      else if (this.state === 'ready') LS.startButton.draw(s, (1 + this.N) / 2, now);
      else if (this.state === 'gameover') {
        if (!this.menuShown && this.t - this.goStart > 600) {
          const color = this.players === 2 ? PLAYER_COLORS[this.winner] : WHITE;
          s.drawText(this.endText(), this.endX(), () => color, 1, this.N);
        }
      } else {
        this.drawTable(s);
        if (this.state === 'aim') {
          const shift = Math.floor(now / 110);
          this.aimCells().forEach(([c, r], i) => { if ((i + shift) % 3 !== 0) s.set(c, r, WHITE); });
        }
        for (const b of this.onTable) {
          if (b.cue) continue;
          s.set(Math.round(b.x), Math.round(b.y), b.color);
        }
        if (!this.cue.in) s.set(Math.round(this.cue.x), Math.round(this.cue.y), WHITE);
        if (this.flash && this.t < this.flash.until && blink(80)) s.set(this.flash.x, this.flash.y, this.flash.color);
        // column 1: the cue. Lit in the shooter's color; while charging, the power bar.
        if (this.state === 'aim') {
          if (this.charge == null) { s.fillCol(1, this.playerColor); if (Math.floor(now / 300) % 2) s.set(1, 0, OFF); }   // the bottom pad blinks: hold here
          else {
            const lit = Math.max(1, Math.ceil(this.power() * ROWS));
            for (let r = 0; r < lit; r++) s.set(1, r, r < 3 ? GREEN : r < 6 ? YELLOW : RED);
          }
        }
        // column 0: misses left (1 player) or the points tally (2 players)
        if (this.players === 1) MAGAZINE.forEach((r, i) => { if (i < this.lives) s.set(0, r, WHITE); });
        else {
          const p0 = Math.min(this.points[0], 6);
          for (let i = 0; i < p0; i++) s.set(0, 7 - i, PLAYER_COLORS[0]);                     // from PER-SPL-SET down
          for (let i = 0; i < Math.min(this.points[1], 6 - p0); i++) s.set(0, 2 + i, PLAYER_COLORS[1]);   // from SWITCH 2 up
        }
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() {
      if (this.state === 'setup' || this.state === 'ready' || !this.points) return { value: 0, best: this.best, sub: `${this.players} player${this.players > 1 ? 's' : ''}` };
      if (this.players === 2) {
        const c = i => LS.LED_CSS[PLAYER_COLORS[i]];
        return { parts: [{ text: String(this.points[0]), color: c(0) }, { text: ':' }, { text: String(this.points[1]), color: c(1) }],
                 sub: `First to ${WIN_POINTS}` };
      }
      return { value: this.score, best: this.best, sub: `Rack ${this.racks} · Misses left ${this.lives}` };
    }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'setup': return (this.paused ? 'Menu · ' : '') + this.setup.describe();
        case 'ready': return (this.paused ? 'Menu · ' : '') + `${this.players} player${this.players > 1 ? 's' : ''}: tap the green square to start`;
        case 'gameover': return this.players === 2 ? `Player ${this.winner + 1} wins ${this.points[this.winner]}:${this.points[1 - this.winner]}`
                                                   : `Game over · Score ${this.score} · Best ${this.best}`;
      }
      const who = this.players === 2 ? `Player ${this.turn + 1} (${this.turn ? 'lime' : 'cyan'}) · ${this.points[0]}:${this.points[1]} · ` : `Score ${this.score} · Misses left ${this.lives} · `;
      if (this.paused) return 'Paused · ' + who;
      if (this.state === 'roll') return who + 'Rolling…';
      return who + (this.charge != null ? `Power ${Math.round(this.power() * 100)}%` : 'Tap the table to aim, hold column 1 to shoot');
    }
  }
  return new PoolGame();
})();
