// Pure-logic unit tests for the v1.1.0 features. No DOM, no Electron:
// canvas drawing is exercised against a recording mock context.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  WALLPAPER_SCENES, TIMES_OF_DAY, isValidWallpaperScene, isValidTimeOfDay,
  timeOfDayForHour, timeOfDayForDate, getScenePalette, drawWallpaperScene,
  concreteWallpaperTod, resolveWallpaperTod, getAppliedWallpaper,
  isManualWallpaperPinFresh, shouldAutoApplyWallpaper, shouldRecordAutoTodEvaluated,
  buildWallpaperApplySettingsPatch, wallpaperStatusText,
  buildSetWallpaperScript, WALLPAPER_MANUAL_GRACE_MS,
} from '../ui/wallpaper.js';
import {
  STYLE_PRESETS, getPreset, presetSettingsPatch, withManualPresetClear, PRESET_OWNED_KEYS,
  isSystemWallpaperApplyPatch,
} from '../ui/styles-presets.js';
import {
  FOLDER_THEMES, isValidFolderTheme, buildIcoBytes,
  applyFolderIconToIni, stripFolderIconFromIni, resolveRestoredIni, drawFolderIcon,
  decodeDesktopIni,
} from '../ui/folder-themes.js';
import { isValidAmbientMode, AMBIENT_MODES } from '../ui/ambient.js';
import { particleKindFor, createParticles, stepParticle } from '../ui/screensaver.js';
import {
  clampFirefliesSize, fireflyCountFor, createFirefly, stepFirefly, fireflyGlow,
  createFireflies,
} from '../ui/fireflies.js';
import {
  clampSakuraSize, sakuraCountFor, createPetal, stepPetal, drawPetal,
  createSakura,
} from '../ui/sakura.js';
import {
  clampStarfallSize, starCountFor, createStar, starAlpha, createMeteor,
  stepMeteor, meteorAlpha, createStarfall,
} from '../ui/starfall.js';
import { clearSnowAccumulation } from '../ui/snow-reset.js';

