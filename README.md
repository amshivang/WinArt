# WinArt

Interactive seasonal desktop effects for Windows. **Snow** falls and piles up on your windows, **rain** streaks down the screen, and **autumn leaves** drift and settle — all with real accumulation physics. **Fireflies** drift and pulse, **sakura petals** flutter down, and **starfall** fills the sky with twinkling stars and shooting stars. Snow, rain, and leaves collect on window tops, the taskbar, and desktop icons, and spill when you drag windows around. A small tray flyout controls everything. The panel uses one dark pine-graphite material in every mode: dark-only by design, it does not follow the Windows light theme.

## Download

Grab the latest installer from [Releases](https://github.com/amshivang/WinArt/releases) — **`WinArt.exe`**, Windows 10/11 x64.

The installer is not code-signed, so Windows SmartScreen may show a warning on first run. Click **More info → Run anyway**.

## Screenshots

Real screenshots of the current app — Snow, Rain, and Autumn themes:

| Snow | Rain | Autumn |
| --- | --- | --- |
| ![Snow theme](docs/panel-snow.png) | ![Rain theme](docs/panel-rain.png) | ![Autumn theme](docs/panel-autumn.png) |

The v1.1 sections — desktop styles, wallpaper gallery with live previews, folder icons, and ambient sound — in `docs/panel-wallpapers.png` (rendered from the real panel in a headless browser with a mocked bridge; the scene thumbnails are the actual procedural drawings): ![Wallpaper and style sections](docs/panel-wallpapers.png)

## Features

- **Snow mode** — snowfall with accumulation on windows, taskbar, and desktop icons; adjustable intensity, flake size, fall speed, and wind
- **Rain mode** — rainfall with splash and runoff behaviour, same fine controls, including drop size
- **Autumn mode** — falling leaves that settle and pile up like the snow, with leaf size control
- **Fireflies mode** — drifting glowing motes that wander the desktop with a gentle pulse, with glow size control
- **Sakura mode** — cherry petals with flutter and sway, with petal size control
- **Starfall mode** — a twinkling star field with shooting stars streaking across, with star size control
- **One panel for all weathers** — the same layout, colours, and controls (intensity, size, speed, wind) in all six modes (Snow, Rain, Autumn, Fireflies, Sakura, Starfall); only labels, values and each mode's own actions change. A single **Reset settings** row restores the shared defaults and the current mode's speed and size
- **Movable, resizable panel** — drag the panel by its header or resize it from any edge or corner; its position and size are remembered across hide/show and restarts, and restored onto a connected display
- **Real physics** — effects settle on surfaces and spill when windows move; fullscreen apps release the overlay automatically
- **Fullscreen aware** — when an app covers the full display including the taskbar, every weather mode stops at the bottom edge and stays hidden there until the app leaves fullscreen; maximized windows with a visible taskbar keep their accumulation
- **Christmas decorations** — string lights with a colour picker, garland, tree, Santa visit, and throwable snowballs
- **Wallpapers** — four original seasonal scenes drawn procedurally in code (Snowy village, Pine forest, Frozen lake, Autumn hills), each with dawn, morning, midday, sunset, and night variants. The gallery renders live previews; **Apply wallpaper** renders the scene at your screen size, caches the PNG, and sets it as your Windows desktop wallpaper. With **Change with time of day** on, the variant follows your local time automatically (checked every minute)
- **Desktop styles** — one-click presets (Quiet snow night, Pine dawn, Frozen lake midday, Rainy pines, Autumn hills sunset, Firefly clearing, Sakura breeze, Starfall night) that combine a wallpaper scene and time of day with a weather mode, intensity, wind, speed, size, and ambient sound
- **Folder icons** — apply an original generated folder icon (Pine, Brass, Snow, Autumn, Dawn, or Lake) to a folder of your choice, or restore its standard icon; applies through `desktop.ini` and keeps a byte-for-byte backup of any existing `desktop.ini`
- **Screensaver** — a full-screen seasonal scene with the active weather (snow, rain, leaves, fireflies, sakura petals, or stars) and a clock, launched from the panel (it runs inside the app rather than registering as a Windows `.scr`); move the mouse or press any key to exit
- **Ambient sound** — wind and rain ambience synthesized live with WebAudio — no audio files
- **Native-feeling tray flyout** — calm Windows 11 styling, keyboard navigation, reduced-motion support, WCAG AA contrast
- **Lightweight** — Electron with zero runtime dependencies, vsync-paced rendering, low CPU use
- **Per-app exclusions** — keep effects off specific apps
- **Start with Windows** option and a clean uninstall

## Build from source

Requires Node.js 22+ on Windows (the native helper compiles with the .NET Framework C# compiler).

```sh
npm ci
npm start        # run in development
npm run build    # build dist/setup/WinArt.exe
```

The GitHub Actions workflow in `.github/workflows/build.yml` builds the installer on a Windows runner, smoke-tests the installed app, and the exe is attached to the release.

## License

[MIT](LICENSE) © Shivang Shukla
