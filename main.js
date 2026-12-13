import { mkdirSync } from 'node:fs';
import { app, BrowserWindow, Menu, Tray, nativeImage, screen, ipcMain, powerMonitor, globalShortcut, shell, dialog } from 'electron';
import { createDiagnostics } from './diagnostics.js';
import { flyoutBounds, sanitizePanelBounds, clampPanelBounds,
  PANEL_MIN_WIDTH, PANEL_MAX_WIDTH, PANEL_MIN_HEIGHT } from './ui/flyout-bounds.js';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { normalizeBottomEdgeApps } from './ui/window-exclusions.js';
import { mkdir, readFile, writeFile, rename, stat, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, dirname, isAbsolute } from 'node:path';
import { migratePreferences, startupShortcutPath, legacyStartupShortcutPath, isWinArtExecutable,
  isLegacyWintermasLoginItem } from './ui/startup-config.js';
import { isValidWallpaperScene, isValidTimeOfDay, timeOfDayForDate,
  buildSetWallpaperScript } from './ui/wallpaper.js';
import { isValidPresetId } from './ui/styles-presets.js';
import { isValidFolderTheme, buildIcoBytes, applyFolderIconToIni,
  stripFolderIconFromIni, resolveRestoredIni, decodeDesktopIni } from './ui/folder-themes.js';

const defaults = { enabled: true, intensity: 65, wind: 15, snowSpeed: 100, snowDiameter: 5, rainSpeed: 100, rainSize: 2, autumnSpeed: 100, autumnSize: 12, firefliesSpeed: 100, firefliesSize: 4, sakuraSpeed: 100, sakuraSize: 12, starfallSpeed: 100, starfallSize: 2, taskbar: true, iconsSnow: true, iconsRain: true, iconsAutumn: true, bottomEdgeExcludeApps: ['SLDWORKS.exe', 'acad.exe'], paused: false, startup: true, weather: 'snow', panelBounds: null, startupPreferenceVersion: 1, cadExclusionsVersion: 1,
// v1.1.0: wallpaper, presets, folder themes, ambient sound.
// String defaults keep the typeof-match load merge below working for
// values written by older versions (missing keys fall back cleanly).
// Older files lack the fireflies/sakura/starfall keys (and may carry a
// removed gameBest key): the load merge takes defaults for missing or
// mistyped keys and drops unknown keys, so both migrate cleanly.
  wallpaperScene: 'snowy-village', wallpaperTod: 'auto', wallpaperAuto: false,
  // Applied pair: only a confirmed apply writes these (see wallpaper.js).
  // PinnedAt stamps the last manual choice; AutoTod tracks the last
  // clock band the auto logic evaluated. wallpaperTod 'auto' is legacy
  // (migrated to a concrete variant in sanitizeV11Settings).
  wallpaperAppliedScene: '', wallpaperAppliedTod: '',
  wallpaperPinnedAt: 0, wallpaperAutoTod: '',
  stylePreset: '', folderThemeId: '', folderThemeFolder: '',
  ambientSound: 'off' };
const collapsed = { width: 96, height: 54 };
// Cap for content-following flyout sizing. Snow's collapsed core
// (through the Decorations summary row; its contents open inside the
// disclosure) fits under this cap at the mandated row sizes, and
// Rain/Autumn shrink to their own content below it. A user-placed
// panel keeps its remembered rectangle instead.
const expanded = { width: 342, height: 920 };
const appPath = app.getAppPath();
const native = join(appPath.endsWith('.asar') ? process.resourcesPath : appPath, 'native', 'desktop.exe');

let settings = { ...defaults };
let panel, tray, worker, retry, settingsFile;
let trayHintShown = false;
let quitting = false, locked = false, tracking = false;
let save = Promise.resolve();
let pendingSave = null, saveTimer = null, saveInFlight = false, quitSaveFlushed = false;
const overlays = new Map();
const weathers = ['snow', 'rain', 'autumn', 'fireflies', 'sakura', 'starfall'];
const WEATHER_LABELS = { snow: 'Snow', rain: 'Rain', autumn: 'Autumn', fireflies: 'Fireflies', sakura: 'Sakura', starfall: 'Starfall' };
const WEATHER_NOUNS = { snow: 'snowfall', rain: 'rainfall', autumn: 'falling leaves', fireflies: 'fireflies', sakura: 'falling petals', starfall: 'shooting stars' };
let displayCache;
const diagnostics = createDiagnostics(app);
// Chromium may treat a click-through overlay as occluded and pause its frames; keep it rendering.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// --- v1.1 helpers ---------------------------------------------------------
let screensaverWindow = null;
let wallpaperTimer = null;
const AMBIENT_MODES = ['off', 'wind', 'rain'];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function sanitizeV11Settings(target) {
  if (!isValidWallpaperScene(target.wallpaperScene)) target.wallpaperScene = defaults.wallpaperScene;
  // Legacy 'auto' (and anything unknown) migrates to the clock's current
  // concrete variant: the TOD select holds concrete variants only and
  // the toggle is the single auto control.
  if (!isValidTimeOfDay(target.wallpaperTod)) target.wallpaperTod = timeOfDayForDate();
  if (target.wallpaperAppliedScene !== '' && !isValidWallpaperScene(target.wallpaperAppliedScene))
    target.wallpaperAppliedScene = '';
  if (target.wallpaperAppliedTod !== '' && !isValidTimeOfDay(target.wallpaperAppliedTod))
    target.wallpaperAppliedTod = '';
  // An applied pair is only meaningful complete; a half-pair reads as
  // not applied (and the status line must never claim otherwise).
  if ((target.wallpaperAppliedScene === '') !== (target.wallpaperAppliedTod === '')) {
    target.wallpaperAppliedScene = '';
    target.wallpaperAppliedTod = '';
  }
  const pinned = Number(target.wallpaperPinnedAt);
  target.wallpaperPinnedAt = Number.isFinite(pinned) && pinned > 0 ? pinned : 0;
  if (target.wallpaperAutoTod !== '' && !isValidTimeOfDay(target.wallpaperAutoTod))
    target.wallpaperAutoTod = '';
  if (typeof target.wallpaperAuto !== 'boolean') target.wallpaperAuto = defaults.wallpaperAuto;
  if (target.stylePreset !== '' && !isValidPresetId(target.stylePreset)) target.stylePreset = '';
  if (target.folderThemeId !== '' && !isValidFolderTheme(target.folderThemeId)) target.folderThemeId = '';
  if (typeof target.folderThemeFolder !== 'string' || target.folderThemeFolder.length > 1024)
    target.folderThemeFolder = '';
  if (!AMBIENT_MODES.includes(target.ambientSound)) target.ambientSound = defaults.ambientSound;
  // The mini-game was removed: its persisted key is dropped, never kept.
  delete target.gameBest;
  return target;
}

function decodePngDataUrl(dataUrl, maxBytes = 40 * 1024 * 1024) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null;
  const base64 = dataUrl.slice('data:image/png;base64,'.length);
  if (!base64 || base64.length > Math.ceil(maxBytes * 4 / 3) + 16) return null;
  let bytes;
  try { bytes = Buffer.from(base64, 'base64'); } catch { return null; }
  if (!bytes.length || bytes.length > maxBytes) return null;
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return null;
  return bytes;
}

