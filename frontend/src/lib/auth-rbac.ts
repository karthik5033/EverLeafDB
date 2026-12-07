/**
 * EverLeafDB Phase 26: Authentication, RBAC & Row-Level Security (RLS) Engine
 *
 * Implements:
 * 1. 4-tier Role-Based Access Control:
 *    - admin (Full municipal administrative authority)
 *    - supervisor (Clinical diagnosis verification & work order dispatch across all wards)
 *    - field_inspector (Ward-scoped mutation isolation; inspections & registrations in assigned ward only)
 *    - citizen_reporter (Read-only catalog exploration; public hazard submission)
 * 2. Session state tracking with JWT claim simulation
 * 3. PostgreSQL session variable injection:
 *    SET LOCAL app.current_user_id = '...';
 *    SET LOCAL app.current_user_role = '...';
 *    SET LOCAL app.current_user_ward = '...';
 * 4. Deterministic RLS policy evaluation preventing unauthorized cross-ward operations
 */

export type UserRole = "admin" | "supervisor" | "field_inspector" | "citizen_reporter";

export interface SystemUser {
  user_id: string;
  username: string;
  email: string;
  name: string;
  role: UserRole;
  title: string;
  zone?: string;
  assigned_ward_id: string | null;
  assigned_ward_name: string | null;
  avatar_url?: string;
  permissions: {
    can_view_catalog: boolean;
    can_insert_trees: boolean;
    can_insert_inspections: boolean;
    can_triage_alerts: boolean;
    can_dispatch_orders: boolean;
    can_manage_users: boolean;
    can_export_reports: boolean;
  };
}

export interface SessionContext {
  user: SystemUser;
  token: string;
  expires_at: string;
  sql_session_context: {
    set_user_id: string;
    set_user_role: string;
    set_user_ward: string;
  };
}

export interface RlsAuthorizationDecision {
  is_authorized: boolean;
  policy_enforced: string;
  action: "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "DISPATCH";
  resource: "trees" | "inspections" | "work_orders" | "alerts";
  user_role: UserRole;
  user_ward: string | null;
  target_ward: string;
  reason: string;
  sql_session_stmt: string;
}

const SUPERVISOR_PERMISSIONS: SystemUser["permissions"] = {
  can_view_catalog: true,
  can_insert_trees: true,
  can_insert_inspections: true,
  can_triage_alerts: true,
  can_dispatch_orders: true,
  can_manage_users: false,
  can_export_reports: true
};

const INSPECTOR_PERMISSIONS: SystemUser["permissions"] = {
  can_view_catalog: true,
  can_insert_trees: true,
  can_insert_inspections: true,
  can_triage_alerts: false,
  can_dispatch_orders: false,
  can_manage_users: false,
  can_export_reports: false
};

function makeSupervisor(
  user_id: string,
  username: string,
  email: string,
  name: string,
  zone: string,
  wardsLabel: string
): SystemUser {
  return {
    user_id,
    username,
    email,
    name,
    role: "supervisor",
    title: `Zone Supervisor (${zone} Zone)`,
    zone,
    assigned_ward_id: null,
    assigned_ward_name: `${zone} Zone (${wardsLabel})`,
    permissions: SUPERVISOR_PERMISSIONS
  };
}

function makeInspector(
  user_id: string,
  username: string,
  email: string,
  name: string,
  wardId: number,
  wardName: string,
  zone: string
): SystemUser {
  const padded = String(wardId).padStart(2, "0");
  return {
    user_id,
    username,
    email,
    name,
    role: "field_inspector",
    title: `Field Inspector (Ward ${wardId} - ${wardName})`,
    zone,
    assigned_ward_id: `ward_${padded}`,
    assigned_ward_name: `${wardName} (Ward ${wardId})`,
    permissions: INSPECTOR_PERMISSIONS
  };
}

