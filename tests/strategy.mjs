import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { experiments, comparePair } from './helpers/strategy.js';

const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const suite = args.suite || 'focus';
if (!Object.hasOwn(experiments, suite)) throw Error('Unknown strategy suite.');
const setup = experiments[suite], seeds = Number(args.seeds ?? (args.full === 'yes' ? setup.seeds : 40));
if (!Number.isInteger(seeds) || seeds < 2 || seeds > 10000) throw Error('Expected 2–10000 seeds.');
const report = { suite, seeds, games:0, rows:[] };
const output = args.output;
if (output) mkdirSync(dirname(output), {recursive:true});
if (output && args.resume === 'yes' && existsSync(output)) {
  const saved = JSON.parse(readFileSync(output,'utf8'));
  if (saved.suite !== suite || saved.seeds !== seeds || saved.rows.some((r,i) =>
    r.offset !== setup.start + 10000 * i || JSON.stringify(r.matchup) !== JSON.stringify(setup.jobs[i]) ||
    r.before.games !== 2 * seeds || r.after.games !== 2 * seeds)) throw Error('Experiment parameters differ.');
  report.rows.push(...saved.rows);
  report.games = report.rows.length * seeds * 4;
}
const percent = n => (100*n).toFixed(2) + '%';
for (let i = report.rows.length; i < setup.jobs.length; i++) {
  const row = comparePair(suite, i, seeds);
  const { matchup, before, after } = row;
  report.rows.push(row);
  report.games += before.games + after.games;
  console.log(suite, i + 1, JSON.stringify(matchup), 'score', percent(before.score), '->', percent(after.score),
    '4+ dry', percent(before.tempo.dry4Rate), '->', percent(after.tempo.dry4Rate));
  if (output) {
    const temp = output + '.' + process.pid + '.tmp';
    writeFileSync(temp, JSON.stringify(report, null, 2) + '\n');
    renameSync(temp, output);
  }
}
console.log(report.games + ' games, ' + report.rows.length + ' paired matchups');
