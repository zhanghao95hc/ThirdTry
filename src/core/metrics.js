import { rulesFor, openingActive } from './game.js';

export function beforeDuel(history, index, rulesVersion) {
  const current = history[index], prior = history[index - 1];
  const initial = current.round === 1 && current.duel === 1;
  const hp = prior?.hp || (initial ? [10, 10] : null);
  let charge = prior?.charge || (initial ? [0, 0] : null);
  if (prior && prior.round !== current.round) {
    charge = rulesVersion ? charge.map(q => Math.max(0, q - rulesFor(rulesVersion).decay)) : null;
  }
  return { hp, charge };
}

// Public-only descriptive statistics. Unchanged HP/charge still consumes cards.
export function combatMetrics(history, rulesVersion) {
  let noDamage = 0, unchanged = 0, comparable = 0, attacks = 0, chargedAttacks = 0;
  let openingDuels = 0, openingHits = 0, poiseGains = 0, dry = 0, longestDry = 0;
  history.forEach((h, index) => {
    const { hp, charge } = beforeDuel(history, index, rulesVersion);
    const quiet = h.events.every(e => !['damage', 'reflect'].includes(e.type));
    noDamage += quiet;
    dry = quiet ? dry + 1 : 0;
    longestDry = Math.max(longestDry, dry);
    openingDuels += openingActive(rulesVersion, history[index - 1]);
    openingHits += h.events.some(e => e.opening);
    poiseGains += h.events.some(e => e.poise);
    if (hp && charge) {
      comparable++;
      unchanged += h.hp.every((n, i) => n === hp[i]) && h.charge.every((n, i) => n === charge[i]);
      h.cards.forEach((c, i) => { if (['attack', 'absoluteAttack'].includes(c.type)) { attacks++; chargedAttacks += charge[i] >= 3; } });
    }
  });
  return { duels: history.length, noDamage, unchanged, comparable, attacks, chargedAttacks, longestDry, openingDuels, openingHits, poiseGains };
}
