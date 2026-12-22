/* Pong for two players. Paddles at the edges (column 1 and the last column),
 * touch-dead columns, and a control area in the middle third.
 * It starts with a setup screen, "TO 7": swipe up or down to change the points to win (5, 7, 9, 11 or 13,
 * odd so a match never ends in a draw), tap the number to confirm; then the players choose colors. */
'use strict';
const Pong = (() => {
  const { ROWS, C, COLOR_NAMES, textWidth, clamp } = LS;
  const { OFF, RED, YELLOW, GREEN, BLUE, CYAN, WHITE } = C;
  // Player palette, row 0 (bottom) .. row 7 (top): the rainbow, red at the top. White is reserved for the ball.
  const PALETTE = [...LS.RAINBOW].reverse();

  const BASE_CROSS_MS = 1700;  // time for the ball to cross the field at serve
  const MIN_CROSS_MS = 650;    // fastest crossing
  const SPEEDUP = 0.975;       // per paddle hit (top speed after about 38 hits)
  const PADDLE = 3;            // paddle height in cells
  const MOVE_ENGLISH_MS = 150; // paddle counts as "moving" for this long after a move
  const TARGETS = [5, 7, 9, 11, 13];

  // Menu squares along the top and bottom edges of the middle (see LS.menu), left to right.
  const MENUS = {
    pause:    { top: ['resume', 'restart', 'colors'], bottom: ['mute', 'games', 'exit'] },
    select:   { top: ['resume', null, null],          bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['rematch', null, 'colors'],     bottom: ['mute', 'games', 'exit'] },
  };

  class PongGame {
    constructor() {
      this.id = 'pong'; this.title = 'Pong'; this.rotatedView = false;
      let t = 7;
      try { t = +localStorage.getItem('lsgames.pong.target'); } catch (e) {}
      this.target = TARGETS.includes(t) ? t : 7;
      this.setup = new LS.Setup([{ label: 'TO', name: 'points to win', values: TARGETS, get: () => this.target, set: v => this.setTarget(v) }],
                                () => this.toSelect());
      this.players = [this.newPlayer(), this.newPlayer()];
      this.t = 0; this.lastReal = performance.now();
    }
    newPlayer() { return { sel: null, conf: false, color: null, score: 0, paddle: 2, lastMove: -1e9, moveDir: 0 }; }
    setGeometry(geo) {
      const N = geo.N;
      let w = Math.round(N / 3);
      if ((N - w) % 2) w++;                         // keep the control area centered
      const ctrlL = 1 + (N - w) / 2, ctrlR = ctrlL + w - 1, half = Math.floor(w / 2);
      this.g = { N, fieldL: 2, fieldR: N - 1, ctrlL, ctrlR, menuL: [ctrlL, ctrlL + 1], menuR: [ctrlR - 1, ctrlR], half };
    }
    zoneOf(c) {
      const g = this.g;
      if (c === 0) return 'system';
      if (c === 1) return 'p0';
      if (c === g.N) return 'p1';
      if (c >= g.ctrlL && c <= g.ctrlR) return 'ctrl';
      return 'dead';
    }
    cellZone(c) { const z = this.zoneOf(c); return z === 'p0' || z === 'p1' ? 'pad' : z; }
    labels() {
      const g = this.g;
      return [[1, 1, 'P1'], [2, g.ctrlL - 1, 'dead'], [g.ctrlL, g.ctrlR, 'control'], [g.ctrlR + 1, g.N - 1, 'dead'], [g.N, g.N, 'P2']];
    }
    start() { this.toSetup(); }
    setTarget(v) {
      if (!TARGETS.includes(v)) return;
      this.target = v;
      try { localStorage.setItem('lsgames.pong.target', String(v)); } catch (e) {}
    }

    /* ---- state changes */
    resetFlags() { this.paused = false; this.resuming = false; this.exitHold = null; this.menuShown = false; this.ball = null; }
    toSetup() {
      for (const p of this.players) { p.conf = false; p.score = 0; }
      this.touches = [new Map(), new Map()];
      this.resetFlags(); this.setup.reset(); this.state = 'setup';
    }
    toSelect() {
      this.touches = [new Map(), new Map()]; this.touchSeq = 0;
      for (const p of this.players) { p.conf = false; p.sel = p.color != null ? PALETTE.indexOf(p.color) : null; p.score = 0; }
      this.resetFlags(); this.state = 'select';
    }
    startMatch() {
      for (const p of this.players) { p.score = 0; p.paddle = 2; }
      this.resetFlags();
      this.countEnd = this.t + 1800; this.lastCount = null; this.nextServe = Math.random() < 0.5 ? 0 : 1;
      this.state = 'countdown';
    }
    serve(toward) {
      const g = this.g, c = (g.fieldL + g.fieldR) / 2;
      this.ball = { x: toward === 0 ? Math.ceil(c) : Math.floor(c), y: 2 + Math.floor(Math.random() * 4),
                    dx: toward === 0 ? -1 : 1, dy: Math.random() < 0.5 ? -1 : 1 };
      this.crossMs = BASE_CROSS_MS;
      this.serveEnd = this.t + 700;
      this.state = 'serve';
    }
    get interval() { return this.crossMs / (this.g.fieldR - this.g.fieldL + 1); }
    pause() { this.paused = true; this.resuming = false; }
    exit() { LS.sfx('exit'); this.resetFlags(); this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['countdown', 'serve', 'play', 'point'].includes(this.state)) this.pause(); }
    get bothReady() { return this.players[0].conf && this.players[1].conf; }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return this.state === 'select' || this.state === 'setup' ? 'select' : 'pause';
      return null;
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      LS.resumeTick(this, now);
      if (this.state === 'setup' && !this.paused) this.setup.update(now);
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.resuming || this.state === 'exited' || this.state === 'select' || this.state === 'setup') return;
      const t = (this.t += dt);
      switch (this.state) {
        case 'countdown': {
          const n = Math.ceil((this.countEnd - t) / 600);
          if (n !== this.lastCount) { this.lastCount = n; if (n >= 1 && n <= 3) LS.sfx('count'); }
          if (t >= this.countEnd) { LS.sfx('go'); this.serve(this.nextServe); }
          break;
        }
        case 'serve': if (t >= this.serveEnd) { LS.sfx('serve'); this.state = 'play'; this.nextStep = t + this.interval; } break;
        case 'play': {
          let guard = 0;
          while (this.state === 'play' && t >= this.nextStep && guard++ < 4) { this.step(); this.nextStep += this.interval; }
          if (t - this.nextStep > 200) this.nextStep = t;
          break;
        }
        case 'point': if (t >= this.pointEnd) this.afterPoint(); break;
        case 'gameover':
          if (!this.menuShown && this.t >= this.winDoneAt()) this.menuShown = true;
          break;
      }
    }
    step() {
      const g = this.g, b = this.ball, now = performance.now();
      let { x, y, dx, dy } = b;
      let ny = y + dy;
      if (ny < 0 || ny >= ROWS) { dy = -dy; ny = y + dy; LS.sfx('wall'); }
      let nx = x + dx;
      const padCol = dx < 0 ? 1 : g.N;
      if (nx === padCol) {
        const p = dx < 0 ? 0 : 1, pl = this.players[p], pb = pl.paddle;
        const covers = r => r >= pb && r < pb + PADDLE;
        if (covers(ny) || covers(y)) {
          const hitRow = covers(ny) ? ny : y;
          // top cell tilts up, bottom cell tilts down, middle cell keeps the angle
          let ndy = dy + (hitRow === pb + PADDLE - 1 ? 1 : hitRow === pb ? -1 : 0);
          if (now - pl.lastMove < MOVE_ENGLISH_MS) ndy += pl.moveDir; // a moving paddle adds its direction
          dx = -dx; dy = clamp(ndy, -1, 1);
          nx = x + dx; ny = y + dy;
          if (ny < 0 || ny >= ROWS) { dy = -dy; ny = y + dy; }
          this.crossMs = Math.max(MIN_CROSS_MS, this.crossMs * SPEEDUP);
          LS.sfx('hit', p);
        } else {
          this.ball = { x: nx, y: ny, dx, dy };
          return this.point(1 - p, p);
        }
      }
      this.ball = { x: nx, y: ny, dx, dy };
    }
    point(scorer, loser) {
      this.players[scorer].score++;
      LS.sfx(this.players[scorer].score >= this.target ? 'win' : 'goal');
      this.scorer = scorer; this.loser = loser;
      this.pointStart = this.t; this.pointEnd = this.t + 2400;
      this.state = 'point';
    }
    afterPoint() {
      if (this.players[this.scorer].score >= this.target) {
        this.winner = this.scorer; this.tGameOver = this.t; this.menuShown = false; this.ball = null;
        this.state = 'gameover';
      } else this.serve(this.loser);
    }
    // WIN slides in from the winner's side and stops in the middle of the field, then holds before the menu.
    winTargetX() { const g = this.g; return g.fieldL + Math.floor((g.fieldR - g.fieldL + 1 - textWidth('WIN')) / 2); }
    winTravel() { const g = this.g; return this.winner === 0 ? this.winTargetX() - (g.fieldL - textWidth('WIN')) : g.fieldR + 1 - this.winTargetX(); }
    scrollX() {
      const g = this.g, steps = Math.min(this.winTravel(), Math.floor((this.t - this.tGameOver) / 75));
      return this.winner === 0 ? g.fieldL - textWidth('WIN') + steps : g.fieldR + 1 - steps;
    }
    winDoneAt() { return this.tGameOver + this.winTravel() * 75 + 2200; }

    /* ---- input */
    touchDown(c, r) {
      const z = this.zoneOf(c), now = performance.now(), kind = this.menuKind();
      if (kind && z !== 'p0' && z !== 'p1') {     // menu open: only its squares respond
        const action = LS.menu.at(this.menuSquares(kind), c, r);
        if (action) this.doAction(action, now, c, r);
        return;
      }
      if (this.state === 'setup') { if (c >= 1) this.setup.touchDown(c, r, now); return; }
      if (z === 'p0' || z === 'p1') {
        const p = z === 'p0' ? 0 : 1;
        this.touches[p].set(r, { y: null, seq: ++this.touchSeq });
        if (this.state === 'select') this.colorTap(p, r); else this.trackPaddle(p, now);
      } else if (z === 'ctrl') this.ctrlTap(c, r, now);
    }
    touchUp(c, r) {
      if (this.state === 'setup') { this.setup.touchUp(c, r); return; }
      const z = this.zoneOf(c);
      if (z === 'p0' || z === 'p1') { const p = z === 'p0' ? 0 : 1; this.touches[p].delete(r); this.trackPaddle(p, performance.now()); }
      else if (z === 'ctrl' && this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY(c, r, v) {
      if (this.state === 'setup') { if (!this.paused) this.setup.touchY(c, r, v); return; }
      const z = this.zoneOf(c);
      if (z !== 'p0' && z !== 'p1') return;
      const p = z === 'p0' ? 0 : 1, tt = this.touches[p].get(r);
      if (tt) { tt.y = v; this.trackPaddle(p, performance.now()); }
    }
    trackPaddle(p, now) {
      if (this.state === 'select' || this.state === 'setup' || this.state === 'exited') return;
      let best = null;
      for (const [r, tt] of this.touches[p]) if (!best || tt.seq > best.seq) best = { r, y: tt.y, seq: tt.seq };
      if (!best) return;
      const pos = best.r + (best.y == null ? 0.5 : best.y / 127);
      const target = pos - PADDLE / 2;   // the finger holds the paddle's middle cell
      const pl = this.players[p];
      if (Math.abs(target - pl.paddle) > 0.6) this.movePaddle(p, clamp(Math.round(target), 0, ROWS - PADDLE), now);
    }
    movePaddle(p, nb, now) {
      const pl = this.players[p];
      if (nb === pl.paddle) return;
      pl.moveDir = Math.sign(nb - pl.paddle); pl.lastMove = now; pl.paddle = nb;
    }
    nudge(p, d) {
      if (this.state === 'select' || this.state === 'setup' || this.state === 'exited') return;
      this.movePaddle(p, clamp(this.players[p].paddle + d, 0, ROWS - PADDLE), performance.now());
    }
    colorTap(p, r) {
      const pl = this.players[p], other = this.players[1 - p], color = PALETTE[r];
      if (pl.conf) {                       // change of mind: un-confirm
        pl.conf = false;
        if (pl.sel === r) { LS.sfx('back'); return; }
      }
      if (other.conf && other.color === color) return;
      if (pl.sel === r) {
        pl.conf = true; pl.color = color; LS.sfx('confirm');
        if (!other.conf && other.sel != null && PALETTE[other.sel] === color) other.sel = null;
      } else { pl.sel = r; LS.sfx('pick', ROWS - 1 - r); }
    }
    ctrlTap(c, r, now) {
      if (this.state === 'exited') return;
      // While choosing colors, the green block starts the match; any other tap opens the menu.
      if (this.state === 'select' && this.bothReady && LS.startButton.at((this.g.ctrlL + this.g.ctrlR) / 2, c, r)) { LS.sfx('start'); this.startMatch(); return; }
      LS.sfx('ui');
      if (this.state === 'gameover') this.menuShown = true; else this.pause();
    }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume':
          this.paused = false;
          if (this.state !== 'select' && this.state !== 'setup') { this.resuming = true; this.resumeEnd = now + 1500; }
          break;
        case 'restart': case 'rematch': this.startMatch(); break;
        case 'colors': this.toSelect(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      if (this.state === 'setup' && !this.paused && this.setup.key(e)) return true;
      switch (e.code) {
        case 'KeyW': this.nudge(0, 1); return true;
        case 'KeyS': this.nudge(0, -1); return true;
        case 'ArrowUp': this.nudge(1, 1); return true;
        case 'ArrowDown': this.nudge(1, -1); return true;
        case 'KeyM': LS.sound.toggle(); return true;
        case 'Escape': case 'KeyP': {
          if (this.state === 'exited') return true;
          if (this.paused) this.doAction('resume', now); else if (this.state !== 'gameover') { LS.sfx('ui'); this.pause(); }
          return true;
        }
        case 'Space': {
          const kind = this.menuKind();
          if (this.state === 'select' && !kind) { if (this.bothReady) { LS.sfx('start'); this.startMatch(); } return true; }
          if (kind === 'pause' || kind === 'select') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('rematch', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else if (this.state !== 'exited') this.pause();
          return true;
        }
      }
      return false;
    }
    menuSquares(kind) { return LS.menu.squares((this.g.ctrlL + this.g.ctrlR) / 2, MENUS[kind]); }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      const g = this.g, t = this.t, P = this.players;
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      const center = Math.round((g.fieldL + g.fieldR) / 2);
      const digit = (n, color = WHITE) => s.drawText(String(n), center - 1, () => color, g.fieldL, g.fieldR);
      if (this.state === 'exited') return;

      if (this.state === 'setup') {
        this.setup.draw(s, g.fieldL, g.fieldR, now);
        this.renderMenu(s, now);
        return;
      }
      if (this.state === 'select') {
        P.forEach((pl, p) => {
          const col = p ? g.N : 1, other = P[1 - p];
          if (pl.conf) return s.fillCol(col, pl.color);
          for (let r = 0; r < ROWS; r++) {
            const color = PALETTE[r];
            if (other.conf && other.color === color) continue;
            if (pl.sel === r && !blink(180)) continue;
            s.set(col, r, color);
          }
        });
        if (this.bothReady) LS.startButton.draw(s, (g.ctrlL + g.ctrlR) / 2, now);
        this.renderMenu(s, now);
        return;
      }

      // paddles
      P.forEach((pl, p) => {
        const col = p ? g.N : 1;
        if (this.state === 'gameover' && !this.menuShown && p === this.winner) { if (blink(150)) s.fillCol(col, pl.color); return; }
        if (this.state === 'gameover' && p === this.winner) return s.fillCol(col, pl.color);
        s.fillCol(col, pl.color, pl.paddle, pl.paddle + PADDLE - 1);
      });

      switch (this.state) {
        case 'countdown': digit(clamp(Math.ceil((this.countEnd - t) / 600), 1, 3)); break;
        case 'serve': if (blink(175)) s.set(this.ball.x, this.ball.y, WHITE); break;
        case 'play': s.set(this.ball.x, this.ball.y, WHITE); break;
        case 'point': {
          const e = t - this.pointStart;
          if (e < 900) {
            // flash 3 dead-zone columns next to the scorer's own paddle
            const c0 = this.scorer === 0 ? g.fieldL : g.fieldR - 2;
            if (Math.floor(e / 150) % 2 === 0) s.fillRect(c0, c0 + 2, 0, ROWS - 1, P[this.scorer].color);
            s.set(this.ball.x, this.ball.y, WHITE);
          } else {
            const str = `${P[0].score}:${P[1].score}`;
            s.drawText(str, center - Math.floor(textWidth(str) / 2), i => i === 0 ? P[0].color : i === 2 ? P[1].color : WHITE, g.fieldL, g.fieldR);
          }
          break;
        }
        case 'gameover':
          if (!this.menuShown) s.drawText('WIN', this.scrollX(), () => P[this.winner].color, g.fieldL, g.fieldR);
          break;
      }
      if (this.resuming) digit(clamp(Math.ceil((this.resumeEnd - now) / 500), 1, 3));

      this.renderMenu(s, now);
    }
    renderMenu(s, now) {
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() {
      const P = this.players, c = p => p.color != null ? LS.LED_CSS[p.color] : null;
      return { parts: [{ text: String(P[0].score), color: c(P[0]) }, { text: ':' }, { text: String(P[1].score), color: c(P[1]) }],
               sub: `First to ${this.target}` };
    }
    describe() {
      const P = this.players, sc = `${P[0].score}:${P[1].score}`;
      if (this.state === 'exited') return 'Exited';
      if (this.state === 'setup') return (this.paused ? 'Menu · ' : '') + this.setup.describe();
      if (this.state === 'select') {
        const d = p => p.conf ? `${COLOR_NAMES[p.color]} ✓` : p.sel != null ? `${COLOR_NAMES[PALETTE[p.sel]]}?` : '…';
        return `Choosing colors: ${d(P[0])} / ${d(P[1])}`;
      }
      if (this.paused) return this.state === 'select' ? 'Menu (choosing colors)' : `Paused (${sc})`;
      if (this.state === 'gameover') return `${COLOR_NAMES[P[this.winner].color]} wins ${sc}`;
      return `${this.state} ${sc}`;
    }
  }
  return new PongGame();
})();
