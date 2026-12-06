# 项目配置指南

本库只处理**已经搬进内存的工程**：

- 配置文件内容：可以直接传对象，也可以传 JSON 字符串
- 源代码：`files[]` 里的 `content` 字符串
- 不读磁盘、不扫描目录、不展开 glob

---

## 1. 最小配置

```json
{
  "kind": "stc251-project",
  "v": 3,
  "name": "blinky",
  "target": "STC8H8K64U",
  "files": [
    {
      "path": "src/main.c",
      "content": "#include <STC8H.H>\nvoid main(void){ P0=1; while(1); }\n"
    }
  ]
}
```

调用：

```js
import { compileProject } from '@stc-toolchain/compiler';

const result = compileProject(configObject);
// 或
const result = compileProject(configJsonText);
```

> `files[].content` 是必需的。`path` 只是内存中的逻辑路径，用于诊断和 include 匹配，不会去磁盘读取。

---

## 2. 字段总表

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `kind` | string | 建议 | `"stc251-project"` | 工程类型标识；写错会报错 |
| `v` | number | 否 | `3` | 工程格式版本；支持 v1–v3 |
| `name` | string | 否 | `未命名工程` | 工程名 |
| `target` | string | 强烈建议 | `STC32G12K128` | 芯片型号，见 [`TARGETS.md`](./TARGETS.md) |
| `files` | array | 是 | — | 源文件列表；每项见 [§3](#3-files-文件列表) |
| `includePaths` | string[] | 否 | `[]` | 头文件搜索顺序；路径只用于匹配 `files` 中的头文件 |
| `defines` | array | 否 | `[]` | 宏定义，见 [§5](#5-defines-宏定义) |
| `libs` | array | 否 | `[]` | WC251LIB 库，见 [§6](#6-libs-库) |
| `compile` | object | 否 | `{}` | 高级编译选项，见 [§7](#7-高级编译选项) |
| `keilDevice` | string | 否 | — | 仅作迁移信息记录 |

---

## 3. `files` 文件列表

```json
{
  "files": [
    { "path": "src/main.c", "content": "..." },
    { "path": "include/board.h", "content": "..." },
    { "path": "lib/util.lib", "content": "{\"magic\":\"WC251LIB\",...}" },
    { "path": "src/old.c", "content": "...", "excluded": true }
  ]
}
```

| 键 | 类型 | 说明 |
| --- | --- | --- |
| `path` | string | 内存中的相对路径；不能是绝对路径，不能跳出工程目录 |
| `content` | string | 文件内容，**必须提供** |
| `excluded` | boolean | `true` 表示保留在工程里但不参与编译 |

文件类型按扩展名区分：

| 扩展名 | 作用 |
| --- | --- |
| `.c` | 编译单元；可以有多个 |
| `.h` / `.hpp` / `.inc` | 头文件；进入 include 映射，不单独编译 |
| `.lib` | WC251LIB 库；自动加入链接列表（仅 32 位目标） |
| 其他 | 忽略 |

不支持 `sources` / `headers` / glob。调用方负责把文件读成字符串后放进 `files`。

---

## 4. 头文件与 `includePaths`

搜索顺序：

1. 当前 `.c` 文件所在目录
2. `includePaths` 中的目录（按数组顺序）
3. `files` 中已加入的头文件（按文件名兜底匹配）
4. 编译器内置头文件（如 `STC8H.H`、`STC32G.H`、`8051.H`、`INTRINS.H`）

头文件名大小写不敏感。

```json
{
  "includePaths": ["include", "third_party/uart"],
  "files": [
    { "path": "include/board.h", "content": "..." },
    { "path": "third_party/uart/uart.h", "content": "..." }
  ]
}
```

注意：

- `includePaths` 只改变搜索顺序，不会读取目录
- 纯内存 API 不会自动补充 `includePaths` 里的文件；调用方必须自己把 `.h` 放进 `files`
- 32 位后端按 `includePaths` 顺序解析；8 位后端通过“工程内头文件”匹配，同名头文件建议只保留一个

---

## 5. `defines` 宏定义

```json
{
  "defines": [
    { "name": "F_CPU", "value": "24000000UL" },
    { "name": "BOARD_V2" },
    { "name": "UART_BAUD", "value": "115200" }
  ]
}
```

- `value` 省略等价于 `#define NAME`
- 复杂值（`UL`、表达式、字符串）请用字符串

JavaScript API 也可用简写：

```js
compile(files, { defines: ['F_CPU=24000000UL', 'BOARD_V2'] });
```

两种后端差异：

| 后端 | 实现 |
| --- | --- |
| MCS251 | 预处理器原生支持工程宏 |
| MCS51 | 编译前把 `#define` 前置到每个 `.c`，诊断行号自动减回 |

---

## 6. `libs` 库

仅支持 **32 位 MCS251** 目标。

构建：

```js
import { buildLibrary } from '@stc-toolchain/compiler';

const lib = buildLibrary(
  [{ path: 'src/util.c', content: 'int add(int a,int b){return a+b;}' }],
  { name: 'util', target: 'STC32G12K128' }
);
// lib.lib 是 WC251LIB JSON 字符串
```

引用方式 A：放进 `files`：

```json
{
  "files": [
    { "path": "src/main.c", "content": "..." },
    { "path": "lib/util.lib", "content": "{\"magic\":\"WC251LIB\",...}" }
  ]
}
```

方式 B：放在 `libs`：

```json
{
  "libs": [
    { "name": "util.lib", "text": "{\"magic\":\"WC251LIB\",...}" }
  ]
}
```

调用方仍需声明库函数，例如：

```c
extern int add(int a, int b);
```

---

## 7. 高级编译选项

`compile` 对象会原样传给后端。常用项：

| 键 | 类型 | 适用 | 说明 |
| --- | --- | --- | --- |
| `codeBase` | number | 251 | 代码起始物理地址 |
| `eepromSize` | number | 251 | EEPROM 预留字节数 |
| `eepromCode` | boolean | 251 | EEPROM 区按代码区布局 |
| `vecFollow` | boolean | 251 | 中断向量跟随 `codeBase` |
| `atomicRangeProtect` | boolean | 251 | 原子区保护 |
| `ptrMode` | `"16"` / `"24"` | 251 | 指针位宽 |
| `flashConstBase` | number | 251 | flash 常量基址 |
| `optimize` | boolean | 251 | 优化开关 |
| `keepUnusedFunctions` | boolean | 251 | 保留未引用函数 |

```json
{
  "compile": {
    "codeBase": 16711680,
    "eepromSize": 4096,
    "eepromCode": false,
    "vecFollow": false
  }
}
```

> 只有理解 flash 布局时才建议修改 `codeBase` / `flashConstBase` / `ptrMode`。

---

## 8. 完整示例

### 8.1 8 位多文件工程

```json
{
  "kind": "stc251-project",
  "v": 3,
  "name": "stc8h-blinky",
  "target": "STC8H8K64U",
  "includePaths": ["include"],
  "defines": [
    { "name": "BOARD_LED_PIN", "value": "0" }
  ],
  "files": [
    {
      "path": "src/main.c",
      "content": "#include <STC8H.H>\n#include \"board.h\"\nvoid main(void){ board_init(); while(1){ board_toggle(); } }\n"
    },
    {
      "path": "src/board.c",
      "content": "#include <STC8H.H>\n#include \"board.h\"\nvoid board_init(void){ P0=0xFF; }\nvoid board_toggle(void){ P0=(unsigned char)~P0; }\n"
    },
    {
      "path": "include/board.h",
      "content": "#ifndef BOARD_H\n#define BOARD_H\nvoid board_init(void);\nvoid board_toggle(void);\n#endif\n"
    }
  ]
}
```

### 8.2 32 位 + 库

```json
{
  "kind": "stc251-project",
  "v": 3,
  "name": "stc32g-app",
  "target": "STC32G12K128",
  "defines": [
    { "name": "LED_MASK", "value": "((unsigned char)0x55)" }
  ],
  "files": [
    {
      "path": "src/main.c",
      "content": "#include <STC32G.H>\nextern int add(int,int);\nvoid main(void){ P0=(unsigned char)add(1,2); while(1); }\n"
    },
    {
      "path": "lib/util.lib",
      "content": "{\"magic\":\"WC251LIB\",...}"
    }
  ]
}
```

---

## 9. 常见错误

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `文件 xxx 缺少 content` | 只给了 path | 调用方读取文件后写入 `content` |
| `本库只接受内存中的文件内容，不支持 sources/headers` | 用了文件系统字段 | 改成展开后的 `files[{path,content}]` |
| `文件路径不能跳出工程目录` | 用了 `../` 或绝对路径 | 改成工程内相对路径 |
| `找不到头文件 STC8H.H` | 型号选成 32 位或头文件名错 | 8 位用 `STC8H.H`，32 位用 `STC32G.H` |
| `未定义的标识符: XXX` | 宏/头文件/拼写问题 | 检查 `defines` 和 `files` 里的头文件 |
| `库文件头校验失败` | `.lib` 不是 WC251LIB | 用 `buildLibrary()` 重新生成 |
| 32 位下 `__interrupt(1)` 无法解析 | MCS251 只认 `interrupt` | 改成 `void isr(void) interrupt 1 {}` |
| `未知型号` | 型号名错误 | 用 `listTargets()` 查表 |

---

## 10. 校验

```js
import { normalizeProject } from '@stc-toolchain/compiler';

try {
  const project = normalizeProject(config);
  console.log(project.target, project.files.length);
} catch (err) {
  console.error(err.name, err.message);
}
```

`normalizeProject` 只做内存校验：不读文件、不写文件。
