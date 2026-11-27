export type Session = {
  accessToken: string;
  user: { id: string; email: string; name: string };
  organization: { id: string; name: string };
  role: "OWNER" | "MANAGER" | "MEMBER" | "AUDITOR";
  platformAdmin: boolean;
};

const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
let accessToken: string | null = null;
let accessTokenExpiresAt = 0;

export function setAccessToken(token: string | null) {
  accessToken = token;
  accessTokenExpiresAt = 0;
  if (!token) return;
  try {
    const encoded = token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
    if (encoded) {
      const claims = JSON.parse(atob(encoded)) as { exp?: number };
      if (claims.exp) accessTokenExpiresAt = claims.exp * 1000;
    }
  } catch {
    accessTokenExpiresAt = 0;
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  init: RequestInit = {},
  retryWithRefresh = true,
): Promise<T> {
  if (
    retryWithRefresh &&
    accessToken &&
    !path.startsWith("/auth/") &&
    accessTokenExpiresAt <= Date.now() + 30_000
  ) {
    try {
      await api<Session>("/auth/refresh", { method: "POST" }, false);
    } catch {
      setAccessToken(null);
    }
  }
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  const response = await fetch(`${apiOrigin}/api/v1${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (response.status === 401 && retryWithRefresh && !path.startsWith("/auth/")) {
    try {
      await api<Session>("/auth/refresh", { method: "POST" }, false);
      return api<T>(path, init, false);
    } catch {
      setAccessToken(null);
    }
  }

  if (response.status === 204) return undefined as T;
  const payload = (await response.json()) as {
    accessToken?: string;
    error?: { message?: string };
  };
  if (!response.ok) throw new ApiError(payload.error?.message ?? "Request failed", response.status);
  if (payload.accessToken) setAccessToken(payload.accessToken);
  return payload as T;
}

export function login(input: { email: string; password: string }) {
  return api<Session>("/auth/login", { method: "POST", body: JSON.stringify(input) }, false);
}

export function register(input: {
  name: string;
  organization: string;
  email: string;
  password: string;
}) {
  return api<Session>("/auth/register", { method: "POST", body: JSON.stringify(input) }, false);
}

export function acceptInvitation(input: {
  token: string;
  email: string;
  name?: string;
  password: string;
}) {
  return api<Session>("/auth/accept-invitation", {
    method: "POST",
    body: JSON.stringify(input),
  }, false);
}

export async function logout() {
  try {
    await api<void>("/auth/logout", { method: "POST" }, false);
  } finally {
    setAccessToken(null);
  }
}

export async function watchEvents(
  onEvent: (event: { type: string }) => void,
  signal: AbortSignal,
  onOpen?: () => void,
) {
  if (!signal.aborted && (!accessToken || accessTokenExpiresAt <= Date.now() + 30_000)) {
    await api<Session>("/auth/refresh", { method: "POST" }, false);
  }
  if (!accessToken) throw new ApiError("Sign in to receive live updates", 401);
  const response = await fetch(`${apiOrigin}/api/v1/events`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal,
  });
  if (!response.ok) throw new ApiError("Live updates are temporarily unavailable", response.status);
  if (!response.body) throw new Error("Live updates are not supported by this browser");
  onOpen?.();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)) as { type: string });
    }
    if (done) return;
  }
}