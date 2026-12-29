import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { levels, type Ask, type Level } from './thin';

/** Thins out meshes while the page goes on drawing the hall. */
const page = self as unknown as {
  onmessage: (e: MessageEvent<[number, Ask]>) => void;
  postMessage: (m: unknown, give: Transferable[]) => void;
};
page.onmessage = async ({ data: [id, ask] }) => {
  let out: Level[] | null = null;
  try {
    await MeshoptSimplifier.ready;
    // copies: the lists are parts of larger blocks
    out = levels(MeshoptSimplifier, ask).map((l) => ({ idx: l.idx.slice(), err: l.err }));
  } catch {
    // no memory for it here: an empty answer, and the page does it itself
  }
  page.postMessage([id, out], out ? out.map((l) => l.idx.buffer) : []);
};
