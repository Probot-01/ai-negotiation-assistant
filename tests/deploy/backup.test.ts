import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  backupDir,
  backupKeep,
  backupName,
  chromaConnection,
  createBackup,
  listBackups,
  restoreBackup,
} from "@/scripts/backup-core.mjs";
import { chromaConnection as appChromaConnection } from "@/lib/db/vectorStore";
import { backupIsDue, BACKUP_EVERY_MS, runDueBackup } from "@/lib/backup/schedule";

type Rec = { ids: string[]; embeddings: number[][]; documents: (string | null)[]; metadatas: (Record<string, unknown> | null)[] };

/** In-memory stand-in for the parts of ChromaClient the backup uses. */
function fakeChroma(initial: Record<string, Rec> = {}) {
  const store = new Map<string, Rec & { space?: string }>(Object.entries(initial));
  const handle = (name: string) => ({
    name,
    metadata: undefined,
    configuration: { hnsw: { space: store.get(name)?.space ?? "cosine" } },
    async get({ limit, offset }: { limit: number; offset: number }) {
      const r = store.get(name)!;
      const s = (list: unknown[]) => list.slice(offset, offset + limit);
      return { ids: s(r.ids), embeddings: s(r.embeddings), documents: s(r.documents), metadatas: s(r.metadatas) };
    },
    async add(rows: Rec) {
      const r = store.get(name)!;
      r.ids.push(...rows.ids);
      r.embeddings.push(...rows.embeddings);
      r.documents.push(...rows.documents.map((d) => d ?? null));
      r.metadatas.push(...rows.metadatas.map((m) => m ?? null));
    },
  });
  return {
    store,
    async listCollections({ limit, offset }: { limit: number; offset: number }) {
      return Array.from(store.keys()).slice(offset, offset + limit).map(handle);
    },
    async deleteCollection({ name }: { name: string }) {
      if (!store.delete(name)) throw new Error("not found");
    },
    async createCollection({ name, configuration }: { name: string; configuration?: { hnsw?: { space?: string } } }) {
      store.set(name, { ids: [], embeddings: [], documents: [], metadatas: [], space: configuration?.hnsw?.space });
      return handle(name);
    },
  };
}

