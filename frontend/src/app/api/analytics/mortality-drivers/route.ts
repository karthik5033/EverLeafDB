import { NextResponse } from "next/server";
import { executeTreeMortalityDriversQuery } from "@/lib/mortality-analytics";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { pgMortalityDrivers } from "@/lib/pg/analytics";

async function run() {
  try {
    return NextResponse.json(isPostgresEnabled() ? await pgMortalityDrivers() : executeTreeMortalityDriversQuery());
  } catch (error) {
    console.error("[analytics/mortality-drivers]", error);
    return NextResponse.json({ success: false, error: "Failed to execute mortality drivers query" }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
