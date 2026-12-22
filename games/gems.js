/* GEMS: a match-3 puzzle played from the front of the instrument.
 *
 * The board is 15 columns wide (14 on a 128), centered, all 8 rows, with gems in 6 colors. Swap two neighboring gems
 * (tap one, then a neighbor; or touch one and slide onto a neighbor) to line up 3 or more of a color
 * in a row or column. They are collected, the gems above fall down and new ones drop in from the top;
 * new lines made by falling gems are collected too, for more points each time (a cascade).
 * A swap that makes no line is swapped back.
 * Column 1 is the time bar (game color): it drains; every gem collected adds a little time.
 * Collect enough gems and the level goes up: the bar fills again and drains faster. Time out = game over.
 * Tapping beside the board (column 1 and the sides) pauses. If no swap is possible, the board is shuffled. After a while a hint blinks.
 */
'use strict';
const Gems = (() => {
  const { ROWS, C, textWidth, clamp } = LS;
  const { WHITE, RED, YELLOW, GREEN, BLUE, MAGENTA, OFF } = C;

  const GEM_COLORS = [RED, YELLOW, GREEN, BLUE, MAGENTA, WHITE];
  const BOARD_W = 15;                        // at most; centered on the instrument
  const TIME_MAX = 60000, TIME_PER_GEM = 350, TIME_WARN = 10000;
  const GEMS_PER_LEVEL = 60, DRAIN_UP = 1.15;
  const CLEAR_MS = 220, FALL_MS = 45, BAD_MS = 220, DEAL_MS = 25, HINT_AFTER_MS = 7000;
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };

  class GemsGame {
    constructor() {
      this.id = 'gems'; this.title = 'Gems'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.gems.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) {
      this.N = geo.N; this.W = Math.min(BOARD_W, geo.N - 1);
      this.X0 = Math.max(2, 1 + Math.floor((geo.N - this.W) / 2));
    }
    onBoard(c) { return c >= this.X0 && c < this.X0 + this.W; }
    cellZone(c) { return c === 0 ? 'system' : this.onBoard(c) ? 'ctrl' : 'pad'; }
    cellTitle(c) { return c === 0 || this.onBoard(c) ? '' : c === 1 ? 'Time left · tap to pause' : 'Tap to pause'; }
    labels() {
      const out = [[1, this.X0 - 1, this.X0 > 2 ? 'time · pause' : 'time'], [this.X0, this.X0 + this.W - 1, 'board · tap a gem, then a neighbor']];
      if (this.X0 + this.W <= this.N) out.push([this.X0 + this.W, this.N, 'pause']);
      return out;
    }

    /* ---- board */
    rnd() { return Math.floor(Math.random() * GEM_COLORS.length); }
    newBoard() {
      // no lines at the start, and at least one possible swap
      do {
        this.g = Array.from({ length: this.W }, () => new Array(ROWS).fill(-1));
        for (let x = 0; x < this.W; x++) for (let y = 0; y < ROWS; y++) {
          let k;
          do k = this.rnd();
          while ((x >= 2 && this.g[x - 1][y] === k && this.g[x - 2][y] === k) || (y >= 2 && this.g[x][y - 1] === k && this.g[x][y - 2] === k));
          this.g[x][y] = k;
        }
      } while (!this.findMove());
    }
    // All gems that are part of a line of 3 or more.
    findMatches() {
      const hit = new Set(), g = this.g;
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < this.W;) {
        let e = x + 1; while (e < this.W && g[e][y] === g[x][y] && g[x][y] >= 0) e++;
        if (e - x >= 3) for (let i = x; i < e; i++) hit.add(i * ROWS + y);
        x = e;
      }
      for (let x = 0; x < this.W; x++) for (let y = 0; y < ROWS;) {
        let e = y + 1; while (e < ROWS && g[x][e] === g[x][y] && g[x][y] >= 0) e++;
        if (e - y >= 3) for (let i = y; i < e; i++) hit.add(x * ROWS + i);
        y = e;
      }
      return hit;
    }
    swap(a, b) { const g = this.g, k = g[a.x][a.y]; g[a.x][a.y] = g[b.x][b.y]; g[b.x][b.y] = k; }
    // Does the line through (x, y) reach 3?
    lineAt(x, y) {
      const g = this.g, k = g[x][y]; if (k < 0) return false;
      let n = 1; for (let i = x - 1; i >= 0 && g[i][y] === k; i--) n++; for (let i = x + 1; i < this.W && g[i][y] === k; i++) n++;
      if (n >= 3) return true;
      n = 1; for (let i = y - 1; i >= 0 && g[x][i] === k; i--) n++; for (let i = y + 1; i < ROWS && g[x][i] === k; i++) n++;
      return n >= 3;
    }
    findMove() {
      for (let x = 0; x < this.W; x++) for (let y = 0; y < ROWS; y++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const a = { x, y }, b = { x: x + dx, y: y + dy };
        if (b.x >= this.W || b.y >= ROWS) continue;
        this.swap(a, b); const ok = this.lineAt(a.x, a.y) || this.lineAt(b.x, b.y); this.swap(a, b);
        if (ok) return [a, b];
      }
      return null;
    }
    shuffle() {
      const all = this.g.flat();
      do {
        for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
        for (let x = 0; x < this.W; x++) for (let y = 0; y < ROWS; y++) this.g[x][y] = all[x * ROWS + y];
      } while (this.findMatches().size || !this.findMove());
    }

    /* ---- state */
    start() {
      this.score = 0; this.level = 1; this.collected = 0; this.levelGems = 0;
      this.time = TIME_MAX; this.drain = 1;
      this.newBoard();
      this.sel = null; this.held = null; this.cursor = { x: Math.floor(this.W / 2), y: 4 }; this.showCursor = false;
      this.paused = false; this.exitHold = null; this.menuShown = false; this.hint = null;
      this.state = 'ready'; this.phase = 'idle';
    }
    begin() { LS.sfx('start'); this.state = 'play'; this.phase = 'deal'; this.phaseAt = this.t; this.lastMoveAt = this.t; }
    pause() { this.paused = true; this.held = null; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (this.state === 'play') this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    /* ---- moves */
    trySwap(a, b) {
      if (this.phase !== 'idle' || Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) return false;
      this.sel = null; this.hint = null; this.lastMoveAt = this.t;
      this.swap(a, b);
      if (this.lineAt(a.x, a.y) || this.lineAt(b.x, b.y)) {
        LS.sfx('swap'); this.combo = 0; this.collect();
      } else {
        LS.sfx('back'); this.bad = [a, b]; this.phase = 'bad'; this.phaseAt = this.t;
      }
      return true;
    }
    collect() {
      this.clearing = this.findMatches();
      this.combo++;
      const n = this.clearing.size;
      this.addScore(n * 10 * this.combo * this.level + (n >= 5 ? 50 * this.level : n === 4 ? 20 * this.level : 0));
      this.time = Math.min(TIME_MAX, this.time + n * TIME_PER_GEM);
      this.collected += n; this.levelGems += n;
      LS.sfx('gem', this.combo);
      this.phase = 'clear'; this.phaseAt = this.t;
    }
    addScore(n) { this.score += n; }
    levelUp() {
      this.level++; this.levelGems = 0; this.drain *= DRAIN_UP; this.time = TIME_MAX;
      LS.sfx('level');
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.state === 'exited') return;
      const t = (this.t += dt);
      if (this.state === 'gameover') { if (!this.menuShown && t >= this.scoreDoneAt()) this.menuShown = true; return; }
      if (this.state !== 'play') return;

      if (this.phase !== 'deal') {
        const before = this.time;
        this.time -= dt * this.drain;
        if (this.time < TIME_WARN && Math.floor(before / 1000) !== Math.floor(this.time / 1000)) LS.sfx('tick');
        if (this.time <= 0) { this.time = 0; return this.gameOver(); }
      }
      switch (this.phase) {
        case 'deal':
          if (t - this.phaseAt >= DEAL_MS * (this.W + 4)) { this.phase = 'idle'; this.lastMoveAt = t; }
          break;
        case 'bad':
          if (t - this.phaseAt >= BAD_MS) { this.swap(this.bad[0], this.bad[1]); this.bad = null; this.phase = 'idle'; }
          break;
        case 'clear':
          if (t - this.phaseAt >= CLEAR_MS) {
            for (const i of this.clearing) this.g[Math.floor(i / ROWS)][i % ROWS] = -1;
            this.clearing = null; this.phase = 'fall'; this.phaseAt = t;
          }
          break;
        case 'fall':
          while (this.phase === 'fall' && t - this.phaseAt >= FALL_MS) {
            this.phaseAt += FALL_MS;
            if (!this.fallStep()) {
              if (this.findMatches().size) this.collect();
              else {
                this.phase = 'idle';
                if (this.levelGems >= GEMS_PER_LEVEL) this.levelUp();
                if (!this.findMove()) { LS.sfx('shuffle'); this.shuffle(); }
              }
            }
          }
          break;
        case 'idle':
          if (!this.hint && t - this.lastMoveAt >= HINT_AFTER_MS) this.hint = this.findMove();
          break;
      }
    }
    // Every gem with a gap below drops one row; a new gem enters at the top of a column with a gap.
    fallStep() {
      let moved = false;
      for (let x = 0; x < this.W; x++) {
        const col = this.g[x], gap = col.indexOf(-1);
        if (gap < 0) continue;
        for (let y = gap; y < ROWS - 1; y++) col[y] = col[y + 1];
        col[ROWS - 1] = this.rnd();
        moved = true;
      }
      return moved;
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false; this.sel = null;
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.gems.best', String(this.best)); } catch (e) {} }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited') return;
      if (c === 0) return;
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (this.state === 'ready') return this.begin();
      if (this.state === 'gameover') { LS.sfx('ui'); this.menuShown = true; return; }
      if (!this.onBoard(c)) { if (this.state === 'play') { LS.sfx('ui'); this.pause(); } return; }
      this.showCursor = false;
      this.pick({ x: c - this.X0, y: r }, true);
    }
    // A tap (or a finger arriving while sliding) on board cell p.
    pick(p, touch) {
      if (this.state !== 'play') return;
      // slide: still holding the first gem and arriving on a neighbor
      if (touch && this.held && this.trySwap(this.held, p)) { this.held = null; return; }
      if (this.sel && this.sel.x === p.x && this.sel.y === p.y) { this.sel = null; if (touch) this.held = null; LS.sfx('move'); return; }
      if (this.sel && this.trySwap(this.sel, p)) { this.held = null; return; }
      if (this.phase === 'deal') return;
      this.sel = p; if (touch) this.held = p;
      LS.sfx('move');
    }
    touchUp(c, r) {
      if (this.held && this.held.x === c - this.X0 && this.held.y === r) this.held = null;
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; break;
        case 'restart': case 'newgame': this.start(); this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now(), cur = this.cursor;
      const move = (dx, dy) => { cur.x = clamp(cur.x + dx, 0, this.W - 1); cur.y = clamp(cur.y + dy, 0, ROWS - 1); this.showCursor = true; };
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'ArrowLeft': case 'KeyA': move(-1, 0); return true;
        case 'ArrowRight': case 'KeyD': move(1, 0); return true;
        case 'ArrowUp': case 'KeyW': move(0, 1); return true;
        case 'ArrowDown': case 'KeyS': move(0, -1); return true;
        case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else { this.showCursor = true; this.pick({ x: cur.x, y: cur.y }, false); }
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (this.state === 'play') { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- final score: slides in from the right and stops in the middle */
    scoreTargetX() { return LS.textCenterX(String(this.score), this.N); }
    scoreX() { return Math.max(this.scoreTargetX(), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SCORE_SLIDE_MS)); }
    scoreDoneAt() { return this.goStart + 600 + (this.N + 1 - this.scoreTargetX()) * SCORE_SLIDE_MS + SCORE_HOLD_MS; }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const t = this.t, blink = ms => Math.floor(now / ms) % 2 === 0;
      if (this.state === 'gameover') {
        if (!this.menuShown && t - this.goStart > 600) s.drawText(String(this.score), this.scoreX(), () => WHITE, 1, this.N);
      } else if (this.state === 'ready') {
        LS.startButton.draw(s, (1 + this.N) / 2, now);
      } else {
        const dealt = this.phase === 'deal' ? Math.floor((t - this.phaseAt) / DEAL_MS) : Infinity;
        const sameCell = (p, x, y) => p && p.x === x && p.y === y;
        for (let x = 0; x < this.W; x++) {
          if (x >= dealt) break;
          for (let y = 0; y < ROWS; y++) {
            const k = this.g[x][y];
            if (k < 0) continue;
            let color = GEM_COLORS[k];
            if (this.clearing && this.clearing.has(x * ROWS + y)) color = Math.floor((t - this.phaseAt) / 55) % 2 ? OFF : color;
            else if (sameCell(this.sel, x, y) && !blink(160)) color = OFF;
            else if (this.hint && (sameCell(this.hint[0], x, y) || sameCell(this.hint[1], x, y)) && !blink(400)) color = OFF;
            else if (this.bad && (sameCell(this.bad[0], x, y) || sameCell(this.bad[1], x, y)) && !blink(55)) color = OFF;
            s.set(this.X0 + x, y, color);
          }
        }
        if (this.showCursor && !this.sel && blink(250)) s.set(this.X0 + this.cursor.x, this.cursor.y, C.CYAN);
        // time bar: column 1 from the bottom; blinks red in the last seconds
        const lit = Math.ceil(ROWS * this.time / TIME_MAX);
        const low = this.time < TIME_WARN;
        if (!low || blink(250)) s.fillCol(1, low ? RED : (this.color || C.CYAN), 0, lit - 1);
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Level ${this.level} · Gems ${this.collected}` }; }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the board to start · Best ${this.best}`;
        case 'gameover': return `Time's up · Score ${this.score} · Best ${this.best}`;
      }
      return (this.paused ? 'Paused · ' : '') + `Level ${this.level} · ${GEMS_PER_LEVEL - this.levelGems > 0 ? GEMS_PER_LEVEL - this.levelGems : 0} gems to next level · ${Math.ceil(this.time / 1000)} s left`;
    }
  }
  return new GemsGame();
})();
