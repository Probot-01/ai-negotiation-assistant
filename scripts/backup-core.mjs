/**
 * Backup and restore of everything NegotiationIQ stores: the data/ folder (JSON
 * files per meeting) and the ChromaDB collections (exported through Chroma's API,
 * so it works when Chroma runs as a separate service, as on Railway).
 *
 * One backup is one file, BACKUP_DIR/negoiq-backup-<UTC time>.tar.gz, holding
 *   data/...         a copy of the data folder (without the backups themselves)
 *   chroma.json      every collection with its ids, documents, metadata and embeddings
 *   manifest.json    when it was made and what it holds
 *
 * Used by scripts/backup.mjs, scripts/restore.mjs and the daily in-app schedule
 * (lib/backup/schedule.ts). Plain JavaScript so it runs with `node` and inside Next.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const BACKUP_PREFIX = "negoiq-backup-";
export const BACKUP_SUFFIX = ".tar.gz";
export const DEFAULT_BACKUP_KEEP = 7;
const CHROMA_PAGE = 100;
const CHROMA_RECORD_PAGE = 500;

/** @typedef {Record<string, string | undefined>} Env */

/** The app's data folder. Same as the `data` path the stores use (process.cwd()/data). */
export const defaultDataDir = (cwd = process.cwd()) => path.resolve(cwd, "data");

/**
 * Where backups go: BACKUP_DIR, or data/backups.
 * @param {Env} [env]
 * @param {string} [dataDir]
 */
export function backupDir(env = process.env, dataDir = defaultDataDir()) {
  const configured = env.BACKUP_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(dataDir, "backups");
}

/**
 * How many daily backups to keep. 0 turns the daily backup off. Default 7.
 * @param {Env} [env]
 */
export function backupKeep(env = process.env) {
  const raw = env.BACKUP_KEEP?.trim();
  if (!raw) return DEFAULT_BACKUP_KEEP;
  return /^\d+$/.test(raw) ? Number(raw) : DEFAULT_BACKUP_KEEP;
}

/**
 * Same rules as chromaConnection() in lib/db/vectorStore.ts (a test keeps them equal).
 * @param {Env} [env]
 */
export function chromaConnection(env = process.env) {
  const rawHost = env.CHROMA_HOST?.trim() || "localhost";
  const envPort = Number(env.CHROMA_PORT) || undefined;
  if (/^https?:\/\//i.test(rawHost)) {
    try {
      const url = new URL(rawHost);
      const ssl = url.protocol === "https:";
      return { host: url.hostname, port: Number(url.port) || envPort || (ssl ? 443 : 8000), ssl };
    } catch {
      // Fall through and treat it as a bare host name.
    }
  }
  return { host: rawHost, port: envPort ?? 8000, ssl: false };
}

/** @param {Env} [env] */
export async function createChromaClient(env = process.env) {
  const { ChromaClient } = await import("chromadb");
  return new ChromaClient(chromaConnection(env));
}

/** Collections are read and written with precomputed embeddings only. */
const NO_EMBEDDER = {
  name: "negotiationiq-precomputed",
  async generate() {
    throw new Error("Backups carry their embeddings; nothing should be embedded here.");
  },
};

/** Every collection, with all of its records. */
export async function exportChroma(client) {
  const collections = [];
  for (let offset = 0; ; offset += CHROMA_PAGE) {
    const page = await client.listCollections({ limit: CHROMA_PAGE, offset });
    for (const collection of page) {
      const records = { ids: [], documents: [], metadatas: [], embeddings: [] };
      for (let at = 0; ; at += CHROMA_RECORD_PAGE) {
        const got = await collection.get({
          include: ["documents", "metadatas", "embeddings"],
          limit: CHROMA_RECORD_PAGE,
          offset: at,
        });
        records.ids.push(...got.ids);
        records.documents.push(...(got.documents ?? got.ids.map(() => null)));
        records.metadatas.push(...(got.metadatas ?? got.ids.map(() => null)));
        records.embeddings.push(...(got.embeddings ?? []).map((e) => Array.from(e)));
        if (got.ids.length < CHROMA_RECORD_PAGE) break;
      }
      let space;
      try {
        space = collection.configuration?.hnsw?.space ?? collection.configuration?.spann?.space;
      } catch {
        space = undefined;
      }
      collections.push({ name: collection.name, metadata: collection.metadata ?? null, space: space ?? null, ...records });
    }
    if (page.length < CHROMA_PAGE) break;
  }
  return { collections };
}

/** Recreates each collection from an export. An existing collection with the same name is replaced. */
export async function importChroma(client, exported) {
  let records = 0;
  for (const c of exported.collections ?? []) {
    try {
      await client.deleteCollection({ name: c.name });
    } catch {
      // Not there yet.
    }
    const collection = await client.createCollection({
      name: c.name,
      ...(c.metadata && Object.keys(c.metadata).length ? { metadata: c.metadata } : {}),
      ...(c.space ? { configuration: { hnsw: { space: c.space } } } : {}),
      embeddingFunction: NO_EMBEDDER,
    });
    for (let at = 0; at < c.ids.length; at += CHROMA_RECORD_PAGE) {
      const end = at + CHROMA_RECORD_PAGE;
      const nullToUndefined = (list) => list.slice(at, end).map((v) => (v === null ? undefined : v));
      await collection.add({
        ids: c.ids.slice(at, end),
        embeddings: c.embeddings.slice(at, end),
        documents: nullToUndefined(c.documents),
        metadatas: nullToUndefined(c.metadatas),
      });
    }
    records += c.ids.length;
  }
  return { collections: exported.collections?.length ?? 0, records };
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}: ${stderr.trim()}`))
    );
  });
}

/** Archive name for a time, e.g. negoiq-backup-2026-11-28T21-50-00Z.tar.gz. Sorts by time. */
export function backupName(now = new Date()) {
  return `${BACKUP_PREFIX}${now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-")}${BACKUP_SUFFIX}`;
}

