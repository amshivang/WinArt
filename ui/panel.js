const id = name => document.getElementById(name);
const toggle = id('toggle');
const menu = id('menu');
const widget = document.querySelector('.widget');
const title = document.querySelector('.title');
const swatch = document.querySelector('.swatch');
const decor = document.querySelector('.decor');
const hint = document.querySelector('.hint');
const taskbarLabel = document.querySelector('#taskbar-option > span');
const weatherInputs = document.querySelectorAll('input[name=weather]');
const controls = {
  enabled: id('enabled'),
  startup: id('startup'),
  options: id('options'),
  snow: id('snow'),
  taskbar: id('taskbar'),
  'icon-weather': id('icon-weather'),
  'bottom-edge-exclude-apps': id('bottom-edge-exclude-apps'),
  'snow-diameter': id('snow-diameter'),
  'snow-diameter-value': id('snow-diameter-value'),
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
  'hide-widget': id('hide-widget'),
  message: id('message'),
};
const checkedWeather = () => [...weatherInputs].find(input => input.checked)?.value;
const weatherList = [...weatherInputs];
function syncWeatherTabindex() {
  const active = weatherList.find(input => input.checked) ?? weatherList[0];
  for (const input of weatherList) input.tabIndex = input === active ? 0 : -1;
}
syncWeatherTabindex();
if (!swatch || !decor || !hint || !taskbarLabel)
  report(new Error('Panel decoration elements are missing.'));
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let transitioning = false;

