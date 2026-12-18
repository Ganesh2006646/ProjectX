export const apiUrl =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export const githubWebhookUrl = `${process.env.NEXT_PUBLIC_WEBHOOK_URL || apiUrl}/webhooks/github`;

export function redirectToSignIn() {
  if (typeof window !== "undefined") {
    const returnTo = window.location.pathname + window.location.search;
    window.location.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly reauthRequired?: boolean,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  options: { credentials?: RequestCredentials } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers,
    credentials: options.credentials ?? "include",
    cache: "no-store",
  });

  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined" && options.credentials !== "omit" &&
        (window.location.pathname.startsWith("/courses/") || (window.location.pathname === "/" && path !== "/auth/me"))) {
      redirectToSignIn();
    }
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    let reauthRequired: boolean | undefined;
    try {
      const body = (await response.json()) as {
        error?: unknown;
        code?: unknown;
        reauthRequired?: unknown;
      };
      if (typeof body.error === "string") {
        message = body.error;
      }
      if (typeof body.code === "string") {
        code = body.code;
      }
      if (typeof body.reauthRequired === "boolean") {
        reauthRequired = body.reauthRequired;
      }
    } catch {
      message = `Request failed (${response.status})`;
    }
    throw new ApiError(message, response.status, code, reauthRequired);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}
