/**
 * GeoTIFF reader (FR-005 local raster data, FR-033 TIFF/GeoTIFF import), no dependencies.
 * TIFF 6.0 baseline + GeoTIFF 1.0 georeferencing:
 *  - little/big endian, classic TIFF (not BigTIFF)
 *  - strips or tiles, PlanarConfiguration 1 (chunky) or 2 (planar, first band)
 *  - compression: none, LZW (5), Deflate (8, 32946), PackBits (32773); JPEG is rejected
 *  - predictor 1, 2 (horizontal differencing) and 3 (floating point)
 *  - 8/16/32-bit unsigned/signed integers, 32/64-bit floats; 1-4 samples per pixel
 *  - georeferencing from ModelTiepoint + ModelPixelScale or a non-rotated ModelTransformation;
 *    CRS from ProjectedCSTypeGeoKey / GeographicTypeGeoKey; GDAL_NODATA
 */
import * as zlib from 'zlib';

export interface Raster {
  width: number; height: number; samples: number; bits: number; format: 'uint' | 'int' | 'float';
  bands: Float64Array[];          // samples bands, row-major, row 0 = north
  nodata: number | null;
  geo: { originX: number; originY: number; sx: number; sy: number; epsg: number | null; pixelIsPoint: boolean } | null;
}

const MAX_PIXELS = 40_000_000;

function lzwDecode(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let o = 0;
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), len = new Int32Array(4096), first = new Uint8Array(4096);
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; len[i] = 1; first[i] = i; }
  let next = 258, width = 9, bitPos = 0, prev = -1;
  const totalBits = input.length * 8;
  const read = () => {
    if (bitPos + width > totalBits) return 257;
    let v = 0;
    for (let i = 0; i < width; i++) { const b = bitPos + i; v = (v << 1) | ((input[b >> 3] >> (7 - (b & 7))) & 1); }
    bitPos += width;
    return v;
  };
  const emit = (code: number) => {
    const L = len[code];
    if (o + L > out.length) throw new RangeError('LZW data longer than expected');
    let c = code;
    for (let k = L - 1; k >= 0; k--) { out[o + k] = suffix[c]; c = prefix[c]; }
    o += L;
  };
  const add = (p: number, c: number) => {
    if (next < 4096) { prefix[next] = p; suffix[next] = c; len[next] = len[p] + 1; first[next] = first[p]; next++; }
  };
  for (;;) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { next = 258; width = 9; prev = -1; continue; }
    if (prev === -1) { if (code > 255) throw new RangeError('corrupt LZW stream'); emit(code); prev = code; continue; }
    if (code < next) { emit(code); add(prev, first[code]); }
    else if (code === next) { add(prev, first[prev]); emit(code); } // KwKwK case
    else throw new RangeError('corrupt LZW stream');
    prev = code;
    if (next + 1 >= (1 << width) && width < 12) width++; // TIFF "early change"
  }
  return o === out.length ? out : out.slice(0, o);
}

function packBits(input: Uint8Array, expected: number) {
  const out = new Uint8Array(expected);
  let i = 0, o = 0;
  while (i < input.length && o < expected) {
    const n = (input[i] << 24) >> 24; i++;
    if (n >= 0) { for (let k = 0; k <= n && o < expected; k++) out[o++] = input[i++]; }
    else if (n !== -128) { const v = input[i++]; for (let k = 0; k < 1 - n && o < expected; k++) out[o++] = v; }
  }
  return out;
}

