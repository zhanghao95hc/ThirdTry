import { CARD_TYPES, evaluateCombat } from '../core/game.js';
import { TACTICAL_SCENARIOS, startPractice, playPractice } from '../core/practice.js';
export function setupPractice() {
  const $ = id => document.getElementById(id);
  const cases = [
    ['3 层蓄力的普通进攻对普通防御，对手受多少伤害？','attack','defense',3,0,1,'至少 3 层蓄力击穿普通防御，造成 4 点伤害。'],
    ['2 层蓄力的绝对进攻对绝对防御，对手受多少伤害？','absoluteAttack','absolute',2,0,1,'绝对防御挡住攻击，攻击方蓄力仍然清零。'],
    ['3 层蓄力进攻撞上反弹，攻击方受多少伤害？','attack','reflect',3,0,0,'反弹免除本次伤害，并反弹最多 2 点；攻击方蓄力清零。'],
    ['双方都打出蓄力，对手受多少伤害？','charge','charge',0,0,1,'双方不受伤，蓄力各增加 1 层。']
  ];
  let question = 0;
  function showQuestion() {
    const c = cases[question]; $('practiceQuestion').textContent = c[0]; $('practiceFeedback').textContent = '';
    $('practiceAnswers').replaceChildren(...[0,1,2,3,4].map(n => {
      const b = document.createElement('button'); b.className = 'ghost-action'; b.textContent = `${n} 点`;
      b.addEventListener('click', () => {
        const result = evaluateCombat([{hp:10,charge:c[3]},{hp:10,charge:c[4]}],[{type:c[1]},{type:c[2]}]);
        const answer = 10 - result.players[c[5]].hp;
        $('practiceFeedback').textContent = `${n === answer ? '回答正确。' : `正确答案为 ${answer} 点。`}${c[6]}`;
      }); return b;
    }));
  }
  $('nextChallenge').addEventListener('click', () => {question = (question+1)%cases.length;showQuestion();});
  showQuestion();
  const select = $('tacticalScenario');
  select.replaceChildren(...TACTICAL_SCENARIOS.map(s => { const option = document.createElement('option'); option.value = s.id; option.textContent = s.name; return option; }));
  let state = startPractice(select.value);
  function renderTactical() {
    const scenario = TACTICAL_SCENARIOS.find(s => s.id === state.id), turn = scenario.turns[state.turn];
    $('tacticalGoal').textContent = scenario.goal;
    $('tacticalState').textContent = `你：生命 ${state.players[0].hp}／蓄力 ${state.players[0].charge}；对手：生命 ${state.players[1].hp}／蓄力 ${state.players[1].charge}。${turn && !state.done ? `第 ${state.turn + 1}/${scenario.turns.length} 次交锋，对手公开 ${CARD_TYPES[turn.shown].name}。` : ''}`;
    $('tacticalChoices').replaceChildren(...(!state.done ? turn.options.map(type => {
      const button = document.createElement('button'); button.className = 'ghost-action'; button.textContent = `打出${CARD_TYPES[type].name}`;
      const art = document.createElement('span');
      art.className = 'card ' + CARD_TYPES[type].className; art.setAttribute('aria-hidden', 'true');
      button.prepend(art);
      button.addEventListener('click', () => {
        state = playPractice(state, type); renderTactical();
        if (state.done) $('tacticalFeedback').dataset.success = String(state.success);
        $('tacticalFeedback').textContent = state.done ? `${state.success ? '挑战成功。' : '挑战未达成，可以重新尝试。'}${scenario.lesson}` : '交锋已结算，继续规划下一步。';
        if (state.done) $('tacticalRestart').focus(); else $('tacticalChoices').querySelector('button').focus();
      }); return button;
    }) : []));
  }
  function resetTactical() {
    state = startPractice(select.value);
    $('tacticalFeedback').textContent = '';
    delete $('tacticalFeedback').dataset.success;
    renderTactical();
  }
  select.addEventListener('change', resetTactical); $('tacticalRestart').addEventListener('click', resetTactical);
  renderTactical();
}
