/** Кадр FTESC: AA len INFO CRC DD, для длинных посылок BB len16. CRC16-MODBUS по INFO, старший байт первым. */
export function crc16(data: Uint8Array): number {
  let c = 0xffff;
  for (const x of data) {
    c ^= x;
    for (let i = 0; i < 8; i++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1;
  }
  return c;
}

export function frame(info: Uint8Array): Uint8Array {
  const n = info.length;
  const c = crc16(info);
  const head = n < 256 ? [0xaa, n] : [0xbb, n >> 8, n & 255];
  return Uint8Array.from([...head, ...info, c >> 8, c & 255, 0xdd]);
}

const MAX_INFO = 1024;

/** Собирает кадры из кусков по 20 байт. Мусор пропускает по байту и считает. */
export class FrameReader {
  private buf: number[] = [];
  dropped = 0;

  reset() {
    this.buf = [];
  }

  push(chunk: Uint8Array): Uint8Array[] {
    this.buf.push(...chunk);
    const out: Uint8Array[] = [];
    const b = this.buf;
    let i = 0;
    while (i < b.length) {
      const head = b[i] === 0xaa ? 2 : b[i] === 0xbb ? 3 : 0;
      if (head) {
        if (b.length - i < head) break;
        const n = head === 2 ? b[i + 1] : (b[i + 1] << 8) | b[i + 2];
        const end = i + head + n + 3;
        if (n > 0 && n <= MAX_INFO) {
          if (b.length < end) break;
          const info = Uint8Array.from(b.slice(i + head, end - 3));
          if (b[end - 1] === 0xdd && crc16(info) === ((b[end - 3] << 8) | b[end - 2])) {
            out.push(info);
            i = end;
            continue;
          }
        }
      }
      i++;
      this.dropped++;
    }
    this.buf = b.slice(i);
    return out;
  }
}

export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');
