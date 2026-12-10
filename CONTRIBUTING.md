# Contributing

English | [简体中文](docs/zh-CN/CONTRIBUTING.zh-CN.md)

## Development

```bash
npm install
npm run compile
```

Press `F5` in VS Code to launch the Extension Development Host. Use `npm run watch` for incremental TypeScript builds.

## Branching

- All development happens on the `dev` branch. `main` is kept stable.
- Create feature branches from `dev` and open pull requests against `dev`.
- Do not commit feature work directly to `main`.

## Conventions

- 4 spaces for TypeScript, 2 spaces for JSON / Markdown.
- When adding user-visible text, update both `l10n/bundle.l10n*.json` and `package.nls*.json`.
- Use `src/runCli.ts` for CLI process handling (output, timeout, cancellation); do not duplicate it in commands.
- Declare new commands in `package.json` under `contributes.commands` and register them in `src/extension.ts`.
- Do not commit `out/`, `node_modules/`, `ref/`, or other generated directories.

## Submitting

1. Branch from `dev`, not `main`.
2. Keep commits focused and explain what changed and why.
3. Run `npm run compile` and `npm run test:unit` before submitting.
4. Describe verification and known limitations in the PR, and target `dev`.

## License

This project is licensed under GPL-3.0-or-later. By contributing, you agree to distribute your changes under the same license.
