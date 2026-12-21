import { cookies } from "next/headers";

export const API_BASE = (
  process.env.WORKSPHERE_API_URL ?? "http://127.0.0.1:4000"
).replace(/\/$/, "");

export const ACCESS_COOKIE = "ws_access";
export const REFRESH_COOKIE = "ws_refresh";

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

export async function setSessionCookies(access: string, refresh: string) {
  const jar = await cookies();
  jar.set(ACCESS_COOKIE, access, { ...cookieOptions, maxAge: 600 });
  jar.set(REFRESH_COOKIE, refresh, { ...cookieOptions, maxAge: 60 * 60 * 24 * 7 });
}

export async function clearSessionCookies() {
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string };

async function parseError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (typeof body.error === "string" && body.error.trim()) return body.error;
  } catch {
    // ignore malformed error body
  }
  return `Request failed (${res.status})`;
}

async function rotateRefresh(): Promise<string | null> {
  const jar = await cookies();
  const refresh = jar.get(REFRESH_COOKIE)?.value;
  if (!refresh) return null;
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: refresh }),
      cache: "no-store",
    });
    if (!res.ok) {
      await clearSessionCookies();
      return null;
    }
    const json = (await res.json()) as {
      data?: { accessToken: string; refreshToken: string };
    };
    if (!json.data?.accessToken || !json.data?.refreshToken) {
      await clearSessionCookies();
      return null;
    }
    await setSessionCookies(json.data.accessToken, json.data.refreshToken);
    return json.data.accessToken;
  } catch {
    return null;
  }
}

export async function apiRequest<T>(
  path: string,
  init: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<ApiResult<T>> {
  const method = init.method ?? "GET";
  const needsAuth = init.auth !== false;
  const jar = await cookies();
  let token = needsAuth ? (jar.get(ACCESS_COOKIE)?.value ?? null) : null;

  if (needsAuth && !token) {
    token = await rotateRefresh();
    if (!token) return { ok: false, status: 401, error: "Sign in required." };
  }

  const doFetch = (bearer: string | null) =>
    fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });

  try {
    let res = await doFetch(token);
    if (needsAuth && res.status === 401) {
      const rotated = await rotateRefresh();
      if (rotated) res = await doFetch(rotated);
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: await parseError(res) };
    }
    if (res.status === 204) {
      return { ok: true, status: 204, data: undefined as T };
    }
    const json = (await res.json()) as { data: T };
    return { ok: true, status: res.status, data: json.data };
  } catch {
    return { ok: false, status: 503, error: "API unavailable. Try again." };
  }
}
