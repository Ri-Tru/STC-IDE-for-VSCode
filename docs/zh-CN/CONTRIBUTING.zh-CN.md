# 贡献指南

[English](../../CONTRIBUTING.md) | 简体中文

## 开发

```bash
npm install
npm run compile
```

在 VS Code 中按 `F5` 启动扩展开发宿主；`npm run watch` 可监听 TypeScript 编译。

## 分支

- 开发统一在 `dev` 分支进行，`main` 保持稳定。
- 从 `dev` 创建功能分支，PR 提交到 `dev`。
- 不要直接在 `main` 上提交功能开发。

## 约定

- TypeScript 使用 4 空格缩进，JSON / Markdown 使用 2 空格。
- 新增用户可见文案时，同步更新 `l10n/bundle.l10n*.json` 和 `package.nls*.json`。
- CLI 的启动、输出转发、超时/取消统一走 `src/runCli.ts`，不要在命令模块里重复实现。
- 新增命令时，在 `package.json` 的 `contributes.commands` 声明，并在 `src/extension.ts` 注册。
- 不提交 `out/`、`node_modules/`、`ref/` 等生成目录。

## 提交

1. 从 `dev` 创建分支，不要从 `main` 开始。
2. 保持提交职责单一，说明做了什么、为什么。
3. 提交前运行 `npm run compile` 和 `npm run test:unit`。
4. PR 描述中说明验证方式和已知限制，并提交到 `dev`。

## 许可证

本项目使用 GPL-3.0-or-later。提交代码即表示同意以相同许可证分发。
