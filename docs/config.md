# 工程配置

`*.stcproj.json` 是唯一的工程级配置文件，决定**编译目标、编码、内存布局、编译选项、产物路径和参与编译的文件集合**。

## 文件位置与加载

- 文件名为 `*.stcproj.json`（配置版本 `1`）
- 在 VS Code 中打开配置文件后，点击编辑器标题栏的“在 UI 中编辑配置”即可打开可视化编辑器；保存会直接更新该配置文件，未展示的未知字段会保留。

最小可用配置（其余取默认值）：

```json
{
  "target": "AI8051U"
}
```

## 完整默认配置

```json
{
  "name": "myproj",
  "target": "STC32G12K128",
  "stringEncoding": "gb2312",
  "sourceEncoding": "auto",
  "eepromSize": 1024,
  "codeBase": "FF:0000",
  "eepromCode": false,
  "vecFollow": false,
  "atomicRangeProtect": false,
  "ptrMode": "24",
  "mathLib": null,
  "keepUnusedFunctions": false,
  "optimize": true,
  "atomicProtect": true,
  "outDir": "build",
  "hexName": "output.hex",
  "asmName": "output.asm",
  "reportName": "output.json",
  "include": ["."],
  "exclude": [],
  "files": null,
  "libs": []
}
```

## 配置项

### 工程信息

| 配置项 | 默认值 | 类型 / 取值 | 说明 |
| --- | --- | --- | --- |
| `$schema` | `"stc-cc/project@1"` | string | 仅供编辑器提示；`init` 不写入，运行时也不参与构建 |
| `name` | `"project"` | 非空 string | 工程名，用于输出与 `init` 生成的 `main.c` 注释；`init` 默认取目录名 |
| `target` | `"STC32G12K128"` | `STC32G12K128` / `STC32G8K64` / `AI8051U` / `STC32G144K246` | 目标型号；构建时与运行时型号表比对，未知型号直接报错并列出可用型号（`stc-cc targets` 可查） |

### 编码

| 配置项 | 默认值 | 类型 / 取值 | 说明 |
| --- | --- | --- | --- |
| `stringEncoding` | `"gb2312"` | 非空 string | **字符串字面量**写入 flash 的编码（编译器侧）；与 IDE 一致才能逐字节相同 |
| `sourceEncoding` | `"auto"` | `auto` / `utf-8` / `utf8` / `gb2312` / `gbk` / `gb18030` / `cp936` / `utf-16le` | **源文件解码**方式；`auto` = 先看 BOM，再试严格 UTF-8，失败则按 GBK |

### 内存与地址

| 配置项 | 默认值 | 类型 / 取值 | 说明 |
| --- | --- | --- | --- |
| `eepromSize` | `1024` | 整数 `0..65535` | 用户 EEPROM 大小（字节） |
| `codeBase` | `"FF:0000"` | `"FF:0000"`、`"0xFF0000"` 或 24 位整数 | 代码基址；解析失败静默回退 `0xFF0000` |
| `eepromCode` | `false` | bool | EEPROM 区是否放代码（与 IDE 界面同名） |
| `vecFollow` | `false` | bool | 中断向量跟随（IDE 同名） |
| `atomicRangeProtect` | `false` | bool | 原子区间保护（IDE 同名，默认关） |

### 编译选项

| 配置项 | 默认值 | 类型 / 取值 | 说明 |
| --- | --- | --- | --- |
| `ptrMode` | `"24"` | `"16"` / `"24"` / `"32"`（也接受数字） | 指针宽度模式；其他值回退 `"24"` |
| `mathLib` | `null` | `null` / `"mdu32"` / `"soft"` | `null` 表示用型号默认库；只接受 `mdu32` / `soft`，其他值会告警 |
| `keepUnusedFunctions` | `false` | bool | 保留未引用函数 |
| `optimize` | `true` | bool | 优化开关 |
| `atomicProtect` | `true` | bool | 原子保护（默认开） |

### 产物路径

路径均相对工程根（建议保持相对路径，便于整目录移动）。

| 配置项 | 默认值 | 类型 | 说明 |
| --- | --- | --- | --- |
| `outDir` | `"build"` | 非空 string | 输出目录；扫描源文件时自动跳过 |
| `hexName` | `"output.hex"` | 非空 string | 烧录用 Intel HEX；缺 `.hex` 后缀会自动补 |
| `asmName` | `"output.asm"` | 非空 string | 反汇编清单；缺 `.asm` 自动补；DAP `disassemble` 也读它 |
| `reportName` | `"output.json"` | 非空 string | 内存/符号/行号表/全局变量报告；缺 `.json` 自动补；DAP 调试信息源 |

### 源文件收集

