import * as vscode from 'vscode';
import * as path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DebugInfo, DebugLine, DebugVariable } from '@stc-toolchain/debugger';
import type { SwdClient, UsbIceClient } from '@stc-toolchain/device';
import { compileWorkspace } from './projectCompiler';
import { selectDevice } from './linkStatusBarItem';
import { HidTransport } from './hidTransport';
import { importEsm } from './esm';

type DebuggerModule = typeof import('@stc-toolchain/debugger');
type DeviceModule = typeof import('@stc-toolchain/device');

const CODE_BASE = 0xFF0000;
const MAX_BREAKPOINTS = 8;
const requireFromHere = createRequire(__filename);

interface DapRequest {
    seq: number;
    type: 'request';
    command: string;
    arguments?: Record<string, any>;
}

interface DapSource {
    path?: string;
    name?: string;
}

interface DapBreakpoint {
    line: number;
    column?: number;
}

interface DapStackFrame {
    id: number;
    name: string;
    source?: { name: string; path: string };
    line: number;
    column: number;
    instructionPointerReference?: string;
}

interface DapVariable {
    name: string;
    value: string;
    type?: string;
    variablesReference: number;
}

async function readDeviceWasm(): Promise<{ swd: Uint8Array; sim: Uint8Array; mcu: Uint8Array }> {
    const packageJson = requireFromHere.resolve('@stc-toolchain/device/package.json');
    const wasmDir = path.join(path.dirname(packageJson), 'wasm');
    const [swd, sim, mcu] = await Promise.all([
        readFile(path.join(wasmDir, 'swd_core.wasm')),
        readFile(path.join(wasmDir, 'sim_core.wasm')),
        readFile(path.join(wasmDir, 'mcu_core.wasm')),
    ]);
    return { swd, sim, mcu };
}

interface HexChunk {
    address: number;
    data: Uint8Array;
}

function parseIntelHex(text: string): HexChunk[] {
    const chunks: HexChunk[] = [];
    let base = 0;

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.startsWith(':')) continue;

        const bytes = Buffer.from(line.slice(1), 'hex');
        if (bytes.length < 5 || bytes.length !== bytes[0] + 5) {
            throw new Error(`Invalid Intel HEX record: ${line}`);
        }
        if (bytes.reduce((sum, byte) => sum + byte, 0) & 0xff) {
            throw new Error(`Intel HEX checksum mismatch: ${line}`);
        }

        const length = bytes[0];
        const address = (bytes[1] << 8) | bytes[2];
        const type = bytes[3];
        const data = bytes.subarray(4, 4 + length);

        if (type === 0x00) {
            chunks.push({ address: base + address, data: Uint8Array.from(data) });
        } else if (type === 0x01) {
            break;
        } else if (type === 0x02) {
            base = ((data[0] << 8) | data[1]) << 4;
        } else if (type === 0x04) {
            base = ((data[0] << 8) | data[1]) << 16;
        }
    }

    return chunks;
}

export class StcDebugAdapter implements vscode.DebugAdapter {
    private readonly emitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
    readonly onDidSendMessage = this.emitter.event;

    private seq = 1;
    private info: DebugInfo | undefined;
    private debuggerModule: DebuggerModule | undefined;
    private workspaceFolder: vscode.WorkspaceFolder | undefined;
    private transport: HidTransport | undefined;
    private ice: UsbIceClient | undefined;
    private swd: SwdClient | undefined;
    private connected = false;
    private running = false;
    private stopOnEntry = true;
    private isa51 = true;

    /** 源文件 -> 已解析的代码偏移。 */
    private readonly breakpoints = new Map<string, number[]>();
    /** 源文件 -> 断点所在源码行，用于 USB-ICE 匹配整行指令。 */
    private readonly breakpointLines = new Map<string, Set<number>>();
    /** 已下发的硬件断点：目标地址 -> 槽位。 */
    private readonly breakpointSlots = new Map<number, number>();
    /** 代码地址 -> 指令字节数，用于跳过当前断点。 */
    private readonly instructionLengths = new Map<number, number>();
    private programChunks: HexChunk[] = [];
    private suspendedBreakpoint: { address: number; slot: number } | undefined;

    constructor(private readonly context: vscode.ExtensionContext) { }

