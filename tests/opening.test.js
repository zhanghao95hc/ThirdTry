import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_TYPES, DEFAULT_RULESET, evaluateCombat, openingActive, playerView } from '../src/core/game.js';
import { combatMetrics } from '../src/core/metrics.js';
import { chooseAction, scoreCombat } from '../src/ai/policy.js';
import { LocalSession } from '../src/session/local.js';
import { matchingSlot } from '../src/session/draft.js';
import { encodeSave, decodeSave } from '../src/storage/save.js';
import { replayFromView, encodeReplay, decodeReplay } from '../src/storage/replays.js';
import { compareRevealed } from '../src/ui/briefing.js';
import { combatScene } from '../src/ui/combat-scene.js';
import { battleCues, openingKeyword } from '../src/ui/presentation.js';
import { createTempoTracker } from './helpers/tempo.js';

const card = type => ({ type });
const quiet = { events: [] };
const players = (a = 0, b = 0) => [{ hp: 10, charge: a }, { hp: 10, charge: b }];

test('only the 30 low-charge attack/guard cases among 900 combinations change after no damage', () => {
  assert.equal(DEFAULT_RULESET, 'poise');
  let changed = 0;
  for (const a of Object.keys(CARD_TYPES)) for (const b of Object.keys(CARD_TYPES)) {
    for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) {
      const cards = [card(a), card(b)], initial = players(x, y);
      const prior = evaluateCombat(initial, cards, 'persistent');
      assert.deepEqual(evaluateCombat(initial, cards, 'opening'), prior);
      assert.deepEqual(evaluateCombat(initial, cards, 'persistent', quiet), prior);
      const result = evaluateCombat(initial, cards, 'opening', quiet);
      const actor = cards.findIndex((c, i) => c.type === 'attack' && cards[1-i].type === 'defense' && initial[i].charge < 3);
      if (actor < 0) assert.deepEqual(result, prior);
      else {
        changed++;
        assert.deepEqual(result.events, [{ type: 'damage', actor, target: 1-actor, amount: 1, opening: true }]);
        assert.deepEqual(result.players[actor], { hp: 10, charge: 0 });
        assert.deepEqual(result.players[1-actor], { hp: 9, charge: initial[1-actor].charge });
      }
      assert.deepEqual(initial, players(x, y));
    }
  }
  assert.equal(changed, 30);
});

test('no passive damage, stacking or permanent status, and reflect closes the opening', () => {
  assert.equal(openingActive('opening', null), false);
  for (const version of ['classic', 'chip', 'persistent', undefined]) assert.equal(openingActive(version, quiet), false);
  let previous = null;
  const play = (a, b) => previous = evaluateCombat(players(2, 1), [card(a), card(b)], 'opening', previous);
  assert.equal(play('attack','defense').events[0].type, 'block');
  for (let i = 0; i < 4; i++) assert.deepEqual(play('defense','defense').players, players(2,1));
  assert.equal(play('attack','defense').players[1].hp, 9);
  assert.equal(openingActive('opening', previous), false);
  assert.equal(play('attack','defense').events[0].type, 'block');
  assert.equal(play('attack','absolute').events[0].type, 'block');
  assert.equal(play('attack','reflect').players[0].hp, 8);
  assert.equal(openingActive('opening', previous), false);
  play('charge','defense');
  assert.equal(openingActive('opening', previous), true);
  play('attack','charge');
  assert.equal(openingActive('opening', previous), false);
});

// Use a legal deal with four guard exchanges and an attack left for round two.
function sessionWithGuards() {
  const local = new LocalSession([{ defense:17 }, { defense:17 }], { seed:77 });
  for (const [index, p] of local.game.players.entries()) {
    const pool = [...p.hand, ...p.deck];
    const first = Array(13).fill('defense');
    if (index === 0) first[8] = 'attack';
    const arranged = first.map(type => pool.splice(pool.findIndex(c => c.type === type), 1)[0]);
    p.hand = arranged.slice(0,10);
    p.deck = arranged.slice(10).concat(pool);
  }
  local.initialGame = structuredClone(local.game);
  return local;
}
function both(local, type, slot = 0) {
  for (const actor of [0,1]) {
    const hand = local.game.players[actor].hand;
    const action = type === 'layout' || type === 'discard'
      ? { type, cardIds: (type === 'layout' ? hand.slice(0,2) : hand.slice(-2)).map(c => c.id) }
      : { type, slot };
    local.record(actor, action);
  }
}
function duel(local) {
  both(local, 'layout');
  both(local, 'reveal');
  both(local, 'play');
}
function roundTwo() {
  const local = sessionWithGuards();
  for (let i = 0; i < 4; i++) duel(local);
  assert.equal(local.game.phase, 'discard');
  assert.match(local.game.lastDuelResult.body, /下次交锋可破阵/);
  both(local, 'discard');
  assert.equal(local.game.round, 2);
  return local;
}

