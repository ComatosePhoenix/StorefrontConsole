import { textOf } from "./xml.ts";

/**
 * Reads pagination from a GetMyeBaySelling ActiveList node. The response nests
 * these under PaginationResult; older code looked for TotalPages and therefore
 * treated every account as having a single page.
 */
export function parseActiveListPagination(
  active: Record<string, unknown> | undefined,
): { totalPages: number; totalEntries: number } {
  const pagination = (active?.PaginationResult ?? active?.Pagination) as
    | Record<string, unknown>
    | undefined;
  return {
    totalPages:
      Number(textOf(pagination?.TotalNumberOfPages ?? pagination?.TotalPages)) || 1,
    totalEntries: Number(textOf(pagination?.TotalNumberOfEntries)) || 0,
  };
}
