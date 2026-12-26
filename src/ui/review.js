import { CARD_TYPES, outcomeMessage, rulesFor } from '../core/game.js';
import { combatMetrics, beforeDuel } from '../core/metrics.js';
import { AI_STYLES } from '../ai/policy.js';
import { REPLAY_MAX_BYTES, encodeReplay, replayFromView } from '../storage/replays.js';
import { icon, CARD_KEYWORDS } from './presentation.js';
import { createBattleEffects } from './effects.js';

export function setupReview({ getView, getOptions, library, effects }) {
  const $ = id => document.getElementById(id);
  let selection = 'current', step = 0, active = null;
  let playing = false, timer;
  const playback = createBattleEffects({
    ...effects, root: $('replayFx'), summary: document.createElement('span'),
    boardFor: () => null, onChange: () => {
      if (playing && !playback.playing) scheduleNext(1150);
    }
  });
  function stop() {
    playing = false;
    clearTimeout(timer);
    playback.clear(false);
    $('replayPlay').textContent = '连续回放';
    $('replayPlay').setAttribute('aria-pressed', 'false');
  }
  function scheduleNext(delay) {
    timer = setTimeout(() => {
      if (!playing || step + 1 >= active.history.length) { stop(); return; }
      step++;
      playStep();
    }, delay);
  }
  function playStep() {
    renderStep();
    // Only the public event at this position is used. Replays never dispatch actions.
    playback.show(active.history[step], active.names.map(name => ({ name })), 1);
    if (!playback.playing) scheduleNext(2500);
  }
  $('replayPlay').addEventListener('click', () => {
    if (playing) { stop(); return; }
    if (!active) return;
    if (step === active.history.length - 1) step = 0;
    playing = true;
    $('replayPlay').textContent = '暂停回放';
    $('replayPlay').setAttribute('aria-pressed', 'true');
    playStep();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  const label = replay => {
    const mode = replay.mode === 'lan' ? '双人' : replay.mode === 'imported' ? '导入' : 'AI';
    const date = new Date(replay.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `${date} · ${mode} · ${replay.history.length} 次交锋 · ${replay.outcome ? '已结束' : '未结束'}`;
  };
  function renderStep() {
    const history = active?.history || [];
    step = Math.min(Math.max(0, step), Math.max(0, history.length - 1));
    const item = history[step];
    $('replayStep').textContent = item ? `${item.title} · ${item.body}` : '暂无公开交锋。完成一次交锋后即可复盘，也可导入复盘文件。';
    $('replayPlay').disabled = !item;
    const before = item && beforeDuel(history, step, active.rulesVersion);
    $('replayPrevious').disabled = !item || step === 0;
    $('replayNext').disabled = !item || step === history.length - 1;
    $('replayTimeline').disabled = !item;
    $('replayTimeline').max = String(Math.max(0, history.length - 1));
    $('replayTimeline').value = String(step);
    $('replayTimeline').setAttribute('aria-valuetext', item ? `${step + 1} / ${history.length}，${item.title}` : '暂无交锋');
    $('replayPosition').textContent = item ? `${step + 1} / ${history.length}` : '0 / 0';
    $('replayCards').replaceChildren(...(item ? item.cards.map((card, i) => {
      const panel = document.createElement('article'); panel.className = 'replay-seat';
      const heading = document.createElement('h4'); heading.textContent = active.names[i];
      const face = document.createElement('div'); face.className = `card replay-card ${CARD_TYPES[card.type].className}`;
      face.innerHTML = `<span class="card-corner">${icon(card.type)}</span><span class="card-title">${CARD_TYPES[card.type].name}</span><span class="card-keyword">${CARD_KEYWORDS[card.type]}</span>`;
      const change = key => {
        const start = before[key]?.[i], end = item[key][i];
        return start == null || start === end ? String(end) : `${start} → ${end}`;
      };
      const values = document.createElement('p'); values.textContent = `生命 ${change('hp')} · 蓄力 ${change('charge')}`;
      const shown = document.createElement('p'); shown.className = 'reveal-note';
      shown.textContent = item.revealedCards ? '此前翻开 ' + CARD_TYPES[item.revealedCards[i].type].name : '未记录翻牌';
      panel.append(heading, face, values, shown); return panel;
    }) : []));
    $('replayList').replaceChildren(...history.map((entry, i) => {
      const li = document.createElement('li'), button = document.createElement('button');
      button.className = 'ghost-action'; button.textContent = `${entry.round}–${entry.duel}`;
      button.title = entry.title; button.setAttribute('aria-label', entry.title);
      if (step === i) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => { stop(); step = i; renderStep(); $('replayList').children[i].querySelector('button').focus(); });
      li.append(button); return li;
    }));
    $('exportReplay').disabled = !active;
  }
  function render() {
    stop();
    $('replayExportPreview').hidden = true;
    $('replayExportText').value = '';
    $('replayImportStatus').textContent = '';
    const view = getView(), current = view?.history?.length ? replayFromView(view, getOptions()) : null;
    const entries = library.entries;
    if (selection !== 'current' && !entries.some(e => e.id === selection)) selection = 'current';
    const option = document.createElement('option'); option.value = 'current'; option.textContent = '当前对局';
    $('replaySource').replaceChildren(option, ...entries.map(entry => {
      const o = document.createElement('option'); o.value = entry.id; o.textContent = label(entry); return o;
    }));
    // On a fresh page show the newest archive instead of an empty current session.
    if (!current && selection === 'current' && entries.length) selection = entries[0].id;
    $('replaySource').value = selection;
    active = selection === 'current' ? current : entries.find(e => e.id === selection);
    $('replaySummary').textContent = active
      ? `${active.names.join(' / ')} · ${active.history.length} 次公开交锋。${active.outcome ? outcomeMessage(active.outcome, active.names) : '记录尚未结束，可回看已发生的交锋。'}`
      : '最近 20 局自动保存在此设备。导出文件只包含公开交锋，不含手牌、牌库、暗牌或房间凭证。';
    if (active) {
      const m = combatMetrics(active.history, active.rulesVersion);
      const config = active.configs ? active.configs.map(c => `普防 ${c.defense}／蓄力 ${17 - c.defense}`).join(' 对 ') : '旧记录未保存构筑';
      const rule = active.rulesVersion ? rulesFor(active.rulesVersion).label : '旧记录未标注规则';
      $('replayMetrics').textContent = `${rule} · ${config}${active.aiStyle ? ` · ${AI_STYLES[active.aiStyle].name}` : ''}。无伤交锋 ${m.noDamage}/${m.duels}；生命与蓄力均不变 ${m.unchanged}/${m.comparable}；至少 3 层蓄力的攻击 ${m.chargedAttacks}/${m.attacks}。状态不变仍会消耗卡牌。`;
      if (m.comparable < m.duels) $('replayMetrics').textContent += ' 部分旧记录缺少初始或回合间信息，状态变化与攻击蓄力仅统计可还原的交锋。';
    } else $('replayMetrics').textContent = '';
    $('replayStorageStatus').textContent = library.warning || '最近 20 局保存在本机；导出文件只包含公开交锋。导入文件是外部记录，未经服务端认证。';
    renderStep();
  }
  $('replaySource').addEventListener('change', () => { selection = $('replaySource').value; step = 0; render(); });
  $('replayPrevious').addEventListener('click', () => { stop(); step--; renderStep(); });
  $('replayNext').addEventListener('click', () => { stop(); step++; renderStep(); });
  $('replayTimeline').addEventListener('input', () => { stop(); step = Number($('replayTimeline').value); renderStep(); });
  $('exportReplay').addEventListener('click', () => {
    if (!active) return;
    const content = encodeReplay(active);
    $('replayExportText').value = content;
    $('replayExportPreview').hidden = false;
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `card-duel-${active.updatedAt.slice(0, 10)}-${active.history.length}duels.json`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('replayImportStatus').textContent = '已生成公开复盘 JSON 并发起下载；若未下载，可展开导出内容复制保存。';
  });
  $('importReplay').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      if (file.size > REPLAY_MAX_BYTES) throw new Error('请选择不超过 100 KB 的复盘 JSON 文件。');
      const imported = library.import(await file.text()); selection = imported.id; step = 0; render();
      $('replayImportStatus').textContent = `已导入 ${imported.history.length} 次公开交锋。`;
    } catch (error) { $('replayImportStatus').textContent = `导入失败：${error.message}`; }
    finally { event.target.value = ''; }
  });
  return { render, stop, showCurrent() { selection = 'current'; step = 0; } };
}