// Pre-seeded system users for simulated authentication
export const SYSTEM_USERS: SystemUser[] = [
  {
    user_id: "00000000-0000-0000-0000-000000000001",
    username: "admin_ramanathan",
    email: "admin@everleaf.gov.in",
    name: "Dr. S. Ramanathan",
    role: "admin",
    title: "Chief Municipal Forester & System Administrator",
    zone: "City",
    assigned_ward_id: null, // Full city-wide access
    assigned_ward_name: "All wards",
    permissions: {
      can_view_catalog: true,
      can_insert_trees: true,
      can_insert_inspections: true,
      can_triage_alerts: true,
      can_dispatch_orders: true,
      can_manage_users: true,
      can_export_reports: true
    }
  },
  // Zone Supervisors (1 per zone, scoped via supervisor_wards)
  makeSupervisor("00000000-0000-0000-0000-000000000002", "supervisor_rajesh", "rajesh.supervisor@everleaf.gov.in", "Dr. Rajesh Kumar", "East", "Wards 1, 3, 4, 9, 14"),
  makeSupervisor("00000000-0000-0000-0001-000000000001", "supervisor_meera", "meera.supervisor@everleaf.gov.in", "Meera Krishnan", "South", "Wards 2, 5, 7"),
  makeSupervisor("00000000-0000-0000-0001-000000000002", "supervisor_arvind", "arvind.supervisor@everleaf.gov.in", "Arvind Deshmukh", "West", "Ward 6"),
  makeSupervisor("00000000-0000-0000-0001-000000000003", "supervisor_deepa", "deepa.supervisor@everleaf.gov.in", "Deepa Nair", "Mahadevapura", "Wards 8, 1108, 1115"),
  makeSupervisor("00000000-0000-0000-0001-000000000004", "supervisor_suresh", "suresh.supervisor@everleaf.gov.in", "Suresh Gowda", "RR Nagar", "Wards 1034, 1048"),
  makeSupervisor("00000000-0000-0000-0001-000000000005", "supervisor_lakshmi", "lakshmi.supervisor@everleaf.gov.in", "Lakshmi Venkatesh", "Yelahanka", "Wards 1001, 1008"),
  // Ward Inspectors (1 per ward)
  makeInspector("00000000-0000-0000-0000-000000000003", "inspector_vikram", "vikram.mehta@everleaf.gov.in", "Vikram Mehta", 1, "Shantala Nagar", "East"),
  makeInspector("00000000-0000-0000-0000-000000000004", "inspector_priya", "priya.sharma@everleaf.gov.in", "Priya Sharma", 2, "Vishveshwara Puram", "South"),
  makeInspector("00000000-0000-0000-0002-000000000003", "inspector_karthik", "karthik.rao@everleaf.gov.in", "Karthik Rao", 3, "Sampangiram Nagar", "East"),
  makeInspector("00000000-0000-0000-0002-000000000004", "inspector_anjali", "anjali.menon@everleaf.gov.in", "Anjali Menon", 4, "Hoysala Nagar", "East"),
  makeInspector("00000000-0000-0000-0002-000000000005", "inspector_rohan", "rohan.kulkarni@everleaf.gov.in", "Rohan Kulkarni", 5, "BTM Layout", "South"),
  makeInspector("00000000-0000-0000-0002-000000000006", "inspector_sneha", "sneha.iyer@everleaf.gov.in", "Sneha Iyer", 6, "Kadu Malleshwara", "West"),
  makeInspector("00000000-0000-0000-0002-000000000007", "inspector_manoj", "manoj.hegde@everleaf.gov.in", "Manoj Hegde", 7, "Basavanagudi", "South"),
  makeInspector("00000000-0000-0000-0002-000000000008", "inspector_divya", "divya.reddy@everleaf.gov.in", "Divya Reddy", 8, "Whitefield", "Mahadevapura"),
  makeInspector("00000000-0000-0000-0002-000000000009", "inspector_harish", "harish.babu@everleaf.gov.in", "Harish Babu", 9, "Lingarajapura", "East"),
  makeInspector("00000000-0000-0000-0002-000000000014", "inspector_nandini", "nandini.joshi@everleaf.gov.in", "Nandini Joshi", 14, "Ulsoor", "East"),
  makeInspector("00000000-0000-0000-0002-000000001001", "inspector_pranav", "pranav.shetty@everleaf.gov.in", "Pranav Shetty", 1001, "Kempegowda Ward", "Yelahanka"),
  makeInspector("00000000-0000-0000-0002-000000001008", "inspector_pooja", "pooja.bhat@everleaf.gov.in", "Pooja Bhat", 1008, "Jakkuru", "Yelahanka"),
  makeInspector("00000000-0000-0000-0002-000000001034", "inspector_siddharth", "siddharth.patil@everleaf.gov.in", "Siddharth Patil", 1034, "Bande Mutt", "RR Nagar"),
  makeInspector("00000000-0000-0000-0002-000000001048", "inspector_kaveri", "kaveri.murthy@everleaf.gov.in", "Kaveri Murthy", 1048, "Jnana Bharathi", "RR Nagar"),
  makeInspector("00000000-0000-0000-0002-000000001108", "inspector_nitin", "nitin.verma@everleaf.gov.in", "Nitin Verma", 1108, "Dodda Nekkundi", "Mahadevapura"),
  makeInspector("00000000-0000-0000-0002-000000001115", "inspector_swati", "swati.desai@everleaf.gov.in", "Swati Desai", 1115, "Bellanduru", "Mahadevapura"),
  {
    user_id: "00000000-0000-0000-0000-000000000005",
    username: "citizen_ananya",
    email: "ananya.sen@gmail.com",
    name: "Ananya Sen",
    role: "citizen_reporter",
    title: "Citizen Reporter / Neighborhood Canopy Steward",
    assigned_ward_id: null,
    assigned_ward_name: "Public Citizen Domain",
    permissions: {
      can_view_catalog: true,
      can_insert_trees: false,
      can_insert_inspections: false,
      can_triage_alerts: false,
      can_dispatch_orders: false,
      can_manage_users: false,
      can_export_reports: false
    }
  }
];