function mockContext() {
  const calls = [];
  const detailed = [];
  const gradient = { stops: [], addColorStop(offset, color) { this.stops.push([offset, color]); } };
  const record = name => (...args) => {
    calls.push(name);
    detailed.push({ name, args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle,
      globalAlpha: ctx.globalAlpha, lineWidth: ctx.lineWidth });
    return gradient;
  };
  const ctx = {
    calls,
    detailed,
    gradient,
    createLinearGradient: record('createLinearGradient'),
    createRadialGradient: record('createRadialGradient'),
    fillRect: record('fillRect'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    bezierCurveTo: record('bezierCurveTo'),
    arc: record('arc'),
    ellipse: record('ellipse'),
    fill: record('fill'),
    stroke: record('stroke'),
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    scale: record('scale'),
    clip: record('clip'),
    rotate: record('rotate'),
  };
  return ctx;
}

// Reconstruct filled paths (commands between beginPath and fill) from a
// detailed mock context, for art regression assertions.
function filledPaths(ctx) {
  const paths = [];
  let current = null;
  for (const event of ctx.detailed) {
    if (event.name === 'beginPath') current = { cmds: [] };
    else if (current && ['moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'ellipse', 'closePath'].includes(event.name))
      current.cmds.push(event);
    else if (event.name === 'fill' && current) {
      paths.push({ ...current, fillStyle: event.fillStyle, alpha: event.globalAlpha });
      current = null;
    } else if (event.name === 'stroke') current = null;
  }
  return paths;
}

test('time-of-day mapping covers every band and boundary', () => {
  const cases = [
    [0, 'night'], [4.99, 'night'], [5, 'dawn'], [7.99, 'dawn'],
    [8, 'morning'], [11.99, 'morning'], [12, 'midday'], [16.99, 'midday'],
    [17, 'sunset'], [19.99, 'sunset'], [20, 'night'], [23.5, 'night'],
    [24, 'night'], [-1, 'night'], [29, 'dawn'], [NaN, 'night'],
  ];
  for (const [hour, expected] of cases)
    assert.equal(timeOfDayForHour(hour), expected, `hour=${hour}`);
  const morning = new Date(2026, 0, 15, 9, 30);
  assert.equal(timeOfDayForDate(morning), 'morning');
  assert.equal(timeOfDayForDate(new Date(2026, 0, 15, 18, 5)), 'sunset');
});

test('scene and time-of-day validation', () => {
  assert.ok(WALLPAPER_SCENES.length >= 4);
  assert.equal(new Set(WALLPAPER_SCENES.map(s => s.id)).size, WALLPAPER_SCENES.length);
  for (const scene of WALLPAPER_SCENES) assert.ok(isValidWallpaperScene(scene.id));
  assert.equal(isValidWallpaperScene('stock-photo'), false);
  for (const tod of TIMES_OF_DAY) assert.ok(isValidTimeOfDay(tod));
  assert.equal(TIMES_OF_DAY.length, 5);
  assert.equal(isValidTimeOfDay('auto'), false); // auto is a setting, not a palette
});

test('palette selection varies by time of day and by scene', () => {
  const dawn = getScenePalette('snowy-village', 'dawn');
  const night = getScenePalette('snowy-village', 'night');
  const midday = getScenePalette('snowy-village', 'midday');
  assert.notEqual(dawn.skyTop, night.skyTop);
  assert.notEqual(dawn.skyBottom, midday.skyBottom);
  assert.equal(night.starAlpha, 1);
  assert.equal(midday.starAlpha, 0);
  assert.ok(night.windowAlpha > midday.windowAlpha);

  // Ground colour comes from the scene for the same time of day.
  assert.equal(getScenePalette('frozen-lake', 'midday').ground, midday.ice);
  assert.equal(getScenePalette('autumn-hills', 'midday').ground, midday.meadow);
  assert.equal(getScenePalette('pine-forest', 'midday').ground, midday.snow);
  // Snow in shade at night is darker than snow at midday.
  assert.notEqual(getScenePalette('snowy-village', 'night').ground, midday.snow);

  // Unknown inputs fall back instead of throwing.
  const fallback = getScenePalette('nope', 'also-nope');
  assert.equal(fallback.scene, 'snowy-village');
  assert.equal(fallback.tod, 'dawn');
  // Mutating a returned palette must not poison later calls.
  fallback.skyTop = '#000000';
  assert.notEqual(getScenePalette('snowy-village', 'dawn').skyTop, '#000000');
});

test('every scene renders at every time of day against a mock canvas', () => {
  for (const scene of WALLPAPER_SCENES) {
    for (const tod of TIMES_OF_DAY) {
      const ctx = mockContext();
      drawWallpaperScene(ctx, 320, 180, scene.id, tod);
      assert.ok(ctx.calls.length > 40, `${scene.id}/${tod} drew ${ctx.calls.length} calls`);
      assert.ok(ctx.gradient.stops.length >= 3, `${scene.id}/${tod} painted a sky`);
    }
  }
  const ctx = mockContext();
  drawWallpaperScene(ctx, 0, 0, 'pine-forest', 'dawn');
  assert.equal(ctx.calls.length, 0);
});

test('style presets are complete, unique and map to valid settings', () => {
  assert.ok(STYLE_PRESETS.length >= 4);
  assert.equal(new Set(STYLE_PRESETS.map(p => p.id)).size, STYLE_PRESETS.length);
  assert.equal(presetSettingsPatch('does-not-exist'), null);
  const speedKey = {
    snow: 'snowSpeed', rain: 'rainSpeed', autumn: 'autumnSpeed',
    fireflies: 'firefliesSpeed', sakura: 'sakuraSpeed', starfall: 'starfallSpeed',
  };
  const sizeKey = {
    snow: 'snowDiameter', rain: 'rainSize', autumn: 'autumnSize',
    fireflies: 'firefliesSize', sakura: 'sakuraSize', starfall: 'starfallSize',
  };
  for (const preset of STYLE_PRESETS) {
    assert.ok(isValidWallpaperScene(preset.wallpaperScene), preset.id);
    assert.ok(isValidTimeOfDay(preset.wallpaperTod), preset.id);
    assert.ok(['snow', 'rain', 'autumn', 'fireflies', 'sakura', 'starfall'].includes(preset.weather), preset.id);
    assert.ok(isValidAmbientMode(preset.ambientSound), preset.id);
    assert.ok(preset.intensity >= 0 && preset.intensity <= 100, preset.id);
    assert.ok(preset.wind >= -100 && preset.wind <= 100, preset.id);
    const patch = presetSettingsPatch(preset);
    assert.equal(patch.stylePreset, preset.id);
    assert.equal(patch.weather, preset.weather);
    assert.equal(patch[speedKey[preset.weather]], preset.speed);
    assert.equal(patch[sizeKey[preset.weather]], preset.size);
    assert.equal(getPreset(preset.id), preset);
  }
  // Applying presets must not leak one mode's keys into another.
  const autumn = presetSettingsPatch('autumn-hills-sunset');
  assert.ok('autumnSpeed' in autumn && 'autumnSize' in autumn);
  assert.ok(!('snowSpeed' in autumn));
});

test('folder themes, ICO wrapping and desktop.ini rewriting', () => {
  assert.ok(FOLDER_THEMES.length >= 6, 'at least six seasonal folder themes');
  assert.equal(new Set(FOLDER_THEMES.map(t => t.id)).size, FOLDER_THEMES.length);
  for (const theme of FOLDER_THEMES) assert.ok(isValidFolderTheme(theme.id));
  assert.equal(isValidFolderTheme(''), false);

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const ico = buildIcoBytes(png);
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  assert.equal(view.getUint16(0, true), 0);
  assert.equal(view.getUint16(2, true), 1);
  assert.equal(view.getUint16(4, true), 1);
  assert.equal(view.getUint32(14, true), png.length);
  assert.equal(view.getUint32(18, true), 22);
  assert.deepEqual(ico.slice(22), png);
  assert.throws(() => buildIcoBytes(new Uint8Array()), TypeError);

  const fresh = applyFolderIconToIni('', 'C:\\icons\\pine.ico');
  assert.match(fresh, /\[.ShellClassInfo\]/);
  assert.match(fresh, /IconResource=C:\\icons\\pine\.ico,0/);

  const existing = '[.ShellClassInfo]\r\nConfirmFileOp=0\r\nIconResource=old.ico,0\r\n[ViewState]\r\nMode=\r\n';
  const themed = applyFolderIconToIni(existing, 'C:\\icons\\snow.ico');
  assert.match(themed, /ConfirmFileOp=0/);
  assert.match(themed, /IconResource=C:\\icons\\snow\.ico,0/);
  assert.doesNotMatch(themed, /old\.ico/);
  assert.equal((themed.match(/IconResource=/g) ?? []).length, 1);

  // Stripping our line from a file that only had our section empties it;
  // other settings survive a restore.
  assert.equal(stripFolderIconFromIni(fresh), '');
  const restored = stripFolderIconFromIni(themed);
  assert.doesNotMatch(restored, /IconResource=/);
  assert.match(restored, /ConfirmFileOp=0/);
  assert.match(restored, /\[ViewState\]/);

  const ctx = mockContext();
  for (const theme of FOLDER_THEMES) {
    const callsBefore = ctx.calls.length;
    drawFolderIcon(ctx, 96, theme.id);
    assert.ok(ctx.calls.length > callsBefore, theme.id);
  }
});

test('fireflies: size clamping, density curve, wander and pulse', () => {
  assert.equal(clampFirefliesSize(1), 2);
  assert.equal(clampFirefliesSize(99), 9);
  assert.equal(clampFirefliesSize(5), 5);
  assert.equal(clampFirefliesSize(NaN), 4);
  assert.equal(fireflyCountFor(0, 1920, 1080), 0);
  assert.equal(fireflyCountFor(100, 0, 1080), 0);
  const full = fireflyCountFor(100, 1920, 1080);
  assert.ok(full > fireflyCountFor(25, 1920, 1080), 'density rises with intensity');
  assert.ok(full >= 140, 'high intensity is denser than the old 80-mote curve');
  assert.ok(full <= 240, 'mote count is capped');

  const rng = () => .5;
  const fly = createFirefly(rng, 800, 600);
  assert.equal(fly.x, 400);
  assert.equal(fly.y, 300);
  const x0 = fly.x;
  stepFirefly(fly, .5, { wind: 0, time: 0, width: 800, height: 600 });
  assert.notEqual(fly.x, x0, 'mote drifts');
  assert.ok(Math.hypot(fly.vx, fly.vy) <= 34 + 1e-9, 'drift speed stays capped');
  // Past the edge a mote wraps to the other side instead of vanishing.
  fly.x = 900;
  stepFirefly(fly, .5, { wind: 0, time: 0, width: 800, height: 600 });
  assert.ok(fly.x < 800, 'mote wraps at the edge');
  // Pulse stays in [0, alpha] and actually varies over time.
  const glows = [0, 1, 2, 3].map(t => fireflyGlow(fly, t));
  assert.ok(glows.every(g => g >= 0 && g <= fly.alpha));
  assert.ok(new Set(glows.map(g => g.toFixed(3))).size > 1, 'glow pulses');
});

test('sakura: size clamping, density curve, flutter step and petal art', () => {
  assert.equal(clampSakuraSize(2), 8);
  assert.equal(clampSakuraSize(99), 24);
  assert.equal(clampSakuraSize(NaN), 12);
  assert.equal(sakuraCountFor(0, 1920, 1080), 0);
  assert.ok(sakuraCountFor(100, 1920, 1080) > sakuraCountFor(25, 1920, 1080));
  assert.ok(sakuraCountFor(100, 4000, 2000) <= 200, 'petal count is capped');

  const rng = () => .5;
  const petal = createPetal(rng, 800, 600);
  assert.equal(petal.x, 400);
  const y0 = petal.y;
  assert.equal(stepPetal(petal, .5, { wind: 0, time: 0, width: 800, height: 600 }), true);
  assert.ok(petal.y > y0, 'petal falls');
  assert.notEqual(petal.flip, 0, 'petal flutters');
  petal.y = 640;
  assert.equal(stepPetal(petal, .1, { wind: 0, time: 0, width: 800, height: 600 }), false,
    'petal leaves the bottom');

  const ctx = mockContext();
  drawPetal(ctx, petal, 14, 0);
  assert.ok(ctx.calls.includes('bezierCurveTo'), 'petal path is drawn');
  assert.ok(ctx.calls.includes('fill') && ctx.calls.includes('stroke'), 'petal is filled and veined');
  // Notch: rng=.5 gives sizeMul 1, so at size 14, h=18.9, w=12.88. The
  // path starts at the notch apex (0,-h*.28) and lines out to the two
  // lobe tips (±w*.15,-h*.50) — a deep, visible split at the tip.
  const notch = ctx.detailed.find(e => e.name === 'moveTo' && e.args[0] === 0 &&
    Math.abs(e.args[1] + 18.9 * 0.28) < 0.01);
  assert.ok(notch, 'petal path starts at the deep notch apex');
  const lobes = ctx.detailed.filter(e => e.name === 'lineTo' &&
    Math.abs(Math.abs(e.args[0]) - 12.88 * 0.15) < 0.01 &&
    Math.abs(e.args[1] + 18.9 * 0.5) < 0.01);
  assert.equal(lobes.length, 1, 'right lobe tip is a lineTo from the notch');
});

test('starfall: size clamping, density curve, twinkle and meteor lifecycle', () => {
  assert.equal(clampStarfallSize(0), 1);
  assert.equal(clampStarfallSize(99), 4);
  assert.equal(clampStarfallSize(NaN), 2);
  assert.equal(starCountFor(0, 1920, 1080), 0);
  assert.ok(starCountFor(100, 1920, 1080) > starCountFor(25, 1920, 1080));
  assert.ok(starCountFor(100, 1920, 1080) >= 220, 'high intensity is denser than the old 148-star curve');
  assert.ok(starCountFor(100, 4000, 2000) <= 340, 'star count is capped');

  const rng = () => .5;
  const star = createStar(rng, 800, 600);
  const alphas = [0, .7, 1.3, 2.1].map(t => starAlpha(star, t));
  assert.ok(alphas.every(a => a >= 0 && a <= star.alpha));
  assert.ok(new Set(alphas.map(a => a.toFixed(3))).size > 1, 'stars twinkle');

  const meteor = createMeteor(() => .5, 800, 600, 0);
  assert.equal(meteor.age, 0);
  assert.ok(meteor.vy > 0, 'meteor streaks downward');
  assert.ok(createMeteor(() => .9, 800, 600, 0).vy > 0,
    'meteor from the other side also streaks downward, never up off-screen');
  assert.ok(Math.abs(meteorAlpha(meteor)) < 1e-9, 'meteor fades in from zero');
  assert.equal(stepMeteor(meteor, .1, { wind: 0, width: 800, height: 600 }), true);
  assert.ok(meteor.y > 0 && meteor.age > 0, 'meteor travels');
  meteor.age = meteor.life;
  assert.equal(stepMeteor(meteor, .01, { wind: 0, width: 800, height: 600 }), false,
    'meteor dies at end of life');
  const mid = { ...createMeteor(() => .5, 800, 600, 0), age: .5 };
  mid.life = 1;
  assert.equal(meteorAlpha(mid), 1, 'meteor is full-bright mid-flight');
  const late = { ...mid, age: .95 };
  assert.ok(meteorAlpha(late) < 1 && meteorAlpha(late) >= 0, 'meteor fades out');
});

test('paused fireflies/sakura/starfall clear airborne particles (no frozen mid-air)', () => {
  const fireflies = createFireflies();
  fireflies.resize(800, 600);
  const ffRun = { enabled: true, weather: 'fireflies', paused: false, intensity: 65, firefliesSize: 4, firefliesSpeed: 100, wind: 0 };
  fireflies.update(0.016, ffRun);
  assert.ok(fireflies.stats().motes > 0 && fireflies.active(), 'motes airborne while running');
  fireflies.update(0.016, { ...ffRun, paused: true });
  assert.equal(fireflies.stats().motes, 0, 'pausing clears motes');
  assert.equal(fireflies.active(), false);

  const sakura = createSakura();
  sakura.resize(800, 600);
  const skRun = { enabled: true, weather: 'sakura', paused: false, intensity: 65, sakuraSize: 12, sakuraSpeed: 100, wind: 0 };
  sakura.update(0.016, skRun);
  assert.ok(sakura.stats().petals > 0 && sakura.active(), 'petals airborne while running');
  sakura.update(0.016, { ...skRun, paused: true });
  assert.equal(sakura.stats().petals, 0, 'pausing clears petals');
  assert.equal(sakura.active(), false);

  const starfall = createStarfall();
  starfall.resize(800, 600);
  const sfRun = { enabled: true, weather: 'starfall', paused: false, intensity: 65, starfallSize: 2, starfallSpeed: 100, wind: 0 };
  starfall.update(0.016, sfRun);
  assert.ok(starfall.stats().stars > 0 && starfall.active(), 'stars airborne while running');
  starfall.update(0.016, { ...sfRun, paused: true });
  assert.equal(starfall.stats().stars, 0, 'pausing clears stars');
  assert.equal(starfall.stats().meteors, 0, 'pausing clears meteors');
  assert.equal(starfall.active(), false);
});

test('reset snow clears accumulation and every snowball (made, rolled, carried)', () => {
  const made = { x: 10, size: 12 };
  const rolledStack = { x: 20, size: 14, stack: { base: { x: 20 } } };
  const carried = { x: 30, size: 16 };
  const grabbedBall = { x: 40, size: 18 };
  const piles = new Map([['win', { profile: [3, 4] }]]);
  const iconPiles = new Map([['icon', { profile: [2] }]]);
  const pending = new Map([['w', 1]]);
  const ground = { profile: new Float32Array([5, 6, 7]), raster: { cached: true } };
  const santaPending = new Map([['s', 1]]);
  const state = {
    piles, ground, iconPiles,
    pendingFullscreenSnow: [1, 2, 3],
    movingWindowHoldUntil: pending,
    balls: [made, rolledStack, carried],
    grabbed: grabbedBall,
    plough: { balls: [carried], x: 100 },
    santaPendingSnowmen: santaPending,
    particles: [{ kind: 'snow' }],
    accents: [{ kind: 'powder' }],
    gifts: [{ kind: 'gift' }],
    fraction: .8,
    nextSantaVisitAt: 999,
  };
  const returned = clearSnowAccumulation(state);
  assert.equal(returned, state);
  assert.equal(piles.size, 0, 'window piles cleared');
  assert.equal(iconPiles.size, 0, 'icon piles cleared');
  assert.deepEqual([...ground.profile], [0, 0, 0], 'ground/taskbar profile zeroed');
  assert.equal(ground.raster, undefined, 'ground raster cache dropped');
  assert.equal(state.pendingFullscreenSnow.length, 0);
  assert.equal(pending.size, 0, 'window-drag holds cleared');
  assert.deepEqual(state.balls, [], 'every snowball gone (made, gathered, rolled, stacked)');
  assert.equal(state.grabbed, undefined, 'grabbed/rolled ball gone');
  assert.equal(state.plough, undefined, 'plough (and its carried balls) gone');
  assert.equal(santaPending.size, 0);
  assert.deepEqual(state.particles, []);
  assert.deepEqual(state.accents, []);
  assert.deepEqual(state.gifts, []);
  assert.equal(state.fraction, 0);
  assert.equal(state.nextSantaVisitAt, 0);
  // Null / junk input is a no-op, never a throw.
  assert.equal(clearSnowAccumulation(null), null);
  const empty = clearSnowAccumulation({});
  assert.deepEqual(empty.balls, []);
  assert.deepEqual(empty.particles, []);
});

test('ambient modes and screensaver particle helpers', () => {
  assert.deepEqual(AMBIENT_MODES, ['off', 'wind', 'rain']);
  assert.ok(isValidAmbientMode('wind'));
  assert.equal(isValidAmbientMode('thunder'), false);
  assert.equal(isValidAmbientMode(undefined), false);

  assert.equal(particleKindFor('snow', 'snowy-village'), 'snow');
  assert.equal(particleKindFor('autumn', 'snowy-village'), 'leaves');
  assert.equal(particleKindFor('snow', 'autumn-hills'), 'leaves');
  assert.equal(particleKindFor('rain', 'pine-forest'), 'rain');
  assert.equal(particleKindFor('fireflies', 'pine-forest'), 'fireflies');
  assert.equal(particleKindFor('sakura', 'autumn-hills'), 'petals');
  assert.equal(particleKindFor('starfall', 'snowy-village'), 'stars');
  // Explicit weather wins over the autumn-hills scene fallback.
  assert.equal(particleKindFor('fireflies', 'autumn-hills'), 'fireflies');

  const rng = () => .25;
  const particles = createParticles(200, 100, 5, 'snow', rng);
  assert.equal(particles.length, 5);
  assert.equal(particles[0].x, 50);
  const falling = { ...particles[0], y: 99, vy: 100 };
  stepParticle(falling, 1, 200, 100);
  assert.ok(falling.y < 0, 'particle wraps to the top');

  // Fireflies wander and wrap inside the frame; stars stay put.
  const flies = createParticles(200, 100, 3, 'fireflies', rng);
  const fly = { ...flies[0], x: 199, vx: 100, vy: 0 };
  stepParticle(fly, 1, 200, 100, 'fireflies');
  assert.ok(fly.x >= -12 && fly.x <= 212, 'firefly wraps at the edge');
  const stars = createParticles(200, 100, 3, 'stars', rng);
  assert.ok(stars.every(s => s.vy === 0), 'stars do not fall');
  const star = { ...stars[0] };
  const { x: sx, y: sy } = star;
  stepParticle(star, 1, 200, 100, 'stars');
  assert.equal(star.x, sx);
  assert.equal(star.y, sy);
});

test('applied wallpaper state is pair-based and selection never claims applied', () => {
  assert.equal(getAppliedWallpaper(null), null);
  assert.equal(getAppliedWallpaper({}), null);
  // Legacy half-pairs (only a tod was recorded) do not count as applied.
  assert.equal(getAppliedWallpaper({ wallpaperAppliedTod: 'dawn' }), null);
  assert.equal(getAppliedWallpaper({ wallpaperAppliedScene: 'pine-forest' }), null);
  assert.deepEqual(
    getAppliedWallpaper({ wallpaperAppliedScene: 'pine-forest', wallpaperAppliedTod: 'dawn' }),
    { scene: 'pine-forest', tod: 'dawn' });

  // Selection alone: truthful "selected, not applied yet" wording.
  const selectedOnly = wallpaperStatusText({ selectedScene: 'pine-forest', selectedTod: 'dawn' });
  assert.match(selectedOnly, /selected, not applied yet/);
  assert.doesNotMatch(selectedOnly, /^Wallpaper applied/);

  // Applied pair matching the selection reads as applied.
  assert.match(wallpaperStatusText({
    appliedScene: 'pine-forest', appliedTod: 'dawn',
    selectedScene: 'pine-forest', selectedTod: 'dawn',
  }), /^Wallpaper applied — Pine forest at dawn\.$/);

  // Applied pair behind a newer selection names both, truthfully.
  const behind = wallpaperStatusText({
    appliedScene: 'snowy-village', appliedTod: 'night',
    selectedScene: 'pine-forest', selectedTod: 'dawn',
  });
  assert.match(behind, /Wallpaper applied: Snowy village at night\./);
  assert.match(behind, /Pine forest at dawn is selected, not applied yet/);

  // Nothing selected, nothing applied.
  assert.match(wallpaperStatusText({}), /No wallpaper applied yet/);
});

test('auto wallpaper: single control, boundary-only, manual grace window', () => {
  const now = 1_700_000_000_000;
  // Concrete resolution: legacy 'auto' in the select position resolves
  // via the toggle, never as a stored selection.
  const morning = new Date(2026, 0, 15, 9, 30);
  assert.equal(resolveWallpaperTod({ auto: true, tod: 'night', date: morning }), 'morning');
  assert.equal(resolveWallpaperTod({ auto: false, tod: 'night', date: morning }), 'night');
  assert.equal(resolveWallpaperTod({ auto: false, tod: 'auto', date: morning }), 'morning');
  assert.equal(concreteWallpaperTod('auto', 'dawn'), 'dawn');
  assert.equal(concreteWallpaperTod('sunset', 'dawn'), 'sunset');

  // Off: never auto-applies.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: false, appliedTod: 'dawn', autoTod: 'midday', currentTod: 'sunset', now,
  }), false);
  // On, boundary crossed (last evaluated band differs), not yet showing
  // this band, pin long past: apply.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: true, appliedTod: 'midday', autoTod: 'midday', currentTod: 'sunset',
    pinnedAt: now - WALLPAPER_MANUAL_GRACE_MS - 1, now,
  }), true);
  // No boundary crossed since last evaluation: do not re-apply.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: true, appliedTod: 'midday', autoTod: 'sunset', currentTod: 'sunset', now,
  }), false);
  // Already showing the current band: nothing to do.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: true, appliedTod: 'sunset', autoTod: 'midday', currentTod: 'sunset', now,
  }), false);
  // Fresh manual pin inside the grace window suppresses the auto change
  // even at a boundary; the boundary is consumed, not fought over.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: true, appliedTod: 'midday', autoTod: 'midday', currentTod: 'sunset',
    pinnedAt: now - 1000, now,
  }), false);
  assert.equal(isManualWallpaperPinFresh(now - 1000, now), true);
  assert.equal(isManualWallpaperPinFresh(now - WALLPAPER_MANUAL_GRACE_MS - 1, now), false);
  assert.equal(isManualWallpaperPinFresh(0, now), false);
  assert.equal(isManualWallpaperPinFresh('junk', now), false);
  // Unknown current band never applies.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: true, appliedTod: 'midday', autoTod: 'midday', currentTod: 'auto', now,
  }), false);
});

