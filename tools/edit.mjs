// Dev helper: node tools/edit.mjs edits.json  -> [{file, find, replace}] ; every `find` must match exactly once.
import { readFileSync, writeFileSync } from 'node:fs';
let bad = 0;
const cache = new Map();
for (const e of JSON.parse(readFileSync(process.argv[2], 'utf8'))) {
  const t = cache.get(e.file) ?? readFileSync(e.file, 'utf8');
  const n = t.split(e.find).length - 1;
  if (n !== 1) {
    console.log(`x${n} ${e.file}: ${e.find.slice(0, 90)}`);
    bad++;
    cache.set(e.file, t);
    continue;
  }
  cache.set(
    e.file,
    t.replace(e.find, () => e.replace),
  );
}
for (const [f, t] of cache) writeFileSync(f, t);
console.log(bad ? `${bad} failed` : 'all applied');
