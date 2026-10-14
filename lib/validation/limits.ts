/**
 * lib/validation/limits.ts
 *
 * Field length caps for the meeting setup. Kept free of zod so client pages can
 * use them (e.g. as input maxLength) without bundling the schema library.
 */

/** Names, companies and roles. */
export const MAX_NAME_CHARS = 200;
/** Goal, walk-away point, priorities and topic. */
export const MAX_TEXT_CHARS = 2000;
/** Existing notes, which users often paste in. */
export const MAX_NOTES_CHARS = 10_000;