test('set-wallpaper PowerShell checks the SPI return and sets Fill style', () => {
  const script = buildSetWallpaperScript();
  assert.match(script, /WallpaperStyle/); // Fill style is set...
  assert.match(script, /'10'/);
  assert.match(script, /TileWallpaper/);
  assert.match(script, /SystemParametersInfo\(20, 0, path, 3\)/); // returns bool now
  assert.match(script, /exit 1/); // ...and a false return fails the command
  assert.doesNotMatch(script, /public static void Apply/);
});

test('manual changes clear the active preset; preset/system applies do not', () => {
  // Manual slider/weather/wallpaper patches touching owned keys clear it.
  for (const patch of [{ intensity: 10 }, { weather: 'rain' }, { wallpaperScene: 'pine-forest' }, { ambientSound: 'wind' },
    { firefliesSpeed: 150 }, { sakuraSize: 20 }, { starfallSize: 3 }]) {
    const cleared = withManualPresetClear(patch);
    assert.equal(cleared.stylePreset, '', JSON.stringify(patch));
  }
  // Unrelated patches pass through untouched (same object).
  const unrelated = { startup: false };
  assert.equal(withManualPresetClear(unrelated), unrelated);
  // Preset applications carry stylePreset: preserved.
  const presetPatch = presetSettingsPatch('pine-dawn', 1234);
  assert.equal(withManualPresetClear(presetPatch), presetPatch);
  // Confirmed system wallpaper applies record the applied scene: preserved.
  const systemPatch = { wallpaperScene: 'pine-forest', wallpaperAppliedScene: 'pine-forest', wallpaperAppliedTod: 'dawn' };
  assert.equal(withManualPresetClear(systemPatch), systemPatch);
  // Non-objects pass through; inputs are never mutated.
  assert.equal(withManualPresetClear(null), null);
  const manual = { intensity: 5 };
  withManualPresetClear(manual);
  assert.deepEqual(manual, { intensity: 5 });
  // Every key a preset patch sets (besides ids/pins) is preset-owned, so
  // any later manual touch of the same surface clears the preset.
  for (const key of Object.keys(presetPatch)) {
    if (['stylePreset', 'wallpaperPinnedAt'].includes(key)) continue;
    assert.ok(PRESET_OWNED_KEYS.includes(key), key);
  }
});

