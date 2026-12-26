// Compare rules with paired seeds. Each observation groups both seat assignments.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { RULESETS } from '../src/core/game.js';
import { conserve, pairedChange } from './helpers/paired.js';
import { simulate } from './helpers/simulation.js';

const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const seeds = Number(args.seeds ?? 50), offset = Number(args.offset ?? 10000);
// Preserve the 1.7 → 1.8 experiment even when the live game advances.
const rules = [args.baseline || 'persistent', args.rules || 'opening'];
if (!Number.isInteger(seeds) || seeds < 2 || seeds > 10000 || !Number.isSafeInteger(offset) || offset < 0 ||
    offset + seeds > 0xffffefff || rules.some(r => !Object.hasOwn(RULESETS, r)) || rules[0] === rules[1]) {
  throw Error('Supply two distinct known rules, 2–10000 seeds and a valid seed offset.');
}

// Deliberately predictable opponents to detect a dominant one-button strategy.
// Both stage their two highest priorities, expose a random slot, then play the first.
const priority = order => (view, actor, difficulty, rng) => {
  const own = view.players[actor];
  if (view.phase === 'reveal') return { type: 'reveal', slot: rng() < .5 ? 0 : 1 };
  if (view.phase === 'choose') return { type: 'play', slot: 0 };
  const ranked = own.hand.slice().sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const cards = view.phase === 'discard' ? ranked.slice(-2) : ranked.slice(0, 2);
  return { type: view.phase, cardIds: cards.map(c => c.id) };
};
const rush = priority(['absoluteAttack', 'attack', 'charge', 'reflect', 'absolute', 'defense']);
const turtle = priority(['defense', 'absolute', 'reflect', 'charge', 'attack', 'absoluteAttack']);
const pairs = entries => entries.map(([defenseA, defenseB]) => ({ defenseA, defenseB }));
const presets = [5, 10, 14];
const suites = {
  focus: pairs([[14,14],[14,10],[5,10],[5,14],[10,10],[5,5],[17,17],[17,10],[0,10],[17,14]]),
  styles: presets.flatMap(defenseA => ['aggressive', 'patient', 'trickster'].map(styleB => ({ defenseA, defenseB:10, styleB }))),
  counter: [5,10,14,17].flatMap(defenseA => ['rush','counter','guard'].map(script =>
    ({ defenseA, defenseB:14, script, policyA:conserve(script) }))),
  learning: [
    ...pairs([[14,10],[5,14],[10,10],[17,17]]).map(p => ({ ...p, difficultyA:'normal', difficultyB:'normal' })),
    ...[10,14].flatMap(defense => [['normal','easy'],['hard','normal'],['hard','easy']].map(([difficultyA,difficultyB]) =>
      ({ defenseA:defense, defenseB:defense, difficultyA, difficultyB })))
  ],
  stress: [
    ...['normal', 'easy'].map(d => ({ defenseA:14, defenseB:14, difficultyA:d, difficultyB:d })),
    ...['aggressive','patient'].map(styleB => ({ defenseA:14, defenseB:14, difficultyA:'normal', difficultyB:'normal', styleB })),
    ...presets.flatMap(defenseA => [
      { defenseA, defenseB:14, script:'rush', policyA:rush }, { defenseA, defenseB:14, script:'turtle', policyA:turtle }
    ]),
    ...['aggressive', 'patient', 'trickster'].map(styleB => ({ defenseA:14, defenseB:14, styleB }))
  ],
  sweep: pairs(Array.from({length:18}, (_, n) => [n, 10])),
  guard: pairs(Array.from({length:18}, (_, n) => [n, 14]))
};
const suite = args.suite || 'focus';
if (!Object.hasOwn(suites, suite)) throw Error('Unknown tempo suite.');
const report = { suite, rules, seeds, offset, games:0, rows:[] };
if (args.resume === 'yes' && args.output && existsSync(args.output)) {
  const prior = JSON.parse(readFileSync(args.output, 'utf8'));
  if (prior.suite !== suite || JSON.stringify(prior.rules) !== JSON.stringify(rules) || prior.seeds !== seeds ||
      prior.offset !== offset || prior.rows.some((r, i) => JSON.stringify(r.matchup) !== JSON.stringify(suites[suite][i]) ||
        r.before.games !== seeds * 2 || r.after.games !== seeds * 2)) throw Error('Cannot resume a different experiment.');
  report.rows.push(...prior.rows);
  report.games = prior.rows.length * seeds * 4;
}
const pct = x => (x * 100).toFixed(1);
if (args.output) mkdirSync(dirname(args.output), {recursive:true});
for (const job of suites[suite].slice(report.rows.length)) {
  const samples = [[], []];
  const [before, after] = rules.map((rulesVersion, i) => {
    const stats = simulate({ ...job, rulesVersion, seeds, offset, tempo:true, onPair:r => samples[i].push(r) });
    // CPU load should never affect a saved comparison.
    delete stats.decisionP99Ms;
    delete stats.decisionMaxMs;
    return stats;
  });
  const changes = Object.fromEntries(['score','drawRate','unchanged','noDamage','dry4Rate','flat3Rate'].map(
    key => [key, pairedChange(...samples, key)]));
  report.rows.push({ matchup:job, before, after, changes });
  report.games += before.games + after.games;
  console.log(JSON.stringify(job), 'score', pct(before.score), '->', pct(after.score),
    'unchanged', pct(before.unchangedRate), '->', pct(after.unchangedRate),
    'streak 3+', pct(before.tempo.flat3Rate), '->', pct(after.tempo.flat3Rate));
  if (args.output) {
    // A crash during a long run must leave the previous complete checkpoint readable.
    const tmp = args.output + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n');
    renameSync(tmp, args.output);
  }
}
console.log(report.games + ' games, ' + report.rows.length + ' paired matchups');
