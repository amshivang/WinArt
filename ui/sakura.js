// Sakura weather: falling cherry petals with flutter and sway.
// Original procedural petals (a notched teardrop, drawn per petal) in
// the autumn engine's pattern: soft fall, sine sway, tumble/flip, and
// the shared wind slider. Petals are airborne only — they drift off the
// bottom instead of settling, so taskbar/icon toggles do not apply.
import { clipPrecipitation } from './precipitation-mask.js';

export const SAKURA_SIZE_MIN = 8;
export const SAKURA_SIZE_MAX = 24;
export const SAKURA_SIZE_DEFAULT = 12;
export const SAKURA_MAX_PETALS = 200;

export function clampSakuraSize(value) {
  const n = Number.isFinite(+value) ? +value : SAKURA_SIZE_DEFAULT;
  return Math.max(SAKURA_SIZE_MIN, Math.min(SAKURA_SIZE_MAX, n));
}

export function sakuraCountFor(intensity, width, height) {
  const level = Number.isFinite(+intensity) ? Math.max(0, Math.min(100, +intensity)) : 65;
  if (!(width > 0) || !(height > 0) || level <= 0) return 0;
  return Math.min(SAKURA_MAX_PETALS,
    Math.round(width * height / 15000 * level / 100));
}

export function createPetal(rng = Math.random, width = 0, height = 0, y = undefined) {
  return {
    x: rng() * Math.max(1, width),
    y: y ?? rng() * Math.max(1, height),
    vy: 26 + rng() * 42,
    sway: 22 + rng() * 38,
    swayRate: 0.7 + rng() * 1.1,
    phase: rng() * Math.PI * 2,
    angle: rng() * Math.PI * 2,
    spin: (rng() - 0.5) * 2.4,
    flip: rng() * Math.PI * 2,
    flipRate: 0.8 + rng() * 1.8,
    sizeMul: 0.65 + rng() * 0.7,
    variant: Math.floor(rng() * 3),
    alpha: 0.78 + rng() * 0.22,
  };
}

// One fall step: gravity-soft constant fall, sine sway growing with
// height fallen, flutter (flip) and slow tumble, plus wind drift.
// Returns false once the petal has left the bottom area.
export function stepPetal(petal, dt, { wind = 0, speed = 1, time = 0, width = 0, height = 0 } = {}) {
  const step = dt * speed;
  petal.y += petal.vy * step;
  petal.x += (Math.sin(time * petal.swayRate + petal.phase) * petal.sway +
    wind * 0.9) * step;
  petal.angle += petal.spin * step;
  petal.flip += petal.flipRate * step;
  if (width > 0) {
    if (petal.x < -30) petal.x += width + 60;
    else if (petal.x > width + 30) petal.x -= width + 60;
  }
  return height > 0 && petal.y > height + 30 ? false : true;
}

const PETAL_SHADES = ['#f9d3e0', '#f6bfd2', '#fce9ef'];

// A cherry petal: a rounded teardrop, wide toward the tip, with the
// signature notch split at the tip and a faint centre vein. Drawn in
// a unit box (-0.5..0.5) scaled by size, flipped by the flutter phase
// so it reads as tumbling paper rather than a falling ellipse.
export function drawPetal(ctx, petal, size, time) {
  const s = size * petal.sizeMul;
  const w = s * 0.92;
  const h = s * 1.35;
  const flipScale = 0.3 + 0.7 * Math.abs(Math.cos(petal.flip));
  ctx.save();
  ctx.translate(petal.x, petal.y);
  ctx.rotate(petal.angle);
  ctx.scale(flipScale, 1);
  ctx.globalAlpha = petal.alpha;
  // Two-lobed tip: the notch apex sits well below the lobe tips
  // (-h*0.28 vs -h*0.50) so the signature cherry-petal split reads
  // clearly at small sizes instead of a faint nick.
  ctx.beginPath();
  ctx.moveTo(0, -h * 0.28);
  ctx.lineTo(w * 0.15, -h * 0.50);
  ctx.bezierCurveTo(w * 0.34, -h * 0.52, w * 0.5, -h * 0.34, w * 0.5, -h * 0.08);
  ctx.bezierCurveTo(w * 0.5, h * 0.22, w * 0.26, h * 0.46, 0, h * 0.52);
  ctx.bezierCurveTo(-w * 0.26, h * 0.46, -w * 0.5, h * 0.22, -w * 0.5, -h * 0.08);
  ctx.bezierCurveTo(-w * 0.5, -h * 0.34, -w * 0.34, -h * 0.52, -w * 0.15, -h * 0.50);
  ctx.closePath();
  ctx.fillStyle = PETAL_SHADES[petal.variant % PETAL_SHADES.length];
  ctx.fill();
  ctx.strokeStyle = 'rgba(196, 110, 145, .45)';
  ctx.lineWidth = Math.max(0.6, s * 0.05);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, h * 0.46);
  ctx.quadraticCurveTo(w * 0.08, 0, 0, -h * 0.18);
  ctx.strokeStyle = 'rgba(214, 140, 170, .5)';
  ctx.stroke();
  ctx.restore();
  ctx.globalAlpha = 1;
}

export function createSakura() {
  let width = 0, height = 0, time = 0, ready = false, paused = false;
  let petals = [];
  let fraction = 0;
  let size = SAKURA_SIZE_DEFAULT;
  let bottomHidden = false;

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    petals = [];
    fraction = 0;
    ready = false;
    time = 0;
  }

  function update(dt, settings) {
    size = clampSakuraSize(settings.sakuraSize);
    paused = settings.paused === true;
    const running = settings.enabled && settings.weather === 'sakura' && !paused &&
      (settings.intensity ?? 0) > 0;
    if (!running) {
      // Paused (or intensity 0): clear airborne petals instead of
      // freezing them mid-air (see fireflies.js).
      petals = [];
      fraction = 0;
      ready = false;
      return;
    }
    const speed = Math.max(0.25, Math.min(2.5, (settings.sakuraSpeed ?? 100) / 100));
    const step = dt * speed;
    time += step;
    const target = sakuraCountFor(settings.intensity, width, height);
    if (!ready) {
      ready = true;
      for (let i = petals.length; i < Math.round(target * 0.7); i++)
        petals.push(createPetal(Math.random, width, height));
    }
    fraction += step * (4 + target * 0.09);
    while (fraction >= 1) {
      fraction--;
      if (petals.length < target) petals.push(createPetal(Math.random, width, height, -24));
    }
    if (petals.length > target) petals.length = target;
    const wind = Number.isFinite(settings.wind) ? settings.wind : 0;
    let kept = 0;
    for (let i = 0; i < petals.length; i++) {
      if (stepPetal(petals[i], step, { wind, speed: 1, time, width, height }))
        petals[kept++] = petals[i];
    }
    petals.length = kept;
  }

  function paint(ctx, rectangles) {
    if (paused || !petals.length) return;
    ctx.save();
    clipPrecipitation(ctx, rectangles, width, height);
    if (bottomHidden) {
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.rect(0, height - 48, width, 48);
      ctx.clip('evenodd');
    }
    for (const petal of petals) drawPetal(ctx, petal, size, time);
    ctx.restore();
  }

  return {
    resize,
    update,
    paint,
    clear() { petals = []; fraction = 0; ready = false; time = 0; },
    setBottomHidden: value => { bottomHidden = value === true; },
    active: () => petals.length > 0,
    fast: () => petals.length > 0 && !paused,
    stats: () => ({ petals: petals.length, size }),
  };
}