export function readGeoTiff(buf: Buffer): Raster {
  if (buf.length < 8) throw new RangeError('not a TIFF file');
  const le = buf.toString('latin1', 0, 2) === 'II';
  if (!le && buf.toString('latin1', 0, 2) !== 'MM') throw new RangeError('not a TIFF file');
  const u16 = (p: number) => (le ? buf.readUInt16LE(p) : buf.readUInt16BE(p));
  const u32 = (p: number) => (le ? buf.readUInt32LE(p) : buf.readUInt32BE(p));
  const magic = u16(2);
  if (magic === 43) throw new RangeError('BigTIFF is not supported; save as classic GeoTIFF (< 4 GB)');
  if (magic !== 42) throw new RangeError('not a TIFF file');
  const ifd = u32(4);
  if (ifd + 2 > buf.length) throw new RangeError('corrupt TIFF');
  const SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const tags = new Map<number, number[] | string>();
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
    const size = (SIZES[type] || 1) * count;
    const at = size <= 4 ? e + 8 : u32(e + 8);
    if (at + size > buf.length) throw new RangeError(`corrupt TIFF tag ${tag}`);
    if (type === 2) { tags.set(tag, buf.toString('latin1', at, at + count).replace(/\0+$/, '')); continue; }
    if (count > 10_000_000) throw new RangeError('TIFF tag too large');
    const vals: number[] = [];
    for (let k = 0; k < count; k++) {
      const p = at + k * (SIZES[type] || 1);
      switch (type) {
        case 1: case 7: vals.push(buf[p]); break;
        case 6: vals.push(buf.readInt8(p)); break;
        case 3: vals.push(u16(p)); break;
        case 8: vals.push(le ? buf.readInt16LE(p) : buf.readInt16BE(p)); break;
        case 4: vals.push(u32(p)); break;
        case 9: vals.push(le ? buf.readInt32LE(p) : buf.readInt32BE(p)); break;
        case 5: vals.push(u32(p) / u32(p + 4)); break;
        case 10: vals.push((le ? buf.readInt32LE(p) : buf.readInt32BE(p)) / (le ? buf.readInt32LE(p + 4) : buf.readInt32BE(p + 4))); break;
        case 11: vals.push(le ? buf.readFloatLE(p) : buf.readFloatBE(p)); break;
        case 12: vals.push(le ? buf.readDoubleLE(p) : buf.readDoubleBE(p)); break;
        default: vals.push(0);
      }
    }
    tags.set(tag, vals);
  }
  const num = (t: number, d?: number) => { const v = tags.get(t); return Array.isArray(v) && v.length ? v[0] : d; };
  const arr = (t: number) => { const v = tags.get(t); return Array.isArray(v) ? v : null; };

  const width = num(256)!, height = num(257)!;
  if (!width || !height) throw new RangeError('TIFF has no image size');
  if (width * height > MAX_PIXELS) throw new RangeError(`raster too large (${width} × ${height}); resample to under ${MAX_PIXELS / 1e6} megapixels`);
  const spp = num(277, 1)!;
  const bits = (arr(258) || [1])[0];
  const fmtCode = (arr(339) || [1])[0];
  const comp = num(259, 1)!, pred = num(317, 1)!, planar = num(284, 1)!;
  if (spp < 1 || spp > 4) throw new RangeError(`${spp} samples per pixel are not supported`);
  if (num(262) === 3) throw new RangeError('palette-colour TIFFs are not supported; convert to RGB');
  if ([1, 5, 8, 32946, 32773].indexOf(comp) < 0) throw new RangeError(comp === 7 || comp === 6 ? 'JPEG-compressed TIFFs are not supported; save with LZW or Deflate' : `TIFF compression ${comp} is not supported`);
  if ([8, 16, 32, 64].indexOf(bits) < 0) throw new RangeError(`${bits}-bit samples are not supported`);
  const format: Raster['format'] = fmtCode === 3 ? 'float' : fmtCode === 2 ? 'int' : 'uint';
  if (format === 'float' && bits < 32) throw new RangeError('16-bit floats are not supported');
  const bps = bits / 8;
  const chunkSpp = planar === 2 ? 1 : spp;
  const bandsToRead = planar === 2 ? 1 : spp;

  const tiled = tags.has(322);
  const tw = tiled ? num(322)! : width;
  const th = tiled ? num(323)! : Math.min(height, num(278, height)!);
  const offsets = arr(tiled ? 324 : 273), counts = arr(tiled ? 325 : 279);
  if (!offsets || !counts || offsets.length !== counts.length) throw new RangeError('TIFF has no image data offsets');
  const across = Math.ceil(width / tw), down = Math.ceil(height / th);

  const bands = Array.from({ length: bandsToRead }, () => new Float64Array(width * height));
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const readSample = (dv: DataView, p: number): number => {
    if (format === 'float') return bits === 32 ? dv.getFloat32(p, le) : dv.getFloat64(p, le);
    if (format === 'int') return bits === 8 ? dv.getInt8(p) : bits === 16 ? dv.getInt16(p, le) : dv.getInt32(p, le);
    return bits === 8 ? dv.getUint8(p) : bits === 16 ? dv.getUint16(p, le) : dv.getUint32(p, le);
  };

  for (let ci = 0; ci < across * down; ci++) {
    const off = offsets[ci], cnt = counts[ci];
    if (off + cnt > buf.length) throw new RangeError('TIFF image data is truncated');
    const cx = ci % across, cy = Math.floor(ci / across);
    const rows = tiled ? th : Math.min(th, height - cy * th);
    const rowBytes = tw * chunkSpp * bps;
    const expected = rowBytes * rows;
    const raw = new Uint8Array(buf.buffer, buf.byteOffset + off, cnt);
    let data: Uint8Array;
    if (comp === 1) data = raw;
    else if (comp === 5) data = lzwDecode(raw, expected);
    else if (comp === 32773) data = packBits(raw, expected);
    else {
      try { data = zlib.inflateSync(Buffer.from(raw), { maxOutputLength: expected + 1 } as any); } catch { throw new RangeError('cannot decompress TIFF data'); }
    }
    if (data.length < expected) { const pad = new Uint8Array(expected); pad.set(data); data = pad; }
    if (pred === 2) {
      // horizontal differencing in the sample's own integer type
      const dv = view(data);
      for (let y = 0; y < rows; y++) {
        for (let x = 1; x < tw; x++) {
          for (let s = 0; s < chunkSpp; s++) {
            const p = y * rowBytes + (x * chunkSpp + s) * bps, q = p - chunkSpp * bps;
            if (bits === 8) data[p] = (data[p] + data[q]) & 0xff;
            else if (bits === 16) dv.setUint16(p, (dv.getUint16(p, le) + dv.getUint16(q, le)) & 0xffff, le);
            else if (bits === 32) dv.setUint32(p, (dv.getUint32(p, le) + dv.getUint32(q, le)) >>> 0, le);
          }
        }
      }
    } else if (pred === 3) {
      // floating-point predictor: byte-wise differencing, then bytes regrouped most-significant first
      const out = new Uint8Array(data.length);
      const wc = tw * chunkSpp;
      for (let y = 0; y < rows; y++) {
        const row = data.subarray(y * rowBytes, (y + 1) * rowBytes);
        for (let k = 1; k < rowBytes; k++) row[k] = (row[k] + row[k - 1]) & 0xff;
        for (let i = 0; i < wc; i++) {
          for (let b = 0; b < bps; b++) out[y * rowBytes + i * bps + (le ? bps - 1 - b : b)] = row[b * wc + i];
        }
      }
      data = out;
    }
    const dv = view(data);
    for (let y = 0; y < rows; y++) {
      const gy = cy * th + y;
      if (gy >= height) break;
      for (let x = 0; x < tw; x++) {
        const gx = cx * tw + x;
        if (gx >= width) break;
        for (let s = 0; s < bandsToRead; s++) bands[s][gy * width + gx] = readSample(dv, y * rowBytes + (x * chunkSpp + s) * bps);
      }
    }
    if (planar === 2 && ci + 1 >= across * down) break; // first band only
  }

  const nd = tags.get(42113);
  const nodata = typeof nd === 'string' && nd.trim() !== '' && isFinite(Number(nd)) ? Number(nd) : null;

  // georeferencing
  let geo: Raster['geo'] = null;
  const keys = arr(34735);
  let epsg: number | null = null, pixelIsPoint = false;
  if (keys && keys.length >= 4) {
    for (let k = 0; k < keys[3]; k++) {
      const [id, loc, , val] = keys.slice(4 + k * 4, 8 + k * 4);
      if (loc !== 0) continue;
      if (id === 3072 && val !== 32767) epsg = val;
      if (id === 2048 && val !== 32767 && epsg == null) epsg = val;
      if (id === 1025) pixelIsPoint = val === 2;
    }
  }
  const tie = arr(33922), scale = arr(33550), mt = arr(34264);
  if (tie && scale && tie.length >= 6) {
    const [i, j, , X, Y] = tie;
    geo = { originX: X - i * scale[0], originY: Y + j * scale[1], sx: scale[0], sy: scale[1], epsg, pixelIsPoint };
  } else if (mt && mt.length >= 16) {
    if (Math.abs(mt[1]) > 1e-12 || Math.abs(mt[4]) > 1e-12) throw new RangeError('rotated rasters are not supported');
    geo = { originX: mt[3], originY: mt[7], sx: mt[0], sy: -mt[5], epsg, pixelIsPoint };
  }
  if (geo && pixelIsPoint) { geo.originX -= geo.sx / 2; geo.originY += geo.sy / 2; }
  return { width, height, samples: spp, bits, format, bands, nodata, geo };
}
