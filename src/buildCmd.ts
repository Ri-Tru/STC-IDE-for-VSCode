import * as vscode from 'vscode';
import { compileProject, formatMemory } from '@stc-toolchain/compiler';
import { getOutputChannel } from './outputChannel';

export function registerBuildCmd(context: vscode.ExtensionContext): void {
    const outputPanel = getOutputChannel();

    const buildCmd = vscode.commands.registerCommand("stc-ide.build", async (file: vscode.Uri) => {
        const configFile = vscode.Uri.joinPath(vscode.workspace.getWorkspaceFolder(file)!.uri, "stcide.json");
        const decoder = new TextDecoder("utf-8");
        const project = JSON.parse(decoder.decode(await vscode.workspace.fs.readFile(configFile)));
        const includes = project.includes ?? ["**/*.c", "**/*.h", "**/*.hpp", "**/*.inc", "**/*.lib"];
        const excludes = project.excludes ?? [];
        const sourceFileUris = [...await vscode.workspace.findFiles(`{${includes.join(',')}}`, `{${excludes.join(',')}}`)];
        delete project.includes;
        delete project.excludes;
        project.files = [];
        for (const sourceFileUri of sourceFileUris) {
            project.files.push({
                path: vscode.workspace.asRelativePath(sourceFileUri, false),
                content: decoder.decode(await vscode.workspace.fs.readFile(sourceFileUri))
            });
        }
        const result = compileProject(project);
        if (result.success) {
            const encoder = new TextEncoder();
            const workspaceFolder = vscode.workspace.getWorkspaceFolder(configFile);
            const hexFileUri = vscode.Uri.joinPath(workspaceFolder!.uri, "output.hex");
            vscode.workspace.fs.writeFile(hexFileUri, encoder.encode(result.hex));
            const asmFileUri = vscode.Uri.joinPath(workspaceFolder!.uri, "output.asm");
            vscode.workspace.fs.writeFile(asmFileUri, encoder.encode(result.asm));
            formatMemory(result).forEach(line => outputPanel.appendLine(line));
            outputPanel.show(true);
            vscode.window.showInformationMessage(vscode.l10n.t("buildSuccess"));
        }
    });
    context.subscriptions.push(buildCmd);
}