// Seasonal screensaver page: the current wallpaper scene drawn full
// screen, with the active weather (snow, rain, leaves, fireflies,
// sakura petals, or a twinkling star field) and a clock. Exits on the
// first key press, click, or mouse movement after a short grace
// period. Under reduced motion it draws one static frame and only the
// clock text updates.

import { drawWallpaperScene, isValidTimeOfDay, isValidWallpaperScene, timeOfDayForDate } from './wallpaper.js';

export const SAVER_GRACE_MS = 700;

export function particleKindFor(weather, sceneId) {
  if (weather === 'fireflies') return 'fireflies';
  if (weather === 'sakura') return 'petals';
  if (weather === 'starfall') return 'stars';
  if (weather === 'autumn' || sceneId === 'autumn-hills') return 'leaves';
  if (weather === 'rain') return 'rain';
  return 'snow';
}

export function createParticles(width, height, count, kind, rng = Math.random) {
  const particles = [];
  for (let i = 0; i < count; i++) {
    particles.push({
      x: rng() * width,
      y: rng() * height,
      r: kind === 'leaves' || kind === 'petals' ? 5 + rng() * 6 : 1 + rng() * 2.6,
      vy: kind === 'rain' ? 420 + rng() * 260 :
        kind === 'stars' ? 0 :
        kind === 'fireflies' ? (rng() - .5) * 14 :
        22 + rng() * 42,
      vx: kind === 'fireflies' ? (rng() - .5) * 18 : 0,
      sway: 8 + rng() * 22,
      phase: rng() * 6.2832,
      rot: rng() * 6.2832,
      vrot: (rng() - .5) * 2.4,
      alpha: .55 + rng() * .45,
      len: 12 + rng() * 12,
    });
  }
  return particles;
}

export function stepParticle(particle, dt, width, height, kind = 'snow') {
  if (kind === 'stars') {
    particle.phase += dt * 2;
    return particle;
  }
  if (kind === 'fireflies') {
    particle.x += (particle.vx || 0) * dt +
      Math.sin(particle.phase + particle.y * .02) * particle.sway * dt;
    particle.y += (particle.vy || 0) * dt +
      Math.cos(particle.phase + particle.x * .015) * particle.sway * .6 * dt;
    if (particle.x > width + 12) particle.x = -12;
    if (particle.x < -12) particle.x = width + 12;
    if (particle.y > height + 12) particle.y = -12;
    if (particle.y < -12) particle.y = height + 12;
    return particle;
  }
  particle.y += particle.vy * dt;
  particle.x += Math.sin(particle.phase + particle.y * .015) * particle.sway * dt;
  particle.rot += particle.vrot * dt;
  if (particle.y > height + 18) {
    particle.y = -18;
    particle.x = Math.random() * width;
  }
  if (particle.x > width + 12) particle.x = -12;
  if (particle.x < -12) particle.x = width + 12;
  return particle;
}