function runCommand(file, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`${file} exited with code ${code}`));
    });
  });
}

async function runCommandIgnore(file, args) {
  try { await runCommand(file, args); } catch { /* attrib on a missing file etc. */ }
}

// Generated once into the wallpaper cache by ui/wallpaper.js (the pure,
// unit-tested builder): sets WallpaperStyle=Fill, calls the user32
// SystemParametersInfo API (SPI_SETDESKWALLPAPER = 20) with
// SPIF_UPDATEINIFILE | SPIF_SENDCHANGE (3) so the change persists and
// broadcasts immediately, and exits non-zero when the API returns false
// — so a failed set is never reported as applied.
const SET_WALLPAPER_SCRIPT = buildSetWallpaperScript();

// Tell Explorer a folder icon changed (desktop.ini edits alone are often
// picked up only when the folder is reopened). SHChangeNotify with
// SHCNE_ASSOCCHANGED re-reads associations/icons; ie4uinit -show is the
// classic fallback. Neither may fail the apply/restore that calls it.
async function refreshExplorerIcons(folderPath) {
  const script = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class WinArtExplorerNotify {',
    '  [DllImport("shell32.dll")]',
    '  public static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);',
    '}',
    '"@',
    '[WinArtExplorerNotify]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)',
    '',
  ].join('\r\n');
  try {
    await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]);
    return;
  } catch { /* fall through to ie4uinit */ }
  await runCommandIgnore('ie4uinit.exe', ['-show']);
  void folderPath;
}

function send(win, channel, value) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, value);
}

function trayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open WinArt', click: showPanel },
    // Tray changes are manual changes made outside the panel, so they
    // bypass the panel's withManualPresetClear wrapper: clear the
    // preset here, or the pressed preset row would keep claiming a
    // look the user just toggled/switched away from.
    { label: settings.enabled ? 'Turn desktop effects off' : 'Turn desktop effects on', click: () => {
      update({ enabled: !settings.enabled, stylePreset: '' }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) }));
    } },
    { label: 'Turn ' + (WEATHER_NOUNS[settings.weather] ?? 'snowfall') +
      (settings.paused ? ' on' : ' off'), enabled: settings.enabled, click: () => {
      update({ paused: !settings.paused, stylePreset: '' }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) }));
    } },
    { label: 'Weather', enabled: settings.enabled, submenu: weathers.map(weather => ({
      label: WEATHER_LABELS[weather], type: 'radio', checked: settings.weather === weather,
      click: () => update({ weather, stylePreset: '' }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) })),
    })) },
    { type: 'separator' },
    { label: 'Open diagnostic log', click: () => { shell.openPath(diagnostics.file).catch(error => diagnostics.write('error', 'tray', 'open diagnostic log failed', { message: error?.message ?? String(error) })); } },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// The panel is a flyout above the tray icon: nothing stays pinned on the desktop.
let panelHiddenAt = 0, panelPinned = false, showWhenSized = false;
let lastTrayClick;

function placeFlyout(requestedSize = expanded) {
  const icon = tray.getBounds();
  // An icon inside the Windows overflow flyout may not have stable bounds.
  const fallbackDisplay = screen.getPrimaryDisplay();
  const fallback = { x: fallbackDisplay.workArea.x + fallbackDisplay.workArea.width - 26,
    y: fallbackDisplay.workArea.y + fallbackDisplay.workArea.height + 8 };
  const anchor = icon.width > 0 && icon.height > 0
    ? { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 }
    : (lastTrayClick ?? fallback);
  const display = screen.getDisplayNearestPoint({ x: Math.round(anchor.x), y: Math.round(anchor.y) });
  const area = display.workArea, full = display.bounds;
  const desired = flyoutBounds(area, full, anchor, requestedSize);
  panel.setBounds(desired);
  // Windows can constrain the actual size of a non-resizable native window.
  // Read back its size and position that actual rectangle without forcing a
  // margin when the window already occupies the whole work area.
  const actual = panel.getBounds();
  const corrected = flyoutBounds(area, full, anchor, actual, 8, false);
  if (actual.x !== corrected.x || actual.y !== corrected.y) {
    panel.setPosition(corrected.x, corrected.y);
  }
}

// A saved user rectangle, clamped to a display that still exists, or null
// when the user has never moved/resized the panel (first run: tray flyout).
function userPanelBounds() {
  return clampPanelBounds(settings.panelBounds,
    screen.getAllDisplays().map(display => display.workArea));
}

function placeUserPanel() {
  const bounds = userPanelBounds();
  if (!bounds) return false;
  panel.setBounds(bounds);
  return true;
}

// Drag/resize is driven by pointer gestures from the renderer (see the
// panel:gesture IPC below) instead of -webkit-app-region / native resize
// borders, which are flaky on frameless transparent windows. While a
// gesture runs, panelInteracting suppresses blur-to-hide.
let panelInteracting = false;
let panelGesture = null;

function resizedPanelBounds(start, edge, dx, dy) {
  const area = screen.getDisplayMatching(start).workArea;
  const maxHeight = Math.max(PANEL_MIN_HEIGHT, Math.floor(area.height * 0.95));
  let { x, y, width, height } = start;
  if (edge.includes('e')) width = start.width + dx;
  if (edge.includes('w')) { width = start.width - dx; x = start.x + dx; }
  if (edge.includes('s')) height = start.height + dy;
  if (edge.includes('n')) { height = start.height - dy; y = start.y + dy; }
  const clampedWidth = Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.round(width)));
  const clampedHeight = Math.max(PANEL_MIN_HEIGHT, Math.min(maxHeight, Math.round(height)));
  // Keep the edge opposite the drag fixed after clamping the size.
  if (edge.includes('w')) x = start.x + start.width - clampedWidth;
  if (edge.includes('n')) y = start.y + start.height - clampedHeight;
  return { x: Math.round(x), y: Math.round(y), width: clampedWidth, height: clampedHeight };
}

function rememberPanelBounds() {
  const bounds = sanitizePanelBounds(panel.getBounds());
  if (!bounds) return;
  settings.panelBounds = bounds;
  scheduleSave({ ...settings });
}

function showPanel() {
  if (!placeUserPanel()) placeFlyout(panel.getBounds());
  panel.show();
  send(panel, 'panel:visibility', true);
  // Recheck after Windows applies the final visible-window geometry.
  if (!placeUserPanel()) placeFlyout(panel.getBounds());
  panel.focus();
}

function togglePanel() {
  if (panel.isVisible()) hidePanel();
  // A click on the tray icon first blurs (and hides) the open flyout; don't reopen it at once.
  else if (Date.now() - panelHiddenAt > 300) showPanel();
}

function hidePanel() {
  if (!panel.isVisible()) return;
  panel.hide();
  send(panel, 'panel:visibility', false);
  panelHiddenAt = Date.now();
  if (trayHintShown) return;
  trayHintShown = true;
  tray.displayBalloon({
    title: 'WinArt is still running',
    content: 'Click the WinArt icon near the clock to open it again.',
    iconType: 'custom',
    noSound: true,
  });
  // Saving the settings marks the first run as done, so the hint is not repeated.
  scheduleSave(settings);
}

