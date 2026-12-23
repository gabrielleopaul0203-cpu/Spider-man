// Sauvegarde du heros (progression, credits, ameliorations, costumes) dans le stockage du jeu.
// La cle commence par "swing-" : la synchro Google du menu la recopie automatiquement dans le compte.
const KEY = 'swing-hero';
const defaults = () => ({
  v: 1, coins: 0, missionsOn: true,
  up: { swing: 0, health: 0, damage: 0, energy: 0, range: 0 },
  webs: ['normal'], web: 'normal',
  suits: ['none'], suit: 'none',
  done: { heist: 0, rescue: 0, race: 0, stolen: 0, chase: 0 }, total: 0, kos: 0, streak: 0,
  best: { race: 0 },
  story: { ch: 0, step: 0, chapters: [] },   // mode histoire : chapitre en cours, étape, chapitres terminés
});
// Drapeaux de session (jamais écrits dans la sauvegarde) : le mode histoire coupe les missions libres.
export const flags = { story: false, storyInfo: null };
function merge(base, src) {
  if (!src || typeof src !== 'object') return base;
  for (const k in base) {
    const b = base[k], s = src[k];
    if (s === undefined || s === null) continue;
    if (Array.isArray(b)) { if (Array.isArray(s)) base[k] = s.filter(x => typeof x === 'string'); }
    else if (typeof b === 'object') base[k] = merge(b, s);
    else if (typeof b === typeof s) base[k] = s;
  }
  return base;
}
let st = null, timer = 0;
export function load() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  st = merge(defaults(), raw);
  if (!st.webs.includes('normal')) st.webs.unshift('normal');
  if (!st.suits.includes('none')) st.suits.unshift('none');
  if (!st.webs.includes(st.web)) st.web = 'normal';
  if (!st.suits.includes(st.suit)) st.suit = 'none';
  return st;
}
export const state = () => st || load();
export function commit(now = false) {
  const go = () => { timer = 0; try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
  if (now) { clearTimeout(timer); go(); } else if (!timer) timer = setTimeout(go, 500);
}
addEventListener('pagehide', () => commit(true));
document.addEventListener('visibilitychange', () => document.hidden && commit(true));
