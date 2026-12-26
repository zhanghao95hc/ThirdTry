import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_TYPES, DEFAULT_RULESET, createGame, createRng, evaluateCombat, getOutcome,
  openingActive, applyAction, playerView, unseenCounts } from '../src/core/game.js';
import { startPractice, playPractice } from '../src/core/practice.js';
import { combatMetrics } from '../src/core/metrics.js';
import { compareAlternatives, startingOdds, publicTrail, reserveHint } from '../src/ui/briefing.js';
import { combatScene } from '../src/ui/combat-scene.js';
import { battleCues } from '../src/ui/presentation.js';
import { REPLAY_LESSONS, replayLabel } from '../src/ui/replay-lessons.js';
import { chooseAction } from '../src/ai/policy.js';
import { encodeSave, decodeSave, inspectSaves, PREVIOUS_AUTO_KEY, PREVIOUS_SAVE_KEY,
  AUTO_SAVE_KEY, SAVE_KEY } from '../src/storage/save.js';
import { createReplayLibrary, encodeReplay, decodeReplay, replayFromView,
  REPLAY_KEY, PREVIOUS_REPLAY_KEY } from '../src/storage/replays.js';
import { comparePair, seedStreams, experiments } from './helpers/strategy.js';

const card = type => ({ type });
const players = (x, y) => [{ hp:10, charge:x }, { hp:10, charge:y }];
const types = Object.keys(CARD_TYPES);

test('1.9 changes only the two zero-charge attack vs charge orientations, with or without an opening', () => {
  assert.equal(DEFAULT_RULESET, 'poise');
  for (const previous of [null, { events:[] }, { events:[{ type:'reflect' }] }]) {
    let changes = 0;
    for (const a of types) for (const b of types) for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) {
      const pair = [card(a), card(b)], before = players(x,y);
      const old = evaluateCombat(before, pair, 'opening', previous);
      const next = evaluateCombat(before, pair, 'poise', previous);
      const target = [a,b].indexOf('charge');
      if (x || y || target < 0 || pair[1-target].type !== 'attack') {
        assert.deepEqual(next, old);
        continue;
      }
      changes++;
      assert.deepEqual(old.players[target], { hp:9, charge:0 });
      assert.deepEqual(next.players[target], { hp:9, charge:1 });
      assert.deepEqual(next.events, [{ type:'damage', actor:1-target, target, amount:1 },
        { type:'charge', actor:target, amount:1, poise:true }]);
      assert.ok(!openingActive('poise', next));
      const combat = { ...next, cards:pair };
      assert.equal(combatScene(combat).variant,'poise');
      assert.ok(battleCues(combat).every(c => c.player === target));
      assert.match(battleCues(combat)[1].text,/起势/);
      assert.deepEqual(before, players(0,0));
    }
    assert.equal(changes, 2);
  }
});

test('charge payments do not dodge lethal attacks and only one practice line wins', () => {
  const result = evaluateCombat([{hp:1,charge:0},{hp:1,charge:0}],[card('charge'),card('attack')]);
  assert.equal(getOutcome(result).winnerIndex,1);
  for (const first of ['defense','charge']) for (const second of ['defense','attack']) {
    const s = playPractice(playPractice(startPractice('poise'), first), second);
    assert.equal(s.success, first === 'charge' && second === 'attack');
  }
});

function publicChoice(actor, version = 'poise') {
  const own = { hp:1, charge:0, hand:[card('defense'),card('attack')], staged:[{ type:'attack', revealed:true }, card('charge')] };
  const other = { hp:3, charge:0, config:{ defense:17 }, publicCards:[card('reflect'), card('reflect'), card('absolute')],
    staged:[{ revealed:false }, { type:'absoluteAttack', revealed:true }] };
  for (const prop of ['hand','deck','discard','playChoice']) {
    Object.defineProperty(other, prop, { get() { throw Error('private zone: '+prop); } });
  }
  Object.defineProperty(other.staged[0], 'type', { get() { throw Error('private slot'); } });
  return { phase:'choose', history:[], round:1, duel:2, rulesVersion:version,
    lastDuelResult:{ events:[] }, players:actor ? [other,own] : [own,other] };
}

