// proxy.ts
import { isDeletedClientAccount } from "@/lib/client-status";
import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { verifyImpersonationRole } from "@/lib/impersonation-cookie";

/**
 * The app areas we consider "role-scoped" (must match the first path segment).
 * Key = path prefix, Value = required role for that area.
 */
const AREA_ROLE: Record<string, Role> = {
  "/admin": "admin",
  "/manager": "manager",
  "/agent": "agent",
  "/qc": "qc",
  "/am": "am",
  "/am_ceo": "am_ceo",
  "/client": "client",
  "/data_entry": "data_entry",
};

type Role =
  | "admin"
  | "manager"
  | "agent"
  | "qc"
  | "am"
  | "am_ceo"
  | "data_entry"
  | "client"
  | "user";

interface DecodedToken {
  sub?: string;
  role?: Role;
  email?: string;
  name?: string;
  iat?: number;
  exp?: number;
}

/**
 * API endpoints a "client" (or plain "user") account may call. Everything else
 * under /api is staff-only. Covers the client dashboard, notifications, chat,
 * realtime and presence. Routes that return per-client data also check
 * ownership themselves.
 */
const CLIENT_API_RULES: { re: RegExp; methods?: string[] }[] = [
  { re: /^\/api\/realtime\/token$/, methods: ["GET"] },
  { re: /^\/api\/notifications(\/.*)?$/ },
  { re: /^\/api\/chat(\/.*)?$/ },
  { re: /^\/api\/clients\/[^/]+$/, methods: ["GET"] },
  { re: /^\/api\/assignments(\/[^/]+)?$/, methods: ["GET"] },
  { re: /^\/api\/activity-logs$/, methods: ["GET"] },
  { re: /^\/api\/activity$/, methods: ["POST"] },
  { re: /^\/api\/asset-types$/, methods: ["GET"] },
  { re: /^\/api\/templates$/, methods: ["GET"] },
  { re: /^\/api\/packages$/, methods: ["GET"] },
  { re: /^\/api\/teams$/, methods: ["GET"] },
  { re: /^\/api\/users$/, methods: ["GET"] },
  { re: /^\/api\/role-permissions\/[^/]+$/, methods: ["GET"] },
  { re: /^\/api\/drive$/, methods: ["GET"] },
  // Viewing uploaded avatar images (upload itself stays staff-only)
  { re: /^\/api\/uploads\/avatar\/(drive\/)?[^/]+$/, methods: ["GET"] },
  { re: /^\/api\/presence\/heartbeat$/, methods: ["POST"] },
  { re: /^\/api\/impersonate\/stop$/, methods: ["POST"] },
];

function clientMayCall(path: string, method: string) {
  return CLIENT_API_RULES.some(
    (r) => r.re.test(path) && (!r.methods || r.methods.includes(method))
  );
}

/** Developer/test endpoints: never in production, admin-only otherwise. */
const DEV_API_RE = /^\/api\/(dev|test|check-routes)(\/|$)/;

const ROUTE_PERMISSION_RULES: { re: RegExp; perm: string }[] = [
  // Add fine-grained rules if needed
  // Example: { re: /^\/admin\/users\/delete/, perm: "users:delete" }
];

export const config = {
  matcher: [
    "/admin/:path*",
    "/agent/:path*",
    "/manager/:path*",
    "/qc/:path*",
    "/am/:path*",
    "/am_ceo/:path*",
    "/client/:path*",
    "/data_entry/:path*",
    "/api/:path*",
    "/auth/:path*",
  ],
};

