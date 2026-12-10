# 设备侧宿主适配规范（SWD 烧录 / 调试）

**范围**：把"编译之外"的那一半——SWD 编程与在线调试——接到你自己的宿主里。

**前提**：`swd_core.wasm` 等三个模块是**纯函数**（`WebAssembly.Module.imports() === 0`），它们不碰硬件、不碰文件、不需要网络。宿主唯一要补的能力是一条**64 字节一问一答的字节管道**。

> 依据构建：`stc-ide-f96d7e79`。本文的签名、操作码、常量都是在 Node 里直接实例化 wasm 实测得到的。
>
> 本仓库复测（`_input/web-offline-1796885462105`）：
> `swd_core` 1,453B / 27 exports，`sim_core` 3,176B / 53 exports，`mcu_core` 3,088B / 7 exports；
> 指针 `1024/1088/1152`、`TABLE_SIZE=1370`、`cmdTimeoutMs=500`、`maxPayload=56`、`maxWriteData=49` 均与本文一致。
> 第 4 节报文样本已逐字节验证。

---

## 1. 三个模块的职责

| 文件 | 字节 | exports | 职责 |
| --- | --- | --- | --- |
| `swd_core.wasm` | 1,453 | 27 | SWD 报文构造 + 应答解析（**核心**） |
| `sim_core.wasm` | 3,176 | 53 | 传输信封 / 握手状态机 / 超时常量 / 寄存器快照访问器 |
| `mcu_core.wasm` | 3,088 | 7 | MCU ID ↔ 型号查表（1,370 条） |

三者都是 `imports = 0`，`WebAssembly.instantiate(bytes, {})` 即可。

---

## 2. 内存模型

`swd_core` 固定 64 KB 线性内存，三个固定指针：

```
outPtr()  = 1024     命令帧（64 字节）写在这里
respPtr() = 1088     应答帧（64 字节）拷进来
dataPtr() = 1152     数据暂存区（读写载荷、寄存器快照）
```

**不要缓存 `new Uint8Array(memory.buffer)`**：模块一旦扩容，`buffer` 会被 detach 并换成新对象。每次用时重新取。

```js
const view = () => new Uint8Array(ex.memory.buffer);
```

`sim_core` 另有自己的内存与指针（`dataPtr`、`outPtr`、`pktPtr`），互不共享。

---

## 3. 帧格式

每条命令、每条应答都是**恰好 64 字节**。

```
[0]      0x5A            帧头
[1]      操作码           见第 4 节
[2..5]   地址（32 位大端）  24 位地址零扩展
[6..]    操作数
[63]     校验和           由构造器计算
```

**校验和由 wasm 计算，宿主绝对不要重算或改写任何字节。** 你只负责把 `outPtr..outPtr+64` 原样发出去，把收到的 64 字节原样拷到 `respPtr`。

---

## 4. 操作码表（实测）

| 操作码 | 命令 | 构造器 |
| --- | --- | --- |
| `0x80` | 连接 | `buildConnectCmd(dataPtr, 1)` |
| `0x81` | 断开 | `buildDisconnectCmd()` |
| `0x82` | 取寄存器快照 | `buildFetchRegsCmd()` |
| `0x83` | 读状态位 | `buildReadStatusCmd()` |
| `0x84` | 全速运行 | `buildFreeRunCmd()` |
| `0x85` | 单步 | `buildStepIntoCmd()` |
| `0x86` | 暂停 | `buildHaltCmd()` |
| `0x87` | 读 PC | `buildReadPcCmd()` |
| `0x88 + kind` | 读内存 | `buildReadCmd(kind, addr, len)` |
| `0x8D` | 写 PC | `buildWritePcCmd(addr)` |
| `0x8E + kind` | 写内存 | `buildWriteCmd(kind, addr, dataPtr, len)` |
| `0x93` | 擦除扇区 | `buildEraseSectorCmd(addr)` |
| `0x94` | 设/清断点 | `buildSetBreakCmd(addr, enable, slot)` |

`0x88 + kind` 是实测规律：`kind=0` 得到 `0x88`（edata），`kind=4` 得到 `0x8C`（code）。

