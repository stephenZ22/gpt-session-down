const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

class Buf {
  constructor() {
    this.parts = [];
    this.len = 0;
  }

  u16(value) {
    const bytes = new Uint8Array(2);
    new DataView(bytes.buffer).setUint16(0, value, true);
    this.raw(bytes);
  }

  u32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value >>> 0, true);
    this.raw(bytes);
  }

  raw(bytes) {
    const chunk = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.parts.push(chunk);
    this.len += chunk.length;
  }

  build() {
    const out = new Uint8Array(this.len);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

function concat(parts) {
  const len = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(len);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function dosDate(date) {
  const year = date.getFullYear();
  const safeYear = year < 1980 ? 1980 : year > 2107 ? 2107 : year;
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((safeYear - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function asBytes(file) {
  if (typeof file.text === "string") return new TextEncoder().encode(file.text);
  if (file.data instanceof Uint8Array) return file.data;
  throw new Error(`无法打包 ${file.name || "文件"}`);
}

// STORE method (no compression) so the writer stays small and every unzipper can read it.
export function createZip(files, date = new Date()) {
  if (files.length > 0xffff) throw new Error("文件太多，无法打成一个压缩包");
  const { time, day } = dosDate(date);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    if (!file.name || /[\\/]|\.\./.test(file.name)) throw new Error(`非法文件名：${file.name}`);
    const nameBytes = new TextEncoder().encode(file.name);
    const data = asBytes(file);
    if (data.length > 0xffffffff || nameBytes.length > 0xffff) throw new Error(`文件太大：${file.name}`);
    const crc = crc32(data);
    const local = new Buf();
    local.u32(0x04034b50);
    local.u16(20);
    local.u16(0x0800);
    local.u16(0);
    local.u16(time);
    local.u16(day);
    local.u32(crc);
    local.u32(data.length);
    local.u32(data.length);
    local.u16(nameBytes.length);
    local.u16(0);
    local.raw(nameBytes);
    local.raw(data);
    const localBytes = local.build();
    locals.push(localBytes);

    const central = new Buf();
    central.u32(0x02014b50);
    central.u16(20);
    central.u16(20);
    central.u16(0x0800);
    central.u16(0);
    central.u16(time);
    central.u16(day);
    central.u32(crc);
    central.u32(data.length);
    central.u32(data.length);
    central.u16(nameBytes.length);
    central.u16(0);
    central.u16(0);
    central.u16(0);
    central.u16(0);
    central.u32(0);
    central.u32(offset);
    central.raw(nameBytes);
    centrals.push(central.build());
    offset += localBytes.length;
  }
  const centralBytes = concat(centrals);
  const eocd = new Buf();
  eocd.u32(0x06054b50);
  eocd.u16(0);
  eocd.u16(0);
  eocd.u16(files.length);
  eocd.u16(files.length);
  eocd.u32(centralBytes.length);
  eocd.u32(offset);
  eocd.u16(0);
  return concat([...locals, centralBytes, eocd.build()]);
}

function viewOf(bytes) {
  const copy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  return { bytes: copy, view: new DataView(copy.buffer) };
}

export function readZip(input) {
  const { bytes, view } = viewOf(input instanceof Uint8Array ? input : new Uint8Array(input));
  let eocd = -1;
  const min = Math.max(0, bytes.length - 22);
  for (let i = bytes.length - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("压缩包缺少目录");
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const files = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error("压缩包目录损坏");
    const method = view.getUint16(cursor + 10, true);
    const size = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLen));
    if (method !== 0) throw new Error(`不支持的压缩方式：${name}`);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtra = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLen + localExtra;
    files.push({ name, text: new TextDecoder().decode(bytes.slice(start, start + size)) });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}