function sizeWidget(open, contentHeight) {
  // Once the user has placed/sized the panel, content-height auto-sizing
  // must not fight their rectangle: keep it and let content scroll inside.
  if (sanitizePanelBounds(settings.panelBounds)) {
    if (showWhenSized && Number.isFinite(contentHeight)) {
      showWhenSized = false;
      showPanel();
    }
    return;
  }
  const { width, height: desiredHeight } = expanded;
  const requested = Number.isFinite(contentHeight) ? Math.max(160, Math.min(desiredHeight, Math.ceil(contentHeight))) : desiredHeight;
  placeFlyout({ width, height: requested });
  if (showWhenSized && Number.isFinite(contentHeight)) {
    showWhenSized = false;
    showPanel();
  }
}

function refreshOverlays() {
  displayCache = undefined;
  const displays = screen.getAllDisplays();
  const ids = new Set(displays.map(display => display.id));
  for (const [id, win] of overlays) {
    if (!ids.has(id)) {
      overlays.delete(id);
      win.destroy();
    }
  }
  for (const display of displays) {
    if (overlays.has(display.id)) {
      overlays.get(display.id).setBounds(display.bounds);
      continue;
    }
    if (!settings.enabled || locked) continue;
    const win = new BrowserWindow({
      ...display.bounds, transparent: true, frame: false, focusable: false, skipTaskbar: true,
      hasShadow: false, resizable: false, movable: false, show: false, fullscreenable: false,
      webPreferences: {
        preload: join(app.getAppPath(), 'preload.cjs'), backgroundThrottling: false,
      },
    });
    overlays.set(display.id, win);
    diagnostics.watch(win.webContents, 'overlay:' + display.id);
    diagnostics.write('info', 'overlay', 'created', { display: display.id, bounds: display.bounds,
      scale: display.scaleFactor, hz: display.displayFrequency });
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.setIgnoreMouseEvents(true);
    win.webContents.on('did-finish-load', () => {
      send(win, 'settings:changed', settings);
      if (settings.enabled && !locked) win.showInactive();
    });
    win.loadFile('ui/overlay.html').catch(error => diagnostics.write('error', 'overlay', 'load failed', { display: id, message: error?.message ?? String(error) }));
  }
}

function syncRuntime() {
  clearTimeout(retry);
  if (settings.enabled && !locked) {
    refreshOverlays();
    if (!worker) startTracking();
  } else {
    if (worker && !worker.stdin.destroyed && !worker.stdin.writableEnded) worker.stdin.end();
  }
  syncVisibility();
}

function syncVisibility() {
  for (const win of overlays.values()) {
    if (locked || !settings.enabled) {
      win.setIgnoreMouseEvents(true);
      win.hide();
    }
    else if (!win.webContents.isLoading() && !win.isVisible()) win.showInactive();
  }
}

async function syncLoginStartup() {
  // Only WinArt.lnk (and the pre-rename Wintermas.lnk, when it points at
  // this app) is created or removed, never other apps' entries.
  if (process.platform !== 'win32' || !app.isPackaged || process.argv.includes('--smoke-test')) return;
  const shortcut = startupShortcutPath(app.getPath('appData'));
  const exists = async path => stat(path).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const found = await exists(shortcut);
  if (found && !isWinArtExecutable(shell.readShortcutLink(shortcut).target)) {
    throw new Error('The WinArt startup shortcut is not owned by WinArt; left untouched.');
  }
  if (settings.startup) {
    await mkdir(dirname(shortcut), { recursive: true });
    if (!shell.writeShortcutLink(shortcut, 'create', {
      target: process.execPath, args: '--quiet', cwd: dirname(process.execPath),
      description: 'Launch WinArt at Windows sign-in',
    })) throw new Error('Windows could not create the WinArt startup shortcut.');
    if (!isWinArtExecutable(shell.readShortcutLink(shortcut).target)) {
      throw new Error('WinArt startup shortcut verification failed.');
    }
  } else if (found) {
    await unlink(shortcut);
  }
  // Migrate the pre-rename shortcut: remove Wintermas.lnk only when it
  // belongs to this app (WinArt.exe / legacy Wintermas.exe), so the
  // renamed app never leaves a dead duplicate behind.
  const legacyShortcut = legacyStartupShortcutPath(app.getPath('appData'));
  if (await exists(legacyShortcut)) {
    try {
      if (isWinArtExecutable(shell.readShortcutLink(legacyShortcut).target))
        await unlink(legacyShortcut);
    } catch { /* an unreadable legacy shortcut is left untouched */ }
  }
  // Remove only the legacy Wintermas per-user Run entry if it belongs to
  // this app. No other application's startup registration is touched.
  const old = app.getLoginItemSettings({ path: process.execPath, args: ['--quiet'] });
  if ((old.launchItems ?? []).some(isLegacyWintermasLoginItem)) {
    app.setLoginItemSettings({
      name: 'Wintermas', openAtLogin: false, path: process.execPath, args: ['--quiet'],
    });
  }
}

function scheduleSave(snapshot) {
  pendingSave = { ...snapshot,
    bottomEdgeExcludeApps: Array.isArray(snapshot.bottomEdgeExcludeApps)
      ? [...snapshot.bottomEdgeExcludeApps] : snapshot.bottomEdgeExcludeApps };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { flushSave(); }, 150);
}

function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!pendingSave) return save;
  const snapshot = pendingSave;
  pendingSave = null;
  saveInFlight = true;
  const chain = save.catch(() => {}).then(async () => {
    await writeFile(settingsFile + '.tmp', JSON.stringify(snapshot, null, 2));
    await rename(settingsFile + '.tmp', settingsFile);
  }).catch(error => {
    diagnostics.write('error', 'settings', 'save failed', { message: error?.message ?? String(error) });
  });
  save = chain;
  chain.finally(() => { if (save === chain) saveInFlight = false; });
  return save;
}

