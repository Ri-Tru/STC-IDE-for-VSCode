import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { selectDevice } from './linkStatusBarItem';
import { getOutputChannel } from './outputChannel';

const CLI_RELATIVE_PATH = ['assets', 'bin', 'win32-x64', 'newisp.exe'] as const;
const PROGRAMMING_FILE = 'output.hex';

function resolveBundledCli(context: vscode.ExtensionContext): string | undefined {
    const cliUri = vscode.Uri.joinPath(context.extensionUri, ...CLI_RELATIVE_PATH);
    return existsSync(cliUri.fsPath) ? cliUri.fsPath : undefined;
}

function resolveWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
        const folder = vscode.workspace.getWorkspaceFolder(activeEditor.document.uri);
        if (folder) return folder;
    }
    return vscode.workspace.workspaceFolders?.[0];
}

function runCli(
    executable: string,
    args: string[],
    cwd: string,
    output: vscode.OutputChannel,
    token: vscode.CancellationToken
): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
        if (token.isCancellationRequested) {
            resolve(undefined);
            return;
        }

        let cancelled = false;
        let settled = false;
        let cancellation: vscode.Disposable | undefined;

        const child = spawn(executable, args, {
            cwd,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        const finish = (exitCode: number | undefined) => {
            if (settled) return;
            settled = true;
            cancellation?.dispose();
            resolve(exitCode);
        };

        child.stdout?.setEncoding('utf8');
        child.stderr?.setEncoding('utf8');
        child.stdout?.on('data', (chunk: string) => output.append(chunk));
        child.stderr?.on('data', (chunk: string) => output.append(chunk));

        child.on('error', (error) => {
            if (settled) return;
            settled = true;
            cancellation?.dispose();
            reject(error);
        });

        child.on('close', (code) => {
            finish(cancelled ? undefined : code ?? 1);
        });

        cancellation = token.onCancellationRequested(() => {
            cancelled = true;
            output.appendLine(vscode.l10n.t('programmingCancelled'));
            child.kill();
        });
    });
}

export function registerProgrammingCmd(context: vscode.ExtensionContext): void {
    const output = getOutputChannel();

    const command = vscode.commands.registerCommand('stc-ide.programming', async () => {
        if (process.platform !== 'win32' || process.arch !== 'x64') {
            void vscode.window.showErrorMessage(vscode.l10n.t('programmingUnsupported'));
            return;
        }

        const cli = resolveBundledCli(context);
        if (!cli) {
            void vscode.window.showErrorMessage(vscode.l10n.t('programmingCliMissing'));
            return;
        }

        const workspaceFolder = resolveWorkspaceFolder();
        if (!workspaceFolder) {
            void vscode.window.showErrorMessage(vscode.l10n.t('programmingNoWorkspace'));
            return;
        }

        const hexUri = vscode.Uri.joinPath(workspaceFolder.uri, PROGRAMMING_FILE);
        if (!existsSync(hexUri.fsPath)) {
            void vscode.window.showErrorMessage(vscode.l10n.t('programmingNoHex'));
            return;
        }

        const device = await selectDevice(context, { ispOnly: true });
        if (!device) return;

        const transportArgs = device.transport === 'usb'
            ? ['-h']
            : ['-d', device.port];

        output.appendLine("");
        output.appendLine(`> ${cli} burn "${hexUri.fsPath}" ${transportArgs.join(' ')}`);
        output.show(true);

        try {
            const exitCode = await vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t('programmingRunning'),
                    cancellable: true,
                },
                (_progress, token) => runCli(
                    cli,
                    ['burn', hexUri.fsPath, ...transportArgs],
                    workspaceFolder.uri.fsPath,
                    output,
                    token
                )
            );

            if (exitCode === undefined) return;

            if (exitCode === 0) {
                void vscode.window.showInformationMessage(vscode.l10n.t('programmingSuccess'));
            } else {
                void vscode.window.showErrorMessage(
                    vscode.l10n.t('programmingFailed', exitCode)
                );
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            output.appendLine(message);
            void vscode.window.showErrorMessage(
                vscode.l10n.t('programmingSpawnFailed', message)
            );
        }
    });

    context.subscriptions.push(command);
}
