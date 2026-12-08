# STC IDE for VSCode

[English](../../README.md) | 简体中文

在 Visual Studio Code 中开发 STC 8051 / MCS251 单片机：工程配置、构建与烧录。

> 早期项目。烧录目前仅支持 Windows x64。
> 暂不提供release分发包。如有需要，请自行打包。

## 功能

- `stcide.json` 可视化配置界面
- 基于 `stc-cc-compiler` 构建，生成 `output.hex` / `output.asm`
- 基于内置 `newisp.exe` 烧录：串口与 USB HID
- 设备选择与连接状态栏
- 扩展/工具版本信息，中英文界面

## 快速开始

```bash
npm install
npm run compile
```

在 VS Code 中按 `F5` 启动扩展开发宿主。打开工程文件夹后：

1. 创建或编辑 `stcide.json`
2. 点击「构建」，生成 `output.hex`
3. 点击「烧录代码」，选择串口或 USB HID 设备

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `stc-ide.build` | 构建项目 |
| `stc-ide.programming` | 烧录 `output.hex` |
| `stc-ide.editConfig` | 打开项目配置 |
| `stc-ide.connect` | 选择/断开设备 |
| `stc-ide.showInfo` | 显示扩展与工具版本 |

`stc-ide.debug` 目前只是预留命令。

## 贡献

见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)。

## 许可证

GPL-3.0-or-later，见 [LICENSE](LICENSE)。
