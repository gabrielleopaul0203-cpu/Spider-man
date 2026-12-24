// SPIDERMAN : point d'entrée des modules ajoutés (deux toiles, roue des modes).
import webs from './webs.js';
import { initWheel, cycleMode, flashMsg, setMode } from './modes.js';
import { initGamepad } from './gamepad.js';
import { settings } from './settings.js';
import { initPauseMenu } from './pause.js';
import { initSlowMo, setSlowMo } from './slowmo.js';
import { initPhone } from './phone.js';
import { initFirstPerson } from './firstperson.js';

initWheel();   // roue des toiles (Tab maintenu / bouton TOILES tactile)
settings.apply();                       // paramètres menu pause (toiles13)
setMode(settings.get('defaultMode'));   // toile par défaut au démarrage
initPauseMenu({ onDefaultMode: id => setMode(id) }); // menu Échap « à notre sauce »

/* Vue première personne (toiles32) : B clavier / R3 manette / bouton VUE
   téléphone. Défaut OFF, vue normale strictement inchangée quand éteinte. */
const firstPerson = initFirstPerson({
  settings,
  inGame: () => { const h = hubEl(); return (!h || h.hidden) && !window.__sv?.pauseOpen; },
  toast: text => flashMsg(text),
});

/* Manette (toiles12 + toiles13) : déplacement/caméra/saut/pause = support
   natif du moteur ; ici LT/RT = toiles gauche/droite, LB = roue figée au
   stick droit, RB maintenu = spider-sense (ralenti), B toile tenue = bond,
   croix = changer de toile, A dans le menu = Jouer, navigation pause. */
const hubEl = () => document.getElementById('hub');
initGamepad({
  press: webs.press,
  release: webs.release,
  slotSrc: key => webs.S[key]?.held ? webs.S[key].src : null,
  wheelOpen: () => window.__sv?.wheel?.open() ?? false,
  wheelClose: select => window.__sv?.wheel?.close(select),
  wheelAim: (dx, dy) => window.__sv?.wheel?.aim(dx, dy),
  wheelIsOpen: () => !!window.__sv?.wheel?.isOpen(),
  cycle: cycleMode,
  leap: () => webs.leap(),
  onBLeapHeld: on => { (window.__sv ||= {}).padBLeapHeld = on; },
  slowMo: on => setSlowMo('pad', on),
  pauseOpen: () => !!window.__sv?.pauseOpen,
  inviteOpen: () => !!window.__sv?.inviteOpen,
  pauseNav: step => window.__sv?.pauseNav?.(step),
  inGame: () => { const h = hubEl(); return !h || h.hidden; },
  hubOpen: () => { const h = hubEl(); return !!h && !h.hidden; },
  play: () => document.getElementById('hub-play')?.click(),
  toast: text => flashMsg(text),
  toggleView: () => firstPerson?.toggle(),
});

/* Spider-sense clavier (toiles13) : E maintenu = monde très ralenti.
   E était libre (no-key-e depuis toiles6) ; aucune touche existante changée. */
initSlowMo({
  inGame: () => {
    const h = hubEl();
    return (!h || h.hidden) && !window.__sv?.input?.paused && !window.__sv?.pauseOpen;
  },
});

/* Mode téléphone (toiles24) : couche strictement tactile, inactive sur
   PC/tablette/manette. Bouton SENS maintenu = sens d'araignée. */
initPhone({ setSlowMo, settings, toggleView: () => firstPerson?.toggle(), isFirstPerson: () => !!firstPerson?.isOn() });

// "Playing" for the webs module: game loaded, menu hidden, not paused, loading done.
window.__svPlaying = () => {
  const sv = window.__sv;
  if (!sv || !sv.ctl || !sv.input || sv.input.paused) return false;
  const hub = document.getElementById('hub');
  if (hub && !hub.hidden) return false;
  const dawn = document.getElementById('dawn');
  if (dawn && !dawn.hidden && !dawn.classList.contains('ready')) return false;
  return true;
};

/* ---------- Déplacement AZERTY + QWERTY ----------
   Le moteur lit les positions physiques WASD (e.code) : sur un clavier
   AZERTY français, avancer est donc la touche étiquetée Z et gauche la
   touche Q (ZQSD), alors que l'aide d'origine annonce « WASD ». Un joueur
   qui suit l'aide à la lettre appuie sur W (position KeyZ, ignorée) et A
   (position KeyQ = plongeon) : il ne peut pas se déplacer.
   Correctif : on traduit la LETTRE tapée (e.key) en position moteur, donc
   ZQSD et WASD marchent tous les deux, sur les deux claviers. Le plongeon
   reste sur Ctrl (et l'aide l'annonce). */
const MOVE_BY_LETTER = { z: 'KeyW', w: 'KeyW', q: 'KeyA', a: 'KeyA', s: 'KeyS', d: 'KeyD' };
const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyZ']);
const typing = e => e.target?.isContentEditable || e.target?.matches?.('textarea, input, select');
function remapMove(e) {
  if (e.__svRemap || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
  const hub = document.getElementById('hub');
  if (hub && !hub.hidden) return;                    // menu ouvert : clavier au menu
  if (!MOVE_CODES.has(e.code)) return;
  const code = MOVE_BY_LETTER[String(e.key || '').toLowerCase()];
  if (!code) return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  const fwd = new KeyboardEvent(e.type, { code, key: e.key, bubbles: true, cancelable: true, repeat: e.repeat });
  fwd.__svRemap = true;
  dispatchEvent(fwd);
}
addEventListener('keydown', remapMove, true);
addEventListener('keyup', remapMove, true);

/* ---------- Espace = saut, jamais une toile ----------
   Le zip natif sur Espace en l'air est déjà coupé dans le bundle
   (no-air-zip), E ne fait plus de toile (no-key-e), et les toiles ne partent
   que des clics gauche/droit. Reste un piège : si un bouton du jeu a le
   focus (Menu, musique...), Espace l'active au lieu de sauter, et le moteur
   ignore Espace sur un bouton. En jeu, on retire le focus et on renvoie un
   vrai Espace au moteur : saut, rien d'autre. */
function spaceJump(e) {
  if (e.code !== 'Space' || e.__svSpace || typing(e)) return;
  if (!window.__svPlaying?.()) return;              // menu ouvert : clavier au menu
  if (!e.target?.matches?.('button')) return;       // cas normal : le moteur gère déjà
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  e.target.blur?.();
  const fwd = new KeyboardEvent(e.type, { code: 'Space', key: ' ', bubbles: true, cancelable: true, repeat: e.repeat });
  fwd.__svSpace = true;
  dispatchEvent(fwd);
}
addEventListener('keydown', spaceJump, true);
addEventListener('keyup', spaceJump, true);
