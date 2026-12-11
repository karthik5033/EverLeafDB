// Natural-language questions -> one read-only SQL query, written by Gemini from the live schema.
// Safety does not rest on the model: the SQL must be a single SELECT/WITH statement, and it runs
// through executeConsoleSql (READ ONLY transaction, statement timeout, row cap).
import { query } from "./pool";
export { validateGeneratedSql } from "../sql-guard";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const SCHEMA_TTL_MS = 5 * 60 * 1000;

// Never offered to the model, and rejected if the model mentions them anyway.
const HIDDEN_COLUMNS = new Set(["users.password_hash", "image_blobs.content"]);
const SKIP_RELATIONS = /^(spatial_ref_sys|geography_columns|geometry_columns|raster_columns|raster_overviews)$/;

let schemaCache: { text: string; at: number } | null = null;

/** Compact schema listing: tables/views with column types, plus enum values. */
export async function describeSchema(): Promise<string> {
  if (schemaCache && Date.now() - schemaCache.at < SCHEMA_TTL_MS) return schemaCache.text;

  const [cols, enums, kinds] = await Promise.all([
    query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT c.relname AS table_name, a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS data_type
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'v', 'm')
         AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY c.relname, a.attnum`
    ),
    query<{ name: string; vals: string[] }>(
      `SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS vals
       FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
       JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = current_schema() GROUP BY t.typname ORDER BY t.typname`
    ),
    query<{ relname: string; relkind: string }>(
      `SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'v', 'm')`
    ),
  ]);

  const kindOf = new Map(kinds.rows.map((k) => [k.relname, k.relkind === "r" ? "table" : k.relkind === "m" ? "materialized view" : "view"]));
  const byTable = new Map<string, string[]>();
  for (const c of cols.rows) {
    if (SKIP_RELATIONS.test(c.table_name) || HIDDEN_COLUMNS.has(`${c.table_name}.${c.column_name}`)) continue;
    const list = byTable.get(c.table_name) ?? [];
    list.push(`${c.column_name} ${c.data_type}`);
    byTable.set(c.table_name, list);
  }

  const lines = [...byTable].map(([t, list]) => `${kindOf.get(t) ?? "table"} ${t}(${list.join(", ")})`);
  const enumLines = enums.rows.map((e) => `enum ${e.name}: ${e.vals.join(" | ")}`);
  const text = [...lines, "", ...enumLines].join("\n");
  schemaCache = { text, at: Date.now() };
  return text;
}

const RULES = `You translate questions about an urban-forestry database into ONE PostgreSQL 16 query.
Extensions: PostGIS (geometry SRID 4326) and pgvector.
Rules:
- Output a single SELECT (or WITH ... SELECT) statement. Never write INSERT/UPDATE/DELETE/DDL.
- Use only the tables, views and columns listed in the schema. Enum literals must match exactly (case-sensitive).
- Match names with ILIKE '%...%' (e.g. ward or species names) rather than exact equality.
- Never select raw geometry or vector columns: use ST_Y(geom) AS latitude, ST_X(geom) AS longitude, or ST_AsText.
- For distances use geography casts, e.g. ST_DWithin(a.geom::geography, b.geom::geography, 500) for 500 m.
- Prefer human-readable columns (names, tags, dates) and join lookup tables for names instead of returning bare ids.
- Add ORDER BY where it helps and LIMIT 100 unless the query is an aggregate that returns few rows.
- If the question cannot be answered from this schema, return an empty sql and say why in explanation.`;

export interface AskResult {
  sql: string;
  explanation: string;
  model: string;
}

export async function questionToSql(question: string): Promise<AskResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const schema = await describeSchema();
  // Overloaded models (429/500/503) are common and short-lived: retry once, then try the fallback model.
  const models = [
    ...new Set([
      process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
      "gemini-3.5-flash",
    ]),
  ];
  const attempts = models;
  let lastError = "unknown error";
  for (let i = 0; i < attempts.length; i++) {
    const model = attempts[i];
    let res: Response;
    try {
      res = await callGemini(apiKey, model, schema, question);
    } catch (e) {
      lastError = `Gemini (${model}) did not answer: ${(e as Error).message}`;
      continue;
    }
    const data = await res.json().catch(() => null);
    if (res.ok) return parseAnswer(data, model);
    lastError = `Gemini request failed (${res.status}): ${data?.error?.message ?? "unknown error"}`;
    if (![404, 429, 500, 503].includes(res.status)) break;
    if (i < attempts.length - 1) await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(lastError);
}

function callGemini(apiKey: string, model: string, schema: string, question: string) {
  return fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `${RULES}\n\nSchema:\n${schema}` }] },
      contents: [{ role: "user", parts: [{ text: question }] }],
      generationConfig: {
        temperature: 0,
        // Text-to-SQL needs no long reasoning; 2.5 models think by default and get slow.
        ...(model.startsWith("gemini-2.5") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            sql: { type: "STRING", description: "The PostgreSQL query, or empty string if unanswerable" },
            explanation: { type: "STRING", description: "One or two sentences on what the query returns" },
          },
          required: ["sql", "explanation"],
        },
      },
    }),
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseAnswer(data: any, model: string): AskResult {
  const text: string | undefined = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
  if (!text) throw new Error("Gemini returned no answer (the question may have been blocked).");

  let parsed: { sql?: string; explanation?: string };
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Gemini returned an unreadable answer. Try rephrasing the question.");
  }
  return { sql: (parsed.sql ?? "").trim(), explanation: (parsed.explanation ?? "").trim(), model };
}
