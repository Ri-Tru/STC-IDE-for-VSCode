import * as vscode from 'vscode';
import { SerialPort } from 'serialport';
import { WebUSB } from 'usb';
import { clearInterval } from 'timers';

const USB_DEVICE_VID = 0x34BF;
const USB_DEVICE_PIDS = [0x1002, 0x1005, 0x1001];
const webUsb = new WebUSB();

export type UsbDevice = NonNullable<Awaited<ReturnType<WebUSB['findDeviceByIds']>>>;
export type connectionType = {
    type: "serial" | "usb" | null,
    device?: UsbDevice,
    port?: String
}

type DeviceQuickPickItem =
    | (vscode.QuickPickItem & { transport: 'serial'; port: string })
    | (vscode.QuickPickItem & { transport: 'usb'; device: UsbDevice });

export type DeviceSelection = DeviceQuickPickItem;

export interface SelectDeviceOptions {
    /** 只保留可用于 ISP 下载的 USB HID 设备（34BF:1001）。 */
    ispOnly?: boolean;
    /** 只枚举指定传输类型；省略时串口和 USB 都枚举。 */
    transport?: 'serial' | 'usb';
    /** 覆盖 USB PID 列表。 */
    usbPids?: number[];
}

const activeConnection: connectionType = { type: null };
let linkStatusBarItem: vscode.StatusBarItem;
// 定时检查连接状态
let timer: NodeJS.Timeout | null = null;

/**
 * 注册连接状态栏以及连接命令。
 * 
 * @param context VSCode 扩展上下文。
 */
export function registerLinkStatusBarItem(context: vscode.ExtensionContext): void {
    const linkCommand = vscode.commands.registerCommand("stc-ide.connect", async () => {
        if (activeConnection.type === null) {
            await linkToDebugger(context);
        } else {
            disconnect();
        }
    });

    // 注册状态栏连接按钮
    linkStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    linkStatusBarItem.command = "stc-ide.connect";
    setConnectionStatus(null);
    linkStatusBarItem.show();

    // 订阅上下文，自动释放资源
    context.subscriptions.push(linkCommand, linkStatusBarItem, new vscode.Disposable(
        () => { timer = null; }
    ));
}

export function getActiveConnection(): connectionType {
    return activeConnection;
}

/**
 * 扫描串口和 USB 设备，并让用户选择。
 *
 * 调试连接和烧录命令共用这一套设备枚举/选择逻辑。
 */
export async function selectDevice(
    context: vscode.ExtensionContext,
    options: SelectDeviceOptions = {}
): Promise<DeviceSelection | undefined> {
    const deviceTable = await getDeviceTable(context);
    const items: DeviceSelection[] = [];

    // 获取串口设备列表
    if (options.transport !== 'usb') {
        const serialPorts = await SerialPort.list().catch((error: unknown) => {
            void vscode.window.showErrorMessage(
                error instanceof Error ? error.message : String(error)
            );
            return undefined;
        });
        if (!serialPorts) return undefined;
        for (const port of serialPorts) {
            const id = (port.vendorId && port.productId)
                ? `${port.vendorId.toUpperCase()}:${port.productId.toUpperCase()}`
                : undefined;
            items.push({
                transport: 'serial',
                port: port.path,
                label: port.path,
                description: id ? (deviceTable[id] ?? id) : vscode.l10n.t("unknowDevice")
            });
        }
    }

    // 获取USB设备列表
    if (options.transport !== 'serial') {
        const pids = options.usbPids
            ?? (options.ispOnly ? [0x1001] : USB_DEVICE_PIDS);
        for (const pid of pids) {
            const device = await webUsb.findDeviceByIds(USB_DEVICE_VID, pid);
            if (!device) continue;
            const id = `${device.vendorId.toString(16).padStart(4, '0')}:${device.productId.toString(16).padStart(4, '0')}`.toUpperCase();
            items.push({
                transport: 'usb',
                device,
                label: device.productName || vscode.l10n.t("unknowDevice"),
                description: deviceTable[id] ?? id
            });
        }
    }
    if (items.length === 0) {
        vscode.window.showErrorMessage(vscode.l10n.t("foundNoDevice"));
        return undefined;
    }

    return vscode.window.showQuickPick(items, {
        placeHolder: vscode.l10n.t("chooseDeviceDescription"),
        title: vscode.l10n.t("chooseDeviceTitle"),
        matchOnDescription: true
    });
}

/**
 * 扫描并连接至调试器。
 */
async function linkToDebugger(context: vscode.ExtensionContext): Promise<void> {
    const selected = await selectDevice(context);
    if (!selected) return;

    if (selected.transport === 'serial') {
        activeConnection.type = "serial";
        activeConnection.port = selected.port;
    } else {
        activeConnection.type = "usb";
        activeConnection.device = selected.device;
    }
    timer = setInterval(async () => checkConnectionStatus(), 1000);
    setConnectionStatus(selected.label);
}

async function checkConnectionStatus(): Promise<void> {
    switch (activeConnection.type) {
        case 'serial': {
            const ports = await SerialPort.list();
            const isStillConnected = ports.some(p => p.path === activeConnection.port);
            if (!isStillConnected) {
                vscode.window.showErrorMessage(vscode.l10n.t("deviceDisconnected"));
                disconnect();
            }
            break;
        }
        case 'usb': {
            const currentDevice = await webUsb.findDeviceByIds(activeConnection.device!.vendorId, activeConnection.device!.productId);
            if (currentDevice === undefined) {
                vscode.window.showErrorMessage(vscode.l10n.t("deviceDisconnected"));
                disconnect();
            }
            break;
        }
    }
}

async function disconnect(): Promise<void> {
    activeConnection.type = null;
    activeConnection.port = undefined;
    activeConnection.device = undefined;
    if (timer !== null) clearInterval(timer);
    timer = null;
    setConnectionStatus(null);
}

function setConnectionStatus(label: String | null): void {
    if (label !== null) {
        linkStatusBarItem.text = `$(debug-connected) ${label}`;
        linkStatusBarItem.backgroundColor = undefined;
        linkStatusBarItem.tooltip = vscode.l10n.t("disconnectDebugger");
    } else {
        linkStatusBarItem.text = `$(debug-disconnect) ${vscode.l10n.t("disconnected")}`;
        linkStatusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        linkStatusBarItem.tooltip = vscode.l10n.t("connectToDebugger");
    }
}

async function getDeviceTable(context: vscode.ExtensionContext): Promise<Record<string, string>> {
    try {
        const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(context.extensionUri, "assets", "devices.json"));
        const text = new TextDecoder().decode(bytes);
        return JSON.parse(text) as Record<string, string>;
    } catch (err) {
        return {}; // 如果加载失败，使用空设备表
    }
}