async function update(patch) {
  if (!patch || typeof patch !== 'object') return settings;
  const beforeStartup = settings.startup;
  const ranges = {
    intensity: [0, 100], wind: [-100, 100],
    snowSpeed: [25, 250], rainSpeed: [25, 250], autumnSpeed: [25, 250],
    firefliesSpeed: [25, 250], sakuraSpeed: [25, 250], starfallSpeed: [25, 250],
    snowDiameter: [2, 12], rainSize: [1, 4], autumnSize: [8, 24],
    firefliesSize: [2, 9], sakuraSize: [8, 24], starfallSize: [1, 4],
  };
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (!Number.isFinite(patch[key])) continue;
    settings[key] = Math.max(min, Math.min(max, patch[key]));
  }
  if ('panelBounds' in patch) {
    const clean = sanitizePanelBounds(patch.panelBounds);
    if (clean || patch.panelBounds === null) settings.panelBounds = clean;
  }
  for (const key of ['enabled', 'paused', 'taskbar', 'startup', 'iconsSnow', 'iconsRain', 'iconsAutumn']) {
    if (typeof patch[key] === 'boolean') settings[key] = patch[key];
  }
  if ('bottomEdgeExcludeApps' in patch) settings.bottomEdgeExcludeApps = normalizeBottomEdgeApps(patch.bottomEdgeExcludeApps);
  if (weathers.includes(patch.weather)) settings.weather = patch.weather;
  // v1.1 settings: validated against the pure definitions in ui/*.js so a
  // stale renderer can never persist an unknown scene / preset / theme.
  if (isValidWallpaperScene(patch.wallpaperScene)) settings.wallpaperScene = patch.wallpaperScene;
  // Concrete variants only: 'auto' is the toggle's job, never a stored
  // selection (legacy stored values migrate in sanitizeV11Settings).
  if (isValidTimeOfDay(patch.wallpaperTod)) settings.wallpaperTod = patch.wallpaperTod;
  if (patch.wallpaperAppliedScene === '' || isValidWallpaperScene(patch.wallpaperAppliedScene))
    settings.wallpaperAppliedScene = patch.wallpaperAppliedScene;
  if (patch.wallpaperAppliedTod === '' || isValidTimeOfDay(patch.wallpaperAppliedTod))
    settings.wallpaperAppliedTod = patch.wallpaperAppliedTod;
  if (settings.wallpaperAppliedScene === '' || settings.wallpaperAppliedTod === '') {
    settings.wallpaperAppliedScene = '';
    settings.wallpaperAppliedTod = '';
  }
  if (Number.isFinite(+patch.wallpaperPinnedAt))
    settings.wallpaperPinnedAt = Math.max(0, Math.floor(+patch.wallpaperPinnedAt));
  if (patch.wallpaperAutoTod === '' || isValidTimeOfDay(patch.wallpaperAutoTod))
    settings.wallpaperAutoTod = patch.wallpaperAutoTod;
  if (typeof patch.wallpaperAuto === 'boolean') settings.wallpaperAuto = patch.wallpaperAuto;
  if (patch.stylePreset === '' || isValidPresetId(patch.stylePreset)) settings.stylePreset = patch.stylePreset ?? settings.stylePreset;
  if (patch.folderThemeId === '' || isValidFolderTheme(patch.folderThemeId)) settings.folderThemeId = patch.folderThemeId ?? settings.folderThemeId;
  if (typeof patch.folderThemeFolder === 'string' && patch.folderThemeFolder.length <= 1024)
    settings.folderThemeFolder = patch.folderThemeFolder;
  if (AMBIENT_MODES.includes(patch.ambientSound)) settings.ambientSound = patch.ambientSound;
  // gameBest (removed mini-game) is deliberately not accepted here, so a
  // stale renderer can never resurrect the deleted setting.
  diagnostics.write('info', 'settings', 'changed', patch);
  if ('startup' in patch) {
    try { await syncLoginStartup(); }
    catch (error) { settings.startup = beforeStartup; throw error; }
  }
  const snapshot = { ...settings };
  send(panel, 'settings:changed', snapshot);
  for (const win of overlays.values()) send(win, 'settings:changed', snapshot);
  trayMenu();
  if ('enabled' in patch) syncRuntime();
  else syncVisibility();
  scheduleSave(snapshot);
  return snapshot;
}

function broadcastGeometry(windows, pressed, control, minimized = [], moving = null, icons = []) {
  if (locked || !settings.enabled) return;
  const mouse = screen.getCursorScreenPoint();
  displayCache ??= new Map(screen.getAllDisplays().map(display => [display.id, display]));
  const displays = displayCache;
  for (const [id, win] of overlays) {
    const display = displays.get(id);
    if (!display || !win.isVisible()) continue;
    const { x, y, width, height } = display.bounds;
    const origin = screen.dipToScreenPoint({ x, y });
    const scale = display.scaleFactor;
    const rectangles = [];
    for (const rect of windows) {
      const left = (rect.left - origin.x) / scale;
      const top = (rect.top - origin.y) / scale;
      const right = (rect.right - origin.x) / scale;
      const bottom = (rect.bottom - origin.y) / scale;
      if (right > 0 && bottom > 0 && left < width && top < height) {
        rectangles.push({ id: rect.id, left, top, right, bottom, taskbar: rect.taskbar,
          processName: rect.processName ?? '' });
      }
    }
    const workBottom = display.workArea.y + display.workArea.height - y;
    // Display.workArea is the authoritative top of a bottom-docked Windows
    // taskbar. The native Shell_TrayWnd frame can include inset/shadow pixels
    // and should not override this actual usable desktop boundary.
    if (workBottom > 0 && workBottom < height - 1 && Math.abs(display.workArea.y - y) < 1) {
      // Drop duplicate Shell_TrayWnd geometry at this bottom edge: native DWM
      // bounds can differ from the actual work-area top by several pixels.
      // Every weather system must deposit on the SAME canonical ledge.
      for (let i = rectangles.length - 1; i >= 0; i--) {
        const rect = rectangles[i];
        if (rect.taskbar && rect.bottom >= height - 4 && rect.top > height * .25 &&
            rect.right > 0 && rect.left < width) rectangles.splice(i, 1);
      }
      rectangles.unshift({ id: 'taskbar-fallback', left: 0, top: workBottom,
        right: width, bottom: height, taskbar: true });
    }
    const desktopIcons = [];
    for (const icon of icons) {
      // Native UI Automation supplies physical-pixel icon image bounds and
      // alpha top contours, never filenames. Convert to per-display DIP.
      const left = (icon.left - origin.x) / scale;
      const top = (icon.top - origin.y) / scale;
      const right = (icon.right - origin.x) / scale;
      const bottom = (icon.bottom - origin.y) / scale;
      if (right > 0 && bottom > 0 && left < width && top < height) {
        desktopIcons.push({ id: 'desktop-icon-' + icon.id,
          left, top, right, bottom, contour: icon.contour,
          trusted: icon.trusted === true });
      }
    }
    send(win, 'desktop', { rectangles, icons: desktopIcons, minimized, moving,
      mouse: { x: mouse.x - x, y: mouse.y - y, pressed, control } });
  }
}

