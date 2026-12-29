/**
 * Writes a model as small as it goes without a visible loss. gltf-transform compresses with the older meshopt codec and leaves
 * coordinates of repeated pictures (outside 0..1) as plain floats, more than half of our files; here every kind of data gets the
 * filter that suits it and the newer codec (KHR_meshopt_compression, understood by the decoder that comes with three.js).
 */
import { MeshoptEncoder } from 'meshoptimizer';

const EXT = 'KHR_meshopt_compression',
  TYPE = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array },
  SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 },
  FULL = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 },
  pad4 = (n) => (n + 3) & ~3;

/**
 * `glb`: a binary file without compression (its positions, weights and colours may be quantised already).
 * `normal`: bits per axis of a normal (up to 8 take four bytes, more take eight); `uv`: bits of a picture coordinate over the range
 * the mesh uses; `weight`: bits of a bone weight.
 */
export function squeeze(glb, { normal = 8, uv = 12, weight = 8 } = {}) {
  const head = new DataView(glb.buffer, glb.byteOffset),
    size = head.getUint32(12, true),
    json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + size))),
    bin = glb.subarray(20 + size + 8),
    role = new Map();
  for (const m of json.meshes ?? [])
    for (const p of m.primitives) {
      for (const [k, i] of Object.entries(p.attributes)) role.set(i, k);
      if (p.indices !== undefined) role.set(p.indices, 'INDEX');
    }
  const parts = [],
    views = [];
  let at = 0,
    plain = 0;
  const put = (bytes) => {
    const from = at;
    parts.push([from, bytes]);
    at = pad4(at + bytes.length);
    return from;
  };
  const packed = (bytes, count, stride, mode, filter, target) => {
    const out = MeshoptEncoder.encodeGltfBuffer(bytes, count, stride, mode, mode === 'ATTRIBUTES' ? 1 : undefined),
      from = put(out);
    views.push({
      buffer: 1,
      byteOffset: plain,
      byteLength: count * stride,
      ...(mode === 'ATTRIBUTES' ? { byteStride: stride } : {}),
      target,
      extensions: {
        [EXT]: { buffer: 0, byteOffset: from, byteLength: out.length, byteStride: stride, count, mode, ...(filter ? { filter } : {}) },
      },
    });
    plain = pad4(plain + count * stride);
    return views.length - 1;
  };
  /** Values of an accessor as numbers; normalised integers become fractions. */
  const read = (a) => {
    const n = SIZE[a.type],
      T = TYPE[a.componentType],
      v = json.bufferViews[a.bufferView],
      step = (v.byteStride ?? n * T.BYTES_PER_ELEMENT) / T.BYTES_PER_ELEMENT,
      o = (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
      src = new T(bin.slice(o, o + (step * (a.count - 1) + n) * T.BYTES_PER_ELEMENT).buffer),
      out = new (T === Float32Array ? Float32Array : T)(a.count * n);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = src[i * step + k];
    return out;
  };
  const old = json.bufferViews;
  (json.accessors ?? []).forEach((a, i) => {
    const kind = role.get(i),
      raw = read(a),
      n = SIZE[a.type];
    delete a.byteOffset;
    if (kind === 'INDEX') {
      const big = a.count && raw.reduce((x, y) => Math.max(x, y), 0) > 65534,
        ix = big ? Uint32Array.from(raw) : Uint16Array.from(raw);
      a.componentType = big ? 5125 : 5123;
      a.bufferView = packed(new Uint8Array(ix.buffer), a.count, ix.BYTES_PER_ELEMENT, 'TRIANGLES', undefined, 34963);
      return;
    }
    if (kind === 'NORMAL') {
      const f = new Float32Array(a.count * 4),
        k = a.normalized ? 1 / FULL[a.componentType] : 1;
      for (let v = 0; v < a.count; v++) {
        const x = raw[v * 3] * k,
          y = raw[v * 3 + 1] * k,
          z = raw[v * 3 + 2] * k,
          l = Math.hypot(x, y, z) || 1;
        f.set([x / l, y / l, z / l, 0], v * 4);
      }
      const wide = normal > 8;
      Object.assign(a, { componentType: wide ? 5122 : 5120, normalized: true });
      delete a.min;
      delete a.max;
      a.bufferView = packed(
        MeshoptEncoder.encodeFilterOct(f, a.count, wide ? 8 : 4, normal),
        a.count,
        wide ? 8 : 4,
        'ATTRIBUTES',
        'OCTAHEDRAL',
        34962,
      );
      return;
    }
    if (kind?.startsWith('TEXCOORD') && a.componentType === 5126) {
      a.bufferView = packed(
        MeshoptEncoder.encodeFilterExp(raw, a.count, 8, uv, 'SharedComponent'),
        a.count,
        8,
        'ATTRIBUTES',
        'EXPONENTIAL',
        34962,
      );
      return;
    }
    if (kind) {
      let data = raw;
      if (kind.startsWith('WEIGHTS') && a.componentType === 5126) {
        // four shares that still add up to exactly one
        const full = weight > 8 ? 65535 : 255,
          T = weight > 8 ? Uint16Array : Uint8Array;
        data = new T(raw.length);
        for (let v = 0; v < a.count; v++) {
          let left = full,
            top = 0;
          for (let k = 0; k < 4; k++) {
            const w = Math.round(raw[v * 4 + k] * full);
            data[v * 4 + k] = w;
            left -= w;
            if (raw[v * 4 + k] > raw[v * 4 + top]) top = k;
          }
          data[v * 4 + top] += left;
        }
        Object.assign(a, { componentType: weight > 8 ? 5123 : 5121, normalized: true });
        delete a.min;
        delete a.max;
      }
      const B = data.BYTES_PER_ELEMENT,
        stride = pad4(n * B),
        out = new data.constructor((a.count * stride) / B);
      for (let v = 0; v < a.count; v++) for (let k = 0; k < n; k++) out[(v * stride) / B + k] = data[v * n + k];
      a.bufferView = packed(new Uint8Array(out.buffer), a.count, stride, 'ATTRIBUTES', undefined, 34962);
      return;
    }
    // bind poses and the like: a few hundred bytes, left alone
    views.push({ buffer: 0, byteOffset: put(new Uint8Array(raw.buffer)), byteLength: raw.byteLength });
    a.bufferView = views.length - 1;
  });
  for (const g of json.images ?? []) {
    const v = old[g.bufferView],
      o = v.byteOffset ?? 0;
    views.push({ buffer: 0, byteOffset: put(bin.slice(o, o + v.byteLength)), byteLength: v.byteLength });
    g.bufferView = views.length - 1;
  }
  json.bufferViews = views;
  json.buffers = [{ byteLength: at }, { byteLength: plain, extensions: { [EXT]: { fallback: true } } }];
  for (const k of ['extensionsUsed', 'extensionsRequired']) json[k] = [...new Set([...(json[k] ?? []), EXT, 'KHR_mesh_quantization'])];
  const text = new TextEncoder().encode(JSON.stringify(json)),
    out = new Uint8Array(12 + 8 + pad4(text.length) + 8 + at),
    d = new DataView(out.buffer);
  d.setUint32(0, 0x46546c67, true);
  d.setUint32(4, 2, true);
  d.setUint32(8, out.length, true);
  d.setUint32(12, pad4(text.length), true);
  d.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + pad4(text.length));
  out.set(text, 20);
  const o = 20 + pad4(text.length);
  d.setUint32(o, at, true);
  d.setUint32(o + 4, 0x004e4942, true);
  for (const [from, bytes] of parts) out.set(bytes, o + 8 + from);
  return out;
}
