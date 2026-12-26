// Validate the archived experiments before embedding a compact offline copy.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { experiments } from './helpers/strategy.js';
import { decodeReplay } from '../src/storage/replays.js';
import { getOutcome } from '../src/core/game.js';

const dir = new URL('../docs/1.9.0/', import.meta.url);
const read = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const sum = xs => xs.reduce((n, x) => n + x, 0);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, 'Inconsistent numbers: ' + x + ' vs ' + y);
const fixed = x => Number(x.toFixed(8));
const expected = { focus:12, sweep:18, guard:18, styles:9, levels:16, scripts:20, rule:9, duel:5 };
const data = {};
let games = 0, matchups = 0;

function checkStats(stats, matchup, n, rules, policies) {
  const { games, duels, tempo:t, sides } = stats;
  assert.equal(games, n);
  assert.equal(stats.rulesVersion, rules);
  assert.deepEqual(stats.policies, policies);
  for (const k of ['defenseA','defenseB','difficultyA','difficultyB','styleA','styleB']) {
    assert.equal(stats[k], matchup[k] ?? (k.startsWith('style') ? 'balanced' : 'hard'));
  }
  assert.equal(stats.wins + stats.draws + stats.losses, games);
  assert.ok(duels >= games && duels <= games * 12 && stats.ko <= games);
  assert.ok(stats.unchanged <= stats.noDamage && stats.noDamage <= duels);
  assert.equal(t.standoffs + t.blockedWithoutCharge, stats.unchanged);
  assert.equal(sum(Object.values(t.unchangedPairs)), stats.unchanged);
  assert.ok(t.openingHits + t.openingNoDamage <= t.openingDuels && t.openingDuels <= duels);
  assert.ok(t.gapChanges + stats.noDamage <= duels);
  for (const h of [t.dryStreaks, t.flatStreaks, t.firstHits]) {
    assert.equal(h.length, 13);
    assert.ok(h.every(x => Number.isInteger(x) && x >= 0));
    assert.equal(sum(h), games);
  }
  assert.equal(t.noHitGames, t.firstHits[0]);
  assert.equal(t.longDryGames, sum(t.dryStreaks.slice(4)));
  assert.equal(t.longFlatGames, sum(t.flatStreaks.slice(3)));
  near(t.dry4Rate, t.longDryGames / games);
  near(t.flat3Rate, t.longFlatGames / games);
  near(stats.noDamageRate, stats.noDamage / duels);
  near(stats.unchangedRate, stats.unchanged / duels);
  near(t.gapChangeRate, t.gapChanges / duels);
  near(stats.score, (stats.wins + stats.draws / 2) / games);
  assert.ok(stats.scoreInterval[0] <= stats.score && stats.score <= stats.scoreInterval[1]);
  near(stats.charged3AttackRate, stats.at3 / (stats.attacks || 1));
  near(stats.rareBurnRate, stats.rareBurned / (stats.rareBurned + stats.rarePlayed || 1));
  near(stats.meanDuels, duels / games);
  near(t.meanDamage, t.damage / games);
  assert.equal(sides.length, 2);
  const total = k => sum(sides.map(s => s[k]));
  assert.equal(total('attacks'), stats.attacks);
  assert.equal(total('at3'), stats.at3);
  assert.equal(total('sameType'), t.sameTypeSeats);
  assert.equal(total('reflects') + total('absoluteAttacks') + total('absoluteGuards'), stats.rarePlayed);
  for (const [i, s] of sides.entries()) {
    assert.ok(Object.values(s).every(x => Number.isInteger(x) && x >= 0 && x <= duels));
    assert.ok(s.poise <= s.gains && s.gains <= s.attempts && s.attempts + s.attacks <= duels);
    assert.ok(s.at3 <= s.powered && s.powered <= s.attacks && s.pairedAttacks <= s.attackBurns);
    assert.ok(s.returned <= s.reflects && s.attacks + s.attackBurns <= games * 10);
    if (rules === 'opening') assert.equal(s.poise, 0);
    if (stats[i ? 'defenseB' : 'defenseA'] === 17) assert.equal(s.attempts + s.powered, 0);
  }
  const metrics = {
    score: stats.score, drawRate: stats.draws / games, dry4Rate: t.dry4Rate, flat3Rate: t.flat3Rate,
    gapChanges: t.gapChangeRate, unchanged: stats.unchangedRate, noDamage: stats.noDamageRate,
    ko: stats.ko / games, burn: stats.rareBurnRate, heavy: stats.charged3AttackRate, forced: t.forcedGuards / (2 * duels),
    poise: sides[0].poise / games, powered: sides[0].powered / games, double: sides[0].pairedAttacks / games
  };
  return { games, duels, metrics, wins:stats.wins, draws:stats.draws, losses:stats.losses, sides,
    score95:stats.scoreInterval, dry:t.longDryGames, flat:t.longFlatGames, damage:t.damage, openings:t.openingDuels, hits:t.openingHits };
}

