/**
 * 在 CommonJS 扩展宿主中加载 ESM-only 包。
 *
 * TypeScript 的 `module: commonjs` 会把动态 `import()` 降级成 `require()`，
 * 这里用原生 `import()` 保留 ESM 加载语义。
 */
const nativeImport = new Function(
    'specifier',
    'return import(specifier)'
) as (specifier: string) => Promise<unknown>;

export function importEsm<T>(specifier: string): Promise<T> {
    return nativeImport(specifier) as Promise<T>;
}
