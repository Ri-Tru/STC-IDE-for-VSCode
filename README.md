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

`stc-ide.debug` is currently a placeholder.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
