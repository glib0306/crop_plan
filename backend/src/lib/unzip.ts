/**
 * Minimal ZIP reader for KMZ and zipped shapefiles (no dependencies).
 * Reads the central directory; supports "stored" and "deflate" entries.
 * Guards: entry count, per-entry and total uncompressed size (enforced by zlib's
 * maxOutputLength, so a lying header cannot cause a zip bomb), no encryption, no ZIP64.
 */
import * as zlib from 'zlib';

export interface ZipEntry { name: string; data: Buffer }

export function unzip(buf: Buffer, opts: { maxEntries?: number; maxTotal?: number; maxEntry?: number; only?: (name: string) => boolean } = {}): ZipEntry[] {
  const maxEntries = opts.maxEntries || 2000, maxTotal = opts.maxTotal || 200 * 1024 * 1024, maxEntry = opts.maxEntry || 100 * 1024 * 1024;
  // End of central directory: last 22..(22+65535) bytes
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new RangeError('not a ZIP archive');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new RangeError('ZIP64 archives are not supported');
  if (count > maxEntries) throw new RangeError(`archive has too many entries (${count})`);
  const out: ZipEntry[] = [];
  let p = cdOffset, total = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new RangeError('corrupt ZIP central directory');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString(flags & 0x800 ? 'utf8' : 'latin1');
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue; // directory
    if (opts.only && !opts.only(name)) continue;
    if (flags & 1) throw new RangeError(`encrypted ZIP entry "${name}" is not supported`);
    if (usize > maxEntry) throw new RangeError(`"${name}" is too large when uncompressed`);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new RangeError('corrupt ZIP local header');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.slice(start, start + csize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try { data = zlib.inflateRawSync(raw, { maxOutputLength: Math.min(maxEntry, maxTotal - total) + 1 } as any); } catch (e: any) {
        throw new RangeError(e && e.code === 'ERR_BUFFER_TOO_LARGE' ? `"${name}" expands beyond the size limit` : `cannot decompress "${name}"`);
      }
    } else throw new RangeError(`ZIP compression method ${method} is not supported`);
    if (data.length !== usize) throw new RangeError(`"${name}" size does not match its header`);
    total += data.length;
    if (total > maxTotal) throw new RangeError('archive expands beyond the size limit');
    out.push({ name, data });
  }
  return out;
}
