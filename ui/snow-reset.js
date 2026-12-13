// Pure snow-reset state clearing. Extracted from overlay.js so the
// reset behaviour is unit-testable without a canvas: resetting snow
// must clear *every* piece of accumulated snow state — window piles,
// ground/taskbar profile, icon piles, falling particles, powder
// accents, gifts, the plough, and crucially ALL snowballs, whether
// they were made with "Make a snowball", gathered with the shortcut
// (Alt+Shift+B), rolled from a snowbank, stacked into a snowman, or
// being carried by the plough. The overlay passes its live state
// object in and adopts the returned array fields.

export function clearSnowAccumulation(state) {
  if (!state || typeof state !== 'object') return state;

  // Accumulation: window piles, the ground/taskbar profile and its
  // cached raster, desktop-icon piles, and held window-drag state.
  state.piles?.clear?.();
  if (state.ground && state.ground.profile?.fill) state.ground.profile.fill(0);
  if (state.ground) state.ground.raster = undefined;
  state.iconPiles?.clear?.();
  state.pendingFullscreenSnow?.length !== undefined && (state.pendingFullscreenSnow.length = 0);
  state.movingWindowHoldUntil?.clear?.();

  // Every snowball goes, through whichever handle it is reachable by:
  // the balls list itself (made / gathered / rolled / stacked seats),
  // the grabbed ball (rolled or thrown right now), and the plough's
  // carried list (swept up on the bottom edge). Clearing only the
  // piles left those behind on screen.
  state.balls = [];
  state.grabbed = undefined;
  if (state.plough) state.plough = undefined;
  state.santaPendingSnowmen?.clear?.();

  // Transient snow art and actors tied to the accumulation.
  state.particles = [];
  state.accents = [];
  state.gifts = [];
  state.fraction = 0;
  state.nextSantaVisitAt = 0;
  return state;
}
