import type { Transport } from '@stc-toolchain/device';

const FRAME_SIZE = 64;

/**
 * 通过 hidapi 访问 STC USB-ICE 等 HID 调试器。
 *
 * Windows 上 libusb 无法 claim HID 接口，因此不能走 `usb` 包；
 * node-hid 使用系统 HID 驱动，可以直接收发 64 字节报告。
 */
export class HidTransport implements Transport {
    connected = false;
    kind = 'hid';

    private hid: import('node-hid').HID | undefined;

    constructor(
        private readonly vendorId: number,
        private readonly productId: number
    ) { }

    async open(): Promise<void> {
        if (this.connected) return;

        const { HID, devices } = require('node-hid') as typeof import('node-hid');
        const device = devices(this.vendorId, this.productId)[0];
        if (!device?.path) {
            throw new Error(
                `未找到 HID 设备 ${this.vendorId.toString(16)}:${this.productId.toString(16)}`
            );
        }

        this.hid = new HID(device.path);
        this.connected = true;
    }

    async close(): Promise<void> {
        this.hid?.close();
        this.hid = undefined;
        this.connected = false;
    }

    async exchange(out: Uint8Array, timeoutMs = 500): Promise<Uint8Array> {
        if (!this.connected || !this.hid) {
            throw new Error('HID transport 尚未打开');
        }
        if (out.length !== FRAME_SIZE) {
            throw new Error(`SWD 帧必须是 ${FRAME_SIZE} 字节，实际 ${out.length}`);
        }

        // hidapi 要求首字节为 report ID；该设备使用 report 0。
        const report = Buffer.alloc(FRAME_SIZE + 1);
        report[0] = 0;
        report.set(out, 1);

        const written = this.hid.write(report);
        if (written <= 0) {
            throw new Error(`HID 写入失败：${written}`);
        }

        const response = this.hid.readTimeout(timeoutMs);
        if (!response || response.length === 0) {
            throw new Error(`HID 应答超时（${timeoutMs} ms）`);
        }

        const bytes = Uint8Array.from(response);
        // 某些 HID 后端会带回 report ID 0，剥掉后再交给协议层。
        if (bytes.length >= FRAME_SIZE + 1 && bytes[0] === 0) {
            return bytes.slice(1, FRAME_SIZE + 1);
        }
        if (bytes.length >= FRAME_SIZE) {
            return bytes.slice(0, FRAME_SIZE);
        }

        throw new Error(
            `HID 应答格式错误（${bytes.length} 字节）：${Buffer.from(bytes).toString('hex')}`
        );
    }
}
