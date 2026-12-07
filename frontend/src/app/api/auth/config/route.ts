import { NextResponse } from "next/server";
import { isDemoLoginEnabled } from "@/lib/request-auth";

// Public: tells the sign-in page whether a staff password is needed.
export async function GET() {
  return NextResponse.json({ demo_login: isDemoLoginEnabled() });
}
