/* MEMO: the memory card game for 1 to 6 players, played from the front of the instrument.
 *
 * Setup: "P2" blinks: swipe up or down to set the number of players (1-6), tap it to confirm, then tap the
 * blinking green start square.
 * The board: 32 cards (white pixels) in 4 rows of 8, with an empty column and row between neighbours
 * (15 columns by 7 rows: it fills a 128 from column 1 and sits in the middle of a 200). Rows 0, 2, 4, 6.
 * Each color is on four cards (two pairs: there are only eight colors), and any two cards of a color match.
 * A turn: tap a card to see its color, then a second one. A pair: one point, the two cards blink and go,
 * and the same player goes again. No pair: both stay shown for a moment, turn white again, and the next
 * player plays. Column 0 shows whose turn it is (one pad per player from PER-SPL-SET down, the player's pad lit).
 * Alone, the score is the number of tries (two cards turned = one try; lower is better). Pause: SPLIT, or tap beside the board (200).
 */
'use strict';
const Memo = (() => {
  const { ROWS, C, textWidth } = LS;
  const { WHITE, YELLOW, OFF } = C;

  const COLS = 8, CROWS = 4, PAIRS_PER_COLOR = 2;
  const CARD_COLORS = [...LS.RAINBOW];                    // 8 colors x 4 cards = 32
  const PLAYERS = [1, 2, 3, 4, 5, 6];
  const TURN_PADS = [7, 6, 5, 4, 3, 2];                   // column 0: PER-SPL-SET .. SWITCH 2
  const SHOW_MS = 1300, MATCH_MS = 600, TURN_MS = 800;
  const SLIDE_MS = 70, HOLD_MS = 2400;
  const MENUS = {
    setup:    { top: ['resume', null, null],               bottom: ['mute', 'games', 'exit'] },
    pause:    { top: ['resume', 'restart', 'newgame'],     bottom: ['mute', 'games', 'exit'] },
    gameover: { top: ['rematch', null, 'newgame'],         bottom: ['mute', 'games', 'exit'] },
  };

  class MemoGame {
    constructor() {
      this.id = 'memo'; this.title = 'Memo'; this.rotatedView = false;
      this.t = 0; this.lastReal = performance.now();
      let n = 2;
      try { n = +localStorage.getItem('lsgames.memo.players') || 2; } catch (e) {}
      this.nPlayers = PLAYERS.includes(n) ? n : 2;
      this.setup = new LS.Setup([{ label: 'P', name: 'players', values: PLAYERS, get: () => this.nPlayers, set: v => this.configure({ players: v }) }],
                                () => { this.state = 'ready'; });
      try { this.best = +localStorage.getItem('lsgames.memo.best') || null; } catch (e) { this.best = null; }
    }
    configure({ players }) {
      if (!PLAYERS.includes(players)) return;
      this.nPlayers = players;
      try { localStorage.setItem('lsgames.memo.players', String(players)); } catch (e) {}
    }
    setGeometry(geo) {
      this.N = geo.N;
      // 15 columns wide: from column 1 on a 128, in the middle of a 200
      this.X0 = 1 + Math.floor((geo.N - (2 * COLS - 1)) / 2);
    }
    cardAt(c, r) {
      const i = (c - this.X0) / 2, j = r / 2;
      if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || i >= COLS || j < 0 || j >= CROWS) return -1;
      return j * COLS + i;
    }
    cellOf(k) { return [this.X0 + 2 * (k % COLS), 2 * Math.floor(k / COLS)]; }
    onBoard(c) { return c >= this.X0 && c <= this.X0 + 2 * COLS - 2; }
    cellZone(c, r) { return c === 0 ? 'system' : this.cardAt(c, r) >= 0 ? 'pad' : this.onBoard(c) ? 'dead' : 'ctrl'; }
    cellTitle(c, r) {
      if (c === 0) return TURN_PADS.includes(r) ? 'Whose turn it is' : '';
      if (this.state === 'setup') return 'Swipe ↕ to change the blinking number, tap it to confirm';
      if (this.cardAt(c, r) >= 0) return 'Card: tap to turn it over';
      return this.onBoard(c) ? '' : 'Tap to pause';
    }
    labels() {
      const L = this.X0, R = this.X0 + 2 * COLS - 2, out = [];
      if (L > 1) out.push([1, L - 1, 'pause']);
      out.push([L, R, 'cards: tap two']);
      if (R < this.N) out.push([R + 1, this.N, 'pause']);
      return out;
    }

    /* ---- state */
    start() {
      this.paused = false; this.exitHold = null; this.menuShown = false;
      this.cards = null; this.cursor = 0;
      this.newGame();
      this.setup.reset();
      this.state = 'setup';
    }
    newGame() {
      const n = this.players = this.nPlayers;
      this.points = Array(n).fill(0); this.turns = 0; this.player = 0;
      this.newBest = false;
    }
    deal() {
      const deck = CARD_COLORS.flatMap(c => Array(2 * PAIRS_PER_COLOR).fill(c));
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      this.cards = deck.map(color => ({ color, gone: false }));
      this.open = [];
    }
    begin() {
      this.paused = false; this.menuShown = false;
      this.newGame(); this.deal();
      LS.sfx('start');
      this.state = 'play'; this.turns = 0;
    }
    pause() { this.paused = true; }
    exit() { LS.sfx('exit'); this.paused = false; this.exitHold = null; this.state = 'exited'; this.host.exit(); }
    deviceLeft() { if (['setup', 'play', 'show', 'match', 'turn'].includes(this.state)) this.pause(); }
    menuKind() {
      if (this.state === 'gameover' && this.menuShown) return 'gameover';
      if (this.paused) return this.state === 'setup' || this.state === 'ready' ? 'setup' : 'pause';
      return null;
    }
    menuSquares(kind) { return LS.menu.squares((1 + this.N) / 2, MENUS[kind]); }

    /* ---- turning cards */
    flip(k) {
      if (this.state !== 'play' || k < 0) return;
      const card = this.cards[k];
      if (card.gone || this.open.includes(k)) return;
      this.open.push(k);
      LS.sfx('pick', CARD_COLORS.indexOf(card.color));
      if (this.open.length < 2) return;
      this.turns++;
      const [a, b] = this.open.map(i => this.cards[i]);
      if (a.color === b.color) {
        this.points[this.player]++;
        setTimeout(() => LS.sfx('confirm'), 120);
        this.state = 'match'; this.phaseEnd = this.t + MATCH_MS;
      } else {
        setTimeout(() => LS.sfx('back'), 120);
        this.state = 'show'; this.phaseEnd = this.t + SHOW_MS;
      }
    }
    afterMatch() {
      for (const k of this.open) this.cards[k].gone = true;
      this.open = [];
      if (this.cards.every(c => c.gone)) return this.gameOver();
      this.state = 'play';                    // the same player goes again
    }
    afterShow() {
      this.open = [];
      if (this.players === 1) { this.state = 'play'; return; }
      this.player = (this.player + 1) % this.players;
      LS.sfx('serve');
      this.state = 'turn'; this.phaseEnd = this.t + TURN_MS;
    }
    gameOver() {
      this.state = 'gameover'; this.goStart = this.t; this.menuShown = false;
      if (this.players === 1) {
        this.newBest = this.best == null || this.turns < this.best;
        if (this.newBest) { this.best = this.turns; try { localStorage.setItem('lsgames.memo.best', String(this.best)); } catch (e) {} }
        this.winner = 0;
        LS.sfx(this.newBest ? 'win' : 'over');
        return;
      }
      const top = Math.max(...this.points), leaders = this.points.filter(p => p === top).length;
      this.winner = leaders === 1 ? this.points.indexOf(top) : -1;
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
        case 'match': if (t >= this.phaseEnd) this.afterMatch(); break;
        case 'show': if (t >= this.phaseEnd) this.afterShow(); break;
        case 'turn': if (t >= this.phaseEnd) this.state = 'play'; break;
        case 'gameover': if (!this.menuShown && t >= this.endDoneAt()) this.menuShown = true; break;
      }
    }

    /* ---- input */
    touchDown(c, r) {
      const now = performance.now();
      if (this.state === 'exited' || c === 0) return;
      this._keyCursor = false;
      const kind = this.menuKind();
      if (kind) { const a = LS.menu.at(this.menuSquares(kind), c, r); if (a) this.doAction(a, now, c, r); return; }
      if (this.state === 'setup') { this.setup.touchDown(c, r, now); return; }
      if (this.state === 'ready') {
        if (LS.startButton.at((1 + this.N) / 2, c, r)) this.begin();
        else if (!this.onBoard(c)) { LS.sfx('ui'); this.pause(); }
        return;
      }
      if (this.state === 'gameover') { LS.sfx('ui'); this.menuShown = true; return; }
      if (!this.onBoard(c)) { LS.sfx('ui'); this.pause(); return; }
      this.flip(this.cardAt(c, r));
    }
    touchY(c, r, v) { if (this.state === 'setup' && !this.menuKind()) this.setup.touchY(c, r, v); }
    touchUp(c, r) {
      if (this.exitHold && this.exitHold.c === c && this.exitHold.r === r) this.exitHold = null;
      if (this.state === 'setup') this.setup.touchUp(c, r);
    }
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
      const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.code];
      if (mv && !this.paused && this.cards) {
        const i = (this.cursor % COLS + mv[0] + COLS) % COLS, j = (Math.floor(this.cursor / COLS) + mv[1] + CROWS) % CROWS;
        this.cursor = j * COLS + i; this._keyCursor = true; return true;
      }
      switch (e.code) {
        case 'KeyM': LS.sound.toggle(); return true;
        case 'Space': case 'Enter': {
          if (e.repeat) return true;
          const kind = this.menuKind();
          if (kind === 'pause' || kind === 'setup') this.doAction('resume', now);
          else if (kind === 'gameover') this.doAction('rematch', now);
          else if (this.state === 'ready') this.begin();
          else if (this.state === 'gameover') this.menuShown = true;
          else if (this.state === 'play') this.flip(this.cursor);
          return true;
        }
        case 'KeyP': case 'Escape':
          if (this.paused) this.doAction('resume', now);
          else if (!['gameover', 'exited'].includes(this.state)) { LS.sfx('ui'); this.pause(); }
          return true;
      }
      return false;
    }

    /* ---- texts */
    centerX(str) { return 1 + Math.floor((this.N - textWidth(str)) / 2); }
    endText() { return this.players === 1 ? String(this.turns) : this.winner >= 0 ? `P${this.winner + 1}` : 'TIE'; }
    endX() { return Math.max(this.centerX(this.endText()), this.N + 1 - Math.floor((this.t - this.goStart - 600) / SLIDE_MS)); }
    endDoneAt() { return this.goStart + 600 + (this.N + 1 - this.centerX(this.endText())) * SLIDE_MS + HOLD_MS; }

    /* ---- rendering */
    render(s, now) {
      s.clear();
      if (this.state === 'exited') return;
      const blink = ms => Math.floor(now / ms) % 2 === 0;
      switch (this.state) {
        case 'setup': this.setup.draw(s, 1, this.N, now); break;
        case 'ready': LS.startButton.draw(s, (1 + this.N) / 2, now); break;
        case 'turn': { const str = `P${this.player + 1}`; s.drawText(str, this.centerX(str), () => WHITE, 1, this.N); break; }
        case 'gameover':
          if (!this.menuShown && this.t - this.goStart > 600)
            s.drawText(this.endText(), this.endX(), () => this.players === 1 && this.newBest ? YELLOW : WHITE, 1, this.N);
          break;
        default:     // play, show, match
          this.cards.forEach((card, k) => {
            if (card.gone) return;
            const [c, r] = this.cellOf(k), open = this.open.includes(k);
            let color = open ? card.color : WHITE;
            if (open && this.state === 'match' && !blink(100)) color = OFF;
            if (!open && k === this.cursor && this.keyCursor && !blink(250)) color = OFF;
            s.set(c, r, color);
          });
      }
      // column 0: one pad per player, the one whose turn it is lit
      if (this.players > 1 && ['play', 'show', 'match', 'turn'].includes(this.state))
        TURN_PADS.forEach((r, i) => { if (i < this.players) s.set(0, r, i === this.player ? WHITE : OFF); });
      const kind = this.menuKind();
      if (kind) LS.menu.draw(s, this.menuSquares(kind), now, !!this.exitHold);
    }
    get keyCursor() { return this._keyCursor; }
    scoreBoard() {
      if (this.state === 'setup' || this.state === 'ready') return { parts: [{ text: '-' }], sub: `${this.nPlayers} player${this.nPlayers > 1 ? 's' : ''}` };
      const left = this.cards ? this.cards.filter(c => !c.gone).length / 2 : 16;
      if (this.players === 1) return { value: this.turns, best: this.best ?? undefined, sub: `tries (fewer is better) · ${left} pairs left` };
      const parts = [];
      this.points.forEach((p, i) => { if (i) parts.push({ text: ':' }); parts.push({ text: String(p), color: i === this.player && this.state !== 'gameover' ? '#ffffff' : null }); });
      return { parts, sub: `pairs per player · ${left} left` };
    }
    describe() {
      const n = this.players;
      switch (this.state) {
        case 'exited': return 'Exited';
        case 'setup': return (this.paused ? 'Menu · ' : '') + this.setup.describe();
        case 'ready': return (this.paused ? 'Menu · ' : '') + `${this.nPlayers} player${this.nPlayers > 1 ? 's' : ''}: tap the green square to deal`;
        case 'gameover':
          if (n === 1) return `All pairs found in ${this.turns} tries` + (this.newBest ? ' · new best!' : this.best != null ? ` · best ${this.best}` : '');
          return this.winner >= 0 ? `Player ${this.winner + 1} wins (pairs ${this.points.join(':')})` : `Tie (pairs ${this.points.join(':')})`;
      }
      const who = (n > 1 ? `Player ${this.player + 1} · ` : `Tries ${this.turns} · `);
      if (this.paused) return 'Paused · ' + who;
      if (this.state === 'match') return who + 'a pair!';
      if (this.state === 'show') return who + 'no pair';
      if (this.state === 'turn') return `Player ${this.player + 1}'s turn`;
      return who + (this.open.length ? 'tap a second card' : 'tap a card');
    }
  }
  return new MemoGame();
})();
