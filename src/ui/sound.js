let context;
export function playSound(kind, enabled) {
  if (!enabled) return;
  try {
    context ||= new (window.AudioContext || window.webkitAudioContext)();
    context.resume().catch(() => {});
    const start = context.currentTime;
    const notes = ({ end: [440,554,660], resolve: [220,330], damage: [160,100],
      block: [320,480], reflect: [600,360,600], charge: [330,440,660], select: [360],
      windup: [130,190,260], clash: [110,180,90], pierce: [680,340,120] })[kind] || [360];
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator(), gain = context.createGain(), at = start + index * .08;
      oscillator.frequency.value = frequency; oscillator.type = 'sine';
      gain.gain.setValueAtTime(.0001, at); gain.gain.exponentialRampToValueAtTime(.035, at + .01);
      gain.gain.exponentialRampToValueAtTime(.0001, at + .12);
      oscillator.connect(gain); gain.connect(context.destination); oscillator.start(at); oscillator.stop(at + .14);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    });
  } catch { /* Audio support is optional. */ }
}
