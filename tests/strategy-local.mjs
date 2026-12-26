// Fixed player seat, real single-player dispatch. Unlike strategy.mjs, the AI
// continues the shuffle RNG, just as in the desktop and browser entry points.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRng, isAttack } from '../src/core/game.js';
import { chooseAction } from '../src/ai/policy.js';
import { LocalSession } from '../src/session/local.js';
import { encodeReplay, decodeReplay, replayFromView } from '../src/storage/replays.js';
import { encodeSave, decodeSave } from '../src/storage/save.js';
import { combatMetrics, beforeDuel } from '../src/core/metrics.js';
import { seedStreams } from './helpers/strategy.js';
import { pairedChange } from './helpers/paired.js';

const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const seeds = Number(args.seeds || 500);
assert.ok(Number.isInteger(seeds) && seeds >= 2 && seeds <= 10000);
const folder = resolve(args.output || 'output/strategy-local');
mkdirSync(folder, { recursive:true });
const baseline = args.baseline ? await import(pathToFileURL(resolve(args.baseline,'src/session/local.js'))) : null;
const cases = [[10,9], [5,9], [14,9], [14,14], [5,10,'hard'], [14,14,'hard'], [17,17,'hard'], [0,10,'hard']];
const rows = [], examples = [];
function start(configs, difficulty, seed, old) {
  if (old && baseline) return new baseline.LocalSession(configs, { difficulty, seed });
  const game = new LocalSession(configs, { difficulty, seed });
  if (!old) return game;
  // The deck recipe and initial HP did not change. A 1.8 opening snapshot
  // selects its original policy through the same path as a restored save.
  const saved = game.snapshot();
  saved.initialGame.rulesVersion = saved.game.rulesVersion = 'opening';
  return new LocalSession(null, { saved });
}
function keepExample(name, session, index, exchange) {
  if (examples.some(e => e.name === name)) return;
  const { difficulty, style:aiStyle } = session;
  const raw = encodeReplay(replayFromView(session.view, { difficulty, aiStyle }));
  assert.deepEqual(decodeReplay(raw).outcome, session.game.outcome);
  assert.ok(!/"(hand|deck|commands|aiSeed|token|staged|playChoice|discard|initialGame)":/.test(raw));
  writeFileSync(join(folder, name + '.json'), raw + '\n');
  examples.push({ name, index, exchange });
}
function run(job, index, old) {
  const [a,b,difficulty='normal'] = job;
  const [seed, actorSeed] = seedStreams(index);
  const session = start([{defense:a},{defense:b}], difficulty, seed, old);
  const rng = createRng(actorSeed);
  assert.equal(session.game.rulesVersion, old ? 'opening' : 'poise');
  let view = session.view, actions = 0;
  while (view.phase !== 'gameover') {
    assert.ok(++actions <= 38);
    view = session.dispatch(chooseAction(view, 0, difficulty, rng));
  }
  // Check a full command replay periodically, using the shipped reader also
  // for the controls produced by an actual previous build.
  if (index % 50 === 1) assert.deepEqual(decodeSave(encodeSave(session)).game, session.game);
  const { history, outcome, rulesVersion } = view;
  const m = combatMetrics(history, rulesVersion);
  let flat = 0, longest = 0;
  history.forEach((h, i) => {
    const prev = beforeDuel(history, i, rulesVersion);
    const same = h.hp.every((hp,j) => hp === prev.hp[j] && prev.charge[j] === h.charge[j]);
    flat = same ? flat + 1 : 0;
    longest = Math.max(flat, longest);
    if (old) return;
    const next = history[i+1];
    const gain = h.events.some(e => e.poise && e.actor === 0);
    if (a===5 && b===9 && gain && next && next.events.some(e=>e.type==='damage' && e.actor===0 && e.amount>=2)) {
      keepExample('poise-counter', session, index, i+1);
    }
    if (a===14 && b===14 && difficulty==='hard' && h.events.some(e => e.opening && e.actor===0) &&
        outcome.winnerIndex===0 && outcome.finalHp[0] - outcome.finalHp[1] === 1) {
      keepExample('guard-opening', session, index, i+1);
    }
    if (a===10 && b===9 && prev.charge[0] >= 2 && isAttack(h.cards[0]) && h.events.some(e=>e.type==='reflect' && e.target===0)) {
      keepExample('charged-reflection', session, index, i+1);
    }
  });
  const winner = outcome.winnerIndex;
  return { score:winner === null ? 0.5 : winner === 0 ? 1 : 0, drawRate:Number(winner===null), dry4Rate:Number(m.longestDry>=4),
    flat3Rate:Number(longest>=3), poise:m.poiseGains, duels:history.length };
}
for (const [i,job] of cases.entries()) {
  const offset = 40000000 + i*10000;
  const sides = [true,false].map(old=>Array.from({length:seeds},(_,n)=>run(job,offset+n+1,old)));
  const mean = (side,key)=>side.reduce((n,r)=>n+r[key],0)/seeds;
  const metrics = Object.fromEntries(Object.keys(sides[0][0]).map(key=>[key,{
    before:mean(sides[0],key), after:mean(sides[1],key), ...pairedChange(...sides,key)
  }]));
  rows.push({ defenseA:job[0], defenseB:job[1], difficulty:job[2]||'normal', offset, metrics });
  console.log(job.join('/'), ...['score','drawRate','dry4Rate','flat3Rate'].map(k =>
    [metrics[k].before, metrics[k].after].map(n=>(100*n).toFixed(1)).join('->')));
}
const output = { seeds, games:seeds*2*rows.length, examples, rows };
writeFileSync(join(folder,'session.json'), JSON.stringify(output,null,2)+'\n');
console.log(output.games + ' single-player games, ' + examples.length + ' public examples');