    handleMessage(message: vscode.DebugProtocolMessage): void {
        const request = message as DapRequest;
        if (request.type !== 'request') return;

        void this.handleRequest(request).catch((error: unknown) => {
            const text = error instanceof Error ? error.message : String(error);
            this.sendResponse(request, undefined, false, text);
            this.sendEvent('output', {
                category: 'stderr',
                output: `[stc] ${request.command} failed: ${text}\n`,
            });
        });
    }

    dispose(): void {
        void this.cleanup();
        this.emitter.dispose();
    }

    private async handleRequest(request: DapRequest): Promise<void> {
        switch (request.command) {
            case 'initialize':
                this.sendResponse(request, {
                    supportsConfigurationDoneRequest: true,
                    supportsTerminateRequest: true,
                    supportsRestartRequest: true,
                    supportsSetVariable: true,
                    supportsConditionalBreakpoints: false,
                    supportsHitConditionalBreakpoints: false,
                    supportsFunctionBreakpoints: false,
                    supportsEvaluateForHovers: true,
                    exceptionBreakpointFilters: [],
                });
                return;

            case 'launch':
                await this.launch(request);
                return;

            case 'configurationDone':
                await this.applyBreakpoints();
                this.sendResponse(request, {});
                if (this.stopOnEntry) {
                    this.sendStopped('entry');
                } else {
                    void this.resume();
                }
                return;

            case 'setBreakpoints':
                await this.setBreakpoints(request);
                return;

            case 'setExceptionBreakpoints':
            case 'setFunctionBreakpoints':
                this.sendResponse(request, { breakpoints: [] });
                return;

            case 'threads':
                this.sendResponse(request, {
                    threads: [{ id: 1, name: 'STC MCU' }],
                });
                return;

            case 'stackTrace':
                await this.stackTrace(request);
                return;

            case 'scopes':
                this.sendResponse(request, {
                    scopes: [
                        { name: 'Globals', variablesReference: 1, expensive: false },
                        { name: 'Registers', variablesReference: 2, expensive: false },
                    ],
                });
                return;

            case 'variables':
                await this.variables(request);
                return;

            case 'continue':
                if (this.running) {
                    this.sendResponse(request, { allThreadsContinued: true });
                    return;
                }
                this.sendResponse(request, { allThreadsContinued: true });
                void this.resume();
                return;

            case 'pause':
                await this.pause(request);
                return;

            case 'next':
            case 'stepIn':
                await this.step(request);
                return;

            case 'stepOut':
                this.sendResponse(request, undefined, false, 'Step out is not supported');
                return;

            case 'evaluate':
                await this.evaluate(request);
                return;

            case 'setVariable':
                await this.setVariable(request);
                return;

            case 'restart':
                await this.restart(request);
                return;

            case 'disconnect':
            case 'terminate':
                await this.cleanup();
                this.sendResponse(request, {});
                this.sendEvent('terminated', {});
                return;

            default:
                this.sendResponse(request, undefined, false, `Unsupported request: ${request.command}`);
        }
    }

