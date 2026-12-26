import { createGame, createRng, playerView, applyAction } from '../../src/core/game.js';
import { chooseAction } from '../../src/ai/policy.js';
import { performance } from 'node:perf_hooks';
import { createTempoTracker } from './tempo.js';

export function simulate({ defenseA = 10, defenseB = 10, difficultyA = 'hard', difficultyB = 'hard', styleA = 'balanced', styleB = 'balanced', rulesVersion = 'classic', seeds = 50, offset = 0, tempo = false, onPair, onDuel, seedStreams, policyA = chooseAction, policyB = chooseAction }) {
  const tracker = tempo ? createTempoTracker() : null;
  const m = { rulesVersion, defenseA, defenseB, difficultyA, difficultyB, styleA, styleB, games: seeds * 2,
    wins: 0, draws: 0, losses: 0, ko: 0, duels: 0, noDamage: 0, unchanged: 0, attacks: 0, at3: 0, rarePlayed: 0, rareBurned: 0, hpGap: 0 };
  const seedScores = [], decisions = [];
  for (let seed = 1 + offset; seed <= seeds + offset; seed++) {
    const [deckSeed, aiA, aiB] = seedStreams ? seedStreams(seed) : [seed, seed + 1000, seed + 2000];
    const pair = onPair && { duels: m.duels, unchanged: m.unchanged, noDamage: m.noDamage, draws: m.draws };
    let seedScore = 0;
    for (const seat of [0, 1]) {
      let serial = 0, steps = 0;
      const configs = [{ defense: defenseA }, { defense: defenseB }]; if (seat) configs.reverse();
      let game = createGame(configs, { rng: createRng(deckSeed), rulesVersion, makeId: () => `c${++serial}`, gameId: `balance-${seed}-${seat}` });
      const rngs = [createRng(aiA), createRng(aiB)];
      while (game.phase !== 'gameover' && steps++ < 76) {
        const actor = game.players[0].submitted ? 1 : 0, role = actor === seat ? 0 : 1;
        const before = game, started = performance.now();
        const action = (role === 0 ? policyA : policyB)(playerView(game, actor), actor, role === 0 ? difficultyA : difficultyB, rngs[role], { style: role === 0 ? styleA : styleB });
        decisions.push(performance.now() - started);
        game = applyAction(game, actor, action);
        if (game.history.length > before.history.length) {
          const h = game.history.at(-1), noDamage = h.events.every(e => !['damage', 'reflect'].includes(e.type));
          tracker?.observe(before, h);
          onDuel?.(before, h, seat);
          m.duels++; m.noDamage += noDamage;
          m.unchanged += noDamage && h.charge.every((c, i) => c === before.players[i].charge);
          for (let i = 0; i < 2; i++) {
            const pre = before.players[i], chosen = actor === i ? action.slot : pre.playChoice;
            if (['attack', 'absoluteAttack'].includes(h.cards[i].type)) { m.attacks++; m.at3 += pre.charge >= 3; }
            pre.staged.forEach((c, slot) => { if (['absoluteAttack', 'absolute', 'reflect'].includes(c.type)) { if (slot === chosen) m.rarePlayed++; else m.rareBurned++; } });
          }
        }
      }
      if (game.phase !== 'gameover') throw new Error('Simulation did not terminate');
      const streaks = tracker?.finish();
      if (pair && streaks) {
        pair.flat3 = (pair.flat3 || 0) + Number(streaks.longestFlat >= 3);
        pair.dry4 = (pair.dry4 || 0) + Number(streaks.longestDry >= 4);
      }
      const win = game.outcome.winnerIndex === seat, draw = game.outcome.winnerIndex === null;
      m.wins += win; m.draws += draw; m.ko += game.outcome.reason !== 'rounds';
      m.hpGap += game.players[seat].hp - game.players[1 - seat].hp;
      seedScore += win ? 1 : draw ? 0.5 : 0;
    }
    seedScores.push(seedScore / 2);
    if (pair) onPair({
      score: seedScore / 2, drawRate: (m.draws - pair.draws) / 2,
      duels: m.duels - pair.duels, unchanged: m.unchanged - pair.unchanged, noDamage: m.noDamage - pair.noDamage,
      ...(tracker && { dry4Rate: pair.dry4 / 2, flat3Rate: pair.flat3 / 2 })
    });
  }
  m.losses = m.games - m.wins - m.draws;
  const score = (m.wins + m.draws / 2) / m.games;
  const variance = seedScores.reduce((sum, s) => sum + (s - score) ** 2, 0) / Math.max(1, seeds - 1);
  const margin = 1.96 * Math.sqrt(variance / seeds);
  decisions.sort((a, b) => a - b);
  return { ...m, ...(tracker ? { tempo: tracker.report(m.games, m.duels) } : {}), score, scoreInterval: [Math.max(0, score - margin), Math.min(1, score + margin)], meanDuels: m.duels / m.games,
    noDamageRate: m.noDamage / m.duels, unchangedRate: m.unchanged / m.duels, charged3AttackRate: m.at3 / (m.attacks || 1),
    rareBurnRate: m.rareBurned / (m.rareBurned + m.rarePlayed || 1), meanHpGap: m.hpGap / m.games,
    decisionP99Ms: decisions[Math.floor(decisions.length * 0.99)], decisionMaxMs: decisions.at(-1) };
}
