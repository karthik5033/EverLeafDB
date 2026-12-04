// Gate for model-written SQL before it reaches the database (which also runs it READ ONLY).
export function validateGeneratedSql(sql: string): string {
  const clean = sql.trim().replace(/;\s*$/, "").trim();
  if (!clean) throw new Error("Empty query.");
  if (clean.includes(";")) throw new Error("Only a single SQL statement is allowed.");
  if (!/^(select|with)\b/i.test(clean)) throw new Error("Only SELECT queries are allowed.");
  if (/password_hash/i.test(clean)) throw new Error("That column is not available to text search.");
  return clean;
}
