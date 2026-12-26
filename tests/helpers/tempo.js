import { combatScene } from '../../src/ui/combat-scene.js';
import { openingActive } from '../../src/core/game.js';

// Count observable changes only. A new status icon alone must not make a
// no-damage turn look more productive than it was in earlier versions.
export function createTempoTracker() {
  const totals = {
    standoffs: 0, blocks: 0, blockedWithoutCharge: 0, chargeTurns: 0,
    unchangedPairs: {}, gapChanges: 0, forcedGuards: 0, sameTypeSeats: 0,
    longDryGames: 0, longFlatGames: 0, noHitGames: 0, damage: 0,
    dryStreaks: Array(13).fill(0), flatStreaks: Array(13).fill(0),
    firstHits: Array(13).fill(0), animationMs: 0, flatAnimationMs: 0,
    openingDuels: 0, openingHits: 0, openingDamage: 0, openingNoDamage: 0
  };
  let dry = 0, flat = 0, longestDry = 0, longestFlat = 0, first = 0;
  function observe(before, h) {
    const damage = h.hp.map((hp, i) => before.players[i].hp - hp);
    const quiet = damage.every(n => n === 0);
    const unchanged = quiet && h.charge.every((q, i) => q === before.players[i].charge);
    const block = h.events.some(e => e.type === 'block');
    const standoff = h.cards.every(c => ['defense', 'absolute', 'reflect'].includes(c.type));
    const scene = combatScene(h);
    const duration = before.rulesVersion === 'persistent' ? scene.duration : scene.playbackMs;
    if (openingActive(before.rulesVersion, before.lastDuelResult)) {
      totals.openingDuels++;
      totals.openingHits += h.events.some(e => e.opening);
      totals.openingNoDamage += quiet;
      totals.openingDamage += damage[0] + damage[1];
    }
    totals.animationMs += duration;
    totals.damage += damage[0] + damage[1];
    totals.gapChanges += damage[0] !== damage[1];
    totals.standoffs += standoff;
    totals.blocks += block;
    totals.blockedWithoutCharge += block && unchanged;
    totals.chargeTurns += h.events.some(e => e.type === 'charge');
    for (const p of before.players) {
      totals.sameTypeSeats += p.staged[0].type === p.staged[1].type;
      totals.forcedGuards += p.staged.every(c => ['defense', 'absolute', 'reflect'].includes(c.type));
    }
    if (!quiet && !first) first = (h.round - 1) * 4 + h.duel;
    if (unchanged) {
      totals.flatAnimationMs += duration;
      const key = h.cards.map(c => c.type).sort().join('/');
      totals.unchangedPairs[key] = (totals.unchangedPairs[key] || 0) + 1;
    }
    dry = quiet ? dry + 1 : 0;
    flat = unchanged ? flat + 1 : 0;
    longestDry = Math.max(longestDry, dry);
    longestFlat = Math.max(longestFlat, flat);
  }
  function finish() {
    totals.longDryGames += longestDry >= 4;
    totals.longFlatGames += longestFlat >= 3;
    totals.noHitGames += !first;
    totals.dryStreaks[longestDry]++;
    totals.flatStreaks[longestFlat]++;
    totals.firstHits[first]++;
    const result = { longestDry, longestFlat };
    dry = flat = longestDry = longestFlat = first = 0;
    return result;
  }
  function report(games, duels) {
    const mean = histogram => histogram.reduce((sum, n, i) => sum + n * i, 0) / games;
    return {
      ...totals, meanLongestDry: mean(totals.dryStreaks), meanLongestFlat: mean(totals.flatStreaks),
      meanFirstHit: mean(totals.firstHits) + 13 * totals.noHitGames / games,
      dry4Rate: totals.longDryGames / games, flat3Rate: totals.longFlatGames / games,
      meanDamage: totals.damage / games, gapChangeRate: totals.gapChanges / duels,
      meanAnimationSec: totals.animationMs / games / 1000, meanFlatSec: totals.flatAnimationMs / games / 1000
    };
  }
  return { observe, finish, report };
}
