import { join, win32 } from 'node:path';
import { normalizeBottomEdgeApps } from './window-exclusions.js';

// Keep new defaults separate from earlier releases that saved startup:false
// without recording whether the user had actually chosen to disable startup.
const STARTUP_PREFERENCE_VERSION = 1;
const CAD_EXCLUSIONS_VERSION = 1;

export function migratePreferences(settings, stored = null) {
  const next = { ...settings };
  if (!stored || typeof stored !== 'object') return { settings: next, changed: false };
  let changed = false;
  if (stored.startupPreferenceVersion !== STARTUP_PREFERENCE_VERSION) {
    next.startup = true;
    next.startupPreferenceVersion = STARTUP_PREFERENCE_VERSION;
    changed = true;
  }
  if (stored.cadExclusionsVersion !== CAD_EXCLUSIONS_VERSION) {
    next.bottomEdgeExcludeApps = normalizeBottomEdgeApps([
      ...(next.bottomEdgeExcludeApps ?? []), 'acad.exe',
    ]);
    next.cadExclusionsVersion = CAD_EXCLUSIONS_VERSION;
    changed = true;
  }
  return { settings: next, changed };
}

export function startupShortcutPath(appData) {
  return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'WinArt.lnk');
}

// Pre-rename shortcut name. syncLoginStartup removes it only when it points
// at this app's executable, so an unrelated shortcut is never touched.
export function legacyStartupShortcutPath(appData) {
  return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Wintermas.lnk');
}

export function isWinArtExecutable(target) {
  if (typeof target !== 'string') return false;
  const base = win32.basename(target).toLowerCase();
  // Both names count as owned: WinArt.exe is current, Wintermas.exe is the
  // pre-rename executable this shortcut may still legitimately point at.
  return base === 'winart.exe' || base === 'wintermas.exe';
}

// Backwards-compatible alias for the pre-rename name.
export const isWintermasExecutable = isWinArtExecutable;

export function isLegacyWintermasLoginItem(item) {
  const name = item?.name?.toLowerCase();
  return (name === 'wintermas' || name === 'winart') &&
    item.scope === 'user' && isWinArtExecutable(item.path);
}