test('presets pin the wallpaper choice, disable auto, and have distinct icons', () => {
  const now = 1_700_000_000_000;
  for (const preset of STYLE_PRESETS) {
    const patch = presetSettingsPatch(preset.id, now);
    assert.equal(patch.wallpaperAuto, false, preset.id);
    assert.equal(patch.wallpaperPinnedAt, now, preset.id);
    assert.equal(patch.wallpaperTod, preset.wallpaperTod, preset.id);
    // The applied pair is not cleared by the preset patch itself.
    assert.ok(!('wallpaperAppliedScene' in patch) && !('wallpaperAppliedTod' in patch), preset.id);
  }
  const icons = STYLE_PRESETS.map(p => p.icon);
  assert.ok(icons.every(icon => typeof icon === 'string' && icon.length > 10));
  assert.equal(new Set(icons).size, icons.length, 'every preset icon is distinct');
});

test('desktop.ini: BOM on write, backup wins verbatim on restore', () => {
  const fresh = applyFolderIconToIni('', 'C:\\icons\\pine.ico');
  assert.ok(fresh.startsWith('\ufeff'), 'written ini carries a UTF-8 BOM');
  assert.equal((fresh.match(/\ufeff/g) ?? []).length, 1);

  // An incoming BOM is consumed, not doubled or left mid-file.
  const rebombed = applyFolderIconToIni(fresh, 'C:\\icons\\snow.ico');
  assert.equal((rebombed.match(/\ufeff/g) ?? []).length, 1);
  assert.match(rebombed, /IconResource=C:\\icons\\snow\.ico,0/);
  assert.doesNotMatch(rebombed, /pine\.ico/);

  // Strip keeps other settings, with BOM, and empties our-only files.
  const themed = applyFolderIconToIni('[.ShellClassInfo]\r\nConfirmFileOp=0\r\n', 'C:\\i.ico');
  const stripped = stripFolderIconFromIni(themed);
  assert.ok(stripped.startsWith('\ufeff'));
  assert.match(stripped, /ConfirmFileOp=0/);
  assert.doesNotMatch(stripped, /IconResource=/);
  assert.equal(stripFolderIconFromIni(fresh), '');

  // Restore resolution: a pre-theme backup wins verbatim (even over our
  // current file); without one, strip; nothing left means delete (null).
  const backup = '[.ShellClassInfo]\r\nConfirmFileOp=0\r\nIconResource=original.ico,0\r\n';
  assert.equal(resolveRestoredIni(backup, themed), backup);
  assert.equal(resolveRestoredIni(new TextEncoder().encode(backup), themed), backup);
  const noBackup = resolveRestoredIni(null, themed);
  assert.match(noBackup, /ConfirmFileOp=0/);
  assert.doesNotMatch(noBackup, /IconResource=/);
  assert.equal(resolveRestoredIni('', fresh), null);
  assert.equal(resolveRestoredIni(null, ''), null);
});

