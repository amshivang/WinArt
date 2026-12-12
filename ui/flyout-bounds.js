// Size limits for a user-resized panel. Height is additionally capped at
// 95% of the work area it is restored on (see clampPanelBounds).
export const PANEL_MIN_WIDTH = 300;
export const PANEL_MAX_WIDTH = 560;
export const PANEL_MIN_HEIGHT = 420;

const clampNumber = (value, min, max) => Math.max(min, Math.min(max, value));

// Validate a persisted panel rectangle. Width/height are clamped to the
// panel limits here; position is validated against real displays in
// clampPanelBounds. Returns null for anything unusable.
export function sanitizePanelBounds(value) {
  if (!value || typeof value !== 'object') return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(clampNumber(width, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH)),
    height: Math.max(PANEL_MIN_HEIGHT, Math.round(height)),
  };
}

// Restore a persisted panel rectangle on a currently visible display.
// The display containing the rectangle's centre wins; the size is clamped
// to that display's work area (height to 95% of it) and the position is
// clamped fully inside the work area. A rectangle whose centre is on no
// display is off-screen (e.g. its monitor was unplugged) and returns null,
// so the caller falls back to tray flyout placement.
export function clampPanelBounds(value, workAreas) {
  const clean = sanitizePanelBounds(value);
  if (!clean || !Array.isArray(workAreas) || !workAreas.length) return null;
  const centre = { x: clean.x + clean.width / 2, y: clean.y + clean.height / 2 };
  const area = workAreas.find(candidate =>
    centre.x >= candidate.x && centre.x < candidate.x + candidate.width &&
    centre.y >= candidate.y && centre.y < candidate.y + candidate.height);
  if (!area) return null;
  const width = Math.min(clean.width, Math.max(1, area.width));
  const maxHeight = Math.max(1, Math.floor(area.height * 0.95));
  const height = Math.min(Math.max(clean.height, Math.min(PANEL_MIN_HEIGHT, maxHeight)), maxHeight);
  return {
    x: Math.round(clampNumber(clean.x, area.x, area.x + area.width - width)),
    y: Math.round(clampNumber(clean.y, area.y, area.y + area.height - height)),
    width,
    height,
  };
}

// Electron coordinates are device-independent pixels. Preserve a margin only
// when there is room for it; a full-height native window must start at the
// work area's top edge, not eight pixels below it.
export function flyoutBounds(area, full, anchor, size, gap = 8, fit = true) {
  const width = fit ? Math.min(size.width, Math.max(1, area.width - 2 * gap)) : size.width;
  const height = fit ? Math.min(size.height, Math.max(1, area.height - 2 * gap)) : size.height;
  const gx = Math.min(gap, Math.max(0, Math.floor((area.width - width) / 2)));
  const gy = Math.min(gap, Math.max(0, Math.floor((area.height - height) / 2)));
  const clamp = (v, start, span, extent, margin) =>
    Math.round(Math.max(start + margin, Math.min(v, start + span - extent - margin)));
  let x = anchor.x - width / 2;
  let y = anchor.y - height - gap;
  if (area.y > full.y) y = area.y + gy;
  else if (area.x > full.x) { x = area.x + gx; y = anchor.y - height / 2; }
  else if (area.width < full.width) { x = area.x + area.width - width - gx; y = anchor.y - height / 2; }
  return { x: clamp(x, area.x, area.width, width, gx),
    y: clamp(y, area.y, area.height, height, gy), width, height };
}