test('an opening carries across discard and survives an action-verified save at every decision', () => {
  let local = roundTwo();
  for (const phase of ['layout','reveal','play']) {
    local = new LocalSession(null, { saved: decodeSave(encodeSave(local)) });
    assert.equal(openingActive(local.view.rulesVersion, local.view.lastDuelResult), true);
    both(local, phase);
  }
  assert.deepEqual(local.game.history.at(-1).hp, [10,9]);
  assert.equal(openingActive(local.view.rulesVersion, local.view.lastDuelResult), false);
  assert.deepEqual(decodeSave(encodeSave(local)).game, local.game);
  const m = combatMetrics(local.view.history, 'opening');
  assert.deepEqual([m.openingDuels,m.openingHits,m.longestDry,m.unchanged], [4,1,4,4]);
});

test('shortcut keeps the unused duplicate private, follows a manual reveal, and never confirms a mixed pair', () => {
  const local = sessionWithGuards();
  both(local,'layout');
  assert.equal(matchingSlot(local.view, 0), 0);
  assert.equal(matchingSlot(local.view, 1), null);
  both(local,'reveal',1);
  assert.equal(matchingSlot(local.view, 0), 1);
  const manual = local.view;
  manual.players[0].playChoice = 0;
  assert.equal(matchingSlot(manual, 0), null);
  local.record(0, { type:'play', slot:matchingSlot(local.view,0) });
  assert.equal(matchingSlot(local.view, 0), null);
  local.record(1, { type:'play', slot:1 });
  assert.deepEqual(playerView(local.game,1).players[0].publicCards, [card('defense')]);
  const mixed = roundTwo();
  both(mixed,'layout');
  assert.equal(matchingSlot(mixed.view,0), null);
  both(mixed,'reveal');
  assert.equal(matchingSlot(mixed.view,0), null);
});

test('public replay preserves opening hits and rejects spurious, incompatible or overcharged hits', () => {
  const local = roundTwo();
  duel(local);
  const replay = replayFromView(local.view);
  const raw = encodeReplay(replay);
  assert.deepEqual(decodeReplay(raw), replay);
  assert.doesNotMatch(raw, /"(hand|token|aiSeed|commands|deck|staged|roomId)"/);
  for (const corrupt of [
    r => { r.rulesVersion = 'persistent'; },
    r => { delete r.history.at(-1).events[0].opening; },
    r => { r.history.at(-1).hp[1] = 10; },
    r => { r.history.at(-1).events[0].amount = 2; },
    r => { r.history.at(-1).events[0].chip = true; },
    r => { r.history.at(-1).cards[1].type = 'absolute'; },
    r => { r.history.at(-2).charge[0] = 3; },
    r => { r.history.at(-2).events.push({ type:'damage', actor:1, target:0, amount:1 }); },
    r => { r.history = r.history.slice(-1); }
  ]) {
    const file = JSON.parse(raw);
    corrupt(file.replay);
    assert.throws(() => decodeReplay(JSON.stringify(file)), /复盘文件/);
  }
});

test('both seats forecast ordinary and charged damage from public information, including lethal openings', () => {
  for (const actor of [0,1]) for (const charge of [0,1,2,3,4]) {
    const own = { hp:1, charge, staged:[card('attack'), card('defense')] };
    const opponent = { hp:1, charge:0, staged:[{ ...card('defense'), revealed:true }, card('back')] };
    const view = { phase:'choose', round:3, duel:4, rulesVersion:'opening', lastDuelResult:quiet,
      players: actor === 0 ? [own, opponent] : [opponent, own] };
    const [attack, guard] = compareRevealed(view,actor).rows;
    assert.equal(attack.players[1].hp, charge < 3 ? 0 : -charge);
    assert.match(attack.text, charge < 3 ? /被破阵 −1/ : /击穿/);
    assert.equal(attack.finish, '我方胜');
    assert.equal(guard.finish, '平局');
    assert.equal(scoreCombat(view,actor,card('attack'),card('defense')), 100);
    assert.equal(scoreCombat(view,1-actor,card('defense'),card('attack')), -100);
    assert.equal(scoreCombat({ ...view, rulesVersion:'persistent' },actor,card('attack'),card('defense')), charge < 3 ? 0 : 100);
    assert.match(openingKeyword('attack', charge), charge < 3 ? /普防 1 点/ : /击穿/);
    assert.match(openingKeyword('defense', charge), charge < 3 ? /普攻 1 点/ : /击穿/);
  }
});

