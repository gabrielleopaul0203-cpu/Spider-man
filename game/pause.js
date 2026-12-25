// SPIDERMAN : menu pause « à notre sauce » (toiles13, demande Léo-Paul).
// Le moteur ouvre toujours son <dialog> en pause (Échap, Start manette,
// bouton pause, sortie du pointer lock) : on y affiche NOTRE carte en
// français à la place de la carte « Paused » d'origine, et on réutilise ses
// actions (resume / reset / board) en cliquant ses boutons cachés, pour ne
// casser aucun chemin reprise / recommencer / classement. Le classement et
// les panneaux du moteur (article.race / article.panel) restent les siens.
import { settings } from './settings.js';
import { MODES } from './modes.js';

export const PAUSE_VERSION = 'v20261224-toiles33-shiketsu';

const pct = v => Math.round(v * 100) + ' %';
const mult = v => '×' + v.toFixed(2).replace(/0$/, '').replace('.', ',');

export function initPauseMenu({ onDefaultMode } = {}) {
  if (typeof document === 'undefined' || !document.body?.append) return null;
  const sv = (window.__sv ||= {});
  let dialog = null, ours = null, wasOpen = false;
  const controls = () => ours
    ? [...ours.querySelectorAll('button,input')].filter(el => el.getClientRects().length)
    : [];

  function build() {
    ours = document.createElement('article');
    ours.id = 'sv-pause';
    ours.setAttribute('aria-label', 'Menu pause Swing City');
    const v = settings.values;
    ours.innerHTML = `
      <div class="sv-pause-head">
        <img class="sv-pause-logo" src="./logo.webp?v=20261224-toiles33-shiketsu" alt="Logo Swing City" width="512" height="512">
        <div>
          <h2>Pause</h2>
          <p class="sv-pause-sub">SWING CITY · ${PAUSE_VERSION} · Échap / Start pour reprendre</p>
        </div>
      </div>
      <div class="sv-pause-actions">
        <button type="button" class="sv-resume" data-act="resume">▶ Reprendre</button>
        <button type="button" data-act="reset">↺ Recommencer</button>
        <button type="button" data-act="board">🏆 Classement</button>
        <button type="button" data-act="home">☰ Menu principal</button>
      </div>
      <section aria-label="Paramètres manette">
        <h3>🎮 Manette</h3>
        <div class="sv-row"><label for="sv-pad-sens">Sensibilité caméra</label>
          <div class="sv-ctl"><span class="sv-val" data-val="padSens">${mult(v.padSens)}</span><input id="sv-pad-sens" type="range" min="0.4" max="2" step="0.05" value="${v.padSens}" data-set="padSens"></div></div>
        <div class="sv-row"><label for="sv-pad-dead">Zone morte des sticks<small>Plus haut = sticks moins sensibles au centre</small></label>
          <div class="sv-ctl"><span class="sv-val" data-val="padDead">${pct(v.padDead)}</span><input id="sv-pad-dead" type="range" min="0.05" max="0.35" step="0.01" value="${v.padDead}" data-set="padDead"></div></div>
        <div class="sv-row"><label for="sv-pad-invert">Inverser l’axe Y caméra</label>
          <input id="sv-pad-invert" type="checkbox" class="sv-switch" data-set="padInvertY" ${v.padInvertY ? 'checked' : ''}></div>
        <div class="sv-row"><label for="sv-vibration">Vibrations</label>
          <input id="sv-vibration" type="checkbox" class="sv-switch" data-set="vibration" ${v.vibration ? 'checked' : ''}></div>
      </section>
      <section aria-label="Paramètres jeu">
        <h3>🕸️ Jeu</h3>
        <div class="sv-row"><label for="sv-mouse-sens">Sensibilité souris</label>
          <div class="sv-ctl"><span class="sv-val" data-val="mouseSens">${mult(v.mouseSens)}</span><input id="sv-mouse-sens" type="range" min="0.4" max="2" step="0.05" value="${v.mouseSens}" data-set="mouseSens"></div></div>
        <div class="sv-row"><label>Qualité graphique</label>
          <div class="sv-seg" role="group" aria-label="Qualité graphique">
            ${[['low', 'Basse'], ['auto', 'Auto'], ['high', 'Haute']].map(([q, label]) =>
              `<button type="button" data-quality="${q}" class="${v.quality === q ? 'on' : ''}" aria-pressed="${v.quality === q}">${label}</button>`).join('')}
          </div></div>
        <div class="sv-row"><label for="sv-music-vol">Volume musique</label>
          <div class="sv-ctl"><span class="sv-val" data-val="musicVol">${pct(v.musicVol)}</span><input id="sv-music-vol" type="range" min="0" max="1" step="0.05" value="${v.musicVol}" data-set="musicVol"></div></div>
        <div class="sv-row"><label for="sv-fx-vol">Volume effets</label>
          <div class="sv-ctl"><span class="sv-val" data-val="fxVol">${pct(v.fxVol)}</span><input id="sv-fx-vol" type="range" min="0" max="1" step="0.05" value="${v.fxVol}" data-set="fxVol"></div></div>
        <div class="sv-row"><label for="sv-show-help">Afficher l’aide des touches</label>
          <input id="sv-show-help" type="checkbox" class="sv-switch" data-set="showHelp" ${v.showHelp ? 'checked' : ''}></div>
        <div class="sv-row"><label for="sv-first-person">Vue première personne<small>Touche B, R3 manette ou bouton VUE téléphone</small></label>
          <input id="sv-first-person" type="checkbox" class="sv-switch" data-set="firstPerson" ${v.firstPerson ? 'checked' : ''}></div>
      </section>
      <section aria-label="Toile par défaut">
        <h3>Toile par défaut au démarrage</h3>
        <div class="sv-modes">
          ${MODES.map(m => `<button type="button" class="sv-mode ${v.defaultMode === m.id ? 'on' : ''}"
            data-mode="${m.id}" style="--c:${m.color}" aria-pressed="${v.defaultMode === m.id}">
            <img src="${m.icon}" alt=""><span>${m.name}</span></button>`).join('')}
        </div>
      </section>
      <p class="sv-credits"><span class="sv-ours-line">Swing City — créé par Léo-Paul</span><br>
        <span class="sv-ours-line">Version par Shiketsu</span><br>
        Base du jeu : <a href="https://github.com/earthtojake/swingverse" target="_blank" rel="noopener">Swingverse par earthtojake</a> (licence MIT)<br>
        Version ${PAUSE_VERSION}</p>`;

    const original = act => dialog?.querySelector(`article:first-child [data-do="${act}"]`);
    ours.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.act === 'home') {
        original('resume')?.click();               // dépause moteur…
        setTimeout(() => document.getElementById('hub-btn')?.click(), 30); // …puis menu principal
      } else if (btn.dataset.act) {
        original(btn.dataset.act)?.click();        // resume / reset / board natifs
      } else if (btn.dataset.quality) {
        settings.set('quality', btn.dataset.quality);
        refresh();
      } else if (btn.dataset.mode) {
        settings.set('defaultMode', btn.dataset.mode);
        onDefaultMode?.(btn.dataset.mode);
        refresh();
      }
    });
    ours.addEventListener('input', e => {
      const el = e.target;
      if (!el.dataset?.set) return;
      settings.set(el.dataset.set, el.type === 'checkbox' ? el.checked : Number(el.value));
      refresh(false);
    });
    // Le clavier du menu ne doit pas piloter le jeu (Échap reste au moteur).
    for (const t of ['keydown', 'keyup']) ours.addEventListener(t, e => {
      if (e.code !== 'Escape') e.stopPropagation();
      if (t === 'keydown' && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) {
        e.preventDefault();
        nav(e.code === 'ArrowDown' ? 2 : -2);
      }
    });
    return ours;
  }
  function refresh(rebuildValues = true) {
    if (!ours) return;
    const v = settings.values;
    for (const el of ours.querySelectorAll('[data-val]')) {
      const k = el.dataset.val;
      el.textContent = k === 'padDead' || k.endsWith('Vol') ? pct(v[k]) : mult(v[k]);
    }
    if (rebuildValues) for (const el of ours.querySelectorAll('[data-set]')) {
      const k = el.dataset.set;
      if (el.type === 'checkbox') el.checked = !!v[k]; else el.value = v[k];
    }
    for (const b of ours.querySelectorAll('[data-quality]')) {
      b.classList.toggle('on', v.quality === b.dataset.quality);
      b.setAttribute('aria-pressed', String(v.quality === b.dataset.quality));
    }
    for (const b of ours.querySelectorAll('[data-mode]')) {
      b.classList.toggle('on', v.defaultMode === b.dataset.mode);
      b.setAttribute('aria-pressed', String(v.defaultMode === b.dataset.mode));
    }
  }
  /* Navigation manette (croix/stick via gamepad.js, A/B natifs moteur) :
     step 0 = valider, ±1 = gauche/droite (ajuste un slider), ±2 = haut/bas. */
  function nav(step) {
    if (!ours || ours.hidden) return false;
    const list = controls();
    if (!list.length) return false;
    let i = list.indexOf(document.activeElement);
    if (i < 0) { list[0].focus(); return true; }
    const el = list[i];
    if (step === 0) {
      if (el.type === 'checkbox') { el.checked = !el.checked; el.dispatchEvent(new Event('input', { bubbles: true })); }
      else if (el.type !== 'range') el.click();
      return true;
    }
    if (Math.abs(step) === 1 && el.type === 'range') {
      const d = Number(el.step || 0.05) * step;
      el.value = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + d));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const dir = step > 0 ? 1 : -1;
    list[(i + dir + list.length) % list.length].focus();
    return true;
  }
  sv.pauseNav = nav;

  const tick = () => {
    requestAnimationFrame(tick);
    if (!dialog) dialog = document.querySelector('.ink-controls dialog.card, .ink-controls dialog');
    if (!dialog) { sv.pauseOpen = false; return; }
    const pauseCard = dialog.querySelector('article');
    const race = dialog.querySelector('article.race');
    const panel = dialog.querySelector('article.panel');
    const showOurs = dialog.open && pauseCard && !pauseCard.hidden &&
      (!race || race.hidden) && (!panel || panel.hidden);
    if (showOurs && !ours) {
      build();
      const held = dialog.querySelector('.cue.held');
      if (held) dialog.insertBefore(ours, held); else dialog.append(ours);
    }
    if (ours) ours.hidden = !showOurs;
    dialog.classList.toggle('sv-ours', !!showOurs);
    sv.pauseOpen = !!showOurs;
    if (showOurs && !wasOpen) {
      refresh();
      ours.querySelector('.sv-resume')?.focus({ preventScroll: true });
    }
    wasOpen = !!showOurs;
  };
  requestAnimationFrame(tick);
  return { nav, isOpen: () => !!sv.pauseOpen };
}
