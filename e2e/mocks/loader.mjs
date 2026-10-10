// ESM resolve hook registered by preload.cjs. Next.js loads chromadb and @xenova/transformers
// with import(), which skips require hooks, so point those imports at the fakes here.
const FAKES = {
  chromadb: new URL("./chromadb.mjs", import.meta.url).href,
  "@xenova/transformers": new URL("./transformers.mjs", import.meta.url).href,
};

export async function resolve(specifier, context, nextResolve) {
  if (FAKES[specifier]) return { url: FAKES[specifier], shortCircuit: true };
  return nextResolve(specifier, context);
}
