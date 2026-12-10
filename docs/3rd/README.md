# 3rd 工具链文档

这里整理自 `3rd/` 下第三方 tarball 的上游 README 和协议文档。代码本身没有修改，只调整了目录和相对链接。

| 包 | 版本 | 文档 | 包文件 |
| --- | --- | --- | --- |
| `@stc-toolchain/compiler` | 0.5.1 | [compiler.md](compiler.md) | `3rd/stc-toolchain-compiler.tgz` |
| `@stc-toolchain/debugger` | 0.1.0 | [debugger.md](debugger.md) | `3rd/stc-toolchain-debugger.tgz` |
| `@stc-toolchain/device` | 0.2.1 | [device.md](device.md) | `3rd/stc-toolchain-device.tgz` |

协议细节：

- [Link1D SWD 协议](swd-protocol.md)
- [USB-ICE 协议与用法](usb-ice.md)

## 在本项目中的使用

- 编译器：`@stc-toolchain/compiler`，见 `src/projectCompiler.ts`。
- 调试信息：`@stc-toolchain/debugger`，见 `src/debugAdapter.ts`。
- 设备核心：`@stc-toolchain/device`，USB-ICE 和 Link1D 两条路径见 `src/debugAdapter.ts`、`src/hidTransport.ts`。

## 已知限制

- USB-ICE 的断点是软件断点（改写 code 为 `0xB9`），本项目当前**禁用 USB-ICE 断点**；断点只支持 Link1D 的硬件断点路径。
- `@stc-toolchain/device` 只提供帧构造/解析和客户端原语，不包含真实的 USB/HID/串口 transport，也不包含完整 DAP。
- 上游包内还有 `docs/PROJECT_CONFIG.md`、`docs/project.schema.json` 等文件，未解压到本仓库；需要时从对应 tarball 中查看。
