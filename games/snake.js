/* SNAKE: the classic growing snake, played from the front of the instrument.
 *
 * The field is columns 2..N, all 8 rows. The snake (green, yellow head) keeps moving; tap the field on one
 * side of it to turn 90 degrees toward that side: while it moves left or right, tap above its head to turn
 * up, below to turn down; while it moves up or down, tap left or right of its head. Two quick taps queue
 * two turns. Red food makes it one longer and a little faster. Hitting an edge or itself ends the game.
 * Score = the snake's length. Tap column 1 to pause.
 */
'use strict';
const Snake = (() => {
  const { ROWS, C, textWidth } = LS;
  const { WHITE, RED, GREEN, YELLOW, OFF } = C;

  const START_LEN = 3;
  const START_MS = 320, MIN_MS = 110, SPEEDUP = 0.97;   // step time, shrinks with each food
  const RESUME_MS = 900;                                // grace after resuming
  const DEATH_MS = 1400;                                // the crashed snake blinks this long
  const SCORE_SLIDE_MS = 70, SCORE_HOLD_MS = 2200;
  const DIRS = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] };
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };

  class SnakeGame {
    constructor() {
      this.id = 'snake'; this.title = 'Snake'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.snake.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) { this.N = geo.N; }
    cellZone(c) { return c === 0 ? 'system' : c === 1 ? 'pad' : 'ctrl'; }
    cellTitle(c) { return c === 1 ? 'Tap to pause' : ''; }
    labels() { return [[1, 1, 'pause'], [2, this.N, 'field: tap beside the snake to turn that way']]; }

    /* ---- state */
    start() {
      const r = 1;   // start low, clear of the start button in the middle
      this.body = [];
      for (let i = 0; i < START_LEN; i++) this.body.push({ c: 2 + START_LEN - 1 - i, r });   // head first
      this.dir = 'right'; this.turns = [];
      this.interval = START_MS; this.eaten = 0;
      this.score = this.body.length;
      this.paused = false; this.exitHold = null; this.menuShown = false;
      this.placeFood();
      this.state = 'ready';
    }
    begin() { LS.sfx('start'); this.state = 'play'; this.nextStep = this.t + this.interval; }
    get head() { return this.body[0]; }
    placeFood() {
      const free = [];
      const taken = new Set(this.body.map(p => p.c * ROWS + p.r));
      const bc = LS.startButton.col((1 + this.N) / 2);
      for (let c = 2; c <= this.N; c++) for (let r = 0; r < ROWS; r++) {
        if (taken.has(c * ROWS + r)) continue;
        if (this.state !== 'play' && c >= bc && c <= bc + 1 && r >= 3 && r <= 4) continue;   // not under the start button
        free.push({ c, r });
      }
      this.food = free.length ? free[Math.floor(Math.random() * free.length)] : null;
    }
    pause() { this.paused = true; }
    resume() { this.paused = false; if (this.state === 'play') this.nextStep = this.t + RESUME_MS; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (this.state === 'play') this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    /* ---- turning */
    lastDir() { return this.turns.length ? this.turns[this.turns.length - 1] : this.dir; }
    queueTurn(d) {
      const cur = this.lastDir();
      if (d === cur || DIRS[d][0] === -DIRS[cur][0] && DIRS[d][1] === -DIRS[cur][1]) return;   // no reverse
      if (this.turns.length < 2) { this.turns.push(d); LS.sfx('move'); }
    }
    // A tap on one side of the snake's line of travel turns it toward that side.
    tapTurn(c, r) {
      const h = this.head, cur = this.lastDir();
      if (DIRS[cur][0] !== 0) { if (r > h.r) this.queueTurn('up'); else if (r < h.r) this.queueTurn('down'); }
      else { if (c < h.c) this.queueTurn('left'); else if (c > h.c) this.queueTurn('right'); }
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.state === 'exited') return;
      const t = (this.t += dt);
      if (this.state === 'dying') { if (t >= this.deathEnd) this.gameOver(); return; }
      if (this.state === 'gameover') { if (!this.menuShown && t >= this.scoreDoneAt()) this.menuShown = true; return; }
      if (this.state !== 'play') return;
      let guard = 0;
      while (this.state === 'play' && t >= this.nextStep && guard++ < 3) { this.step(); this.nextStep += this.interval; }
    }
    step() {
      if (this.turns.length) this.dir = this.turns.shift();
      const [dc, dr] = DIRS[this.dir], h = this.head, n = { c: h.c + dc, r: h.r + dr };
      const grow = this.food && n.c === this.food.c && n.r === this.food.r;
      const hitsSelf = this.body.some((p, i) => p.c === n.c && p.r === n.r && (grow || i < this.body.length - 1));
      if (n.c < 2 || n.c > this.N || n.r < 0 || n.r >= ROWS || hitsSelf) return this.crash();
      this.body.unshift(n);
      if (grow) {
        this.eaten++; this.score = this.body.length;
        this.interval = Math.max(MIN_MS, this.interval * SPEEDUP);
        LS.sfx('eat', this.eaten);
        this.placeFood();
        if (!this.food) return this.crash(true);      // the snake fills the field
      } else this.body.pop();
    }
    crash(full = false) {
      LS.sfx(full ? 'win' : 'lose');
      this.state = 'dying'; this.deathEnd = this.t + DEATH_MS; this.full = full;
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.snake.best', String(this.best)); } catch (e) {} }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (this.state === 'gameover') { LS.sfx('ui'); this.menuShown = true; return; }
      if (c === 1) { if (this.state === 'play' || this.state === 'ready') { LS.sfx('ui'); this.pause(); } return; }
      if (this.state === 'ready') return this.begin();          // the green square, or anywhere in the field
      if (this.state === 'play') this.tapTurn(c, r);
    }
    touchUp(c, r) { if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null; }
    touchY() {}
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.resume(); break;
        case 'restart': case 'newgame': this.start(); this.begin(); break;
        case 'games': this.host.selectGame('home'); break;
        case 'mute': LS.sound.toggle(); break;
        case 'exit': this.exitHold = { c, r, t: now }; break;
      }
    }
    key(e) {
      const now = performance.now();
      const arrows = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
      if (arrows[e.code]) {
        if (this.state === 'ready' && !this.menuKind()) this.begin();
        if (this.state === 'play' && !this.paused) this.queueTurn(arrows[e.code]);
        return true;
      }
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'ready') this.begin();
          else if (this.state === 'gameover') this.menuShown = true;
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (this.state === 'play' || this.state === 'ready') { LS.sfx('ui'); this.pause(); }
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
      } else {
        if (this.food) s.set(this.food.c, this.food.r, RED);
        const dying = this.state === 'dying';
        const waiting = this.state === 'play' && t < this.nextStep - this.interval;   // grace after resuming
        if (!(dying && !blink(140))) {
          for (let i = this.body.length - 1; i >= 0; i--) {
            const p = this.body[i];
            let color = i === 0 ? YELLOW : GREEN;
            if (i === 0 && dying) color = this.full ? WHITE : RED;
            if (i === 0 && waiting && !blink(120)) color = OFF;
            s.set(p.c, p.r, color);
          }
        }
        if (this.state === 'ready') LS.startButton.draw(s, (1 + this.N) / 2, now);
      }
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Length ${this.body ? this.body.length : 0}` }; }
    describe() {
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Tap the green square (or the field) to start · Best ${this.best}`;
        case 'dying': return `Crash! Length ${this.score}`;
        case 'gameover': return `Game over · Length ${this.score} · Best ${this.best}`;
      }
      if (this.paused) return `Paused · Length ${this.score}`;
      return `Length ${this.score} · going ${this.dir}`;
    }
  }
  return new SnakeGame();
})();
