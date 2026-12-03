// The UI addresses trees as "tree_1084" and wards as "ward_03" (the ids of the original demo data).
// In PostgreSQL trees have UUID keys plus a unique tag_number ("TREE-1084"), and wards have
// integer keys. These helpers translate between the two so URLs and API payloads stay stable.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string) => UUID_RE.test(value);

/** "TREE-1084" -> "tree_1084" */
export function treeCodeFromTag(tag: string): string {
  return tag.toLowerCase().replace("-", "_");
}

/** "tree_1084" | "TREE-1084" -> "TREE-1084"; anything else is returned upper-cased. */
export function tagFromTreeRef(ref: string): string {
  return ref.trim().toUpperCase().replace("_", "-");
}

/** 3 -> "ward_03" */
export function wardCode(wardId: number): string {
  return `ward_${String(wardId).padStart(2, "0")}`;
}

/** "ward_03" | "WARD-03" | "3" -> 3 */
export function wardIdFromCode(code: string | number | null | undefined): number | null {
  if (code === null || code === undefined) return null;
  const m = String(code).match(/(\d+)$/);
  return m ? Number(m[1]) : null;
}
