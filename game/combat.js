// Prototype stub: combat/missions/shop are OUT of scope for Léo-Paul's prototype.
// game/webs.js only needs these four things from the original combat module:
//   stats().reach  -> fixed web reach (140 m, the base reach from aim.js)
//   P.defeated     -> always false (no enemies, no defeat)
//   rig()          -> null, so the arm-aiming pose is skipped; the game's own
//                     swing animation still poses the arms when engine-bound.
//   addPose(fn)    -> run the webs pose tick each frame (hold timers etc.)
export const P = { defeated: false };
export const stats = () => ({ reach: 140 });
export const rig = () => null;
export function addPose(fn) {
  const loop = () => { try { fn(); } catch {} requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