assert.deepEqual(Object.keys(experiments), Object.keys(expected));
for (const [suite, { jobs, seeds, start }] of Object.entries(experiments)) {
  const report = JSON.parse(read(new URL(suite + '.json', dir)));
  assert.equal(report.suite, suite);
  assert.equal(report.seeds, seeds);
  assert.equal(report.rows.length, expected[suite]);
  assert.equal(jobs.length, expected[suite]);
  assert.equal(report.games, jobs.length * seeds * 4);
  games += report.games;
  matchups += jobs.length;
  data[suite] = report.rows.map(({ matchup, offset, before, after, changes }, i) => {
    assert.deepEqual(matchup, jobs[i]);
    assert.equal(offset, start + 10000 * i);
    const a = checkStats(before, matchup, seeds * 2, suite === 'duel' ? 'poise' : 'opening',
      ['opening', matchup.script || 'opening']);
    const b = checkStats(after, matchup, seeds * 2, 'poise',
      [suite === 'rule' ? 'opening' : 'poise', matchup.script || (['rule','duel'].includes(suite) ? 'opening' : 'poise')]);
    const intervals = {};
    for (const k of ['score','drawRate','unchanged','noDamage','dry4Rate','flat3Rate','gapChanges']) {
      const { delta, interval95:[lo,hi] } = changes[k];
      near(delta, b.metrics[k] - a.metrics[k]);
      near(delta, (lo + hi) / 2);
      assert.ok(lo <= delta && delta <= hi);
      intervals[k] = [lo, hi];
    }
    return { matchup, offset, a, b, intervals };
  });
}
assert.equal(games, 278400);
assert.equal(matchups, 107);

// Fixed-seat sessions are a separate check, never part of the swap totals.
const sample = JSON.parse(read(new URL('session.json', dir)));
assert.equal(sample.seeds, 500);
assert.equal(sample.rows.length, 8);
assert.equal(sample.games, 2 * sample.seeds * sample.rows.length);
for (const [i, row] of sample.rows.entries()) {
  assert.equal(row.offset, 40000000 + 10000 * i);
  for (const field of ['score', 'drawRate', 'dry4Rate', 'flat3Rate', 'poise', 'duels']) {
    const { before, after, delta, interval95:[lo, hi] } = row.metrics[field];
    assert.ok(before >= 0 && after >= 0 && lo <= delta && delta <= hi);
    near(delta, after - before);
    near(delta, (lo + hi) / 2);
  }
  assert.equal(row.metrics.poise.before, 0);
}
const examples = ['charged-reflection', 'poise-counter', 'guard-opening'];
assert.deepEqual(sample.examples.map(e => e.name), examples);
for (const { name, index, exchange } of sample.examples) {
  const row = sample.rows.find(r => index > r.offset && index <= r.offset + sample.seeds);
  assert.ok(row);
  const raw = read(new URL('../assets/replays/' + name + '.json', import.meta.url));
  const replay = decodeReplay(raw);
  assert.deepEqual(JSON.parse(raw).replay, replay);
  assert.equal(replay.rulesVersion, 'poise');
  assert.equal(replay.difficulty, row.difficulty);
  assert.deepEqual(replay.configs.map(c => c.defense), [row.defenseA, row.defenseB]);
  const last = replay.history.at(-1);
  assert.deepEqual(replay.outcome, getOutcome({ ...last, players:last.hp.map(hp => ({ hp })) }));
  const { events } = replay.history[exchange - 1];
  if (name === 'poise-counter') {
    assert.ok(events.some(e => e.actor === 0 && e.poise));
    assert.ok(replay.history[exchange].events.some(e => e.type === 'damage' && e.actor === 0 && e.amount >= 2));
  } else if (name === 'guard-opening') assert.ok(events.some(e => e.opening && e.actor === 0));
  else assert.ok(events.some(e => e.type === 'reflect' && e.target === 0));
}

const serialized = JSON.stringify({ games, matchups, data }, (k, v) => typeof v === 'number' ? fixed(v) : v);
assert.ok(!serialized.includes('<'));
const template = read(new URL('strategy-report.html', import.meta.url));
assert.equal(template.split('/*EXPERIMENTS*/').length, 2);
const html = template.replace('/*EXPERIMENTS*/', () => serialized);
const file = new URL('index.html', dir);
if (process.argv.includes('--check')) assert.ok(read(file) === html, 'Rebuild the report with npm run strategy:report');
else writeFileSync(file, html);
console.log('Verified ' + matchups + ' paired comparisons, ' + games + ' games, and the offline report.');
console.log('Verified ' + sample.games + ' additional local games in the summaries and 3 public replay examples.');
