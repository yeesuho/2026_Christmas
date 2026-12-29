import { dirname, join } from 'node:path';

/**
 * The "compat" build of Rapier carries its WebAssembly as 4 MB of base64 inside the script. The production build ships the real
 * .wasm file instead: about 0.3 MB less to download after compression and nothing to decode. It comes through the same line as all
 * other files (src/core/Net.ts), so a dropped connection does not end the piece here either.
 */
export const rapierWasm = {
  name: 'rapier-wasm',
  apply: 'build' as const,
  enforce: 'pre' as const,
  transform(code: string, id: string): { code: string; map: null } | undefined {
    const file = id.split('?')[0].replaceAll('\\', '/');
    if (!file.endsWith('rapier3d-compat/dist/rapier.mjs')) return undefined;
    const m = /[\w$]+\.toByteArray\("[A-Za-z0-9+/=]{20000,}"\)\.buffer/.exec(code);
    if (!m) throw new Error('rapier-wasm: embedded WebAssembly not found; the package layout has changed');
    const wasm = join(dirname(file), 'rapier_wasm3d_bg.wasm').replaceAll('\\', '/');
    return {
      code: `import __rapierWasm from ${JSON.stringify(`${wasm}?url`)};\nimport { engine as __engine } from '/src/core/Net.ts';\n${code.slice(0, m.index)}__engine(__rapierWasm)${code.slice(m.index + m[0].length)}`,
      map: null,
    };
  },
};