/** Backups in `dir`, oldest first. */
export function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(BACKUP_PREFIX) && f.endsWith(BACKUP_SUFFIX))
    .sort()
    .map((f) => path.join(dir, f));
}

/** When the newest backup was made, or null. */
export function latestBackupTime(dir) {
  const all = listBackups(dir);
  return all.length ? fs.statSync(all[all.length - 1]).mtimeMs : null;
}

/** Deletes all but the newest `keep` backups. Returns the deleted paths. */
export function pruneBackups(dir, keep) {
  if (keep <= 0) return [];
  const all = listBackups(dir);
  const old = all.slice(0, Math.max(0, all.length - keep));
  for (const file of old) fs.rmSync(file, { force: true });
  return old;
}

/**
 * Writes one backup. `chroma` is a Chroma client, or null to skip the search index.
 * A Chroma failure doesn't stop the data/ backup; it is recorded in the manifest
 * and returned as `chromaError`.
 * @param {{ dataDir?: string, outDir?: string, keep?: number, chroma?: any, now?: Date }} [options]
 */
export async function createBackup({ dataDir = defaultDataDir(), outDir, keep = DEFAULT_BACKUP_KEEP, chroma = null, now = new Date() } = {}) {
  outDir = path.resolve(outDir ?? backupDir(process.env, dataDir));
  dataDir = path.resolve(dataDir);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const name = backupName(now);
  const staging = fs.mkdtempSync(path.join(outDir, ".staging-"));
  const partial = path.join(outDir, `${name}.partial`);
  try {
    let chromaError = null;
    let exported = { collections: [] };
    if (chroma) {
      try {
        exported = await exportChroma(chroma);
      } catch (error) {
        chromaError = error?.message ?? String(error);
      }
    }
    fs.writeFileSync(path.join(staging, "chroma.json"), JSON.stringify(exported));
    const manifest = {
      app: "NegotiationIQ",
      version: 1,
      createdAt: now.toISOString(),
      chroma: chroma
        ? chromaError
          ? { included: false, error: chromaError }
          : { included: true, collections: exported.collections.length, records: exported.collections.reduce((n, c) => n + c.ids.length, 0) }
        : { included: false, error: "skipped" },
    };
    fs.writeFileSync(path.join(staging, "manifest.json"), JSON.stringify(manifest, null, 2));

    const args = ["-czf", partial];
    const rel = path.relative(dataDir, outDir);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      // The backups folder sits inside data/: leave it (and its staging folder) out.
      args.push(`--exclude=${path.basename(dataDir)}/${rel.split(path.sep).join("/")}`);
    }
    args.push("-C", path.dirname(dataDir), path.basename(dataDir), "-C", staging, "chroma.json", "manifest.json");
    await run("tar", args);

    const file = path.join(outDir, name);
    fs.renameSync(partial, file);
    const pruned = pruneBackups(outDir, keep);
    return { file, bytes: fs.statSync(file).size, manifest, chromaError, pruned };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.rmSync(partial, { force: true });
  }
}

/**
 * Restores a backup into `dataDir`. The current contents of data/ (except the
 * backups folder) are moved aside to data/backups/pre-restore-<time>/ first, so
 * nothing is lost. Moving entries rather than the folder itself works when
 * data/ is a mounted volume. Pass `chroma: null` to leave the search index alone.
 * @param {{ file: string, dataDir?: string, outDir?: string, chroma?: any, now?: Date }} options
 */
export async function restoreBackup({ file, dataDir = defaultDataDir(), outDir, chroma = null, now = new Date() }) {
  file = path.resolve(file);
  dataDir = path.resolve(dataDir);
  outDir = path.resolve(outDir ?? backupDir(process.env, dataDir));
  if (!fs.existsSync(file)) throw new Error(`No backup at ${file}`);
  fs.mkdirSync(outDir, { recursive: true });

  const work = fs.mkdtempSync(path.join(outDir, ".restore-"));
  try {
    await run("tar", ["-xzf", file, "-C", work]);
    const manifestPath = path.join(work, "manifest.json");
    if (!fs.existsSync(manifestPath)) throw new Error("Not a NegotiationIQ backup (manifest.json is missing)");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const extractedData = fs.readdirSync(work).find((entry) => fs.statSync(path.join(work, entry)).isDirectory());
    if (!extractedData) throw new Error("The backup holds no data folder");

    fs.mkdirSync(dataDir, { recursive: true });
    const aside = path.join(outDir, `pre-restore-${now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-")}`);
    const skip = new Set([path.resolve(outDir)]);
    const current = fs.readdirSync(dataDir).filter((entry) => !skip.has(path.join(dataDir, entry)));
    if (current.length) {
      fs.mkdirSync(aside, { recursive: true });
      for (const entry of current) moveEntry(path.join(dataDir, entry), path.join(aside, entry));
    }
    const source = path.join(work, extractedData);
    for (const entry of fs.readdirSync(source)) moveEntry(path.join(source, entry), path.join(dataDir, entry));

    let chromaResult = null;
    if (chroma && manifest.chroma?.included) {
      const exported = JSON.parse(fs.readFileSync(path.join(work, "chroma.json"), "utf8"));
      chromaResult = await importChroma(chroma, exported);
    }
    return { manifest, movedAside: current.length ? aside : null, chroma: chromaResult };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** rename, or copy then delete when the two paths are on different disks. */
function moveEntry(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (error?.code !== "EXDEV") throw error;
    fs.cpSync(from, to, { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}
