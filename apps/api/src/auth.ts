import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { config } from "./config";
import { prisma } from "./db";
import { encryptGitHubToken } from "./token-crypto";

export type AuthUser = {
  id: string;
  role: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
};

export const authRouter = Router();
const stateCookie = "github_oauth_state";
const returnToCookie = "github_oauth_return_to";
const tokenCookie = "session";
const cookieOptions = {
  httpOnly: true,
  sameSite: config.cookieSameSite,
  secure: config.cookieSecure,
  path: "/",
};
const oauthCookieOptions = { ...cookieOptions, sameSite: "lax" as const };

function verifySession(token: unknown) {
  if (typeof token !== "string") return null;
  try {
    const claims = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
    if (typeof claims === "string" || !claims.sub || typeof claims.exp !== "number") return null;
    const version = claims.version ?? 0;
    if (!Number.isSafeInteger(version) || version < 0) return null;
    return { userId: claims.sub, version: version as number };
  } catch {
    return null;
  }
}

function sanitizeReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) {
    return null;
  }
  if (!/^\/(?!\/)[^\s\\]*$/.test(value)) {
    return null;
  }
  return value;
}

authRouter.get("/github", (req, res) => {
  const state = randomBytes(32).toString("hex");
  res.cookie(stateCookie, state, { ...oauthCookieOptions, maxAge: 10 * 60 * 1000 });
  const returnTo = sanitizeReturnTo(req.query.returnTo);
  if (returnTo) {
    res.cookie(returnToCookie, returnTo, {
      ...oauthCookieOptions,
      maxAge: 10 * 60 * 1000,
    });
  } else {
    res.clearCookie(returnToCookie, oauthCookieOptions);
  }
  const params = new URLSearchParams({
    client_id: config.githubClientId,
    redirect_uri: config.githubCallbackUrl,
    scope: "read:user user:email repo",
    state,
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params}`);
});

authRouter.get("/github/callback", async (req, res, next) => {
  try {
    const state = req.query.state;
    const cookieState = req.cookies[stateCookie];
    res.clearCookie(stateCookie, oauthCookieOptions);
    const rawReturnTo = sanitizeReturnTo(req.cookies[returnToCookie]);
    res.clearCookie(returnToCookie, oauthCookieOptions);
    if (
      typeof state !== "string" ||
      typeof cookieState !== "string" ||
      !/^[a-f0-9]{64}$/.test(state) ||
      !/^[a-f0-9]{64}$/.test(cookieState) ||
      !timingSafeEqual(Buffer.from(state), Buffer.from(cookieState))
    ) {
      res.status(400).send("Invalid OAuth state");
      return;
    }

    const code = req.query.code;
    if (typeof code !== "string") {
      res.status(400).send("Missing OAuth code");
      return;
    }

    const tokenResponse = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: config.githubClientId,
          client_secret: config.githubClientSecret,
          code,
          redirect_uri: config.githubCallbackUrl,
        }),
      },
    );
    if (!tokenResponse.ok) {
      throw new Error(
        `GitHub token exchange failed with status ${tokenResponse.status}`,
      );
    }
    const tokenData = (await tokenResponse.json()) as {
      access_token?: string;
      error?: string;
    };
    if (!tokenData.access_token) {
      res.status(401).send(tokenData.error ?? "GitHub authorization failed");
      return;
    }

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const [profileResponse, emailsResponse] = await Promise.all([
      fetch("https://api.github.com/user", { headers, signal: AbortSignal.timeout(15000) }),
      fetch("https://api.github.com/user/emails", { headers, signal: AbortSignal.timeout(15000) }),
    ]);
    if (!profileResponse.ok || !emailsResponse.ok) {
      throw new Error("Unable to retrieve the GitHub account profile");
    }

    const profile = (await profileResponse.json()) as {
      id: number;
      name?: string | null;
      login: string;
      avatar_url?: string;
    };
    const emails = (await emailsResponse.json()) as Array<{
      email: string;
      primary: boolean;
      verified: boolean;
    }>;
    const email = emails.find((item) => item.primary && item.verified)?.email;
    if (!email) {
      res.status(400).send("A verified primary GitHub email is required");
      return;
    }

    const encryptedToken = encryptGitHubToken(tokenData.access_token);
    const user = await prisma.user.upsert({
      where: { githubId: String(profile.id) },
      create: {
        githubId: String(profile.id),
        githubUsername: profile.login,
        avatarUrl: profile.avatar_url,
        githubAccessTokenEncrypted: encryptedToken,
        email,
        name: profile.name?.trim() || profile.login,
      },
      update: {
        githubUsername: profile.login,
        avatarUrl: profile.avatar_url,
        githubAccessTokenEncrypted: encryptedToken,
        email,
        name: profile.name?.trim() || profile.login,
      },
      select: { id: true, tokenVersion: true },
    });
    const sessionToken = jwt.sign({ version: user.tokenVersion }, config.jwtSecret, {
      subject: user.id,
      expiresIn: "8h",
    });
    res.cookie(tokenCookie, sessionToken, {
      ...cookieOptions,
      maxAge: 8 * 60 * 60 * 1000,
    });
    let redirectTarget = config.webOrigin;
    if (rawReturnTo) {
      const originUrl = new URL(config.webOrigin);
      const resolved = new URL(rawReturnTo, originUrl);
      if (resolved.origin === originUrl.origin) {
        redirectTarget = resolved.toString();
      }
    }
    res.redirect(redirectTarget);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", async (req, res, next) => {
  try {
    const session = verifySession(req.cookies[tokenCookie]);
    if (session) {
      await prisma.user.updateMany({
        where: { id: session.userId, tokenVersion: session.version },
        data: { tokenVersion: { increment: 1 } },
      });
    }
    res.clearCookie(tokenCookie, cookieOptions);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

authRouter.get("/me", requireAuth, async (_req, res, next) => {
  try {
    const user = res.locals.user as AuthUser;
    const profile = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        githubAccessTokenEncrypted: true,
      },
    });
    if (!profile) {
      res.status(401).json({ error: "Account no longer exists" });
      return;
    }
    res.json({
      id: profile.id,
      name: profile.name,
      email: profile.email,
      role: profile.role,
      hasGitHubRepoAccess: Boolean(profile.githubAccessTokenEncrypted),
    });
  } catch (error) {
    next(error);
  }
});

export async function requireAuth(
  req: import("express").Request,
  res: import("express").Response,
  next: import("express").NextFunction,
): Promise<void> {
  const token = req.cookies[tokenCookie];
  if (typeof token !== "string") {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const session = verifySession(token);
  if (!session) {
    res.status(401).json({ error: "Invalid or expired session" });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, role: true, tokenVersion: true },
    });
    if (!user) {
      res.status(401).json({ error: "Account no longer exists" });
      return;
    }
    if (user.tokenVersion !== session.version) {
      res.status(401).json({ error: "Session revoked" });
      return;
    }
    res.locals.user = { id: user.id, role: user.role } satisfies AuthUser;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles: AuthUser["role"][]) {
  return (
    _req: import("express").Request,
    res: import("express").Response,
    next: import("express").NextFunction,
  ): void => {
    const user = res.locals.user as AuthUser | undefined;
    if (!user || !roles.includes(user.role)) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    next();
  };
}
