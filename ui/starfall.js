// Starfall weather: a twinkling star field with occasional shooting
// stars (meteors) streaking diagonally. Original procedural sky:
// static stars pulse on their own periods, meteors spawn on a timer
// scaled by intensity/speed, travel in a straight diagonal with a
// fading gradient tail, and die out. No accumulation, so the
// taskbar/icon toggles do not apply to this mode.
import { clipPrecipitation } from './precipitation-mask.js';

export const STARFALL_SIZE_MIN = 1;
export const STARFALL_SIZE_MAX = 4;
export const STARFALL_SIZE_DEFAULT = 2;
export const STARFALL_MAX_STARS = 340;
export const STARFALL_MAX_METEORS = 14;

export function clampStarfallSize(value) {
  const n = Number.isFinite(+value) ? +value : STARFALL_SIZE_DEFAULT;
  return Math.max(STARFALL_SIZE_MIN, Math.min(STARFALL_SIZE_MAX, n));
}

export function starCountFor(intensity, width, height) {
  const level = Number.isFinite(+intensity) ? Math.max(0, Math.min(100, +intensity)) : 65;
  if (!(width > 0) || !(height > 0) || level <= 0) return 0;
  return Math.min(STARFALL_MAX_STARS,
    Math.round(width * height / 8000 * level / 100));
}

export function createStar(rng = Math.random, width = 0, height = 0) {
  return {
    x: rng() * Math.max(1, width),
    y: rng() * Math.max(1, height) * 0.92,
    r: 0.6 + rng() * 1.3,
    phase: rng() * Math.PI * 2,
    twinkleRate: 0.5 + rng() * 1.8,
    alpha: 0.45 + rng() * 0.55,
    sparkle: rng() < 0.16,
  };
}

export function starAlpha(star, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * star.twinkleRate * Math.PI + star.phase);
  return star.alpha * (0.35 + 0.65 * pulse);
}

// A meteor spawns in the upper sky and streaks down-left (or, with a
// strong wind setting, tilts). Velocity/length/life are per-meteor;
// the size setting scales tail thickness and length at paint time.
export function createMeteor(rng = Math.random, width = 0, height = 0, time = 0) {
  const fromLeft = rng() < 0.72;
  const speed = 320 + rng() * 420;
  const drop = 0.38 + rng() * 0.22; // radians below horizontal; vy is always downward
  return {
    x: fromLeft ? width * (0.25 + rng() * 0.75) : width * rng() * 0.4,
    y: rng() * Math.max(1, height) * 0.34,
    vx: Math.cos(drop) * speed * (fromLeft ? -1 : 1),
    vy: Math.sin(drop) * speed,
    length: 90 + rng() * 160,
    age: 0,
    life: 0.75 + rng() * 0.85,
    bornAt: time,
    head: 0.8 + rng() * 0.5,
  };
}

// Advance a meteor; returns false when its life is over or it has left
// the area. Wind adds a horizontal bend to the streak direction.
export function stepMeteor(meteor, dt, { wind = 0, speed = 1, width = 0, height = 0 } = {}) {
  const step = dt * speed;
  meteor.age += step;
  meteor.x += (meteor.vx + wind * 1.4) * step;
  meteor.y += meteor.vy * step;
  if (meteor.age >= meteor.life) return false;
  if (width > 0 && (meteor.x < -meteor.length - 40 || meteor.x > width + meteor.length + 40)) return false;
  if (height > 0 && meteor.y > height + 60) return false;
  return true;
}

// Fade envelope: quick fade-in, long glide, quick fade-out.
export function meteorAlpha(meteor) {
  const t = meteor.life > 0 ? meteor.age / meteor.life : 1;
  if (t < 0.12) return t / 0.12;
  if (t > 0.82) return Math.max(0, (1 - t) / 0.18);
  return 1;
}