test('novice pressure is conditional on a public opening and preserves legacy random play', () => {
  const local = roundTwo();
  both(local, 'layout');
  both(local, 'reveal');
  const view = local.view;
  const pick = (v, roll) => chooseAction(v, 0, 'easy', () => roll).slot;
  assert.equal(pick(view,.55), 0);
  assert.equal(pick(view,.95), 1);
  assert.equal(pick({ ...view, rulesVersion:'persistent' },.55), 1);
  assert.equal(pick({ ...view, lastDuelResult:null },.55), 1);
  const blank = { ...view, players:[view.players[0],{}] };
  assert.equal(pick(blank,.55), 0);
});

test('quick play records the identical six actions, saves and AI state as manual confirmation', () => {
  for (const difficulty of ['easy','normal','hard']) {
    const quick = new LocalSession([{ defense:14 },{ defense:14 }], { difficulty, seed:49 });
    const manual = new LocalSession(null, { saved:decodeSave(encodeSave(quick)) });
    const cardIds = quick.view.players[0].hand.filter(c => c.type === 'defense').slice(0,2).map(c => c.id);
    manual.dispatch({ type:'layout', cardIds });
    manual.dispatch({ type:'reveal', slot:0 });
    manual.dispatch({ type:'play', slot:0 });
    assert.deepEqual(quick.quickPlay(cardIds), manual.view);
    assert.equal(quick.commands.length,6);
    assert.deepEqual(quick.snapshot(),manual.snapshot());
    assert.deepEqual(decodeSave(encodeSave(quick)).game,manual.game);
  }
});

test('bad quick plays cannot submit mixed pairs, reroll the AI, or skip a pending reveal', () => {
  const local = new LocalSession([{ defense:14 },{ defense:14 }], { seed:49 });
  const { hand } = local.view.players[0];
  const [a,b] = hand.filter(c => c.type === 'defense').map(c => c.id);
  const c = hand.find(c => c.type === 'attack').id;
  const before = structuredClone(local.snapshot());
  for (const bad of [null, [a], [a,a], [a,c], [a,b,c], [a,'missing']]) {
    assert.throws(() => local.quickPlay(bad), /两张同类/);
    assert.deepEqual(local.snapshot(),before);
  }
  local.dispatch({ type:'layout', cardIds:[a,b] });
  const pending = structuredClone(local.snapshot());
  assert.throws(() => local.quickPlay([a,b]), /两张同类/);
  assert.deepEqual(local.snapshot(),pending);
  local.dispose();
  assert.throws(() => local.quickPlay([a,b]), /已经退出/);
});

test('playback compresses defensive results, while keeping the original reflect and pierce clocks', () => {
  function scene(a,b,charge=0,prior=null) {
    const cards = [card(a),card(b)];
    return combatScene({ cards, ...evaluateCombat(players(charge),cards,'opening',prior) });
  }
  assert.equal(scene('defense','defense').playbackMs, 1150);
  assert.equal(scene('attack','defense').playbackMs, 1650);
  assert.equal(scene('charge','defense').playbackMs, 2200);
  const open = scene('attack','defense',2,quiet);
  assert.equal(open.variant,'opening');
  assert.equal(open.playbackMs,2050);
  assert.equal(open.actions[0].kind,'opening');
  for (const s of [scene('attack','reflect'), scene('attack','defense',3,quiet)]) assert.equal(s.playbackMs,s.duration);
  const local = roundTwo();
  duel(local);
  const cue = battleCues(local.game.lastDuelResult)[0];
  assert.deepEqual([cue.kind, cue.player],['opening',1]);
});

test('tempo tracking counts full games, resets streaks and does not count an icon as progress', () => {
  const tracker = createTempoTracker(), local = roundTwo();
  duel(local);
  const history = local.game.history;
  for (const count of [5,2]) {
    for (let i = 0; i < count; i++) {
      tracker.observe({ rulesVersion:'opening', lastDuelResult:history[i-1],
        players:players().map((p, j) => ({...p, staged:[history[i].cards[j],card('defense')]})) }, history[i]);
    }
    const longest = Math.min(4, count);
    assert.deepEqual(tracker.finish(), { longestDry:longest, longestFlat:longest });
  }
  const r = tracker.report(2,7);
  assert.equal(r.openingDuels, 5);
  assert.equal(r.openingHits, 1);
  assert.equal(r.noHitGames, 1);
  assert.equal(r.meanFirstHit, 9);
  assert.equal(r.flat3Rate, .5);
  assert.equal(r.dry4Rate, .5);
  assert.equal(r.meanAnimationSec, (6 * 1150 + 2050) / 2000);
});
