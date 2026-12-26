import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_TYPES, RULESETS, createGame, playerView, applyAction, getOutcome,
  outcomeMessage, evaluateCombat } from '../src/core/game.js';
import { beforeDuel } from '../src/core/metrics.js';
import { LocalSession } from '../src/session/local.js';
import { composeView } from '../src/session/draft.js';
import { inspectSaves, encodeSave, decodeSave, SAVE_KEY, AUTO_SAVE_KEY } from '../src/storage/save.js';
import { compareRevealed } from '../src/ui/briefing.js';
import { RemoteSession } from '../src/session/remote.js';

test('conditional comparison agrees with combat in both seats, across rule versions and final choices', () => {
  for (const rulesVersion of Object.keys(RULESETS)) for (const actor of [0, 1]) {
    for (const type of Object.keys(CARD_TYPES)) for (const shown of Object.keys(CARD_TYPES)) {
      for (const charge of [0, 2, 3, 6]) {
        const own = { hp: 2, charge, staged: [{ type }, { type: 'charge' }] };
        const other = { hp: 3, charge: 3, staged: [{ type: 'back', revealed: false }, { type: shown, revealed: true }] };
        const view = { phase: 'choose', rulesVersion, round: 3, duel: 4, players: actor ? [other, own] : [own, other] };
        const result = compareRevealed(view, actor);
        assert.equal(result.shown, shown);
        const expected = evaluateCombat([own, other], [own.staged[0], other.staged[1]], rulesVersion);
        assert.deepEqual(result.rows[0].players, expected.players);
        assert.deepEqual(result.rows[0].outcome, getOutcome({ ...view, players: expected.players }));
        assert.ok(result.rows[0].finish);
      }
    }
  }
});

test('comparison ignores hidden slots, opponent decisions, private zones and unrevealed stages', () => {
  const players = [
    { hp: 5, charge: 1, staged: [{ type: 'attack' }, { type: 'charge' }] },
    { hp: 6, charge: 1, staged: [{ type: 'back', revealed: false }, { type: 'reflect', revealed: true }] }
  ];
  const view = { players, phase: 'choose', round: 2, duel: 3, rulesVersion: 'persistent' };
  const expected = compareRevealed(view, 0);
  assert.match(expected.rows[0].text, /我方.*反弹.*2/);
  assert.match(expected.rows[1].text, /我方.*蓄力.*1/);
  for (const prop of ['hand','deck','playChoice']) Object.defineProperty(players[1], prop, { get() { throw new Error(prop); } });
  Object.defineProperty(players[1].staged[0], 'type', { get() { throw new Error('private'); } });
  assert.deepEqual(compareRevealed(view, 0), expected);
  assert.equal(compareRevealed({ ...view, phase: 'reveal' }, 0), null);
  players[1].staged[1].revealed = false;
  assert.equal(compareRevealed(view, 0), null);
});

test('composed selections preserve the original hand, staged slots and history', () => {
  const view = playerView(createGame(), 0);
  const original = structuredClone(view);
  const { draft } = composeView(view, null, 0);
  draft.stagedIds = view.players[0].hand.slice(0, 2).map(card => card.id);
  const { display } = composeView(view, draft, 0);
  assert.deepEqual(view, original);
  assert.equal(display.players[0].hand.length, 8);
  assert.equal(display.history, view.history);
  draft.stagedIds[0] = null;
  assert.equal(composeView(view, draft, 0).display.players[0].hand.length, 9);
  assert.deepEqual(view, original);
});

test('continue ignores invalid and completed auto saves without modifying either slot', () => {
  const session = new LocalSession(undefined, { seed: 74 });
  const manual = encodeSave(session);
  const data = { [SAVE_KEY]: manual, [AUTO_SAVE_KEY]: '{invalid' };
  const inspect = () => inspectSaves(key => data[key]);
  assert.equal(inspect().resume.key, SAVE_KEY);
  assert.equal(inspect().slots[0].status, 'invalid');
  assert.equal(data[AUTO_SAVE_KEY], '{invalid');
  data[AUTO_SAVE_KEY] = manual;
  assert.equal(inspect().resume.key, AUTO_SAVE_KEY);
  while (session.game.phase !== 'gameover') {
    const { phase, players } = session.game;
    session.dispatch(phase === 'layout' || phase === 'discard' ?
      { type: phase, cardIds: players[0].hand.slice(0, 2).map(c => c.id) } :
      { type: phase === 'choose' ? 'play' : 'reveal', slot: 0 });
  }
  data[AUTO_SAVE_KEY] = encodeSave(session);
  assert.equal(inspect().slots[0].status, 'finished');
  assert.equal(inspect().resume.key, SAVE_KEY);
  assert.equal(data[SAVE_KEY], manual);
  delete data[SAVE_KEY];
  assert.equal(inspect().resume, undefined);
  assert.deepEqual(session.view.players[1].hand, []);
});

test('a half-submitted multiplayer turn or a mismatched public history cannot lock a local session', () => {
  const session = new LocalSession(undefined, {seed: 153});
  const snap = JSON.parse(encodeSave(session));
  const action = { type: 'layout', cardIds: snap.game.players[0].hand.slice(0,2).map(c => c.id) };
  snap.commands.push({actor: 0, action});
  snap.game = applyAction(snap.game, 0, action);
  assert.throws(() => decodeSave(JSON.stringify(snap)), /单机/);
  session.dispatch(action); session.dispatch({type:'reveal',slot:1}); session.dispatch({type:'play',slot:0});
  const bad = JSON.parse(encodeSave(session));
  bad.commands = []; bad.game.lastDuelResult.body = 'mismatch';
  bad.initialGame = bad.game;
  assert.throws(() => decodeSave(JSON.stringify(bad)), /末次交锋/);
});

test('public review handles forfeits without false KO and does not invent legacy charge totals', () => {
  const history = [{round:1,duel:4,hp:[8,9],charge:[2,3]}, {round:2,duel:1}];
  assert.deepEqual(beforeDuel(history, 1, 'persistent').charge, [2,3]);
  assert.deepEqual(beforeDuel(history, 1, 'classic').charge, [1,2]);
  assert.equal(beforeDuel(history, 1, null).charge, null);
  assert.equal(beforeDuel(history, 0, 'classic').hp, null);
  assert.match(outcomeMessage({ winnerIndex:1,reason:'forfeit',finalHp:[10,10] }, ['甲','乙']), /退出.*乙获胜/);
});

test('remote input remains locked until a seat and fresh state have both been restored', () => {
  const session = new RemoteSession('ws://localhost:8787');
  session.socket = { readyState: 1, send() {}, close() {} };
  const state = { ...playerView(createGame(), 0), roomStatus: 'playing', roomId: 'R1', playerIndex: 0 };
  session.view = state; session.room = { status: 'playing', roomId: 'R1' };
  assert.equal(session.playable, false);
  session.resuming = true;
  session.receive({ type: 'room', status: 'playing', roomId: 'R1' });
  assert.equal(session.playable, false);
  session.receive({ type: 'state', state });
  assert.equal(session.playable, true);
  session.dispatch({type: 'layout', cardIds: state.players[0].hand.slice(0, 2).map(c => c.id)});
  session.receive({type:'state', state, ack: {actor: 1, actionId:session.pending.actionId}});
  assert.ok(session.pending);
  session.receive({type:'state', state, ack: {actor: 0, actionId:session.pending.actionId}});
  assert.equal(session.pending, null);
  session.dispose();
});
