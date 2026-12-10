# STC IDE for VSCode

English | [简体中文](docs/zh-CN/README.zh-CN.md)

Develop STC 8051 / MCS251 microcontrollers in Visual Studio Code: project configuration, build, and flashing.

> Early-stage project. Flashing currently supports Windows x64 only.
> Release is not provided at current time. Please build by yourself if needed.

## Features

- Visual editor for `stcide.json`
- Build with `@stc-toolchain/compiler`, producing `output.hex` / `output.asm`
- Flash with the bundled `newisp.exe`: serial and USB HID
- Device picker and connection status bar
- USB-ICE (sim) and Link1D SWD debugging support
- Extension/tool version info and Chinese/English UI

## Quick Start

```bash
npm install
npm run compile
```

Press `F5` in VS Code to launch the Extension Development Host. Then open a project folder:

1. Create or edit `stcide.json`
2. Click **Build** to generate `output.hex`
3. Click **Programming**, then select a serial or USB HID device

## Commands

| Command | Description |
| --- | --- |
| `stc-ide.build` | Build the project |
| `stc-ide.programming` | Flash `output.hex` |
| `stc-ide.editConfig` | Open the project configuration |
| `stc-ide.connect` | Select/disconnect a device |
| `stc-ide.showInfo` | Show extension and tool versions |
| `stc-ide.debug` | Debug with USB-ICE / Link1D |

`stc-ide.debug` starts an inline DAP session with stop-on-entry, source mapping, globals and registers. USB-ICE loads the compiled HEX and supports run/pause/step, but **breakpoints are disabled** on USB-ICE; use Link1D for breakpoints. Link1D uses SWD against the already-programmed target.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Development is unified on the `dev` branch.

## Documentation

- [Third-party toolchain docs](docs/3rd/README.md)
- [Project configuration](docs/project-config.md)

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
