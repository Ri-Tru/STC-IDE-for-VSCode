import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';

const CONFIG_FILE_PATTERN = /\.stcproj\.json$/i;
let configFileUri: vscode.Uri | undefined;

export function registerEditConfigCmd(context: vscode.ExtensionContext): void {
    const editConfigUiCmd = vscode.commands.registerCommand("stc-ide.editConfigUI", async () => {
        const uri = vscode.window.activeTextEditor?.document.uri;
        if (!uri || !CONFIG_FILE_PATTERN.test(uri.path)) {
            vscode.window.showErrorMessage(vscode.l10n.t('openProjectConfig'));
            return;
        }

        configFileUri = uri;
        const panel = vscode.window.createWebviewPanel(
            'stcProjectConfig',
            vscode.l10n.t('projectConfig'),
            vscode.ViewColumn.Active,
            { enableScripts: true, localResourceRoots: [] }
        );
        panel.iconPath = new vscode.ThemeIcon("wand", new vscode.ThemeColor("terminal.ansiBlue"));
        context.subscriptions.push(panel);

        const messages = panel.webview.onDidReceiveMessage(async (message: unknown) => {
            if (!isRecord(message) || typeof message.command !== 'string') return;

            try {
                if (message.command === 'getConfig') {
                    const document = await vscode.workspace.openTextDocument(uri);
                    const config = parseConfig(document.getText());
                    await panel.webview.postMessage({ command: 'loadConfig', data: config });
                } else if (message.command === 'saveConfig') {
                    if (!isRecord(message.data)) throw new Error('Invalid configuration data.');
                    await saveConfig(uri, message.data);
                    await panel.webview.postMessage({ command: 'saveSuccess' });
                }
            } catch (error) {
                await panel.webview.postMessage({
                    command: 'showError',
                    message: error instanceof Error ? error.message : String(error)
                });
            }
        });
        panel.onDidDispose(() => messages.dispose());

        try {
            const htmlUri = vscode.Uri.joinPath(context.extensionUri, 'assets', 'configUI.html');
            const html = new TextDecoder().decode(await vscode.workspace.fs.readFile(htmlUri));
            const nonce = randomBytes(16).toString('base64');
            panel.webview.html = html
                .replace('{{cspSource}}', panel.webview.cspSource)
                .replace(/\{\{nonce\}\}/g, nonce);
        } catch (error) {
            panel.dispose();
            vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
        }
    });

    const editConfigFileCmd = vscode.commands.registerCommand("stc-ide.editConfigFile", async () => {
        if (configFileUri === undefined) return;
        const document = await vscode.workspace.openTextDocument(configFileUri);
        await vscode.window.showTextDocument(document);
    })

    context.subscriptions.push(editConfigUiCmd, editConfigFileCmd);
}

async function saveConfig(uri: vscode.Uri, values: Record<string, unknown>): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const config = { ...parseConfig(document.getText()), ...values };
    const contents = `${JSON.stringify(config, null, 2)}\n`;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), contents);

    if (!await vscode.workspace.applyEdit(edit) || !await document.save()) {
        throw new Error('Could not save project configuration.');
    }
}

function parseConfig(text: string): Record<string, unknown> {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) throw new Error('Project configuration must be a JSON object.');
    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}