// Active global session (defaults to Dr. S. Ramanathan Admin)
let ACTIVE_USER: SystemUser = SYSTEM_USERS[0];

/**
 * Retrieves the currently active user session context with SQL session parameters.
 */
export function getActiveSession(): SessionContext {
  const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
  const token = `jwt_mock_${ACTIVE_USER.role}_${ACTIVE_USER.user_id.slice(-4)}`;

  return {
    user: ACTIVE_USER,
    token,
    expires_at: expiresAt,
    sql_session_context: {
      set_user_id: `SET LOCAL app.current_user_id = '${ACTIVE_USER.user_id}';`,
      set_user_role: `SET LOCAL app.current_user_role = '${ACTIVE_USER.role}';`,
      set_user_ward: ACTIVE_USER.assigned_ward_id
        ? `SET LOCAL app.current_user_ward = '${ACTIVE_USER.assigned_ward_id}';`
        : `SET LOCAL app.current_user_ward = '';`
    }
  };
}

/**
 * Switches the active session to a specific user by user_id.
 */
export function setActiveUserSession(userId: string): SessionContext {
  const found = SYSTEM_USERS.find((u) => u.user_id === userId || u.username === userId);
  if (!found) {
    throw new Error(`User with ID or username "${userId}" not found.`);
  }
  ACTIVE_USER = found;
  return getActiveSession();
}

/**
 * Evaluates PostgreSQL Row-Level Security (RLS) policies against a proposed operation.
 */