实测报文样本（前 12 字节）：

```
断开      5a 81 00 00 00 00
取寄存器  5a 82 00 00 00 00
读状态    5a 83 00 00 00 00
全速运行  5a 84 00 00 00 00
单步      5a 85 00 00 00 00
暂停      5a 86 00 00 00 00
读 PC     5a 87 00 00 00 00
读 4B code@0xFF0000   5a 8c 00 ff 00 00 04
读 1B edata@0x0000    5a 88 00 00 00 00 01
写 1B code@0xFF0000   5a 92 00 ff 00 00 01 aa    ← data[0]=0xAA
写 PC @0xFF0000       5a 8d 00 ff 00 00
擦扇区 @0xFF0000      5a 93 00 ff 00 00
断点 @0xFF0000 使能 s0 5a 94 00 ff 00 00 01 01
断点 @0xFF0010 使能 s3 5a 94 00 ff 00 10 01 31
连接 (baud=1)         5a 80 00 00 00 00 01 01
```

地址位于 `[2..5]`，是 32 位大端（24 位零扩展）。

---

## 5. 一次命令的完整流程

这是宿主要实现的核心循环（照 `public_client` 的 `exec()` 移植）：

```js
async function exec(buildFn, { expectedDataLen, timeoutMs } = {}) {
  const code = buildFn();                     // 1. 构造
  if (code !== 0) throw new Error('build-failed code=' + code);

  const out = view().slice(outPtr, outPtr + 64);   // 2. 取命令帧
  const resp = await transport.exchange(out, timeoutMs ?? 500);  // 3. 一发一收
  view().set(resp.subarray(0, 64), respPtr);       // 4. 拷回模块

  const status = ex.parseResponse(respPtr);        // 5. 校验
  if (status === -1) throw new Error('bad-response: tag/checksum');
  if (status !== 0) throw new Error('cmd-failed status=0x' + status.toString(16));

  if (expectedDataLen !== undefined && ex.respDataMatches(respPtr, expectedDataLen) !== 0) {
    throw new Error('bad-response: payload length mismatch');  // 6. 长度校验
  }

  const size = ex.respDataSize(respPtr);
  const start = ex.respDataPtr(respPtr);
  return view().slice(start, start + size);        // 7. 取载荷
}
```

### 返回码语义

| 调用 | 返回值 | 含义 |
| --- | --- | --- |
| `buildXxxCmd(...)` | `0` | 成功 |
| | 非 `0` | 构造失败，值即错误码 |
| `parseResponse(respPtr)` | `-1` | 帧头/校验错误（坏帧） |
| | `0` | 成功 |
| | 其它 | 设备返回的状态字节 |
| `respDataMatches(respPtr, n)` | `0` | 载荷长度**符合**预期 |
| | 非 `0` | 不符合（**注意是反的**） |
| `respDataSize(respPtr)` | number | 载荷字节数 |
| `respDataPtr(respPtr)` | number | 载荷在内存中的起始偏移 |
| `fetchRegsValid()` | `0` | 快照有效 |

---

## 6. 构造器签名（实测）

| 构造器 | 参数 | 说明 |
| --- | --- | --- |
| `buildConnectCmd(ptr, len)` | `ptr` = dataPtr，`len` = 1 | 连接前把速率码写进 `data[0]` |
| `buildDisconnectCmd()` | — | |
| `buildHaltCmd()` | — | 暂停 |
| `buildFreeRunCmd()` | — | 全速运行 |
| `buildStepIntoCmd()` | — | 单步一条指令（需已暂停） |
| `buildReadPcCmd()` | — | 读 PC |
| `buildWritePcCmd(addr24)` | | 写 PC |
| `buildReadStatusCmd()` | — | 读状态位 |
| `buildFetchRegsCmd()` | — | 取 40 个寄存器快照 |
| `buildReadCmd(kind, addr24, len)` | `len ≤ 56` | 读内存；超过 56 要分块 |
| `buildWriteCmd(kind, addr24, dataPtr, len)` | `len ≤ 56` | 写内存；先把数据写进 `dataPtr` |
| `buildEraseSectorCmd(addr24[, ?])` | | 擦除；第二参数未确认（见第 12 节） |
| `buildSetBreakCmd(addr24, enable, slot)` | `slot = 0..7` | 断点；槽位编码进 `[7] = (slot<<4)\|enable` |

