import { DEFAULT_RULESET, evaluateCombat } from './game.js';

export const TACTICAL_SCENARIOS = [
  { id: 'opening', name: '破阵反击', goal: '双方都只剩 1 点生命。对手先打进攻，再打普通防御。两次交锋内获胜并存活。',
    players: [{ hp: 1, charge: 0 }, { hp: 1, charge: 0 }],
    turns: [{ shown: 'attack', played: 'attack', options: ['defense', 'charge'] },
      { shown: 'defense', played: 'defense', options: ['attack', 'defense'] }],
    success: s => s.players[0].hp === 1 && s.players[1].hp === 0 && s.events.some(e => e.opening),
    lesson: '先用普防化解进攻。双方无伤后，即使没有蓄力，普通进攻也能打穿普防造成 1 点伤害。' },
  { id: 'poise', name: '受击起势', goal: '双方各有 2 点生命，都没有蓄力。对手先打普通进攻，随后蓄力。两次交锋内取胜。',
    players: [{ hp: 2, charge: 0 }, { hp: 2, charge: 0 }],
    turns: [{ shown: 'attack', played: 'attack', options: ['defense', 'charge'] },
      { shown: 'charge', played: 'charge', options: ['attack', 'defense'] }],
    success: s => s.players[0].hp > 0 && s.players[1].hp <= 0,
    lesson: '先蓄力，挨 1 点普攻伤害换到第一层。接着用带蓄力的进攻造成 2 点伤害，还能打断对手蓄力。' },
  { id: 'interrupt', name: '打断蓄力', goal: '对手已有 1 层，将再次蓄力。造成伤害，并阻止其增加蓄力。',
    players: [{ hp: 5, charge: 0 }, { hp: 5, charge: 1 }],
    turns: [{ shown: 'charge', played: 'charge', options: ['attack', 'defense'] }],
    success: s => s.players[1].hp < 5 && s.players[1].charge === 1,
    lesson: '对手已经有蓄力，普通进攻就能打断。绝对进攻在双方都是 0 层时也能打断。' },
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
  const combat = evaluateCombat(state.players, [{ type }, { type: turn.played }], DEFAULT_RULESET, state.turn ? state : null);
  const next = { ...state, players: combat.players, events: combat.events, turn: state.turn + 1 };
  next.done = next.turn === scenario.turns.length || next.players.some(p => p.hp <= 0);
  next.success = next.done && scenario.success(next);
  return next;
}