export function evaluateRlsAccess(params: {
  action: "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "DISPATCH";
  resource: "trees" | "inspections" | "work_orders" | "alerts";
  target_ward: string;
  user?: SystemUser;
}): RlsAuthorizationDecision {
  const user = params.user || ACTIVE_USER;
  const { action, resource, target_ward } = params;

  const sqlStmt = `
SET LOCAL app.current_user_id = '${user.user_id}';
SET LOCAL app.current_user_role = '${user.role}';
SET LOCAL app.current_user_ward = '${user.assigned_ward_id || ""}';
  `.trim();

  // Rule 1: Admin & Supervisor have unrestricted access across all municipal wards
  if (user.role === "admin" || user.role === "supervisor") {
    return {
      is_authorized: true,
      policy_enforced: `policy_${resource}_admin_supervisor (Unrestricted)`,
      action,
      resource,
      user_role: user.role,
      user_ward: user.assigned_ward_id,
      target_ward,
      reason: `User has role "${user.role}" with city-wide administrative authority.`,
      sql_session_stmt: sqlStmt
    };
  }

  // Rule 2: Citizen Reporter can only browse (SELECT) public trees; cannot modify internal records
  if (user.role === "citizen_reporter") {
    if (action === "SELECT" && resource === "trees") {
      return {
        is_authorized: true,
        policy_enforced: "policy_trees_citizen_select (Public Read-Only)",
        action,
        resource,
        user_role: user.role,
        user_ward: user.assigned_ward_id,
        target_ward,
        reason: "Citizens are granted public read-only access to urban tree canopy data.",
        sql_session_stmt: sqlStmt
      };
    }
    return {
      is_authorized: false,
      policy_enforced: `policy_${resource}_citizen (Access Denied)`,
      action,
      resource,
      user_role: user.role,
      user_ward: user.assigned_ward_id,
      target_ward,
      reason: `Citizen reporters cannot execute ${action} on ${resource}.`,
      sql_session_stmt: sqlStmt
    };
  }

  // Rule 3: Field Inspector (Tenant Ward Isolation)
  if (user.role === "field_inspector") {
    // Reading trees or inspections is permitted city-wide for botanical awareness
    if (action === "SELECT") {
      return {
        is_authorized: true,
        policy_enforced: `policy_${resource}_field_inspector_select (Catalog Browse)`,
        action,
        resource,
        user_role: user.role,
        user_ward: user.assigned_ward_id,
        target_ward,
        reason: "Field inspectors can browse trees city-wide for reference and similarity.",
        sql_session_stmt: sqlStmt
      };
    }

    // Mutations (INSERT, UPDATE) strictly require non-empty assigned_ward_id === target_ward
    if (Boolean(user.assigned_ward_id) && Boolean(target_ward) && user.assigned_ward_id === target_ward) {
      return {
        is_authorized: true,
        policy_enforced: `policy_${resource}_field_inspector_insert (Assigned Ward Match)`,
        action,
        resource,
        user_role: user.role,
        user_ward: user.assigned_ward_id,
        target_ward,
        reason: `Target ward ${target_ward} matches inspector's assigned jurisdiction.`,
        sql_session_stmt: sqlStmt
      };
    }

    // Unauthorized cross-ward write rejected by RLS
    return {
      is_authorized: false,
      policy_enforced: `policy_${resource}_field_inspector_insert (DENIED: Cross-Ward Isolation)`,
      action,
      resource,
      user_role: user.role,
      user_ward: user.assigned_ward_id,
      target_ward,
      reason: `RLS SECURITY VIOLATION: Inspector is assigned to "${user.assigned_ward_id}", but attempted write in "${target_ward}".`,
      sql_session_stmt: sqlStmt
    };
  }

  return {
    is_authorized: false,
    policy_enforced: "policy_default_deny",
    action,
    resource,
    user_role: user.role,
    user_ward: user.assigned_ward_id,
    target_ward,
    reason: "No matching RLS policy permitted this operation.",
    sql_session_stmt: sqlStmt
  };
}

export function homePathForRole(role: UserRole): string {
  switch (role) {
    case "admin":
      return "/analytics";
    case "supervisor":
      return "/supervisor";
    case "field_inspector":
      return "/inspector";
    case "citizen_reporter":
    default:
      return "/report";
  }
}

export function isRouteAllowedForRole(pathname: string, role: UserRole): boolean {
  if (role === "admin") {
    return !pathname.startsWith("/supervisor") && !pathname.startsWith("/inspector");
  }
  if (role === "supervisor") {
    return (
      !pathname.startsWith("/admin") &&
      !pathname.startsWith("/inspector") &&
      !pathname.startsWith("/console") &&
      !pathname.startsWith("/analytics")
    );
  }
  if (role === "field_inspector") {
    return (
      !pathname.startsWith("/admin") &&
      !pathname.startsWith("/supervisor") &&
      !pathname.startsWith("/console") &&
      !pathname.startsWith("/analytics") &&
      !pathname.startsWith("/alerts") &&
      !pathname.startsWith("/work-orders") &&
      !pathname.startsWith("/similarity") &&
      !pathname.startsWith("/planner")
    );
  }
  return false;
}


