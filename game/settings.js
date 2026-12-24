// SPIDERMAN : paramètres du menu pause « à notre sauce » (toiles13).
// Persistés en localStorage, appliqués immédiatement, défauts = comportement
// d'avant toiles13. Le bundle lit window.__sv.settings (patch_game.py) :
// sensibilité/zone morte/inversion manette, sensibilité souris, vibrations,
// volumes musique/effets, qualité graphique.
export const SETTINGS_KEY = 'sv_settings_v1';
export const DEFAULT_SETTINGS = {
  padSens: 1,        // sensibilité caméra manette (x0,4 à x2)
  padInvertY: false, // inverser l'axe Y caméra manette
  padDead: 0.15,     // zone morte sticks (0,15 = 0,16 déplacement / 0,14 caméra natifs)
  vibration: true,   // vibrations manette
  mouseSens: 1,      // sensibilité souris (x0,4 à x2)
  quality: 'auto',   // auto | low | high (moteur)
  musicVol: 1,       // volume musique 0..1
  fxVol: 1,          // volume effets 0..1
  defaultMode: 'classic', // mode de toile au démarrage
  showHelp: true,    // aide des touches à l'écran
  firstPerson: false, // vue première personne (B / R3 / bouton VUE), défaut OFF
};
const MODES_OK = ['classic', 'zip', 'elastic', 'longue', 'double', 'filet', 'auto', 'para'];
const clamp = (v, a, b, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d;
};
export function normalizeSettings(raw = {}) {
  const d = DEFAULT_SETTINGS;
  return {
    padSens: clamp(raw.padSens, 0.4, 2, d.padSens),
    padInvertY: !!raw.padInvertY,
    padDead: clamp(raw.padDead, 0.05, 0.35, d.padDead),
    vibration: raw.vibration === undefined ? d.vibration : !!raw.vibration,
    mouseSens: clamp(raw.mouseSens, 0.4, 2, d.mouseSens),
    quality: ['auto', 'low', 'high'].includes(raw.quality) ? raw.quality : d.quality,
    musicVol: clamp(raw.musicVol, 0, 1, d.musicVol),
    fxVol: clamp(raw.fxVol, 0, 1, d.fxVol),
    defaultMode: raw.defaultMode === 'electric' ? 'auto' : (MODES_OK.includes(raw.defaultMode) ? raw.defaultMode : d.defaultMode),
    showHelp: raw.showHelp === undefined ? d.showHelp : !!raw.showHelp,
    firstPerson: !!raw.firstPerson,
  };
}
const browserStore = () => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};
/* Fabrique testable : storage = {getItem,setItem,removeItem} ou null. */
export function createSettings(storage = browserStore()) {
  let saved = null;
  try { saved = JSON.parse(storage?.getItem(SETTINGS_KEY) || 'null'); } catch {}
  if (!saved) {
    // Première fois : reprendre la qualité déjà choisie dans l'ancien menu.
    try {
      const q = storage?.getItem('swing-quality');
      if (q === 'low' || q === 'high') saved = { quality: q };
    } catch {}
  }
  const values = normalizeSettings(saved || {});
  const listeners = new Set();
  function apply(key) {
    try {
      const sv = (window.__sv ||= {});
      sv.settings = values;
      document.documentElement?.classList?.toggle('sv-hide-help', !values.showHelp);
      if (key === 'quality' || key === undefined) {
        // Qualité moteur : setter direct exposé par le bundle + persistance native.
        try {
          if (values.quality === 'auto') storage?.removeItem('swing-quality');
          else storage?.setItem('swing-quality', values.quality);
        } catch {}
        sv.setQuality?.(values.quality);
        if (sv.input) sv.input.quality = values.quality;
      }
      if (key === 'musicVol' || key === 'fxVol' || key === undefined) sv.applyVolumes?.();
    } catch {}
    for (const fn of listeners) { try { fn(values, key); } catch {} }
  }
  function set(key, value) {
    if (!(key in DEFAULT_SETTINGS)) return values;
    Object.assign(values, normalizeSettings({ ...values, [key]: value }));
    try { storage?.setItem(SETTINGS_KEY, JSON.stringify(values)); } catch {}
    apply(key);
    return values;
  }
  return {
    values,
    get: key => values[key],
    set,
    apply,
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
export const settings = createSettings();
export const getSettings = () => settings.values;
export const setSetting = (key, value) => settings.set(key, value);
settings.apply();