test('wallpaper scenes draw radial glows, not flat discs', () => {
  for (const scene of WALLPAPER_SCENES) {
    const ctx = mockContext();
    drawWallpaperScene(ctx, 640, 360, scene.id, 'night');
    assert.ok(ctx.calls.includes('createRadialGradient'),
      `${scene.id} uses radial-gradient glows (sun/moon, lamps)`);
  }
});

test('enabling Change-with-time applies the current band immediately, bypassing grace and boundary state', () => {
  const now = 1_700_000_100_000;
  // Band already evaluated/recorded (autoTod === current) but a
  // different band is applied: an ordinary tick no-ops, the explicit
  // enable must still apply.
  const consumed = { autoEnabled: true, appliedTod: 'dawn', autoTod: 'midday', currentTod: 'midday', now };
  assert.equal(shouldAutoApplyWallpaper(consumed), false);
  assert.equal(shouldAutoApplyWallpaper({ ...consumed, explicitEnable: true }), true);
  // Fresh manual pin inside grace: ordinary tick suppressed, explicit
  // enable applies anyway (grace guards ticks, not the user's toggle).
  const pinned = { autoEnabled: true, appliedTod: 'dawn', autoTod: 'dawn', currentTod: 'midday', pinnedAt: now - 1000, now };
  assert.equal(shouldAutoApplyWallpaper(pinned), false);
  assert.equal(shouldAutoApplyWallpaper({ ...pinned, explicitEnable: true }), true);
  // Explicit enable is still a no-op when the current band is already
  // showing, when auto is off, and for an unknown band.
  assert.equal(shouldAutoApplyWallpaper({ ...consumed, appliedTod: 'midday', explicitEnable: true }), false);
  assert.equal(shouldAutoApplyWallpaper({ ...consumed, autoEnabled: false, explicitEnable: true }), false);
  assert.equal(shouldAutoApplyWallpaper({ ...consumed, currentTod: 'auto', explicitEnable: true }), false);
  // Nothing applied yet: explicit enable applies the clock band.
  assert.equal(shouldAutoApplyWallpaper({
    autoEnabled: true, appliedTod: '', autoTod: 'midday', currentTod: 'midday', explicitEnable: true, now,
  }), true);
});