| 配置项 | 默认值 | 类型 | 说明 |
| --- | --- | --- | --- |
| `include` | `["."]` | 非空字符串数组 | 目录会**递归**收集 `.c` / `.h` / `.lib`；也可直接写单个文件；目录不存在时报错 |
| `exclude` | `[]` | 字符串数组 | 排除规则：精确相对路径、目录前缀（区分大小写），或含 `*` / `?` / `**` 的通配（通配匹配大小写不敏感）；同样作用于 `files` 列出的文件 |
| `files` | `null` | `null` 或字符串数组 | 显式文件列表（相对工程根，用 `/` 分隔）；列出的文件不存在时报错；**数组顺序不影响结果**（见下节） |
| `libs` | `[]` | 字符串数组 | 追加额外 `.lib`；**仅在 `files: null`（扫描模式）下生效** |

## 文件收集规则

`files: null` 时按 `include` 扫描：

1. `include` 中的目录递归遍历，只收 `.c` / `.h` / `.lib`；
2. 自动跳过隐藏目录（`.` 开头）和 `build` / `dist` / `out` / `node_modules` / `.git` / `.svn` / `.hg`（按目录名、大小写不敏感）；
3. 扫描时跳过 `outDir` 下的内容（`outDir` 为相对路径时）；
4. 递归深度上限 32 层；
5. 最后把文件路径按**大小写敏感的字典序**排序后交给编译器。

因此 `files` 只决定“收集哪些文件”，**其数组顺序不会改变 HEX**；同一文件集合总得到同一排布（另有确定性用例覆盖）。

`files` 非 `null` 时：

- 只使用列表中的文件，不再扫描 `include`；
- 列表中的文件仍受 `exclude` 过滤；
- 任意一项不存在 → 构建直接报错，并列出缺失路径；
- `libs` 不再追加（需要额外库时改回扫描模式，或把 `.lib` 写进 `files`）。

## 校验与容错

- **布尔值**接受 `true` / `false` / `"true"` / `"false"` / `1` / `0`；其他值 → 警告并回退默认。
- **未知配置项**：产生 `warning: 未知配置项：xxx`，该字段不参与构建。
- **类型错误**大多数是“警告 + 回退默认值”，构建继续；例外是会让构建无法进行的错误：
  - `target` 不在型号表中；
  - `include` 目录不存在；
  - `files` 中列出的文件不存在；
  - 工程中没有可编译的 `.c` 文件。
- 配置告警在 `build` / `clean` 等命令执行时打到 stderr，前缀 `warning:`。
- `doctor` 会报告配置文件位置与加载状态。

## 命令行覆盖

以下参数只在本次命令生效，不写回 `stc-ide.json`：

| 参数 | 覆盖 |
| --- | --- |
| `--target <型号>` | `target` |
| `--out-dir <目录>` / `--out <目录>` | `outDir` |
| `--encoding <编码>` | `stringEncoding` |
| `--source-encoding <编码>` | `sourceEncoding` |
| `--math-lib <mdu32\|soft>` | `mathLib` |
| `--ptr-mode <16\|24\|32>` | `ptrMode` |
| `--eeprom-size <n>` | `eepromSize`（额外做 `0..65535` 校验，非法以退出码 2 结束） |
| `--code-base <FF:0000>` | `codeBase` |
| `--no-optimize` | `optimize = false` |
| `--keep-unused` | `keepUnusedFunctions = true` |
| `--atomic-protect` / `--no-atomic-protect` | `atomicProtect` 开 / 关 |
| `--hex-name <名>` | `hexName` |
| `--config <文件>` | 改用指定配置文件 |

注意：

- `--name` 只对 `init` 生效，不会修改已有配置；
- `asmName` / `reportName` / `include` / `exclude` / `files` / `libs` **没有**命令行覆盖，必须改配置文件。

## 常见配置示例

### 标准单目录工程

```json
{
  "name": "blink",
  "target": "STC32G12K128",
  "include": ["src"],
  "exclude": ["src/vendor/**"],
  "outDir": "build"
}
```

### 多目录、显式文件列表

```json
{
  "name": "pwm",
  "target": "AI8051U",
  "codeBase": "FF:0000",
  "eepromSize": 2048,
  "files": [
    "src/main.c",
    "src/pwm.c",
    "lib/fixed.lib"
  ],
  "outDir": "build"
}
```

### 中文源码 / 字符串

```json
{
  "sourceEncoding": "gbk",
  "stringEncoding": "gb2312"
}
```

## 常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| `warning: 配置项 eepromSize 需要 0..65535 的整数` | 值越界或不是整数，已回退 `1024` |
| `warning: mathLib 只能是 mdu32 或 soft` | 拼写错误；该值不应使用，改为 `mdu32` / `soft` 或 `null` |
| `include 目录不存在` | 路径相对工程根，检查拼写与 `include` 数组 |
| `配置 files 中列出的文件不存在` | 列表中的路径必须真实存在，且用 `/` 分隔 |
| `工程中没有可编译的 .c 文件` | 检查 `include` / `exclude` / `files`，或源文件扩展名 |
| HEX 与网页 IDE 不一致 | 见 [compiler.md](compiler.md) 的确定性说明：构建版本、文件集合、编码三者一致 |

另见：[getting-started.md](getting-started.md)（首个工程）、[compiler.md](compiler.md)（型号与编译选项）、[cli.md](cli.md)（命令行参数）。
