# @stc-toolchain/compiler

纯内存的 STC 8051 / MCS251 C 编译器库。

输入只有两样东西：

1. **源代码文件内容**（路径 + 字符串）
2. **工程配置内容**（对象，或配置文件 JSON 字符串）

输出也只有内存中的结果：`hex`、`asm`、`memReport`、`errors`、`warnings`。

不读文件、不写文件、没有 CLI、没有 Node 专用入口、没有全局状态。可以在 Node、浏览器、Web Worker、VSCode 扩展宿主里直接调用。

- 内置 195 个 STC 型号、器件头文件、内存/栈报告
- 支持 8 位 **MCS51**（STC8/STC89C 等）和 32 位 **MCS251**（STC32G/AI8051U）
- 支持 32 位 WC251LIB 库的构建与链接
- ESM 主入口 import 闭包中没有任何 `node:` 内置模块

---

## 安装

```bash
npm install @stc-toolchain/compiler
# monorepo 本地：npm install ../../packages/compiler
```

要求 Node.js ≥ 18.17（仅作为 JavaScript 运行时；库本身不依赖 Node API）。

### 模块格式

同时提供 ESM 和 CommonJS：

```js
// ESM
import { compileProject } from '@stc-toolchain/compiler';

// CommonJS
const { compileProject } = require('@stc-toolchain/compiler');
```

- ESM 走 `src/index.js`
- CJS 走 `dist/index.cjs`（预构建）
- 类型声明统一为 `src/index.d.ts`

### 从 tarball 安装

不想用 `file:` 目录依赖时，直接打包安装：

```bash
cd packages/compiler
npm run pack:release
# 生成 release/stc-toolchain-compiler.tgz

cd ../../你的扩展项目
npm install ../../stc-toolchain/packages/compiler/release/stc-toolchain-compiler.tgz
```

文件名固定为 `stc-toolchain-compiler.tgz`，版本号写在 tarball 内部的 `package.json` 里。  
这样扩展的依赖路径不需要随版本变化；更新库后重新执行 `npm install --force` 即可刷新。

---

## 用法

### 方式一：直接传源码和配置

```js
import { compile } from '@stc-toolchain/compiler';

const result = compile(
  [
    {
      path: 'src/main.c',
      content: '#include <STC8H.H>\nvoid main(void){P0=1;while(1);}',
    },
    {
      path: 'include/board.h',
      content: '#define BOARD_LED 0',
    },
  ],
  {
    target: 'STC8H8K64U',
    includePaths: ['include'],
    defines: [{ name: 'F_CPU', value: '24000000UL' }],
  }
);

if (!result.success) {
  console.error(result.error);
} else {
  console.log(result.hex);       // Intel HEX
  console.log(result.memReport); // 内存/栈报告
}
```

### 方式二：传一个完整的工程对象

```js
import { compileProject } from '@stc-toolchain/compiler';

const result = compileProject({
  kind: 'stc251-project',
  v: 3,
  name: 'blinky',
  target: 'STC8H8K64U',
  files: [
    { path: 'src/main.c', content: '...' },
    { path: 'include/board.h', content: '...' },
  ],
  includePaths: ['include'],
  defines: [{ name: 'F_CPU', value: '24000000UL' }],
});
```

### 方式三：传配置文件 JSON 字符串

```js
import fs from 'node:fs';
import { compileProject } from '@stc-toolchain/compiler';

// 文件读取由调用方完成；库只接收字符串
const configText = fs.readFileSync('project.stcproj.json', 'utf8');

const result = compileProject(configText); // 或编译前把 files[].content 填好
```

> 配置文件里的每个 `files[]` 都必须带 `content`。  
> 本库不会把 `path` 当成磁盘路径去读取，也不会展开 `sources` / `headers` / glob。

---

## 输出结果

```js
{
  success: true,
  ok: true,

  target: 'STC8H8K64U',
  targetName: 'STC8H8K64U',
  isa: 'mcs51',        // 'mcs51' | 'mcs251'
  isa51: true,

  hex: ':10000000020003...',  // Intel HEX 文本
  asm: '; STC8 8 位 8051 后端...',
  memReport: { ... },         // code/data/idata/xdata/stack

  errors: [],
  warnings: [],
  notes: [],
  sourceFiles: ['src/main.c'],
  prunedFiles: [],

  // 失败时：
  // success: false,
  // error: '完整中文诊断（含行号与修复建议）'
}
```

- 编译失败**不抛异常**，返回 `{ success:false, error }`。
- 参数/配置错误会抛 `CompileInputError` / `ProjectConfigError`。
- 需要二进制时调用纯函数 `hexToBinary(result.hex)`，返回 `Uint8Array`。

---

## 工程配置

最小配置：

```json
{
  "kind": "stc251-project",
  "v": 3,
  "name": "blinky",
  "target": "STC8H8K64U",
  "files": [
    { "path": "src/main.c", "content": "..." }
  ]
}
```

完整字段、头文件规则、宏、库、高级选项见上游包内文档：

- `docs/PROJECT_CONFIG.md`：项目配置文件指南
- `docs/project.schema.json`：JSON Schema
- `docs/API.md`：JavaScript API
- `docs/TARGETS.md`：型号一览
- `docs/EXTRACTION.md`：编译器抽离说明

> 这些上游文档在 tarball 包内，未解压到本仓库；需要时从 `3rd/stc-toolchain-compiler.tgz` 中查看。

---

## 目录结构

```
src/
  compiler.js      # 编译调度：预处理 → 裁剪 → 双后端 → 结果归一化
  project.js       # 内存工程配置规范化（要求 files[].content）
  targets.js       # 型号数据库
  report.js        # 内存/诊断格式化
  vendor.js        # 编译器内核稳定入口
  index.js         # 唯一公共 API
vendor/stc-cc/     # 抽离出的编译器 chunk
docs/              # 文档
test/              # 纯内存用例
```

---

## 常用 API

```js
import {
  compile,
  compileProject,
  preprocess,
  buildLibrary,
  hexToBinary,
  listTargets,
  resolveTarget,
  formatMemory,
  collectDiagnostics,
} from '@stc-toolchain/compiler';
```

---

## 测试

```bash
npm test
```

15 个纯内存 ESM 用例 + 2 个 CJS 冒烟用例，不需要临时文件或磁盘工程。

---

## 已知限制

- 本库不负责文件系统、路径解析、glob、工程目录扫描；这些由调用方完成。
- 8 位 8051 目标不支持 `.lib` 链接；请直接编译 `.c`。
- 编译器内核是压缩产物；升级离线包后需同步替换 `vendor` 并跑测试。
- 产物是 Intel HEX，不包含 STC-ISP 下载协议。
- 内核来自用户提供的 STC IDE 离线包，请遵循原软件许可。

---

## 许可

本仓库的封装代码为 MIT。`vendor/stc-cc/chunks` 中的编译器代码版权归原软件作者/发布方所有。
