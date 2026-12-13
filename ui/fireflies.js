// Fireflies weather: drifting glowing motes with a gentle pulse.
// Original procedural implementation following the rain/autumn engine
// pattern: overlay.js owns the canvas, this module owns the particles.
// No accumulation — motes wander the desktop area behind windows and
// never settle, so the taskbar/icon toggles do not apply to this mode.
import { clipPrecipitation } from './precipitation-mask.js';

const random = (min, max, rng = Math.random) => min + rng() * (max - min);
export const FIREFLIES_SIZE_MIN = 2;
export const FIREFLIES_SIZE_MAX = 9;
export const FIREFLIES_SIZE_DEFAULT = 4;
export const FIREFLIES_MAX_MOTES = 240;

export function clampFirefliesSize(value) {
  const n = Number.isFinite(+value) ? +value : FIREFLIES_SIZE_DEFAULT;
  return Math.max(FIREFLIES_SIZE_MIN, Math.min(FIREFLIES_SIZE_MAX, n));
}

// Target mote count for an intensity over an area, mirroring the rain
// target curve (area-scaled, capped) so density feels uniform.
export function fireflyCountFor(intensity, width, height) {
  const level = Number.isFinite(+intensity) ? Math.max(0, Math.min(100, +intensity)) : 65;
  if (!(width > 0) || !(height > 0) || level <= 0) return 0;
  return Math.min(FIREFLIES_MAX_MOTES,
    Math.round(width * height / 13000 * level / 100));
}

export function createFirefly(rng = Math.random, width = 0, height = 0) {
  const angle = rng() * Math.PI * 2;
  const speed = 6 + rng() * 16;
  return {
    x: rng() * Math.max(1, width),
    y: rng() * Math.max(1, height),
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed * 0.7,
    size: 0.7 + rng() * 0.8,
    phase: rng() * Math.PI * 2,
    pulseRate: 0.7 + rng() * 1.3,
    wobbleRate: 0.4 + rng() * 0.9,
    sway: 8 + rng() * 20,
    alpha: 0.55 + rng() * 0.45,
    variant: rng() < 0.65 ? 0 : 1, // 0 warm amber, 1 soft green-gold
  };
}

// One wander step: inertia plus a sine wobble, plus the shared wind
// slider as a gentle horizontal drift. Motes wrap at the edges so the
// field never empties against a wall. `time` is the engine clock (it
// only advances while the mode is running, so pausing freezes motes).
export function stepFirefly(fly, dt, { wind = 0, speed = 1, time = 0, width = 0, height = 0 } = {}) {
  const step = dt * speed;
  const wobbleX = Math.sin(time * fly.wobbleRate + fly.phase) * fly.sway;
  const wobbleY = Math.cos(time * fly.wobbleRate * 0.83 + fly.phase * 1.7) * fly.sway * 0.6;
  fly.x += (fly.vx + wobbleX + wind * 0.35) * step;
  fly.y += (fly.vy + wobbleY) * step;
  // Slow steering keeps the wander turning instead of pinning to a wall.
  fly.vx += Math.sin(time * 0.23 + fly.phase) * 2.2 * step;
  fly.vy += Math.cos(time * 0.19 + fly.phase * 2.1) * 1.8 * step;
  const drift = Math.hypot(fly.vx, fly.vy);
  if (drift > 34) { fly.vx *= 34 / drift; fly.vy *= 34 / drift; }
  if (width > 0) {
    if (fly.x < -24) fly.x += width + 48;
    else if (fly.x > width + 24) fly.x -= width + 48;
  }
  if (height > 0) {
    if (fly.y < -24) fly.y += height + 48;
    else if (fly.y > height + 24) fly.y -= height + 48;
  }
  return fly;
}

// Gentle pulse: each mote fades in and out on its own period, never
// flashing at full strength twice in the same beat.
export function fireflyGlow(fly, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * fly.pulseRate * Math.PI + fly.phase);
  return Math.max(0, Math.min(1, fly.alpha * (0.32 + 0.68 * pulse * pulse)));
}

