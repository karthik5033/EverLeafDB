import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { executeConsoleSql } from "@/lib/pg/console";
import { questionToSql, validateGeneratedSql } from "@/lib/pg/ask";

const MAX_QUESTION_CHARS = 500;

// Plain-English question -> Gemini-written SQL -> read-only execution on PostgreSQL.
// Same access as the SQL console it lives in (admin only).
export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Text search needs the PostgreSQL database." }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) {
    return NextResponse.json({ success: false, error: "Type a question first." }, { status: 400 });
  }
  if (question.length > MAX_QUESTION_CHARS) {
    return NextResponse.json({ success: false, error: `Keep questions under ${MAX_QUESTION_CHARS} characters.` }, { status: 400 });
  }

  let generated;
  try {
    generated = await questionToSql(question);
  } catch (error) {
    console.error("[console/ask] generation failed", error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 502 });
  }

  if (!generated.sql) {
    return NextResponse.json({
      success: false,
      question,
      model: generated.model,
      explanation: generated.explanation,
      error: generated.explanation || "That question can't be answered from this database.",
    }, { status: 422 });
  }

  let sql: string;
  try {
    sql = validateGeneratedSql(generated.sql);
  } catch (error) {
    return NextResponse.json({
      success: false, question, model: generated.model, sql: generated.sql,
      error: `Generated query was rejected: ${(error as Error).message}`,
    }, { status: 422 });
  }

  const result = await executeConsoleSql(sql);
  return NextResponse.json({
    ...result,
    data_source: "postgres",
    question,
    sql,
    explanation: generated.explanation,
    model: generated.model,
  }, { status: result.success ? 200 : 400 });
}
