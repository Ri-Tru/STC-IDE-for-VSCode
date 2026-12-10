import * as vscode from 'vscode';

import { registerEditConfigCmd } from './editConfigCmd';
import { registerLinkStatusBarItem } from './linkStatusBarItem';
import { registerBuildCmd } from './buildCmd';
import { registerProgrammingCmd } from './programmingCmd';
import { registerDebugCmd } from './debugCmd';
import { registerOutputChannel } from './outputChannel';
import { registerShowInfoCmd } from './showInfoCmd';
import { console } from 'inspector';

/**
 * 激活扩展：装配端口与核心门面、注册视图/命令/监听，并启动首次扫描。
 *
 * @param context 扩展上下文，所有可释放资源都会挂到 `subscriptions`
 */
export function activate(context: vscode.ExtensionContext): void {
    console.log("Extension activating...");
    registerOutputChannel(context);
    registerLinkStatusBarItem(context);
    registerEditConfigCmd(context);
    registerBuildCmd(context);
    registerProgrammingCmd(context);
    registerDebugCmd(context);
    registerShowInfoCmd(context);
    console.log("Extension activated.");
}

/**
 * 停用扩展。
 *
 * 监听、视图、命令都挂在 `context.subscriptions` 上，由 VS Code 统一释放，
 * 这里不需要额外清理。
 */
export function deactivate(): void {
    // 资源都挂在 context.subscriptions 上，由 VS Code 统一释放
}