import { initWallpaperPanel } from './wallpaper.js';
import { STYLE_PRESETS, presetSettingsPatch, withManualPresetClear } from './styles-presets.js';
import { initFolderThemesPanel } from './folder-themes.js';
import { createAmbientController, isValidAmbientMode } from './ambient.js';

const id = name => document.getElementById(name);
const toggle = id('toggle');
const menu = id('menu');
const widget = document.querySelector('.widget');
const title = document.querySelector('.title');
const swatch = document.querySelector('.swatch');
const decor = document.querySelector('.decor');
const taskbarLabel = document.querySelector('#taskbar-option > span');
const weatherInputs = document.querySelectorAll('input[name=weather]');
const controls = {
  enabled: id('enabled'),
  startup: id('startup'),
  options: id('options'),
  snow: id('snow'),
  taskbar: id('taskbar'),
  'icon-weather': id('icon-weather'),
  'icon-weather-option': id('icon-weather-option'),
  'bottom-edge-exclude-apps': id('bottom-edge-exclude-apps'),
  'snow-diameter': id('snow-diameter'),
  'snow-diameter-value': id('snow-diameter-value'),
  'snow-diameter-label': id('snow-diameter-label'),
  'reset-values': id('reset-values'),
  'reset-label': id('reset-label'),
  intensity: id('intensity'),
  'intensity-value': id('intensity-value'),
  wind: id('wind'),
  'wind-value': id('wind-value'),
  speed: id('speed'),
  'speed-value': id('speed-value'),
  'fall-label': id('fall-label'),
  'speed-label': id('speed-label'),
  'icon-weather-label': id('icon-weather-label'),
  'snow-actions': id('snow-actions'),
  'autumn-actions': id('autumn-actions'),
  'taskbar-option': id('taskbar-option'),
  'snow-diameter-option': id('snow-diameter-option'),
  'bottom-app-controls': id('bottom-app-controls'),
  lights: id('lights'),
  'light-color': id('light-color'),
  message: id('message'),
};
// Mode-irrelevant action sections are hidden outright (display:none via
// the hidden attribute), never merely disabled: Rain shows no borrowed
// snow actions, Decorations is Snow-day only. The buttons stay in the DOM
// (hidden per mode), so the main-process smoke test still counts all 9.
const checkedWeather = () => [...weatherInputs].find(input => input.checked)?.value;
const weatherList = [...weatherInputs];
function syncWeatherTabindex() {
  const active = weatherList.find(input => input.checked) ?? weatherList[0];
  for (const input of weatherList) input.tabIndex = input === active ? 0 : -1;
}
syncWeatherTabindex();
if (!swatch || !decor || !taskbarLabel)
  report(new Error('Panel decoration elements are missing.'));
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let transitioning = false;
// v1.1 controllers (initialised below, before the first settings pull).
let currentV11Settings = {};
let wallpaperPanel = null;
let folderPanel = null;
const ambient = createAmbientController();

const WEATHERS = ['snow', 'rain', 'autumn', 'fireflies', 'sakura', 'starfall'];

function paint(key) {
  const el = controls[key];
  if (!el) return;
  const min = +el.min, max = +el.max, value = +el.value;
  // Guard the fill against non-finite / out-of-range programmatic values:
  // a missing settings key must not write calc(NaN%) and wipe the track.
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;
  const pct = Math.min(100, Math.max(0,
    ((Number.isFinite(value) ? value : min) - min) / (max - min) * 100));
  const pos = p => `calc(${p}% + ${(.5 - p / 100) * 16}px)`;
  const mid = min < 0 && max > 0 ? (-min / (max - min)) * 100 : 0;
  el.style.setProperty('--a', mid === 0 ? '0%' : pos(Math.min(mid, pct)));
  el.style.setProperty('--b', pos(Math.max(mid, pct)));
}
// Wind reads as magnitude + direction ("15 →"), never a bare percent;
// the arrow sits at the value's right edge, where the eye lands.
function formatWind(value) {
  const v = Math.round(+value);
  if (!Number.isFinite(v) || v === 0) return '0';
  return v > 0 ? v + ' →' : -v + ' ←';
}
function windText(value) {
  const v = Math.round(+value);
  if (!Number.isFinite(v) || v === 0) return '0, no wind';
  return v > 0 ? v + ' to the right' : -v + ' to the left';
}
function syncSwatch() {
  if (!swatch) return;
  const value = controls.lights.value;
  if (value.startsWith('#')) { swatch.dataset.palette = 'custom'; swatch.style.setProperty('--custom', value); }
  else swatch.dataset.palette = value;
}

