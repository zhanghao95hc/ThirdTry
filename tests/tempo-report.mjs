// Rebuild the offline comparison from the seven paired experiments. Keep the
// chart independent of the game build and of file:// restrictions on fetch().
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../docs/1.8.0/', import.meta.url);
const suites = { focus:10, stress:13, learning:10, styles:9, counter:12, guard:18, sweep:18 };
const data = {};
const sum = counts => counts.reduce((a,b) => a+b,0);
const mean = counts => sum(counts.map((n,i) => n*i)) / sum(counts);
const near = (x,y) => assert.ok(Math.abs(x - y) < 1e-9, 'Inconsistent results: ' + x + ' vs ' + y);
const fixed = n => Number(n.toFixed(8));
let total = 0;
function compact(stats, n, rule) {
  const { games, duels, tempo:t } = stats;
  assert.equal(stats.rulesVersion, rule);
  assert.equal(games,n);
  assert.equal(stats.wins + stats.draws + stats.losses,games);
  assert.ok(duels <= games*12 && duels >= games);
  assert.ok(stats.unchanged <= stats.noDamage && stats.noDamage <= duels);
  assert.equal(t.standoffs + t.blockedWithoutCharge, stats.unchanged);
  assert.equal(sum(Object.values(t.unchangedPairs)),stats.unchanged);
  for (const counts of [t.dryStreaks,t.flatStreaks,t.firstHits]) {
    assert.equal(counts.length,13);
    assert.ok(counts.every(x => Number.isInteger(x) && x >= 0));
    assert.equal(sum(counts),games);
  }
  assert.equal(t.noHitGames,t.firstHits[0]);
  assert.equal(t.longDryGames,sum(t.dryStreaks.slice(4)));
  assert.equal(t.longFlatGames,sum(t.flatStreaks.slice(3)));
  assert.ok(t.openingHits + t.openingNoDamage <= t.openingDuels && t.openingDuels <= duels);
  if (rule === 'persistent') assert.equal(t.openingDuels,0);
  near(t.meanLongestDry,mean(t.dryStreaks));
  near(t.meanLongestFlat,mean(t.flatStreaks));
  near(t.meanFirstHit,mean(t.firstHits) + 13 * t.noHitGames / games);
  near(stats.unchangedRate,stats.unchanged / duels);
  near(stats.noDamageRate,stats.noDamage / duels);
  near(t.flat3Rate,t.longFlatGames / games);
  near(t.dry4Rate,t.longDryGames / games);
  near(stats.score,(stats.wins + stats.draws/2) / games);
  const metrics = [t.dry4Rate, t.flat3Rate, stats.unchangedRate, stats.noDamageRate, t.gapChangeRate,
    stats.draws/games, stats.score, t.meanAnimationSec, t.meanFlatSec, t.meanDamage].map(fixed);
  return { metrics, dry:t.dryStreaks, flat:t.flatStreaks, first:t.firstHits, duels, wins:stats.wins,
    draws:stats.draws, score95:stats.scoreInterval.map(fixed), openings:t.openingDuels, hits:t.openingHits };
}
for (const [suite, count] of Object.entries(suites)) {
  const source = JSON.parse(readFileSync(new URL(suite + '.json',dir),'utf8'));
  assert.equal(source.suite,suite);
  assert.equal(source.rows.length,count);
  assert.deepEqual(source.rules,['persistent','opening']);
  assert.equal(source.games,source.seeds*4*count);
  total += source.games;
  data[suite] = source.rows.map(({matchup,before,after,changes}) => {
    const games = source.seeds * 2;
    const a = compact(before,games,'persistent'), b = compact(after,games,'opening');
    for (const key of ['defenseA','defenseB','difficultyA','difficultyB','styleA','styleB']) {
      assert.equal(before[key], after[key]);
      if (key in matchup) assert.equal(matchup[key],after[key]);
    }
    const change = {
      dry4Rate: after.tempo.dry4Rate - before.tempo.dry4Rate,
      flat3Rate: after.tempo.flat3Rate - before.tempo.flat3Rate,
      unchanged: after.unchangedRate - before.unchangedRate,
      noDamage: after.noDamageRate - before.noDamageRate,
      drawRate: (after.draws - before.draws) / games,
      score: after.score - before.score
    };
    for (const [key,expected] of Object.entries(change)) {
      const { delta, interval95:[lo,hi] } = changes[key];
      near(delta, expected);
      assert.ok(lo <= delta && delta <= hi);
    }
    return { matchup, games, a, b, dry95:changes.dry4Rate.interval95.map(fixed) };
  });
}
const index = new URL('index.html',dir);
const original = readFileSync(index,'utf8').replace(/\r\n/g,'\n');
const block = /(<script id="data" type="application\/json">)[\s\S]*?(<\/script>)/;
assert.match(original,block);
const packed = JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('},{"matchup"', '},\n{"matchup"');
const html = original.replace(block,(_,start,end) => start + '\n' + packed + '\n' + end);
if (process.argv.includes('--check')) assert.ok(html === original,'Run npm run tempo:report to refresh the offline chart.');
else writeFileSync(index,html);
console.log('Verified ' + sum(Object.values(suites)) + ' paired matchups and ' + total + ' games.');
