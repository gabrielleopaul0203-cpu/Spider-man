// SPIDERMAN : spider-sense — maintenir E au clavier ou RB à la manette =
// le monde ralentit très fort (~x0,07, presque figé), le temps de viser/agir.
// Illimité (aucune jauge, aucun cooldown). Temps LOCAL seulement : en salon,
// l'autre joueur n'est pas ralenti, nos positions continuent d'être publiées.
// La roue des toiles (Tab/LB, gel complet) gagne toujours sur le ralenti.
//
// Fluidité (toiles16, retour Léo-Paul « on a l'impression que ça bug ») :
// avant, l'échelle passait d'un coup de 1 à 0,07 et le moteur, à pas fixe
// 1/60 s, ne simulait plus qu'une image sur ~14 (rendu ~4 i/s : saccadé).
// Maintenant l'échelle suit une rampe douce de 0,22 s (aller et retour,
// relâcher en pleine rampe repart de là où on est), et le bundle réduit
// son pas de simulation dans la même proportion (patch slowmo-step) :
// une simulation + un rendu à chaque image, monde au ralenti mais fluide.
// La caméra, elle, reste à vitesse normale (compensation 1/timeScale,
// qui suit la rampe : aucun à-coup de sensibilité).
import { sfx } from './sfx.js';

export const SLOW_SCALE = 0.07;
export const RAMP_SECONDS = 0.22;

/* Machine à états testable : sources 'key' (E), 'pad' (RB) et 'touch'
   (bouton SENS téléphone, toiles24) indépendantes.
   `blend` 0..1 = avancement de la rampe ; l'échelle suit une courbe douce
   (smoothstep, en log : la vitesse perçue change régulièrement). */
export function createSlowMo() {
  const held = { key: false, pad: false, touch: false };
  let blend = 0;
  const active = () => held.key || held.pad || held.touch;
  const currentScale = () => {
    if (blend <= 0) return 1;
    if (blend >= 1) return SLOW_SCALE;
    const eased = blend * blend * (3 - 2 * blend); // smoothstep
    return Math.pow(SLOW_SCALE, eased);
  };
  return {
    set(src, on) {
      const was = active();
      held[src] = !!on;
      return active() !== was; // true si l'état global vient de changer
    },
    clear() { const was = active(); held.key = held.pad = held.touch = false; return was; },
    active,
    // Avance la rampe en temps réel (dt en secondes). Relâcher en pleine
    // rampe inverse le mouvement depuis le blend courant : jamais de saut.
    advance(dt) {
      const step = Math.min(0.25, Math.max(0, dt || 0)) / RAMP_SECONDS;
      blend = active() ? Math.min(1, blend + step) : Math.max(0, blend - step);
      return currentScale();
    },
    // Échelle de temps effective : gel roue = 0 (le bundle bloque aussi),
    // sinon la valeur rampée courante (1 au repos, SLOW_SCALE à fond).
    scale: (wheelFrozen = false) => (wheelFrozen ? 0 : currentScale()),
    state: () => ({ ...held, active: active(), blend, scale: currentScale() }),
  };
}

export const slowMo = createSlowMo();
let overlay = null;
let lastPaint = '';
function paint() {
  try {
    const sv = (window.__sv ||= {});
    const on = slowMo.active();
    sv.slowMo = on;
    sv.timeScale = slowMo.scale(!!sv.wheelFrozen);
    // Écritures DOM seulement quand l'état visible change (la rampe, elle,
    // ne touche que sv.timeScale : aucun repaint forcé par image).
    const key = on ? 'on' : 'off';
    if (key !== lastPaint) {
      lastPaint = key;
      document.documentElement?.classList?.toggle('sv-slowmo', on);
      if (overlay) { overlay.hidden = false; overlay.classList.toggle('on', on); }
    }
  } catch {}
}
export function setSlowMo(src, on) {
  const changed = slowMo.set(src, on);
  if (changed && slowMo.active()) sfx('sense');
  paint();
  return slowMo.active();
}
export function clearSlowMo() { slowMo.clear(); paint(); }

/* Branchement navigateur : touche E (libre depuis toiles6, no-key-e),
   effet visuel cadre rouge sur les bords, image nette (aucun flou, toiles15). */
export function initSlowMo({ inGame } = {}) {
  if (typeof document === 'undefined' || !document.body?.append) return slowMo;
  overlay = document.createElement('div');
  overlay.id = 'sv-sense';
  overlay.hidden = true;
  overlay.setAttribute('aria-hidden', 'true');
  document.body.append(overlay);
  lastPaint = ''; // forcer la première peinture de l'overlay
  const typing = e => e.target?.isContentEditable || e.target?.matches?.('textarea, input, select');
  addEventListener('keydown', e => {
    if (e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    if (inGame && !inGame()) return;
    e.preventDefault();
    setSlowMo('key', true);
  }, true);
  addEventListener('keyup', e => {
    if (e.code === 'KeyE') setSlowMo('key', false);
  }, true);
  addEventListener('blur', clearSlowMo);
  document.addEventListener?.('visibilitychange', () => { if (document.hidden) clearSlowMo(); });
  // Pause / menu principal ouverts : on coupe l'effet (pas de ralenti coincé),
  // la rampe de retour se termine proprement pendant la pause.
  let last = performance.now();
  const tick = now => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    if (slowMo.active() && inGame && !inGame()) clearSlowMo();
    slowMo.advance(dt); // rampe en temps réel, même roue gelée / en pause
    paint(); // timeScale suit aussi le gel de la roue
  };
  requestAnimationFrame(tick);
  paint();
  return slowMo;
}