/* ---- Header weather scene (the panel's one signature detail) ---- */
// The desktop in miniature: a framed 72x32 viewport with a taskbar
// horizon at y=26 and accumulation below it. The scene reports live
// state — intensity scales accumulation height and particle count, size
// scales the marks, wind slants and drifts them (sign included), speed
// scales their fall, and accumulation disappears when the taskbar toggle
// is off. Particles are reseeded only on a mode switch, so slider input
// never makes the scene jump. Under reduced motion a single static frame
// is drawn (seeded spread through the whole frame) and no loop runs.
const sceneCanvas = id('mode-scene');
const sceneCtx = sceneCanvas?.getContext('2d');
const SCENE_W = 72, SCENE_H = 32;
const SCENE_HORIZON = 26;
const sceneRand = (a, b) => a + Math.random() * (b - a);
const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
let sceneMode = 'snow';
let sceneIntensity = 65;
let sceneSpeed = 100;
let sceneWind = 15;
let sceneSize = 5;
let sceneTaskbar = true;
let sceneFalling = true;
let sceneParticles = [];
let sceneMeteor = null;
let sceneRaf = 0;
let sceneLast = 0;
function seedSceneMeteor() {
  sceneMeteor = { x: sceneRand(20, SCENE_W - 4), y: sceneRand(1, 7),
    vx: -sceneRand(26, 38), vy: sceneRand(14, 20), age: 0, life: sceneRand(1.4, 2.2) };
}
function seedScene() {
  sceneParticles = [];
  sceneMeteor = null;
  if (sceneMode === 'snow') {
    for (let i = 0; i < 16; i++)
      sceneParticles.push({ x: sceneRand(0, SCENE_W), y: sceneRand(0, SCENE_HORIZON),
        r: sceneRand(1.2, 2.2), a: sceneRand(.55, 1), p: sceneRand(0, 6.28), v: sceneRand(5, 11) });
  } else if (sceneMode === 'rain') {
    for (let i = 0; i < 16; i++)
      sceneParticles.push({ x: sceneRand(0, SCENE_W + 8), y: sceneRand(0, SCENE_HORIZON),
        p: sceneRand(0, 6.28), v: sceneRand(30, 52), l: sceneRand(7, 10), a: sceneRand(.65, .9) });
  } else if (sceneMode === 'fireflies') {
    for (let i = 0; i < 12; i++)
      sceneParticles.push({ x: sceneRand(2, SCENE_W - 2), y: sceneRand(2, SCENE_HORIZON - 2),
        vx: sceneRand(-4, 4), vy: sceneRand(-3, 3), p: sceneRand(0, 6.28),
        pr: sceneRand(.7, 1.8), a: sceneRand(.6, 1) });
  } else if (sceneMode === 'sakura') {
    const cols = ['#f9d3e0', '#f6bfd2', '#fce9ef'];
    for (let i = 0; i < 7; i++)
      sceneParticles.push({ x: sceneRand(3, SCENE_W - 3), y: sceneRand(0, SCENE_HORIZON),
        r: sceneRand(0, 6.28), vr: sceneRand(-1.8, 1.8), p: sceneRand(0, 6.28),
        v: sceneRand(6, 10), c: cols[i % cols.length], a: sceneRand(.8, 1) });
  } else if (sceneMode === 'starfall') {
    for (let i = 0; i < 16; i++)
      sceneParticles.push({ x: sceneRand(0, SCENE_W), y: sceneRand(0, SCENE_HORIZON),
        r: sceneRand(.7, 1.5), p: sceneRand(0, 6.28), pr: sceneRand(.6, 2), a: sceneRand(.5, 1) });
    seedSceneMeteor();
  } else {
    const cols = ['#b0714f', '#9a6248', '#c08a5e', '#8a5a44'];
    for (let i = 0; i < 6; i++)
      sceneParticles.push({ x: sceneRand(3, SCENE_W - 3), y: sceneRand(0, SCENE_HORIZON),
        r: sceneRand(0, 6.28), vr: sceneRand(-1.6, 1.6), p: sceneRand(0, 6.28),
        v: sceneRand(5, 9), c: cols[i % cols.length], a: sceneRand(.8, 1) });
  }
}
function drawAccumulation() {
  // Fireflies, sakura petals and shooting stars never accumulate.
  if (['fireflies', 'sakura', 'starfall'].includes(sceneMode)) return;
  if (!sceneTaskbar || !sceneFalling || sceneIntensity <= 0) return;
  const h = .8 + sceneIntensity * .022;
  if (sceneMode === 'snow') {
    sceneCtx.globalAlpha = .8;
    sceneCtx.fillStyle = '#f2f0e9';
    sceneCtx.beginPath();
    sceneCtx.moveTo(0, SCENE_H);
    sceneCtx.lineTo(0, SCENE_HORIZON + 1 - h * .4);
    for (let x = 0; x < SCENE_W; x += 7) {
      const peak = SCENE_HORIZON + 1 - h * (((x / 7) | 0) % 2 ? .2 : 1.15);
      sceneCtx.quadraticCurveTo(x + 3.5, peak, Math.min(SCENE_W, x + 7), SCENE_HORIZON + 1 - h * .45);
    }
    sceneCtx.lineTo(SCENE_W, SCENE_H);
    sceneCtx.closePath();
    sceneCtx.fill();
  } else if (sceneMode === 'rain') {
    sceneCtx.globalAlpha = .55;
    sceneCtx.fillStyle = '#a5b9be';
    sceneCtx.beginPath();
    sceneCtx.ellipse(SCENE_W / 2, SCENE_HORIZON + 2.8, 21, .9 + h * .25, 0, 0, 6.2832);
    sceneCtx.fill();
    // One ripple ring on the puddle so it reads as water, not a smudge.
    sceneCtx.globalAlpha = .5;
    sceneCtx.strokeStyle = '#B8CDC2';
    sceneCtx.lineWidth = 1;
    sceneCtx.beginPath();
    sceneCtx.ellipse(SCENE_W / 2, SCENE_HORIZON + 2.8, 6, 1.2, 0, 0, 6.2832);
    sceneCtx.stroke();
  } else {
    const cols = ['#9a6248', '#b0714f', '#8a5a44'];
    const bumps = [[16, SCENE_HORIZON + 3.5, 1], [36, SCENE_HORIZON + 3, 1.7], [56, SCENE_HORIZON + 3.5, 1.2]];
    bumps.forEach(([x, y, m], i) => {
      sceneCtx.globalAlpha = .7;
      sceneCtx.fillStyle = cols[i % cols.length];
      sceneCtx.beginPath();
      sceneCtx.ellipse(x, y, 8, (1.1 + h * .25) * m, 0, 0, 6.2832);
      sceneCtx.fill();
    });
  }
  sceneCtx.globalAlpha = 1;
}
function drawSceneFrame(now) {
  if (!sceneCtx) return;
  const dt = Math.min(.05, sceneLast ? (now - sceneLast) / 1000 : 0);
  sceneLast = now;
  const speedF = sceneSpeed / 100;
  const windF = clampNum(sceneWind / 100, -1, 1);
  const t = now / 1000;
  sceneCtx.clearRect(0, 0, SCENE_W, SCENE_H);
  drawAccumulation();
  // Horizon / taskbar line, always drawn so the viewport reads as a place.
  sceneCtx.globalAlpha = 1;
  sceneCtx.fillStyle = 'rgba(255, 255, 255, .28)';
  sceneCtx.fillRect(0, SCENE_HORIZON, SCENE_W, 1);
  if (!sceneFalling || sceneIntensity <= 0) return;
  const solo = sceneMode === 'snow' ? clampNum(Math.sqrt(sceneSize / 5), .63, 1.55) :
    sceneMode === 'rain' ? clampNum(Math.sqrt(sceneSize / 2), .7, 1.41) :
    sceneMode === 'fireflies' ? clampNum(Math.sqrt(sceneSize / 4), .7, 1.5) :
    sceneMode === 'starfall' ? clampNum(Math.sqrt(sceneSize / 2), .7, 1.41) :
    clampNum(Math.sqrt(sceneSize / 12), .8, 1.41);
  const visible = Math.max(3, Math.ceil(sceneParticles.length *
    (.3 + .7 * sceneIntensity / 100)));
  let drawn = 0;
  for (const p of sceneParticles) {
    if (drawn >= visible) break;
    drawn++;
    if (sceneMode === 'snow') {
      p.y += p.v * speedF * dt;
      p.x += (Math.sin(t * 1.3 + p.p) * 3 + windF * p.v * .35) * dt;
      if (p.y > SCENE_HORIZON + 1) { p.y = -2; p.x = sceneRand(0, SCENE_W); }
      if (p.x > SCENE_W + 2) p.x = -2;
      if (p.x < -2) p.x = SCENE_W + 2;
      sceneCtx.globalAlpha = p.a;
      sceneCtx.fillStyle = '#f2f0e9';
      sceneCtx.beginPath();
      sceneCtx.arc(p.x, p.y, p.r * solo, 0, 6.2832);
      sceneCtx.fill();
    } else if (sceneMode === 'rain') {
      p.y += p.v * speedF * dt;
      p.x += windF * p.v * .45 * speedF * dt;
      if (p.y > SCENE_HORIZON + 2) { p.y = -4; p.x = sceneRand(0, SCENE_W + 8); }
      if (p.x < -6) p.x = SCENE_W + 4;
      if (p.x > SCENE_W + 6) p.x = -4;
      const len = p.l * solo;
      sceneCtx.globalAlpha = p.a;
      sceneCtx.strokeStyle = '#B8CDC2';
      sceneCtx.lineWidth = 1.5;
      sceneCtx.beginPath();
      sceneCtx.moveTo(p.x - windF * len * .45, p.y - len);
      sceneCtx.lineTo(p.x, p.y);
      sceneCtx.stroke();
    } else if (sceneMode === 'fireflies') {
      p.x += (p.vx * speedF + Math.sin(t * p.pr + p.p) * 3 + windF * 4 * speedF) * dt;
      p.y += (p.vy * speedF + Math.cos(t * p.pr * .8 + p.p) * 2) * dt;
      if (p.x > SCENE_W + 2) p.x = -2;
      if (p.x < -2) p.x = SCENE_W + 2;
      if (p.y > SCENE_HORIZON + 2) p.y = 1;
      if (p.y < -2) p.y = SCENE_HORIZON - 1;
      const pulse = .5 + .5 * Math.sin(t * p.pr * Math.PI + p.p);
      const glow = p.a * (.3 + .7 * pulse * pulse);
      sceneCtx.globalAlpha = glow * .35;
      sceneCtx.fillStyle = '#ffbe50';
      sceneCtx.beginPath();
      sceneCtx.arc(p.x, p.y, 3.4 * solo * (0.8 + glow * .4), 0, 6.2832);
      sceneCtx.fill();
      sceneCtx.globalAlpha = glow;
      sceneCtx.fillStyle = '#fff6d8';
      sceneCtx.beginPath();
      sceneCtx.arc(p.x, p.y, 1.3 * solo, 0, 6.2832);
      sceneCtx.fill();
    } else if (sceneMode === 'sakura') {
      p.y += p.v * speedF * dt;
      p.x += (Math.sin(t * 1.1 + p.p) * 6 + windF * p.v * .8) * dt;
      p.r += p.vr * dt;
      if (p.y > SCENE_HORIZON + 1) { p.y = -3; p.x = sceneRand(3, SCENE_W - 3); }
      if (p.x > SCENE_W + 3) p.x = -3;
      if (p.x < -3) p.x = SCENE_W + 3;
      const rx = 2.6 * solo, ry = 1.8 * solo;
      sceneCtx.globalAlpha = p.a;
      sceneCtx.fillStyle = p.c;
      sceneCtx.save();
      sceneCtx.translate(p.x, p.y);
      sceneCtx.rotate(p.r);
      sceneCtx.beginPath();
      sceneCtx.ellipse(0, 0, rx, ry, 0, 0, 6.2832);
      sceneCtx.fill();
      sceneCtx.restore();
    } else if (sceneMode === 'starfall') {
      const tw = .35 + .65 * (.5 + .5 * Math.sin(t * p.pr * Math.PI + p.p));
      sceneCtx.globalAlpha = p.a * tw;
      sceneCtx.fillStyle = '#f4f6ff';
      sceneCtx.beginPath();
      sceneCtx.arc(p.x, p.y, p.r * solo * (0.7 + tw * .5), 0, 6.2832);
      sceneCtx.fill();
    } else {
      p.y += p.v * speedF * dt;
      p.x += (Math.sin(t * .9 + p.p) * 5 + windF * p.v * .5) * dt;
      p.r += p.vr * dt;
      if (p.y > SCENE_HORIZON + 1) { p.y = -3; p.x = sceneRand(3, SCENE_W - 3); }
      if (p.x > SCENE_W + 3) p.x = -3;
      if (p.x < -3) p.x = SCENE_W + 3;
      const rx = 3.4 * solo, ry = 2 * solo;
      sceneCtx.globalAlpha = p.a;
      sceneCtx.fillStyle = p.c;
      sceneCtx.save();
      sceneCtx.translate(p.x, p.y);
      sceneCtx.rotate(p.r);
      sceneCtx.beginPath();
      sceneCtx.ellipse(0, 0, rx, ry, 0, 0, 6.2832);
      sceneCtx.fill();
      sceneCtx.strokeStyle = 'rgba(60, 35, 22, .8)';
      sceneCtx.lineWidth = 1;
      sceneCtx.beginPath();
      sceneCtx.moveTo(-rx * .4, 0);
      sceneCtx.lineTo(-rx - 1.5 * solo, 0);
      sceneCtx.stroke();
      sceneCtx.restore();
    }
  }
  if (sceneMode === 'starfall' && sceneMeteor) {
    const m = sceneMeteor;
    m.age += dt * speedF;
    m.x += (m.vx + windF * 14) * speedF * dt;
    m.y += m.vy * speedF * dt;
    if (m.age >= m.life || m.x < -20 || m.y > SCENE_HORIZON + 4) seedSceneMeteor();
    else {
      const fade = m.age / m.life < .15 ? (m.age / m.life) / .15 :
        m.age / m.life > .8 ? Math.max(0, (1 - m.age / m.life) / .2) : 1;
      const tail = 15 * solo;
      const grad = sceneCtx.createLinearGradient(m.x, m.y, m.x - m.vx / Math.hypot(m.vx, m.vy) * tail,
        m.y - m.vy / Math.hypot(m.vx, m.vy) * tail);
      grad.addColorStop(0, `rgba(255, 255, 255, ${.95 * fade})`);
      grad.addColorStop(1, 'rgba(160, 190, 255, 0)');
      sceneCtx.globalAlpha = 1;
      sceneCtx.strokeStyle = grad;
      sceneCtx.lineWidth = Math.max(1, 1.4 * solo);
      sceneCtx.lineCap = 'round';
      sceneCtx.beginPath();
      sceneCtx.moveTo(m.x, m.y);
      sceneCtx.lineTo(m.x - m.vx / Math.hypot(m.vx, m.vy) * tail, m.y - m.vy / Math.hypot(m.vx, m.vy) * tail);
      sceneCtx.stroke();
    }
  }
  sceneCtx.globalAlpha = 1;
}
function sceneTick(now) {
  drawSceneFrame(now);
  if (!motion.matches) sceneRaf = requestAnimationFrame(sceneTick);
}
function startScene() {
  seedScene();
  cancelAnimationFrame(sceneRaf);
  sceneLast = 0;
  if (motion.matches) drawSceneFrame(0);
  else sceneRaf = requestAnimationFrame(sceneTick);
}
function updateScene(mode, intensity, speed, wind, size, taskbar, falling) {
  if (!sceneCtx) return;
  const num = (v, fallback) => Number.isFinite(+v) ? +v : fallback;
  sceneIntensity = num(intensity, 65);
  sceneSpeed = num(speed, 100);
  sceneWind = num(wind, 15);
  sceneSize = num(size, 5);
  sceneTaskbar = taskbar !== false;
  sceneFalling = falling !== false;
  if (sceneCanvas) {
    const nouns = { rain: 'Rain falling', autumn: 'Leaves falling', fireflies: 'Fireflies drifting',
      sakura: 'Petals falling', starfall: 'Shooting stars' };
    const noun = nouns[mode] ?? 'Snow falling';
    const accumulates = ['snow', 'rain', 'autumn'].includes(mode);
    sceneCanvas.setAttribute('aria-label', noun + (sceneFalling ? '' : ', paused') +
      (accumulates ? (sceneTaskbar ? ', taskbar covered' : ', taskbar clear') : ''));
  }
  if (mode !== sceneMode) { sceneMode = mode; startScene(); }
  else if (motion.matches) drawSceneFrame(0);
}
if (sceneCanvas && sceneCtx) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  sceneCanvas.width = SCENE_W * dpr;
  sceneCanvas.height = SCENE_H * dpr;
  sceneCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  motion.addEventListener?.('change', () => {
    cancelAnimationFrame(sceneRaf);
    sceneLast = 0;
    if (motion.matches) drawSceneFrame(0);
    else sceneRaf = requestAnimationFrame(sceneTick);
  });
  startScene();
}

