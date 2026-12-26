import { DEFAULT_RULESET, evaluateCombat } from './game.js';

export const TACTICAL_SCENARIOS = [
  { id: 'interrupt', name: '打断蓄力', goal: '对手将打出蓄力。造成伤害，并阻止其增加蓄力。',
    players: [{ hp: 5, charge: 0 }, { hp: 5, charge: 1 }],
    turns: [{ shown: 'charge', played: 'charge', options: ['attack', 'defense'] }],
    success: s => s.players[1].hp < 5 && s.players[1].charge === 1,
    lesson: '主动进攻既能造成伤害，也能阻止对手积累资源。' },
  { id: 'reflect', name: '避开反弹', goal: '对手将打出反弹。保持生命，并把自己的蓄力提高到 3 层。',
    players: [{ hp: 4, charge: 2 }, { hp: 5, charge: 0 }],
    turns: [{ shown: 'reflect', played: 'reflect', options: ['attack', 'charge'] }],
    success: s => s.players[0].hp === 4 && s.players[0].charge === 3,
    lesson: '反弹只惩罚进攻；暂缓攻击可以换取一次安全的蓄力。' },
  { id: 'comeback', name: '三次反击', goal: '在三次交锋内击败对手，并存活。固定出牌顺序：反弹 → 普通防御 → 进攻。',
    players: [{ hp: 4, charge: 2 }, { hp: 5, charge: 0 }],
    turns: [{ shown: 'reflect', played: 'reflect', options: ['charge', 'attack'] },
      { shown: 'defense', played: 'defense', options: ['attack', 'defense'] },
      { shown: 'attack', played: 'attack', options: ['reflect', 'attack'] }],
    success: s => s.players[1].hp <= 0 && s.players[0].hp > 0,
    lesson: '先避开反弹积累到 3 层，再击穿防线，最后用反弹完成反击。' }
];

export function startPractice(id) {
  const scenario = TACTICAL_SCENARIOS.find(s => s.id === id);
  if (!scenario) throw new Error('挑战不存在。');
  return { id, turn: 0, players: structuredClone(scenario.players), events: [], done: false, success: false };
}

export function playPractice(state, type) {
  const scenario = TACTICAL_SCENARIOS.find(s => s.id === state.id), turn = scenario?.turns[state.turn];
  if (state.done || !turn?.options.includes(type)) throw new Error('请选择本次挑战可用的牌。');
  const combat = evaluateCombat(state.players, [{ type }, { type: turn.played }], DEFAULT_RULESET);
  const next = { ...state, players: combat.players, events: combat.events, turn: state.turn + 1 };
  next.done = next.turn === scenario.turns.length || next.players.some(p => p.hp <= 0);
  next.success = next.done && scenario.success(next);
  return next;
}
