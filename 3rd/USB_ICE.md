# USB-ICE / usb-sim 协议与用法

本包通过 `sim_core` 支持 **USB-ICE（usb-sim）**。它和 Link1D 的裸 SWD 帧不同：

```text
sim_core.buildXxx()
        ↓ 命令帧 (outPtr)
sim_core.wrapOut()
        ↓ USB 信封 (pktPtr)
transport.exchange(packet, timeout)
        ↓ 64 字节应答
sim_core.unwrapIn()
sim_core.parseReply()
```

上游构建：`stc-ide-f96d7e79`。

## 1. 目标支持

| 目标 | USB-ICE | Link1D SWD |
| --- | --- | --- |
| MCS251：`STC32G12K128`、`STC32G8K64`、`STC32G144K246`、`AI8051U` | **实测全部支持** | 支持 |
| MCS51：STC8 / STC15 / STC89C 等 | 协议路径可用；具体外设模拟需按型号确认 | 不走源码 SWD 调试 |

> 251 的支持结论来自实测；8 位 MCS51 不要默认认为所有外设都被完整模拟。

两者共用同一个 `Transport`：

```ts
exchange(out: Uint8Array, timeoutMs: number): Promise<Uint8Array>
```

## 2. 创建客户端

```js
import fs from 'node:fs';
import {
  loadDeviceCores,
  createUsbIceClient,
} from '@stc-toolchain/device';

const cores = await loadDeviceCores({
  swd: fs.readFileSync('.../swd_core.wasm'),
  sim: fs.readFileSync('.../sim_core.wasm'),
  mcu: fs.readFileSync('.../mcu_core.wasm'),
});

const ice = createUsbIceClient(cores, transport);
```

`createSimClient` 是同一个函数的别名。

## 3. API

```js
await ice.connect();          // 查询固件/版本
await ice.disconnect();

await ice.halt();
await ice.run();
await ice.step();
await ice.reset();

const pc = await ice.readPc();
await ice.writePc(addr);

const regs = await ice.readRegisters();
// { r, r0r31, dpxl, dph, dpl, spx, sp, psw, psw1, pc, acc, b, dptr }

const bytes = await ice.readMem('code', 0x0000, 32);
await ice.writeMem('code', 0x0000, bytes);

await ice.setBreak(0x0100, true, 0);
await ice.setBreak(0, false, 0); // 清除 slot 0
await ice.eraseSector(0x0200);
```

存储区字符串：

```text
pc / edata / xdata / reg / sfr / code
```

对应 sim kind：

```js
{ pc: 0, edata: 1, xdata: 2, reg: 3, sfr: 4, code: 5 }
```

## 4. 分块限制

| 操作 | 上限 |
| --- | --- |
| 读 | `sim_core.maxPayload()` = 56 B |
| 写 | `sim_core.maxWriteData()` = 49 B |
| USB 信封 | 64 B |

`readMem` 自动按 56B 分块；`writeMem` 自动按 49B 分块。

## 5. 断点：Web IDE 的实际流程

USB-ICE 没有硬件断点比较器。Web IDE 使用的是**软件断点**：

1. 目标必须已经暂停。  
   Web IDE 的 `setBreakpoint()` 先执行 `ensurePaused()`。
2. 读出断点地址处的原始 code 字节。
3. 记录原字节，供清除时恢复。
4. 下发 `breakpoint` 命令：

   ```js
   { what: 'breakpoint', addr }
   ```

5. `sim_core.buildSetBreak(addr)` 构造帧。  
   断点操作码实测为：

   ```text
   sim_core.breakOpcode() = 185 = 0xB9
   ```

   实测 `addr = 0x0100` 的帧：

   ```text
   ff 5a 09 02 05 00 00 01 00 01 b9 dc
   ```

6. 设备把该地址的 code 字节替换成 `0xB9`。
7. 恢复运行后，PC 执行到 `0xB9`，仿真器暂停。
8. 清除断点时，不发送“clear breakpoint”，而是把原字节写回去：

   ```js
   { what: 'write', kind: 'code', addr, data: [原字节] }
   ```

   实测写回 `0xAA`：

   ```text
   ff 5a 09 02 05 00 00 01 00 01 aa eb
   ```

