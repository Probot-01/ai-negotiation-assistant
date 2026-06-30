import type { KnowledgeGraph, KnowledgeNode, KnowledgeEdge } from "@/types/session";

/**
 * KnowledgeGraphClient
 *
 * In-memory knowledge graph for the negotiation session.
 * Tracks entities, claims, tactics, and their relationships
 * as they emerge from the live transcript.
 *
 * In production, replace with a real graph database (Neo4j, Memgraph).
 * The interface here is designed to be swappable.
 */
class KnowledgeGraphClient {
  private nodes: Map<string, KnowledgeNode> = new Map();
  private edges: Map<string, KnowledgeEdge> = new Map();

  addNode(node: KnowledgeNode): void {
    this.nodes.set(node.id, node);
  }

  addEdge(edge: KnowledgeEdge): void {
    this.edges.set(edge.id, edge);
  }

  getNode(id: string): KnowledgeNode | undefined {
    return this.nodes.get(id);
  }

  getNeighbors(nodeId: string): KnowledgeNode[] {
    const neighborIds = Array.from(this.edges.values())
      .filter((e) => e.sourceId === nodeId || e.targetId === nodeId)
      .map((e) => (e.sourceId === nodeId ? e.targetId : e.sourceId));
    return neighborIds.map((id) => this.nodes.get(id)).filter(Boolean) as KnowledgeNode[];
  }

  findByType(type: KnowledgeNode["type"]): KnowledgeNode[] {
    return Array.from(this.nodes.values()).filter((n) => n.type === type);
  }

  toGraph(): KnowledgeGraph {
    return {
      nodes: Array.from(this.nodes.values()),
      edges: Array.from(this.edges.values()),
    };
  }

  clear(): void {
    this.nodes.clear();
    this.edges.clear();
  }
}

let _instance: KnowledgeGraphClient | null = null;

export function getKnowledgeGraph(): KnowledgeGraphClient {
  if (!_instance) {
    _instance = new KnowledgeGraphClient();
  }
  return _instance;
}
