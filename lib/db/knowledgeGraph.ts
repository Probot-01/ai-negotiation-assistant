/**
 * lib/db/knowledgeGraph.ts
 *
 * Should migrate to Neo4j or similar once meeting volume justifies it — 
 * the interface of these functions should stay the same, only the storage layer changes.
 */

import fs from "fs";
import path from "path";
import type { ExtractedEntity } from "@/types/entity";
import { meetingDataPath } from "@/lib/security/meetingId";

export interface Edge {
  fromEntityId: string;
  toEntityId: string;
  relationType: "works_at" | "mentioned_with" | "made_statement_about";
  meetingId: string;
}

export interface GraphData {
  nodes: Record<string, ExtractedEntity>;
  edges: Edge[];
}

function getGraphFilePath(meetingId: string): string {
  return meetingDataPath("graphs", meetingId);
}

function loadGraph(meetingId: string): GraphData {
  const filePath = getGraphFilePath(meetingId);
  if (fs.existsSync(filePath)) {
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    } catch {
      return { nodes: {}, edges: [] };
    }
  }
  return { nodes: {}, edges: [] };
}

function saveGraph(meetingId: string, graph: GraphData): void {
  const dir = path.join(process.cwd(), "data", "graphs");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(getGraphFilePath(meetingId), JSON.stringify(graph, null, 2));
}

/**
 * Merges new entities into the graph, accumulating facts on existing nodes.
 */
export function addEntities(meetingId: string, entities: ExtractedEntity[]): void {
  const graph = loadGraph(meetingId);

  // 1. Merge nodes
  const canonicalEntities: ExtractedEntity[] = [];

  for (const entity of entities) {
    // Check if an entity with the same name + type already exists (case-insensitive)
    const existingNode = Object.values(graph.nodes).find(
      (n) => n.name.toLowerCase() === entity.name.toLowerCase() && n.type === entity.type
    );

    if (existingNode) {
      // MERGE attributes
      existingNode.attributes = { ...existingNode.attributes, ...entity.attributes };
      
      // MERGE and deduplicate related claims
      existingNode.relatedClaims = Array.from(
        new Set([...existingNode.relatedClaims, ...entity.relatedClaims])
      );
      
      // Update entity reference so inferRelations uses the canonical existing ID
      canonicalEntities.push({ ...entity, id: existingNode.id });
    } else {
      graph.nodes[entity.id] = entity;
      canonicalEntities.push(entity);
    }
  }

  // 2. Infer relations using the canonical IDs
  const newEdges = inferRelations(canonicalEntities);

  // 3. Merge edges (prevent exact duplicates)
  for (const edge of newEdges) {
    edge.meetingId = meetingId;
    const exists = graph.edges.some(
      (e) =>
        e.fromEntityId === edge.fromEntityId &&
        e.toEntityId === edge.toEntityId &&
        e.relationType === edge.relationType
    );
    if (!exists) {
      graph.edges.push(edge);
    }
  }

  // 4. Persist
  saveGraph(meetingId, graph);
}

/**
 * Infers logical edges between extracted entities.
 */
export function inferRelations(entities: ExtractedEntity[]): Edge[] {
  const edges: Edge[] = [];

  // 1. Entities extracted from the same source get a 'mentioned_with' edge
  const bySource: Record<string, ExtractedEntity[]> = {};
  for (const e of entities) {
    if (!bySource[e.sourceId]) bySource[e.sourceId] = [];
    bySource[e.sourceId].push(e);
  }

  for (const sourceId in bySource) {
    const group = bySource[sourceId];
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        // Avoid self-referencing if same ID slipped in
        if (group[i].id !== group[j].id) {
          edges.push({
            fromEntityId: group[i].id,
            toEntityId: group[j].id,
            relationType: "mentioned_with",
            meetingId: "", // Filled in during addEntities
          });
        }
      }
    }
  }

  // 2. 'works_at' heuristic: if a person's attributes point to a company's name
  for (const e1 of entities) {
    for (const key in e1.attributes) {
      const val = e1.attributes[key];
      if (typeof val === "string") {
        const matchingCompany = entities.find(
          (e2) => e2.type === "company" && e2.name.toLowerCase() === val.toLowerCase()
        );
        if (matchingCompany && matchingCompany.id !== e1.id) {
          edges.push({
            fromEntityId: e1.id,
            toEntityId: matchingCompany.id,
            relationType: "works_at",
            meetingId: "",
          });
        }
      }
    }
  }

  return edges;
}

/**
 * Every entity stored for the meeting, best-documented first (most related claims),
 * capped at `limit`. Returns [] when the meeting has no graph yet.
 */
export function listEntities(meetingId: string, limit = 50): ExtractedEntity[] {
  const graph = loadGraph(meetingId);
  return Object.values(graph.nodes)
    .sort((a, b) => (b.relatedClaims?.length ?? 0) - (a.relatedClaims?.length ?? 0))
    .slice(0, limit);
}

/**
 * Case-insensitive fuzzy match lookup for a single entity by name.
 */
export function getEntityByName(meetingId: string, name: string): ExtractedEntity | null {
  const graph = loadGraph(meetingId);
  const searchName = name.toLowerCase();

  for (const node of Object.values(graph.nodes)) {
    const nodeName = node.name.toLowerCase();
    // Handle "Rajan" matching "Rajan Sharma" or vice-versa
    if (nodeName === searchName || nodeName.includes(searchName) || searchName.includes(nodeName)) {
      return node;
    }
  }
  return null;
}

/**
 * Retrieves all entities connected by any edge to the target entity.
 */
export function getRelatedEntities(meetingId: string, entityId: string): ExtractedEntity[] {
  const graph = loadGraph(meetingId);
  const relatedIds = new Set<string>();

  for (const edge of graph.edges) {
    if (edge.fromEntityId === entityId) relatedIds.add(edge.toEntityId);
    if (edge.toEntityId === entityId) relatedIds.add(edge.fromEntityId);
  }

  return Array.from(relatedIds)
    .map((id) => graph.nodes[id])
    .filter((n): n is ExtractedEntity => Boolean(n));
}

/**
 * Given a list of names mentioned in a live transcript, looks them up
 * and returns them with their entire neighborhood of related entities.
 */
export function queryGraph(
  meetingId: string,
  mentionedNames: string[]
): { entity: ExtractedEntity; related: ExtractedEntity[] }[] {
  const result: { entity: ExtractedEntity; related: ExtractedEntity[] }[] = [];
  const seenEntities = new Set<string>();

  for (const name of mentionedNames) {
    const entity = getEntityByName(meetingId, name);
    if (entity && !seenEntities.has(entity.id)) {
      seenEntities.add(entity.id);
      const related = getRelatedEntities(meetingId, entity.id);
      result.push({ entity, related });
    }
  }

  return result;
}