    private async launch(request: DapRequest): Promise<void> {
        const args = request.arguments ?? {};
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (!workspaceFolder) {
            throw new Error('Open a workspace folder before debugging.');
        }

        const programArg = typeof args.program === 'string'
            ? args.program
            : path.join(workspaceFolder.uri.fsPath, 'stcide.json');
        const program = path.isAbsolute(programArg)
            ? programArg
            : path.join(workspaceFolder.uri.fsPath, programArg);
        const configFile = vscode.Uri.file(program);
        this.workspaceFolder = vscode.workspace.getWorkspaceFolder(configFile) ?? workspaceFolder;
        this.stopOnEntry = args.stopOnEntry !== false;

        try {
            const { result } = await compileWorkspace(configFile);
            if (!result.success) {
                throw new Error(result.error);
            }
            this.isa51 = result.isa51 === true;
            this.instructionLengths.clear();
            for (const line of result.asmLines ?? []) {
                const bytes = typeof line.bytes === 'string'
                    ? line.bytes.trim().split(/\s+/).filter(Boolean).length
                    : 0;
                if (bytes > 0) {
                    this.instructionLengths.set(
                        this.toCodeAddress(Number(line.addrPhys ?? line.addr)),
                        bytes
                    );
                }
            }

            this.debuggerModule = await importEsm<DebuggerModule>('@stc-toolchain/debugger');
            this.info = this.debuggerModule.buildDebugInfo(result);

            const deviceModule = await importEsm<DeviceModule>('@stc-toolchain/device');
            const cores = await deviceModule.loadDeviceCores(await readDeviceWasm());

            const selected = await selectDevice(this.context, {
                transport: 'usb',
                usbPids: [0x1002, 0x1005],
            });
            if (!selected || selected.transport !== 'usb') {
                throw new Error('No STC debugger selected.');
            }

            this.transport = new HidTransport(
                selected.device.vendorId,
                selected.device.productId
            );
            await this.transport.open();

            if (selected.device.productId === 0x1002) {
                this.ice = deviceModule.createUsbIceClient({ sim: cores.sim! }, this.transport);
                await this.ice.connect();
                await this.ice.halt();

                this.programChunks = parseIntelHex(result.hex);
                if (this.programChunks.length === 0) {
                    throw new Error('Compiled HEX is empty.');
                }
                await this.loadProgram();
            } else {
                this.swd = cores.swdClient(this.transport);
                await this.swd.connect(1);
                await this.swd.halt();
            }
            this.connected = true;

            this.sendResponse(request, {});
            this.sendEvent('initialized', {});
        } catch (error) {
            await this.cleanup();
            throw error;
        }
    }

    private async loadProgram(): Promise<void> {
        if (!this.ice || this.programChunks.length === 0) return;

        await this.ice.halt();
        this.breakpointSlots.clear();
        for (const chunk of this.programChunks) {
            const address = chunk.address >= CODE_BASE
                ? chunk.address
                : (this.isa51 ? chunk.address : CODE_BASE + chunk.address);
            await this.ice.writeMem('code', address, chunk.data);
        }
        await this.ice.reset();
        await this.ice.halt();

        const mainEntry = await this.findMainEntry();
        if (mainEntry !== undefined) {
            await this.ice.writePc(mainEntry);
            await this.ice.halt();
        }
    }

