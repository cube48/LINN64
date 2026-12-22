/* Stack: a falling-block game played from the instrument's left end.
 *
 * Well coordinates (as the player sees them): lane x = 0..7 from the player's left,
 * height y = 0..H-1 from the bottom. On the instrument: column = 2 + y, row = 7 - x.
 * Controls are the control-column buttons (column 0): see BUTTONS. Column 1 lights the lanes
 * the falling piece covers. Columns 1-3 ignore touches, the rest of the well is the pause
 * area. On a 200 the far end (4 columns) shows the next piece, blinking slowly.
 */
'use strict';
const Stack = (() => {
  const { ROWS, C, FONT, textWidth, clamp } = LS;
  const { OFF, RED, YELLOW, GREEN, CYAN, BLUE, MAGENTA, WHITE, ORANGE, LIME } = C;

  const LANES = ROWS;
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;   // the final score: one column per 70 ms, then it stays
  const FALL_WELL_MS = 10000;   // level 1: time for a piece to fall the whole well
  const LEVEL_SPEEDUP = 0.85;   // each level multiplies the step time by this
  const MIN_STEP_MS = 60;
  const LINES_PER_LEVEL = 10;
  const FAST_FACTOR = 4;        // the faster drop falls this many times quicker than normal
  const MIN_FAST_MS = 40;
  const PREVIEW_BLINK_MS = 500; // next-piece preview: on and off this long
  const CLEAR_MS = 360;         // line flash before the lines disappear
  const LINE_POINTS = [0, 1, 3, 5, 8];
  const DEAD_COLS = 2;          // well columns next to column 1 that ignore touches
  // Control column (column 0) buttons, by row index from the bottom (row index 0 = c0r1 = Global Settings).
  const BUTTONS = { 7: 'left', 6: 'right', 1: 'rotate', 2: 'faster' };   // c0r8, c0r7, c0r2, c0r3
  const BUTTON_TITLES = { left: 'PER-SPL-SET: move left', right: 'PRESET: move right', rotate: 'SPLIT: rotate', faster: 'SWITCH 2: drop faster' };

  // Shapes in a box of size n, y pointing up (toward the far end). Colors are this game's own.
  const SHAPES = {
    I: { n: 4, color: RED,    cells: [[0, 2], [1, 2], [2, 2], [3, 2]] },
    O: { n: 2, color: LIME,   cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
    T: { n: 3, color: CYAN,   cells: [[0, 1], [1, 1], [2, 1], [1, 2]] },
    S: { n: 3, color: ORANGE, cells: [[0, 1], [1, 1], [1, 2], [2, 2]] },
    Z: { n: 3, color: BLUE,   cells: [[1, 1], [2, 1], [0, 2], [1, 2]] },
    J: { n: 3, color: YELLOW, cells: [[0, 2], [0, 1], [1, 1], [2, 1]] },
    L: { n: 3, color: GREEN,  cells: [[2, 2], [0, 1], [1, 1], [2, 1]] },
  };
  const rotateCells = (cells, n) => cells.map(([x, y]) => [y, n - 1 - x]);   // clockwise

  // Menu squares along the well's long sides (see LS.menu): 'top' is the player's left side (lanes 0-1),
  // 'bottom' the right side (lanes 6-7); each list runs from the player outward. Lanes 2-5 stay empty.
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };

  class StackGame {
    constructor() {
      this.id = 'stack'; this.title = 'Stack'; this.rotatedView = true; this.ownsSplit = true;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.stack.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) {
      const N = geo.N, preview = N >= 20;
      this.N = N; this.preview = preview;
      this.H = preview ? N - 6 : N - 1;          // 200: 19 tall + separator + 4 preview columns. 128: 15 tall.
      this.mid = Math.floor(this.H / 2);
    }
    cellZone(c, r) {
      if (c === 0) return BUTTONS[r] ? 'pad' : 'system';
      if (c < 2 + DEAD_COLS) return 'dead';
      if (this.preview && c === 2 + this.H) return 'dead';
      if (this.preview && c > 2 + this.H) return 'ctrl';
      return '';
    }
    cellTitle(c, r) { return c === 0 ? BUTTON_TITLES[BUTTONS[r]] || '' : ''; }
    labels() {
      const l = [[1, 1 + DEAD_COLS, 'no touch'], [2 + DEAD_COLS, 1 + this.H, 'well · tap to pause']];
      if (this.preview) l.push([2 + this.H + 1, this.N, 'next']);
      return l;
    }

    /* ---- state */
    start() {
      this.board = Array.from({ length: this.H }, () => new Uint8Array(LANES));
      this.score = 0; this.lines = 0; this.level = 1;
      this.fastHeld = false;
      this.bag = []; this.next = this.drawBag(); this.piece = null; this.clearing = null;
      this.paused = false; this.resuming = false; this.exitHold = null; this.menuShown = false;
      this.state = 'ready';
    }
    begin() { this.state = 'play'; this.spawn(); }
    drawBag() {
      if (!this.bag.length) {
        this.bag = Object.keys(SHAPES);
        for (let i = this.bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]]; }
      }
      return this.bag.pop();
    }
    get stepMs() { return Math.max(MIN_STEP_MS, FALL_WELL_MS / this.H * Math.pow(LEVEL_SPEEDUP, this.level - 1)); }
    spawn() {
      const type = this.next, sh = SHAPES[type];
      this.next = this.drawBag();
      const cells = sh.cells.map(c => c.slice());
      const maxY = Math.max(...cells.map(c => c[1]));
      this.piece = { type, n: sh.n, color: sh.color, cells, x: Math.floor((LANES - sh.n) / 2), y: this.H - 1 - maxY };
      if (this.collides(cells, this.piece.x, this.piece.y)) { this.piece = null; return this.gameOver(); }
      this.nextFall = this.t + this.stepMs;
    }
    get fallMs() { return this.fastHeld ? Math.max(MIN_FAST_MS, this.stepMs / FAST_FACTOR) : this.stepMs; }
    // The faster drop lasts only while its button (or key) is held down.
    faster(on) {
      if (this.fastHeld === on) return;
      this.fastHeld = on;
      if (on && this.piece) this.nextFall = Math.min(this.nextFall, this.t + this.fallMs);
    }
    collides(cells, px, py) {
      for (const [cx, cy] of cells) {
        const x = px + cx, y = py + cy;
        if (x < 0 || x >= LANES || y < 0) return true;      // above the top is allowed while falling
        if (y < this.H && this.board[y][x]) return true;
      }
      return false;
    }
    move(dx) {
      const p = this.piece;
      if (p && !this.collides(p.cells, p.x + dx, p.y)) { p.x += dx; return true; }
      return false;
    }
    rotate() {
      const p = this.piece; if (!p) return;
      const rc = rotateCells(p.cells, p.n);
      const kicks = p.type === 'I' ? [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, 1], [0, -1]] : [[0, 0], [-1, 0], [1, 0], [0, 1], [0, -1]];
      for (const [kx, ky] of kicks)
        if (!this.collides(rc, p.x + kx, p.y + ky)) { p.cells = rc; p.x += kx; p.y += ky; return; }
    }
    fallStep() {
      const p = this.piece;
      if (!this.collides(p.cells, p.x, p.y - 1)) { p.y--; LS.sfx('tick'); }   // a quiet tick per step: the fall's rhythm
      else this.lock();
    }
    lock() {
      const p = this.piece;
      this.piece = null;
      if (p.cells.some(([, cy]) => p.y + cy >= this.H)) return this.gameOver();   // locked sticking out of the top
      for (const [cx, cy] of p.cells) this.board[p.y + cy][p.x + cx] = p.color;
      const full = [];
      for (let y = 0; y < this.H; y++) if (this.board[y].every(v => v)) full.push(y);
      if (full.length) { this.clearing = { rows: full, start: this.t }; LS.sfx('clear', full.length); }
      else { LS.sfx('land'); this.spawn(); }
    }
    finishClear() {
      const rows = this.clearing.rows; this.clearing = null;
      for (const y of rows.slice().sort((a, b) => b - a)) { this.board.splice(y, 1); this.board.push(new Uint8Array(LANES)); }
      this.lines += rows.length;
      this.score += LINE_POINTS[rows.length] * this.level;
      const level = 1 + Math.floor(this.lines / LINES_PER_LEVEL);
      if (level > this.level) LS.sfx('level');
      this.level = level;
      this.spawn();
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.stack.best', String(this.best)); } catch (e) {} }
    }
    pause() { this.paused = true; this.resuming = false; }
    exit() { LS.sfx('exit'); this.paused = false; this.resuming = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (this.state === 'play') this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    canControl() { return this.state === 'play' && !this.paused && !this.resuming && this.piece && !this.clearing; }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      LS.resumeTick(this, now);
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.resuming || this.state === 'exited' || this.state === 'ready') return;
      const t = (this.t += dt);
      if (this.state === 'play') {
        if (this.clearing) { if (t - this.clearing.start >= CLEAR_MS) this.finishClear(); }
        else {
          let guard = 0;
          while (this.state === 'play' && this.piece && t >= this.nextFall && guard++ < 4) { this.fallStep(); this.nextFall += this.fallMs; }
        }
      } else if (this.state === 'gameover' && !this.menuShown) {
        const tick = this.tickerStart();
        if (t >= tick && t >= this.scoreDoneAt()) this.menuShown = true;
      }
    }
    tickerStart() { return this.goStart + this.H * 45 + 300; }
    // the final score: digits stacked along the surface, upright for the player, sliding down from the far end and
    // stopping in the middle (a score too long for the surface slides all the way through)
    scoreLayout() {
      const str = String(this.score), H = LS.stackedHeight(str);
      return { H, target: LS.stackedTop(str, this.N), fits: H <= this.N };
    }
    scoreTop() {
      const { H, target, fits } = this.scoreLayout();
      const top = this.N + H - Math.floor((this.t - this.tickerStart()) / SCORE_SLIDE_MS);
      return fits ? Math.max(target, top) : top;
    }
    scoreDoneAt() {
      const { H, target, fits } = this.scoreLayout();
      return this.tickerStart() + (fits ? this.N + H - target : this.N + H) * SCORE_SLIDE_MS + (fits ? SCORE_HOLD_MS : 0);
    }

    /* ---- input: control-column buttons */
    buttonPress(r) {
      const b = BUTTONS[r];
      if (!b) return;
      if (this.state === 'ready') { LS.sfx('start'); return this.begin(); }
      if (!this.canControl()) return;
      this.control(b);
    }
    control(b) {
      switch (b) {
        case 'left': this.move(-1); LS.sfx('move'); break;
        case 'right': this.move(1); LS.sfx('move'); break;
        case 'rotate': this.rotate(); LS.sfx('rotate'); break;
        case 'faster': if (!this.fastHeld) LS.sfx('fast'); this.faster(true); break;
      }
    }

    /* ---- input: everything else */
    touchDown(c, r) {
      const now = performance.now();
      if (c === 0) return this.buttonPress(r);
      if (c < 2 + DEAD_COLS || this.state === 'exited') return;
      const x = LANES - 1 - r, y = c - 2;
      if (this.state === 'ready') { LS.sfx('start'); return this.begin(); }
      const kind = this.menuKind();
      if (kind) return this.doAction(LS.menu.at(this.menuSquares(kind), c, r), now, c, r);
      LS.sfx('ui');
      if (this.state === 'gameover') { this.menuShown = true; return; }
      this.pause();
    }
    touchUp(c, r) {
      if (c === 0 && BUTTONS[r] === 'faster') return this.faster(false);
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY() {}
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'mute': LS.sound.toggle(); break;
        case 'resume': this.paused = false; this.resuming = true; this.resumeEnd = now + 1500; break;
        case 'restart': case 'newgame': this.start(); this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    keyUp(e) {
      if (e.code === 'ArrowDown' || e.code === 'Space') { this.faster(false); return true; }
      return false;
    }
    key(e) {
      const now = performance.now();
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'ArrowLeft': if (this.canControl()) this.control('left'); return true;
        case 'ArrowRight': if (this.canControl()) this.control('right'); return true;
        case 'ArrowUp': if (this.canControl() && !e.repeat) this.control('rotate'); return true;
        case 'ArrowDown': if (this.canControl()) this.control('faster'); return true;
        case 'Space': {
          if (this.state === 'ready') { LS.sfx('start'); this.begin(); }
          else if (this.menuKind() === 'pause') this.doAction('resume', now);
          else if (this.menuKind() === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else if (this.canControl()) this.control('faster');
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (this.state === 'play' && !this.resuming) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const H = this.H, t = this.t;
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      const setW = (x, y, color) => s.set(2 + y, LANES - 1 - x, color);
      const text = (str, x0, yTop, color) => {
        let x = x0;
        for (const ch of str) {
          const glyph = FONT[ch];
          for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < glyph[gy].length; gx++)
            if (glyph[gy][gx] === '1' && x + gx >= 0 && x + gx < LANES && yTop - gy >= 0 && yTop - gy < H) setW(x + gx, yTop - gy, color);
          x += glyph[0].length + 1;
        }
      };
      const digit = n => text(String(n), 2, this.mid + 2, WHITE);

      // board (wiped from the top at game over)
      const wiped = this.state === 'gameover' ? Math.floor((t - this.goStart) / 45) : 0;
      for (let y = 0; y < H - wiped; y++) for (let x = 0; x < LANES; x++) {
        let v = this.board[y][x];
        if (v && this.clearing && this.clearing.rows.includes(y) && Math.floor((t - this.clearing.start) / 90) % 2 === 0) v = WHITE;
        if (v) setW(x, y, v);
      }
      // falling piece, and the lanes it covers in column 1
      const p = this.piece;
      if (p && this.state === 'play') {
        for (const [cx, cy] of p.cells) { if (p.y + cy < H) setW(p.x + cx, p.y + cy, p.color); s.set(1, LANES - 1 - (p.x + cx), p.color); }
      }
      // next piece
      if (this.preview && this.next && this.state !== 'gameover') {
        const sh = SHAPES[this.next];
        const xs = sh.cells.map(c => c[0]), ys = sh.cells.map(c => c[1]);
        const w = Math.max(...xs) - Math.min(...xs) + 1, h = Math.max(...ys) - Math.min(...ys) + 1;
        const x0 = Math.floor((LANES - w) / 2) - Math.min(...xs), y0 = H + 1 + Math.floor((4 - h) / 2) - Math.min(...ys);
        if (blink(PREVIEW_BLINK_MS)) for (const [cx, cy] of sh.cells) s.set(2 + y0 + cy, LANES - 1 - (x0 + cx), sh.color);
      }
      if (this.state === 'ready') {
        LS.startButton.draw(s, (1 + this.N) / 2, now);
      }
      if (this.state === 'gameover' && !this.menuShown && t >= this.tickerStart())
        s.drawStacked(String(this.score), this.scoreTop(), () => WHITE, 1, this.N);
      // Buttons: left/right white, rotate in the falling piece's color (or the next one's), faster magenta
      if (this.state === 'ready' || (this.state === 'play' && !this.paused && !this.resuming)) {
        const colors = { left: WHITE, right: WHITE, rotate: this.piece ? this.piece.color : SHAPES[this.next].color, faster: MAGENTA };
        for (const [r, b] of Object.entries(BUTTONS)) s.set(0, +r, colors[b]);
      }
      if (this.resuming) digit(clamp(Math.ceil((this.resumeEnd - now) / 500), 1, 3));

      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Level ${this.level} · Lines ${this.lines}` }; }
    describe() {
      const stats = `Level ${this.level} · Lines ${this.lines} · Score ${this.score} · Best ${this.best}`;
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the well or a lit button to start · Best ${this.best}`;
        case 'gameover': return `Game over · Score ${this.score} · Best ${this.best}`;
      }
      return (this.paused ? 'Paused · ' : '') + stats;
    }
  }
  return new StackGame();
})();
