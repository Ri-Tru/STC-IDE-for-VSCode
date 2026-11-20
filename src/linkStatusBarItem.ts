import * as vscode from 'vscode';
import { SerialPort } from 'serialport';

let linkStatusBarItem: vscode.StatusBarItem;
let linkCommand: vscode.Disposable;

/**
 * 注册连接状态栏以及连接命令。
 * 
 * @param context VSCode 扩展上下文。
 */
export function registerLinkStatusBarItem(context: vscode.ExtensionContext): void {
    // 注册连接调试器命令
    linkCommand = vscode.commands.registerCommand("stc-ide.connect", async () => linkToDebugger());

    // 注册状态栏连接按钮
    linkStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    linkStatusBarItem.text = "$(debug-disconnect) " + vscode.l10n.t("disconnected");
    linkStatusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    linkStatusBarItem.tooltip = vscode.l10n.t("connectToDebugger");
    linkStatusBarItem.command = "stc-ide.connect";
    linkStatusBarItem.show();

    // 订阅上下文，自动释放资源
    context.subscriptions.push(linkCommand, linkStatusBarItem);
}

/**
 * 连接至调试器。
 */
async function linkToDebugger(): Promise<void> {
    // 获取设备列表
    const ports = await SerialPort.list();
    const items: vscode.QuickPickItem[] = ports.map(port => ({
        label: port.path,
        description: port.manufacturer || vscode.l10n.t("unknowDevice"),
        detail: port.pnpId
    }));
    if (items.length === 0) {
        vscode.window.showErrorMessage(vscode.l10n.t("foundNoDevice"));
        return;
    }

    // 选择设备
    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: vscode.l10n.t("chooseDeviceDescription"),
        title: vscode.l10n.t("chooseDeviceTitle"),
        matchOnDescription: true,
    });

    // 连接设备
    if (selected) {
        linkStatusBarItem.text = selected.label;
        linkStatusBarItem.backgroundColor = undefined;
    }
}