test('forecast and adaptive policy cannot read hidden types, choices, hands, discards or decks', () => {
  for (const actor of [0,1]) {
    const view = publicChoice(actor), other = view.players[1-actor];
    const options = compareAlternatives(view,actor);
    assert.deepEqual(unseenCounts(other), { attack:9, absoluteAttack:0, absolute:0, reflect:0, defense:17, charge:0 });
    assert.deepEqual(options.filter(o => o.rows.length).map(o => o.type), ['attack','absoluteAttack','defense']);
    assert.equal(options.find(o => o.shown).unseen, 0);
    assert.match(options[1].rows[1].text,/打断/);
    assert.match(options[0].rows[1].text,/起势/);
    assert.equal(options[0].rows[1].finish, '对手胜');
    assert.match(options[2].rows[0].text,/破阵/);
    assert.ok(options[2].rows[1].opening);
    assert.ok(!compareAlternatives({ ...view, phase:'reveal' },actor));
    assert.doesNotMatch(compareAlternatives(publicChoice(actor,'opening'),actor)[0].rows[1].text,/起势/);
    for (const difficulty of ['easy','normal','hard']) {
      assert.equal(chooseAction(view, actor, difficulty, createRng(66)).type,'play');
    }
  }
});

test('public alternative predictions match both orientations, all rules, final HP and charge', () => {
  for (const version of ['classic','chip','persistent','opening','poise']) for (const actor of [0,1]) {
    const view = publicChoice(actor,version), other = view.players[1-actor], own = view.players[actor];
    other.config = {defense:10}; other.publicCards = [];
    view.round = 3; view.duel = 4;
    for (const q of [0,1,2,3,5]) {
      own.charge = q;
      for (const option of compareAlternatives(view,actor)) for (const row of option.rows) {
        const resolved = evaluateCombat([own,other],[card(row.type),card(option.type)],version,view.lastDuelResult);
        assert.deepEqual(row.players, resolved.players);
        assert.deepEqual(row.outcome, getOutcome({ ...view, ...resolved }));
        assert.ok(!row.opening);
      }
    }
  }
});

test('deck builder odds use ten distinct draws, including absolute guard and both reflections', () => {
  // Independent forward distribution for the first ten cards.
  const two = n => {
    let none = 1, one = 0;
    for (let i=0; i<10; i++) {
      one = (one * (31 - n - i) + none * n) / (30 - i);
      none = none * (30 - n - i) / (30 - i);
    }
    const percentage = (1 - none - one) * 100;
    return n <= 1 ? '0%' : percentage > 99.95 ? '>99.9%' : percentage.toFixed(1)+'%';
  };
  for (let defense=0; defense<=17; defense++) {
    assert.deepEqual(startingOdds({defense}), { guard:two(defense+3), charge:two(17-defense) });
  }
});

test('reserve hints count only the local draft and stop at the last duel of a round', () => {
  const own = { hand:[card('charge')], staged:[card('attack'),card('absoluteAttack')] };
  const view = { players:[{},own], phase:'layout',duel:2 };
  assert.match(reserveHint(view,1,[],false),/没有进攻牌/);
  own.hand.push({type:'attack',id:'a'});
  assert.match(reserveHint(view,1,[],false),/还剩 1 张/);
  assert.equal(reserveHint({...view,duel:4},1,[],false),'');
  own.staged[1] = null;
  assert.equal(reserveHint(view,1,[],false),'');
  view.phase = 'discard';
  assert.match(reserveHint(view,1,['a','b'],false),/下回合/);
  assert.equal(reserveHint(view,1,['b','c'],false),'');
  own.submitted = true;
  assert.equal(reserveHint(view,1,['a','b'],false),'');
});

test('recent reads project the last five opposing public card types without inferring physical slots', () => {
  const history = types.map((type,i) => ({
    cards:[card('charge'),card(type)], revealedCards: i===5 ? undefined : [card('attack'),card('defense')]
  }));
  assert.deepEqual(publicTrail(history,0).map(t=>t.played),types.slice(1));
  assert.equal(publicTrail(history,0).at(-1).shown,undefined);
  assert.deepEqual(publicTrail(history,1)[0],{shown:'attack',played:'charge'});
});

function example(rulesVersion) {
  const initialGame = createGame(undefined,{rulesVersion,rng:createRng(6)});
  let game = initialGame;
  const commands = [];
  function act(actor, action) {
    commands.push({actor,action});
    game = applyAction(game,actor,action);
  }
  for (const actor of [0,1]) {
    const p = game.players[actor], type = actor ? 'attack' : 'charge';
    const chosen = p.hand.find(c => c.type === type);
    act(actor, { type:'layout',cardIds:[chosen.id,p.hand.find(c=>c!==chosen).id] });
  }
  for (const type of ['reveal','play']) for (const actor of [0,1]) act(actor,{type,slot:0});
  const session = { snapshot:() => ({ initialGame, game, commands, aiSeed:32, difficulty:'hard', style:'balanced' }) };
  return { view:playerView(game,0), save:encodeSave(session) };
}

