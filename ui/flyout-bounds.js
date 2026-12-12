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