`buildCommand(opcode, ...)` 是通用入口，一般用不到。

---

## 7. 24 位地址空间

宿主必须自己把 GDB/DAP/脚本给的地址映射成 `(kind, addr)`。实测分段（与 IDE 的 `memSegOf()` 一致）：

| 地址范围 | 段 | `kind` |
| --- | --- | --- |
| `0x000000 – 0x00FFFF` | edata（内部 RAM） | `0` |
| `0x010000 – 0x7DFFFF` | xdata（外部 RAM） | `1` |
| `0x7E0000 – 0x7EFFFF` | xfr（扩展 SFR） | `1`（按 xdata 读） |
| `0x7F0000 – 0x7FFFFF` | external | `1` |
| `0x800000 – 0xFFFFFF` | code（flash） | `4` |

`kind` 全表：`edata=0`、`xdata=1`、`reg=2`、`sfr=3`、`code=4`。

```js
function memSegOf(addr) {
  if (!Number.isInteger(addr) || addr < 0 || addr > 0xffffff) return null;
  if (addr <= 0x00ffff) return { seg: 'edata', kind: 0 };
  if (addr < 0x7e0000) return { seg: 'xdata', kind: 1 };
  if (addr < 0x7f0000) return { seg: 'xfr', kind: 1 };
  if (addr < 0x800000) return { seg: 'external', kind: 1 };
  return { seg: 'code', kind: 4 };
}
```

**SFR 不在这个空间里**。`0x80–0xFF` 按上表属于 **edata**，要读 SFR 得走 `kind=3` 并显式给出 SFR 地址（对应 IDE 的 `swd.readSfr`）。

### 单次上限

`buildReadCmd` / `buildWriteCmd` 的 `len` 上限是 **56 字节**（`maxPayload()` 实测也是 56）。更大范围要自己分块，并按块累加。

> 注意：如果走串口/USB 信封，`sim_core.maxWriteData() = 49`；写数据应按 49 分块，不能按 56。

---

## 8. 寄存器

### 取快照

```
buildFetchRegsCmd()  →  一次往返  →  parseRegsSnapshot(respPtr, dataPtr)
```

之后 `dataPtr` 起的 **48 字节**就是快照。

### 只有 PC 的偏移是确定的

`PC = (snap[39] << 16) | (snap[40] << 8) | snap[41]` —— 这是 IDE 自己消费这份快照的方式，可靠。

其余字段的偏移 **构建没有文档化**，宿主不要在没核对的情况下按偏移猜。核对方法见第 12 节。

### 参考线索（来自 `sim_core`，不是 `swd_core`）

`sim_core` 有一套自己的快照访问器，实测常量：

```
snapshotLen()   = 46
snapRegCount()  = 40
snapReg(i)      → 读第 i 个寄存器（单字节），实测其块起始于 sim_core 内存偏移 172
snapPsw()       = 212
snapPsw1()      = 213
```

即：**40 个寄存器各 1 字节 + PSW + PSW1**。这暗示寄存器集合是 32 个 R0–R31 加 8 个专用寄存器，但 `swd_core` 的 48 字节快照布局与它**不同**（否则 PC 不会落在 39），所以只能当线索，不能当依据。

---

## 9. 断点

`buildSetBreakCmd(addr24, enable, slot)`，`slot` 取值 **0–7**（报文里编码成 `(slot<<4)|enable`）。

```
addr=0xFF0000 enable=1 slot=0  →  5a 94 00 ff 00 00 01 01
addr=0xFF0010 enable=1 slot=3  →  5a 94 00 ff 00 10 01 31
addr=0xFF0000 enable=0 slot=0  →  5a 94 00 ff 00 00 01 00
```

