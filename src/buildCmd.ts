import * as vscode from 'vscode';
import { formatMemory } from '@stc-toolchain/compiler';
import { getOutputChannel } from './outputChannel';
import { compileWorkspace } from './projectCompiler';

export function registerBuildCmd(context: vscode.ExtensionContext): void {
    const outputPanel = getOutputChannel();

    const buildCmd = vscode.commands.registerCommand('stc-ide.build', async (file: vscode.Uri) => {
        const target = file ?? vscode.window.activeTextEditor?.document.uri;
        if (!target) return;
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(target);
        if (!workspaceFolder) return;

        try {
            const configFile = vscode.Uri.joinPath(workspaceFolder.uri, 'stcide.json');
            const { result, workspaceFolder: compiledFolder } = await compileWorkspace(configFile);

            if (!result.success) {
                outputPanel.appendLine(result.error);
                outputPanel.show(true);
                void vscode.window.showErrorMessage(result.error);
                return;
            }

            const encoder = new TextEncoder();
            await Promise.all([
                vscode.workspace.fs.writeFile(
                    vscode.Uri.joinPath(compiledFolder.uri, 'output.hex'),
                    encoder.encode(result.hex)
                ),
                vscode.workspace.fs.writeFile(
                    vscode.Uri.joinPath(compiledFolder.uri, 'output.asm'),
                    encoder.encode(result.asm)
                ),
            ]);

            formatMemory(result).forEach((line) => outputPanel.appendLine(line));
            outputPanel.show(true);
            void vscode.window.showInformationMessage(vscode.l10n.t('buildSuccess'));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            outputPanel.appendLine(message);
            outputPanel.show(true);
            void vscode.window.showErrorMessage(message);
        }
    });

    context.subscriptions.push(buildCmd);
}
