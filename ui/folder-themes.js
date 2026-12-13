// Original procedural folder icons. Each theme is drawn with canvas
// shapes (a folder with a small motif) and exported as PNG; the main
// process wraps that PNG in an ICO container (Vista-era PNG icons) and
// points a folder's desktop.ini at it. Pure helpers (ICO bytes,
// desktop.ini rewriting) are exported for unit tests and for main.js.

export const FOLDER_THEMES = [
  {
    id: 'pine', name: 'Pine',
    back: '#31473a', front: '#4a6a55', tab: '#3c5a47', motif: '#dfe8d8', motifDark: '#24382c',
  },
  {
    id: 'brass', name: 'Brass',
    back: '#7a5c22', front: '#b08a35', tab: '#96702a', motif: '#2e2410', motifDark: '#6d521f',
  },
  {
    id: 'snow', name: 'Snow',
    back: '#8fa3ad', front: '#ccd8de', tab: '#b3c3cc', motif: '#41505c', motifDark: '#93a8b3',
  },
  {
    id: 'autumn', name: 'Autumn',
    back: '#7c4a32', front: '#b5714a', tab: '#9a5f3e', motif: '#f0dcc2', motifDark: '#6e3f2a',
  },
  {
    id: 'dawn', name: 'Dawn',
    back: '#8a5a48', front: '#c98a68', tab: '#b07552', motif: '#fff0d0', motifDark: '#7c4a34',
  },
  {
    id: 'lake', name: 'Lake',
    back: '#33505c', front: '#5a7f8c', tab: '#476a78', motif: '#e8f0ee', motifDark: '#2c4652',
  },
];

export function getFolderTheme(id) {
  return FOLDER_THEMES.find(theme => theme.id === id) ?? null;
}

export function isValidFolderTheme(id) {
  return getFolderTheme(id) !== null;
}

