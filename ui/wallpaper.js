// Original procedural seasonal wallpaper scenes, drawn entirely in code.
// No images, no external assets: every scene is vector shapes on a
// canvas, seeded so thumbnails and the full-size wallpaper agree.
//
// Pure logic (time-of-day mapping, palettes, validation, applied-state
// and auto-change rules) is exported for unit tests and for the main
// process; the canvas drawing only touches the 2D context it is handed.
//
// v1.1.0 craft pass: the sun/moon and lamps glow with radial gradients,
// houses are smaller and carry framed windows, arched doors, chimneys
// with smoke and snow-loaded roofs, pines are scalloped drooping tiers
// with needle texture and snow dusting, autumn trees branch with
// clustered canopies over connected fences, and lake rocks are faceted
// shaded boulders with snow caps. Everything scales from the canvas
// size, so the same drawing reads at 1920x1080 and at thumbnail size.

export const WALLPAPER_SCENES = [
  { id: 'snowy-village', name: 'Snowy village', season: 'snow' },
  { id: 'pine-forest', name: 'Pine forest', season: 'snow' },
  { id: 'frozen-lake', name: 'Frozen lake', season: 'snow' },
  { id: 'autumn-hills', name: 'Autumn hills', season: 'autumn' },
];

export const TIMES_OF_DAY = ['dawn', 'morning', 'midday', 'sunset', 'night'];

export const TIME_OF_DAY_LABELS = {
  dawn: 'Dawn',
  morning: 'Morning',
  midday: 'Midday',
  sunset: 'Sunset',
  night: 'Night',
};

// A manual time-of-day / preset choice is never overridden by the
// automatic variant inside this window, even if the clock band flips.
export const WALLPAPER_MANUAL_GRACE_MS = 60000;

export function isValidWallpaperScene(id) {
  return WALLPAPER_SCENES.some(scene => scene.id === id);
}

export function isValidTimeOfDay(id) {
  return TIMES_OF_DAY.includes(id);
}

export function sceneName(id) {
  return WALLPAPER_SCENES.find(scene => scene.id === id)?.name ?? WALLPAPER_SCENES[0].name;
}

// Local time of day from an hour of day (fractional hours welcome).
// dawn 05-08 · morning 08-12 · midday 12-17 · sunset 17-20 · night otherwise.
export function timeOfDayForHour(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  if (!Number.isFinite(h)) return 'night';
  if (h >= 5 && h < 8) return 'dawn';
  if (h >= 8 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'midday';
  if (h >= 17 && h < 20) return 'sunset';
  return 'night';
}

export function timeOfDayForDate(date = new Date()) {
  return timeOfDayForHour(date.getHours() + date.getMinutes() / 60);
}

// --- Applied-state and auto-change rules (pure, unit-tested) --------------
// wallpaperScene / wallpaperTod are the *selection* (what the user picked
// in the panel). wallpaperAppliedScene / wallpaperAppliedTod record only
// what was actually set as the desktop wallpaper. The status line reads
// the applied pair, so picking a scene can never claim it is applied.
//
// There is exactly one automatic control: the "Change with time of day"
// toggle (wallpaperAuto). The time-of-day select holds concrete variants
// only; while the toggle is on the select is disabled and shows the
// clock's variant. A manual choice stamps wallpaperPinnedAt; a
// boundary tick is suppressed inside WALLPAPER_MANUAL_GRACE_MS (without
// consuming the boundary — it still applies once grace expires) and
// otherwise only changes when the clock crosses into a new band
// (wallpaperAutoTod tracks the last band the auto logic evaluated).
// Explicitly enabling the toggle is not a boundary tick: it applies
// the current clock band immediately, bypassing both the boundary
// check and the manual grace window.

export function concreteWallpaperTod(value, fallback) {
  if (isValidTimeOfDay(value)) return value;
  if (isValidTimeOfDay(fallback)) return fallback;
  return 'dawn';
}

export function resolveWallpaperTod({ auto = false, tod, date = new Date() } = {}) {
  if (auto) return timeOfDayForDate(date);
  return concreteWallpaperTod(tod, timeOfDayForDate(date));
}

export function getAppliedWallpaper(settings) {
  if (!settings || typeof settings !== 'object') return null;
  if (!isValidWallpaperScene(settings.wallpaperAppliedScene)) return null;
  if (!isValidTimeOfDay(settings.wallpaperAppliedTod)) return null;
  return { scene: settings.wallpaperAppliedScene, tod: settings.wallpaperAppliedTod };
}

export function isManualWallpaperPinFresh(pinnedAt, now = Date.now()) {
  const pinned = Number(pinnedAt);
  const at = Number(now);
  if (!Number.isFinite(pinned) || !Number.isFinite(at) || pinned <= 0) return false;
  // Clock skew of less than the grace window still counts as fresh.
  return Math.abs(at - pinned) < WALLPAPER_MANUAL_GRACE_MS;
}

export function shouldAutoApplyWallpaper({
  autoEnabled = false, appliedTod = '', autoTod = '', currentTod = '',
  pinnedAt = 0, now = Date.now(), explicitEnable = false,
} = {}) {
  if (autoEnabled !== true) return false;
  if (!isValidTimeOfDay(currentTod)) return false;
  if (appliedTod === currentTod) return false; // already showing this band
  // Explicitly switching "Change with time of day" on is a direct user
  // request for the clock's current variant: apply it now, bypassing
  // the boundary check (the current band may already have been
  // evaluated and recorded) and the manual grace window (which exists
  // only to stop clock ticks overriding a manual pick, not the user's
  // own explicit enable). Without this, enabling auto was a no-op
  // whenever the band had been consumed before or a manual pick was
  // still inside its grace minute.
  if (explicitEnable === true) return true;
  if (autoTod === currentTod) return false; // no band boundary crossed
  if (isManualWallpaperPinFresh(pinnedAt, now)) return false; // manual grace
  return true;
}

// Whether a boundary tick may record the current band as evaluated
// (wallpaperAutoTod). A band suppressed ONLY by the manual grace
// window must NOT be recorded: recording it consumed the boundary, so
// no later tick ever applied the new band after grace expired. Leave
// it pending instead — the first tick after grace applies it. Bands
// that need no apply (already showing this band) may be recorded.
export function shouldRecordAutoTodEvaluated({
  autoTod = '', currentTod = '', appliedTod = '',
  pinnedAt = 0, now = Date.now(), explicitEnable = false,
} = {}) {
  if (!isValidTimeOfDay(currentTod)) return false;
  if (autoTod === currentTod) return false; // already recorded
  if (explicitEnable !== true && appliedTod !== currentTod &&
      isManualWallpaperPinFresh(pinnedAt, now)) return false; // grace: keep pending
  return true;
}

// Settings patch for a wallpaper apply (manual, preset or automatic).
// Pure and exported so the preset/system semantics are unit-testable:
// the patch always carries the wallpaperSystemApply marker plus the
// wallpaperAutoTod stamp, marking it as a SYSTEM apply — the panel's
// preset-clearing wrapper (withManualPresetClear) must preserve
// stylePreset for it whether or not the OS confirmed the set
// (applied). The applied pair is recorded only on a confirmed apply;
// an unconfirmed (e.g. registry-only) apply leaves the previous
// applied pair untouched and never claims it was applied.
export function buildWallpaperApplySettingsPatch({
  scene = '', tod = '', clockTod = '', applied = false, manual = false, now = Date.now(),
} = {}) {
  const validScene = isValidWallpaperScene(scene) ? scene : WALLPAPER_SCENES[0].id;
  const validTod = concreteWallpaperTod(tod, timeOfDayForDate());
  const stamp = isValidTimeOfDay(clockTod) ? clockTod : validTod;
  const patch = {
    wallpaperScene: validScene,
    wallpaperTod: validTod,
    wallpaperAutoTod: stamp,
    wallpaperSystemApply: true,
  };
  if (applied === true) {
    patch.wallpaperAppliedScene = validScene;
    patch.wallpaperAppliedTod = validTod;
  }
  if (manual === true) {
    const pinned = Number(now);
    patch.wallpaperPinnedAt = Number.isFinite(pinned) && pinned > 0 ? pinned : Date.now();
  }
  return patch;
}

// Status text derived only from applied state + selection. Selection
// alone reads as "selected, not applied yet" — never as applied.
export function wallpaperStatusText({
  appliedScene = '', appliedTod = '', selectedScene = '', selectedTod = '',
} = {}) {
  const applied = isValidWallpaperScene(appliedScene) && isValidTimeOfDay(appliedTod)
    ? { scene: appliedScene, tod: appliedTod } : null;
  const selected = isValidWallpaperScene(selectedScene) ? selectedScene : '';
  const selectedConcrete = isValidTimeOfDay(selectedTod) ? selectedTod : '';
  if (applied) {
    const appliedLabel = `${sceneName(applied.scene)} at ${TIME_OF_DAY_LABELS[applied.tod].toLowerCase()}`;
    if (selected === applied.scene && (!selectedConcrete || selectedConcrete === applied.tod))
      return `Wallpaper applied — ${appliedLabel}.`;
    const selectedLabel = selected
      ? `${sceneName(selected)}${selectedConcrete ? ` at ${TIME_OF_DAY_LABELS[selectedConcrete].toLowerCase()}` : ''} is selected, not applied yet — press Apply wallpaper.`
      : '';
    return `Wallpaper applied: ${appliedLabel}.${selectedLabel ? ` ${selectedLabel}` : ''}`;
  }
  if (selected) {
    const label = `${sceneName(selected)}${selectedConcrete ? ` at ${TIME_OF_DAY_LABELS[selectedConcrete].toLowerCase()}` : ''}`;
    return `${label} is selected, not applied yet — press Apply wallpaper.`;
  }
  return 'No wallpaper applied yet. Choose a scene and press Apply wallpaper.';
}

// PowerShell that sets the desktop wallpaper with the Fill style and
// *checks* the SystemParametersInfo result: SPI_SETDESKWALLPAPER (20)
// with SPIF_UPDATEINIFILE | SPIF_SENDCHANGE (3) persists the choice and
// broadcasts it to Explorer. A false return exits non-zero so main.js
// can fall back instead of claiming success.
export function buildSetWallpaperScript() {
  return [
    'param([string]$Path)',
    "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'WallpaperStyle' -Value '10'",
    "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'TileWallpaper' -Value '0'",
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class WinArtWallpaper {',
    '  [DllImport("user32.dll", CharSet = CharSet.Auto)]',
    '  public static extern bool SystemParametersInfo(int action, int param, string value, int flags);',
    '  public static bool Apply(string path) { return SystemParametersInfo(20, 0, path, 3); }',
    '}',
    '"@',
    'if (-not [WinArtWallpaper]::Apply($Path)) { exit 1 }',
    '',
  ].join('\r\n');
}

// --- Palettes -------------------------------------------------------------
// One palette per time of day (sky, lights, distances). Scenes then pick
// their ground colour (snow / ice / meadow) for that time of day, so a
// snowy scene is blue-shaded at night and warm at sunset.

const TOD_PALETTES = {
  dawn: {
    skyTop: '#5b6880', skyMid: '#a58f7d', skyBottom: '#e6bd8d',
    sun: '#f2cd8f', sunGlow: 'rgba(242, 205, 143, .38)',
    far: '#6f7668', near: '#4e5c50', tree: '#33473a', treeFar: '#5a6656',
    trunk: '#4a3a2c', accent: '#ffc978', windowAlpha: .85, starAlpha: .35,
    sunX: .24, sunY: .66, snow: '#ddd6c4', ice: '#b9c6c2', meadow: '#8a7355',
  },
  morning: {
    skyTop: '#7fa0b8', skyMid: '#b7c8c4', skyBottom: '#e9e0c2',
    sun: '#fff0c0', sunGlow: 'rgba(255, 240, 192, .30)',
    far: '#7d8b74', near: '#5c6e57', tree: '#3c5443', treeFar: '#71806a',
    trunk: '#55402e', accent: '#ffd98f', windowAlpha: .35, starAlpha: 0,
    sunX: .68, sunY: .30, snow: '#f0eee3', ice: '#cfded9', meadow: '#9c885e',
  },
  midday: {
    skyTop: '#6d9fc0', skyMid: '#aac9d3', skyBottom: '#eef0d6',
    sun: '#fff3c4', sunGlow: 'rgba(255, 243, 196, .26)',
    far: '#86947c', near: '#66795f', tree: '#425c46', treeFar: '#7b8b70',
    trunk: '#59432f', accent: '#ffe0a1', windowAlpha: .15, starAlpha: 0,
    sunX: .52, sunY: .18, snow: '#f7f5ea', ice: '#d8e6e0', meadow: '#aa9262',
  },
  sunset: {
    skyTop: '#4c4a63', skyMid: '#a86a5e', skyBottom: '#ecaa6d',
    sun: '#ffa15e', sunGlow: 'rgba(255, 161, 94, .40)',
    far: '#62574e', near: '#474139', tree: '#2e3830', treeFar: '#565049',
    trunk: '#3f2f23', accent: '#ffb469', windowAlpha: .95, starAlpha: .12,
    sunX: .76, sunY: .64, snow: '#dcc0a9', ice: '#b3b8b4', meadow: '#8f6b4e',
  },
  night: {
    skyTop: '#101722', skyMid: '#223044', skyBottom: '#3a4a5f',
    sun: '#e9eef2', sunGlow: 'rgba(233, 238, 242, .22)',
    far: '#2e3a48', near: '#222c36', tree: '#17231e', treeFar: '#28343c',
    trunk: '#2c2119', accent: '#ffc978', windowAlpha: 1, starAlpha: 1,
    sunX: .78, sunY: .18, snow: '#7d8a99', ice: '#5e7284', meadow: '#44463b',
  },
};

const SCENE_GROUNDS = {
  'snowy-village': palette => palette.snow,
  'pine-forest': palette => palette.snow,
  'frozen-lake': palette => palette.ice,
  'autumn-hills': palette => palette.meadow,
};

const SCENE_CONSTANTS = {
  'snowy-village': {
    houseWall: '#8a6f5a', houseWall2: '#75806e', roof: '#5d4a3d', door: '#4c382a',
    trim: '#3a2d22',
  },
  'pine-forest': {},
  'frozen-lake': { rock: '#6d6f6a', rockLight: '#9a9c94', rockDark: '#484a45' },
  'autumn-hills': {
    leaves: ['#b0714f', '#c08a5e', '#9a6248', '#caa25e', '#a85f3e'],
    leafLight: '#d9a866', leafDark: '#7c4630', path: '#b2a184',
  },
};

export function getScenePalette(sceneId, tod) {
  const scene = isValidWallpaperScene(sceneId) ? sceneId : 'snowy-village';
  const time = isValidTimeOfDay(tod) ? tod : 'dawn';
  const base = TOD_PALETTES[time];
  return {
    ...base,
    ...(SCENE_CONSTANTS[scene] ?? {}),
    ground: SCENE_GROUNDS[scene](base),
    scene,
    tod: time,
  };
}

// --- Seeded drawing -------------------------------------------------------

function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Parse #rgb / #rrggbb / rgb() / rgba() into [r, g, b], or null.
function parseRgb(color) {
  if (typeof color !== 'string') return null;
  const text = color.trim();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let value = hex[1];
    if (value.length === 3) value = value.split('').map(ch => ch + ch).join('');
    return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16));
  }
  const rgb = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function withAlpha(color, alpha) {
  const rgb = parseRgb(color);
  if (!rgb) return color;
  const a = Math.max(0, Math.min(1, Number(alpha) || 0));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

// Radial gradient with a safe fallback (older/mock contexts without
// createRadialGradient get null and callers paint a plain fill instead).
function radialGlow(ctx, x, y, radius, stops) {
  if (typeof ctx.createRadialGradient !== 'function' || !(radius > 0)) return null;
  try {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    return gradient;
  } catch { return null; }
}

function glowCircle(ctx, x, y, radius, color, alpha) {
  const gradient = radialGlow(ctx, x, y, radius, [
    [0, withAlpha(color, alpha)],
    [.45, withAlpha(color, alpha * .38)],
    [1, withAlpha(color, 0)],
  ]);
  ctx.fillStyle = gradient ?? withAlpha(color, alpha * .5);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 6.2832);
  ctx.fill();
}

