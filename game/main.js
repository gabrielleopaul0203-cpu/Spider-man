// Point d'entree : missions, ennemis, combat, boutique et costumes. Se branche sur le jeu une fois charge.
import { sv, on, emit } from './util.js';
import { load, state, commit } from './save.js';
import * as fx from './fx.js';
import * as En from './enemies.js';
import * as Cb from './combat.js';
import './webs.js';
import './mp.js';
import './story.js';
import * as Ms from './missions.js';
import * as Hud from './hud.js';
import * as Suit from './suit.js';
import * as Shop from './shop.js';

let booted = false, last = 0, acc = 0;
const P = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ok: true };

function gameReady() {
  const s = sv();
  return !!(s && s.ctl && s.camera && s.scene && s.input && s.T && s.wardrobe);
}
function playing() {
  const s = sv(), dawn = document.getElementById('dawn'), hub = document.getElementById('hub');
  if (!booted || !s?.ctl || !s.input || s.input.paused) return false;
  if (dawn && !dawn.classList.contains('ready') && !dawn.hidden) return false;
  if (hub && !hub.hidden) return false;
  const shop = document.getElementById('sv-shop'); if (shop?.classList.contains('on')) return false;
  return true;
}
window.__svPlaying = () => booted && playing();

function boot() {
  load();
  fx.init(); En.init(); Cb.init(); Ms.init(); Hud.init({ skip: () => Ms.nextOffer() }); Shop.init();
  const base = sv().beforeRender;
  sv().beforeRender = (a, b) => { base?.(a, b); window.__camHook?.(); };
  Cb.setRespawnProvider(() => Ms.respawnPoint());
  addEventListener('keydown', e => {
    if (e.code === 'KeyK' && !e.repeat && playing() && !e.target?.matches?.('input,textarea,select')) { Ms.nextOffer(); e.preventDefault(); }
  });
  booted = true;
  sv().game = { fx, En, Cb, Ms, Hud, Suit, Shop, state, step: stepOnce, P };
  Suit.apply(state().suit);
}

function stepOnce(dt) {
  const { ctl } = sv();
  P.x = ctl.position.x; P.y = ctl.position.y; P.z = ctl.position.z;
  P.vx = ctl.velocity.x; P.vy = ctl.velocity.y; P.vz = ctl.velocity.z; P.ok = !Cb.P.defeated;
  Cb.update(dt); En.update(dt, P); Ms.update(dt, P); fx.update(dt);
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!booted) { if (gameReady()) boot(); else return; }
  const dt = Math.min(0.05, Math.max(0, (now - (last || now)) / 1000)); last = now;
  const play = playing();
  if (play) stepOnce(dt);
  Hud.update(dt, play ? Ms.hudInfo() : null, play);
  Suit.watchAvatar(dt, Shop.trialId() || undefined);
}
requestAnimationFrame(frame);