test('a boundary suppressed by manual grace stays pending and applies after grace', () => {
  const t0 = 1_700_000_200_000;
  const tick = now => ({
    autoEnabled: true, appliedTod: 'midday', autoTod: 'midday', currentTod: 'sunset',
    pinnedAt: t0, now,
  });
  // During grace: no apply AND the band must not be recorded as
  // evaluated (recording it consumed the boundary forever).
  const during = tick(t0 + 1000);
  assert.equal(shouldAutoApplyWallpaper(during), false);
  assert.equal(shouldRecordAutoTodEvaluated(during), false);
  // After grace, with autoTod still pending at the old band: applies.
  const after = tick(t0 + WALLPAPER_MANUAL_GRACE_MS + 1);
  assert.equal(shouldAutoApplyWallpaper(after), true);
  assert.equal(shouldRecordAutoTodEvaluated(after), true);
  // A band needing no apply (already showing it) may be recorded even
  // inside grace; an already-recorded band is never re-recorded.
  assert.equal(shouldRecordAutoTodEvaluated({ ...during, appliedTod: 'sunset' }), true);
  assert.equal(shouldRecordAutoTodEvaluated({ ...after, autoTod: 'sunset' }), false);
  assert.equal(shouldRecordAutoTodEvaluated({ autoTod: '', currentTod: 'auto', now: t0 }), false);
});