async function animateMenu(open, collapsed) {
  if (motion.matches) return;
  const bounds = widget.getBoundingClientRect();
  const inset = Math.max(0, (bounds.width - collapsed.width) / 2);
  const bottom = Math.max(0, bounds.height - collapsed.height);
  const icon = toggle.getBoundingClientRect();
  const offset = bounds.left + bounds.width / 2 - icon.left - icon.width / 2;
  const duration = 220; // --dur-smooth token
  const options = { duration, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' }; // --ease-out token
  const frames = (closed, expanded) => open ? [closed, expanded] : [expanded, closed];
  const animations = [
    widget.animate(frames({ clipPath: `inset(0 ${inset}px ${bottom}px round 8px)` },
      { clipPath: 'inset(0 round 8px)' }), options), // --radius-panel token
    toggle.animate(frames({ transform: `translate(${offset}px, -8px)` }, { transform: 'none' }), options),
    title.animate(frames({ opacity: 0 }, { opacity: 1 }), options),
    menu.animate(frames({ opacity: 0, transform: 'translateY(-14px)' },
      { opacity: 1, transform: 'none' }), options),
  ];
  // Keep the transition bounded even if Electron pauses the hidden window's timeline.
  await new Promise(resolve => setTimeout(resolve, duration));
  for (const animation of animations) animation.cancel();
}

let collapsed;
let lastAppliedWeather = null;
// Full panel height for the current content: header offset + the
// menu's true content height. There is no footer bar (#message is an
// overlay pill that takes no space), so nothing below <main> needs
// counting. scrollHeight cannot be used: it floors at the current
// client height, so a shorter mode (Rain) would never shrink the
// flyout below the window's present size. Instead, measure the last
// visible child's unscrolled bottom inside <main> (+ its 6px bottom
// padding, + 6px of widget margins/borders outside menu.offsetTop).
function panelContentHeight() {
  const menuTop = menu.getBoundingClientRect().top;
  let bottom = 0;
  for (const child of menu.children) {
    if (child.hidden) continue;
    const rect = child.getBoundingClientRect();
    if (rect.height) bottom = Math.max(bottom, rect.bottom - menuTop + menu.scrollTop);
  }
  return menu.offsetTop + bottom + 12;
}

async function setOpen(open) {
  if (transitioning || open === !menu.hidden) return;
  transitioning = true;
  try {
    if (open) {
      collapsed = widget.getBoundingClientRect();
      await wintermas.widget(true);
    }
    if (open) menu.hidden = false;
    else {
      menu.inert = true;
      await animateMenu(false, collapsed);
      menu.hidden = true;
    }
    document.body.classList.toggle('open', open);
    if (open) {
      menu.inert = false;
      const resize = wintermas.widget(true, panelContentHeight());
      await Promise.all([resize, animateMenu(true, collapsed)]);
      requestAnimationFrame(updateScrollHint);
    } else await wintermas.widget(false);
  } catch (error) { report(error); }
  finally { transitioning = false; }
}
function report(error) {
  console.error(error);
  if (controls.message) controls.message.textContent = 'Something went wrong. Try again.';
}
// One size slider row reused across modes (existing snow-diameter ids kept).
// Each mode maps to its own persisted setting; range and label follow the mode.
const SIZE_BY_WEATHER = {
  snow: { key: 'snowDiameter', label: 'Flake size', min: 2, max: 12, step: 1, fallback: 5 },
  rain: { key: 'rainSize', label: 'Drop size', min: 1, max: 4, step: 0.5, fallback: 2 },
  autumn: { key: 'autumnSize', label: 'Leaf size', min: 8, max: 24, step: 1, fallback: 12 },
  fireflies: { key: 'firefliesSize', label: 'Glow size', min: 2, max: 9, step: 1, fallback: 4 },
  sakura: { key: 'sakuraSize', label: 'Petal size', min: 8, max: 24, step: 1, fallback: 12 },
  starfall: { key: 'starfallSize', label: 'Star size', min: 1, max: 4, step: 0.5, fallback: 2 },
};
const SPEED_KEY_BY_WEATHER = {
  snow: 'snowSpeed', rain: 'rainSpeed', autumn: 'autumnSpeed',
  fireflies: 'firefliesSpeed', sakura: 'sakuraSpeed', starfall: 'starfallSpeed',
};
// Modes whose particles never settle: the taskbar/icon accumulation
// toggles are hidden outright there (never shown disabled).
const ACCUMULATING_WEATHERS = ['snow', 'rain', 'autumn'];

function applySettings(settings) {
  const weather = WEATHERS.includes(settings.weather) ? settings.weather : 'snow';
  const iconKey = weather === 'rain' ? 'iconsRain' :
    weather === 'autumn' ? 'iconsAutumn' : 'iconsSnow';
  const speed = settings[SPEED_KEY_BY_WEATHER[weather]];
  document.body.classList.toggle('enabled', settings.enabled);
  // One panel identity for every weather mode: no theme classes, no
  // per-mode colours. Only labels, values and mode-specific sections differ.
  controls.enabled.checked = settings.enabled;
  controls.startup.checked = settings.startup === true;
  controls.options.disabled = !settings.enabled;
  controls.snow.checked = !settings.paused;
  controls.taskbar.checked = settings.taskbar;
  controls['icon-weather'].checked = settings[iconKey] === true;
  if (document.activeElement !== controls['bottom-edge-exclude-apps'])
    controls['bottom-edge-exclude-apps'].value = (settings.bottomEdgeExcludeApps ?? []).join('\n');
  const sizeConfig = SIZE_BY_WEATHER[weather];
  const sizeControl = controls['snow-diameter'];
  sizeControl.min = sizeConfig.min;
  sizeControl.max = sizeConfig.max;
  sizeControl.step = sizeConfig.step;
  sizeControl.value = Number.isFinite(+settings[sizeConfig.key]) ?
    settings[sizeConfig.key] : sizeConfig.fallback;
  controls['snow-diameter-label'].textContent = sizeConfig.label;
  controls['snow-diameter-value'].textContent = sizeControl.value + 'px';
  paint('snow-diameter');
  for (const key of ['intensity', 'wind']) {
    // Fall back to the main-process defaults (65 / 15) on a missing key so the
    // output never renders "undefined %" and paint() always sees a number.
    const value = Number.isFinite(+settings[key]) ? +settings[key] : (key === 'intensity' ? 65 : 15);
    controls[key].value = value;
    controls[key + '-value'].textContent = key === 'wind'
      ? formatWind(value) : controls[key].value + '%';
    if (key === 'wind') controls.wind.setAttribute('aria-valuetext', windText(value));
    paint(key);
  }
  const speedValue = Number.isFinite(+speed) ? +speed : 100;
  controls.speed.value = speedValue;
  controls['speed-value'].textContent = controls.speed.value + '%';
  paint('speed');
  for (const input of weatherInputs)
    input.checked = input.value === weather;
  syncWeatherTabindex();
  // The mode is named once per section; shared rows drop it.
  const fallLabels = { rain: 'Rainfall', autumn: 'Falling leaves', fireflies: 'Fireflies',
    sakura: 'Falling petals', starfall: 'Shooting stars' };
  controls['fall-label'].textContent = fallLabels[weather] ?? 'Falling snow';
  controls['speed-label'].textContent = 'Speed';
  // Fireflies / sakura / starfall never settle, so the accumulation
  // toggles are hidden outright rather than shown doing nothing.
  const accumulates = ACCUMULATING_WEATHERS.includes(weather);
  if (controls['taskbar-option']) controls['taskbar-option'].hidden = !accumulates;
  if (controls['icon-weather-option']) controls['icon-weather-option'].hidden = !accumulates;
  // Mode-irrelevant sections are hidden outright, never just disabled:
  // Snow day + Decorations in Snow only, Autumn day in Autumn only, and
  // nothing borrowed in Rain (its engine supports no actions). Shared
  // controls keep their row positions in every mode, so a switch only
  // changes the actions block below Exclude apps.
  if (controls['snow-actions']) controls['snow-actions'].hidden = weather !== 'snow';
  if (controls['autumn-actions']) controls['autumn-actions'].hidden = weather !== 'autumn';
  if (decor) decor.hidden = weather !== 'snow';
  // The size row is always shown: it is the same slider in every mode.
  controls['icon-weather-label'].textContent = 'On desktop icons';
  if (taskbarLabel) taskbarLabel.textContent = 'On the taskbar';
  if (controls['reset-label'])
    controls['reset-label'].textContent = 'Reset ' + weather + ' settings';
  updateScene(weather, settings.intensity, speedValue, settings.wind,
    sizeControl.value, settings.taskbar, !settings.paused);
  // The flyout height follows content per mode (shared rows stay put):
  // re-ask main for the new height only when the mode actually changed.
  if (weather !== lastAppliedWeather) {
    lastAppliedWeather = weather;
    if (!menu.hidden) void wintermas.widget?.(true, panelContentHeight());
  }
  // Re-derive the palette swatch from the (possibly custom) select value so a
  // programmatic reload can never leave it stale against #lights.
  syncSwatch();
  // v1.1 sections: wallpaper gallery / folder themes reflect persisted
  // choices, ambient radios reflect the mode, preset rows show pressed
  // state. Ambient sync never starts audio (no user gesture yet).
  currentV11Settings = settings;
  try {
    wallpaperPanel?.sync(settings);
    folderPanel?.sync(settings);
    const ambientMode = isValidAmbientMode(settings.ambientSound) ? settings.ambientSound : 'off';
    for (const radio of document.querySelectorAll('input[name=ambient]'))
      radio.checked = radio.value === ambientMode;
    if (ambientMode !== ambient.getDesiredMode()) ambient.setMode(ambientMode);
    for (const button of document.querySelectorAll('[data-preset]'))
      button.setAttribute('aria-pressed', String(settings.stylePreset === button.dataset.preset));
  } catch { /* a v1.1 section must never break the core panel */ }
}
function callIpc(task, onError) {
  const fail = error => {
    report(error);
    // A5 resync: one authoritative re-pull after a failed update, no retry
    // loop, so an optimistic control rolled back by main never stays stale.
    return onError ? Promise.resolve().then(onError).catch(() => {}) : undefined;
  };
  try { return Promise.resolve(task()).catch(fail); }
  catch (error) { return Promise.resolve(fail(error)); }
}
const resyncSettings = () =>
  Promise.resolve().then(() => wintermas.settings?.()).then(applySettings);
// Manual changes to preset-owned keys clear the active preset (its
// aria-pressed state must not keep claiming a look that no longer
// matches); preset applications and confirmed wallpaper applies are
// exempt — see withManualPresetClear in styles-presets.js.
const update = patch => callIpc(() => wintermas.update(withManualPresetClear(patch)), resyncSettings);
// pinWidget is fire-and-forget: the preload uses send() and returns undefined, so guard the call itself.
const pinWidget = pinned => Promise.resolve().then(() => wintermas.pinWidget?.(pinned)).catch(() => {});
async function hideFlyout() {
  if (transitioning) return;
  // Ambient sound belongs to the visible panel: going away mutes it
  // (the desired mode is remembered and resumes on the next show).
  try { ambient.suspend?.(); } catch { /* audio is best-effort */ }
  try {
    transitioning = true;
    if (motion.matches) await wintermas.hideWidget();
    else {
      const animation = widget.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-5px)' }],
        { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'forwards' }); // --dur-smooth / --ease-out
      try {
        await new Promise(resolve => setTimeout(resolve, 220));
        await wintermas.hideWidget();
      } finally { animation.cancel(); }
    }
  } catch (error) { report(error); }
  finally { transitioning = false; }
}
// No Close button: the flyout hides on blur (main.js), on Escape
// (keydown below), and on a click of the header glyph (toggle).
toggle.addEventListener('click', () => {
  if (menu.hidden) void setOpen(true);
  else void hideFlyout();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (menu.hidden || transitioning) return;
    event.preventDefault();
    void hideFlyout();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const index = weatherList.indexOf(event.target);
  if (index < 0 || event.target.disabled) return;
  const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? weatherList.length - 1 :
    delta === undefined ? -1 : (index + delta + weatherList.length) % weatherList.length;
  if (nextIndex < 0) return;
  event.preventDefault();
  const next = weatherList[nextIndex];
  next.checked = true;
  syncWeatherTabindex();
  next.focus({ preventScroll: true });
  update({ weather: next.value });
});
controls.enabled.addEventListener('change', () => update({ enabled: controls.enabled.checked }));
controls.startup.addEventListener('change', () => update({ startup: controls.startup.checked }));
controls.snow.addEventListener('change', () => { refreshSceneFromControls(); update({ paused: !controls.snow.checked }); });
controls.taskbar.addEventListener('change', () => { refreshSceneFromControls(); update({ taskbar: controls.taskbar.checked }); });
controls['bottom-edge-exclude-apps'].addEventListener('change', () => {
  update({ bottomEdgeExcludeApps: controls['bottom-edge-exclude-apps'].value
    .split(/[\\r\\n,;]+/).map(name => name.trim()).filter(Boolean) });
});
controls['bottom-app-controls'].addEventListener('toggle', () => {
  if (!menu.hidden) callIpc(() => wintermas.widget(true, panelContentHeight()));
});
// Decorations disclosure likewise resizes the flyout to its content.
decor?.addEventListener('toggle', () => {
  if (!menu.hidden) callIpc(() => wintermas.widget(true, panelContentHeight()));
});
controls['icon-weather'].addEventListener('change', () => {
  const weather = checkedWeather() ?? 'snow';
  const key = weather === 'rain' ? 'iconsRain' :
    weather === 'autumn' ? 'iconsAutumn' : 'iconsSnow';
  update({ [key]: controls['icon-weather'].checked });
});
// The miniature reacts to slider input immediately; the settings
// broadcast afterwards only confirms the same values.
function refreshSceneFromControls() {
  updateScene(checkedWeather() ?? 'snow', controls.intensity.value, controls.speed.value,
    controls.wind.value, controls['snow-diameter'].value,
    controls.taskbar.checked, controls.snow.checked);
}
for (const key of ['intensity', 'wind']) {
  controls[key].addEventListener('input', () => {
    controls[key + '-value'].textContent = key === 'wind'
      ? formatWind(controls.wind.value) : controls[key].value + '%';
    if (key === 'wind') controls.wind.setAttribute('aria-valuetext', windText(controls.wind.value));
    paint(key);
    refreshSceneFromControls();
  });
  controls[key].addEventListener('change', () => update({ [key]: Number(controls[key].value) }));
}
controls['snow-diameter'].addEventListener('input', () => {
  controls['snow-diameter-value'].textContent = controls['snow-diameter'].value + 'px';
  paint('snow-diameter');
  refreshSceneFromControls();
});
controls['snow-diameter'].addEventListener('change', () => {
  const weather = checkedWeather() ?? 'snow';
  update({ [SIZE_BY_WEATHER[weather].key]: Number(controls['snow-diameter'].value) });
});
controls.speed.addEventListener('input', () => {
  controls['speed-value'].textContent = controls.speed.value + '%';
  paint('speed');
  refreshSceneFromControls();
});
controls.speed.addEventListener('change', () => {
  const weather = checkedWeather() ?? 'snow';
  update({ [SPEED_KEY_BY_WEATHER[weather]]: Number(controls.speed.value) });
});
// Reset scope: the shared intensity and wind, plus the CURRENT mode's speed
// and size only. Other modes' speed/size are deliberately preserved, so
// resetting while in Snow does not wipe a tuned Rain setup (least surprise).
// This single row is the only settings reset, last in the actions stack.
let resetFeedbackTimer;
controls['reset-values'].addEventListener('click', async () => {
  const weather = checkedWeather() ?? 'snow';
  const button = controls['reset-values'];
  const label = controls['reset-label'];
  await update({
    intensity: 65,
    wind: 15,
    [SPEED_KEY_BY_WEATHER[weather]]: 100,
    [SIZE_BY_WEATHER[weather].key]: SIZE_BY_WEATHER[weather].fallback,
  });
  // The visible reset row also clears the overlay itself: in Snow this
  // dispatches the same 'reset' action as the hidden snow-day button
  // (accumulated piles, falling powder and every snowball — made,
  // gathered, rolled, stacked or plough-carried — see snow-reset.js);
  // in Autumn the overlay's reset clears settled/falling leaves. The
  // settings patch above is retained either way. Other modes have no
  // accumulation to clear, and main rejects the action there anyway.
  if (weather === 'snow' || weather === 'autumn') {
    try { await wintermas.action?.('reset'); }
    catch (error) { report(error); }
  }
  // The settings broadcast repaints every slider and label; this transient
  // text-only label is the only extra feedback.
  if (label) label.textContent = 'Reset';
  button.classList.add('is-reset');
  clearTimeout(resetFeedbackTimer);
  resetFeedbackTimer = setTimeout(() => {
    if (label) label.textContent = 'Reset ' + (checkedWeather() ?? 'snow') + ' settings';
    button.classList.remove('is-reset');
  }, 1200);
});
for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', async () => {
    try {
      const action = button.dataset.action;
      if (action === 'garland' || action === 'tree') {
        await wintermas.hideWidget();
        await wintermas.action(action, controls.lights.value);
      } else await wintermas.action(action);
    } catch (error) { report(error); }
  });
}
controls.lights.addEventListener('change', syncSwatch);
controls['light-color'].addEventListener('change', () => {
  let option = controls.lights.querySelector('[data-custom]');
  if (!option) {
    option = new Option('Custom');
    option.dataset.custom = '';
    controls.lights.add(option);
  }
  option.value = controls['light-color'].value;
  option.selected = true;
  syncSwatch();
});
/* ---- v1.1: presets, wallpaper, folder themes, ambient ---- */
// Preset rows are generated from the single definitions in
// styles-presets.js. Ids only (data-preset), never data-action, so the
// 9-button overlay smoke count is untouched.
{
  const presetBox = id('style-presets');
  if (presetBox) {
    for (const preset of STYLE_PRESETS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.preset = preset.id;
      button.setAttribute('aria-pressed', 'false');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 16 16');
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = preset.icon
        ?? '<rect x="2.5" y="4" width="11" height="8" rx="1"/><circle cx="8" cy="8" r="2"/>';
      const text = document.createElement('span');
      text.className = 'preset-text';
      const name = document.createElement('span');
      name.className = 'preset-name';
      name.textContent = preset.name;
      const desc = document.createElement('span');
      desc.className = 'preset-desc';
      desc.textContent = preset.description;
      text.append(name, desc);
      button.append(icon, text);
      button.addEventListener('click', async () => {
        const patch = presetSettingsPatch(preset.id);
        if (!patch) return;
        // A preset click is a user gesture: start/unlock its ambient
        // sound synchronously, before any await can lose the gesture
        // context the AudioContext needs.
        try { ambient.setMode(preset.ambientSound, { fromUser: true }); } catch { /* audio is best-effort */ }
        await update(patch);
        await wallpaperPanel?.applyNow({
          scene: preset.wallpaperScene, tod: preset.wallpaperTod,
        });
      });
      presetBox.append(button);
    }
  }
}
wallpaperPanel = initWallpaperPanel({ api: wintermas, update, report });
folderPanel = initFolderThemesPanel({ api: wintermas, update, report, pinWidget });
for (const radio of document.querySelectorAll('input[name=ambient]')) {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    ambient.setMode(radio.value, { fromUser: true });
    update({ ambientSound: radio.value });
  });
}
// A restored ambient preference (desired mode remembered at load, no
// gesture yet) starts on the first real interaction with the panel.
// Ambient radios themselves are skipped: their change handler starts
// the newly picked mode, and unlocking on pointerdown would briefly
// start the previous one. unlock() never restarts a playing mode.
function unlockAmbientFromGesture(event) {
  if (event.target?.closest?.('input[name="ambient"]')) return;
  try { ambient.unlock?.(); } catch { /* audio is best-effort */ }
}
document.addEventListener('pointerdown', unlockAmbientFromGesture);
document.addEventListener('keydown', unlockAmbientFromGesture);
// Mute when the panel/document goes away; resume (only if the user has
// interacted and a mode is desired) when it comes back.
document.addEventListener('visibilitychange', () => {
  try {
    if (document.hidden) ambient.suspend?.();
    else ambient.resume?.();
  } catch { /* audio is best-effort */ }
});
try {
  wintermas.onPanelVisibility?.(visible => {
    try {
      if (visible) {
        ambient.resume?.();
        // Wake-ish check: reopening the panel re-evaluates the dynamic
        // wallpaper immediately instead of waiting for the next tick.
        void wallpaperPanel?.checkAuto?.();
      } else ambient.suspend?.();
    } catch { /* audio is best-effort */ }
  });
} catch { /* older preload without panel visibility */ }

