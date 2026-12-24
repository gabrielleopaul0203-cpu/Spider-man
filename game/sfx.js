// Petits effets sonores synthetises (aucun fichier audio). Respecte l'option son du jeu.
import { sv } from './util.js';
import { settings } from './settings.js';
let ac = null, noise = null;
function ctx() {
  if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  return ac;
}
function noiseBuf(c) {
  if (noise) return noise;
  noise = c.createBuffer(1, c.sampleRate * 0.5, c.sampleRate);
  const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}
function tone(c, t, { f0, f1, dur, type = 'sine', vol = 0.2 }) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol * settings.get('fxVol'), t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
}
function hiss(c, t, { dur, vol = 0.2, f = 1800, q = 0.8 }) {
  const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
  s.buffer = noiseBuf(c); fl.type = 'bandpass'; fl.frequency.value = f; fl.Q.value = q;
  g.gain.setValueAtTime(vol * settings.get('fxVol'), t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  s.connect(fl).connect(g).connect(c.destination); s.start(t); s.stop(t + dur + 0.02);
}
const BANK = {
  punch: (c, t, k) => { hiss(c, t, { dur: 0.09, vol: 0.28, f: 900 + k * 120 }); tone(c, t, { f0: 150, f1: 60, dur: 0.12, vol: 0.3 }); },
  whoosh: (c, t) => hiss(c, t, { dur: 0.14, vol: 0.12, f: 2400, q: 0.5 }),
  web: (c, t) => tone(c, t, { f0: 1500, f1: 420, dur: 0.12, type: 'triangle', vol: 0.12 }),
  zap: (c, t) => { tone(c, t, { f0: 900, f1: 90, dur: 0.28, type: 'sawtooth', vol: 0.12 }); hiss(c, t, { dur: 0.25, vol: 0.12, f: 4200 }); },
  boom: (c, t) => { tone(c, t, { f0: 120, f1: 28, dur: 0.4, vol: 0.45 }); hiss(c, t, { dur: 0.3, vol: 0.2, f: 500 }); },
  hurt: (c, t) => { tone(c, t, { f0: 110, f1: 55, dur: 0.2, type: 'square', vol: 0.18 }); },
  shot: (c, t) => { hiss(c, t, { dur: 0.1, vol: 0.2, f: 2600, q: 0.4 }); tone(c, t, { f0: 420, f1: 90, dur: 0.1, type: 'square', vol: 0.06 }); },
  ko: (c, t) => tone(c, t, { f0: 300, f1: 70, dur: 0.3, type: 'triangle', vol: 0.18 }),
  coin: (c, t) => { tone(c, t, { f0: 880, f1: 880, dur: 0.1, type: 'square', vol: 0.07 }); tone(c, t + 0.08, { f0: 1320, f1: 1320, dur: 0.16, type: 'square', vol: 0.07 }); },
  win: (c, t) => [523, 659, 784, 1046].forEach((f, i) => tone(c, t + i * 0.09, { f0: f, f1: f, dur: 0.22, type: 'triangle', vol: 0.12 })),
  fail: (c, t) => [330, 262, 196].forEach((f, i) => tone(c, t + i * 0.14, { f0: f, f1: f * 0.98, dur: 0.3, type: 'sawtooth', vol: 0.09 })),
  tick: (c, t) => tone(c, t, { f0: 1200, f1: 1100, dur: 0.05, type: 'square', vol: 0.05 }),
  alert: (c, t) => tone(c, t, { f0: 700, f1: 1000, dur: 0.12, type: 'square', vol: 0.05 }),
  ui: (c, t) => tone(c, t, { f0: 600, f1: 900, dur: 0.07, type: 'triangle', vol: 0.08 }),
  sense: (c, t) => { tone(c, t, { f0: 1400, f1: 700, dur: 0.35, type: 'sine', vol: 0.06 }); hiss(c, t, { dur: 0.3, vol: 0.05, f: 3200 }); },
};
export function sfx(name, k = 0) {
  if (sv()?.input && sv().input.sound === false) return;
  const c = ctx(); if (!c || !BANK[name]) return;
  try { BANK[name](c, c.currentTime + 0.005, k); } catch {}
}