export function initScreensaver() {
  const canvas = document.getElementById('saver-canvas');
  const clockEl = document.getElementById('saver-clock');
  const dateEl = document.getElementById('saver-date');
  if (!canvas || !clockEl || !dateEl) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const api = window.wintermas;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const startedAt = Date.now();
  const config = {
    scene: 'snowy-village',
    tod: timeOfDayForDate(),
    weather: 'snow',
  };
  let particles = [];
  let raf = 0;
  let lastTs = 0;

  function exit() {
    try { api?.exitScreensaver?.(); } catch { /* window is closing anyway */ }
  }

  function clockText() {
    const now = new Date();
    clockEl.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    dateEl.textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(innerWidth * dpr));
    canvas.height = Math.max(1, Math.round(innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const kind = particleKindFor(config.weather, config.scene);
    particles = createParticles(innerWidth, innerHeight,
      kind === 'rain' ? 90 : kind === 'stars' ? 180 : kind === 'fireflies' ? 70 : 130, kind);
    drawFrame(0);
  }

  function drawParticle(particle, kind) {
    ctx.globalAlpha = particle.alpha;
    if (kind === 'fireflies') {
      const pulse = .5 + .5 * Math.sin(particle.phase + particle.y * .02);
      const glow = particle.alpha * (.3 + .7 * pulse * pulse);
      ctx.globalAlpha = glow * .35;
      ctx.fillStyle = '#ffbe50';
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.r * 3.4 * (0.8 + glow * .4), 0, 6.2832);
      ctx.fill();
      ctx.globalAlpha = glow;
      ctx.fillStyle = '#fff6d8';
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.r * 1.1, 0, 6.2832);
      ctx.fill();
    } else if (kind === 'stars') {
      const tw = .35 + .65 * (.5 + .5 * Math.sin(particle.phase));
      ctx.globalAlpha = particle.alpha * tw;
      ctx.fillStyle = '#f4f6ff';
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.r * (0.7 + tw * .5), 0, 6.2832);
      ctx.fill();
    } else if (kind === 'petals') {
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.fillStyle = ['#f9d3e0', '#f6bfd2', '#fce9ef'][(((particle.phase * 10) | 0) % 3 + 3) % 3];
      ctx.beginPath();
      ctx.ellipse(0, 0, particle.r * .8, particle.r * 1.1, 0, 0, 6.2832);
      ctx.fill();
      ctx.restore();
    } else if (kind === 'rain') {
      ctx.strokeStyle = '#b8cdc2';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(particle.x, particle.y - particle.len);
      ctx.lineTo(particle.x, particle.y);
      ctx.stroke();
    } else if (kind === 'leaves') {
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.fillStyle = ['#b0714f', '#c08a5e', '#9a6248'][(((particle.phase * 10) | 0) % 3 + 3) % 3];
      ctx.beginPath();
      ctx.ellipse(0, 0, particle.r, particle.r * .55, 0, 0, 6.2832);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = '#f2f0e9';
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.r, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawFrame(dt) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    drawWallpaperScene(ctx, innerWidth, innerHeight, config.scene, config.tod);
    const kind = particleKindFor(config.weather, config.scene);
    for (const particle of particles) {
      if (dt > 0 && !motion.matches) stepParticle(particle, dt, innerWidth, innerHeight, kind);
      drawParticle(particle, kind);
    }
  }

  function tick(now) {
    const dt = lastTs ? Math.min(.05, (now - lastTs) / 1000) : 0;
    lastTs = now;
    drawFrame(dt);
    if (!motion.matches) raf = requestAnimationFrame(tick);
  }

  function applyConfig(next) {
    if (isValidWallpaperScene(next?.scene)) config.scene = next.scene;
    if (isValidTimeOfDay(next?.tod)) config.tod = next.tod;
    if (['snow', 'rain', 'autumn', 'fireflies', 'sakura', 'starfall'].includes(next?.weather))
      config.weather = next.weather;
    resize();
  }

  try { api?.onScreensaverConfig?.(applyConfig); } catch { /* older preload */ }
  try {
    void api?.settings?.().then(settings => {
      applyConfig({
        scene: settings?.wallpaperScene,
        tod: settings?.wallpaperTod === 'auto' || !isValidTimeOfDay(settings?.wallpaperTod)
          ? timeOfDayForDate() : settings.wallpaperTod,
        weather: settings?.weather,
      });
    }).catch(() => {});
  } catch { /* ignore */ }

  addEventListener('resize', resize);
  addEventListener('keydown', () => exit());
  addEventListener('mousedown', () => exit());
  addEventListener('touchstart', () => exit(), { passive: true });
  addEventListener('mousemove', () => {
    if (Date.now() - startedAt > SAVER_GRACE_MS) exit();
  });
  motion.addEventListener?.('change', () => {
    cancelAnimationFrame(raf);
    lastTs = 0;
    if (motion.matches) drawFrame(0);
    else raf = requestAnimationFrame(tick);
  });

  clockText();
  setInterval(clockText, 1000);
  resize();
  if (!motion.matches) raf = requestAnimationFrame(tick);
}

if (typeof document !== 'undefined' && document.getElementById?.('saver-canvas')) {
  initScreensaver();
}
