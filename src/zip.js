const endSignature = 0x06054b50;
const centralSignature = 0x02014b50;
const localSignature = 0x04034b50;
const utf8Flag = 0x0800;
const encryptedFlags = 0x2041;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const cp437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

function endRecord(view) {
  for (let position = view.byteLength - 22; position >= Math.max(0, view.byteLength - 65_557); position--) {
    if (view.getUint32(position, true) === endSignature && position + 22 + view.getUint16(position + 20, true) === view.byteLength) {
      return position;
    }
  }
  throw new Error('Could not find the ZIP directory.');
}

function decodePath(bytes, flags) {
  try {
    return utf8.decode(bytes);
  } catch {
    if (flags & utf8Flag) throw new Error('A ZIP filename is not valid UTF-8.');
    return Array.from(bytes, byte => byte < 128 ? String.fromCharCode(byte) : cp437[byte - 128]).join('');
  }
}

function readDirectory(fileBuffer, maxEntries) {
  const view = new DataView(fileBuffer);
  const bytes = new Uint8Array(fileBuffer);
  const end = endRecord(view);
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const start = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count) {
    throw new Error('Split ZIP archives are not supported.');
  }
  if (count > maxEntries) throw new Error(`The ZIP contains more than ${maxEntries.toLocaleString('en-US')} entries.`);
  if (start + size !== end) throw new Error('The ZIP directory has an invalid size.');

  const entries = [];
  let position = start;
  for (let index = 0; index < count; index++) {
    if (position + 46 > end || view.getUint32(position, true) !== centralSignature) {
      throw new Error('The ZIP has an invalid directory entry.');
    }
    const flags = view.getUint16(position + 8, true);
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const offset = view.getUint32(position + 42, true);
    const next = position + 46 + nameLength + extraLength + commentLength;
    if (next > end || !nameLength || offset >= start || view.getUint16(position + 34, true)) {
      throw new Error('The ZIP has an invalid directory entry.');
    }

    const name = bytes.subarray(position + 46, position + 46 + nameLength);
    const filename = decodePath(name, flags);
    const attributes = view.getUint32(position + 38, true);
    entries.push({
      filename, name, flags, offset,
      directory: /[\\/]$/.test(filename) || Boolean(attributes & 0x10),
      symlink: (attributes >>> 28) === 0xa && view.getUint8(position + 5) === 3,
      encrypted: Boolean(flags & encryptedFlags),
      method: view.getUint16(position + 10, true),
      crc: view.getUint32(position + 16, true),
      compressedSize: view.getUint32(position + 20, true),
      uncompressedSize: view.getUint32(position + 24, true),
    });
    position = next;
  }
  if (position !== end) throw new Error('The ZIP directory has an invalid entry count.');

  const sorted = [...entries].sort((a, b) => a.offset - b.offset);
  for (let index = 0; index < sorted.length; index++) {
    sorted[index].limit = sorted[index + 1]?.offset ?? start;
    if (sorted[index].offset === sorted[index].limit) throw new Error('The ZIP contains overlapping entries.');
  }
  return { view, bytes, entries };
}

function entryStream(file, view, bytes, entry) {
  const position = entry.offset;
  if (position + 30 > entry.limit || view.getUint32(position, true) !== localSignature) {
    throw new Error(`The ZIP entry “${entry.filename}” has an invalid header.`);
  }
  const flags = view.getUint16(position + 6, true);
  const method = view.getUint16(position + 8, true);
  const nameLength = view.getUint16(position + 26, true);
  const payloadStart = position + 30 + nameLength + view.getUint16(position + 28, true);
  const payloadEnd = payloadStart + entry.compressedSize;
  const localName = bytes.subarray(position + 30, position + 30 + nameLength);
  if (flags !== entry.flags || method !== entry.method || payloadEnd > entry.limit ||
      nameLength !== entry.name.length || !localName.every((byte, index) => byte === entry.name[index])) {
    throw new Error(`The ZIP entry “${entry.filename}” disagrees with its directory.`);
  }
  const stream = file.slice(payloadStart, payloadEnd).stream();
  if (method === 0) return stream;
  if (method !== 8) throw new Error(`The ZIP entry “${entry.filename}” uses unsupported compression.`);
  let decompressor;
  try {
    decompressor = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error('Open this import in a current browser to read compressed ZIP files.');
  }
  return stream.pipeThrough(decompressor);
}

async function readEntryBytes(file, view, sourceBytes, entry) {
  const stream = entryStream(file, view, sourceBytes, entry);
  const reader = stream.getReader();
  const result = new Uint8Array(entry.uncompressedSize);
  let bytes = 0;
  let crc = 0xffffffff;

  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (bytes + part.value.byteLength > entry.uncompressedSize) throw new Error(`“${entry.filename}” expanded beyond its reported size.`);
      for (const byte of part.value) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
      result.set(part.value, bytes);
      bytes += part.value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (bytes !== entry.uncompressedSize || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) {
    throw new Error(`The ZIP entry “${entry.filename}” failed its integrity check.`);
  }
  return result;
}

export async function readZip(file, maxEntries) {
  const { view, bytes, entries } = readDirectory(await file.arrayBuffer(), maxEntries);
  return entries.map(entry => {
    const readBytes = maximumBytes => {
      if (entry.uncompressedSize > maximumBytes) throw new Error(`The ZIP entry “${entry.filename}” exceeds the permitted size.`);
      return readEntryBytes(file, view, bytes, entry);
    };
    return {
      filename: entry.filename,
      directory: entry.directory,
      symlink: entry.symlink,
      encrypted: entry.encrypted,
      uncompressedSize: entry.uncompressedSize,
      bytes: readBytes,
      text: async maximumBytes => utf8.decode(await readBytes(maximumBytes)),
    };
  });
}
