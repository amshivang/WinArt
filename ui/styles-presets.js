// One-click desktop style presets: a wallpaper scene + time of day, a
// weather mode with its intensity / wind / speed / size, and an ambient
// sound. Pure definitions — the panel turns a preset into a settings
// patch via presetSettingsPatch() and also renders/applies the wallpaper.

// Each preset carries its own small SVG glyph (inner markup for a 16x16
// viewBox, stroke style inherited from .actions button svg) so every
// row is distinguishable at a glance, not copies of one icon.
export const STYLE_PRESETS = [
  {
    id: 'quiet-snow-night',
    name: 'Quiet snow night',
    description: 'Village lights, light snow, still air',
    icon: '<path d="M12.5 9.5A4.5 4.5 0 1 1 8.5 3a4 4 0 0 0 4 6.5z"/><circle cx="4" cy="4" r=".4"/><circle cx="3" cy="9" r=".4"/><circle cx="6" cy="12.5" r=".4"/>',
    wallpaperScene: 'snowy-village',
    wallpaperTod: 'night',
    weather: 'snow',
    intensity: 35,
    wind: 8,
    speed: 75,
    size: 4,
    taskbar: true,
    paused: false,
    ambientSound: 'off',
  },
  {
    id: 'pine-dawn',
    name: 'Pine dawn',
    description: 'Clearing at first light with wind noise',
    icon: '<path d="M8 2 11 6.5H9.8L12 10H4L6.2 6.5H5z"/><path d="M8 10v4M5.8 14h4.4"/><path d="M3 3.5a2 2 0 0 1 .8.2M2.6 6a2.4 2.4 0 0 1 .9.2"/>',
    wallpaperScene: 'pine-forest',
    wallpaperTod: 'dawn',
    weather: 'snow',
    intensity: 55,
    wind: 12,
    speed: 100,
    size: 5,
    taskbar: true,
    paused: false,
    ambientSound: 'wind',
  },
  {
    id: 'frozen-lake-midday',
    name: 'Frozen lake midday',
    description: 'Bright ice, steady snow drift',
    icon: '<path d="M8 2v12M3 8h10M4.8 4.8l6.4 6.4M11.2 4.8l-6.4 6.4"/><path d="M6 2h4M6 14h4M3 6v4M13 6v4"/>',
    wallpaperScene: 'frozen-lake',
    wallpaperTod: 'midday',
    weather: 'snow',
    intensity: 70,
    wind: 20,
    speed: 110,
    size: 6,
    taskbar: true,
    paused: false,
    ambientSound: 'off',
  },
  {
    id: 'rainy-pines',
    name: 'Rainy pines',
    description: 'Morning rain through the pines, rain noise',
    icon: '<path d="M5 2 3.4 5.8M8.6 2 7 5.8M12.2 2 10.6 5.8"/><path d="M4 10.2 6.3 7h3.4L12 10.2"/><path d="M8 10.2V14M4.8 14h6.4"/>',
    wallpaperScene: 'pine-forest',
    wallpaperTod: 'morning',
    weather: 'rain',
    intensity: 65,
    wind: 10,
    speed: 120,
    size: 2,
    taskbar: true,
    paused: false,
    ambientSound: 'rain',
  },
  {
    id: 'autumn-hills-sunset',
    name: 'Autumn hills sunset',
    description: 'Falling leaves over russet hills at dusk',
    icon: '<path d="M2.5 13.5C2.5 9 5.5 6 10 6c1.2 0 2.3.2 3.5.5-.3 4.4-3.6 7-8 7-1 0-2 0-3 0z"/><path d="M2.5 13.5C5 11 8 8.5 11.5 6.8"/><path d="M12.8 2.6a1.5 1.5 0 1 1-.9 2"/>',
    wallpaperScene: 'autumn-hills',
    wallpaperTod: 'sunset',
    weather: 'autumn',
    intensity: 60,
    wind: 15,
    speed: 100,
    size: 13,
    taskbar: true,
    paused: false,
    ambientSound: 'off',
  },
  {
    id: 'firefly-clearing',
    name: 'Firefly clearing',
    description: 'Glowing motes drifting through the pines at night',
    icon: '<circle cx="8" cy="9" r="1.6"/><path d="M8 2 11 6.5H9.8L12 10H4L6.2 6.5H5z"/><circle cx="3.5" cy="4" r=".5"/><circle cx="12.5" cy="3.5" r=".5"/><circle cx="13" cy="12" r=".5"/>',
    wallpaperScene: 'pine-forest',
    wallpaperTod: 'night',
    weather: 'fireflies',
    intensity: 55,
    wind: 6,
    speed: 90,
    size: 4,
    taskbar: true,
    paused: false,
    ambientSound: 'off',
  },
  {
    id: 'sakura-breeze',
    name: 'Sakura breeze',
    description: 'Cherry petals fluttering over the hills',
    icon: '<path d="M8 2.5c1.8 1.6 2.6 3.2 2.6 4.8 0 2-1.2 3.2-2.6 3.2S5.4 9.3 5.4 7.3C5.4 5.7 6.2 4.1 8 2.5z"/><path d="M8 10.2v2.6M5.5 13.2c.8-.4 1.6-.4 2.5 0 .9-.4 1.7-.4 2.5 0"/><circle cx="3.5" cy="4" r=".6"/><circle cx="12.5" cy="5" r=".6"/>',
    wallpaperScene: 'autumn-hills',
    wallpaperTod: 'morning',
    weather: 'sakura',
    intensity: 60,
    wind: 18,
    speed: 100,
    size: 12,
    taskbar: true,
    paused: false,
    ambientSound: 'off',
  },
  {
    id: 'starfall-night',
    name: 'Starfall night',
    description: 'A twinkling sky over the village, shooting stars',
    icon: '<path d="M11 2.5 4.5 11"/><path d="M13 5.5 9 9.5"/><circle cx="4" cy="4.5" r=".6"/><circle cx="12.5" cy="12" r=".6"/><circle cx="3" cy="12.5" r=".5"/>',
    wallpaperScene: 'snowy-village',
    wallpaperTod: 'night',
    weather: 'starfall',
    intensity: 65,
    wind: 4,
    speed: 100,
    size: 2,
    taskbar: true,
    paused: false,
    ambientSound: 'off',
  },
];

