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
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/"
};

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
  res.cookie(stateCookie, state, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
  const returnTo = sanitizeReturnTo(req.query.returnTo);
  if (returnTo) {
    res.cookie(returnToCookie, returnTo, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
  } else {
    res.clearCookie(returnToCookie, { ...cookieOptions });
  }
  const params = new URLSearchParams({
    client_id: config.githubClientId,
    redirect_uri: config.githubCallbackUrl,
    scope: "read:user user:email repo",
    state
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params}`);
});

authRouter.get("/github/callback", async (req, res, next) => {
  try {
    const state = req.query.state;
    const cookieState = req.cookies[stateCookie];
    res.clearCookie(stateCookie, { ...cookieOptions });
    const rawReturnTo = sanitizeReturnTo(req.cookies[returnToCookie]);
    res.clearCookie(returnToCookie, { ...cookieOptions });
    if (
      typeof state !== "string" ||
      typeof cookieState !== "string" ||
      state.length !== cookieState.length ||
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

    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: config.githubClientId,
        client_secret: config.githubClientSecret,
        code,
        redirect_uri: config.githubCallbackUrl
      })
    });
    if (!tokenResponse.ok) {
      throw new Error(`GitHub token exchange failed with status ${tokenResponse.status}`);
    }
    const tokenData = await tokenResponse.json() as { access_token?: string; error?: string };
    if (!tokenData.access_token) {
      res.status(401).send(tokenData.error ?? "GitHub authorization failed");
      return;
    }

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    const [profileResponse, emailsResponse] = await Promise.all([
      fetch("https://api.github.com/user", { headers }),
      fetch("https://api.github.com/user/emails", { headers })
    ]);
    if (!profileResponse.ok || !emailsResponse.ok) {
      throw new Error("Unable to retrieve the GitHub account profile");
    }

    const profile = await profileResponse.json() as {
      id: number;
      name?: string | null;
      login: string;
      avatar_url?: string;
    };
    const emails = await emailsResponse.json() as Array<{ email: string; primary: boolean; verified: boolean }>;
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
        name: profile.name?.trim() || profile.login
      },
      update: {
        githubUsername: profile.login,
        avatarUrl: profile.avatar_url,
        githubAccessTokenEncrypted: encryptedToken,
        email,
        name: profile.name?.trim() || profile.login
      },
      select: { id: true, role: true }
    });
    const sessionToken = jwt.sign({}, config.jwtSecret, {
      subject: user.id,
      expiresIn: "8h"
    });
    res.cookie(tokenCookie, sessionToken, { ...cookieOptions, maxAge: 8 * 60 * 60 * 1000 });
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

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(tokenCookie, { ...cookieOptions });
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (_req, res, next) => {
  try {
    const user = res.locals.user as AuthUser;
    const profile = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, name: true, email: true, role: true, githubAccessTokenEncrypted: true }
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
      hasGitHubRepoAccess: Boolean(profile.githubAccessTokenEncrypted)
    });
  } catch (error) {
    next(error);
  }
});

export async function requireAuth(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction): Promise<void> {
  const token = req.cookies[tokenCookie];
  if (typeof token !== "string") {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    res.status(401).json({ error: "Invalid or expired session" });
    return;
  }
  if (typeof payload === "string" || !payload.sub) {
    res.status(401).json({ error: "Invalid session" });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, role: true }
    });
    if (!user) {
      res.status(401).json({ error: "Account no longer exists" });
      return;
    }
    res.locals.user = { id: user.id, role: user.role } satisfies AuthUser;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles: AuthUser["role"][]) {
  return (_req: import("express").Request, res: import("express").Response, next: import("express").NextFunction): void => {
    const user = res.locals.user as AuthUser | undefined;
    if (!user || !roles.includes(user.role)) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    next();
  };
}