function groundShadow(ctx, x, y, rx, ry, alpha = .16) {
  ctx.fillStyle = `rgba(18, 24, 18, ${alpha})`;
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(1, rx), Math.max(.6, ry), 0, 0, 6.2832);
  ctx.fill();
}

function hillBand(ctx, w, h, baseY, amp, rng, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, baseY);
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const x1 = (w / steps) * i;
    const x2 = (w / steps) * (i + 1);
    const y1 = baseY + (rng() - .5) * amp;
    const y2 = baseY + (rng() - .5) * amp;
    ctx.quadraticCurveTo(x1 + (x2 - x1) / 2, Math.min(y1, y2) - amp * .4, x2, y1);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
}

// A far jagged ridge behind the hills, peaks snow-capped in snow scenes.
function distantRidge(ctx, w, h, palette, rng, snowCaps) {
  const baseY = h * .64;
  const points = [];
  const steps = 9;
  for (let i = 0; i <= steps; i++) {
    const peak = h * (.47 + rng() * .10);
    points.push([w * (i / steps), i % 2 ? peak : peak + h * .05]);
  }
  ctx.globalAlpha = .5;
  ctx.fillStyle = palette.far;
  ctx.beginPath();
  ctx.moveTo(-2, h);
  ctx.lineTo(-2, baseY);
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.lineTo(w + 2, baseY);
  ctx.lineTo(w + 2, h);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  if (snowCaps) {
    ctx.fillStyle = palette.snow;
    for (let i = 1; i < points.length; i += 2) {
      const [x, y] = points[i];
      const capW = Math.max(3, w * .018);
      ctx.globalAlpha = .65;
      ctx.beginPath();
      ctx.moveTo(x - capW, y + capW * .7);
      ctx.lineTo(x, y);
      ctx.lineTo(x + capW, y + capW * .7);
      ctx.lineTo(x + capW * .3, y + capW * .45);
      ctx.lineTo(x, y + capW * .8);
      ctx.lineTo(x - capW * .3, y + capW * .45);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// Layered, drooping pine tiers with scalloped bough edges, shaded right
// faces, needle strokes and snow dusting on every tier — not trapezoids.
function pine(ctx, x, baseY, height, color, snowColor, rng) {
  if (!(height > 0)) return;
  const rand = rng ?? mulberry32(hashString(`pine|${x}|${baseY}|${height}`));
  const w = height * .46;
  const detailed = height >= 42;
  groundShadow(ctx, x, baseY + height * .012, w * .42, height * .022, .15);
  // Tapered trunk, lit strip on its right face.
  const trunkHalf = Math.max(1, w * .038);
  ctx.fillStyle = '#4a3828';
  ctx.beginPath();
  ctx.moveTo(x - trunkHalf * 1.5, baseY);
  ctx.lineTo(x - trunkHalf * .7, baseY - height * .16);
  ctx.lineTo(x + trunkHalf * .7, baseY - height * .16);
  ctx.lineTo(x + trunkHalf * 1.5, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 235, 200, .16)';
  ctx.fillRect(x + trunkHalf * .15, baseY - height * .15, trunkHalf * .8, height * .14);

  const tiers = 4;
  for (let tier = 0; tier < tiers; tier++) {
    const bottomY = baseY - height * (.13 + tier * .17);
    const topY = baseY - height * Math.min(1, .51 + tier * .17);
    const halfW = (w / 2) * (1 - tier * .19);
    const droop = Math.max(1.5, (bottomY - topY) * .13);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - halfW, bottomY);
    ctx.quadraticCurveTo(x - halfW * .5, bottomY - (bottomY - topY) * .55, x, topY);
    ctx.quadraticCurveTo(x + halfW * .5, bottomY - (bottomY - topY) * .55, x + halfW, bottomY);
    // Scalloped lower edge: hanging bough lobes from right to left.
    const lobes = 5;
    for (let lobe = 0; lobe < lobes; lobe++) {
      const x1 = x + halfW - (halfW * 2 * lobe) / lobes;
      const x2 = x + halfW - (halfW * 2 * (lobe + 1)) / lobes;
      ctx.quadraticCurveTo((x1 + x2) / 2, bottomY + droop, x2, bottomY - droop * .25);
    }
    ctx.closePath();
    ctx.fill();
    // Shaded right face (a subset polygon, no clipping needed).
    ctx.fillStyle = 'rgba(0, 0, 0, .15)';
    ctx.beginPath();
    ctx.moveTo(x, topY + (bottomY - topY) * .08);
    ctx.lineTo(x + halfW, bottomY);
    ctx.lineTo(x + halfW * .34, bottomY + droop * .5);
    ctx.lineTo(x + halfW * .1, bottomY - (bottomY - topY) * .3);
    ctx.closePath();
    ctx.fill();
    if (detailed) {
      // Needle texture: short drooping strokes, dark and lit.
      ctx.lineWidth = Math.max(1, height * .006);
      ctx.lineCap = 'round';
      for (let k = 0; k < 6; k++) {
        const fx = (rand() - .5) * 1.5;
        const fy = rand();
        const sx = x + fx * halfW * .62;
        const sy = bottomY - (bottomY - topY) * fy;
        const len = halfW * (.16 + rand() * .14);
        ctx.strokeStyle = k % 2 ? 'rgba(0, 0, 0, .20)' : 'rgba(255, 255, 255, .10)';
        ctx.beginPath();
        ctx.moveTo(sx, sy - len * .4);
        ctx.lineTo(sx + len * .5, sy + len * .3);
        ctx.stroke();
      }
    }
    if (snowColor) {
      // Irregular settled-snow patches on the boughs: two or three
      // uneven mounds per tier at seeded spots, never a continuous
      // ribbon following every lobe (that read as regular icing).
      const patches = 2 + (rand() < .55 ? 1 : 0);
      for (let p = 0; p < patches; p++) {
        const fx = -.62 + rand() * 1.24;
        const px = x + fx * halfW;
        const pw = halfW * (.24 + rand() * .24);
        const py = bottomY - droop * (.08 + rand() * .38);
        const ph = Math.max(1.2, droop * (.28 + rand() * .30));
        ctx.globalAlpha = .5 + rand() * .3;
        ctx.fillStyle = snowColor;
        ctx.beginPath();
        ctx.moveTo(px - pw, py);
        ctx.quadraticCurveTo(px - pw * .45, py - ph * (.8 + rand() * .5), px, py - ph * .55);
        ctx.quadraticCurveTo(px + pw * .5, py - ph * (.5 + rand() * .5), px + pw, py - ph * .15);
        ctx.quadraticCurveTo(px + pw * .4, py + ph * .45, px, py + ph * .35);
        ctx.quadraticCurveTo(px - pw * .5, py + ph * .5, px - pw, py);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}

// Branching autumn tree: tapered trunk and leaders, then a clustered
// canopy (dark underside, mid tones, lit flecks) — never one lollipop.
function autumnTree(ctx, x, baseY, r, colors, rng, trunkColor) {
  if (!(r > 0)) return;
  const rand = rng ?? mulberry32(hashString(`tree|${x}|${baseY}|${r}`));
  const dark = colors[2] ?? colors[0];
  const light = colors[4] ?? colors[3] ?? colors[1] ?? colors[0];
  groundShadow(ctx, x + r * .1, baseY + r * .06, r * 1.2, r * .18, .20);
  const trunkTopX = x + r * .1;
  const trunkTopY = baseY - r * 1.55;
  // Trunk with root flare.
  ctx.fillStyle = trunkColor;
  ctx.beginPath();
  ctx.moveTo(x - r * .20, baseY);
  ctx.lineTo(x - r * .05, baseY - r * .5);
  ctx.lineTo(trunkTopX - r * .045, trunkTopY);
  ctx.lineTo(trunkTopX + r * .055, trunkTopY);
  ctx.lineTo(x + r * .07, baseY - r * .5);
  ctx.lineTo(x + r * .21, baseY);
  ctx.quadraticCurveTo(x, baseY + r * .05, x - r * .20, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 0, 0, .28)';
  ctx.lineWidth = Math.max(1, r * .035);
  ctx.lineCap = 'round';
  for (const fx of [-.09, .02]) {
    ctx.beginPath();
    ctx.moveTo(x + fx * r, baseY - r * .06);
    ctx.quadraticCurveTo(x + fx * r * .6, baseY - r * .6, trunkTopX + fx * r * .5, trunkTopY + r * .15);
    ctx.stroke();
  }
  // Leaders and forks, drawn fat-to-thin so limbs taper into the canopy.
  const leaders = [
    [x - r * .68, baseY - r * 1.42], [x + r * .04, baseY - r * 1.72], [x + r * .74, baseY - r * 1.4],
  ];
  ctx.strokeStyle = trunkColor;
  for (const [ex, ey] of leaders) {
    const mx = (x + trunkTopX) / 2 + (ex - x) * .18;
    const my = (baseY + ey) / 2;
    ctx.lineWidth = Math.max(1.2, r * .14);
    ctx.beginPath();
    ctx.moveTo(trunkTopX, trunkTopY);
    ctx.quadraticCurveTo(mx, my, (trunkTopX + ex) / 2, (trunkTopY + ey) / 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, r * .05);
    ctx.beginPath();
    ctx.moveTo((trunkTopX + ex) / 2, (trunkTopY + ey) / 2);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // Twig forks near each leader tip.
    ctx.lineWidth = Math.max(1, r * .028);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex + side * r * .22, ey - r * .14);
      ctx.stroke();
    }
  }
  // Cohesive canopy mass: ONE irregular silhouette first, so the crown
  // reads as a single tree — scattered solid circles detached from it
  // (the old bubble cluster) read as floating balls. Shading and leaf
  // tones are then laid INSIDE that silhouette: soft radial patches
  // clipped to it where the context supports clipping, plus small
  // flecks kept well inside the contour. Nothing floats outside.
  const cx = x + r * .05;
  const cy = baseY - r * 2.05;
  const canopySteps = 13;
  const canopyPts = [];
  const lobePhase = rand() * 6.2832;
  for (let i = 0; i < canopySteps; i++) {
    const angle = (i / canopySteps) * 6.2832;
    // Lobed outline: a seeded wave plus jitter, so the silhouette is a
    // leafy, bumped crown rather than a smooth balloon ellipse.
    const jitter = .88 + .13 * Math.sin(i * 2.1 + lobePhase) + rand() * .16;
    canopyPts.push([
      cx + Math.cos(angle) * r * 1.08 * jitter,
      cy + Math.sin(angle) * r * .78 * jitter,
    ]);
  }
  const canopyPath = () => {
    ctx.beginPath();
    const first = canopyPts[0];
    const last = canopyPts[canopySteps - 1];
    ctx.moveTo((first[0] + last[0]) / 2, (first[1] + last[1]) / 2);
    for (let i = 0; i < canopySteps; i++) {
      const p = canopyPts[i];
      const n = canopyPts[(i + 1) % canopySteps];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
    }
    ctx.closePath();
  };
  let canopyGrad = null;
  if (typeof ctx.createLinearGradient === 'function') {
    try {
      canopyGrad = ctx.createLinearGradient(cx - r * 1.1, cy - r * .8, cx + r * .7, cy + r * .85);
      canopyGrad.addColorStop(0, light);
      canopyGrad.addColorStop(.45, colors[1] ?? colors[0] ?? dark);
      canopyGrad.addColorStop(.78, colors[0] ?? dark);
      canopyGrad.addColorStop(1, dark);
    } catch { canopyGrad = null; }
  }
  canopyPath();
  ctx.fillStyle = canopyGrad ?? colors[0] ?? dark;
  ctx.fill();
  // Internal shading: dark underside, lit crown, mid-tone masses. All
  // are radial-gradient patches (alpha fading to zero at the rim, so
  // no hard circle edges), clipped to the silhouette when possible.
  const canClip = typeof ctx.clip === 'function' && typeof ctx.save === 'function' &&
    typeof ctx.restore === 'function';
  if (canClip) { ctx.save(); canopyPath(); ctx.clip(); }
  glowCircle(ctx, cx + r * .45, cy + r * .42, r * .85, dark, .5);
  glowCircle(ctx, cx - r * .1, cy + r * .55, r * .7, dark, .4);
  glowCircle(ctx, cx - r * .42, cy - r * .35, r * .75, light, .42);
  glowCircle(ctx, cx + r * .25, cy - r * .5, r * .5, colors[3] ?? light, .3);
  for (let i = 0; i < 16; i++) {
    const angle = rand() * 6.2832;
    const dist = Math.sqrt(rand()) * .7;
    glowCircle(ctx, cx + Math.cos(angle) * dist * r * 1.05, cy + Math.sin(angle) * dist * r * .72,
      r * (.34 + rand() * .30), colors[(rand() * colors.length) | 0], .38 + rand() * .3);
  }
  // Leaf texture inside the clip: clustered larger mottled leaf
  // clumps in varied tones, so the crown reads as dappled foliage,
  // not a smooth solid balloon — and not fine speckle either (tiny
  // dots at this scale read as gritty noise from full-screen view).
  for (let c = 0; c < 8; c++) {
    const cAngle = rand() * 6.2832;
    const cDist = Math.sqrt(rand()) * .72;
    const clusterX = cx + Math.cos(cAngle) * cDist * r * 1.05;
    const clusterY = cy + Math.sin(cAngle) * cDist * r * .72;
    for (let i = 0; i < 5; i++) {
      ctx.globalAlpha = .18 + rand() * .34;
      const pick = rand();
      ctx.fillStyle = pick < .4 ? dark : pick < .7 ? light : colors[(rand() * colors.length) | 0];
      ctx.beginPath();
      ctx.ellipse(clusterX + (rand() - .5) * r * .5, clusterY + (rand() - .5) * r * .38,
        Math.max(1, r * (.09 + rand() * .09)), Math.max(.7, r * (.05 + rand() * .05)),
        rand() * 3, 0, 6.2832);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  if (canClip) ctx.restore();
  // Soft perimeter lobes: gradient puffs centred ON the contour points
  // (heavily overlapping the mass, fading to transparent at the rim),
  // so the crown edge is a bumped leafy rim instead of one smooth
  // ellipse. They extend the silhouette where the jitter dipped.
  for (const [px, py] of canopyPts) {
    glowCircle(ctx, cx + (px - cx) * .92, cy + (py - cy) * .92,
      r * (.24 + rand() * .12), colors[(rand() * colors.length) | 0], .42);
  }
  // Individual leaf flecks catching the light — inside the contour.
  for (let i = 0; i < 16; i++) {
    const angle = rand() * 6.2832;
    const dist = Math.sqrt(rand()) * .68;
    ctx.globalAlpha = .55 + rand() * .45;
    ctx.fillStyle = rand() > .5 ? light : dark;
    ctx.beginPath();
    ctx.ellipse(cx + Math.cos(angle) * dist * r * 1.05, cy + Math.sin(angle) * dist * r * .75,
      Math.max(1, r * .06), Math.max(.7, r * .035), rand() * 3, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Fallen leaves heaped at the roots.
  for (let i = 0; i < 9; i++) {
    ctx.globalAlpha = .65 + rand() * .35;
    ctx.fillStyle = colors[(rand() * colors.length) | 0];
    ctx.beginPath();
    ctx.ellipse(x + (rand() - .5) * r * 1.5, baseY + r * .04 - rand() * r * .08,
      Math.max(1, r * .09), Math.max(.7, r * .045), rand() * 3, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Low shrub: one cohesive leafy mound (a single wavy silhouette
// sitting on the ground) with soft internal shading — not loose
// leaf balls that detach from each other at the edges.
function bush(ctx, x, baseY, r, colors, rng) {
  if (!(r > 0)) return;
  const rand = rng ?? mulberry32(hashString(`bush|${x}|${baseY}|${r}`));
  groundShadow(ctx, x, baseY + r * .12, r * 1.05, r * .22, .18);
  const bump = [.55 + rand() * .2, .72 + rand() * .1, .9 + rand() * .15, .68 + rand() * .1, .5 + rand() * .15];
  const moundPath = () => {
    ctx.beginPath();
    ctx.moveTo(x - r * 1.05, baseY);
    ctx.quadraticCurveTo(x - r * .8, baseY - r * bump[0], x - r * .35, baseY - r * bump[1]);
    ctx.quadraticCurveTo(x, baseY - r * bump[2], x + r * .4, baseY - r * bump[3]);
    ctx.quadraticCurveTo(x + r * .85, baseY - r * bump[4], x + r * 1.05, baseY);
    ctx.closePath();
  };
  ctx.fillStyle = colors[0] ?? '#9a6248';
  moundPath();
  ctx.fill();
  const canClip = typeof ctx.clip === 'function' && typeof ctx.save === 'function' &&
    typeof ctx.restore === 'function';
  if (canClip) { ctx.save(); moundPath(); ctx.clip(); }
  glowCircle(ctx, x + r * .35, baseY - r * .2, r * .65, colors[2] ?? colors[0], .35);
  glowCircle(ctx, x - r * .3, baseY - r * .6, r * .55, colors[4] ?? colors[1] ?? colors[0], .3);
  for (let i = 0; i < 6; i++) {
    glowCircle(ctx, x + (rand() - .5) * r * 1.2, baseY - r * (.25 + rand() * .45),
      r * (.3 + rand() * .25), colors[(rand() * colors.length) | 0], .35);
  }
  if (canClip) ctx.restore();
  // Leaf flecks inside the mound.
  for (let i = 0; i < 8; i++) {
    ctx.globalAlpha = .5 + rand() * .4;
    ctx.fillStyle = colors[(rand() * colors.length) | 0];
    ctx.beginPath();
    ctx.ellipse(x + (rand() - .5) * r * 1.3, baseY - r * (.18 + rand() * .5),
      Math.max(1, r * .09), Math.max(.7, r * .05), rand() * 3, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Connected fence run: continuous rails behind tapered posts that sink
// into the ground along the slope — no floating strokes.
function fenceRun(ctx, x1, y1, x2, y2, posts, h, wood) {
  if (!(posts >= 2) || x2 <= x1) return;
  const postH = h * .055;
  const railAt = frac => {
    ctx.fillStyle = wood;
    ctx.beginPath();
    ctx.moveTo(x1, y1 - postH * frac);
    ctx.lineTo(x2, y2 - postH * frac);
    ctx.lineTo(x2, y2 - postH * frac + h * .013);
    ctx.lineTo(x1, y1 - postH * frac + h * .013);
    ctx.closePath();
    ctx.fill();
  };
  railAt(.30);
  railAt(.68);
  const postW = Math.max(2, h * .014);
  for (let i = 0; i < posts; i++) {
    const fx = i / (posts - 1);
    const px = x1 + (x2 - x1) * fx;
    const py = y1 + (y2 - y1) * fx;
    ctx.fillStyle = wood;
    ctx.beginPath();
    ctx.moveTo(px - postW / 2, py + postH * .3);
    ctx.lineTo(px - postW * .42, py - postH);
    ctx.lineTo(px, py - postH * 1.12);
    ctx.lineTo(px + postW * .42, py - postH);
    ctx.lineTo(px + postW / 2, py + postH * .3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, .14)';
    ctx.fillRect(px - postW * .18, py - postH * .9, postW * .3, postH * 1.1);
    groundShadow(ctx, px + postW * .4, py + postH * .32, postW * .9, postH * .14, .18);
  }
}

// Faceted boulder: jittered silhouette, lit and shaded faces, snow cap.
function rock(ctx, x, y, rx, ry, palette, rng) {
  if (!(rx > 0) || !(ry > 0)) return;
  const rand = rng ?? mulberry32(hashString(`rock|${x}|${y}|${rx}`));
  groundShadow(ctx, x + rx * .08, y + ry * .78, rx * 1.05, ry * .34, .22);
  const points = [];
  const count = 8;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 6.2832 - Math.PI / 2;
    const jitter = .78 + rand() * .34;
    points.push([x + Math.cos(angle) * rx * jitter, y + Math.sin(angle) * ry * jitter]);
  }
  ctx.fillStyle = palette.rock ?? '#6d6f6a';
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  ctx.fill();
  // Lit facet, upper left.
  ctx.fillStyle = palette.rockLight ?? '#9a9c94';
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  ctx.lineTo(points[1][0], points[1][1]);
  ctx.lineTo(points[2][0], points[2][1] + ry * .25);
  ctx.lineTo(x - rx * .1, y - ry * .1);
  ctx.closePath();
  ctx.fill();
  // Shaded facet, lower right.
  ctx.fillStyle = palette.rockDark ?? 'rgba(0, 0, 0, .25)';
  ctx.globalAlpha = .55;
  ctx.beginPath();
  ctx.moveTo(points[3][0], points[3][1]);
  ctx.lineTo(points[4][0], points[4][1]);
  ctx.lineTo(points[5][0], points[5][1]);
  ctx.lineTo(x + rx * .15, y + ry * .1);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  // Snow settled on top.
  ctx.fillStyle = palette.snow;
  ctx.globalAlpha = .9;
  ctx.beginPath();
  ctx.ellipse(x - rx * .12, y - ry * .82, rx * .52, ry * .3, -.08, 0, 6.2832);
  ctx.fill();
  ctx.globalAlpha = 1;
  // A carrier crack or two.
  ctx.strokeStyle = 'rgba(20, 22, 20, .35)';
  ctx.lineWidth = Math.max(1, ry * .07);
  ctx.beginPath();
  ctx.moveTo(x - rx * .3, y - ry * .3);
  ctx.lineTo(x + rx * .05, y + ry * .05);
  ctx.lineTo(x + rx * .3, y + ry * .35);
  ctx.stroke();
}

function litWindow(ctx, x, y, w, h, palette, lit, trim) {
  if (lit) {
    ctx.globalAlpha = .22 * palette.windowAlpha;
    ctx.fillStyle = palette.accent;
    ctx.fillRect(x - w * .18, y - h * .14, w * 1.36, h * 1.28);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = trim;
  ctx.fillRect(x, y, w, h);
  const inset = Math.max(.8, w * .16);
  ctx.fillStyle = lit ? palette.accent : '#2e3d4a';
  ctx.globalAlpha = lit ? palette.windowAlpha : 1;
  ctx.fillRect(x + inset, y + inset, w - inset * 2, h - inset * 2);
  ctx.globalAlpha = 1;
  if (!lit) {
    ctx.strokeStyle = 'rgba(255, 255, 255, .28)';
    ctx.lineWidth = Math.max(1, w * .08);
    ctx.beginPath();
    ctx.moveTo(x + inset * 1.4, y + h - inset * 1.6);
    ctx.lineTo(x + w * .55, y + inset * 1.3);
    ctx.stroke();
  }
  // Mullions and sill.
  ctx.fillStyle = trim;
  const bar = Math.max(.8, w * .1);
  ctx.fillRect(x + w / 2 - bar / 2, y + inset, bar, h - inset * 2);
  ctx.fillRect(x + inset, y + h / 2 - bar / 2, w - inset * 2, bar);
  ctx.fillRect(x - w * .1, y + h, w * 1.2, Math.max(1, h * .13));
}

// A small detailed cottage: shaded side wall, snow-loaded two-slope roof,
// smoking chimney, framed lit windows, arched door with a wreath.
function house(ctx, x, baseY, w, h, palette, rng, wall) {
  if (!(w > 0) || !(h > 0)) return;
  const rand = rng ?? mulberry32(hashString(`house|${x}|${baseY}|${w}`));
  const trim = palette.trim ?? '#3a2d22';
  const roofColor = palette.roof ?? '#5d4a3d';
  const side = w * .18;
  const lift = h * .12;
  const frontW = w * .82;
  const roofH = h * .58;
  const ridgeX = x + frontW / 2;
  const apexY = baseY - h - roofH;
  const eaveLX = x - w * .12;
  const eaveRX = x + frontW + side + w * .07;
  const eaveRY = baseY - h - lift;
  groundShadow(ctx, x + w * .48, baseY + h * .05, w * .62, h * .1, .18);
  // Front + side walls, siding lines, shaded side face, foundation band.
  ctx.fillStyle = wall;
  ctx.fillRect(x, baseY - h, frontW, h);
  ctx.beginPath();
  ctx.moveTo(x + frontW, baseY - h);
  ctx.lineTo(x + frontW + side, baseY - h - lift);
  ctx.lineTo(x + w, baseY - lift);
  ctx.lineTo(x + w, baseY);
  ctx.lineTo(x + frontW, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(0, 0, 0, .18)';
  ctx.beginPath();
  ctx.moveTo(x + frontW, baseY - h);
  ctx.lineTo(x + frontW + side, baseY - h - lift);
  ctx.lineTo(x + w, baseY - lift);
  ctx.lineTo(x + w, baseY);
  ctx.lineTo(x + frontW, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 0, 0, .14)';
  ctx.lineWidth = Math.max(1, w * .008);
  for (let i = 1; i < 5; i++) {
    const sx = x + (frontW * i) / 5;
    ctx.beginPath();
    ctx.moveTo(sx, baseY - h + h * .06);
    ctx.lineTo(sx, baseY - h * .12);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0, 0, 0, .20)';
  ctx.fillRect(x, baseY - h * .12, frontW, h * .12);
  ctx.beginPath();
  ctx.moveTo(x + frontW, baseY - h * .12);
  ctx.lineTo(x + w, baseY - lift - h * .12);
  ctx.lineTo(x + w, baseY);
  ctx.lineTo(x + frontW, baseY);
  ctx.closePath();
  ctx.fill();
  // Gable triangle in the front wall colour, lightly lifted.
  ctx.fillStyle = wall;
  ctx.beginPath();
  ctx.moveTo(x, baseY - h);
  ctx.lineTo(ridgeX, apexY + roofH * .08);
  ctx.lineTo(x + frontW, baseY - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, .08)';
  ctx.beginPath();
  ctx.moveTo(x, baseY - h);
  ctx.lineTo(ridgeX, apexY + roofH * .08);
  ctx.lineTo(x + frontW, baseY - h);
  ctx.closePath();
  ctx.fill();
  // Two roof slopes meeting at the ridge; right slope shaded.
  ctx.fillStyle = roofColor;
  ctx.beginPath();
  ctx.moveTo(eaveLX, baseY - h + Math.max(1, h * .03));
  ctx.lineTo(ridgeX, apexY);
  ctx.lineTo(ridgeX, baseY - h);
  ctx.lineTo(eaveLX, baseY - h);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(ridgeX, apexY);
  ctx.lineTo(eaveRX, eaveRY + Math.max(1, h * .03));
  ctx.lineTo(x + frontW + side, eaveRY);
  ctx.lineTo(ridgeX, baseY - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, .10)';
  ctx.beginPath();
  ctx.moveTo(eaveLX, baseY - h + Math.max(1, h * .03));
  ctx.lineTo(ridgeX, apexY);
  ctx.lineTo(ridgeX, baseY - h);
  ctx.lineTo(eaveLX, baseY - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(0, 0, 0, .18)';
  ctx.beginPath();
  ctx.moveTo(ridgeX, apexY);
  ctx.lineTo(eaveRX, eaveRY + Math.max(1, h * .03));
  ctx.lineTo(x + frontW + side, eaveRY);
  ctx.lineTo(ridgeX, baseY - h);
  ctx.closePath();
  ctx.fill();
  // Snow loaded along the ridge and eaves.
  ctx.strokeStyle = palette.snow;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.5, h * .11);
  ctx.globalAlpha = .92;
  ctx.beginPath();
  ctx.moveTo(ridgeX - w * .17, apexY + roofH * .3);
  ctx.lineTo(ridgeX, apexY + h * .02);
  ctx.lineTo(ridgeX + w * .17, apexY + roofH * .12 + lift * .4);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = palette.snow;
  for (const [sx, sy] of [[eaveLX + w * .1, baseY - h + h * .05], [eaveRX - w * .12, eaveRY + h * .05]]) {
    ctx.beginPath();
    ctx.ellipse(sx, sy, w * .09, Math.max(1, h * .045), 0, 0, 6.2832);
    ctx.fill();
  }
  // Eaves shadow line.
  ctx.fillStyle = 'rgba(0, 0, 0, .25)';
  ctx.fillRect(x - w * .02, baseY - h, frontW + w * .04, Math.max(1, h * .05));
  // Chimney on the right slope (its foot follows the slope), cap + smoke.
  const chimX = x + w * .64;
  const slopeSpan = Math.max(1, eaveRX - ridgeX);
  const slopeY = apexY + (eaveRY - apexY) * Math.min(1, Math.max(0, (chimX - ridgeX) / slopeSpan));
  const chimW = Math.max(2, w * .13);
  const chimTop = slopeY - h * .42;
  ctx.fillStyle = '#7a5a4a';
  ctx.fillRect(chimX, chimTop, chimW, slopeY + h * .16 - chimTop);
  ctx.fillStyle = 'rgba(0, 0, 0, .22)';
  ctx.fillRect(chimX, chimTop + h * .12, chimW, Math.max(1, h * .045));
  ctx.fillRect(chimX, chimTop + h * .26, chimW, Math.max(1, h * .045));
  ctx.fillStyle = roofColor;
  ctx.fillRect(chimX - chimW * .22, chimTop - Math.max(1, h * .06), chimW * 1.44, Math.max(1.5, h * .07));
  ctx.fillStyle = palette.snow;
  ctx.fillRect(chimX - chimW * .22, chimTop - Math.max(1, h * .07), chimW * 1.44, Math.max(1, h * .03));
  if (h > 34) {
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = .24 - i * .06;
      ctx.fillStyle = '#ece9e0';
      ctx.beginPath();
      ctx.arc(chimX + chimW * .5 + i * w * .09, chimTop - h * .16 - i * h * .17,
        Math.max(1.5, w * (.045 + i * .025)), 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // Round attic window in the gable.
  const atticR = Math.max(1.6, w * .07);
  const atticX = ridgeX;
  const atticY = baseY - h - roofH * .34;
  ctx.fillStyle = trim;
  ctx.beginPath();
  ctx.arc(atticX, atticY, atticR, 0, 6.2832);
  ctx.fill();
  const atticLit = rand() < .3 + palette.windowAlpha * .6;
  ctx.fillStyle = atticLit ? palette.accent : '#2e3d4a';
  ctx.globalAlpha = atticLit ? palette.windowAlpha : 1;
  ctx.beginPath();
  ctx.arc(atticX, atticY, atticR * .72, 0, 6.2832);
  ctx.fill();
  ctx.globalAlpha = 1;
  // Arched door with frame, knob, step and a small wreath.
  const doorW = w * .17;
  const doorH = h * .52;
  const doorX = x + w * .325;
  const doorY = baseY - doorH;
  ctx.fillStyle = trim;
  ctx.fillRect(doorX - Math.max(1, w * .02), doorY - doorH * .16, doorW + w * .04, doorH * 1.16);
  ctx.fillStyle = palette.door ?? '#4c382a';
  ctx.fillRect(doorX, doorY, doorW, doorH);
  ctx.beginPath();
  ctx.arc(doorX + doorW / 2, doorY, doorW / 2, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(doorX + doorW * .78, doorY + doorH * .52, Math.max(1, w * .022), 0, 6.2832);
  ctx.fill();
  if (doorH > 30) {
    ctx.strokeStyle = '#3f6b4a';
    ctx.lineWidth = Math.max(1.2, w * .03);
    ctx.beginPath();
    ctx.arc(doorX + doorW / 2, doorY + doorH * .34, doorW * .26, 0, 6.2832);
    ctx.stroke();
    ctx.fillStyle = '#b0483e';
    for (const [fx, fy] of [[-.26, -.1], [.2, -.18], [.05, .26]]) {
      ctx.beginPath();
      ctx.arc(doorX + doorW / 2 + fx * doorW, doorY + doorH * .34 + fy * doorW, Math.max(.8, w * .016), 0, 6.2832);
      ctx.fill();
    }
  }
  ctx.fillStyle = 'rgba(0, 0, 0, .22)';
  ctx.fillRect(doorX - w * .03, baseY, doorW + w * .06, Math.max(1, h * .05));
  // Porch light beside the door.
  if (palette.windowAlpha > .3) {
    glowCircle(ctx, doorX + doorW + w * .07, doorY + doorH * .3, Math.max(2, w * .07),
      palette.accent, .3 * palette.windowAlpha);
  }
  // Two framed front windows; lighting follows the palette with variation.
  const winW = w * .2;
  const winH = h * .3;
  const winY = baseY - h * .8;
  for (const fx of [.07, .57]) {
    const lit = rand() < .22 + palette.windowAlpha * .68;
    litWindow(ctx, x + w * fx, winY, winW, winH, palette, lit, trim);
    if (h > 44) {
      // Flower box under the sill.
      ctx.fillStyle = '#5d4a3d';
      ctx.fillRect(x + w * fx - w * .02, winY + winH + h * .045, winW + w * .04, Math.max(1.5, h * .05));
      ctx.fillStyle = '#4a6248';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(x + w * fx + winW * (.25 + i * .25), winY + winH + h * .04, Math.max(1, w * .028), 0, 6.2832);
        ctx.fill();
      }
    }
  }
}

// Victorian lamppost: flared base, tapered post with a ladder peg, and a
// framed lantern whose glass and light pool glow with a radial gradient.
function lamppost(ctx, x, baseY, height, palette) {
  if (!(height > 0)) return;
  const dark = '#26302a';
  const topY = baseY - height * .84;
  groundShadow(ctx, x, baseY + height * .02, height * .16, height * .035, .18);
  // Light pool on the ground first, so the post stands in it.
  ctx.globalAlpha = .16 * Math.max(.3, palette.windowAlpha);
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.ellipse(x, baseY + height * .015, height * .34, height * .07, 0, 0, 6.2832);
  ctx.fill();
  ctx.globalAlpha = 1;
  // Tapered post + flared foot + collar.
  const footHalf = height * .045;
  const postHalf = height * .016;
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(x - footHalf * 1.6, baseY);
  ctx.lineTo(x - postHalf, baseY - height * .14);
  ctx.lineTo(x - postHalf * .8, topY);
  ctx.lineTo(x + postHalf * .8, topY);
  ctx.lineTo(x + postHalf, baseY - height * .14);
  ctx.lineTo(x + footHalf * 1.6, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(x - height * .035, baseY - height * .30, height * .07, height * .025);
  ctx.fillRect(x - height * .05, baseY - height * .68, height * .10, Math.max(1, height * .018));
  ctx.fillStyle = 'rgba(255, 255, 255, .14)';
  ctx.fillRect(x - postHalf * .9, baseY - height * .8, Math.max(1, height * .008), height * .66);
  // Lantern glow behind the glass.
  const glassY = baseY - height * .92;
  const glassH = height * .17;
  const glassHalf = height * .068;
  glowCircle(ctx, x, glassY, height * .42, palette.accent, .34 * Math.max(.25, palette.windowAlpha));
  // Glass.
  ctx.globalAlpha = Math.max(.35, palette.windowAlpha);
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.moveTo(x - glassHalf * .8, glassY - glassH / 2);
  ctx.lineTo(x + glassHalf * .8, glassY - glassH / 2);
  ctx.lineTo(x + glassHalf, glassY + glassH / 2);
  ctx.lineTo(x - glassHalf, glassY + glassH / 2);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  // Frame: cap roof with snow, finial, corner posts, base drop.
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(x - glassHalf * 1.7, glassY - glassH * .55);
  ctx.lineTo(x, glassY - glassH * 1.25);
  ctx.lineTo(x + glassHalf * 1.7, glassY - glassH * .55);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = palette.snow;
  ctx.globalAlpha = .85;
  ctx.beginPath();
  ctx.moveTo(x - glassHalf * .7, glassY - glassH * .95);
  ctx.lineTo(x, glassY - glassH * 1.25);
  ctx.lineTo(x + glassHalf * .7, glassY - glassH * .95);
  ctx.lineTo(x, glassY - glassH * .82);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.arc(x, glassY - glassH * 1.38, Math.max(1.2, height * .016), 0, 6.2832);
  ctx.fill();
  ctx.fillRect(x - glassHalf * 1.05, glassY + glassH * .5, glassHalf * 2.1, Math.max(1, height * .014));
  ctx.beginPath();
  ctx.arc(x, glassY + glassH * .72, Math.max(1, height * .014), 0, 6.2832);
  ctx.fill();
}

function drawClouds(ctx, w, h, palette, rng) {
  // Soft single-layer clouds: each cloud is a row of overlapping puffs,
  // every puff filled with a radial gradient whose alpha fades to zero
  // at its rim. One pass only — no offset underlay copy (that double
  // image was the "caterpillar") — and because every puff fades out
  // completely, the overlaps blend with no hard lens outlines and no
  // scalloped silhouette. Puffs are squashed to wide ovals when the
  // context supports transforms, so the cloud lies flat and wispy
  // rather than stacking into balls.
  const alpha = palette.tod === 'night' ? .14 : palette.tod === 'midday' ? .34 : .27;
  const puffs = [
    // [x offset, y offset, radius] in units of the cloud scale. Seven
    // closely-spaced puffs (spacing well under their radii) so the
    // overlaps accumulate into one continuous body; widely spaced
    // puffs showed each oval rim as a segmented pill row.
    [-1.5, .14, .72], [-.95, 0, .92], [-.35, -.1, 1.02], [.3, -.14, 1.1],
    [.95, -.02, .96], [1.5, .12, .8], [2.0, .2, .58],
  ];
  const canSquash = typeof ctx.save === 'function' && typeof ctx.restore === 'function' &&
    typeof ctx.translate === 'function' && typeof ctx.scale === 'function';
  for (let i = 0; i < 3; i++) {
    const cx = (.14 + rng() * .72) * w;
    const cy = h * (.10 + rng() * .15);
    const scale = w * (.045 + rng() * .028);
    // Unifying base glow centred on the cloud itself (same pass, same
    // centre — not an offset underlay copy): one wide, very soft body
    // under the puffs so gaps between lobes fill in and the cloud
    // reads as a single wispy mass.
    {
      const baseGradient = radialGlow(ctx, canSquash ? 0 : cx, canSquash ? 0 : cy, scale * 2.4, [
        [0, `rgba(255, 255, 255, ${alpha * .5})`],
        [.7, `rgba(255, 255, 255, ${alpha * .28})`],
        [1, 'rgba(255, 255, 255, 0)'],
      ]);
      ctx.fillStyle = baseGradient ?? `rgba(255, 255, 255, ${alpha * .3})`;
      ctx.beginPath();
      if (canSquash) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, .38);
        ctx.arc(0, 0, scale * 2.4, 0, 6.2832);
      } else {
        ctx.ellipse(cx, cy, scale * 2.4, scale * 2.4 * .38, 0, 0, 6.2832);
      }
      ctx.fill();
      if (canSquash) ctx.restore();
    }
    for (const [ox, oy, pr] of puffs) {
      const px = cx + ox * scale;
      const py = cy + oy * scale;
      const prr = pr * scale;
      if (canSquash) {
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(1, .38);
      }
      const gradient = radialGlow(ctx, canSquash ? 0 : px, canSquash ? 0 : py, prr, [
        [0, `rgba(255, 255, 255, ${alpha * .88})`],
        [.55, `rgba(255, 255, 255, ${alpha * .78})`],
        [.82, `rgba(255, 255, 255, ${alpha * .34})`],
        [1, 'rgba(255, 255, 255, 0)'],
      ]);
      ctx.fillStyle = gradient ?? `rgba(255, 255, 255, ${alpha * .6})`;
      ctx.beginPath();
      if (canSquash) ctx.arc(0, 0, prr, 0, 6.2832);
      else ctx.ellipse(px, py, prr, prr * .38, 0, 0, 6.2832);
      ctx.fill();
      if (canSquash) ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

// Snow sparkle + drift shading across a ground band.
function snowTexture(ctx, w, h, y0, palette, rng) {
  for (let i = 0; i < 12; i++) {
    const x = rng() * w;
    const y = y0 + rng() * (h - y0);
    const rx = w * (.014 + rng() * .03);
    ctx.fillStyle = withAlpha(palette.near, .07);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, Math.max(1, rx * .2), 0, 0, 6.2832);
    ctx.fill();
    ctx.globalAlpha = .18;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(x - rx * .2, y - Math.max(1, rx * .1), rx * .55, Math.max(.8, rx * .1), 0, 0, 6.2832);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (h > 300) {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 46; i++) {
      ctx.globalAlpha = .25 + rng() * .6;
      ctx.beginPath();
      ctx.arc(rng() * w, y0 + rng() * (h - y0), .7 + rng() * 1.1, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

function drawSky(ctx, w, h, palette, rng) {
  const gradient = ctx.createLinearGradient(0, 0, 0, h * .75);
  gradient.addColorStop(0, palette.skyTop);
  gradient.addColorStop(.55, palette.skyMid);
  gradient.addColorStop(1, palette.skyBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  if (palette.starAlpha > 0) {
    ctx.fillStyle = '#f2f0e9';
    for (let i = 0; i < 52; i++) {
      ctx.globalAlpha = palette.starAlpha * (.35 + rng() * .65);
      ctx.beginPath();
      ctx.arc(rng() * w, rng() * h * .5, .6 + rng() * 1.4, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  drawClouds(ctx, w, h, palette, rng);
  const sx = palette.sunX * w;
  const sy = palette.sunY * h * .62;
  const sr = Math.max(6, h * .052);
  // Soft radial halo fading into the sky — never a flat glow disc.
  glowCircle(ctx, sx, sy, sr * 3.6, palette.sun, palette.tod === 'night' ? .32 : .5);
  // Centred core that blends into the glow: one radial gradient at the
  // sun's own centre (brightest at the middle, through the sun colour,
  // transparent at the rim). An offset white disc on top of a flat sun
  // disc was the "fried egg" — there is no second, offset core here.
  const isMoon = palette.tod === 'night';
  const coreGradient = radialGlow(ctx, sx, sy, sr * 1.28, isMoon ? [
    [0, 'rgba(248, 250, 251, .92)'],
    [.5, withAlpha(palette.sun, .95)],
    [.85, withAlpha(palette.sun, .92)],
    [1, withAlpha(palette.sun, 0)],
  ] : [
    [0, withAlpha(palette.sun, .98)],
    [.45, withAlpha(palette.sun, .97)],
    [.8, withAlpha(palette.sun, .88)],
    [1, withAlpha(palette.sun, 0)],
  ]);
  ctx.fillStyle = coreGradient ?? palette.sun;
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 1.28, 0, 6.2832);
  ctx.fill();
  if (isMoon) {
    // Soft darker moon patches (gradient-faded, so no hard crater rims).
    glowCircle(ctx, sx - sr * .32, sy - sr * .18, sr * .24, palette.skyTop, .08);
    glowCircle(ctx, sx + sr * .28, sy + sr * .32, sr * .17, palette.skyTop, .06);
  }
}

export function drawWallpaperScene(ctx, width, height, sceneId, tod) {
  if (!ctx || !(width > 0) || !(height > 0)) return;
  const palette = getScenePalette(sceneId, tod);
  const scene = palette.scene;
  const rng = mulberry32(hashString(`${scene}|${palette.tod}|${Math.round(width)}x${Math.round(height)}`));
  const w = width;
  const h = height;
  drawSky(ctx, w, h, palette, rng);
  distantRidge(ctx, w, h, palette, rng, scene !== 'autumn-hills');
  hillBand(ctx, w, h, h * .60, h * .07, rng, palette.far);
  hillBand(ctx, w, h, h * .70, h * .05, rng, palette.near);

  if (scene === 'snowy-village') {
    // Snow ground with a soft sheen toward the viewer.
    const groundGrad = ctx.createLinearGradient(0, h * .68, 0, h);
    groundGrad.addColorStop(0, palette.ground);
    groundGrad.addColorStop(1, withAlpha(palette.snow, .92));
    ctx.fillStyle = groundGrad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * .74);
    ctx.quadraticCurveTo(w * .5, h * .66, w, h * .74);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    snowTexture(ctx, w, h, h * .74, palette, rng);
    const backY = h * .775;
    const frontY = h * .845;
    // Back row: smaller, muted cottages between the pines.
    const backHouses = [
      { x: .06, w: .085, bh: .062, wall: palette.houseWall2 },
      { x: .30, w: .075, bh: .056, wall: palette.houseWall },
      { x: .60, w: .088, bh: .064, wall: palette.houseWall },
      { x: .845, w: .078, bh: .058, wall: palette.houseWall2 },
    ];
    for (const spec of backHouses)
      house(ctx, spec.x * w, backY, spec.w * w, spec.bh * h, palette, rng, spec.wall);
    pine(ctx, w * .205, backY + h * .005, h * .17, palette.tree, palette.snow, rng);
    pine(ctx, w * .475, backY, h * .14, palette.tree, palette.snow, rng);
    pine(ctx, w * .76, backY + h * .005, h * .18, palette.tree, palette.snow, rng);
    // Front row: the detailed cottages either side of the path.
    const frontHouses = [
      { x: .13, w: .105, bh: .088, wall: palette.houseWall },
      { x: .335, w: .092, bh: .078, wall: palette.houseWall2 },
      { x: .665, w: .11, bh: .09, wall: palette.houseWall },
      { x: .845, w: .095, bh: .08, wall: palette.houseWall2 },
    ];
    for (const spec of frontHouses)
      house(ctx, spec.x * w, frontY, spec.w * w, spec.bh * h, palette, rng, spec.wall);
    pine(ctx, w * .045, frontY + h * .012, h * .26, palette.tree, palette.snow, rng);
    pine(ctx, w * .955, frontY + h * .012, h * .28, palette.tree, palette.snow, rng);
    pine(ctx, w * .565, frontY, h * .18, palette.tree, palette.snow, rng);
    // Trodden path to the village centre: layered soft strokes along a
    // gentle curve (wide and faint at the feathered edge, narrower and
    // firmer in the middle) instead of a hard dark wedge polygon, with
    // a few subtle stones pressed into it — no plate-like snow caps.
    ctx.lineCap = 'round';
    const pathPass = (widthFactor, color, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, h * widthFactor);
      ctx.beginPath();
      ctx.moveTo(w * .55, frontY + h * .01);
      ctx.quadraticCurveTo(w * .525, h * .92, w * .535, h);
      ctx.stroke();
    };
    pathPass(.062, palette.near, .08);
    pathPass(.042, palette.near, .10);
    pathPass(.024, palette.near, .09);
    pathPass(.012, '#ffffff', .06);
    ctx.globalAlpha = 1;
    for (let i = 0; i < 5; i++) {
      const depth = .1 + i * .18 + rng() * .05;
      const fy = frontY + (h - frontY) * depth;
      const fx = w * (.55 - .015 * depth) + (rng() - .5) * w * (.015 + .04 * depth);
      const rx = Math.max(1.5, w * (.004 + rng() * .004) * (.65 + depth * .8));
      ctx.globalAlpha = .05 + rng() * .05;
      ctx.fillStyle = palette.near;
      ctx.beginPath();
      ctx.ellipse(fx, fy, rx, rx * .38, (rng() - .5) * .4, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Lampposts with posts, lanterns and light pools along the front row.
    lamppost(ctx, w * .265, frontY + h * .045, h * .185, palette);
    lamppost(ctx, w * .505, frontY + h * .02, h * .145, palette);
    lamppost(ctx, w * .755, frontY + h * .045, h * .185, palette);
    lamppost(ctx, w * .415, backY + h * .03, h * .11, palette);
  } else if (scene === 'pine-forest') {
    // Distant tree line, then a snowy clearing framed by pines.
    for (let x = w * .02; x < w; x += w * .045)
      pine(ctx, x + rng() * w * .015, h * .68, h * (.10 + rng() * .07), palette.treeFar, null, rng);
    const clearGrad = ctx.createLinearGradient(0, h * .64, 0, h);
    clearGrad.addColorStop(0, palette.ground);
    clearGrad.addColorStop(1, palette.snow);
    ctx.fillStyle = clearGrad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * .70);
    ctx.quadraticCurveTo(w * .5, h * .64, w, h * .70);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    snowTexture(ctx, w, h, h * .70, palette, rng);
    const backs = [.30, .55, .72];
    for (const fx of backs)
      pine(ctx, fx * w, h * .78, h * (.34 + rng() * .08), palette.treeFar, palette.snow, rng);
    pine(ctx, w * .42, h * .84, h * .30, palette.tree, palette.snow, rng);
    pine(ctx, w * .07, h * .96, h * .72, palette.tree, palette.snow, rng);
    pine(ctx, w * .165, h * .905, h * .52, palette.tree, palette.snow, rng);
    pine(ctx, w * .935, h * .96, h * .74, palette.tree, palette.snow, rng);
    pine(ctx, w * .84, h * .905, h * .54, palette.tree, palette.snow, rng);
    pine(ctx, w * .26, h * .92, h * .40, palette.tree, palette.snow, rng);
    // Saplings in the clearing.
    pine(ctx, w * .36, h * .875, h * .16, palette.tree, palette.snow, rng);
    pine(ctx, w * .66, h * .89, h * .2, palette.tree, palette.snow, rng);
    // Fallen log: a shaded cylinder lying on the snow — vertical
    // gradient body (lit crown, dark underside), wavy bark furrows,
    // and a full cut end face with concentric growth rings. (A flat
    // filled rectangle with two straight lines read as a plank.)
    const logY = h * .885;
    const logD = h * .032;
    const logCY = logY + logD / 2;
    const logX1 = w * .40;
    const logX2 = w * .605;
    groundShadow(ctx, (logX1 + logX2) / 2, logY + logD + h * .008, w * .115, h * .014, .2);
    let logGrad = null;
    if (typeof ctx.createLinearGradient === 'function') {
      try {
        logGrad = ctx.createLinearGradient(0, logY, 0, logY + logD);
        logGrad.addColorStop(0, '#8a6a4d');
        logGrad.addColorStop(.35, palette.trunk);
        logGrad.addColorStop(.78, '#4a3524');
        logGrad.addColorStop(1, '#33241a');
      } catch { logGrad = null; }
    }
    ctx.fillStyle = logGrad ?? palette.trunk;
    ctx.fillRect(logX1, logY, logX2 - logX1, logD);
    // Lit crown strip and shaded underside sell the round section.
    ctx.globalAlpha = .35;
    ctx.fillStyle = '#e8d2a8';
    ctx.fillRect(logX1, logY, logX2 - logX1, Math.max(1, logD * .16));
    ctx.globalAlpha = .28;
    ctx.fillStyle = '#241708';
    ctx.fillRect(logX1, logY + logD * .78, logX2 - logX1, logD * .22);
    ctx.globalAlpha = 1;
    // Wavy bark furrows following the cylinder, stopping at the end face.
    ctx.strokeStyle = 'rgba(20, 12, 6, .35)';
    ctx.lineWidth = Math.max(1, h * .002);
    ctx.lineCap = 'round';
    for (const fy of [.30, .50, .68]) {
      const baseLineY = logY + logD * fy;
      ctx.beginPath();
      ctx.moveTo(logX1 + w * .004, baseLineY);
      for (let seg = 1; seg <= 4; seg++) {
        const sx = logX1 + ((logX2 - logX1 - w * .012) * seg) / 4;
        ctx.quadraticCurveTo(
          sx - (logX2 - logX1) / 8, baseLineY + (rng() - .5) * logD * .12,
          sx, baseLineY + (rng() - .5) * logD * .08);
      }
      ctx.stroke();
    }
    // Rounded shadowed break at the left end.
    const endRx = Math.max(2, logD * .42);
    const endRy = logD / 2;
    ctx.fillStyle = '#4a3826';
    ctx.beginPath();
    ctx.ellipse(logX1, logCY, endRx * .55, endRy, 0, 0, 6.2832);
    ctx.fill();
    // Cut end face: pale wood, bark rim, concentric growth rings, pith.
    ctx.fillStyle = '#c9a87e';
    ctx.beginPath();
    ctx.ellipse(logX2, logCY, endRx, endRy, 0, 0, 6.2832);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70, 50, 30, .65)';
    ctx.lineWidth = Math.max(1, logD * .10);
    ctx.beginPath();
    ctx.ellipse(logX2, logCY, endRx, endRy, 0, 0, 6.2832);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(110, 82, 50, .55)';
    for (const f of [.72, .48, .24]) {
      ctx.lineWidth = Math.max(.8, logD * .045);
      ctx.beginPath();
      ctx.ellipse(logX2, logCY, endRx * f, endRy * f, 0, 0, 6.2832);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(90, 64, 38, .7)';
    ctx.beginPath();
    ctx.arc(logX2, logCY, Math.max(1, logD * .06), 0, 6.2832);
    ctx.fill();
    // Irregular snow mounds settled along the back (uneven spacing).
    ctx.fillStyle = palette.snow;
    for (const [fx, fw, fh] of [[.435, .045, .013], [.505, .065, .018], [.57, .038, .012]]) {
      ctx.globalAlpha = .92;
      ctx.beginPath();
      ctx.moveTo(w * (fx - fw), logY + Math.max(1, logD * .08));
      ctx.quadraticCurveTo(w * fx, logY - h * fh, w * (fx + fw), logY + Math.max(1, logD * .08));
      ctx.quadraticCurveTo(w * fx, logY + Math.max(1.5, logD * .22), w * (fx - fw), logY + Math.max(1, logD * .08));
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Broken branch stub on the log.
    ctx.strokeStyle = palette.trunk;
    ctx.lineWidth = Math.max(1.5, h * .008);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(w * .52, logY + logD * .25);
    ctx.lineTo(w * .533, logY - h * .022);
    ctx.moveTo(w * .528, logY - h * .014);
    ctx.lineTo(w * .54, logY - h * .03);
    ctx.stroke();
    rock(ctx, w * .315, h * .93, w * .022, h * .018, { ...palette, rock: '#6d6f6a', rockLight: '#9a9c94', rockDark: '#484a45' }, rng);
    rock(ctx, w * .71, h * .945, w * .016, h * .013, { ...palette, rock: '#6d6f6a', rockLight: '#9a9c94', rockDark: '#484a45' }, rng);
  } else if (scene === 'frozen-lake') {
    for (let x = w * .03; x < w; x += w * .05)
      pine(ctx, x + rng() * w * .015, h * .62, h * (.09 + rng() * .06), palette.treeFar, null, rng);
    // Snowy shore.
    const shoreGrad = ctx.createLinearGradient(0, h * .64, 0, h);
    shoreGrad.addColorStop(0, palette.snow);
    shoreGrad.addColorStop(1, withAlpha(palette.snow, .9));
    ctx.fillStyle = shoreGrad;
    ctx.beginPath();
    ctx.moveTo(0, h * .72);
    ctx.quadraticCurveTo(w * .5, h * .64, w, h * .72);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    snowTexture(ctx, w, h * .8, h * .68, palette, rng);
    // The ice: a broad flattened shape with a lighter centre sheen.
    const iceGradient = ctx.createLinearGradient(0, h * .68, 0, h);
    iceGradient.addColorStop(0, palette.ground);
    iceGradient.addColorStop(1, palette.snow);
    ctx.fillStyle = iceGradient;
    ctx.beginPath();
    ctx.ellipse(w / 2, h * .86, w * .42, h * .17, 0, 0, 6.2832);
    ctx.fill();
    ctx.globalAlpha = .17;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(w * .38, h * .82, w * .15, h * .03, -.08, 0, 6.2832);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(w * .62, h * .9, w * .09, h * .02, .05, 0, 6.2832);
    ctx.fill();
    ctx.globalAlpha = 1;
    // Reflected pines: ONE soft vertical gradient streak per tree
    // under the far shore (a radial gradient squashed horizontally, so
    // alpha fades at every edge — top, bottom and both sides), plus a
    // few smaller breakup glows wobbling along it, so the reflection
    // reads as continuous broken water/ice glare. (Solid ellipse
    // segments, however tall, showed their hard rims as strings of
    // grey pearls; filled triangles read as pennants.)
    const canSquashStreak = typeof ctx.save === 'function' && typeof ctx.restore === 'function' &&
      typeof ctx.translate === 'function' && typeof ctx.scale === 'function';
    for (let i = 0; i < 9; i++) {
      const fx = .14 + i * .09 + rng() * .02;
      const topY = h * .735;
      const streakH = h * (.055 + rng() * .035);
      const midY = topY + streakH / 2;
      let segX = fx * w;
      const streakGradient = radialGlow(ctx,
        canSquashStreak ? 0 : segX, canSquashStreak ? 0 : midY, streakH / 2, [
          [0, withAlpha(palette.treeFar, .22)],
          [.55, withAlpha(palette.treeFar, .11)],
          [1, withAlpha(palette.treeFar, 0)],
        ]);
      ctx.fillStyle = streakGradient ?? withAlpha(palette.treeFar, .12);
      ctx.beginPath();
      if (canSquashStreak) {
        ctx.save();
        ctx.translate(segX, midY);
        ctx.scale(.30, 1);
        ctx.arc(0, 0, streakH / 2, 0, 6.2832);
      } else {
        ctx.ellipse(segX, midY, Math.max(1, w * .006), streakH / 2, 0, 0, 6.2832);
      }
      ctx.fill();
      if (canSquashStreak) ctx.restore();
      for (let seg = 1; seg <= 3; seg++) {
        segX += (rng() - .5) * w * .008;
        glowCircle(ctx, segX, topY + (streakH * seg) / 4,
          Math.max(2, streakH * .16 * (1 - seg * .12)), palette.treeFar,
          Math.max(.04, .12 - seg * .025));
      }
    }
    ctx.globalAlpha = 1;
    // Pressure ridge: a jagged bright seam with a shaded underside.
    ctx.strokeStyle = 'rgba(255, 255, 255, .75)';
    ctx.lineWidth = Math.max(1, h * .004);
    ctx.beginPath();
    ctx.moveTo(w * .16, h * .845);
    for (let i = 1; i <= 8; i++)
      ctx.lineTo(w * (.16 + i * .085), h * (.845 + (i % 2 ? -.012 : .008) + rng() * .008));
    ctx.stroke();
    ctx.strokeStyle = palette.near;
    ctx.globalAlpha = .35;
    ctx.beginPath();
    ctx.moveTo(w * .16, h * .855);
    for (let i = 1; i <= 8; i++)
      ctx.lineTo(w * (.16 + i * .085), h * (.855 + (i % 2 ? -.01 : .006)));
    ctx.stroke();
    ctx.globalAlpha = 1;
    // Cracks branching across the ice: short, faint, tightly stepped
    // so they read as fine surface fractures, not stray scribbles.
    ctx.strokeStyle = palette.near;
    ctx.globalAlpha = .32;
    for (let i = 0; i < 5; i++) {
      ctx.lineWidth = Math.max(1, h * .002);
      ctx.beginPath();
      let x = w * (.2 + rng() * .6);
      let y = h * (.76 + rng() * .18);
      ctx.moveTo(x, y);
      for (let step = 0; step < 3; step++) {
        x += (rng() - .5) * w * .05;
        y += (rng() - .3) * h * .028;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // Skate arcs scored into the surface.
    ctx.strokeStyle = 'rgba(255, 255, 255, .55)';
    ctx.lineWidth = Math.max(1, h * .0025);
    for (const [fx, fy, r] of [[.38, .9, .055], [.55, .86, .04], [.63, .93, .065]]) {
      ctx.beginPath();
      ctx.arc(fx * w, fy * h, r * w, .3, 2.2);
      ctx.stroke();
    }
    // Shore boulders: shaded clusters with snow caps, plus pebbles.
    rock(ctx, w * .105, h * .815, w * .034, h * .034, palette, rng);
    rock(ctx, w * .155, h * .845, w * .02, h * .02, palette, rng);
    rock(ctx, w * .885, h * .8, w * .042, h * .04, palette, rng);
    rock(ctx, w * .825, h * .845, w * .022, h * .021, palette, rng);
    rock(ctx, w * .79, h * .94, w * .018, h * .016, palette, rng);
    rock(ctx, w * .20, h * .95, w * .014, h * .011, palette, rng);
    pine(ctx, w * .04, h * .78, h * .34, palette.tree, palette.snow, rng);
    pine(ctx, w * .96, h * .78, h * .38, palette.tree, palette.snow, rng);
    pine(ctx, w * .115, h * .74, h * .22, palette.tree, palette.snow, rng);
  } else {
    // Autumn hills: meadow ground, branching trees, fence, path, leaves.
    const meadow = ctx.createLinearGradient(0, h * .62, 0, h);
    meadow.addColorStop(0, palette.near);
    meadow.addColorStop(.35, palette.ground);
    meadow.addColorStop(1, palette.ground);
    ctx.fillStyle = meadow;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * .72);
    ctx.quadraticCurveTo(w * .5, h * .60, w, h * .74);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    // Distant treeline along the horizon: overlapping irregular crown
    // blobs in the far tone (no concentric ellipses — those read as
    // target/eye ovals), with a soft leaf-tinted glow wash on top of
    // each cluster so the ridge reads as foliage in haze.
    const leafColors = palette.leaves ?? ['#b0714f', '#c08a5e', '#9a6248'];
    for (let x = w * .01; x < w * 1.02; x += w * .055) {
      const r = h * (.024 + rng() * .02);
      const baseX = x + rng() * w * .015;
      const baseY = h * .685 + rng() * h * .012;
      for (let b = 0; b < 3; b++) {
        const bx = baseX + (rng() - .5) * r * 1.5;
        const by = baseY - rng() * r * .35;
        const br = r * (.75 + rng() * .45);
        ctx.fillStyle = palette.treeFar;
        ctx.beginPath();
        ctx.moveTo(bx - br, by);
        ctx.quadraticCurveTo(bx - br * .6, by - br * (.55 + rng() * .35), bx - br * .1, by - br * .62);
        ctx.quadraticCurveTo(bx + br * .35, by - br * (.5 + rng() * .3), bx + br * .75, by - br * .28);
        ctx.quadraticCurveTo(bx + br * 1.05, by + br * .1, bx + br * .75, by + br * .3);
        ctx.quadraticCurveTo(bx, by + br * .45, bx - br, by);
        ctx.closePath();
        ctx.fill();
      }
      glowCircle(ctx, baseX - r * .2, baseY - r * .3, r * .85,
        leafColors[(rng() * leafColors.length) | 0], .38);
    }
    // Back and mid trees, then large foreground trees at the edges.
    autumnTree(ctx, w * .205, h * .725, h * .075, leafColors, rng, palette.trunk);
    autumnTree(ctx, w * .82, h * .715, h * .082, leafColors, rng, palette.trunk);
    autumnTree(ctx, w * .115, h * .79, h * .115, leafColors, rng, palette.trunk);
    autumnTree(ctx, w * .30, h * .755, h * .085, leafColors, rng, palette.trunk);
    autumnTree(ctx, w * .71, h * .765, h * .10, leafColors, rng, palette.trunk);
    autumnTree(ctx, w * .905, h * .815, h * .125, leafColors, rng, palette.trunk);
    bush(ctx, w * .40, h * .735, h * .03, leafColors, rng);
    bush(ctx, w * .60, h * .75, h * .026, leafColors, rng);
    bush(ctx, w * .20, h * .86, h * .034, leafColors, rng);
    // Connected fence runs either side of the path, sunk into the slope.
    fenceRun(ctx, w * .045, h * .83, w * .395, h * .775, 6, h, palette.trunk);
    fenceRun(ctx, w * .605, h * .775, w * .955, h * .835, 6, h, palette.trunk);
    // Winding path: shaded bed, light centre, scattered edge stones.
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(60, 44, 28, .30)';
    ctx.lineWidth = Math.max(2, h * .038);
    ctx.beginPath();
    ctx.moveTo(w * .50, h * .68);
    ctx.bezierCurveTo(w * .42, h * .80, w * .58, h * .88, w * .52, h);
    ctx.stroke();
    ctx.strokeStyle = palette.path ?? '#b2a184';
    ctx.lineWidth = Math.max(2, h * .03);
    ctx.beginPath();
    ctx.moveTo(w * .50, h * .68);
    ctx.bezierCurveTo(w * .42, h * .80, w * .58, h * .88, w * .52, h);
    ctx.stroke();
    ctx.globalAlpha = .5;
    ctx.strokeStyle = '#e8dcc0';
    ctx.lineWidth = Math.max(1, h * .008);
    ctx.beginPath();
    ctx.moveTo(w * .485, h * .72);
    ctx.bezierCurveTo(w * .44, h * .82, w * .56, h * .9, w * .515, h);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // Fallen leaves speckled and heaped on the meadow.
    for (let i = 0; i < 70; i++) {
      ctx.globalAlpha = .5 + rng() * .5;
      ctx.fillStyle = leafColors[(rng() * leafColors.length) | 0];
      ctx.beginPath();
      ctx.ellipse(rng() * w, h * (.74 + rng() * .25), 1 + rng() * h * .012, .7 + rng() * h * .007, rng() * 3, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Foreground grass tufts: three short blades fanning from one base.
    ctx.strokeStyle = withAlpha(palette.near, .65);
    ctx.lineWidth = Math.max(1, h * .0022);
    ctx.lineCap = 'round';
    for (let i = 0; i < 30; i++) {
      const gx = rng() * w;
      const gy = h * (.86 + rng() * .13);
      const gh = h * (.012 + rng() * .014);
      ctx.beginPath();
      for (const lean of [-.55, -.1, .4]) {
        ctx.moveTo(gx, gy);
        ctx.quadraticCurveTo(gx + lean * gh * .4, gy - gh * .6, gx + lean * gh, gy - gh);
      }
      ctx.stroke();
    }
  }
}

export function renderWallpaperCanvas(sceneId, tod, width, height) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawWallpaperScene(ctx, canvas.width, canvas.height, sceneId, tod);
  return canvas;
}

// --- Panel wiring ---------------------------------------------------------
// deps: { api, update, report } where api is the preload bridge
// (wintermas) and update(patch) is panel.js's settings helper.
//
// One automatic control only: the toggle. The time-of-day select holds
// concrete variants and is disabled while the toggle is on. Manual
// picks stamp a pin; clock-tick automatic changes happen only at a
// clock-band boundary and never inside the manual grace window (a
// grace-suppressed boundary stays pending and applies after grace),
// while explicitly enabling the toggle applies the current band
// immediately (see the pure rules at the top of this file).

export function initWallpaperPanel({ api, update, report } = {}) {
  const gallery = document.getElementById('wallpaper-gallery');
  const todSelect = document.getElementById('wallpaper-tod');
  const autoToggle = document.getElementById('wallpaper-auto');
  const applyButton = document.getElementById('wallpaper-apply');
  const status = document.getElementById('wallpaper-status');
  const saverButton = document.getElementById('screensaver-start');
  if (!gallery || !todSelect || !autoToggle || !applyButton) {
    return { sync() {}, applyNow: async () => null, checkAuto: async () => false };
  }
  let current = {};
  let lastThumbTod = '';
  let lastStatusKey = '';
  let lastAutoTod = '';

  const setStatus = text => { if (status) status.textContent = text; };
  const checkedScene = () =>
    gallery.querySelector('input[name="wallpaper-scene"]:checked')?.value;
  const clockTod = () => timeOfDayForDate();
  const selectedTod = () => resolveWallpaperTod({
    auto: autoToggle.checked, tod: todSelect.value, date: new Date(),
  });

  function renderThumbs() {
    const tod = selectedTod();
    if (tod === lastThumbTod) return;
    lastThumbTod = tod;
    for (const canvas of gallery.querySelectorAll('canvas[data-wallpaper-thumb]')) {
      const ctx = canvas.getContext?.('2d');
      if (ctx) drawWallpaperScene(ctx, canvas.width, canvas.height, canvas.dataset.wallpaperThumb, tod);
    }
  }

  function statusForCurrentSelection() {
    const applied = getAppliedWallpaper(current);
    return wallpaperStatusText({
      appliedScene: applied?.scene ?? current.wallpaperAppliedScene ?? '',
      appliedTod: applied?.tod ?? current.wallpaperAppliedTod ?? '',
      selectedScene: isValidWallpaperScene(checkedScene()) ? checkedScene() : current.wallpaperScene,
      selectedTod: selectedTod(),
    });
  }

  async function applyNow(override = {}) {
    const manual = override.manual !== false && override.auto !== true;
    const scene = isValidWallpaperScene(override.scene) ? override.scene
      : isValidWallpaperScene(checkedScene()) ? checkedScene()
      : isValidWallpaperScene(current.wallpaperScene) ? current.wallpaperScene
      : WALLPAPER_SCENES[0].id;
    let tod;
    if (override.auto === true || override.tod === 'auto') tod = clockTod();
    else if (isValidTimeOfDay(override.tod)) tod = override.tod;
    else tod = selectedTod();
    let width = 1920;
    let height = 1080;
    try {
      const size = await api?.wallpaperScreen?.();
      if (size && Number.isFinite(size.width) && Number.isFinite(size.height)) {
        width = Math.min(3840, Math.max(320, Math.round(size.width)));
        height = Math.min(2160, Math.max(200, Math.round(size.height)));
      }
    } catch { /* fall back to 1920x1080 */ }
    const canvas = renderWallpaperCanvas(scene, tod, width, height);
    if (!canvas || !api?.applyWallpaper) {
      setStatus('Wallpaper rendering is not available here.');
      return null;
    }
    let result;
    try {
      result = await api.applyWallpaper({
        scene, tod, width: canvas.width, height: canvas.height,
        dataUrl: canvas.toDataURL('image/png'),
      });
    } catch (error) {
      report?.(error);
      setStatus('Wallpaper could not be applied. Try again.');
      return null;
    }
    const label = `${sceneName(scene)} at ${TIME_OF_DAY_LABELS[tod].toLowerCase()}`;
    // Truthful applied state: only a confirmed apply records the pair.
    const applied = result?.ok === true && result.applied !== false;
    if (result?.ok && update) {
      // System-apply patch: buildWallpaperApplySettingsPatch stamps the
      // wallpaperSystemApply marker regardless of confirmation, so the
      // preset wrapper preserves stylePreset even when this apply is
      // unconfirmed (applied pair recorded only when applied === true).
      const patch = buildWallpaperApplySettingsPatch({
        scene, tod, clockTod: clockTod(), applied, manual, now: Date.now(),
      });
      await update(patch);
      lastAutoTod = patch.wallpaperAutoTod;
    }
    // Set the status after the settings broadcast (sync may have run
    // during update) so the transient "saved " wording is not lost.
    lastStatusKey = statusKeyFor(scene, tod, applied ? scene : '', applied ? tod : '');
    if (applied) setStatus(`Wallpaper applied — ${label}.`);
    else if (result?.ok)
      setStatus(`Saved ${label}. Windows did not confirm it as the desktop wallpaper.`);
    else setStatus('Wallpaper could not be applied. Try again.');
    return result;
  }

  function statusKeyFor(selectedScene, selectedConcrete, appliedScene, appliedTod) {
    return [selectedScene, selectedConcrete, appliedScene, appliedTod].join('|');
  }

  // explicitEnable=true is the user switching "Change with time of
  // day" on: apply the current clock band immediately (grace and the
  // boundary check apply only to ordinary boundary ticks).
  async function checkAuto(explicitEnable = false) {
    if (!autoToggle.checked) return false;
    const explicit = explicitEnable === true || explicitEnable?.explicitEnable === true;
    const tod = clockTod();
    if (document.activeElement !== todSelect) todSelect.value = tod;
    renderThumbs();
    const scene = isValidWallpaperScene(checkedScene()) ? checkedScene()
      : isValidWallpaperScene(current.wallpaperScene) ? current.wallpaperScene
      : WALLPAPER_SCENES[0].id;
    const state = {
      autoEnabled: true,
      appliedTod: current.wallpaperAppliedTod ?? '',
      autoTod: current.wallpaperAutoTod || lastAutoTod || '',
      currentTod: tod,
      pinnedAt: current.wallpaperPinnedAt ?? 0,
      now: Date.now(),
      explicitEnable: explicit,
    };
    if (shouldAutoApplyWallpaper(state)) {
      await applyNow({ scene, tod, manual: false });
      return true;
    }
    // Record that this band has been evaluated — EXCEPT when the
    // manual grace window suppressed a needed change: then the band
    // stays pending (shouldRecordAutoTodEvaluated false) and the
    // first tick after grace still applies it, instead of the
    // boundary being consumed and lost.
    if (shouldRecordAutoTodEvaluated(state)) {
      lastAutoTod = tod;
      try { await update?.({ wallpaperAutoTod: tod, wallpaperSystemApply: true }); } catch { /* next tick retries */ }
    }
    return false;
  }

  function sync(settings) {
    if (!settings || typeof settings !== 'object') return;
    current = settings;
    const scene = isValidWallpaperScene(settings.wallpaperScene)
      ? settings.wallpaperScene : WALLPAPER_SCENES[0].id;
    const radio = gallery.querySelector(`input[name="wallpaper-scene"][value="${scene}"]`);
    if (radio) radio.checked = true;
    const auto = settings.wallpaperAuto === true;
    autoToggle.checked = auto;
    // The select holds a concrete variant only. While auto is on it is
    // disabled (the toggle is the single auto control) and shows the
    // clock's current variant; legacy 'auto' values resolve to it too.
    const shownTod = auto
      ? clockTod()
      : concreteWallpaperTod(settings.wallpaperTod, clockTod());
    todSelect.disabled = auto;
    if (document.activeElement !== todSelect) todSelect.value = shownTod;
    if (isValidTimeOfDay(settings.wallpaperAutoTod)) lastAutoTod = settings.wallpaperAutoTod;
    renderThumbs();
    const applied = getAppliedWallpaper(settings);
    const key = statusKeyFor(scene, shownTod, applied?.scene ?? '', applied?.tod ?? '');
    if (key !== lastStatusKey) {
      lastStatusKey = key;
      setStatus(statusForCurrentSelection());
    }
  }

  for (const radio of gallery.querySelectorAll('input[name="wallpaper-scene"]')) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      renderThumbs();
      // Selection only: stamped as a manual pin so an automatic variant
      // cannot override this choice inside the grace window. Applying
      // is the Apply button's job — selection alone claims nothing.
      void update?.({
        wallpaperScene: radio.value, stylePreset: '', wallpaperPinnedAt: Date.now(),
      });
    });
  }
  todSelect.addEventListener('change', () => {
    lastThumbTod = '';
    renderThumbs();
    void update?.({
      wallpaperTod: concreteWallpaperTod(todSelect.value, clockTod()),
      stylePreset: '', wallpaperPinnedAt: Date.now(),
    });
  });
  autoToggle.addEventListener('change', () => {
    const on = autoToggle.checked;
    const patch = { wallpaperAuto: on };
    if (!on) {
      // Turning auto off freezes the variant currently on screen as
      // the manual choice, and pins it like any other manual pick.
      patch.wallpaperTod = clockTod();
      patch.wallpaperPinnedAt = Date.now();
    }
    todSelect.disabled = on;
    if (on) todSelect.value = clockTod();
    void Promise.resolve(update?.(patch)).then(() => {
      // Explicit enable: apply the current clock band right away,
      // bypassing grace/boundary logic that is only for clock ticks.
      if (on) void checkAuto(true);
    });
  });
  applyButton.addEventListener('click', () => { void applyNow({ manual: true }); });
  saverButton?.addEventListener('click', async () => {
    try {
      await api?.hideWidget?.().catch(() => {});
      await api?.startScreensaver?.();
      setStatus('Screensaver started. Move the mouse or press a key to exit.');
    } catch (error) {
      report?.(error);
      setStatus('Screensaver could not be started. Try again.');
    }
  });

  renderThumbs();
  // Dynamic wallpaper: main ticks every minute (see main.js) and the panel
  // also checks locally. checkAuto itself enforces the single-control,
  // boundary-only, manual-grace rules above.
  try { api?.onWallpaperTick?.(() => { void checkAuto(); }); } catch { /* older preload */ }
  setInterval(() => { void checkAuto(); }, 60000);

  return { sync, applyNow, checkAuto };
}