function paint(key) {
  const el = controls[key];
  if (!el) return;
  const min = +el.min, max = +el.max, value = +el.value;
  // Guard the fill against non-finite / out-of-range programmatic values:
  // a missing settings key must not write calc(NaN%) and wipe the track.
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;
  const pct = Math.min(100, Math.max(0,
    ((Number.isFinite(value) ? value : min) - min) / (max - min) * 100));
  const pos = p => `calc(${p}% + ${(.5 - p / 100) * 14}px)`;
  const mid = min < 0 && max > 0 ? (-min / (max - min)) * 100 : 0;
  el.style.setProperty('--a', mid === 0 ? '0%' : pos(Math.min(mid, pct)));
  el.style.setProperty('--b', pos(Math.max(mid, pct)));
}
function syncSwatch() {
  if (!swatch) return;
  const value = controls.lights.value;
  if (value.startsWith('#')) { swatch.dataset.palette = 'custom'; swatch.style.setProperty('--custom', value); }
  else swatch.dataset.palette = value;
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
    widget.animate(frames({ clipPath: `inset(0 ${inset}px ${bottom}px round 12px)` },
      { clipPath: 'inset(0 round 12px)' }), options), // --radius-panel token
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
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close settings' : 'Open settings');
    if (open) {
      menu.inert = false;
      const resize = wintermas.widget(true, menu.offsetTop + menu.scrollHeight + 6);
      await Promise.all([resize, animateMenu(true, collapsed)]);
    } else await wintermas.widget(false);
  } catch (error) { report(error); }
  finally { transitioning = false; }
}
function report(error) {
  console.error(error);
  if (controls.message) controls.message.textContent = 'Something went wrong. Try again.';
}
function applySettings(settings) {
  const weather = ['snow', 'rain', 'autumn'].includes(settings.weather)
    ? settings.weather : 'snow';
  const iconKey = weather === 'rain' ? 'iconsRain' :
    weather === 'autumn' ? 'iconsAutumn' : 'iconsSnow';
  const speed = weather === 'rain' ? settings.rainSpeed :
    weather === 'autumn' ? settings.autumnSpeed : settings.snowSpeed;
  document.body.classList.toggle('enabled', settings.enabled);
  document.body.classList.toggle('theme-rain', weather === 'rain');
  document.body.classList.toggle('theme-autumn', weather === 'autumn');
  controls.enabled.checked = settings.enabled;
  controls.startup.checked = settings.startup === true;
  controls.options.disabled = !settings.enabled;
  controls.snow.checked = !settings.paused;
  controls.taskbar.checked = settings.taskbar;
  controls['icon-weather'].checked = settings[iconKey] === true;
  if (document.activeElement !== controls['bottom-edge-exclude-apps'])
    controls['bottom-edge-exclude-apps'].value = (settings.bottomEdgeExcludeApps ?? []).join('\n');
  controls['snow-diameter'].value = Number.isFinite(+settings.snowDiameter) ? settings.snowDiameter : 5;
  controls['snow-diameter-value'].textContent = controls['snow-diameter'].value + ' px';
  paint('snow-diameter');
  for (const key of ['intensity', 'wind']) {
    // Fall back to the main-process defaults (65 / 15) on a missing key so the
    // output never renders "undefined %" and paint() always sees a number.
    const value = Number.isFinite(+settings[key]) ? +settings[key] : (key === 'intensity' ? 65 : 15);
    controls[key].value = value;
    controls[key + '-value'].textContent = controls[key].value + ' %';
    paint(key);
  }
  const speedValue = Number.isFinite(+speed) ? +speed : 100;
  controls.speed.value = speedValue;
  controls['speed-value'].textContent = controls.speed.value + ' %';
  paint('speed');
  for (const input of weatherInputs)
    input.checked = input.value === weather;
  syncWeatherTabindex();
  controls['fall-label'].textContent = weather === 'rain' ? 'Rainfall' :
    weather === 'autumn' ? 'Falling leaves' : 'Snowfall';
  controls['speed-label'].textContent = weather === 'rain' ? 'Rain speed' :
    weather === 'autumn' ? 'Leaf speed' : 'Snow speed';
  controls['snow-actions'].hidden = weather !== 'snow';
  controls['autumn-actions'].hidden = weather !== 'autumn';
  if (decor) decor.hidden = weather === 'autumn';
  controls['taskbar-option'].hidden = weather === 'rain';
  controls['snow-diameter-option'].hidden = weather !== 'snow';
  controls['icon-weather-label'].textContent = weather === 'rain' ?
    'Rain on desktop icons' : weather === 'autumn' ?
    'Leaves on desktop icons' : 'Snow on desktop icons';
  if (taskbarLabel) taskbarLabel.textContent =
    weather === 'autumn' ? 'Leaves on the taskbar' : 'Snow on the taskbar';
  if (hint) {
    hint.textContent = weather === 'autumn'
      ? 'Move the pointer through leaves to swirl them. Swipe over a pile to toss it up.'
      : 'Click and drag across a snowbank to roll a snowball.';
    hint.hidden = weather === 'rain';
  }
  // Re-derive the palette swatch from the (possibly custom) select value so a
  // programmatic reload can never leave it stale against #lights.
  syncSwatch();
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
const update = patch => callIpc(() => wintermas.update(patch), resyncSettings);
// pinWidget is fire-and-forget: the preload uses send() and returns undefined, so guard the call itself.
const pinWidget = pinned => Promise.resolve().then(() => wintermas.pinWidget?.(pinned)).catch(() => {});
async function hideFlyout() {
  if (transitioning) return;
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
controls['hide-widget'].addEventListener('click', () => { void hideFlyout(); });
toggle.addEventListener('click', () => {
  if (menu.hidden) void setOpen(true);
  else void hideFlyout();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (menu.hidden || transitioning) return;
    event.preventDefault();
    toggle.focus({ preventScroll: true });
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
controls.snow.addEventListener('change', () => update({ paused: !controls.snow.checked }));
controls.taskbar.addEventListener('change', () => update({ taskbar: controls.taskbar.checked }));
controls['bottom-edge-exclude-apps'].addEventListener('change', () => {
  update({ bottomEdgeExcludeApps: controls['bottom-edge-exclude-apps'].value
    .split(/[\\r\\n,;]+/).map(name => name.trim()).filter(Boolean) });
});
controls['bottom-app-controls'].addEventListener('toggle', () => {
  if (!menu.hidden) callIpc(() => wintermas.widget(true, menu.offsetTop + menu.scrollHeight + 6));
});
controls['icon-weather'].addEventListener('change', () => {
  const weather = checkedWeather() ?? 'snow';
  const key = weather === 'rain' ? 'iconsRain' :
    weather === 'autumn' ? 'iconsAutumn' : 'iconsSnow';
  update({ [key]: controls['icon-weather'].checked });
});
for (const key of ['intensity', 'wind']) {
  controls[key].addEventListener('input', () => { controls[key + '-value'].textContent = controls[key].value + ' %'; paint(key); });
  controls[key].addEventListener('change', () => update({ [key]: Number(controls[key].value) }));
}
controls['snow-diameter'].addEventListener('input', () => {
  controls['snow-diameter-value'].textContent = controls['snow-diameter'].value + ' px';
  paint('snow-diameter');
});
controls['snow-diameter'].addEventListener('change', () =>
  update({ snowDiameter: Number(controls['snow-diameter'].value) }));
controls.speed.addEventListener('input', () => {
  controls['speed-value'].textContent = controls.speed.value + ' %';
  paint('speed');
});
controls.speed.addEventListener('change', () => {
  const weather = checkedWeather();
  update({ [weather === 'rain' ? 'rainSpeed' : weather === 'autumn' ?
    'autumnSpeed' : 'snowSpeed']: Number(controls.speed.value) });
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
callIpc(() => wintermas.onSettings(applySettings));
callIpc(() => wintermas.settings().then(applySettings));
for (const input of weatherInputs) {
  input.addEventListener('change', () => { if (input.checked) update({ weather: input.value }); });
}

/* ---- v0.2: flyout above the tray icon (always expanded, closes when it loses focus) ---- */
document.body.classList.add('flyout');
// The color dialog takes focus from the flyout; keep it open until the dialog is closed.
controls['light-color'].addEventListener('click', () => { void pinWidget(true); });
addEventListener('focus', () => { void pinWidget(false); });
setOpen(true);