/* ---- Discoverability: nav chips, disclosures, scroll hint ---- */
// The v1.1 groups live below the core rows; these chips (right under
// the primary group) expand their disclosure and scroll it into view,
// then re-ask main for the flyout height that disclosure now needs.
for (const chip of document.querySelectorAll('[data-goto]')) {
  chip.addEventListener('click', () => {
    const target = document.getElementById(chip.dataset.goto);
    if (!target) return;
    if (target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView({ behavior: motion.matches ? 'auto' : 'smooth', block: 'start' });
    if (!menu.hidden) {
      callIpc(() => wintermas.widget(true, panelContentHeight()));
      requestAnimationFrame(updateScrollHint);
    }
  });
}
// Opening/closing any v1.1 disclosure resizes the flyout to fit.
for (const section of document.querySelectorAll('details.v11-section')) {
  section.addEventListener('toggle', () => {
    if (!menu.hidden) callIpc(() => wintermas.widget(true, panelContentHeight()));
    requestAnimationFrame(updateScrollHint);
  });
}
/* Scroll affordance: a pill at the flyout's bottom edge while content
   remains below the menu's fold; clicking it scrolls one screenful. */
const scrollHint = document.getElementById('scroll-hint');
function updateScrollHint() {
  if (!scrollHint || menu.hidden) {
    if (scrollHint) scrollHint.hidden = true;
    return;
  }
  const remaining = menu.scrollHeight - menu.scrollTop - menu.clientHeight;
  scrollHint.hidden = remaining <= 4;
}
menu.addEventListener('scroll', () => updateScrollHint(), { passive: true });
scrollHint?.addEventListener('click', () => {
  menu.scrollBy({ top: menu.clientHeight * .85, behavior: motion.matches ? 'auto' : 'smooth' });
});
requestAnimationFrame(updateScrollHint);
callIpc(() => wintermas.onSettings(applySettings));
callIpc(() => wintermas.settings().then(applySettings));
for (const input of weatherInputs) {
  input.addEventListener('change', () => { if (input.checked) update({ weather: input.value }); });
}

/* ---- Movable / resizable panel ---- */
// Pointer drag on the header (same approach as the resize handles): main
// owns the rectangle maths via panel:gesture, and blur-to-hide is suspended
// while a gesture runs. Interactive controls never start a drag.
let panelGesture = null;
function gestureSend(phase, payload) {
  try { wintermas.panelGesture?.(phase, payload); } catch { /* preload older than panel */ }
}
function startPanelGesture(kind, edge, event) {
  if (event.button !== 0 || panelGesture) return;
  if (event.target.closest('button, input, select, textarea, summary')) return;
  panelGesture = { id: event.pointerId };
  try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointer already gone */ }
  gestureSend('start', { kind, edge, screenX: event.screenX, screenY: event.screenY });
  event.preventDefault();
}
document.querySelector('header')?.addEventListener('pointerdown', event =>
  startPanelGesture('drag', '', event));