function startTracking() {
  worker = spawn(native, [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  diagnostics.write('info', 'tracker', 'desktop helper started', { pid: worker.pid });
  worker.stdin.on('error', () => {});
  worker.on('error', error => diagnostics.write('error', 'tracker', 'desktop helper failed', { message: error?.message ?? String(error) }));
  const lines = createInterface({ input: worker.stdout });
  lines.on('line', line => {
    try {
      const { windows, pressed, control, minimized = [], moving = null, icons = [] } = JSON.parse(line);
      if (!tracking) {
        tracking = true;
        send(panel, 'desktop', { tracking });
      }
      broadcastGeometry(windows, pressed, control, minimized, moving, icons);
    } catch (error) { diagnostics.write('error', 'tracker', 'desktop helper message parse failed', { message: error?.message ?? String(error) }); }
  });
  worker.once('close', code => {
    diagnostics.write(quitting ? 'info' : 'warn', 'tracker', 'desktop helper stopped', { code });
    worker = undefined;
    tracking = false;
    send(panel, 'desktop', { tracking });
    for (const win of overlays.values()) send(win, 'desktop', { rectangles: [], mouse: { x: -1000, y: -1000 } });
    if (!quitting && settings.enabled && !locked) retry = setTimeout(startTracking, 300);
  });
}

async function smokeTest() {
  let phase = 'panel';
  const report = {};
  const reportPath = smokeResultPath();
  try {
    const visibleDeadline = Date.now() + 8000;
    while (!panel.isVisible() && Date.now() < visibleDeadline) {
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    if (!panel.isVisible()) throw new Error('Flyout did not become visible after startup');
    const panelCheck = await panel.webContents.executeJavaScript(`(async () => {
      const toggle = document.querySelector('#toggle');
      for (let i = 0; i < 40 && document.querySelector('#menu').hidden; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      await new Promise(resolve => setTimeout(resolve, 600));
      const menu = document.querySelector('#menu');
      const open = !menu.hidden;
      const actions = menu.querySelectorAll('[data-action]').length;
      const iconReady = toggle.querySelector('img').naturalWidth > 0;
      const options = document.querySelector('#options');
      const waitForDisabled = async expected => {
        for (let i = 0; i < 80; i++) {
          if (options.disabled === expected) return true;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return options.disabled === expected;
      };
      const enabledByDefault = await waitForDisabled(false);
      await wintermas.update({ enabled: false });
      const disabledAfterToggle = await waitForDisabled(true);
      await wintermas.update({ enabled: true, paused: false });
      const enabledAfterToggle = await waitForDisabled(false);
      const bottom = menu.getBoundingClientRect().bottom;
      const height = innerHeight;
      return { open, actions, iconReady, bottom, height, enabledByDefault, disabledAfterToggle, enabledAfterToggle };
    })()`);
    const flyout = panel.getBounds();
    const flyoutArea = screen.getDisplayMatching(flyout).workArea;
    const insideWorkArea = flyout.x >= flyoutArea.x && flyout.y >= flyoutArea.y &&
      flyout.x + flyout.width <= flyoutArea.x + flyoutArea.width && flyout.y + flyout.height <= flyoutArea.y + flyoutArea.height;
    Object.assign(report, { panelCheck, flyout, flyoutArea, insideWorkArea, visible: panel.isVisible() });
    phase = 'screenshot';
    if (smokePreviewPath()) {
      const screenshot = await panel.capturePage();
      if (screenshot.isEmpty()) throw new Error('Flyout screenshot is empty');
      await writeFile(smokePreviewPath(), screenshot.toPNG());
    }
    phase = 'desktop tracking and overlay';
    const deadline = Date.now() + 8000;
    while ((!tracking || [...overlays.values()].some(win => win.webContents.isLoading())) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    const renderers = await Promise.all([...overlays.values()].map(win => win.webContents.executeJavaScript(
      `(async () => {
        const atlas = new Image();
        atlas.src = new URL('./santa-frames.svg', location.href).href;
        await atlas.decode();
        for (let i = 0; i < 20 && !document.documentElement.dataset.rendered; i++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return atlas.naturalWidth === 1320 && atlas.naturalHeight === 220 &&
          document.documentElement.dataset.ready === 'true' &&
          document.documentElement.dataset.rendered === 'true' &&
          document.querySelector('canvas').width > 0;
      })()`
    )));
    const panelReady = panel.isVisible() && insideWorkArea && panelCheck.iconReady && panelCheck.open &&
      panelCheck.enabledByDefault && panelCheck.disabledAfterToggle && panelCheck.enabledAfterToggle &&
      panelCheck.actions === 9 && panelCheck.bottom <= panelCheck.height;
    Object.assign(report, { tracking, panelReady, renderers });
    if (!tracking || !panelReady || !renderers.length || !renderers.every(Boolean)) {
      throw new Error('Panel, tracking or overlay assertion failed: ' + JSON.stringify(report));
    }
    phase = 'frame measurements';
    const frameRates = await Promise.all([...overlays.values()].map(win => win.webContents.executeJavaScript(`
      (async () => {
        const context = document.querySelector('canvas').getContext('2d');
        const clear = context.clearRect;
        const backend = document.documentElement.dataset.snowBackend;
        const gpu = backend === 'webgl' && document.querySelector('#snow').getContext('webgl');
        const draw = gpu && gpu.drawArrays;
        let sceneFrames = 0;
        let snowFrames = 0;
        context.clearRect = function (...args) {
          sceneFrames++;
          return clear.apply(this, args);
        };
        if (gpu) gpu.drawArrays = function (...args) {
          snowFrames++;
          return draw.apply(this, args);
        };
        const started = performance.now();
        await new Promise(resolve => setTimeout(resolve, 1200));
        context.clearRect = clear;
        if (gpu) gpu.drawArrays = draw;
        const seconds = (performance.now() - started) / 1000;
        return { backend, snowFps: Math.round((gpu ? snowFrames : sceneFrames) / seconds),
          sceneFps: Math.round(sceneFrames / seconds) };
      })()
    `)));
    console.log('Overlay:', JSON.stringify(frameRates));
    console.log('GPU:', JSON.stringify(app.getGPUFeatureStatus()));
    console.log('Processes:', JSON.stringify(app.getAppMetrics().map(process => ({
      type: process.type, cpu: process.cpu.percentCPUUsage, privateKiB: process.memory.privateBytes,
    }))));
    if (reportPath) await writeFile(reportPath, JSON.stringify({ ok: true, ...report, frameRates }, null, 2));
    app.quit();
  } catch (error) {
    console.error(error);
    if (reportPath) {
      await writeFile(reportPath, JSON.stringify({ ok: false, phase, ...report, error: String(error), stack: error?.stack }, null, 2)).catch(console.error);
    }
    app.exit(2);
  }
}

async function start() {
  app.setAppUserModelId('WinArt');
  await app.whenReady();
  const icon = nativeImage.createFromBuffer(await readFile(join(appPath, 'ui', 'icon.png')));
  if (icon.isEmpty()) throw new Error('WinArt icon could not be decoded.');
  const data = app.getPath('userData');
  await mkdir(data, { recursive: true });
  settingsFile = join(data, 'settings.json');
  let storedSettings;
  try {
    const stored = JSON.parse(await readFile(settingsFile, 'utf8'));
    storedSettings = stored;
    settings = Object.fromEntries(Object.entries(defaults).map(([key, value]) =>
      [key, typeof stored[key] === typeof value ? stored[key] : value]));
    trayHintShown = true; // the "where did it go" hint is only for the very first run
  }
  catch (error) { if (error.code !== 'ENOENT') console.error(error.message); }
  settings.bottomEdgeExcludeApps = normalizeBottomEdgeApps(settings.bottomEdgeExcludeApps);
  settings.panelBounds = sanitizePanelBounds(settings.panelBounds);
  if (!weathers.includes(settings.weather)) settings.weather = defaults.weather;
  sanitizeV11Settings(settings);
  const migration = migratePreferences(settings, storedSettings);
  settings = migration.settings;
  if (process.argv.includes('--smoke-test')) settings = { ...defaults };
  else {
    if (migration.changed) {
      await writeFile(settingsFile + '.tmp', JSON.stringify(settings, null, 2));
      await rename(settingsFile + '.tmp', settingsFile);
    }
    await syncLoginStartup().catch(error => diagnostics.write('error', 'startup', 'startup setup failed', { message: error?.message ?? String(error) }));
  }
  await diagnostics.start({ settings, displays: screen.getAllDisplays().map(display => ({ id: display.id,
    bounds: display.bounds, scale: display.scaleFactor, hz: display.displayFrequency })) });
  const area = screen.getPrimaryDisplay().workArea;
  const initialBounds = clampPanelBounds(settings.panelBounds,
    screen.getAllDisplays().map(display => display.workArea)) ??
    flyoutBounds(area, screen.getPrimaryDisplay().bounds,
      { x: area.x + area.width - 26, y: area.y + area.height + 8 }, expanded);
  panel = new BrowserWindow({
    ...initialBounds,
    show: false, icon, frame: false, transparent: true, skipTaskbar: true,
    // Movable, but native resizing stays off: frameless/transparent native
    // resize borders are flaky on Windows, so the panel UI provides custom
    // edge/corner handles that move the window via IPC (panel:gesture).
    movable: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    title: 'WinArt',
    webPreferences: { preload: join(app.getAppPath(), 'preload.cjs') },
  });
  panel.setAlwaysOnTop(true, 'screen-saver');
  panel.on('close', event => { if (!quitting) { event.preventDefault(); hidePanel(); } });
  panel.on('blur', () => {
    if (!panelPinned && !panelInteracting && !process.argv.includes('--smoke-test')) hidePanel();
  });
  tray = new Tray(icon.resize({ width: 32, height: 32, quality: 'best' }));
  tray.setToolTip('WinArt');
  const rememberTrayClick = () => { lastTrayClick = screen.getCursorScreenPoint(); };
  tray.on('click', () => { rememberTrayClick(); togglePanel(); });
  tray.on('double-click', () => { rememberTrayClick(); showPanel(); });
  tray.on('balloon-click', showPanel);
  trayMenu();
  ipcMain.handle('settings:get', () => ({ ...settings, tracking }));
  ipcMain.on('diag:log', (event, entry) => {
    const overlay = [...overlays].find(([, win]) => win.webContents === event.sender);
    diagnostics.write('info', overlay ? 'overlay:' + overlay[0] : 'panel', entry?.type ?? 'event', entry);
  });
  diagnostics.watch(panel.webContents, 'panel');
  ipcMain.on('snowball:pointer', (event, capture) => {
    const overlay = [...overlays.values()].find(win => win.webContents === event.sender);
    if (overlay) overlay.setIgnoreMouseEvents(!(capture === true && !locked && settings.enabled));
  });
  globalShortcut.register('Alt+Shift+B', () => {
    if (locked || !settings.enabled) return;
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    send(overlays.get(display.id), 'effect:action', 'gather');
  });
  ipcMain.handle('settings:set', (event, patch) => event.sender === panel.webContents ? update(patch) : settings);
  ipcMain.handle('widget:open', (event, open, contentHeight) => {
    if (event.sender === panel.webContents) sizeWidget(open === true, contentHeight);
  });
  ipcMain.on('widget:pin', (event, pinned) => {
    if (event.sender === panel.webContents) panelPinned = pinned === true;
  });
  // Pointer drag/resize gestures from the panel UI. The renderer reports
  // screen points only; all rectangle maths lives here so the persisted
  // bounds always come from the window itself.
  ipcMain.on('panel:gesture', (event, phase, payload) => {
    if (event.sender !== panel.webContents) return;
    if (phase === 'start') {
      if (!['drag', 'resize'].includes(payload?.kind) ||
          !Number.isFinite(payload?.screenX) || !Number.isFinite(payload?.screenY)) return;
      panelInteracting = true;
      panelGesture = { kind: payload.kind, edge: String(payload.edge ?? ''),
        startX: payload.screenX, startY: payload.screenY, startBounds: panel.getBounds() };
      return;
    }
    if (phase === 'key') {
      // Keyboard resize (arrow keys on the corner handle): one step at a
      // time, persisted immediately like a finished pointer gesture.
      const edge = String(payload?.edge ?? 'se');
      const dx = Number.isFinite(payload?.dx) ? payload.dx : 0;
      const dy = Number.isFinite(payload?.dy) ? payload.dy : 0;
      panel.setBounds(resizedPanelBounds(panel.getBounds(), edge, dx, dy));
      rememberPanelBounds();
      return;
    }
    if (!panelGesture) return;
    if (phase === 'move') {
      if (!Number.isFinite(payload?.screenX) || !Number.isFinite(payload?.screenY)) return;
      const dx = payload.screenX - panelGesture.startX;
      const dy = payload.screenY - panelGesture.startY;
      if (panelGesture.kind === 'drag') {
        const { startBounds } = panelGesture;
        // Keep the header reachable: at least 80px of width on some display
        // and the top edge inside the combined display bounds.
        const displays = screen.getAllDisplays().map(display => display.bounds);
        const minX = Math.min(...displays.map(bounds => bounds.x));
        const maxX = Math.max(...displays.map(bounds => bounds.x + bounds.width));
        const minY = Math.min(...displays.map(bounds => bounds.y));
        const maxY = Math.max(...displays.map(bounds => bounds.y + bounds.height));
        panel.setBounds({ ...startBounds,
          x: Math.round(Math.max(minX - startBounds.width + 80,
            Math.min(maxX - 80, startBounds.x + dx))),
          y: Math.round(Math.max(minY, Math.min(maxY - 48, startBounds.y + dy))) });
      } else {
        panel.setBounds(resizedPanelBounds(panelGesture.startBounds, panelGesture.edge, dx, dy));
      }
      return;
    }
    if (phase === 'end') {
      panelGesture = null;
      panelInteracting = false;
      rememberPanelBounds();
    }
  });
  ipcMain.handle('widget:hide', event => {
    if (event.sender === panel.webContents) hidePanel();
  });
  ipcMain.handle('effect:action', (event, action, color) => {
    if (event.sender !== panel.webContents || !settings.enabled || locked) return;
    if (action === 'garland' || action === 'tree') {
      // Decorations are Snow-only: never start a placement (which the
      // overlay would paint) in Rain/Fireflies/Sakura/Starfall.
      if (settings.weather !== 'snow') return;
      const display = screen.getDisplayMatching(panel.getBounds());
      for (const [id, win] of overlays) {
        send(win, 'effect:action', id === display.id ? { placement: action, color } : 'decor-cancel');
      }
    } else if (['clear', 'snowball', 'santa', 'reset', 'decor-reset'].includes(action)) {
      // Rain/fireflies/sakura/starfall have no snow or leaf actions of
      // their own; Autumn allows clearing only. Decorations reset is
      // the one action every mode accepts (it only removes decor).
      if (settings.weather === 'autumn' && !['clear', 'reset', 'decor-reset'].includes(action)) return;
      if (settings.weather !== 'snow' && settings.weather !== 'autumn' && action !== 'decor-reset') return;
      for (const win of overlays.values()) send(win, 'effect:action', action);
    }
  });
  /* ---- v1.1: wallpaper, folder themes, screensaver ---- */
  ipcMain.handle('wallpaper:screen', () => {
    const display = screen.getPrimaryDisplay();
    const scale = Number.isFinite(display.scaleFactor) && display.scaleFactor > 0 ? display.scaleFactor : 1;
    // Primary-display size (physical pixels), with a 1920x1080 floor so
    // the cached PNG always meets the documented minimum even on a
    // smaller panel; Windows Fill crops/centres it as needed.
    return {
      width: Math.min(3840, Math.max(1920, Math.round(display.bounds.width * scale))),
      height: Math.min(2160, Math.max(1080, Math.round(display.bounds.height * scale))),
    };
  });
  ipcMain.handle('wallpaper:apply', async (event, payload) => {
    if (event.sender !== panel.webContents) return { ok: false, reason: 'forbidden' };
    const scene = isValidWallpaperScene(payload?.scene) ? payload.scene : defaults.wallpaperScene;
    const tod = isValidTimeOfDay(payload?.tod) ? payload.tod : timeOfDayForDate();
    const bytes = decodePngDataUrl(payload?.dataUrl);
    if (!bytes) return { ok: false, reason: 'invalid-image' };
    const width = Math.min(7680, Math.max(16, Math.round(+payload?.width) || 1920));
    const height = Math.min(4320, Math.max(16, Math.round(+payload?.height) || 1080));
    const dir = join(app.getPath('userData'), 'wallpapers');
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${scene}-${tod}-${width}x${height}.png`);
    await writeFile(file, bytes);
    if (process.platform !== 'win32') {
      diagnostics.write('info', 'wallpaper', 'cached (not-windows)', { scene, tod, file });
      return { ok: true, applied: false, reason: 'not-windows', path: file, scene, tod };
    }
    const script = join(dir, 'set-wallpaper.ps1');
    await writeFile(script, SET_WALLPAPER_SCRIPT);
    try {
      await runCommand('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, file,
      ]);
      diagnostics.write('info', 'wallpaper', 'applied via SystemParametersInfo', { scene, tod, file });
      return { ok: true, applied: true, path: file, scene, tod };
    } catch (error) {
      diagnostics.write('error', 'wallpaper', 'PowerShell set failed, trying registry', { message: error?.message ?? String(error) });
    }
    try {
      await runCommand('reg.exe', ['add', 'HKCU\\Control Panel\\Desktop', '/v', 'Wallpaper', '/t', 'REG_SZ', '/d', file, '/f']);
      await runCommand('reg.exe', ['add', 'HKCU\\Control Panel\\Desktop', '/v', 'WallpaperStyle', '/t', 'REG_SZ', '/d', '10', '/f']);
      await runCommand('reg.exe', ['add', 'HKCU\\Control Panel\\Desktop', '/v', 'TileWallpaper', '/t', 'REG_SZ', '/d', '0', '/f']);
      // The registry alone doesn't broadcast: retry the checked
      // SystemParametersInfo call so Explorer picks the Fill style up
      // now. Only a confirmed broadcast counts as applied.
      try {
        await runCommand('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, file,
        ]);
        diagnostics.write('info', 'wallpaper', 'applied via registry + SystemParametersInfo broadcast', { scene, tod, file });
        return { ok: true, applied: true, path: file, scene, tod };
      } catch (error) {
        diagnostics.write('warn', 'wallpaper', 'registry set but broadcast unconfirmed', { scene, tod, file, message: error?.message ?? String(error) });
        return { ok: true, applied: false, reason: 'registry-only', path: file, scene, tod };
      }
    } catch (error) {
      diagnostics.write('error', 'wallpaper', 'set failed', { message: error?.message ?? String(error) });
      return { ok: false, applied: false, reason: 'set-failed', path: file, scene, tod };
    }
  });
  ipcMain.handle('folder:choose', async event => {
    if (event.sender !== panel.webContents) return null;
    panelPinned = true; // keep the flyout from blur-hiding behind the dialog
    try {
      const result = await dialog.showOpenDialog(panel, {
        title: 'Choose a folder', properties: ['openDirectory'],
      });
      return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
    } finally {
      panelPinned = false;
    }
  });
  ipcMain.handle('folder:apply', async (event, payload) => {
    if (event.sender !== panel.webContents) return { ok: false, reason: 'forbidden' };
    const folderPath = typeof payload?.folderPath === 'string' ? payload.folderPath : '';
    const themeId = isValidFolderTheme(payload?.themeId) ? payload.themeId : '';
    const png = decodePngDataUrl(payload?.dataUrl);
    if (!folderPath || !isAbsolute(folderPath) || !themeId || !png)
      return { ok: false, reason: 'invalid' };
    if (process.platform !== 'win32') return { ok: false, reason: 'not-windows' };
    const info = await stat(folderPath).catch(() => null);
    if (!info?.isDirectory()) return { ok: false, reason: 'not-a-folder' };
    const iconsDir = join(app.getPath('userData'), 'folder-themes');
    await mkdir(iconsDir, { recursive: true });
    const iconPath = join(iconsDir, `${themeId}.ico`);
    await writeFile(iconPath, Buffer.from(buildIcoBytes(new Uint8Array(png))));
    const iniPath = join(folderPath, 'desktop.ini');
    // Read the existing desktop.ini as RAW bytes first: Explorer files
    // are UTF-16LE with a BOM, and the backup below must preserve those
    // exact bytes. The decoded text is only for inspecting/rewriting
    // lines (applyFolderIconToIni re-emits a UTF-8 BOM file).
    const existingBytes = await readFile(iniPath).catch(() => null);
    const existing = existingBytes ? decodeDesktopIni(existingBytes) : '';
    const isOurs = existing.includes(iconsDir) && /IconResource=/i.test(existing);
    if (existingBytes?.length && !isOurs) {
      // Keep the folder's original desktop.ini once, byte for byte, so
      // nothing is lost. flag:'wx' makes the FIRST backup win: never
      // overwrite an existing backup with a later (already-themed or
      // user-edited) state of the file.
      const hash = createHash('sha256').update(folderPath).digest('hex').slice(0, 16);
      await writeFile(join(iconsDir, `${hash}.desktop.ini.bak`), existingBytes, { flag: 'wx' }).catch(() => {});
    }
    await runCommandIgnore('attrib.exe', ['-s', '-h', iniPath]);
    await writeFile(iniPath, applyFolderIconToIni(existing, iconPath));
    await runCommandIgnore('attrib.exe', ['+s', '+h', iniPath]);
    await runCommandIgnore('attrib.exe', ['+r', folderPath]);
    await refreshExplorerIcons(folderPath);
    diagnostics.write('info', 'folder-theme', 'applied', { themeId, folder: folderPath });
    return { ok: true, iconPath, themeId };
  });
  ipcMain.handle('folder:restore', async (event, payload) => {
    if (event.sender !== panel.webContents) return { ok: false, reason: 'forbidden' };
    const folderPath = typeof payload?.folderPath === 'string' ? payload.folderPath : '';
    if (!folderPath || !isAbsolute(folderPath)) return { ok: false, reason: 'invalid' };
    if (process.platform !== 'win32') return { ok: false, reason: 'not-windows' };
    const info = await stat(folderPath).catch(() => null);
    if (!info?.isDirectory()) return { ok: false, reason: 'not-a-folder' };
    const iniPath = join(folderPath, 'desktop.ini');
    const iconsDir = join(app.getPath('userData'), 'folder-themes');
    const hash = createHash('sha256').update(folderPath).digest('hex').slice(0, 16);
    const backupPath = join(iconsDir, `${hash}.desktop.ini.bak`);
    // The backup taken before we first themed this folder is the
    // folder's own desktop.ini, byte for byte: read it as a buffer and
    // put those exact bytes back. Only when there is no backup do we
    // fall back to stripping our line from the current file.
    const backupBytes = await readFile(backupPath).catch(() => null);
    const existing = backupBytes ? null
      : await readFile(iniPath).then(bytes => decodeDesktopIni(bytes)).catch(() => null);
    if (!backupBytes && existing === null) return { ok: true, restored: false };
    await runCommandIgnore('attrib.exe', ['-s', '-h', iniPath]);
    if (backupBytes) {
      // Verbatim restore: the backup Buffer (UTF-16LE BOM and all) goes
      // back exactly as it was taken — no string round-trip.
      await writeFile(iniPath, backupBytes);
      await runCommandIgnore('attrib.exe', ['+s', '+h', iniPath]);
      // Applying our theme set +r on the folder (Explorer only honours
      // desktop.ini on a read-only folder); restoring the original
      // file must take that attribute back off on this path too.
      await runCommandIgnore('attrib.exe', ['-r', folderPath]);
      await unlink(backupPath).catch(() => {}); // consumed
    } else {
      const cleaned = resolveRestoredIni(null, existing) ?? stripFolderIconFromIni(existing);
      if (!cleaned) {
        await unlink(iniPath).catch(() => {});
        await runCommandIgnore('attrib.exe', ['-r', folderPath]);
      } else {
        await writeFile(iniPath, cleaned);
        await runCommandIgnore('attrib.exe', ['+s', '+h', iniPath]);
      }
    }
    await refreshExplorerIcons(folderPath);
    diagnostics.write('info', 'folder-theme', 'restored', { folder: folderPath, fromBackup: Boolean(backupBytes) });
    return { ok: true, restored: true, fromBackup: Boolean(backupBytes) };
  });
  ipcMain.handle('screensaver:start', event => {
    if (event.sender !== panel.webContents) return { ok: false, reason: 'forbidden' };
    if (screensaverWindow && !screensaverWindow.isDestroyed()) {
      screensaverWindow.focus();
      return { ok: true };
    }
    hidePanel();
    screensaverWindow = new BrowserWindow({
      fullscreen: true, frame: false, movable: false, resizable: false,
      skipTaskbar: true, alwaysOnTop: true, backgroundColor: '#141a17',
      webPreferences: {
        preload: join(app.getAppPath(), 'preload.cjs'), backgroundThrottling: false,
      },
    });
    diagnostics.watch(screensaverWindow.webContents, 'screensaver');
    screensaverWindow.setAlwaysOnTop(true, 'screen-saver');
    screensaverWindow.on('closed', () => { screensaverWindow = null; });
    screensaverWindow.webContents.on('did-finish-load', () => {
      send(screensaverWindow, 'screensaver:config', {
        scene: settings.wallpaperScene,
        tod: settings.wallpaperTod === 'auto' || !isValidTimeOfDay(settings.wallpaperTod)
          ? timeOfDayForDate() : settings.wallpaperTod,
        weather: settings.weather,
      });
    });
    screensaverWindow.loadFile('ui/screensaver.html').catch(error =>
      diagnostics.write('error', 'screensaver', 'load failed', { message: error?.message ?? String(error) }));
    return { ok: true };
  });
  ipcMain.on('screensaver:exit', event => {
    if (screensaverWindow && event.sender === screensaverWindow.webContents)
      screensaverWindow.close();
  });
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, () => {
    refreshOverlays();
    // Re-clamp a user-placed panel onto a surviving display; a panel whose
    // display vanished falls back to the tray flyout instead of vanishing.
    if (panel?.isVisible() && !placeUserPanel()) placeFlyout(panel.getBounds());
  });
  powerMonitor.on('lock-screen', () => { locked = true; syncRuntime(); });
  for (const event of ['suspend', 'resume', 'on-battery', 'on-ac']) {
    powerMonitor.on(event, () => diagnostics.write('info', 'power', event));
  }
  powerMonitor.on('unlock-screen', () => { locked = false; syncRuntime(); });
  syncRuntime();
  // Dynamic wallpaper: tick the panel once a minute; the panel owns the
  // canvas rendering and decides whether the time-of-day variant changed.
  wallpaperTimer = setInterval(() => {
    if (settings.wallpaperAuto) send(panel, 'wallpaper:tick', Date.now());
  }, 60000);
  // Opened by hand: show the flyout once it has its final size. Started with Windows (--quiet): stay in the tray.
  // A smoke test must exercise the same visible flyout as an ordinary manual launch.
  if (process.argv.includes('--smoke-test') || !process.argv.includes('--quiet')) showWhenSized = true;
  await panel.loadFile('ui/index.html');

  if (process.argv.includes('--smoke-test')) setTimeout(smokeTest, 2500);
}

// Keep the original data directory so rebranding does not reset preferences:
// existing installs keep their Wintermas userData folder (settings, logs,
// wallpaper cache) under the WinArt name.
app.setName('WinArt');
// Smoke-test env vars were renamed with the app; the legacy names still
// work so older CI/harness scripts keep driving the smoke test.
const smokeResultPath = () => process.env.WINART_SMOKE_RESULT ?? process.env.WINTERMAS_SMOKE_RESULT;
const smokePreviewPath = () => process.env.WINART_SMOKE_PREVIEW ?? process.env.WINTERMAS_SMOKE_PREVIEW;
const smokeDataPath = () => process.env.WINART_SMOKE_DATA ?? process.env.WINTERMAS_SMOKE_DATA;
if (process.argv.includes('--smoke-test') && smokeDataPath()) {
  app.setPath('userData', smokeDataPath());
} else {
  const legacyData = join(app.getPath('appData'), 'Wintermas');
  mkdirSync(legacyData, { recursive: true });
  app.setPath('userData', legacyData);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (panel) showPanel(); });
  app.on('before-quit', event => {
    globalShortcut.unregisterAll();
    quitting = true;
    clearTimeout(retry);
    clearInterval(wallpaperTimer);
    worker?.stdin.end();
    if (quitSaveFlushed || (!pendingSave && !saveInFlight)) return;
    quitSaveFlushed = true;
    event.preventDefault();
    flushSave().finally(() => app.quit());
  });
  start().catch(error => { console.error(error); app.exit(1); });
}