test('system wallpaper apply patches preserve the preset whether confirmed or unconfirmed', () => {
  const confirmed = buildWallpaperApplySettingsPatch({
    scene: 'pine-forest', tod: 'night', clockTod: 'night', applied: true, manual: false, now: 1234,
  });
  assert.equal(confirmed.wallpaperSystemApply, true);
  assert.equal(confirmed.wallpaperAppliedScene, 'pine-forest');
  assert.equal(confirmed.wallpaperAppliedTod, 'night');
  assert.equal(confirmed.wallpaperAutoTod, 'night');
  assert.ok(!('stylePreset' in confirmed), 'no invented stylePreset value (nothing to resurrect)');
  assert.equal(withManualPresetClear(confirmed), confirmed);
  assert.ok(isSystemWallpaperApplyPatch(confirmed));

  // Unconfirmed (registry-only) apply: ok:true but applied:false — the
  // applied pair is NOT recorded, yet the patch is still a system
  // apply, so the preset it came from must stay pressed.
  const unconfirmed = buildWallpaperApplySettingsPatch({
    scene: 'pine-forest', tod: 'night', clockTod: 'night', applied: false, manual: true, now: 5678,
  });
  assert.equal(unconfirmed.wallpaperSystemApply, true);
  assert.ok(!('wallpaperAppliedScene' in unconfirmed) && !('wallpaperAppliedTod' in unconfirmed));
  assert.equal(unconfirmed.wallpaperPinnedAt, 5678);
  assert.equal(withManualPresetClear(unconfirmed), unconfirmed);
  assert.ok(isSystemWallpaperApplyPatch(unconfirmed));

  // Legacy unconfirmed shape (AutoTod stamp but no marker/applied pair)
  // is likewise a system apply, not a manual change.
  const legacy = { wallpaperScene: 'pine-forest', wallpaperTod: 'night', wallpaperAutoTod: 'night' };
  assert.equal(withManualPresetClear(legacy), legacy);
  assert.equal(isSystemWallpaperApplyPatch({ wallpaperScene: 'pine-forest' }), false);
  assert.equal(isSystemWallpaperApplyPatch(null), false);

  // Invalid inputs fall back to a valid scene / concrete tod, stamped
  // with a valid clock band.
  const fallback = buildWallpaperApplySettingsPatch({ scene: 'nope', tod: 'auto', clockTod: 'junk' });
  assert.ok(isValidWallpaperScene(fallback.wallpaperScene));
  assert.ok(isValidTimeOfDay(fallback.wallpaperTod));
  assert.ok(isValidTimeOfDay(fallback.wallpaperAutoTod));
});