9. 断点命中判断不是单一状态位：
   - 读状态 `bit0 = running`、`bit1 = breakpoint`
   - 状态异常时轮询 PC
   - PC 落在 `addr .. addr+7` 内都算可能命中

Web IDE 还是**单断点模式**：下新断点前会清掉旧断点，虽然内部常量写了 8 个槽位。

### 与常规 IDE 断点的区别

| 项 | USB-ICE Web IDE | 常规 IDE / Link1D SWD |
| --- | --- | --- |
| 机制 | 修改 code 字节为 `0xB9` | 硬件断点比较器/槽位 |
| 是否修改代码 | **会** | 不会 |
| 运行中下断点 | 必须先暂停 | 通常可直接下 |
| 断点数量 | UI 单断点，自动清旧 | 多槽位 |
| 清除方式 | 写回原字节 | 关闭断点槽 |
| 代码自读/校验 | 会看到 `0xB9`，可能影响校验和 | 不影响 |
| 持久性 | 依赖本次会话的原字节表 | 硬件槽位 |
| 命中检测 | 状态位 + PC 轮询 | 硬件 halt 原因 |
| 复位/重新下载 | 断点补丁和记录需要重新处理 | 重新配置槽位 |

## 6. 本包当前的断点实现

本包的 `setBreak(addr, enable, slot)` 实现了同一套原语：

```js
// 使能
const orig = await ice.readMem('code', addr, 1);
breakSaved.set(slot, { addr, orig: orig[0] });
await request({ what: 'breakpoint', addr });

// 清除
request({ what: 'write', kind: 'code', addr: saved.addr, data: [saved.orig] });
```

但和 Web IDE 相比，当前包**只到命令层**：

| 能力 | Web IDE | 本包 |
| --- | --- | --- |
| 下断点前自动暂停 | 有 | 需要调用方先 `await ice.halt()` |
| 单断点自动清旧 | 有 | 没有 |
| 同 slot 换地址保护 | 有单断点约束 | 仅按 slot 存原字节，可能漏恢复 |
| 命中轮询 | 有 `pcAtBreakpoint()` | 没有，需要调用方自己读 PC |
| 链路 dead/重连 | 有 | 没有 |
| `readStatus` | `{running, breakpoint}` + halt evidence | 只返回 `commandedRunning ? 1 : 0` |
| `0xB9` 暴露 | 内核常量 | 未暴露 |
| 251 寄存器布局 | 上游按目标处理 | 仍按 8 位 48B 布局解码 |

### 正确用法

```js
await ice.halt();
await ice.setBreak(0x0100, true, 0);

await ice.run();
// 调用方自己轮询
const pc = await ice.readPc();

await ice.halt();
await ice.setBreak(0, false, 0);
```

### 已知风险

- 不先 `halt` 就下断点，可能改到正在执行的代码。
- 同一 slot 换地址会覆盖失败：`breakSaved` 只保存第一次的地址和原字节。
- 251 的寄存器/PC 快照布局需要用 251 目标实测校准。
- `readStatus()` 不是设备真实状态，不能作为断点命中依据。

## 7. 寄存器快照

`sim_core` 快照：

- `snapshotLen() = 46`
- `snapRegCount() = 40`
- `snapPsw()` / `snapPsw1()`
- `snapPc()`

`readRegisters()` 会把 32 个寄存器 + DPXL/DPH/DPL/SPX/SP/PSW/PSW1/PC 组装成 48 字节快照，再解码。

> Link1D 的 48 字节快照布局与 sim 不同；不要混用 `decodeRegisters` 的输入来源。

## 8. 限制

- 本包只包含 sim 协议与信封，不包含真实 USB/HID 传输实现。
- USB-ICE 是仿真器，不等同于真实芯片在线调试。
- `wrapOut/unwrapIn` 已在 Node 中用 `sim_core` 实测，但真实 USB 设备时序仍需上机验证。
- 烧录/擦除后的校验、扇区解锁等流程不在本包内。
- 当前包没有完整复刻 Web IDE 的断点状态机、单断点管理和命中轮询。
