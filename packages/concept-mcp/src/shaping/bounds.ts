// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';

export const DEFAULT_LIMIT = 20;

/**
 * The shared shape of every paginated tool input.
 *
 * An agent's context window is the scarcest resource in the system, and bounding
 * output is the tool layer's job rather than the caller's.
 */
export const PaginationInput = z.object({
  limit: z.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
});
export type PaginationInput = z.infer<typeof PaginationInput>;

/** Clamp a requested limit to the configured ceiling. */
export function effectiveLimit(requested: number | undefined, ceiling: number): number {
  return Math.min(requested ?? DEFAULT_LIMIT, ceiling);
}

export const PageInfo = z.object({
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
  returned: z.number().int(),
});
export type PageInfo = z.infer<typeof PageInfo>;

export function pageOf<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    page: PageInfo,
  });
}

export function toPage<T>(
  items: T[],
  hasMore: boolean,
  nextCursor: string | null,
): { items: T[]; page: PageInfo } {
  return { items, page: { hasMore, nextCursor, returned: items.length } };
}