**注意**：IDE 界面只提供单断点（下新断点会自动清掉旧的），但**协议和 IDE 的数据结构都支持 8 个**（`MAX_BREAKPOINTS = 8`，`Map<addr, slot>` + 槽位分配器）。宿主可以直接用多槽——芯片是否真的同时支持 8 个，只能上真机验。

**兜底策略**（把断点永久做单槽）：

```
维护期望断点表 → 每次 continue 只把硬件断点武装到"地址序下一个"→ 自由跑
```

代价不是速度（自由跑不占往返），而是**可能漏命中**：程序若跳回更低地址而硬件断点武装在别处，就会一直等。此时按 Ctrl+C 即可，和正常调试器行为一致。

---

## 10. `mcu_core`：MCU ID 查表

```
TABLE_SIZE   ← WebAssembly.Global，值 1370（表项数）
VALUES       ← WebAssembly.Global，值 1056（表在内存中的起始偏移）
tableSize()  → number
mcuidOfIndex(i)      → mcuid（用于遍历）
lookupByMcuid(mcuid) → 型号索引（-1 = 未找到）
isAmbiguous(mcuid)   → 是否歧义（同一 ID 对应多个型号）
```

**坑**：`TABLE_SIZE` / `VALUES` 是 **Global 不是函数**。在 Node 里读 `.value`：

```js
const size = mcu.TABLE_SIZE.value;   // 1370
```

误当函数调用会直接 `TypeError`。

---

## 11. 宿主必须实现的 `transport`

接口只有 6 个成员，核心是 `exchange`：

```js
interface Transport {
  // 必需
  exchange(out: Uint8Array /* 64 */, timeoutMs: number): Promise<Uint8Array /* 64 */>;
  open(device?): Promise<void>;
  close(): Promise<void>;

  // 建议
  connected: boolean;
  kind: 'hid' | 'usb' | 'uart' | 'ws';
  onDisconnect?: (reason: string) => void;
  pauseRun?(): Promise<void>;      // 某些传输在长时间运行时需要周期性"喂狗"
}
```

### 语义要求

| 要求 | 说明 |
| --- | --- |
| **一问一答** | 一次 `exchange` 对应一次设备应答。**不允许并发**：上一笔未完成时再发，多数实现会抛 `busy` |
| **必须返回 ≥64 字节** | 宿主会 `set(resp.subarray(0,64), respPtr)`；不足 64 会被后端补零，通常意味着该帧无效 |
| **超时** | 默认 `500 ms`（`sim_core.cmdTimeoutMs()`）。超时应 reject，而不是返回空数组 |
| **不要改字节** | 命令帧的校验和已在 `[63]`；应答帧原样拷入即可 |
| **重连** | 断线后应触发 `onDisconnect`，由编排层决定是否 `connect` 重连 |

### 已知后端

| 后端 | 形态 | 备注 |
| --- | --- | --- |
| WebHID | `sendReport(0, out[0..64])` + `inputreport` 事件 | 浏览器路径；应答可能是 65 字节（首字节是 report id），要剥掉 |
| WebUSB | `transferOut(1, out)` / `transferIn(129, 64)` | 端点号硬编码在 IDE 里 |
| WebSocket 无线桥 | `ws.send(out)` / 收一个二进制帧 | 握手见第 13 节 |
| 串口 | 见第 13 节（`sim_core` 的信封） | 需自己实现 `wrapOut/unwrapIn` |
| 任意语言适配器 | 64 字节出/64 字节进，用 TCP+JSON 转发 | 推荐 `{op:"exchange", out:"<128 hex>"}` |

---

## 12. 编排层要你自己写

wasm 只提供"报文的构造与解析"，**什么时候发什么**由你决定。最小可用集合：

```
connect()      → buildConnectCmd           （速率码写进 data[0]）
disconnect()   → buildDisconnectCmd
halt()         → buildHaltCmd              （暂停后 PC 才稳定）
run()          → buildFreeRunCmd
step()         → buildStepIntoCmd
readPc()       → buildReadPcCmd
writePc(a)     → buildWritePcCmd
readStatus()   → buildReadStatusCmd        → parseStatusBits
fetchRegs()    → buildFetchRegsCmd         → parseRegsSnapshot
readMem(k,a,n) → 按 n 分块（每块 ≤56）
writeMem(k,a,d)→ 按 d.length 分块（每块 ≤56），每块先 writeData()
setBreak(a,on,slot) / eraseSector(a)
```

