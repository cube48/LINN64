/* Bricks: one player at the left end knocks a wall of bricks down with a ball.
 *
 * Column 1 is the paddle (3 pixels, the finger holds the middle one, as in Pong). Columns 2-4 ignore
 * touches; a tap anywhere from column 5 on pauses. The wall stands at the far end, with one free
 * column behind it so a ball that breaks through bounces around back there.
 * Bricks are 1 column by 2 rows. Pink bricks take two hits and show their own color after the first.
 * From level 2 on, some bricks hold a power-up: they blink between their own color and the power-up's.
 * Broken, they drop the power-up, a blinking pixel that travels toward the paddle; catch it to use it.
 */
'use strict';
const Bricks = (() => {
  const { ROWS, C, RAINBOW, textWidth, clamp } = LS;
  const { OFF, WHITE, GREEN, PINK, LIME, BLUE } = C;

  const PADDLE = 3, LONG_PADDLE = 5;
  const DEAD_TO = 4;             // columns 2..DEAD_TO ignore touches
  const BASE_STEP_MS = 95;       // ball: time per cell at level 1
  const LEVEL_SPEEDUP = 0.95;    // each level starts this much faster
  const HIT_SPEEDUP = 0.985;     // per paddle hit
  const MIN_STEP_MS = 42;
  const LOSE_SLOWDOWN = 1.15;    // after a lost ball, it comes back a bit slower
  const LIVES = 3, MAX_LIVES = 5;
  const SERVE_MS = 1000;         // the ball waits on the paddle this long
  const MOVE_ENGLISH_MS = 150;
  const SCORE_SLIDE_MS = 70;     // final score: one column per this long
  const SCORE_HOLD_MS = 2200;    // then it stays in the middle this long before the menu

  // Power-ups: the pixel's color says which one it is.
  const DROP_MS = 130;           // a falling power-up moves one column per this long
  const LONG_MS = 15000, SLOW_MS = 10000, SLOW_FACTOR = 1.45;
  const POWERS = {
    multi: { color: WHITE, weight: 35 },   // two more balls
    long:  { color: LIME,  weight: 25 },   // 5-pixel paddle for a while
    slow:  { color: BLUE,  weight: 20 },   // slower balls for a while
    life:  { color: GREEN, weight: 20 },   // a spare ball
  };
  const POWER_FROM_LEVEL = 2;
  const powersInLevel = level => level < POWER_FROM_LEVEL ? 0 : Math.min(5, level);

  // Wall patterns. k = brick column counted from the back of the wall, j = row pair 0..3 from the bottom.
  // at(k, j) -> 0 none, 1 normal, 2 tough.
  const LEVELS = [
    { cols: 5, at: () => 1 },
    { cols: 6, at: (k, j) => (k + j) % 2 ? 2 : 1 },
    { cols: 7, at: (k, j) => k > (j === 1 || j === 2 ? 6 : 3) ? 0 : k === 0 ? 2 : 1 },     // arrow, tough back row
    { cols: 8, at: k => k % 3 === 2 ? 0 : k % 3 === 0 ? 2 : 1 },
  ];
  const MENUS = {
    pause:    { top: ['resume', 'restart', null], bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['newgame', null, null],     bottom: ['mute', 'games', 'exit'] },
  };

  function pickPower() {
    const total = Object.values(POWERS).reduce((a, p) => a + p.weight, 0);
    let x = Math.random() * total;
    for (const [name, p] of Object.entries(POWERS)) { if ((x -= p.weight) < 0) return name; }
    return 'multi';
  }

  class BricksGame {
    constructor() {
      this.id = 'bricks'; this.title = 'Bricks'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      try { this.best = +localStorage.getItem('lsgames.bricks.best') || 0; } catch (e) { this.best = 0; }
    }
    setGeometry(geo) { this.N = geo.N; this.cols = geo.cols; }
    cellTitle(c, r) { return c === 0 && r >= ROWS - (MAX_LIVES - 1) ? 'Ball magazine: spare balls, white' : ''; }
    cellZone(c) { return c === 0 ? 'system' : c === 1 ? 'pad' : c <= DEAD_TO ? 'dead' : 'ctrl'; }
    labels() { return [[1, 1, 'paddle'], [2, DEAD_TO, 'no touch'], [DEAD_TO + 1, this.N, 'field · tap to pause']]; }

    /* ---- state */
    start() {
      this.level = 1; this.score = 0; this.lives = LIVES;
      this.paddle = 2; this.lastMove = -1e9; this.moveDir = 0;
      this.touches = new Map(); this.touchSeq = 0;
      this.paused = false; this.resuming = false; this.exitHold = null; this.menuShown = false;
      this.buildWall();
      this.stepMs = this.levelStepMs();
      this.resetPowers();
      this.state = 'ready';
    }
    resetPowers() { this.balls = []; this.drops = []; this.longUntil = 0; this.slowUntil = 0; this.padLen = PADDLE; }
    levelStepMs() { return Math.max(MIN_STEP_MS + 8, BASE_STEP_MS * Math.pow(LEVEL_SPEEDUP, this.level - 1)); }
    get ballMs() { return this.t < this.slowUntil ? this.stepMs * SLOW_FACTOR : this.stepMs; }
    buildWall() {
      const L = LEVELS[(this.level - 1) % LEVELS.length];
      const ncols = Math.min(L.cols, this.N - 9);       // keep room to play on a 128
      this.cells = new Array(this.cols * ROWS).fill(null);
      const list = [];
      for (let k = 0; k < ncols; k++) for (let j = 0; j < 4; j++) {
        const kind = L.at(k, j);
        if (!kind) continue;
        const c = this.N - 1 - k;
        const brick = { c, r: 2 * j, hp: kind, color: RAINBOW[k % RAINBOW.length], power: null };
        this.cells[2 * j * this.cols + c] = this.cells[(2 * j + 1) * this.cols + c] = brick;
        list.push(brick);
      }
      this.left = list.length;
      for (let n = powersInLevel(this.level); n > 0 && list.length; n--)
        list.splice(Math.floor(Math.random() * list.length), 1)[0].power = pickPower();
    }
    brickAt(c, r) { return c >= 2 && c <= this.N && r >= 0 && r < ROWS ? this.cells[r * this.cols + c] : null; }
    hitBrick(br, ballY) {
      if (br.hp > 1) { br.hp--; LS.sfx('tough'); this.score += this.level; return; }
      this.cells[br.r * this.cols + br.c] = this.cells[(br.r + 1) * this.cols + br.c] = null;
      this.left--; this.score += this.level;
      LS.sfx('brick', br.r / 2);
      if (br.power) {        // the power-up falls from the brick pixel the ball hit
        this.drops.push({ c: br.c, r: clamp(ballY, br.r, br.r + 1), type: br.power, next: this.t + DROP_MS });
        LS.sfx('powerDrop');
      }
      if (!this.left) this.levelCleared();
    }
    serve() {
      this.balls = [{ x: 2, y: this.paddle + Math.floor(this.padLen / 2), dx: 1, dy: Math.random() < 0.5 ? -1 : 1 }];
      this.serveEnd = this.t + SERVE_MS;
      this.state = 'serve';
    }
    begin() { LS.sfx('start'); this.serve(); }
    levelCleared() {
      LS.sfx('level');
      this.balls = []; this.drops = []; this.state = 'cleared'; this.clearedAt = this.t;
    }
    nextLevel() {
      this.level++;
      this.buildWall();
      this.stepMs = this.levelStepMs();
      this.slowUntil = 0;
      this.serve();
    }
    loseBall(last) {
      LS.sfx('lose');
      this.lives--; this.lostBall = last; this.drops = [];
      // a lost ball ends the power-ups
      this.slowUntil = this.longUntil = 0;
      if (this.padLen !== PADDLE) { this.padLen = PADDLE; this.paddle = clamp(this.paddle + 1, 0, ROWS - PADDLE); }
      this.state = 'lost'; this.lostAt = this.t;
    }
    gameOver() {
      LS.sfx('over');
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false; this.balls = [];
      if (this.score > this.best) { this.best = this.score; try { localStorage.setItem('lsgames.bricks.best', String(this.best)); } catch (e) {} }
    }
    pause() { this.paused = true; this.resuming = false; }
    exit() { LS.sfx('exit'); this.paused = false; this.resuming = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['serve', 'play', 'lost', 'cleared'].includes(this.state)) this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    /* ---- power-ups */
    catchPower(type) {
      LS.sfx('powerCatch');
      switch (type) {
        case 'multi': {
          const b = this.balls[0];
          if (!b) break;
          for (const dy of [-1, 0, 1].filter(d => d !== b.dy).slice(0, 2)) this.balls.push({ ...b, dy });
          break;
        }
        case 'long':
          if (this.padLen !== LONG_PADDLE) { this.padLen = LONG_PADDLE; this.paddle = clamp(this.paddle - 1, 0, ROWS - LONG_PADDLE); }
          this.longUntil = this.t + LONG_MS;
          break;
        case 'slow': this.slowUntil = this.t + SLOW_MS; break;
        case 'life': this.lives = Math.min(MAX_LIVES, this.lives + 1); break;
      }
    }
    updateDrops(t) {
      for (const d of this.drops) {
        while (t >= d.next && d.c > 1) { d.c--; d.next += DROP_MS; }
        if (d.c === 1) {
          d.done = true;
          if (d.r >= this.paddle && d.r < this.paddle + this.padLen) this.catchPower(d.type);
        }
      }
      this.drops = this.drops.filter(d => !d.done);
      if (this.padLen !== PADDLE && t >= this.longUntil) {     // the long paddle ends, shrinking toward its middle
        this.padLen = PADDLE; this.paddle = clamp(this.paddle + 1, 0, ROWS - PADDLE);
      }
    }

    /* ---- clock */
    update(now) {
      const dt = Math.min(100, now - this.lastReal); this.lastReal = now;
      LS.resumeTick(this, now);
      if (this.exitHold && now - this.exitHold.t >= 1000) { this.exit(); return; }
      if (this.paused || this.resuming || this.state === 'exited' || this.state === 'ready') return;
      const t = (this.t += dt);
      switch (this.state) {
        case 'serve':
          this.balls[0].y = clamp(this.paddle + Math.floor(this.padLen / 2), 0, ROWS - 1);   // the ball rides on the paddle's middle
          if (t >= this.serveEnd) { LS.sfx('serve'); this.state = 'play'; this.nextStep = t + this.ballMs; }
          break;
        case 'play': {
          let guard = 0;
          while (this.state === 'play' && t >= this.nextStep && guard++ < 4) { this.stepBalls(); this.nextStep += this.ballMs; }
          if (t - this.nextStep > 200) this.nextStep = t;
          if (this.state === 'play') this.updateDrops(t);
          break;
        }
        case 'lost':
          if (t - this.lostAt >= 1100) {
            if (this.lives > 0) { this.stepMs = Math.min(this.levelStepMs(), this.stepMs * LOSE_SLOWDOWN); this.serve(); }
            else this.gameOver();
          }
          break;
        case 'cleared': if (t - this.clearedAt >= 1600) this.nextLevel(); break;
        case 'gameover':
          if (!this.menuShown && t >= this.scoreStopAt() + SCORE_HOLD_MS) this.menuShown = true;
          break;
      }
    }
    // Final score: slides in from the far end and stops in the middle of the field.
    scoreTargetX() { return LS.textCenterX(String(this.score), this.N); }
    scoreX() { return Math.max(this.scoreTargetX(), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SCORE_SLIDE_MS)); }
    scoreStopAt() { return this.goStart + 600 + (this.N + 1 - this.scoreTargetX()) * SCORE_SLIDE_MS; }
    stepBalls() {
      let last = null;
      for (const b of this.balls) {
        if (!this.stepBall(b)) { b.out = true; last = b; }
        if (this.state !== 'play') return;              // the last brick went
      }
      this.balls = this.balls.filter(b => !b.out);
      if (!this.balls.length) this.loseBall(last);
      else if (last) LS.sfx('wall');                     // one of several balls got away
    }
    // Moves one ball one cell. Returns false if it got past the paddle.
    stepBall(b) {
      const N = this.N, now = performance.now();
      let { x, y, dx, dy } = b;
      const walls = () => { if (y + dy < 0 || y + dy >= ROWS) { dy = -dy; LS.sfx('wall'); } };
      walls();
      if (x + dx > N) { dx = -dx; LS.sfx('wall'); }
      if (x + dx === 1) {                                   // paddle column
        const pb = this.paddle, len = this.padLen, covers = r => r >= pb && r < pb + len;
        if (covers(y + dy) || covers(y)) {
          const hitRow = covers(y + dy) ? y + dy : y;
          // top cell tilts up, bottom cell tilts down, the rest keep the angle; a moving paddle adds its direction
          let ndy = dy + (hitRow === pb + len - 1 ? 1 : hitRow === pb ? -1 : 0);
          if (now - this.lastMove < MOVE_ENGLISH_MS) ndy += this.moveDir;
          dx = 1; dy = clamp(ndy, -1, 1); walls();
          this.stepMs = Math.max(MIN_STEP_MS, this.stepMs * HIT_SPEEDUP);
          LS.sfx('hit', 0);
        } else {
          Object.assign(b, { x: 1, y: clamp(y + dy, 0, ROWS - 1) });
          return false;
        }
      }
      // bricks: side and top/bottom neighbors first, the corner only if neither is there
      const side = this.brickAt(x + dx, y), edge = dy ? this.brickAt(x, y + dy) : null;
      let hit = false;
      if (side || edge) {
        if (side) { this.hitBrick(side, y); dx = -dx; }
        if (edge && edge !== side) { this.hitBrick(edge, y + dy); dy = -dy; }
        hit = true;
      } else if (dy) {
        const corner = this.brickAt(x + dx, y + dy);
        if (corner) { this.hitBrick(corner, y + dy); dx = -dx; dy = -dy; hit = true; }
      }
      if (hit) {
        walls();
        const nx = x + dx, ny = y + dy;
        if (nx >= 2 && nx <= N && !this.brickAt(nx, ny)) { x = nx; y = ny; }
      } else { x += dx; y += dy; }
      Object.assign(b, { x, y, dx, dy });
      return true;
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      const kind = this.menuKind();
      if (kind) {
        if (c > 1) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); }
        return;
      }
      if (c === 1) { this.touches.set(r, { y: null, seq: ++this.touchSeq }); return this.trackPaddle(now); }
      if (c <= DEAD_TO) return;
      if (this.state === 'ready') return this.begin();
      LS.sfx('ui');
      if (this.state === 'gameover') { this.menuShown = true; return; }
      this.pause();
    }
    touchUp(c, r) {
      if (c === 1) { this.touches.delete(r); this.trackPaddle(performance.now()); }
      else if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
    }
    touchY(c, r, v) {
      const tt = c === 1 && this.touches.get(r);
      if (tt) { tt.y = v; this.trackPaddle(performance.now()); }
    }
    trackPaddle(now) {
      if (this.state === 'exited') return;
      let best = null;
      for (const [r, tt] of this.touches) if (!best || tt.seq > best.seq) best = { r, y: tt.y, seq: tt.seq };
      if (!best) return;
      const target = best.r + (best.y == null ? 0.5 : best.y / 127) - this.padLen / 2;   // the finger holds the middle
      if (Math.abs(target - this.paddle) > 0.6) this.movePaddle(clamp(Math.round(target), 0, ROWS - this.padLen), now);
    }
    movePaddle(nb, now) {
      if (nb === this.paddle) return;
      this.moveDir = Math.sign(nb - this.paddle); this.lastMove = now; this.paddle = nb;
    }
    doAction(action, now, c, r) {
      if (action && action !== 'mute' && action !== 'exit') LS.sfx('ui');
      switch (action) {
        case 'resume': this.paused = false; this.resuming = true; this.resumeEnd = now + 1500; break;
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
        case 'ArrowUp': case 'KeyW': this.movePaddle(clamp(this.paddle + 1, 0, ROWS - this.padLen), now); return true;
        case 'ArrowDown': case 'KeyS': this.movePaddle(clamp(this.paddle - 1, 0, ROWS - this.padLen), now); return true;
        case 'Space': {
          const kind = this.menuKind();
          if (this.state === 'ready') this.begin();
          else if (kind === 'pause') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('newgame', now);
          else if (this.state === 'gameover') this.menuShown = true;
          else if (this.state !== 'exited' && !this.resuming) { LS.sfx('ui'); this.pause(); }
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (!['ready', 'gameover', 'exited'].includes(this.state) && !this.resuming) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const N = this.N, t = this.t;
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      const center = Math.round((2 + N) / 2);
      const digit = n => s.drawText(String(n), center - 1, () => WHITE, 2, N);

      if (this.state !== 'gameover' || t - this.goStart <= 600) {     // the wall goes when the final score comes in
        for (let r = 0; r < ROWS; r++) for (let c = 2; c <= N; c++) {
          const br = this.cells[r * this.cols + c];
          if (!br) continue;
          let color = br.hp > 1 ? PINK : br.color;
          if (br.power && !blink(350)) { const pc = POWERS[br.power].color; color = pc === color ? OFF : pc; }   // holds a power-up
          s.set(c, r, color);
        }
      }
      // falling power-ups blink fast
      if (blink(90)) for (const d of this.drops) s.set(d.c, d.r, POWERS[d.type].color);
      // paddle, in the game's own color; a long paddle blinks in its last 2 seconds
      // (it goes with the wall when the final score comes in, so a wide score has the whole surface)
      const long = this.padLen !== PADDLE, scoring = this.state === 'gameover' && t - this.goStart > 600;
      if (!scoring && !(long && this.longUntil - t < 2000 && !blink(120)))
        s.fillCol(1, this.color || C.YELLOW, this.paddle, this.paddle + this.padLen - 1);
      // Column 0 is the ball magazine: one white pixel per spare ball, from the top.
      if (this.state !== 'gameover') for (let i = 0; i < this.lives - 1; i++) s.set(0, ROWS - 1 - i, WHITE);
      switch (this.state) {
        case 'ready':
          if (blink(250)) s.set(2, this.paddle + 1, WHITE);
          LS.startButton.draw(s, (1 + N) / 2, now);
          break;
        case 'serve':
          if (blink(150)) s.set(this.balls[0].x, this.balls[0].y, WHITE);
          break;
        case 'play': for (const b of this.balls) s.set(b.x, b.y, WHITE); break;
        case 'lost': if (blink(120) && this.lostBall) s.set(this.lostBall.x, this.lostBall.y, WHITE); break;
        case 'cleared': if (t - this.clearedAt > 500) digit(this.level + 1); break;
        case 'gameover':
          if (!this.menuShown && t - this.goStart > 600) s.drawText(String(this.score), this.scoreX(), () => WHITE, 1, N);
          break;
      }
      if (this.resuming) digit(clamp(Math.ceil((this.resumeEnd - now) / 500), 1, 3));
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    scoreBoard() { return { value: this.score, best: this.best, sub: `Level ${this.level} · Balls ${this.lives}` }; }
    describe() {
      const extras = [this.balls.length > 1 && `${this.balls.length} balls`, this.padLen !== PADDLE && 'long paddle',
                      this.t < this.slowUntil && 'slow'].filter(Boolean);
      const stats = `Level ${this.level} · Lives ${this.lives} · Score ${this.score} · Best ${this.best}` + (extras.length ? ` · ${extras.join(', ')}` : '');
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'ready': return `Ready: tap the field to start · Best ${this.best}`;
        case 'gameover': return `Game over · Score ${this.score} · Best ${this.best}`;
      }
      return (this.paused ? 'Paused · ' : '') + stats;
    }
  }
  return new BricksGame();
})();