    private async findMainEntry(): Promise<number | undefined> {
        if (!this.info) return undefined;

        const mainFunction = this.info.functions.find((item) => item.name === 'main');
        if (mainFunction) {
            return this.toCodeAddress(mainFunction.startAddr);
        }

        // 251 目前没有函数符号，按源码里的 main 定义找第一条可执行行。
        for (const file of this.info.sourceFiles) {
            try {
                const sourcePath = this.resolveSourcePath(file);
                const text = new TextDecoder('utf-8').decode(
                    await vscode.workspace.fs.readFile(vscode.Uri.file(sourcePath))
                );
                const match = /^\s*(?:[A-Za-z_][A-Za-z0-9_*\s]*\s+)?main\s*\(/m.exec(text);
                if (!match) continue;

                const mainLine = text.slice(0, match.index).split('\n').length;
                const normalized = this.normalizePath(file);
                const candidates = this.info.lines
                    .filter((item) =>
                        this.normalizePath(item.file) === normalized
                        && item.line >= mainLine
                    )
                    .sort((a, b) => a.line - b.line || a.addrPhys - b.addrPhys);
                if (candidates.length > 0) {
                    return this.toCodeAddress(candidates[0].addrPhys);
                }
            } catch {
                // 忽略读不到的文件，继续找下一个
            }
        }
        return undefined;
    }

    private async setBreakpoints(request: DapRequest): Promise<void> {
        const args = request.arguments ?? {};
        const source = args.source as DapSource | undefined;
        const requested = (args.breakpoints ?? []) as DapBreakpoint[];
        const sourcePath = source?.path;

        if (!sourcePath || !this.info) {
            this.sendResponse(request, { breakpoints: requested.map((bp) => ({ verified: false, line: bp.line })) });
            return;
        }

        if (this.ice) {
            const result = requested.map((bp) => ({
                verified: false,
                line: bp.line,
                message: 'USB-ICE breakpoints are disabled; use Link1D for breakpoints.',
            }));
            this.debugLog(`setBreakpoints ignored for USB-ICE: [${requested.map((bp) => bp.line).join(',')}]`);
            this.sendResponse(request, { breakpoints: result });
            return;
        }

        const wasRunning = this.running;
        this.debugLog(
            `setBreakpoints ${sourcePath}: requested=[${requested.map((bp) => bp.line).join(',')}] running=${wasRunning}`
        );

        const entries: number[] = [];
        const lines = new Set<number>();
        const resolvedList: Array<{ line: number; address: number }> = [];
        const result: Array<{ verified: boolean; line: number; message?: string }> = [];
        for (const breakpoint of requested) {
            const resolvedLine = this.findLine(sourcePath, breakpoint.line);
            if (!resolvedLine) {
                this.debugLog(`line ${breakpoint.line}: no debug line info`);
                result.push({ verified: false, line: breakpoint.line, message: 'No executable line info at this line' });
            } else if (!this.ice && entries.length >= MAX_BREAKPOINTS) {
                this.debugLog(`line ${breakpoint.line}: too many breakpoints`);
                result.push({ verified: false, line: breakpoint.line, message: 'Too many breakpoints' });
            } else {
                this.debugLog(`line ${breakpoint.line} -> 0x${resolvedLine.addrPhys.toString(16).toUpperCase()}`);
                lines.add(resolvedLine.line);
                entries.push(resolvedLine.addrPhys);
                resolvedList.push({ line: resolvedLine.line, address: resolvedLine.addrPhys });
                result.push({ verified: true, line: breakpoint.line });
            }
        }

        if (this.ice && resolvedList.length > 0) {
            // USB-ICE 是单软件断点模型：只保留最后一个，并在下发前清掉旧的。
            const selected = resolvedList[resolvedList.length - 1];
            for (const item of result) {
                if (item.verified && item.line !== selected.line) {
                    item.verified = false;
                    item.message = 'USB-ICE supports one breakpoint at a time';
                }
            }
            entries.splice(0, entries.length, selected.address);
            lines.clear();
            lines.add(selected.line);
        }

        const normalizedSource = this.normalizePath(sourcePath);
        if (this.ice && entries.length > 0) {
            this.breakpoints.clear();
            this.breakpointLines.clear();
        }
        this.breakpoints.set(normalizedSource, entries);
        if (lines.size > 0) {
            this.breakpointLines.set(normalizedSource, lines);
        } else {
            this.breakpointLines.delete(normalizedSource);
        }
        const halted = await this.ensureStopped();
        this.debugLog(`setBreakpoints halt=${halted}`);
        if (!halted) {
            this.sendResponse(request, undefined, false, 'Failed to halt target before updating breakpoints');
            return;
        }
        try {
            await this.applyBreakpoints();
        } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            for (const item of result) item.verified = false;
            this.sendResponse(request, { breakpoints: result }, false, text);
            return;
        }
        this.sendResponse(request, { breakpoints: result });
        this.sendEvent('output', {
            category: 'console',
            output: `[stc] breakpoints ${sourcePath}: ${result
                .map((item) => `${item.line}=${item.verified ? 'verified' : 'unverified'}`)
                .join(', ')}\n`,
        });
        if (wasRunning) {
            void this.resume();
        }
    }

    private async applyBreakpoints(): Promise<void> {
        this.debugLog(`applyBreakpoints connected=${this.connected}`);
        if (!this.connected) return;

        if (this.ice) {
            // USB-ICE 不支持断点：清掉历史软件补丁，不再下发任何断点。
            for (const [address, slot] of this.breakpointSlots) {
                this.debugLog(`clear unsupported ICE breakpoint 0x${address.toString(16).toUpperCase()} slot=${slot}`);
                await this.clearBreakpoint(address, slot);
            }
            this.breakpointSlots.clear();
            return;
        }

        for (const [address, slot] of this.breakpointSlots) {
            await this.clearBreakpoint(address, slot);
        }
        this.breakpointSlots.clear();

        let slot = 0;
        for (const addresses of this.breakpoints.values()) {
            for (const address of addresses) {
                if (slot >= MAX_BREAKPOINTS) return;
                const target = this.toCodeAddress(address);
                if (this.swd) {
                    await this.swd.setBreakpoint(target, true, slot);
                }
                this.breakpointSlots.set(target, slot);
                slot++;
            }
        }
    }