### 必须自己处理的四件事

1. **超时**：wasm 不管超时。`500 ms` 是给你参考的设备侧常量，不是强制。
2. **分块**：56 字节上限，读写都要循环。
3. **重试**：`parseResponse` 返回 `-1`（坏帧）时通常重发一次；连续失败就断开重连。
4. **状态机**：`halt` 之后才能可靠读 PC / 单步；`run` 之后读寄存器必须先 `halt`。这条在 IDE 里是隐式的（读操作会自动暂停），你的宿主若也这么做，要对用户可见。

---

## 13. 串口 / USB 信封（`sim_core`）

如果你的后端是串口，`swd_core` 的 64 字节帧不能直接上线——需要 `sim_core` 的信封：

| export | 实测 | 用途 |
| --- | --- | --- |
| `wrapOut(...)` | — | 把 64 字节命令包成传输层格式 |
| `unwrapIn(...)` | — | 从字节流里还原应答 |
| `modeSerial()` = `0` / `modeUsb()` = `1` | 常量 | `setMode(mode)` 切换 |
| `usbEnvelopeSize()` = `64` | 常量 | |
| `maxPayload()` = `56` | 常量 | |
| `cmdTimeoutMs()` = `500` | 常量 | |
| `readQuietMs()` = `20` | 常量 | 判定"这一帧收完了"的静默间隔 |
| `pauseByte()` = `255`（0xFF） | 常量 | 长时间运行时的喂狗字节 |
| `usbSimDefaultVid()` = `13503`(0x34BF) / `usbSimDefaultPid()` = `4098`(0x1002) | 常量 | USB 仿真的默认标识 |

> `wrapOut` / `unwrapIn` 的**参数签名未确认**（探测时无法从无设备环境断言）。用之前请先用一组已知报文试出调用约定，或在真机旁路比对。

无线桥（WebSocket）不走这套信封，它是裸 64 字节 + 一个握手：

```
发 @STCISP# + 01 0A（10 字节）   → 应答里含 "N + M ="
发 "N+M\n"                       → 应答含 "ACK"
之后 exchange() 直接收发 64 字节
```

---

## 14. 最小参考实现

```js
// swd-core.mjs —— wasm 封装（无协议知识）
import fs from 'node:fs';

export async function loadSwdCore(wasmPath) {
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasmPath), {});
  const ex = instance.exports;
  return {
    ex,
    outPtr: ex.outPtr(), respPtr: ex.respPtr(), dataPtr: ex.dataPtr(),
    view: () => new Uint8Array(ex.memory.buffer),
    command: () => new Uint8Array(ex.memory.buffer).slice(ex.outPtr(), ex.outPtr() + 64),
    putResponse(frame) {
      const v = new Uint8Array(ex.memory.buffer);
      v.set(frame.subarray(0, 64), ex.respPtr());
    },
    payload() {
      const size = ex.respDataSize(ex.respPtr());
      const start = ex.respDataPtr(ex.respPtr());
      return new Uint8Array(ex.memory.buffer).slice(start, start + size);
    },
  };
}

// exec —— 第 5 节那条循环
export async function exec(core, transport, buildFn, opts = {}) {
  const code = buildFn();
  if (code !== 0) throw new Error('build-failed code=' + code);
  const resp = await transport.exchange(core.command(), opts.timeoutMs ?? 500);
  core.putResponse(resp);
  const status = core.ex.parseResponse(core.respPtr);
  if (status === -1) throw new Error('bad-response: tag');
  if (status !== 0) throw new Error('cmd-failed status=0x' + status.toString(16));
  if (opts.expectedDataLen !== undefined &&
      core.ex.respDataMatches(core.respPtr, opts.expectedDataLen) !== 0) {
    throw new Error('bad-response: length');
  }
  return core.payload();
}
```

