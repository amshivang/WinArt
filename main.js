import { mkdirSync } from 'node:fs';
import { app, BrowserWindow, Menu, Tray, nativeImage, screen, ipcMain, powerMonitor, globalShortcut, shell } from 'electron';
import { createDiagnostics } from './diagnostics.js';
import { flyoutBounds, sanitizePanelBounds, clampPanelBounds,
  PANEL_MIN_WIDTH, PANEL_MAX_WIDTH, PANEL_MIN_HEIGHT } from './ui/flyout-bounds.js';
import { spawn } from 'node:child_process';
import { normalizeBottomEdgeApps } from './ui/window-exclusions.js';
import { mkdir, readFile, writeFile, rename, stat, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { migratePreferences, startupShortcutPath, isWintermasExecutable,
  isLegacyWintermasLoginItem } from './ui/startup-config.js';

const defaults = { enabled: true, intensity: 65, wind: 15, snowSpeed: 100, snowDiameter: 5, rainSpeed: 100, rainSize: 2, autumnSpeed: 100, autumnSize: 12, taskbar: true, iconsSnow: true, iconsRain: true, iconsAutumn: true, bottomEdgeExcludeApps: ['SLDWORKS.exe', 'acad.exe'], paused: false, startup: true, weather: 'snow', panelBounds: null, startupPreferenceVersion: 1, cadExclusionsVersion: 1 };
const collapsed = { width: 96, height: 54 };
// Cap for content-following flyout sizing. Snow's collapsed core
// (through the Decorations summary row; its contents open inside the
// disclosure) fits under this cap at the mandated row sizes, and
// Rain/Autumn shrink to their own content below it. A user-placed
// panel keeps its remembered rectangle instead.
const expanded = { width: 342, height: 744 };
const appPath = app.getAppPath();
const native = join(appPath.endsWith('.asar') ? process.resourcesPath : appPath, 'native', 'desktop.exe');

let settings = { ...defaults };
let panel, tray, worker, retry, settingsFile;
let trayHintShown = false;
let quitting = false, locked = false, tracking = false;
let save = Promise.resolve();
let pendingSave = null, saveTimer = null, saveInFlight = false, quitSaveFlushed = false;
const overlays = new Map();
const weathers = ['snow', 'rain', 'autumn'];
let displayCache;
const diagnostics = createDiagnostics(app);
// Chromium may treat a click-through overlay as occluded and pause its frames; keep it rendering.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

function send(win, channel, value) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, value);
}

function trayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open WinArt', click: showPanel },
    { label: settings.enabled ? 'Turn Christmas mode off' : 'Turn Christmas mode on', click: () => {
      update({ enabled: !settings.enabled }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) }));
    } },
    { label: 'Turn ' + (settings.weather === 'rain' ? 'rainfall' :
      settings.weather === 'autumn' ? 'falling leaves' : 'snowfall') +
      (settings.paused ? ' on' : ' off'), enabled: settings.enabled, click: () => {
      update({ paused: !settings.paused }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) }));
    } },
    { label: 'Weather', enabled: settings.enabled, submenu: [
      { label: 'Snow', type: 'radio', checked: settings.weather === 'snow', click: () => update({ weather: 'snow' }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) })) },
      { label: 'Rain', type: 'radio', checked: settings.weather === 'rain', click: () => update({ weather: 'rain' }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) })) },
      { label: 'Autumn', type: 'radio', checked: settings.weather === 'autumn', click: () => update({ weather: 'autumn' }).catch(error => diagnostics.write('error', 'settings', 'update failed', { message: error?.message ?? String(error) })) },
    ] },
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
  // Only Wintermas.lnk is created or removed, never other apps' entries.
  if (process.platform !== 'win32' || !app.isPackaged || process.argv.includes('--smoke-test')) return;
  const shortcut = startupShortcutPath(app.getPath('appData'));
  const found = await stat(shortcut).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  if (found && !isWintermasExecutable(shell.readShortcutLink(shortcut).target)) {
    throw new Error('The Wintermas startup shortcut is not owned by Wintermas; left untouched.');
  }
  if (settings.startup) {
    await mkdir(dirname(shortcut), { recursive: true });
    if (!shell.writeShortcutLink(shortcut, 'create', {
      target: process.execPath, args: '--quiet', cwd: dirname(process.execPath),
      description: 'Launch WinArt at Windows sign-in',
    })) throw new Error('Windows could not create the Winter Desktop Effects startup shortcut.');
    if (!isWintermasExecutable(shell.readShortcutLink(shortcut).target)) {
      throw new Error('Wintermas startup shortcut verification failed.');
    }
  } else if (found) {
    await unlink(shortcut);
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
    snowDiameter: [2, 12], rainSize: [1, 4], autumnSize: [8, 24],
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
  const reportPath = process.env.WINTERMAS_SMOKE_RESULT;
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
    if (process.env.WINTERMAS_SMOKE_PREVIEW) {
      const screenshot = await panel.capturePage();
      if (screenshot.isEmpty()) throw new Error('Flyout screenshot is empty');
      await writeFile(process.env.WINTERMAS_SMOKE_PREVIEW, screenshot.toPNG());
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
  app.setAppUserModelId('Wintermas');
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
      const display = screen.getDisplayMatching(panel.getBounds());
      for (const [id, win] of overlays) {
        send(win, 'effect:action', id === display.id ? { placement: action, color } : 'decor-cancel');
      }
    } else if (['clear', 'snowball', 'santa', 'reset', 'decor-reset'].includes(action)) {
      if (settings.weather === 'rain' && action !== 'decor-reset') return;
      if (settings.weather === 'autumn' && !['clear', 'reset', 'decor-reset'].includes(action)) return;
      for (const win of overlays.values()) send(win, 'effect:action', action);
    }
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
  // Opened by hand: show the flyout once it has its final size. Started with Windows (--quiet): stay in the tray.
  // A smoke test must exercise the same visible flyout as an ordinary manual launch.
  if (process.argv.includes('--smoke-test') || !process.argv.includes('--quiet')) showWhenSized = true;
  await panel.loadFile('ui/index.html');

  if (process.argv.includes('--smoke-test')) setTimeout(smokeTest, 2500);
}

// Keep the original data directory and app identity so rebranding does not reset preferences.
app.setName('Winter Desktop Effects');
if (process.argv.includes('--smoke-test') && process.env.WINTERMAS_SMOKE_DATA) {
  app.setPath('userData', process.env.WINTERMAS_SMOKE_DATA);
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
    worker?.stdin.end();
    if (quitSaveFlushed || (!pendingSave && !saveInFlight)) return;
    quitSaveFlushed = true;
    event.preventDefault();
    flushSave().finally(() => app.quit());
  });
  start().catch(error => { console.error(error); app.exit(1); });
}


