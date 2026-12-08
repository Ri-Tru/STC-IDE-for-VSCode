import * as vscode from 'vscode';

const OUTPUT_CHANNEL_NAME = 'STC IDE';

let outputChannel: vscode.OutputChannel | undefined;

/** 返回扩展共享的 STC-IDE 输出面板。 */
export function getOutputChannel(): vscode.OutputChannel {
    if (!outputChannel) {
        outputChannel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME);
    }
    return outputChannel;
}

/** 在扩展激活时注册输出面板，由 context.subscriptions 负责释放。 */
export function registerOutputChannel(context: vscode.ExtensionContext): void {
    context.subscriptions.push(getOutputChannel());
}
