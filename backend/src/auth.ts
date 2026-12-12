import "dotenv/config";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { sendLoginReportSms } from "./jobs/loginReportSms.js";

if (!process.env.BETTER_AUTH_SECRET) {
  throw new Error("BETTER_AUTH_SECRET is required");
}

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [process.env.FRONTEND_URL || "http://localhost:5173"],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
    },
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  databaseHooks: {
    session: {
      create: {
        after: async (session) => {
          if (session.userAgent === "provisioning-signup") {
            return;
          }
          void (async () => {
            const [user] = await db.select({
              id: schema.users.id,
              name: schema.users.name,
              email: schema.users.email,
              role: schema.users.role,
            }).from(schema.users)
              .where(eq(schema.users.id, session.userId))
              .limit(1);
            if (!user || !user.role) return;

            const result = await sendLoginReportSms({
              userId: user.id,
              userName: user.name,
              userEmail: user.email,
              role: user.role,
              ipAddress: session.ipAddress ?? null,
              loginAt: session.createdAt,
            });
            if (!result.sent && result.reason) {
              console.warn("Login report SMS skipped", {
                userId: user.id,
                reason: result.reason,
              });
            }
          })().catch((error) => {
            console.error("Login report SMS dispatch failed", {
              message: error instanceof Error ? error.message : String(error),
            });
          });
        },
      },
    },
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
    defaultCookieAttributes: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    },
  },
});
