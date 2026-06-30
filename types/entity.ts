/**
 * types/entity.ts
 *
 * Named entities extracted from research documents or live transcripts.
 * Lives in its own file because it is referenced by both research.ts
 * and chunk.ts — defining it here prevents circular imports.
 *
 * No Zod schema — entities are assembled programmatically by the
 * research agent, not returned as freeform LLM JSON.
 */

export type EntityType =
  | "person"
  | "company"
  | "product"
  | "financial_figure"
  | "date";

export interface ExtractedEntity {
  /** Stable UUID for cross-referencing across sources and chunks */
  id: string;
  /** Canonical display name (e.g. "Acme Corp", "Jane Smith", "$4.2M") */
  name: string;
  /** Semantic category of the entity */
  type: EntityType;
  /**
   * Flexible key-value bag for type-specific properties.
   * Person: { title, linkedin, email }
   * Company: { domain, industry, employees, revenue }
   * Financial: { currency, value, period }
   * Date: { iso, relative }
   */
  attributes: Record<string, string | number | boolean | null>;
  /**
   * IDs of ResearchFinding.claim strings that reference this entity.
   * Used to build the knowledge graph edges.
   */
  relatedClaims: string[];
  /** ID of the ResearchSource this entity was first extracted from */
  sourceId: string;
}