    private async clearBreakpoint(address: number, slot: number): Promise<void> {
        try {
            if (this.ice) {
                await this.ice.setBreak(address, false, slot);
            } else if (this.swd) {
                await this.swd.setBreakpoint(address, false, slot);
            }
            this.debugLog(`cleared breakpoint 0x${address.toString(16).toUpperCase()} slot=${slot}`);
        } catch (error) {
            this.debugLog(
                `clear breakpoint failed 0x${address.toString(16).toUpperCase()} slot=${slot}: ${error instanceof Error ? error.message : String(error)}`
            );
        }
    }

    private async stackTrace(request: DapRequest): Promise<void> {
        const pc = await this.readPc();
        const offset = this.toSourcePc(pc);
        const line = this.info ? this.debuggerModule!.sourceAt(this.info, offset) : null;
        const fn = this.info?.functions.find(
            (item) => offset >= item.startAddr && offset < item.endAddr
        );

        const frame: DapStackFrame = {
            id: 1,
            name: fn?.name ?? `PC 0x${pc.toString(16).toUpperCase()}`,
            line: line?.line ?? 1,
            column: 1,
            instructionPointerReference: `0x${pc.toString(16).toUpperCase()}`,
        };
        if (line) {
            const file = this.resolveSourcePath(line.file);
            frame.source = { name: path.basename(file), path: file };
        }

        this.sendResponse(request, { stackFrames: [frame], totalFrames: 1 });
    }

    private async variables(request: DapRequest): Promise<void> {
        const reference = Number(request.arguments?.variablesReference ?? 0);
        if (reference === 1) {
            const globals = this.info?.globals ?? [];
            const variables: DapVariable[] = [];
            for (const variable of globals) {
                variables.push({
                    name: variable.name,
                    value: await this.readVariable(variable).catch((error: unknown) => {
                        return `<error: ${error instanceof Error ? error.message : String(error)}>`;
                    }),
                    type: variable.type ?? variable.space,
                    variablesReference: 0,
                });
            }
            this.sendResponse(request, { variables });
            return;
        }

        if (reference === 2) {
            this.sendResponse(request, { variables: await this.readRegisters() });
            return;
        }

        this.sendResponse(request, { variables: [] });
    }

    private async readRegisters(): Promise<DapVariable[]> {
        if (this.ice) {
            const registers = await this.ice.readRegisters();
            const entries: Array<[string, number]> = [
                ['PC', registers.pc],
                ['SP', registers.sp],
                ['PSW', registers.psw],
                ['PSW1', registers.psw1],
                ['ACC', registers.acc],
                ['B', registers.b],
                ['DPTR', registers.dptr],
                ['DPXL', registers.dpxl],
                ['DPH', registers.dph],
                ['DPL', registers.dpl],
                ['SPX', registers.spx],
            ];
            for (let i = 0; i < 32; i++) entries.push([`R${i}`, registers.r[i] ?? 0]);
            return entries.map(([name, value]) => ({
                name,
                value: `0x${value.toString(16).toUpperCase()}`,
                variablesReference: 0,
            }));
        }

        if (this.swd) {
            const pc = await this.swd.readPc();
            const registers = await this.swd.fetchRegs();
            return [
                { name: 'PC', value: `0x${pc.toString(16).toUpperCase()}`, variablesReference: 0 },
                {
                    name: 'Snapshot',
                    value: Buffer.from(registers).toString('hex').toUpperCase(),
                    variablesReference: 0,
                },
            ];
        }

        return [];
    }

    private async readVariable(variable: DebugVariable): Promise<string> {
        const size = Math.max(1, variable.size || 1);
        if (size > 64) return `<${size} bytes>`;

        let bytes: Uint8Array;
        if (this.ice) {
            bytes = await this.ice.readMem(
                this.memoryKind(variable.space),
                this.variableAddress(variable),
                size
            );
        } else if (this.swd) {
            bytes = await this.swd.readMemory(
                this.swdMemoryKind(variable.space),
                this.variableAddress(variable),
                size
            );
        } else {
            return '<not connected>';
        }

        if (variable.arrayLen && variable.arrayLen > 1) {
            return `[${Array.from(bytes).map((byte) => `0x${byte.toString(16).padStart(2, '0')}`).join(', ')}]`;
        }

        let value = 0;
        for (let i = bytes.length - 1; i >= 0; i--) {
            value = value * 256 + bytes[i];
        }
        return bytes.length === 1
            ? `0x${value.toString(16).toUpperCase()}`
            : `${value} (0x${value.toString(16).toUpperCase()})`;
    }

