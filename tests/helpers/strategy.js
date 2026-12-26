import { chooseAction } from '../../src/ai/policy.js';
import { isAttack } from '../../src/core/game.js';
import { conserve, pairedChange } from './paired.js';
import { simulate } from './simulation.js';

// An integer permutation spreads adjacent indices before the game's LCG.
// Separate lanes for shuffle, A and B cannot share a starting state. The
// same three starts are reused only for the seat swap and its paired control.
export function seedStreams(index) {
  if (!Number.isInteger(index) || index < 0 || index >= 2 ** 30) throw Error('Invalid experiment index');
  return [0, 1, 2].map(lane => {
    let x = index * 4 + lane;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return (x ^ (x >>> 16)) >>> 0;
  });
}

const pairs = list => list.map(([defenseA, defenseB]) => ({ defenseA, defenseB }));
const range = defenseB => Array.from({ length: 18 }, (_, defenseA) => ({ defenseA, defenseB }));
const presets = [5, 10, 14];
const core = pairs([[5,10],[5,14],[14,10],[0,10],[17,10],[5,5],[10,10],[14,14],[17,17],[0,0],[0,17],[17,14]]);
// The offset for every suite is fixed, even if other suites are reordered.
export const experiments = {
  focus: { start: 19000000, seeds: 1500, jobs: core },
  sweep: { start: 20000000, seeds: 400, jobs: range(10) },
  guard: { start: 21000000, seeds: 400, jobs: range(14) },
  styles: { start: 22000000, seeds: 600, jobs: presets.flatMap(defenseA =>
    ['aggressive','patient','trickster'].map(styleB => ({ defenseA, defenseB: 10, styleB }))) },
  levels: { start: 23000000, seeds: 600, jobs: [
    ...core.slice(0,9).map(job => ({ ...job, difficultyA:'normal', difficultyB:'normal' })),
    ...presets.flatMap(n => [['hard','normal'],['normal','easy']].map(([difficultyA, difficultyB]) =>
      ({ defenseA:n, defenseB:n, difficultyA, difficultyB }))),
    { defenseA:14, defenseB:14, difficultyA:'easy', difficultyB:'easy' }
  ] },
  scripts: { start: 24000000, seeds: 500, jobs: [0,5,10,14,17].flatMap(defenseA =>
    [['rush',5],['build',0],['counter',14],['guard',17]].map(([script, defenseB]) => ({ defenseA, defenseB, script }))) },
  // Rule effect with 1.8 decisions on both sides. Duel measures direct AI
  // strength: A alone switches policy, with 1.9 combat in both arms.
  rule: { start: 25000000, seeds: 800, jobs: core.slice(0,9) },
  duel: { start: 26000000, seeds: 1000, jobs: [0,5,10,14,17].map(n => ({ defenseA:n, defenseB:n })) }
};

function sideStats() {
  return { attempts:0, gains:0, poise:0, attacks:0, powered:0, at3:0, attackBurns:0,
    pairedAttacks:0, sameType:0, reflects:0, returned:0, absoluteAttacks:0, absoluteGuards:0 };
}

function evaluate(job, suite, after, offset, seeds, samples) {
  const rulesVersion = after || suite === 'duel' ? 'poise' : 'opening';
  const versionA = after && suite !== 'rule' ? 'poise' : 'opening';
  const versionB = suite === 'duel' ? 'opening' : versionA;
  const policy = policyVersion => (view, actor, difficulty, rng, options) =>
    chooseAction(view, actor, difficulty, rng, { ...options, policyVersion });
  const sides = [sideStats(), sideStats()];
  let gapChanges = 0;
  const stats = simulate({
    ...job, rulesVersion, seeds, offset, tempo:true, seedStreams,
    policyA:policy(versionA), policyB:job.script ? conserve(job.script) : policy(versionB),
    onDuel(before, h, seat) {
      gapChanges += before.players[0].hp - before.players[1].hp !== h.hp[0] - h.hp[1];
      for (const i of [0,1]) {
        const side = sides[i === seat ? 0 : 1], p = before.players[i], card = h.cards[i];
        side.attempts += card.type === 'charge';
        side.gains += h.events.some(e => e.actor === i && e.type === 'charge');
        side.poise += h.events.some(e => e.actor === i && e.poise);
        side.attacks += isAttack(card);
        side.powered += isAttack(card) && p.charge >= 1;
        side.at3 += isAttack(card) && p.charge >= 3;
        side.attackBurns += p.staged.filter(isAttack).length - Number(isAttack(card));
        side.pairedAttacks += p.staged.every(isAttack);
        side.sameType += p.staged[0].type === p.staged[1].type;
        side.reflects += card.type === 'reflect';
        side.returned += h.events.some(e => e.actor === i && e.type === 'reflect');
        side.absoluteAttacks += card.type === 'absoluteAttack';
        side.absoluteGuards += card.type === 'absolute';
      }
    },
    onPair(pair) { samples.push({ ...pair, gapChanges }); gapChanges = 0; }
  });
  delete stats.decisionP99Ms;
  delete stats.decisionMaxMs;
  return { ...stats, policies:[versionA, job.script || versionB], sides };
}

export function comparePair(suite, index, seeds) {
  const { start, jobs } = experiments[suite];
  const matchup = jobs[index], offset = start + index * 10000;
  const old = [], next = [];
  const before = evaluate(matchup, suite, false, offset, seeds, old);
  const after = evaluate(matchup, suite, true, offset, seeds, next);
  const changes = Object.fromEntries(['score','drawRate','unchanged','noDamage','dry4Rate','flat3Rate','gapChanges'].map(
    key => [key, pairedChange(old, next, key)]));
  return { matchup, offset, before, after, changes };
}
