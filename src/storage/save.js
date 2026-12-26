import { assertGame, applyAction, getOutcome, outcomeMessage, newId } from '../core/game.js';
import { AI_STYLES } from '../ai/policy.js';
import { replayFromView } from './replays.js';
// Portable versions can share a Chromium profile. Never place a poise game
// in a slot that a previous executable expects to be able to deserialize.
export const PREVIOUS_SAVE_KEY = 'duel-card-battle-save';
export const PREVIOUS_AUTO_KEY = 'duel-card-battle-autosave';
export const SAVE_KEY = PREVIOUS_SAVE_KEY + '-1.9';
export const AUTO_SAVE_KEY = PREVIOUS_AUTO_KEY + '-1.9';
export const SETTINGS_KEY = 'duel-card-battle-settings';

// Old clients must reject new-rule saves instead of silently using old combat rules.
export function encodeSave(session) { return JSON.stringify({ version: 3, savedAt: new Date().toISOString(), ...session.snapshot() }); }
export function decodeSave(raw) {
  if (typeof raw !== 'string' || raw.length > 2_000_000) throw new Error('存档不存在或过大。');
  let input;
  try { input = JSON.parse(raw); } catch { throw new Error('存档格式损坏。'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('存档结构不可用。');
  if (input.version === undefined && input.state) return migrateLegacy(input);
  if (![2, 3].includes(input.version)) throw new Error('不支持此存档版本。');
  if (input.style !== undefined && (typeof input.style !== 'string' || !Object.hasOwn(AI_STYLES, input.style))) throw new Error('存档对手类型不可用。');
  assertGame(input.game);
  assertGame(input.initialGame);
  if (!['easy', 'normal', 'hard'].includes(input.difficulty) || !Number.isInteger(input.aiSeed) || input.aiSeed < 0 || input.aiSeed > 0xffffffff ||
    !Array.isArray(input.commands) || input.commands.length > 76) throw new Error('存档记录不可用。');
  let replay = input.initialGame;
  for (const command of input.commands) replay = applyAction(replay, command.actor, command.action);
  if (JSON.stringify(replay) !== JSON.stringify(input.game)) throw new Error('存档与操作记录不符。');
  checkLocalState(input.game);
  return input;
}
function checkLocalState(game) {
  // Local turns are atomic. A one-sided network submission would lock the UI.
  if (game.players.some(p => p.submitted) || game.outcome?.reason === 'forfeit') throw new Error('存档不是已完成操作的单机进度。');
  if (game.phase === 'discard' && (game.duel !== 4 || game.round === 3)) throw new Error('存档弃牌时机不可用。');
  for (const player of game.players) {
    if (player.playChoice !== null || (game.phase !== 'choose' && player.revealChoice !== null) ||
      player.staged.some((card, i) => card && card.revealed !== (game.phase === 'choose' && i === player.revealChoice))) {
      throw new Error('存档翻牌或出牌状态不符。');
    }
  }
  // Check compatibility with the public archive before replacing a live session.
  if (game.history.length) replayFromView(game);
  const last = game.history.at(-1);
  if (!!last !== !!game.lastDuelResult || (last && ['title', 'body', 'cards', 'events'].some(k =>
    JSON.stringify(last[k]) !== JSON.stringify(game.lastDuelResult[k])))) throw new Error('末次交锋与历史记录不符。');
}

export function inspectSaves(read) {
  function inspect(key) {
    const raw = read(key);
    if (!raw) return { key, status: 'empty' };
    try {
      const { game, difficulty, savedAt } = decodeSave(raw);
      return { key, status: game.phase === 'gameover' ? 'finished' : 'active', round: game.round, rulesVersion: game.rulesVersion || 'classic',
        duel: game.duel, phase: game.phase, difficulty, savedAt, hp: game.players.map(p => p.hp) };
    } catch (error) { return { key, status: 'invalid', error: error.message }; }
  }
  const slots = [AUTO_SAVE_KEY, SAVE_KEY].map(inspect);
  const previous = [PREVIOUS_AUTO_KEY, PREVIOUS_SAVE_KEY].map(inspect);
  const active = slot => slot.status === 'active';
  // An old starting point must not reappear as unfinished after a win.
  const resume = slots.find(active) || (!slots.some(slot => slot.status === 'finished') ? previous.find(active) : undefined);
  return { slots, previous, resume };
}
function migrateLegacy(input) {
  const game = structuredClone(input.state);
  game.gameId = newId(); game.revision = 0; game.history = []; game.outcome = null;
  game.lastDuelResult = null;
  delete game.setupSelection; delete game.discardSelection;
  if (!Array.isArray(game.players) || game.players.length !== 2) throw new Error('旧存档玩家不可用。');
  for (const p of game.players) {
    p.submitted = false;
    // Legacy local layout moved draft cards directly out of the hand.
    if (game.phase === 'layout') { p.hand.push(...p.staged.filter(Boolean)); p.staged = [null, null]; }
    if (['discard', 'gameover'].includes(game.phase)) p.staged = [null, null];
    if (game.phase !== 'choose') p.revealChoice = null;
    p.playChoice = null;
    for (const c of [...p.deck, ...p.hand, ...p.discard, ...p.staged.filter(Boolean)]) c.public = c.revealed;
  }
  if (game.phase === 'gameover') { game.outcome = getOutcome(game); game.winnerMessage = outcomeMessage(game.outcome, game.players.map(p => p.name)); }
  assertGame(game);
  checkLocalState(game);
  return { version: 2, game, initialGame: structuredClone(game), commands: [], aiSeed: 12345, difficulty: 'normal', migrated: true };
}
