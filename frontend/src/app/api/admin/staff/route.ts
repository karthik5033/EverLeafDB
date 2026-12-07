import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, query, withAppSession } from "@/lib/pg/pool";
import { SYSTEM_USERS } from "@/lib/auth-rbac";
import { recordAuditTrail } from "@/lib/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    const staff = SYSTEM_USERS.filter((u) => u.role === "supervisor" || u.role === "field_inspector").map((u) => ({
      user_id: u.user_id,
      username: u.username,
      email: u.email,
      role: u.role,
      assigned_ward_id: u.assigned_ward_id ? Number(u.assigned_ward_id.replace(/\D/g, "")) || null : null,
      assigned_ward_name: u.assigned_ward_name,
      assigned_wards: [] as { ward_id: number; ward_number: string; name: string }[],
      open_work_orders: 0,
      overdue_work_orders: 0,
    }));
    return NextResponse.json({ success: true, data_source: "in_memory", staff, wards: [] });
  }

  try {
    const [staffRes, wardsRes, supWardsRes] = await Promise.all([
      query<{
        user_id: string;
        username: string;
        email: string;
        role: string;
        assigned_ward_id: number | null;
        assigned_ward_name: string | null;
        open_work_orders: number;
        overdue_work_orders: number;
      }>(`
        SELECT u.user_id,
               u.username,
               u.email,
               u.role::text AS role,
               u.assigned_ward_id,
               w.name AS assigned_ward_name,
               COUNT(wo.order_id) FILTER (WHERE wo.status NOT IN ('COMPLETED', 'CANCELLED'))::int AS open_work_orders,
               COUNT(wo.order_id) FILTER (WHERE wo.status NOT IN ('COMPLETED', 'CANCELLED') AND CURRENT_DATE > wo.due_date)::int AS overdue_work_orders
        FROM users u
        LEFT JOIN wards w ON w.ward_id = u.assigned_ward_id
        LEFT JOIN work_orders wo ON wo.assigned_to_user_id = u.user_id
        WHERE u.role IN ('supervisor', 'field_inspector') AND u.is_active = TRUE
        GROUP BY u.user_id, u.username, u.email, u.role, u.assigned_ward_id, w.name
        ORDER BY u.role, u.username
      `),
      query<{ ward_id: number; ward_number: string; name: string }>(
        "SELECT ward_id, ward_number, name FROM wards ORDER BY ward_id"
      ),
      query<{ user_id: string; ward_id: number; ward_number: string; name: string }>(
        `SELECT sw.user_id, w.ward_id, w.ward_number, w.name
         FROM supervisor_wards sw
         JOIN wards w ON w.ward_id = sw.ward_id
         ORDER BY w.ward_id`
      ),
    ]);

    const wardsBySup = new Map<string, { ward_id: number; ward_number: string; name: string }[]>();
    for (const row of supWardsRes.rows) {
      const list = wardsBySup.get(row.user_id) ?? [];
      list.push({ ward_id: row.ward_id, ward_number: row.ward_number, name: row.name });
      wardsBySup.set(row.user_id, list);
    }

    const staff = staffRes.rows.map((u) => ({
      ...u,
      assigned_wards: wardsBySup.get(u.user_id) ?? [],
    }));

    return NextResponse.json({
      success: true,
      data_source: "postgres",
      staff,
      wards: wardsRes.rows,
    });
  } catch (error) {
    console.error("[admin/staff GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load staff assignments." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => ({}));
  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  const wardIds: number[] = Array.isArray(body.ward_ids)
    ? Array.from(new Set(body.ward_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)))
    : [];

  if (!UUID_RE.test(userId)) {
    return NextResponse.json({ success: false, error: "Valid supervisor user_id is required." }, { status: 400 });
  }

  if (!isPostgresEnabled()) {
    recordAuditTrail({
      user_id: auth.userId,
      action: "UPDATE",
      table_name: "supervisor_wards",
      record_id: userId,
      new_values: { ward_ids: wardIds },
    });
    return NextResponse.json({ success: true, data_source: "in_memory", user_id: userId, ward_ids: wardIds });
  }

  try {
    const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
    const result = await withAppSession(session, async (client) => {
      const userRes = await client.query<{ role: string }>(
        "SELECT role::text FROM users WHERE user_id = $1 AND is_active = TRUE",
        [userId]
      );
      if (!userRes.rows[0] || userRes.rows[0].role !== "supervisor") {
        return { error: "Target user must be an active supervisor.", status: 400 as const };
      }

      const prevRes = await client.query<{ ward_id: number }>(
        "SELECT ward_id FROM supervisor_wards WHERE user_id = $1 ORDER BY ward_id",
        [userId]
      );
      const oldWards = prevRes.rows.map((r) => r.ward_id);

      await client.query("DELETE FROM supervisor_wards WHERE user_id = $1", [userId]);
      if (wardIds.length > 0) {
        await client.query(
          "INSERT INTO supervisor_wards (user_id, ward_id) SELECT $1, UNNEST($2::int[]) ON CONFLICT DO NOTHING",
          [userId, wardIds]
        );
      }
      await client.query("UPDATE users SET assigned_ward_id = $2 WHERE user_id = $1", [
        userId,
        wardIds[0] ?? null,
      ]);

      await client.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
         VALUES ($1, 'UPDATE', 'supervisor_wards', $2, $3::jsonb, $4::jsonb)`,
        [auth.userId, userId, JSON.stringify({ ward_ids: oldWards }), JSON.stringify({ ward_ids: wardIds })]
      );

      return { ok: true as const };
    });

    if ("error" in result) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, data_source: "postgres", user_id: userId, ward_ids: wardIds });
  } catch (error) {
    console.error("[admin/staff PATCH]", error);
    return NextResponse.json({ success: false, error: "Failed to update supervisor wards." }, { status: 500 });
  }
}