const SPEED_KEY_BY_WEATHER = {
  snow: 'snowSpeed', rain: 'rainSpeed', autumn: 'autumnSpeed',
  fireflies: 'firefliesSpeed', sakura: 'sakuraSpeed', starfall: 'starfallSpeed',
};
const SIZE_KEY_BY_WEATHER = {
  snow: 'snowDiameter', rain: 'rainSize', autumn: 'autumnSize',
  fireflies: 'firefliesSize', sakura: 'sakuraSize', starfall: 'starfallSize',
};

export function getPreset(id) {
  return STYLE_PRESETS.find(preset => preset.id === id) ?? null;
}

export function isValidPresetId(id) {
  return getPreset(id) !== null;
}

export function presetSettingsPatch(presetOrId, now = Date.now()) {
  const preset = typeof presetOrId === 'string' ? getPreset(presetOrId) : presetOrId;
  if (!preset) return null;
  const speedKey = SPEED_KEY_BY_WEATHER[preset.weather];
  const sizeKey = SIZE_KEY_BY_WEATHER[preset.weather];
  if (!speedKey || !sizeKey) return null;
  const pinnedAt = Number(now);
  return {
    // A preset is an explicit "make my desktop look like this", so it
    // also turns desktop effects back on if they were switched off.
    // It is a manual choice: auto wallpaper change turns off and the
    // choice is pinned, so the clock cannot override it within the
    // manual grace window (see ui/wallpaper.js). The applied pair is
    // left alone here — applyNow() records it only on a confirmed apply.
    enabled: true,
    stylePreset: preset.id,
    wallpaperScene: preset.wallpaperScene,
    wallpaperTod: preset.wallpaperTod,
    wallpaperAuto: false,
    wallpaperPinnedAt: Number.isFinite(pinnedAt) && pinnedAt > 0 ? pinnedAt : Date.now(),
    weather: preset.weather,
    intensity: preset.intensity,
    wind: preset.wind,
    [speedKey]: preset.speed,
    [sizeKey]: preset.size,
    taskbar: preset.taskbar !== false,
    paused: preset.paused === true,
    ambientSound: preset.ambientSound,
  };
}

// Settings keys a preset owns. A later manual change to any of these
// (a slider, the weather pivot, a wallpaper pick...) means the desktop
// no longer matches the preset, so its pressed state must clear.
export const PRESET_OWNED_KEYS = [
  'enabled', 'wallpaperScene', 'wallpaperTod', 'wallpaperAuto', 'weather', 'intensity', 'wind',
  'snowSpeed', 'snowDiameter', 'rainSpeed', 'rainSize', 'autumnSpeed', 'autumnSize',
  'firefliesSpeed', 'firefliesSize', 'sakuraSpeed', 'sakuraSize', 'starfallSpeed', 'starfallSize',
  'taskbar', 'paused', 'ambientSound',
];

// A SYSTEM wallpaper apply (panel applyNow, preset apply, automatic
// tick) records the wallpaper it just set; it is not a manual change
// away from the preset. Such patches are stamped by
// buildWallpaperApplySettingsPatch (ui/wallpaper.js) with the
// wallpaperSystemApply marker AND wallpaperAutoTod on EVERY apply —
// confirmed or not. Recognising only wallpaperAppliedScene (present
// solely on a confirmed apply) meant an unconfirmed apply (e.g.
// registry-only, applied:false) fell through to the manual-clear rule
// below and un-pressed the preset it had just been applied from.
export function isSystemWallpaperApplyPatch(patch) {
  if (!patch || typeof patch !== 'object') return false;
  return patch.wallpaperSystemApply === true ||
    'wallpaperAppliedScene' in patch ||
    'wallpaperAutoTod' in patch;
}

// Returns the patch unchanged for preset applications (they carry
// stylePreset), for unrelated patches, and for system wallpaper applies
// (confirmed or unconfirmed — the preset they came from/produced stays
// pressed, and no stylePreset value is invented, so a preset already
// cleared by a genuine manual change is never resurrected). Any other
// patch touching an owned key gets stylePreset:''
// injected so the preset row un-presses. Never mutates the input.
export function withManualPresetClear(patch) {
  if (!patch || typeof patch !== 'object') return patch;
  if ('stylePreset' in patch || isSystemWallpaperApplyPatch(patch)) return patch;
  if (!PRESET_OWNED_KEYS.some(key => key in patch)) return patch;
  return { ...patch, stylePreset: '' };
}