for (const handle of document.querySelectorAll('.resize-handle')) {
  handle.addEventListener('pointerdown', event =>
    startPanelGesture('resize', handle.dataset.edge ?? '', event));
  if (handle.dataset.edge === 'se') {
    handle.addEventListener('keydown', event => {
      const step = event.shiftKey ? 10 : 1;
      const delta = {
        ArrowRight: [step, 0], ArrowUp: [0, -step],
        ArrowLeft: [-step, 0], ArrowDown: [0, step],
      }[event.key];
      if (!delta) return;
      event.preventDefault();
      gestureSend('key', { edge: 'se', dx: delta[0], dy: delta[1] });
    });
  }
}
addEventListener('pointermove', event => {
  if (panelGesture && event.pointerId === panelGesture.id)
    gestureSend('move', { screenX: event.screenX, screenY: event.screenY });
});
for (const type of ['pointerup', 'pointercancel']) {
  addEventListener(type, event => {
    if (panelGesture && event.pointerId === panelGesture.id) {
      panelGesture = null;
      gestureSend('end', {});
    }
  });
}

/* ---- v0.2: flyout above the tray icon (always expanded, closes when it loses focus) ---- */
document.body.classList.add('flyout');
// The color dialog takes focus from the flyout; keep it open until the dialog is closed.
controls['light-color'].addEventListener('click', () => { void pinWidget(true); });
addEventListener('focus', () => { void pinWidget(false); });
setOpen(true);
