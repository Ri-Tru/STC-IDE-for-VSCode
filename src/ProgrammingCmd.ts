import * as vscode from 'vscode';
import { existsSync } from 'node:fs';
import { selectDevice } from './linkStatusBarItem';
import { getOutputChannel } from './outputChannel';
import { isBundledToolPlatform, resolveBundledTool, runCli } from './runCli';

const PROGRAMMING_FILE = 'output.hex';

function resolveWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
        const folder = vscode.workspace.getWorkspaceFolder(activeEditor.document.uri);
        if (folder) return folder;
    }
    return vscode.workspace.workspaceFolders?.[0];
}

export function registerProgrammingCmd(context: vscode.ExtensionContext): void {
    const output = getOutputChannel();

    const command = vscode.commands.registerCommand('stc-ide.programming', async () => {
        if (!isBundledToolPlatform()) {
            void vscode.window.showErrorMessage(vscode.l10n.t('programmingUnsupported'));
            return;
        }

        const cli = resolveBundledTool(context, 'newisp.exe');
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
            const result = await vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t('programmingRunning'),
                    cancellable: true,
                },
                (_progress, token) => runCli(
                    cli,
                    ['burn', hexUri.fsPath, ...transportArgs],
                    {
                        cwd: workspaceFolder.uri.fsPath,
                        output,
                        token,
                    }
                )
            );

            if (result.cancelled) {
                output.appendLine(vscode.l10n.t('programmingCancelled'));
                return;
            }

            const exitCode = result.code ?? 1;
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