    private async evaluate(request: DapRequest): Promise<void> {
        const expression = String(request.arguments?.expression ?? '').trim();
        const global = this.info?.globals.find((item) => item.name === expression);
        if (global) {
            const value = await this.readVariable(global);
            this.sendResponse(request, { result: value, variablesReference: 0 });
            return;
        }

        const numeric = expression.startsWith('0x')
            ? Number.parseInt(expression.slice(2), 16)
            : Number(expression);
        if (Number.isFinite(numeric)) {
            this.sendResponse(request, {
                result: `0x${numeric.toString(16).toUpperCase()}`,
                variablesReference: 0,
            });
            return;
        }

        this.sendResponse(request, undefined, false, `Unknown expression: ${expression}`);
    }

    private async setVariable(request: DapRequest): Promise<void> {
        const reference = Number(request.arguments?.variablesReference ?? 0);
        const name = String(request.arguments?.name ?? '');
        const rawValue = String(request.arguments?.value ?? '').trim();

        if (reference !== 1 || !this.info) {
            this.sendResponse(request, undefined, false, 'Only globals can be modified');
            return;
        }

        const variable = this.info.globals.find((item) => item.name === name);
        if (!variable) {
            this.sendResponse(request, undefined, false, `Unknown variable: ${name}`);
            return;
        }
        if (variable.arrayLen && variable.arrayLen > 1) {
            this.sendResponse(request, undefined, false, 'Array variables are not editable');
            return;
        }

        const bytes = this.parseValue(rawValue, Math.max(1, variable.size || 1));
        const address = this.variableAddress(variable);
        if (this.ice) {
            await this.ice.writeMem(this.memoryKind(variable.space), address, bytes);
        } else if (this.swd) {
            await this.swd.writeMemory(this.swdMemoryKind(variable.space), address, bytes);
        } else {
            throw new Error('Not connected');
        }

        this.sendResponse(request, {
            value: await this.readVariable(variable),
            type: variable.type ?? variable.space,
            variablesReference: 0,
        });
    }

    private parseValue(value: string, size: number): Uint8Array {
        if (size > 8) {
            throw new Error(`Unsupported variable size: ${size}`);
        }

        let number: bigint;
        if (/^0x[0-9a-f]+$/i.test(value)) {
            number = BigInt(value);
        } else if (/^[0-9]+$/.test(value)) {
            number = BigInt(value);
        } else {
            throw new Error('Value must be decimal or 0x-prefixed hexadecimal');
        }

        const limit = 1n << BigInt(size * 8);
        if (number < 0n || number >= limit) {
            throw new Error(`Value does not fit in ${size} byte(s)`);
        }

        const bytes = new Uint8Array(size);
        for (let index = 0; index < size; index++) {
            bytes[index] = Number((number >> BigInt(index * 8)) & 0xffn);
        }
        return bytes;
    }

    private async restart(request: DapRequest): Promise<void> {
        if (!this.ice) {
            this.sendResponse(request, undefined, false, 'Restart is only supported for USB-ICE');
            return;
        }

        this.running = false;
        await this.loadProgram();
        await this.applyBreakpoints();
        this.sendResponse(request, {});
        this.sendStopped('entry');
    }

    private async pause(request: DapRequest): Promise<void> {
        await this.halt().catch(() => undefined);
        this.running = false;
        await this.restoreSuspendedBreakpoint();
        this.sendResponse(request, {});
        this.sendStopped('pause');
    }

    private async step(request: DapRequest): Promise<void> {
        await this.stepInstruction();
        this.running = false;
        const pc = await this.readPc();
        this.sendResponse(request, {});
        this.sendStopped(this.isAtBreakpoint(pc) ? 'breakpoint' : 'step');
    }

