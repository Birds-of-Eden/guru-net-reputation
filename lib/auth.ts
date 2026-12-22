// lib/auth.ts
import { isDeletedClientAccount } from "@/lib/client-status";
import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { PrismaAdapter } from "@auth/prisma-adapter";
import bcrypt from "bcryptjs";
import prisma from "@/lib/prisma";
import { getCachedAuthUser } from "@/lib/auth-cache";
import { realtime } from "@/lib/realtime/server";

// ---- Login brute-force protection (in-memory, per email) ----
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginFailures = new Map<string, { count: number; first: number }>();

function isLoginLocked(email: string) {
  const entry = loginFailures.get(email);
  if (!entry) return false;
  if (Date.now() - entry.first > LOGIN_WINDOW_MS) {
    loginFailures.delete(email);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(email: string) {
  const now = Date.now();
  const entry = loginFailures.get(email);
  if (!entry || now - entry.first > LOGIN_WINDOW_MS) {
    if (loginFailures.size > 10_000) loginFailures.clear();
    loginFailures.set(email, { count: 1, first: now });
  } else {
    entry.count += 1;
  }
}

const authConfig = {
  session: { strategy: "jwt" },
  secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: {
        params: {
          // Add Google Drive read-only scope
          scope: "openid email profile https://www.googleapis.com/auth/drive.readonly",
          // Enable access type offline to get refresh token
          access_type: "offline",
          prompt: "consent",
        },
      },
    }),
    Credentials({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email = credentials?.email?.toString().trim().toLowerCase();
        const password = credentials?.password?.toString() || "";
        if (!email || !password) return null;
        if (isLoginLocked(email)) return null;

        const user = await prisma.user.findUnique({
          where: { email },
          // passwordHash is omitted globally (lib/prisma.ts); opt in for the login check only
          omit: { passwordHash: false },
          include: {
            role: {
              include: {
                rolePermissions: { include: { permission: true } },
              },
            },
          },
        });
        if (!user || !user.passwordHash) {
          recordLoginFailure(email);
          return null;
        }

        const ok = await bcrypt.compare(password, user.passwordHash);
        if (!ok) {
          recordLoginFailure(email);
          return null;
        }
        if (await isDeletedClientAccount(user.id)) return null;
        loginFailures.delete(email);

        await prisma.user.update({
          where: { id: user.id },
          data: { lastSeenAt: new Date() },
        });

        return {
          id: user.id,
          name: user.name,
          email: user.email,
        };
      },
    }),
  ],
  pages: { signIn: "/auth/sign-in" },
  callbacks: {
    async signIn({
      user,
      account,
      profile,
    }: {
      user: any;
      account: any;
      profile?: any;
    }) {
      if (account?.provider === "google" && user.email) {
        try {
          const existingUser = await prisma.user.findUnique({
            where: { email: user.email },
          });

          if (!existingUser) {
            const clientRole = await prisma.role.findUnique({
              where: { id: "client" },
            });

            const newUser = await prisma.user.create({
              data: {
                email: user.email,
                name: user.name || profile?.name || "Google User",
                emailVerified: true,
                roleId: clientRole?.id || null,
                status: "active",
              },
            });

            user.id = newUser.id;
          } else {
            if (await isDeletedClientAccount(existingUser.id)) return false;
            user.id = existingUser.id;
          }
        } catch (error) {
          console.error("Error creating/finding Google user:", error);
          return false;
        }
      }
      return true;
    },
    async jwt({
      token,
      user,
      account,
      trigger,
    }: {
      token: any;
      user?: any;
      account?: any;
      trigger?: string;
    }) {
      if (!user && token.sub && await isDeletedClientAccount(token.sub)) return null;
      // On sign-in, enrich token with user role and Google access token
      if (user?.id) {
        token.sub = user.id;
        try {
          const dbUser = await prisma.user.findUnique({
            where: { id: user.id },
            include: { role: true },
          });
          token.role = dbUser?.role?.name ?? null;
          token.roleId = dbUser?.roleId ?? null;
        } catch (error) {
          console.error("[JWT Callback] Error fetching user role:", error);
          token.role = null;
        }
      }

      // Store Google Drive access token for private folder access
      if (account?.provider === "google" && account?.access_token) {
        token.googleAccessToken = account.access_token;
        token.googleRefreshToken = account.refresh_token;
        token.googleTokenExpires = account.expires_at;
      }

      // On subsequent requests, refresh role if needed
      if (trigger === "update" && token.sub) {
        try {
          const dbUser = await prisma.user.findUnique({
            where: { id: token.sub as string },
            include: { role: true },
          });
          token.role = dbUser?.role?.name ?? null;
          token.roleId = dbUser?.roleId ?? null;
        } catch (error) {
          console.error("[JWT Callback] Error refreshing role:", error);
        }
      }

      return token;
    },
    async redirect({ url, baseUrl }: { url: string; baseUrl: string }) {
      if (url.startsWith("/")) return baseUrl + url;
      try {
        const target = new URL(url);
        return target.origin === baseUrl ? url : baseUrl;
      } catch {
        return baseUrl;
      }
    },
    async session({ session, token }: { session: any; token: any }) {
      if (!session.user || !token?.sub) return session;

      // Cached for a few seconds: this callback runs on every auth() call.
      const dbUser = await getCachedAuthUser(token.sub);

      session.user.id = token.sub;
      (session.user as any).role = dbUser?.role?.name ?? null;
      (session.user as any).roleId = dbUser?.roleId ?? null;
      (session.user as any).clientId = dbUser?.clientId ?? null;
      (session.user as any).permissions =
        dbUser?.role?.rolePermissions.map((rp) => rp.permission.id) ?? [];

      // Pass Google access token to session for Drive API access
      (session.user as any).googleAccessToken = token.googleAccessToken ?? null;

      return session;
    },
  },
  events: {
    async signIn({ user, account }: { user: any; account?: any }) {
      try {
        const id = `log_${Date.now()}_${Math.random()
          .toString(36)
          .slice(2, 9)}`;
        const log = await prisma.activityLog.create({
          data: {
            id,
            entityType: "auth",
            entityId: (user as any)?.id ?? user.email ?? "unknown",
            userId: (user as any)?.id ?? undefined,
            action: "sign_in",
            details: {
              provider: account?.provider ?? "unknown",
              email: user.email ?? null,
              name: user.name ?? null,
            },
          },
        });
        try {
          await realtime.trigger("activity", "activity:new", {
            id: log.id,
            entityType: log.entityType,
            entityId: log.entityId,
            action: log.action,
            details: log.details,
            timestamp: (log as any).timestamp ?? new Date().toISOString(),
          });
        } catch {}
      } catch (e) {}
    },
    async signOut({ token }: { token: any }) {
      try {
        const id = `log_${Date.now()}_${Math.random()
          .toString(36)
          .slice(2, 9)}`;
        const entityId =
          (token as any)?.sub ?? (token as any)?.email ?? "unknown";
        const log = await prisma.activityLog.create({
          data: {
            id,
            entityType: "auth",
            entityId,
            userId: (token as any)?.sub ?? undefined,
            action: "sign_out",
            details: {
              email: (token as any)?.email ?? null,
            },
          },
        });
        try {
          await realtime.trigger("activity", "activity:new", {
            id: log.id,
            entityType: log.entityType,
            entityId: log.entityId,
            action: log.action,
            details: log.details,
            timestamp: (log as any).timestamp ?? new Date().toISOString(),
          });
        } catch {}
      } catch (e) {}
    },
  },
} satisfies NextAuthConfig;

// Prisma's audit hook can load getAuthUser, which imports this module.
// Read the Prisma binding only when NextAuth handles a request.
export const { handlers, auth, signIn, signOut } = NextAuth(() => ({
  ...authConfig,
  adapter: PrismaAdapter(prisma),
}));
