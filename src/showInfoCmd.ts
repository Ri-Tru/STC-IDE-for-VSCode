import * as vscode from 'vscode';
import { getOutputChannel } from './outputChannel';
import { isBundledToolPlatform, resolveBundledTool, runCli } from './runCli';

async function getToolVersion(
    context: vscode.ExtensionContext,
    name: string,
    args: string[],
    pattern: RegExp
): Promise<string> {
    if (!isBundledToolPlatform()) return 'not found';

    const executable = resolveBundledTool(context, name);
    if (!executable) return 'not found';

    let result: Awaited<ReturnType<typeof runCli>>;
    try {
        result = await runCli(executable, args, { timeoutMs: 10000 });
    } catch (error) {
        console.error(`Failed to run ${executable}`, error);
        return 'unknown';
    }

    const output = `${result.stdout}\n${result.stderr}`;
    const match = output.match(pattern);
    if (match) return match[1];

    if (result.code !== 0) {
        console.error(`Failed to read version from ${executable}`, result.stderr);
    }
    return 'unknown';
}

async function getNewispVersion(context: vscode.ExtensionContext): Promise<string> {
    return getToolVersion(
        context,
        'newisp.exe',
        ['version'],
        /newisp\s+([^\s]+)/i
    );
}

async function getStcgalVersion(context: vscode.ExtensionContext): Promise<string> {
    // stcgal 没有专门的 --version；-h 的 usage 头部包含 "stcgal <version>"。
    return getToolVersion(
        context,
        'stcgal.exe',
        ['-h'],
        /stcgal\s+([0-9][^\s]*)/i
    );
}

async function getStcToolchainVersion(): Promise<string> {
    let version: string = 'unknown';
    try {
        version = require('@stc-toolchain/compiler/package.json').version;
    } catch (err) {
        console.error('Failed to get info of stc-toolchain', err);
    }
    return version;
}

export function registerShowInfoCmd(context: vscode.ExtensionContext): void {
    const showInfoCmd = vscode.commands.registerCommand('stc-ide.showInfo', async () => {
        const panel = getOutputChannel();
        panel.appendLine('STC IDE for VSCode');
        panel.appendLine(`version: ${context.extension.packageJSON.version}`);
        panel.appendLine(`stc-toolchain version: ${await getStcToolchainVersion()}`);
        panel.appendLine(`newisp version: ${await getNewispVersion(context)}`);
        panel.appendLine(`stcgal version: ${await getStcgalVersion(context)}`);
        panel.appendLine(vscode.l10n.t('issueAt'));
        panel.appendLine(vscode.l10n.t('includeInfoWhenFillingIssue'));
        panel.show(true);
    });

    context.subscriptions.push(showInfoCmd);
}