test('desktop.ini byte decoding handles UTF-16LE BOM, BOM-less UTF-16LE and UTF-8 BOM', () => {
  const text = '[.ShellClassInfo]\r\nConfirmFileOp=0\r\nIconResource=orig.ico,0\r\n';
  const utf16le = new Uint8Array(2 + text.length * 2);
  utf16le[0] = 0xff; utf16le[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    utf16le[2 + i * 2] = text.charCodeAt(i) & 0xff;
    utf16le[2 + i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  // The verbatim backup is moved as raw bytes by main; this helper is
  // what inspection/rewrite paths decode it with (UTF-8 decoding of
  // UTF-16LE bytes was the corruption).
  assert.equal(decodeDesktopIni(utf16le), text);
  assert.equal(decodeDesktopIni(utf16le.slice(2)), text);
  const utf8 = new TextEncoder().encode(text);
  assert.equal(decodeDesktopIni(utf8), text);
  const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
  assert.equal(decodeDesktopIni(utf8Bom), text);
  assert.equal(decodeDesktopIni(text), text);
  assert.equal(decodeDesktopIni(null), '');
  assert.equal(decodeDesktopIni(new Uint8Array()), '');

  // A UTF-16LE backup wins on restore resolution with its lines intact,
  // and strip/apply work on decoded UTF-16LE content.
  const themed = applyFolderIconToIni(text, 'C:\\icons\\pine.ico');
  const restored = resolveRestoredIni(utf16le, themed);
  assert.match(restored, /ConfirmFileOp=0/);
  assert.match(restored, /IconResource=orig\.ico,0/);
  assert.doesNotMatch(restored, /pine\.ico/);
  const themed16 = new Uint8Array(2 + themed.length * 2);
  themed16[0] = 0xff; themed16[1] = 0xfe;
  for (let i = 0; i < themed.length; i++) {
    themed16[2 + i * 2] = themed.charCodeAt(i) & 0xff;
    themed16[2 + i * 2 + 1] = themed.charCodeAt(i) >> 8;
  }
  const stripped = stripFolderIconFromIni(decodeDesktopIni(themed16));
  assert.match(stripped, /ConfirmFileOp=0/);
  assert.doesNotMatch(stripped, /IconResource=/);
  assert.equal(resolveRestoredIni(null, themed16), stripped);
});

test('art: clouds are single-layer gradient puffs and the sun core is centred', () => {
  const W = 1920, H = 1080;
  const ctx = mockContext();
  drawWallpaperScene(ctx, W, H, 'snowy-village', 'midday');
  // Cloud puffs: radial gradients centred in the squashed puff space
  // (3 clouds x 5 puffs), each filled as a gradient arc — one pass, no
  // offset underlay copy beneath them.
  const puffGradients = ctx.detailed.filter(e =>
    e.name === 'createRadialGradient' && e.args[0] === 0 && e.args[1] === 0);
  assert.ok(puffGradients.length >= 15, `expected >=15 cloud puff gradients, got ${puffGradients.length}`);
  const puffArcs = ctx.detailed.filter(e => e.name === 'arc' && e.args[0] === 0 && e.args[1] === 0);
  assert.ok(puffArcs.length >= 15, 'cloud puffs are filled at their own centres');

  // Sun: midday palette places it at (.52w, .18*h*.62) with sr = .052h.
  // The core arc must be centred exactly there (gradient-filled) — no
  // offset white disc beside it.
  const sx = .52 * W, sy = .18 * H * .62, sr = Math.max(6, H * .052);
  const core = ctx.detailed.find(e => e.name === 'arc' &&
    Math.abs(e.args[0] - sx) < 1 && Math.abs(e.args[1] - sy) < 1 &&
    Math.abs(e.args[2] - sr * 1.28) < 1);
  assert.ok(core, 'centred sun core arc exists at the sun position');
  assert.equal(core.fillStyle, ctx.gradient, 'sun core is a radial-gradient fill, not a flat disc');
  const srLo = sr * .3, srHi = sr * .8;
  const offsetWhiteCore = ctx.detailed.filter(e => e.name === 'arc' &&
    e.args[2] >= srLo && e.args[2] <= srHi &&
    typeof e.fillStyle === 'string' && e.fillStyle.includes('255, 255, 255'));
  assert.equal(offsetWhiteCore.length, 0, 'no offset white core disc (fried egg)');
});

test('art: frozen-lake reflections are soft shimmer streaks, not pennant triangles', () => {
  const W = 1920, H = 1080;
  const ctx = mockContext();
  drawWallpaperScene(ctx, W, H, 'frozen-lake', 'midday');
  const palette = getScenePalette('frozen-lake', 'midday');
  // Gradient streaks: one squashed radial-gradient arc per reflected
  // pine plus small breakup glows down each streak. Solid ellipse
  // segments (hard rims reading as strings of pearls) are gone.
  const streaks = ctx.detailed.filter(e => e.name === 'arc' &&
    e.args[0] === 0 && e.args[1] === 0 &&
    e.args[2] >= H * .025 && e.args[2] <= H * .046 &&
    e.fillStyle === ctx.gradient);
  assert.ok(streaks.length >= 9, `expected >=9 gradient streak arcs, got ${streaks.length}`);
  const breakup = ctx.detailed.filter(e => e.name === 'arc' &&
    e.args[1] >= H * .74 && e.args[1] <= H * .82 &&
    e.args[2] >= 3 && e.args[2] <= H * .02 &&
    e.fillStyle === ctx.gradient);
  assert.ok(breakup.length >= 20, `expected >=20 breakup glows, got ${breakup.length}`);
  const beads = ctx.detailed.filter(e => e.name === 'ellipse' &&
    e.args[1] >= H * .72 && e.args[1] <= H * .84 &&
    e.args[3] > e.args[2] && e.fillStyle === palette.treeFar);
  assert.equal(beads.length, 0, 'no solid ellipse bead reflections');
  // No filled triangle with an apex below its base in that band (the
  // old grey pennants: base at .735h, apex at .79h).
  const pennants = filledPaths(ctx).filter(p => {
    const lines = p.cmds.filter(c => c.name === 'lineTo');
    if (lines.length !== 2) return false;
    const ys = lines.map(c => c.args[1]);
    return Math.abs(Math.min(...ys) - H * .735) < H * .01 && Math.max(...ys) > H * .77;
  });
  assert.equal(pennants.length, 0, 'no pennant-triangle reflections');
});

test('art: autumn canopies are cohesive masses, not solid bubble circles', () => {
  const W = 1920, H = 1080;
  const ctx = mockContext();
  drawWallpaperScene(ctx, W, H, 'autumn-hills', 'sunset');
  // Canopy silhouettes: filled paths with many quadratic segments and
  // a gradient fill (one mass per tree).
  const masses = filledPaths(ctx).filter(p =>
    p.cmds.filter(c => c.name === 'quadraticCurveTo').length >= 10 &&
    p.fillStyle === ctx.gradient);
  assert.ok(masses.length >= 6, `expected >=6 canopy masses, got ${masses.length}`);
  // No large solid-colour arcs (the detached bubble circles); shading
  // puffs are gradient-filled and leaf flecks are small ellipses.
  const bubbles = ctx.detailed.filter(e => e.name === 'arc' &&
    typeof e.fillStyle === 'string' && e.fillStyle.startsWith('#') && e.args[2] > 20);
  assert.equal(bubbles.length, 0, 'no solid bubble-circle arcs in the canopies');
});

test('art: pine snow is irregular patches and the fallen log is a ringed cylinder', () => {
  const W = 1920, H = 1080;
  const pale = mockContext();
  drawWallpaperScene(pale, W, H, 'pine-forest', 'midday');
  const palette = getScenePalette('pine-forest', 'midday');
  // Snow patches: filled multi-curve mounds in the snow colour...
  const patches = filledPaths(pale).filter(p =>
    p.fillStyle === palette.snow &&
    p.cmds.filter(c => c.name === 'quadraticCurveTo').length >= 3);
  assert.ok(patches.length >= 8, `expected >=8 snow patches, got ${patches.length}`);
  // ...and never a stroked snow ribbon swept along the tier edges.
  const ribbons = pale.detailed.filter(e => e.name === 'stroke' && e.strokeStyle === palette.snow);
  assert.equal(ribbons.length, 0, 'no stroked snow ribbons on the pines');

  // Log end rings: three concentric ellipse strokes in ring-brown,
  // centred on the cut end, shrinking inward.
  const rings = pale.detailed.filter(e => e.name === 'ellipse' &&
    typeof e.strokeStyle === 'string' && e.strokeStyle.startsWith('rgba(110, 82, 50'));
  assert.equal(rings.length, 3, `expected 3 growth rings, got ${rings.length}`);
  const radii = rings.map(e => e.args[2]);
  assert.ok(radii[0] > radii[1] && radii[1] > radii[2], 'rings shrink toward the pith');
  assert.ok(rings.every(e => Math.abs(e.args[0] - W * .605) < 1), 'rings centred on the cut end face');
});

test('art: village path is soft layered strokes, not a dark wedge', () => {
  const W = 1920, H = 1080;
  const ctx = mockContext();
  drawWallpaperScene(ctx, W, H, 'snowy-village', 'midday');
  const palette = getScenePalette('snowy-village', 'midday');
  // Wide, faint strokes along the path (the feathered layered passes).
  const wideStrokes = ctx.detailed.filter(e => e.name === 'stroke' &&
    e.strokeStyle === palette.near && e.lineWidth > H * .03);
  assert.ok(wideStrokes.length >= 2, `expected >=2 wide soft path strokes, got ${wideStrokes.length}`);
  // No hard wedge polygon filled in the near colour at low alpha
  // spanning the path's y-range with straight edges.
  const wedges = filledPaths(ctx).filter(p => {
    if (p.fillStyle !== palette.near || !(p.alpha > .3 && p.alpha < .5)) return false;
    const ys = p.cmds.flatMap(c => (c.name === 'moveTo' || c.name === 'lineTo') ? [c.args[1]] : []);
    return ys.length >= 3 && Math.max(...ys) - Math.min(...ys) > H * .1 &&
      p.cmds.every(c => c.name !== 'quadraticCurveTo' && c.name !== 'bezierCurveTo');
  });
  assert.equal(wedges.length, 0, 'no dark wedge-polygon path');
});
