# @stc-toolchain/device

STC SWD 设备端核心组件。

协议细节、报文样本、未验证项见 [`docs/SWD_PROTOCOL.md`](docs/SWD_PROTOCOL.md)（依据上游构建 `stc-ide-f96d7e79`，已在本仓库复测）。

它只负责：

- 加载 `swd_core.wasm` / `sim_core.wasm` / `mcu_core.wasm`
- 构造 64 字节命令帧
- 解析 64 字节应答帧
- 封装 halt/run/step/readPc/readMemory/writeMemory/breakpoint/erase
- 内存分段
- MCU ID 表

它不负责：

- 具体 USB/HID/串口/WebSocket 传输
- 烧录流程
- DAP / VSCode 调试 UI
- 源码级调试信息

## 使用

```js
import fs from 'node:fs';
import { loadDeviceCores } from '@stc-toolchain/device';

const cores = await loadDeviceCores({
  swd: fs.readFileSync('node_modules/@stc-toolchain/device/wasm/swd_core.wasm'),
  sim: fs.readFileSync('node_modules/@stc-toolchain/device/wasm/sim_core.wasm'),
  mcu: fs.readFileSync('node_modules/@stc-toolchain/device/wasm/mcu_core.wasm'),
});

const transport = createYourTransport(); // exchange(out64) -> resp64
const swd = cores.swdClient(transport);

await swd.connect(1);
await swd.halt();
const pc = await swd.readPc();
const code = await swd.readMemory(4, 0xff0000, 32);
```

## 传输层

核心只依赖：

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

测试可以用：

```js
import { createReplayTransport } from '@stc-toolchain/device';

const transport = createReplayTransport([
  { out: '5a8600...', resp: '...' },
]);
```

## 限制

- `sim_core` 的 `wrapOut/unwrapIn` 签名尚未确认，串口/USB 信封需要先验证。
- 48 字节寄存器快照里只有 PC 偏移是确定的。
- 8 个硬件断点是否同时可用需要真机验证。
- 烧录流程（解锁/扇区/等待/校验）不在本包内。