    private async resume(): Promise<void> {
        if (!this.connected || this.running) return;
        this.running = true;
        try {
            if (this.ice) {
                const startPc = await this.readPc();
                this.sendEvent('output', {
                    category: 'console',
                    output: `[stc] continue from 0x${startPc.toString(16).toUpperCase()}, breakpoints=${[...this.breakpointSlots.keys()]
                        .map((address) => `0x${address.toString(16).toUpperCase()}`)
                        .join(',')}\n`,
                });
                await this.ice.run();
                if (this.breakpointSlots.size === 0) return;

                while (this.running) {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                    if (!this.running) break;
                    const pc = await this.ice.readPc();
                    if (this.isAtBreakpoint(pc)) {
                        await this.ice.halt().catch(() => undefined);
                        // one-shot：命中后立即恢复原指令，continue 直接执行原指令。
                        const active = [...this.breakpointSlots.entries()][0];
                        if (active) {
                            await this.clearBreakpoint(active[0], active[1]);
                            this.breakpointSlots.delete(active[0]);
                            this.debugLog(`breakpoint hit and cleared 0x${active[0].toString(16).toUpperCase()}`);
                        }
                        this.running = false;
                        this.sendStopped('breakpoint');
                        return;
                    }
                }
            } else if (this.swd) {
                await this.skipCurrentBreakpoint();
                await this.swd.run();
            }
            // 无断点时目标在后台运行，等用户 pause。
        } catch (error) {
            await this.ensureStopped();
            this.running = false;
            this.sendEvent('stopped', {
                reason: 'exception',
                threadId: 1,
                allThreadsStopped: true,
                description: error instanceof Error ? error.message : String(error),
            });
        }
    }