用法（伪代码）：

```js
const core = await loadSwdCore('swd_core.wasm');
const t = await openTransport();                       // 你实现

core.view()[core.dataPtr] = 1;                         // 速率码
await exec(core, t, () => core.ex.buildConnectCmd(core.dataPtr, 1));

await exec(core, t, () => core.ex.buildHaltCmd());
await exec(core, t, () => core.ex.buildFetchRegsCmd());
core.ex.parseRegsSnapshot(core.respPtr, core.dataPtr);
const snap = core.view().slice(core.dataPtr, core.dataPtr + 48);
const pc = (snap[39] << 16) | (snap[40] << 8) | snap[41];

// 读 32 字节（分块）
const kind = 4, addr = 0xff0000;
const bytes = new Uint8Array(32);
for (let off = 0; off < 32; off += 56) {
  const n = Math.min(56, 32 - off);
  const chunk = await exec(core, t, () => core.ex.buildReadCmd(kind, addr + off, n), { expectedDataLen: n });
  bytes.set(chunk, off);
}
```

---

## 15. 尚未验证的部分（诚实清单）

| 项 | 状态 | 验证方法 |
| --- | --- | --- |
| 真机往返时序（单次 `exchange` 多少毫秒） | 未知 | 接上调试器后测；决定单步体验 |
| 芯片是否真支持 8 个硬件断点 | 未知 | 槽 0 / 槽 1 各下一个，看是否都命中 |
| `buildEraseSectorCmd` 第二参数的含义 | 未确认 | 传不同值看报文尾部是否变化 |
| 48 字节快照里除 PC 外的字段偏移 | 未确认 | 用浏览器调试面板（`swd.getRegisters`）当基准逐字段比对 |
| `sim_core` 的 `wrapOut/unwrapIn` 签名 | 未确认 | 用已知报文试调用约定 |
| USB 端点号 (1 / 0x81) 是否对所有调试器成立 | 仅 Link1D 系列 | 换设备实测 |

---

## 16. 验收方法：mock transport 回放

不需要硬件就能验证 90% 的逻辑——**把真实报文存成样本，用一个假的 transport 回放**：

```js
function replayTransport(fixtures) {
  let i = 0;
  return {
    connected: true,
    kind: 'mock',
    async open() {},
    async close() {},
    async exchange(out, timeoutMs) {
      const expected = fixtures[i++];
      if (!expected) throw new Error('no fixture for command ' + i);
      // 断言发出去的报文与录制时一致
      const got = Buffer.from(out).toString('hex');
      if (got !== expected.out) throw new Error('command mismatch at #' + i + '\n  want ' + expected.out + '\n  got  ' + got);
      return Uint8Array.from(Buffer.from(expected.resp, 'hex'));
    },
  };
}
```

验收清单：

| # | 检查 | 通过标准 |
| --- | --- | --- |
| 1 | 加载 | 三个 wasm 都能 `instantiate(bytes, {})`，`imports.length === 0` |
| 2 | 指针 | `outPtr=1024`、`respPtr=1088`、`dataPtr=1152`、内存 64 KB |
| 3 | 报文一致 | 连接/暂停/读内存/断点的前 12 字节与第 4 节样本**逐字节相同** |
| 4 | 坏帧处理 | 喂一帧全 `0xFF` → `parseResponse` 必须返回 `-1` |
| 5 | 长度校验 | `expectedDataLen` 与实际不符时必须抛错（注意 `respDataMatches` 返回 **0 才表示匹配**） |
| 6 | 分块 | 读 100 字节必须拆成 56 + 44 两笔 |
| 7 | 断点槽 | `slot=3` 时第 8 字节必须是 `0x31` |
| 8 | 地址分流 | `memSegOf(0xFF0000).kind === 4`、`memSegOf(0x80).kind === 0` |
| 9 | MCU 表 | `mcu.TABLE_SIZE.value === 1370`（Global，不是函数） |
| 10 | 真机 | 第 15 节那些项逐个关掉 |
