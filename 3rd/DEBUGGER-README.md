# @stc-toolchain/debugger

STC 调试信息契约，以及“编译器结果 → 统一 DebugInfo”的转换层。

它不绑定具体编译器，也不绑定具体调试器：

- `@stc-toolchain/compiler` 的结果可以转成 `DebugInfo`
- SDCC / IAR / Keil 适配器也可以转成同一个 `DebugInfo`
- DAP Adapter 只消费 `DebugInfo`

## 使用

```js
import { compileProject } from '@stc-toolchain/compiler';
import { buildDebugInfo, sourceAt } from '@stc-toolchain/debugger';

const result = compileProject(project);
const info = buildDebugInfo(result);

const line = sourceAt(info, pc);
console.log(line?.file, line?.line);
```

## DebugInfo

```ts
interface DebugInfo {
  version: 1;
  target: string;
  isa: string;
  completeness: string;
  lines: Array<{ addr; addrPhys; file; line; text }>;
  functions: Array<{ name; startAddr; endAddr; size; kind }>;
  variables: Array<{ name; type; scope; space; address; size }>;
  globals: VariableInfo[];
  stack: unknown | null;
  sourceFiles: string[];
}
```

## 当前能力

| 编译器 | 行表 | 函数 | 全局变量 | 局部变量/栈帧 |
| --- | --- | --- | --- | --- |
| `@stc-toolchain/compiler` 8051 | ✅ | ✅ | ✅ | 部分（地址/scope，无 live range） |
| `@stc-toolchain/compiler` 251 | ✅ | ❌ | ✅ | ❌ |

251 的函数/局部变量/栈帧需要当前编译器后端补调试信息；旧编译器源码不参与。

## 下一步

- DAP Adapter：把 `DebugInfo` + `@stc-toolchain/device` 映射成 VSCode 调试协议
- SDCC ELF/DWARF adapter
- 251 后端调试信息增强
