import guard from '../../assets/replays/guard-opening.json' with { type: 'json' };
import gain from '../../assets/replays/poise-counter.json' with { type: 'json' };
import reflect from '../../assets/replays/charged-reflection.json' with { type: 'json' };

// Keep these public examples separate from the player's library. Each starts
// on the exchange immediately before the decision the lesson discusses.
export const REPLAY_LESSONS = [
  {
    key: 'lesson:guard', title: '稳守破阵', replay: guard.replay, start: 10,
    setup: '双方各剩 5 点生命。普防刚挡下进攻，最后一手双方都翻开普防。还要继续守吗？',
    result: '左方换出暗置的进攻。上次双方无伤，这次普攻能打穿普防 1 点，以 5 比 4 取胜。'
  },
  {
    key: 'lesson:poise', title: '起势反击', replay: gain.replay, start: 10,
    setup: '左方受击起势，双方都剩 4 点生命，只有左方有 1 层蓄力。最后一手如果同时进攻，谁能赢？',
    result: '左方翻开蓄力却改打进攻，用刚得到的 1 层造成 2 点伤害。右方只打回 1 点，左方以 3 比 2 取胜。'
  },
  {
    key: 'lesson:reflect', title: '提防反弹', replay: reflect.replay, start: 7,
    setup: '左方带着 2 层蓄力进入下一回合，右方翻开蓄力。此时出手，最怕对方改打哪张牌？',
    result: '右方改打反弹，免掉全部伤害并返还 2 点。左方从 8 点生命降到 6 点，蓄力也清空了。'
  }
];

export function replayLabel(replay) {
  const mode = replay.mode === 'lan' ? '双人' : replay.mode === 'imported' ? '导入' : 'AI';
  const date = new Date(replay.updatedAt).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  });
  const decks = replay.configs ? replay.configs.map(c => c.defense + ' 防').join(' 对 ') : '';
  const end = !replay.outcome ? '未结束' : replay.outcome.reason === 'forfeit'
    ? '认输或超时' : '终局 ' + replay.outcome.finalHp.join(' / ');
  return [mode, decks, end, date, replay.history.length + ' 次交锋'].filter(Boolean).join(' · ');
}
