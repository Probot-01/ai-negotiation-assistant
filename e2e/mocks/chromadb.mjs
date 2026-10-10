// The fake lives in preload.cjs so require() and import() share one in-memory store.
const fake = globalThis.__e2eFakes.chromadb;
export const ChromaClient = fake.ChromaClient;
export const ChromaNotFoundError = fake.ChromaNotFoundError;
export const Collection = fake.Collection;
export default fake;
