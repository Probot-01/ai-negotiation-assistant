import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtractedEntity } from "@/types/entity";

let tmpRoot: string;
let graph: typeof import("@/lib/db/knowledgeGraph");

beforeEach(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "negoiq-graph-"));
  vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  vi.resetModules();
  graph = await import("@/lib/db/knowledgeGraph");
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function entity(id: string, name: string, type: ExtractedEntity["type"], extra: Partial<ExtractedEntity> = {}): ExtractedEntity {
  return { id, name, type, attributes: {}, relatedClaims: [], sourceId: "s1", ...extra };
}

describe("inferRelations", () => {
  it("links entities from the same source with mentioned_with", () => {
    const edges = graph.inferRelations([entity("a", "Jane", "person"), entity("b", "Acme", "company"), entity("c", "Bob", "person", { sourceId: "s2" })]);
    expect(edges).toEqual([{ fromEntityId: "a", toEntityId: "b", relationType: "mentioned_with", meetingId: "" }]);
  });

  it("adds works_at when a person's attribute names a company", () => {
    const edges = graph.inferRelations([
      entity("p", "Jane Smith", "person", { attributes: { employer: "acme corp" }, sourceId: "x" }),
      entity("c", "Acme Corp", "company", { sourceId: "y" }),
    ]);
    expect(edges).toContainEqual({ fromEntityId: "p", toEntityId: "c", relationType: "works_at", meetingId: "" });
  });
});

describe("addEntities", () => {
  it("merges same-name, same-type entities and keeps the first id", () => {
    graph.addEntities("m1", [entity("a", "Acme Corp", "company", { attributes: { industry: "SaaS" }, relatedClaims: ["claim 1"] })]);
    graph.addEntities("m1", [
      entity("b", "ACME CORP", "company", { attributes: { employees: 200 }, relatedClaims: ["claim 1", "claim 2"] }),
    ]);

    const acme = graph.getEntityByName("m1", "acme corp")!;
    expect(acme.id).toBe("a");
    expect(acme.attributes).toEqual({ industry: "SaaS", employees: 200 });
    expect(acme.relatedClaims).toEqual(["claim 1", "claim 2"]);
  });

  it("does not duplicate edges and stamps them with the meeting id", () => {
    const batch = [entity("a", "Jane", "person"), entity("b", "Acme", "company")];
    graph.addEntities("m2", batch);
    graph.addEntities("m2", batch);
    const saved = JSON.parse(fs.readFileSync(path.join(tmpRoot, "data", "graphs", "m2.json"), "utf8"));
    expect(saved.edges).toEqual([{ fromEntityId: "a", toEntityId: "b", relationType: "mentioned_with", meetingId: "m2" }]);
  });

  it("keeps meetings separate", () => {
    graph.addEntities("m3", [entity("a", "Globex", "company")]);
    expect(graph.getEntityByName("m4", "Globex")).toBeNull();
  });

  it("refuses an unsafe meeting id", () => {
    expect(() => graph.addEntities("../escape", [entity("a", "X", "company")])).toThrow("Invalid meetingId");
  });
});

describe("queryGraph", () => {
  it("finds partial name matches with their neighbours, once each", () => {
    graph.addEntities("m5", [entity("p", "Rajan Sharma", "person"), entity("c", "Tata Motors", "company")]);
    const result = graph.queryGraph("m5", ["Rajan", "Rajan Sharma", "Unknown"]);
    expect(result).toHaveLength(1);
    expect(result[0].entity.id).toBe("p");
    expect(result[0].related.map((e) => e.id)).toEqual(["c"]);
  });

  it("returns nothing for a meeting with no graph", () => {
    expect(graph.queryGraph("no-graph", ["Anyone"])).toEqual([]);
  });
});
