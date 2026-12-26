import { applyAction, createGame, createRng, playerView } from '../core/game.js';
import { AI_STYLES, chooseAction } from '../ai/policy.js';

export class LocalSession {
  constructor(configs, { difficulty = 'normal', style = 'balanced', seed = crypto.getRandomValues(new Uint32Array(1))[0], saved } = {}) {
    this.difficulty = saved?.difficulty || difficulty;
    this.style = saved?.style || style;
    if (!Object.hasOwn(AI_STYLES, this.style)) this.style = 'balanced';
    this.rng = createRng(saved?.aiSeed ?? seed);
    this.game = saved?.game || createGame(configs, { rng: this.rng, names: ['玩家', `AI · ${AI_STYLES[this.style].name}`] });
    this.initialGame = saved?.initialGame || structuredClone(this.game);
    this.commands = saved?.commands || [];
    this.disposed = false;
  }
  get view() { return playerView(this.game, 0); }
  dispatch(action) {
    if (this.disposed) throw new Error('对局已经退出。');
    this.record(0, action);
    if (this.game.phase !== 'gameover' && !this.game.players[1].submitted) {
      const response = chooseAction(playerView(this.game, 1), 1, this.difficulty, this.rng, { style: this.style });
      this.record(1, response);
    }
    return this.view;
  }
  // Explicit shortcut for two interchangeable cards. Run the same six commands
  // and random draws in a temporary session so a failure cannot half-commit.
  quickPlay(cardIds) {
    if (this.disposed) throw new Error('对局已经退出。');
    const hand = this.game.players[0].hand;
    const chosen = Array.isArray(cardIds) ? cardIds.map(id => hand.find(card => card.id === id)) : [];
    if (this.game.phase !== 'layout' || chosen.length !== 2 || !chosen[0] ||
        chosen[0] === chosen[1] || chosen[0].type !== chosen[1]?.type) throw new Error('快出需要两张同类手牌。');
    const next = new LocalSession(null, { saved: { ...this.snapshot(), commands: this.commands.slice() } });
    next.dispatch({ type:'layout', cardIds });
    next.dispatch({ type:'reveal', slot:0 });
    const view = next.dispatch({ type:'play', slot:0 });
    this.game = next.game;
    this.commands = next.commands;
    this.rng = next.rng;
    return view;
  }
  record(actor, action) { this.game = applyAction(this.game, actor, action); this.commands.push({ actor, action: structuredClone(action) }); }
  snapshot() { return { game: this.game, initialGame: this.initialGame, commands: this.commands, aiSeed: this.rng.getState(), difficulty: this.difficulty, style: this.style }; }
  dispose() { this.disposed = true; }
}