    private async ensureStopped(): Promise<boolean> {
        this.running = false;
        await this.restoreSuspendedBreakpoint();

        for (let attempt = 0; attempt < 3; attempt++) {
            await this.halt().catch(() => undefined);
            try {
                await this.readPc();
                return true;
            } catch {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
        }
        return false;
    }

    private async restoreSuspendedBreakpoint(): Promise<void> {
        const suspended = this.suspendedBreakpoint;
        if (!suspended) return;
        this.suspendedBreakpoint = undefined;

        if (this.ice) {
            await this.ice.setBreak(suspended.address, true, suspended.slot).catch(() => undefined);
        } else if (this.swd) {
            await this.swd.setBreakpoint(suspended.address, true, suspended.slot).catch(() => undefined);
        }
        this.breakpointSlots.set(suspended.address, suspended.slot);
    }

    /**
     * 命中断点后继续时先跨过当前断点，否则 run 会立刻再次停在原地。
     */
    private async skipCurrentBreakpoint(): Promise<void> {
        const pc = await this.readPc();
        if (!this.breakpointSlots.has(this.toCodeAddress(pc))) return;
        await this.stepInstruction();
    }

    private async stepInstruction(): Promise<void> {
        const pc = await this.readPc();
        const target = this.toCodeAddress(pc);
        const slot = this.breakpointSlots.get(target);

        if (this.ice) {
            if (slot !== undefined) {
                await this.ice.setBreak(target, false, slot);
            }
            try {
                await this.ice.step();
            } finally {
                if (slot !== undefined) {
                    await this.ice.setBreak(target, true, slot);
                }
            }
        } else if (this.swd) {
            if (slot !== undefined) {
                await this.swd.setBreakpoint(target, false, slot);
            }
            try {
                await this.swd.step();
            } finally {
                if (slot !== undefined) {
                    await this.swd.setBreakpoint(target, true, slot);
                }
            }
        } else {
            throw new Error('Not connected');
        }
    }

    private isAtBreakpoint(pc: number): boolean {
        if (this.ice) return false;
        return this.breakpointSlots.has(pc);
    }

    private async halt(): Promise<void> {
        if (this.ice) {
            await this.ice.halt();
        } else if (this.swd) {
            await this.swd.halt();
        }
    }

    private async readPc(): Promise<number> {
        if (this.ice) return this.ice.readPc();
        if (this.swd) return this.swd.readPc();
        throw new Error('Not connected');
    }

    private async writePc(pc: number): Promise<void> {
        if (this.ice) {
            await this.ice.writePc(pc);
        } else if (this.swd) {
            await this.swd.writePc(pc);
        }
    }

    private async cleanup(): Promise<void> {
        if (this.running) {
            await this.halt().catch(() => undefined);
        }
        this.connected = false;
        this.running = false;
        await this.restoreSuspendedBreakpoint();
        for (const [address, slot] of this.breakpointSlots) {
            await this.clearBreakpoint(address, slot);
        }
        this.breakpointSlots.clear();
        if (this.ice) {
            await this.ice.disconnect().catch(() => undefined);
            this.ice = undefined;
        }
        if (this.swd) {
            await this.swd.disconnect().catch(() => undefined);
            this.swd = undefined;
        }
        if (this.transport) {
            await this.transport.close().catch(() => undefined);
            this.transport = undefined;
        }
        this.breakpointLines.clear();
        this.breakpoints.clear();
    }

    private findLine(sourcePath: string, line: number): DebugLine | undefined {
        if (!this.info) return undefined;
        const normalized = this.normalizePath(sourcePath);

        const candidates = this.info.lines.filter(
            (item) => this.normalizePath(item.file) === normalized
        );
        if (candidates.length === 0) return undefined;

        const exact = candidates.filter((item) => item.line === line);
        if (exact.length === 0) return undefined;
        return exact.reduce((best, item) =>
            item.addrPhys < best.addrPhys ? item : best
        );
    }

    private normalizePath(file: string): string {
        let raw = file;
        if (raw.startsWith('file:')) {
            try {
                raw = vscode.Uri.parse(raw).fsPath;
            } catch {
                // 保持原字符串
            }
        }
        const absolute = path.isAbsolute(raw)
            ? raw
            : path.join(this.workspaceFolder?.uri.fsPath ?? '', raw);
        const normalized = path.normalize(absolute).replace(/\\/g, '/');
        return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    }

    private resolveSourcePath(file: string): string {
        return path.isAbsolute(file)
            ? file
            : path.join(this.workspaceFolder?.uri.fsPath ?? '', file);
    }

    private toSourcePc(pc: number): number {
        if (this.isa51) {
            return pc >= CODE_BASE ? pc - CODE_BASE : pc;
        }
        return pc;
    }

    private toCodeAddress(address: number): number {
        return address >= CODE_BASE ? address : CODE_BASE + address;
    }

    private variableAddress(variable: DebugVariable): number {
        return variable.space === 'code'
            ? this.toCodeAddress(variable.address)
            : variable.address;
    }

    private memoryKind(space: string): string {
        if (space === 'code') return 'code';
        if (space === 'xdata') return 'xdata';
        if (space === 'sfr') return 'sfr';
        if (space === 'reg') return 'reg';
        return 'edata';
    }

    private swdMemoryKind(space: string): 0 | 1 | 2 | 3 | 4 {
        if (space === 'code') return 4;
        if (space === 'xdata') return 1;
        if (space === 'sfr') return 3;
        if (space === 'reg') return 2;
        return 0;
    }

    private sendStopped(reason: string, description?: string): void {
        const body: Record<string, unknown> = {
            reason,
            threadId: 1,
            allThreadsStopped: true,
        };
        if (description) body.description = description;
        this.sendEvent('stopped', body);
        this.sendEvent('output', {
            category: 'console',
            output: `[stc] stopped: ${reason}${description ? ` (${description})` : ''}\n`,
        });
    }

    private sendResponse(
        request: DapRequest,
        body?: unknown,
        success = true,
        message?: string
    ): void {
        const response: Record<string, unknown> = {
            seq: this.seq++,
            type: 'response',
            request_seq: request.seq,
            command: request.command,
            success,
        };
        if (body !== undefined) response.body = body;
        if (message) response.message = message;
        this.send(response);
    }

    private debugLog(message: string): void {
        this.sendEvent('output', {
            category: 'console',
            output: `[stc] ${message}\n`,
        });
    }

    private sendEvent(event: string, body?: unknown): void {
        const message: Record<string, unknown> = {
            seq: this.seq++,
            type: 'event',
            event,
        };
        if (body !== undefined) message.body = body;
        this.send(message);
    }

    private send(message: Record<string, unknown>): void {
        this.emitter.fire(message as unknown as vscode.DebugProtocolMessage);
    }
}
