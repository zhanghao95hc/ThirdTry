import { phaseKey } from '../core/game.js';

export function emptyDraft(view) {
  return { key: phaseKey(view), stagedIds: [null, null], discardIds: [], revealChoice: null, playChoice: null };
}
export function composeView(view, previous, actor) {
  const draft = previous?.key === phaseKey(view) ? previous : emptyDraft(view);
  // Draft changes only replace fields on the acting player. Public history,
  // logs and individual cards are immutable for the lifetime of this view.
  const display = { ...view, players: view.players.slice() };
  display.players[actor] = { ...view.players[actor] };
  const p = display.players[actor];
  if (!p.submitted) {
    if (view.phase === 'layout') {
      draft.stagedIds = draft.stagedIds.map(id => p.hand.some(c => c.id === id) ? id : null);
      p.staged = draft.stagedIds.map(id => p.hand.find(c => c.id === id) || null);
      p.hand = p.hand.filter(c => !draft.stagedIds.includes(c.id));
      p.handCount = p.hand.length;
    }
    if (view.phase === 'reveal') p.revealChoice = draft.revealChoice;
    if (view.phase === 'choose') p.playChoice = draft.playChoice;
    draft.discardIds = draft.discardIds.filter(id => p.hand.some(c => c.id === id));
  }
  return { display, draft };
}