test('saves and public replays retain poise, reject changed gains, tags and version confusion', () => {
  for (const version of ['poise','opening']) {
    const { save,view } = example(version);
    assert.equal(decodeSave(save).game.players[0].charge, Number(version==='poise'));
    const raw = encodeReplay(replayFromView(view)), { history } = decodeReplay(raw);
    assert.equal(combatMetrics(history,version).poiseGains, Number(version==='poise'));
    for (const edit of [
      h => h.charge[0] = 2, h => h.hp[0] = 10, h => h.events[0].poise = true,
      h => { if (h.events[1].poise) delete h.events[1].poise; else h.events[1].poise = true; }
    ]) {
      const replay = JSON.parse(raw);
      edit(replay.replay.history[0]);
      assert.throws(() => decodeReplay(JSON.stringify(replay)));
    }
    const wrong = JSON.parse(save);
    wrong.game.rulesVersion = version === 'opening' ? 'poise' : 'opening';
    assert.throws(() => decodeSave(JSON.stringify(wrong)));
  }
});

test('legacy saves and archives remain read-only alongside separate 1.9 slots', () => {
  const old = example('opening'), current = example('poise');
  const history = JSON.stringify({version:1, entries:[replayFromView(old.view)]});
  const data = new Map([[PREVIOUS_AUTO_KEY, old.save],[PREVIOUS_SAVE_KEY, old.save],[PREVIOUS_REPLAY_KEY,history]]);
  const getItem = k=>data.get(k) ?? null;
  const storage = { getItem, setItem:(k,v)=>data.set(k,v) };
  assert.equal(inspectSaves(getItem).resume.key, PREVIOUS_AUTO_KEY);
  data.set(AUTO_SAVE_KEY,current.save); data.set(SAVE_KEY,current.save);
  const { previous, resume } = inspectSaves(getItem);
  assert.equal(resume.key, AUTO_SAVE_KEY);
  assert.ok(previous.every(s=>s.rulesVersion==='opening'));
  const archive = createReplayLibrary(storage);
  archive.capture(current.view);
  assert.equal(JSON.parse(data.get(REPLAY_KEY)).entries.length,1);
  assert.deepEqual(archive.entries.map(r=>r.id),[current.view.gameId,old.view.gameId]);
  assert.equal(getItem(PREVIOUS_REPLAY_KEY),history);
  assert.equal(getItem(PREVIOUS_SAVE_KEY),old.save);
  assert.equal(getItem(PREVIOUS_AUTO_KEY),old.save);
  data.set(PREVIOUS_REPLAY_KEY,'{bad');
  const restored = createReplayLibrary(storage);
  assert.match(restored.warning,/旧版/);
  restored.capture({ ...current.view,gameId:'another' });
  assert.equal(JSON.parse(data.get(REPLAY_KEY)).entries.length,2);
  assert.equal(getItem(PREVIOUS_REPLAY_KEY),'{bad');
});

test('public lessons start one step before the tactic and remain distinct when imported at the same time', () => {
  const labels = new Set();
  for (const { key, replay, start } of REPLAY_LESSONS) {
    const record = decodeReplay(encodeReplay(replay));
    const before = record.history[start], after = record.history[start + 1];
    assert.equal(record.rulesVersion, 'poise');
    assert.ok(before && after);
    labels.add(replayLabel({ ...record, mode:'imported', updatedAt:'2026-12-26T00:00:00Z' }));
    if (key === 'lesson:guard') {
      assert.deepEqual(before.hp, [5,5]);
      assert.deepEqual(after.revealedCards.map(c => c.type), ['defense','defense']);
      assert.ok(after.events.some(e => e.opening));
      assert.deepEqual(after.hp, [5,4]);
    } else if (key === 'lesson:poise') {
      assert.ok(before.events.some(e => e.poise));
      assert.deepEqual(before.charge, [1,0]);
      assert.deepEqual(after.hp, [3,2]);
    } else {
      assert.equal(key, 'lesson:reflect');
      assert.equal(before.charge[0], 2);
      assert.equal(after.revealedCards[1].type, 'charge');
      assert.ok(after.events.some(e => e.type === 'reflect' && e.amount === 2));
    }
  }
  assert.equal(labels.size, 3);
});

test('all strategy validation rows have independent starting states and reproduce their paired results', () => {
  const used = new Set();
  for (const {start,jobs,seeds} of Object.values(experiments)) for (const i of jobs.keys()) {
    for (let n=1; n<=seeds; n++) for (const v of seedStreams(start+10000*i+n)) {
      assert.ok(!used.has(v));
      used.add(v);
    }
  }
  for (const suite of ['focus','duel','rule','scripts']) {
    const a = comparePair(suite,0,2);
    assert.deepEqual(a, comparePair(suite,0,2));
    for (const m of [a.before,a.after]) {
      assert.equal(m.games,4);
      assert.equal(m.sides[0].attacks+m.sides[1].attacks, m.attacks);
    }
  }
});
