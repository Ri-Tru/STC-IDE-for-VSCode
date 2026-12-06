import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';

const VIEW_TYPE = 'stc-ide.configEditor';
const HTML_RELATIVE_PATH = ['assets', 'configUI.html'] as const;

let configFileUri: vscode.Uri | undefined;

export function registerEditConfigCmd(context: vscode.ExtensionContext): void {
    const provider = new ConfigEditorProvider(context);

    const editConfigCmd = vscode.commands.registerCommand('stc-ide.editConfig', async () => {
        const uri = vscode.window.activeTextEditor?.document.uri;
        if (!uri) {
            return;
        }
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
        const configFile = vscode.Uri.joinPath(workspaceFolder!.uri, "stcide.json");
        await vscode.commands.executeCommand('vscode.open', configFile);
    });

    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
            webviewOptions: { retainContextWhenHidden: true },
            supportsMultipleEditorsPerDocument: false,
        }),
        editConfigCmd
    );
}

class ConfigEditorProvider implements vscode.CustomTextEditorProvider {
    constructor(private readonly context: vscode.ExtensionContext) { }

    async resolveCustomTextEditor(document: vscode.TextDocument,
        panel: vscode.WebviewPanel, _token: vscode.CancellationToken
    ): Promise<void> {
        configFileUri = document.uri;

        panel.webview.options = {
            enableScripts: true,
            localResourceRoots: [],   // 与原命令保持一致；HTML 若引用外部资源需加入 assets 目录
        };
        panel.iconPath = new vscode.ThemeIcon(
            'wand',
            new vscode.ThemeColor('terminal.ansiBlue')
        );

        const messages = panel.webview.onDidReceiveMessage(async (message: unknown) => {
            if (!isRecord(message) || typeof message.command !== 'string') return;

            try {
                if (message.command === 'getConfig') {
                    const config = parseConfig(document.getText());
                    await panel.webview.postMessage({ command: 'loadConfig', data: config });
                } else if (message.command === 'saveConfig') {
                    if (!isRecord(message.data)) throw new Error('Invalid configuration data.');
                    await saveConfig(document, message.data);
                    await panel.webview.postMessage({ command: 'saveSuccess' });
                }
            } catch (error) {
                await panel.webview.postMessage({
                    command: 'showError',
                    message: error instanceof Error ? error.message : String(error),
                });
            }
        });
        panel.onDidDispose(() => messages.dispose());

        try {
            panel.webview.html = await renderConfigHtml(this.context, panel.webview);
        } catch (error) {
            panel.dispose();
            vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
        }
    }
}

async function renderConfigHtml(context: vscode.ExtensionContext, webview: vscode.Webview): Promise<string> {
    const htmlUri = vscode.Uri.joinPath(context.extensionUri, ...HTML_RELATIVE_PATH);
    const html = new TextDecoder().decode(await vscode.workspace.fs.readFile(htmlUri));
    const nonce = randomBytes(16).toString('base64');
    return html
        .replace('{{cspSource}}', webview.cspSource)
        .replace(/\{\{nonce\}\}/g, nonce);
}

async function saveConfig(document: vscode.TextDocument, values: Record<string, unknown>): Promise<void> {
    const config = { ...parseConfig(document.getText()), ...values };
    const contents = `${JSON.stringify(config, null, 2)}\n`;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
        document.uri,
        new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)),
        contents
    );

    if (!await vscode.workspace.applyEdit(edit) || !await document.save()) {
        throw new Error('Could not save project configuration.');
    }

    vscode.window.showInformationMessage(vscode.l10n.t("configurationSaved"));
}

function parseConfig(text: string): Record<string, unknown> {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) throw new Error('Project configuration must be a JSON object.');
    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}