const SPRITE_SIZE = 64;
function glowSprite(inner, mid) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = SPRITE_SIZE;
  const ctx = sprite.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.28, mid);
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  ctx.fillStyle = '#fff6d8';
  ctx.beginPath();
  ctx.arc(32, 32, 3.2, 0, Math.PI * 2);
  ctx.fill();
  return sprite;
}

export function createFireflies() {
  let width = 0, height = 0, time = 0, ready = false, paused = false;
  let motes = [];
  let size = FIREFLIES_SIZE_DEFAULT;
  let sprites = null;
  let bottomHidden = false;

  function spritesReady() {
    if (sprites) return sprites;
    sprites = [
      glowSprite('#ffe9a8', 'rgba(255, 190, 80, .55)'),
      glowSprite('#e6ffb0', 'rgba(170, 230, 120, .5)'),
    ];
    return sprites;
  }

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    motes = [];
    ready = false;
    time = 0;
  }

  function update(dt, settings) {
    size = clampFirefliesSize(settings.firefliesSize);
    paused = settings.paused === true;
    const running = settings.enabled && settings.weather === 'fireflies' && !paused &&
      (settings.intensity ?? 0) > 0;
    if (!running) {
      // Paused (or intensity 0): clear the airborne motes instead of
      // freezing them mid-air — paint() would otherwise keep drawing
      // the last field every frame while update() stands still.
      motes = [];
      ready = false;
      return;
    }
    const speed = Math.max(0.25, Math.min(2.5, (settings.firefliesSpeed ?? 100) / 100));
    const step = dt * speed;
    time += step;
    const target = fireflyCountFor(settings.intensity, width, height);
    if (!ready) {
      ready = true;
      for (let i = motes.length; i < target; i++) motes.push(createFirefly(Math.random, width, height));
    } else {
      while (motes.length < target) motes.push(createFirefly(Math.random, width, height));
    }
    if (motes.length > target) motes.length = target;
    const wind = Number.isFinite(settings.wind) ? settings.wind : 0;
    for (const fly of motes)
      stepFirefly(fly, step, { wind, speed: 1, time, width, height });
  }

  function paint(ctx, rectangles) {
    if (paused || !motes.length) return;
    const atlas = spritesReady();
    ctx.save();
    clipPrecipitation(ctx, rectangles, width, height);
    if (bottomHidden) {
      // Fullscreen covers the bottom strip: keep motes out of it, as the
      // other engines freeze bottom accumulation there.
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.rect(0, height - 48, width, 48);
      ctx.clip('evenodd');
    }
    // Slight dark halo first (normal compositing): a faint dark disc
    // behind each mote keeps the bright glow readable on a bright
    // wallpaper, where an additive glow alone would wash out.
    ctx.fillStyle = 'rgba(24, 26, 18, .20)';
    for (const fly of motes) {
      const glow = fireflyGlow(fly, time);
      if (glow <= 0.02) continue;
      const span = size * fly.size * 5.2 * (0.8 + glow * 0.35);
      ctx.globalAlpha = Math.min(1, glow + 0.25);
      ctx.beginPath();
      ctx.arc(fly.x, fly.y, span * 0.20, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const fly of motes) {
      const glow = fireflyGlow(fly, time);
      if (glow <= 0.02) continue;
      const span = size * fly.size * 5.2 * (0.8 + glow * 0.35);
      ctx.globalAlpha = glow;
      ctx.drawImage(atlas[fly.variant], fly.x - span / 2, fly.y - span / 2, span, span);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  return {
    resize,
    update,
    paint,
    clear() { motes = []; ready = false; time = 0; },
    setBottomHidden: value => { bottomHidden = value === true; },
    active: () => motes.length > 0,
    fast: () => motes.length > 0 && !paused,
    stats: () => ({ motes: motes.length, size }),
  };
}
