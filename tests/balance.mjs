import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_RULESET, RULESETS } from '../src/core/game.js';
import { simulate } from './helpers/simulation.js';
const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const seeds = Number(args.seeds || 100);
if (!Number.isInteger(seeds) || seeds < 2 || seeds > 10000) throw new Error('--seeds must be 2..10000');
const rules = args.rules === 'all' ? Object.keys(RULESETS) : [args.rules || DEFAULT_RULESET];
if (rules.some(rule => !Object.hasOwn(RULESETS, rule))) throw new Error('Unknown ruleset');
const pairs = [[5,5],[10,10],[14,14],[5,10],[14,10],[5,14],[17,10]];
const results = [];
for (const rulesVersion of rules) {
  const jobs = pairs.map(([defenseA,defenseB]) => ({defenseA,defenseB}));
  jobs.push({difficultyB:'easy'}, {difficultyA:'normal',difficultyB:'easy'}, {difficultyB:'normal'});
  if (args.suite === 'league') for (const defenseA of [5,10,14]) for (const styleB of ['aggressive','patient','trickster']) jobs.push({defenseA,defenseB:10,styleB});
  if (args.suite === 'sweep') for (let defenseA=0;defenseA<=17;defenseA++) jobs.push({defenseA,defenseB:10});
  for (const job of jobs) {
    const r=simulate({...job,rulesVersion,seeds}); results.push(r);
    console.log(JSON.stringify({rulesVersion,pair:[r.defenseA,r.defenseB],policy:[r.difficultyA,r.difficultyB],style:r.styleB,w:r.wins,d:r.draws,l:r.losses,score:r.score,unchanged:r.unchangedRate,at3:r.charged3AttackRate}));
  }
}
const report={method:`${seeds} deterministic seeds per row, both seats, role-stable AI RNG. Score counts draws as half a win. Approximate 95% intervals cluster both seats by seed. AI simulations only; not human win rates or optimal play.`,results};
if(args.output) { fs.mkdirSync(path.dirname(args.output),{recursive:true}); fs.writeFileSync(args.output,JSON.stringify(report,null,2)); }
console.log(JSON.stringify({games:results.reduce((n,r)=>n+r.games,0),rows:results.length,report:args.output||null}));