export function createStarfall() {
  let width = 0, height = 0, time = 0, ready = false, paused = false;
  let stars = [];
  let meteors = [];
  let spawnIn = 0.6;
  let size = STARFALL_SIZE_DEFAULT;
  let bottomHidden = false;

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    stars = [];
    meteors = [];
    ready = false;
    spawnIn = 0.6;
    time = 0;
  }

  function update(dt, settings) {
    size = clampStarfallSize(settings.starfallSize);
    paused = settings.paused === true;
    const running = settings.enabled && settings.weather === 'starfall' && !paused &&
      (settings.intensity ?? 0) > 0;
    if (!running) {
      // Paused (or intensity 0): clear stars/meteors instead of
      // freezing them mid-air (see fireflies.js).
      stars = [];
      meteors = [];
      ready = false;
      spawnIn = 0.6;
      return;
    }
    const speed = Math.max(0.25, Math.min(2.5, (settings.starfallSpeed ?? 100) / 100));
    const step = dt * speed;
    time += step;
    const target = starCountFor(settings.intensity, width, height);
    if (!ready) {
      ready = true;
      for (let i = stars.length; i < target; i++) stars.push(createStar(Math.random, width, height));
    }
    while (stars.length < target) stars.push(createStar(Math.random, width, height));
    if (stars.length > target) stars.length = target;
    // Meteor cadence: a few seconds between streaks at mid intensity,
    // denser as intensity/speed rise. First meteor comes quickly so
    // the mode reads immediately.
    spawnIn -= step;
    if (spawnIn <= 0 && meteors.length < STARFALL_MAX_METEORS) {
      meteors.push(createMeteor(Math.random, width, height, time));
      const level = Math.max(5, Math.min(100, settings.intensity ?? 65));
      spawnIn = (2.6 - level / 100 * 1.7) * (100 / Math.max(25, settings.starfallSpeed ?? 100)) *
        (0.7 + Math.random() * 0.6);
    }
    const wind = Number.isFinite(settings.wind) ? settings.wind : 0;
    let kept = 0;
    for (let i = 0; i < meteors.length; i++) {
      if (stepMeteor(meteors[i], step, { wind, speed: 1, width, height }))
        meteors[kept++] = meteors[i];
    }
    meteors.length = kept;
  }

  function paint(ctx, rectangles) {
    if (paused || (!stars.length && !meteors.length)) return;
    ctx.save();
    clipPrecipitation(ctx, rectangles, width, height);
    if (bottomHidden) {
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.rect(0, height - 48, width, 48);
      ctx.clip('evenodd');
    }
    ctx.lineCap = 'round';
    for (const star of stars) {
      const alpha = starAlpha(star, time);
      if (alpha <= 0.03) continue;
      // Slight dark halo behind the bright disc: keeps pale stars
      // readable on a bright wallpaper instead of washing out.
      const radius = star.r * (0.7 + alpha * 0.5) * Math.max(0.8, size / 2);
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillStyle = 'rgba(16, 20, 36, .45)';
      ctx.beginPath();
      ctx.arc(star.x, star.y, radius * 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#f4f6ff';
      ctx.beginPath();
      ctx.arc(star.x, star.y, radius, 0, Math.PI * 2);
      ctx.fill();
      if (star.sparkle) {
        const span = star.r * 4.2 * size;
        ctx.strokeStyle = 'rgba(244, 246, 255, .75)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(star.x - span, star.y);
        ctx.lineTo(star.x + span, star.y);
        ctx.moveTo(star.x, star.y - span);
        ctx.lineTo(star.x, star.y + span);
        ctx.stroke();
      }
    }
    for (const meteor of meteors) {
      const alpha = meteorAlpha(meteor);
      if (alpha <= 0.01) continue;
      const speed = Math.hypot(meteor.vx, meteor.vy) || 1;
      const tail = meteor.length * (0.7 + size * 0.3);
      const tx = meteor.x - meteor.vx / speed * tail;
      const ty = meteor.y - meteor.vy / speed * tail;
      const gradient = ctx.createLinearGradient(meteor.x, meteor.y, tx, ty);
      gradient.addColorStop(0, `rgba(255, 255, 255, ${0.95 * alpha})`);
      gradient.addColorStop(0.35, `rgba(207, 224, 255, ${0.55 * alpha})`);
      gradient.addColorStop(1, 'rgba(160, 190, 255, 0)');
      ctx.strokeStyle = gradient;
      ctx.lineWidth = Math.max(1, size * 1.15) * meteor.head;
      ctx.beginPath();
      ctx.moveTo(meteor.x, meteor.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      // Same slight dark halo around the meteor head (see stars).
      const headRadius = Math.max(1.1, size * 0.9) * meteor.head;
      ctx.globalAlpha = alpha * 0.45;
      ctx.fillStyle = 'rgba(16, 20, 36, .5)';
      ctx.beginPath();
      ctx.arc(meteor.x, meteor.y, headRadius * 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(meteor.x, meteor.y, headRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  return {
    resize,
    update,
    paint,
    clear() { stars = []; meteors = []; ready = false; spawnIn = 0.6; time = 0; },
    setBottomHidden: value => { bottomHidden = value === true; },
    active: () => stars.length > 0 || meteors.length > 0,
    fast: () => (stars.length > 0 || meteors.length > 0) && !paused,
    stats: () => ({ stars: stars.length, meteors: meteors.length, size }),
  };
}
