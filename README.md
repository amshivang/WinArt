# WinArt — Winter Desktop Effects

Interactive seasonal desktop effects for Windows. **Snow** falls and piles up on your windows, **rain** streaks down the screen, and **autumn leaves** drift and settle — all with real accumulation physics. Effects collect on window tops, the taskbar, and desktop icons, and spill when you drag windows around. A small tray flyout controls everything.

## Download

Grab the latest installer from [Releases](https://github.com/amshivang/WinArt/releases) — **`WinArt.exe`**, Windows 10/11 x64.

The installer is not code-signed, so Windows SmartScreen may show a warning on first run. Click **More info → Run anyway**.

## Screenshots

Real screenshots of the current app — Snow, Rain, and Autumn themes:

| Snow | Rain | Autumn |
| --- | --- | --- |
| ![Snow theme](docs/panel-snow.png) | ![Rain theme](docs/panel-rain.png) | ![Autumn theme](docs/panel-autumn.png) |

## Features

- **Snow mode** — snowfall with accumulation on windows, taskbar, and desktop icons; adjustable intensity, flake size, fall speed, and wind
- **Rain mode** — rainfall with splash and runoff behaviour, same fine controls
- **Autumn mode** — falling leaves that settle and pile up like the snow
- **Real physics** — effects settle on surfaces and spill when windows move; fullscreen apps release the overlay automatically
- **Christmas decorations** — string lights with a colour picker, garland, tree, Santa visit, and throwable snowballs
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