// Wrap PNG bytes in a single-image ICO (256x256 entry). Works on any
// Uint8Array source; the main process writes the result to disk.
export function buildIcoBytes(pngBytes) {
  if (!(pngBytes instanceof Uint8Array) || pngBytes.length === 0)
    throw new TypeError('buildIcoBytes expects non-empty PNG bytes');
  const out = new Uint8Array(22 + pngBytes.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type: icon
  view.setUint16(4, 1, true); // one image
  out[6] = 0; // width 256
  out[7] = 0; // height 256
  out[8] = 0; // palette colours
  out[9] = 0; // reserved
  view.setUint16(10, 1, true); // colour planes
  view.setUint16(12, 32, true); // bits per pixel
  view.setUint32(14, pngBytes.length, true);
  view.setUint32(18, 22, true); // offset of the PNG data
  out.set(pngBytes, 22);
  return out;
}

const ICON_RESOURCE_LINE = /^\s*IconResource\s*=/i;
const SHELL_SECTION_LINE = /^\s*\[\.ShellClassInfo\]\s*$/i;

// Explorer reads desktop.ini reliably as UTF-16LE-with-BOM or UTF-8
// with a BOM (U+FEFF); a bare UTF-8 file is misread for non-ASCII names.
// Every file we write carries the BOM, and an incoming BOM is stripped
// before line processing so it never lands mid-file or doubled.
const UTF8_BOM = '\ufeff';

// Decode raw desktop.ini bytes to text for line processing. Explorer
// writes desktop.ini as UTF-16LE with a BOM (FF FE); decoding those
// bytes as UTF-8 (the old restore/apply path) mangled every other
// byte into NULs and corrupted both the backup and any re-write.
// Handle UTF-16LE+BOM, UTF-8+BOM, BOM-less UTF-16LE (the tell-tale
// NUL in every second byte of an ASCII ini line), and plain UTF-8.
// Strings pass through unchanged. The BACKUP itself is always moved
// as raw bytes by the caller — this is only for inspecting/rewriting
// text lines (apply/strip), never for the verbatim restore write.
export function decodeDesktopIni(content) {
  if (typeof content === 'string') return content;
  if (!(content instanceof Uint8Array) || !content.length) return '';
  try {
    if (content[0] === 0xff && content[1] === 0xfe)
      return new TextDecoder('utf-16le').decode(content);
    if (content[0] === 0xef && content[1] === 0xbb && content[2] === 0xbf)
      return new TextDecoder('utf-8').decode(content);
    if (content.length >= 4 && content[0] !== 0 && content[1] === 0 && content[3] === 0)
      return new TextDecoder('utf-16le').decode(content);
  } catch { /* fall through to the UTF-8 decode below */ }
  return new TextDecoder('utf-8').decode(content);
}

function iniLines(content) {
  if (typeof content !== 'string') return [];
  const text = content.startsWith(UTF8_BOM) ? content.slice(1) : content;
  return text.split(/\r\n|\r|\n/);
}

// Remove our IconResource line. Returns '' when nothing else of substance
// remains (so the caller can delete desktop.ini), else the cleaned text
// with a UTF-8 BOM.
export function stripFolderIconFromIni(content) {
  const kept = iniLines(content).filter(line => !ICON_RESOURCE_LINE.test(line));
  const significant = kept.filter(line => line.trim() && !SHELL_SECTION_LINE.test(line));
  if (!significant.length) return '';
  return UTF8_BOM + kept.join('\r\n').replace(/\r\n+$/, '') + '\r\n';
}

// desktop.ini content with IconResource pointing at iconPath, preserving
// any other lines the folder already had. Written with a UTF-8 BOM.
export function applyFolderIconToIni(content, iconPath) {
  const kept = iniLines(content).filter(line => !ICON_RESOURCE_LINE.test(line));
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  const iconLine = `IconResource=${iconPath},0`;
  const sectionIndex = kept.findIndex(line => SHELL_SECTION_LINE.test(line));
  if (sectionIndex === -1) kept.unshift('[.ShellClassInfo]', iconLine);
  else kept.splice(sectionIndex + 1, 0, iconLine);
  return UTF8_BOM + kept.join('\r\n') + '\r\n';
}

// What restore should put back in desktop.ini. A backup made before we
// first themed the folder wins verbatim — it is the folder's own file,
// exactly as it was. Without a backup, strip our line from the current
// file. Returns null when nothing should remain (delete the file).
// Byte inputs are decoded with decodeDesktopIni (UTF-16LE-aware) for
// this string-level helper; the main process writes raw backup bytes
// itself on the backup path, so the restored file is byte-for-byte.
export function resolveRestoredIni(backupContent, currentContent) {
  const backup = backupContent instanceof Uint8Array
    ? decodeDesktopIni(backupContent) : backupContent;
  if (typeof backup === 'string' && backup.length) return backup;
  const current = currentContent instanceof Uint8Array
    ? decodeDesktopIni(currentContent) : currentContent;
  const cleaned = stripFolderIconFromIni(current);
  return cleaned || null;
}

function drawMotif(ctx, cx, cy, s, theme) {
  ctx.save();
  ctx.translate(cx, cy);
  if (theme.id === 'pine') {
    ctx.fillStyle = theme.motif;
    for (let tier = 0; tier < 3; tier++) {
      const y = s * .28 - tier * s * .22;
      const wdt = s * .62 * (1 - tier * .2);
      ctx.beginPath();
      ctx.moveTo(-wdt / 2, y);
      ctx.lineTo(0, y - s * .3);
      ctx.lineTo(wdt / 2, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = theme.motifDark;
    ctx.fillRect(-s * .05, s * .26, s * .1, s * .2);
  } else if (theme.id === 'snow') {
    ctx.strokeStyle = theme.motif;
    ctx.lineWidth = Math.max(1.5, s * .07);
    ctx.lineCap = 'round';
    for (let arm = 0; arm < 6; arm++) {
      const angle = (arm * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * s * .42, Math.sin(angle) * s * .42);
      ctx.stroke();
      for (const side of [-1, 1]) {
        const branchAngle = angle + side * 0.85;
        const bx = Math.cos(angle) * s * .26;
        const by = Math.sin(angle) * s * .26;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(branchAngle) * s * .16, by + Math.sin(branchAngle) * s * .16);
        ctx.stroke();
      }
    }
  } else if (theme.id === 'brass') {
    ctx.fillStyle = theme.motif;
    ctx.beginPath();
    ctx.moveTo(0, -s * .42);
    ctx.lineTo(s * .3, 0);
    ctx.lineTo(0, s * .42);
    ctx.lineTo(-s * .3, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = theme.front;
    ctx.beginPath();
    ctx.moveTo(0, -s * .22);
    ctx.lineTo(s * .15, 0);
    ctx.lineTo(0, s * .22);
    ctx.lineTo(-s * .15, 0);
    ctx.closePath();
    ctx.fill();
  } else if (theme.id === 'dawn') {
    // Rising sun: a half-disc over a horizon line, rays above.
    ctx.fillStyle = theme.motif;
    ctx.beginPath();
    ctx.arc(0, s * .18, s * .30, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = theme.motif;
    ctx.lineWidth = Math.max(1.5, s * .06);
    ctx.lineCap = 'round';
    for (const angle of [-2.5, -1.85, -1.2, -0.6]) {
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * s * .38, s * .18 + Math.sin(angle) * s * .38);
      ctx.lineTo(Math.cos(angle) * s * .48, s * .18 + Math.sin(angle) * s * .48);
      ctx.stroke();
    }
    ctx.strokeStyle = theme.motifDark;
    ctx.beginPath();
    ctx.moveTo(-s * .48, s * .20);
    ctx.lineTo(s * .48, s * .20);
    ctx.stroke();
  } else if (theme.id === 'lake') {
    // Crescent moon over two wave lines.
    ctx.fillStyle = theme.motif;
    ctx.beginPath();
    ctx.arc(0, -s * .08, s * .34, Math.PI * .32, Math.PI * 1.68);
    ctx.arc(s * .14, -s * .08, s * .27, Math.PI * 1.62, Math.PI * .38, true);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = theme.motif;
    ctx.lineWidth = Math.max(1.5, s * .06);
    ctx.lineCap = 'round';
    for (const [wy, phase] of [[s * .30, 0], [s * .44, 1.6]]) {
      ctx.beginPath();
      for (let step = 0; step <= 4; step++) {
        const wx = -s * .42 + (s * .84 * step) / 4;
        const yy = wy + Math.sin(phase + step * 1.7) * s * .045;
        if (step === 0) ctx.moveTo(wx, yy); else ctx.lineTo(wx, yy);
      }
      ctx.stroke();
    }
  } else {
    // Autumn leaf: a rotated ellipse with a stem and centre vein.
    ctx.rotate(-0.6);
    ctx.fillStyle = theme.motif;
    ctx.beginPath();
    ctx.ellipse(0, 0, s * .22, s * .4, 0, 0, 6.2832);
    ctx.fill();
    ctx.strokeStyle = theme.motifDark;
    ctx.lineWidth = Math.max(1.5, s * .06);
    ctx.beginPath();
    ctx.moveTo(0, s * .42);
    ctx.lineTo(0, -s * .36);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-s * .11, s * .05);
    ctx.lineTo(s * .11, s * .05);
    ctx.moveTo(-s * .1, -s * .12);
    ctx.lineTo(s * .1, -s * .12);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawFolderIcon(ctx, size, themeId) {
  if (!ctx || !(size > 0)) return;
  const theme = getFolderTheme(themeId) ?? FOLDER_THEMES[0];
  const w = size;
  const roundRect = (x, y, rw, rh, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + rw - r, y);
    ctx.quadraticCurveTo(x + rw, y, x + rw, y + r);
    ctx.lineTo(x + rw, y + rh - r);
    ctx.quadraticCurveTo(x + rw, y + rh, x + rw - r, y + rh);
    ctx.lineTo(x + r, y + rh);
    ctx.quadraticCurveTo(x, y + rh, x, y + rh - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };
  // Back plate with tab.
  ctx.fillStyle = theme.back;
  roundRect(w * .07, w * .24, w * .40, w * .16, w * .04);
  ctx.fill();
  roundRect(w * .07, w * .30, w * .86, w * .56, w * .05);
  ctx.fill();
  // Front pocket, slightly skewed like a real folder cover.
  ctx.fillStyle = theme.front;
  ctx.beginPath();
  ctx.moveTo(w * .04, w * .42);
  ctx.lineTo(w * .96, w * .42);
  ctx.lineTo(w * .90, w * .88);
  ctx.lineTo(w * .10, w * .88);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(20, 24, 20, .35)';
  ctx.lineWidth = Math.max(1, w * .012);
  ctx.stroke();
  drawMotif(ctx, w * .5, w * .64, w * .42, theme);
}

export function renderFolderIconCanvas(themeId, size = 256) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawFolderIcon(ctx, size, themeId);
  return canvas;
}

// --- Panel wiring ---------------------------------------------------------
// deps: { api, update, report, pinWidget }

export function initFolderThemesPanel({ api, update, report, pinWidget } = {}) {
  const group = document.getElementById('folder-themes');
  const chooseButton = document.getElementById('folder-choose');
  const applyButton = document.getElementById('folder-apply');
  const restoreButton = document.getElementById('folder-restore');
  const folderLabel = document.getElementById('folder-path');
  const status = document.getElementById('folder-status');
  if (!group || !chooseButton || !applyButton || !restoreButton) {
    return { sync() {} };
  }
  let selectedFolder = '';
  let userChosenFolder = '';

  const setStatus = text => { if (status) status.textContent = text; };
  const baseName = path => String(path).split(/[\\/]/).filter(Boolean).pop() ?? String(path);
  const checkedTheme = () =>
    group.querySelector('input[name="folder-theme"]:checked')?.value;

  function showFolder() {
    if (!folderLabel) return;
    folderLabel.textContent = selectedFolder ? baseName(selectedFolder) : 'No folder chosen';
    folderLabel.title = selectedFolder;
  }

  function renderThumbs() {
    for (const canvas of group.querySelectorAll('canvas[data-folder-thumb]')) {
      const ctx = canvas.getContext?.('2d');
      if (ctx) drawFolderIcon(ctx, canvas.width, canvas.dataset.folderThumb);
    }
  }

  function sync(settings) {
    if (!settings || typeof settings !== 'object') return;
    if (isValidFolderTheme(settings.folderThemeId)) {
      const radio = group.querySelector(`input[name="folder-theme"][value="${settings.folderThemeId}"]`);
      if (radio) radio.checked = true;
    }
    if (!userChosenFolder && typeof settings.folderThemeFolder === 'string' && settings.folderThemeFolder) {
      selectedFolder = settings.folderThemeFolder;
      showFolder();
    }
  }

  chooseButton.addEventListener('click', async () => {
    // The dialog takes focus from the flyout; pin it open meanwhile.
    try { await pinWidget?.(true); } catch { /* ignore */ }
    try {
      const folder = await api?.chooseFolder?.();
      if (folder) {
        selectedFolder = folder;
        userChosenFolder = folder;
        showFolder();
        setStatus(`Folder chosen: ${baseName(folder)}.`);
        await update?.({ folderThemeFolder: folder });
      }
    } catch (error) {
      report?.(error);
      setStatus('Folder picker could not be opened. Try again.');
    } finally {
      try { await pinWidget?.(false); } catch { /* ignore */ }
    }
  });

  applyButton.addEventListener('click', async () => {
    const themeId = isValidFolderTheme(checkedTheme()) ? checkedTheme() : FOLDER_THEMES[0].id;
    if (!selectedFolder) {
      setStatus('Choose a folder first.');
      chooseButton.focus?.();
      return;
    }
    const canvas = renderFolderIconCanvas(themeId, 256);
    if (!canvas || !api?.applyFolderTheme) {
      setStatus('Folder icons are not available here.');
      return;
    }
    try {
      const result = await api.applyFolderTheme({
        folderPath: selectedFolder, themeId, dataUrl: canvas.toDataURL('image/png'),
      });
      if (result?.ok) {
        setStatus(`Folder icon applied to ${baseName(selectedFolder)}.`);
        await update?.({ folderThemeId: themeId, folderThemeFolder: selectedFolder });
      } else if (result?.reason === 'not-windows') {
        setStatus('Folder icons can only be applied on Windows.');
      } else {
        setStatus('Folder icon could not be applied. Try again.');
      }
    } catch (error) {
      report?.(error);
      setStatus('Folder icon could not be applied. Try again.');
    }
  });

  restoreButton.addEventListener('click', async () => {
    if (!selectedFolder) {
      setStatus('Choose the folder first, then restore its icon.');
      return;
    }
    try {
      const result = await api?.restoreFolderTheme?.({ folderPath: selectedFolder });
      if (result?.ok) {
        setStatus(`Restored the standard icon for ${baseName(selectedFolder)}.`);
        await update?.({ folderThemeId: '' });
      } else if (result?.reason === 'not-windows') {
        setStatus('Folder icons can only be restored on Windows.');
      } else {
        setStatus('Folder icon could not be restored. Try again.');
      }
    } catch (error) {
      report?.(error);
      setStatus('Folder icon could not be restored. Try again.');
    }
  });

  renderThumbs();
  showFolder();
  return { sync };
}