const dirs: string[] = [];
function tempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-backup-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function write(file: string, body: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

describe("data backup", () => {
  it("backs up data/ and Chroma, then restores both", async () => {
    const root = tempRoot();
    const dataDir = path.join(root, "data");
    const outDir = path.join(dataDir, "backups");
    write(path.join(dataDir, "graphs", "m1.json"), '{"graph":1}');
    write(path.join(dataDir, "outcomes", "m1.json"), '{"won":true}');
    write(path.join(outDir, "old-junk.txt"), "must not be inside the archive");
    const chroma = fakeChroma({
      meeting_m1: { ids: ["a", "b"], embeddings: [[0.1, 0.2], [0.3, 0.4]], documents: ["doc a", null], metadatas: [{ k: 1 }, null] },
    });

    const made = await createBackup({ dataDir, outDir, keep: 7, chroma, now: new Date("2026-11-28T10:00:00Z") });
    expect(path.basename(made.file)).toBe("negoiq-backup-2026-11-28T10-00-00Z.tar.gz");
    expect(made.manifest.chroma).toEqual({ included: true, collections: 1, records: 2 });
    expect(fs.readdirSync(outDir).filter((f) => f.startsWith("."))).toEqual([]);

    // Things change after the backup: a file is edited, one is added, Chroma loses data.
    write(path.join(dataDir, "graphs", "m1.json"), '{"graph":"changed"}');
    write(path.join(dataDir, "recaps", "m2.json"), "{}");
    chroma.store.clear();

    const restored = await restoreBackup({ file: made.file, dataDir, outDir, chroma, now: new Date("2026-11-29T10:00:00Z") });
    expect(fs.readFileSync(path.join(dataDir, "graphs", "m1.json"), "utf8")).toBe('{"graph":1}');
    expect(fs.readFileSync(path.join(dataDir, "outcomes", "m1.json"), "utf8")).toBe('{"won":true}');
    expect(fs.existsSync(path.join(dataDir, "recaps"))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, "backups", "old-junk.txt"))).toBe(true);
    // Nothing is thrown away: what was there is moved aside.
    expect(fs.readFileSync(path.join(restored.movedAside!, "graphs", "m1.json"), "utf8")).toBe('{"graph":"changed"}');
    expect(fs.existsSync(path.join(restored.movedAside!, "recaps", "m2.json"))).toBe(true);
    expect(restored.chroma).toEqual({ collections: 1, records: 2 });
    expect(chroma.store.get("meeting_m1")).toMatchObject({
      ids: ["a", "b"],
      embeddings: [[0.1, 0.2], [0.3, 0.4]],
      documents: ["doc a", null],
      space: "cosine",
    });
  });

  it("still backs up data/ when Chroma is down", async () => {
    const root = tempRoot();
    const dataDir = path.join(root, "data");
    write(path.join(dataDir, "graphs", "m1.json"), "{}");
    const down = { listCollections: async () => { throw new Error("connect ECONNREFUSED"); } };
    const made = await createBackup({ dataDir, outDir: path.join(root, "bk"), chroma: down });
    expect(fs.existsSync(made.file)).toBe(true);
    expect(made.chromaError).toContain("ECONNREFUSED");
    expect(made.manifest.chroma).toEqual({ included: false, error: "connect ECONNREFUSED" });

    // Restoring that backup leaves Chroma alone.
    const chroma = fakeChroma({ meeting_x: { ids: ["z"], embeddings: [[1]], documents: ["z"], metadatas: [null] } });
    const restored = await restoreBackup({ file: made.file, dataDir, outDir: path.join(root, "bk"), chroma });
    expect(restored.chroma).toBeNull();
    expect(chroma.store.has("meeting_x")).toBe(true);
  });

  it("keeps only the newest BACKUP_KEEP backups", async () => {
    const root = tempRoot();
    const dataDir = path.join(root, "data");
    const outDir = path.join(root, "bk");
    for (let day = 1; day <= 4; day++) {
      await createBackup({ dataDir, outDir, keep: 2, now: new Date(`2026-11-0${day}T03:00:00Z`) });
    }
    expect(listBackups(outDir).map((f) => path.basename(f))).toEqual([
      backupName(new Date("2026-11-03T03:00:00Z")),
      backupName(new Date("2026-11-04T03:00:00Z")),
    ]);
  });

  it("refuses a file that isn't a backup", async () => {
    const root = tempRoot();
    await expect(restoreBackup({ file: path.join(root, "nope.tar.gz"), dataDir: path.join(root, "data") })).rejects.toThrow(
      /No backup/
    );
  });
});

describe("backup settings", () => {
  it("reads BACKUP_DIR and BACKUP_KEEP", () => {
    expect(backupDir({}, "/srv/data")).toBe(path.join("/srv/data", "backups"));
    expect(backupDir({ BACKUP_DIR: "/mnt/backups" }, "/srv/data")).toBe(path.resolve("/mnt/backups"));
    expect(backupKeep({})).toBe(7);
    expect(backupKeep({ BACKUP_KEEP: "14" })).toBe(14);
    expect(backupKeep({ BACKUP_KEEP: "0" })).toBe(0);
    expect(backupKeep({ BACKUP_KEEP: "lots" })).toBe(7);
  });

  it("connects to Chroma exactly like the app", () => {
    for (const env of [
      {},
      { CHROMA_HOST: "chroma", CHROMA_PORT: "8000" },
      { CHROMA_HOST: "https://chroma.example.com" },
      { CHROMA_HOST: "http://chroma.internal:9000", CHROMA_PORT: "8000" },
    ]) {
      expect(chromaConnection(env)).toEqual(appChromaConnection(env));
    }
  });

  it("is due when there is no backup or the last one is a day old", () => {
    const now = Date.UTC(2026, 10, 28);
    expect(backupIsDue(null, now)).toBe(true);
    expect(backupIsDue(now - BACKUP_EVERY_MS + 60_000, now)).toBe(false);
    expect(backupIsDue(now - BACKUP_EVERY_MS, now)).toBe(true);
  });

  it("makes the daily backup once, even when Chroma is unreachable", async () => {
    const env = { BACKUP_DIR: tempRoot(), CHROMA_HOST: "127.0.0.1", CHROMA_PORT: "1" };
    const now = Date.now();
    expect(await runDueBackup(env, now)).toBe("done");
    expect(listBackups(env.BACKUP_DIR)).toHaveLength(1);
    expect(await runDueBackup(env, now + 60_000)).toBe("skipped");
  });
});
