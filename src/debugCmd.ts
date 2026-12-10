import * as vscode from 'vscode';
import { StcDebugAdapter } from './debugAdapter';

function resolveWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
        const folder = vscode.workspace.getWorkspaceFolder(activeEditor.document.uri);
        if (folder) return folder;
    }
    return vscode.workspace.workspaceFolders?.[0];
}

export function registerDebugCmd(context: vscode.ExtensionContext): void {
    const factory = vscode.debug.registerDebugAdapterDescriptorFactory('stc-8051', {
        createDebugAdapterDescriptor: () => {
            return new vscode.DebugAdapterInlineImplementation(new StcDebugAdapter(context));
        },
    });

    const command = vscode.commands.registerCommand('stc-ide.debug', async () => {
        const workspaceFolder = resolveWorkspaceFolder();
        if (!workspaceFolder) {
            void vscode.window.showErrorMessage(vscode.l10n.t('debugNoWorkspace'));
            return;
        }

        const configFile = vscode.Uri.joinPath(workspaceFolder.uri, 'stcide.json');
        const started = await vscode.debug.startDebugging(workspaceFolder, {
            type: 'stc-8051',
            request: 'launch',
            name: 'STC Debug',
            program: configFile.fsPath,
            stopOnEntry: true,
        });
        if (!started) {
            void vscode.window.showErrorMessage(
                vscode.l10n.t('debugFailed', 'Unable to start debug session')
            );
        }
    });

    context.subscriptions.push(factory, command);
}
