import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const TOOL_DIRECTORY = ['assets', 'bin', 'win32-x64'] as const;

/** 当前是否支持内置的 win32-x64 工具。 */
export function isBundledToolPlatform(): boolean {
    return process.platform === 'win32' && process.arch === 'x64';
}

/** 解析 assets/bin/win32-x64 下的内置工具路径。 */
export function resolveBundledTool(
    context: vscode.ExtensionContext,
    name: string
): string | undefined {
    const toolUri = vscode.Uri.joinPath(context.extensionUri, ...TOOL_DIRECTORY, name);
    return existsSync(toolUri.fsPath) ? toolUri.fsPath : undefined;
}

export interface RunCliOptions {
    cwd?: string;
    output?: vscode.OutputChannel;
    token?: vscode.CancellationToken;
    timeoutMs?: number;
}

export interface RunCliResult {
    /** 进程退出码；被取消时为 undefined。 */
    code: number | undefined;
    stdout: string;
    stderr: string;
    cancelled: boolean;
}

/**
 * 启动内置 CLI，实时转发输出（可选）并收集 stdout/stderr。
 *
 * 超时只会结束进程；取消会标记 cancelled 并结束进程。
 */
export function runCli(
    executable: string,
    args: string[],
    options: RunCliOptions = {}
): Promise<RunCliResult> {
    return new Promise((resolve, reject) => {
        if (options.token?.isCancellationRequested) {
            resolve({ code: undefined, stdout: '', stderr: '', cancelled: true });
            return;
        }

        let stdout = '';
        let stderr = '';
        let cancelled = false;
        let settled = false;
        let timer: NodeJS.Timeout | undefined;
        let cancellation: vscode.Disposable | undefined;

        const child = spawn(executable, args, {
            cwd: options.cwd,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        const finish = (code: number | undefined) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            cancellation?.dispose();
            resolve({ code, stdout, stderr, cancelled });
        };

        child.stdout?.setEncoding('utf8');
        child.stderr?.setEncoding('utf8');
        child.stdout?.on('data', (chunk: string) => {
            stdout += chunk;
            options.output?.append(chunk);
        });
        child.stderr?.on('data', (chunk: string) => {
            stderr += chunk;
            options.output?.append(chunk);
        });

        child.on('error', (error) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            cancellation?.dispose();
            reject(error);
        });

        child.on('close', (code) => {
            finish(cancelled ? undefined : code ?? 1);
        });

        if (options.timeoutMs !== undefined) {
            timer = setTimeout(() => child.kill(), options.timeoutMs);
        }

        cancellation = options.token?.onCancellationRequested(() => {
            cancelled = true;
            child.kill();
        });
    });
}
