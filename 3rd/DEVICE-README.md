# @stc-toolchain/device

STC 设备端核心组件：

- **Link1D SWD**：面向 32 位 MCS251（STC32G / AI8051U）
- **USB-ICE（usb-sim）**：MCS251 全部型号已实测支持；同时可用于 MCS51 仿真路径

协议细节：

- [SWD 协议](docs/SWD_PROTOCOL.md)
- [USB-ICE 协议与用法](docs/USB_ICE.md)

## 包只负责

- 加载 `swd_core.wasm` / `sim_core.wasm` / `mcu_core.wasm`
- 构造/解析 64 字节帧
- Link1D：halt/run/step/readPc/readMemory/writeMemory/breakpoint/erase
- USB-ICE：sim 帧构造、USB 信封、寄存器快照、读写/断点/运行
- 内存分段
- MCU ID 表

## 包不负责

- 具体 USB/HID/串口/WebSocket 传输
- 烧录流程
- DAP / VSCode 调试 UI
- 源码级调试信息

## Link1D SWD

```js
import fs from 'node:fs';
import { loadDeviceCores } from '@stc-toolchain/device';

const cores = await loadDeviceCores({
  swd: fs.readFileSync('node_modules/@stc-toolchain/device/wasm/swd_core.wasm'),
  sim: fs.readFileSync('node_modules/@stc-toolchain/device/wasm/sim_core.wasm'),
  mcu: fs.readFileSync('node_modules/@stc-toolchain/device/wasm/mcu_core.wasm'),
});

const swd = cores.swdClient(transport);
await swd.connect(1);
await swd.halt();
console.log(await swd.readPc());
```

## USB-ICE

```js
import { createUsbIceClient } from '@stc-toolchain/device';

const ice = createUsbIceClient(cores, transport);
await ice.connect();
await ice.halt();

const regs = await ice.readRegisters();
console.log(regs.pc, regs.r0r31);

const code = await ice.readMem('code', 0x0000, 32);
await ice.writeMem('code', 0x0000, code);
```

USB-ICE 的命令由 `sim_core` 构造，再用 `wrapOut()` 包成 USB 信封；应答用 `unwrapIn()` / `parseReply()` 解析。  
读写分块：读 56B，写 49B。

断点是软件断点：`0xB9` 补丁 + 原字节恢复。完整流程、与常规硬件的区别、当前包的能力边界见 [`docs/USB_ICE.md`](docs/USB_ICE.md#5-断点web-ide-的实际流程)。

## 传输层

两种客户端都只依赖：

```ts
interface Transport {
  connected: boolean;
  kind: 'hid' | 'usb' | 'uart' | 'ws' | 'mock';
  open(): Promise<void>;
  close(): Promise<void>;
  exchange(out: Uint8Array, timeoutMs: number): Promise<Uint8Array>;
}
```

`exchange` 必须返回至少 64 字节；不允许并发；默认超时 500 ms。

## 限制

- 真实 USB/HID/串口/WebSocket transport 不在本包内，需要宿主实现。
- USB-ICE 的 `setBreak()` 不会自动暂停目标，调用前必须先 `halt()`。
- USB-ICE 断点不会自动清理旧断点，也没有命中轮询；宿主需要自己管理。
- Link1D 的 48 字节寄存器快照只有 PC 偏移是确定的。
- 8 个硬件断点是否同时可用需要真机验证。
- 烧录流程（解锁/扇区/等待/校验）不在本包内。
- USB-ICE 走仿真器，不等于真实硬件调试；协议细节见 `docs/USB_ICE.md`。