export async function proxy(req: NextRequest) {
  const url = req.nextUrl;
  const path = url.pathname;

  // ✅ Allow NextAuth internal endpoints freely
  if (path.startsWith("/api/auth")) {
    return NextResponse.next();
  }

  const isApi = path.startsWith("/api");

  // ✅ Get JWT token once and reuse
  const token = (await getToken({
    req,
    secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
    secureCookie:
      req.nextUrl.protocol === "https:" ||
      req.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https",
  })) as DecodedToken | null;

  // 🎭 IMPERSONATION FIX: Check for impersonation cookies
  // These cookies are set by /api/impersonate/start API
  const impersonationTarget = req.cookies.get("impersonation-target")?.value;
  const impersonationOrigin = req.cookies.get("impersonation-origin")?.value;

  // A previously issued token cannot outlive the linked client's access.
  const deleted = token?.sub && await isDeletedClientAccount(token.sub).catch(() => null);
  if (deleted === null) return NextResponse.json({ error: "Unable to verify access" }, { status: 503 });
  if (deleted && !path.startsWith("/auth")) return deny(req, isApi, "/auth/sign-in");

  // ✅ Handle /auth/* routes
  if (path.startsWith("/auth")) {
    const res = NextResponse.next();
    // Disable caching for auth pages
    res.headers.set(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, max-age=0"
    );
    res.headers.set("Pragma", "no-cache");
    res.headers.set("Expires", "0");

    // If already logged in, redirect to appropriate dashboard
    if (token?.sub && !deleted) {
      const role = token.role ?? "user";
      return NextResponse.redirect(new URL(roleHome(role), req.url));
    }

    return res;
  }

  // ✅ Check if route is protected
  const firstSeg = "/" + (path.split("/")[1] || "");
  const isProtected = firstSeg in AREA_ROLE || isApi;

  // ✅ Require authentication for protected routes
  if (isProtected && !token?.sub) {
    return isApi
      ? NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      : NextResponse.redirect(new URL("/auth/sign-in", req.url));
  }

  // ✅ Allow unprotected routes
  if (!isProtected) {
    return NextResponse.next();
  }

  // ✅ Get role from token (should be set in jwt callback)
  let role = token?.role ?? "user";

  // 🎭 IMPERSONATION FIX: If impersonation is active, read target user's role from cookie
  // Reason:
  // 1. Middleware runs in Edge Runtime where Prisma/Database access is not available
  // 2. JWT token contains the original admin/AM user's role
  // 3. But route access control requires the impersonated user's role
  // 4. Therefore, "impersonation-role" cookie is set in /api/impersonate/start
  // 5. Reading role from this cookie enables proper route access control
  // The cookie is HMAC-signed by /api/impersonate/start, so it cannot be forged.
  if (impersonationTarget && impersonationOrigin && token?.sub === impersonationOrigin) {
    const verifiedRole = await verifyImpersonationRole(
      req.cookies.get("impersonation-role")?.value,
      impersonationOrigin,
      impersonationTarget
    );
    if (verifiedRole && path !== "/api/impersonate/stop") {
      if (await isDeletedClientAccount(impersonationTarget)) {
        const response = deny(req, isApi, roleHome(role));
        for (const key of ["impersonation-target", "impersonation-origin", "impersonation-role"]) {
          response.cookies.delete(key);
        }
        return response;
      }
      role = verifiedRole.toLowerCase() as Role;
    }
  }

  if (isApi) {
    if (DEV_API_RE.test(path) && (process.env.NODE_ENV === "production" || role !== "admin")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    // Client / plain user accounts may only reach their own small set of endpoints
    if ((role === "client" || role === "user") && !clientMayCall(path, req.method)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  // ⚠️ If role is missing from token, this is a config issue
  if (!role || role === "user") {
    console.error(
      `[Middleware] Missing role in JWT for user ${token?.sub}. Check auth.ts jwt callback.`
    );
    // For safety, deny access to role-specific areas
    if (firstSeg in AREA_ROLE) {
      return isApi
        ? NextResponse.json({ error: "Role not configured" }, { status: 403 })
        : NextResponse.redirect(new URL("/auth/sign-in", req.url));
    }
  }

  // ✅ Enforce role-based access control
  const requiredRole = AREA_ROLE[firstSeg as keyof typeof AREA_ROLE];
  if (requiredRole && role !== requiredRole) {
    return deny(req, isApi, roleHome(role));
  }

  // ✅ OPTIONAL: Fine-grained permission checks
  // Note: For permission checks, you'll need to add permissions to JWT token
  // or accept the performance cost of fetching from DB/API
  for (const rule of ROUTE_PERMISSION_RULES) {
    if (rule.re.test(path)) {
      // Permissions not in JWT by default (too large for token)
      // You can either:
      // 1. Add critical permissions to JWT (limited set)
      // 2. Use API call for permission-heavy routes (trade-off)
      // For now, this is a placeholder
      console.warn(
        `[Middleware] Permission check for ${rule.perm} requires additional implementation`
      );
    }
  }

  // ✅ All checks passed
  return NextResponse.next();
}

function roleHome(role: Role): string {
  switch (role) {
    case "admin":
      return "/admin";
    case "manager":
      return "/manager";
    case "agent":
      return "/agent";
    case "qc":
      return "/qc";
    case "am":
      return "/am";
    case "am_ceo":
      return "/am_ceo";
    case "data_entry":
      return "/data_entry";
    case "client":
    case "user":
    default:
      return "/client";
  }
}

function deny(req: NextRequest, isApi: boolean, fallback: string) {
  return isApi
    ? NextResponse.json({ error: "Forbidden" }, { status: 403 })
    : NextResponse.redirect(new URL(fallback, req.url));
}
