"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  apiRequest,
  clearSessionCookies,
  setSessionCookies,
} from "./api-client";

export type Me = { user: string; tenant: string; role: "owner" | "manager" | "member" | "auditor" };
export type ApiProject = { id: string; name: string; version: number };
export type ApiTask = {
  id: string;
  title: string;
  done: boolean;
  projectId: string;
  version: number;
};
export type ApiNotification = { id: string; kind: string; target?: string; message?: string; created_at?: string };
export type ApiActivity = { id: string; kind: string; action: string; version: number; at: string };
export type ApiCount = { project_id?: string; total?: number; open?: number; done?: number };

export type ConnectedData = {
  me: Me;
  projects: ApiProject[];
  tasks: ApiTask[];
  notifications: ApiNotification[];
  activity: ApiActivity[];
  counts: ApiCount[];
};

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(12).max(128),
  tenant: z.uuid(),
});

const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email(),
  password: z.string().min(12).max(128),
});

export async function apiSignIn(
  _prev: { error: string },
  form: FormData,
): Promise<{ error: string }> {
  const parsed = loginSchema.safeParse({
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
    tenant: String(form.get("tenant") ?? "").trim(),
  });
  if (!parsed.success) {
    return { error: "Enter a valid email, 12+ character password, and tenant UUID." };
  }
  const res = await apiRequest<{ accessToken: string; refreshToken: string }>(
    "/api/v1/auth/login",
    { method: "POST", body: parsed.data, auth: false },
  );
  if (!res.ok) return { error: res.error };
  await setSessionCookies(res.data.accessToken, res.data.refreshToken);
  redirect("/");
}

export async function apiRegister(
  _prev: { error: string },
  form: FormData,
): Promise<{ error: string }> {
  const parsed = registerSchema.safeParse({
    name: String(form.get("name") ?? "").trim(),
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
  });
  if (!parsed.success) {
    return { error: "Provide an organization name, valid email, and 12+ character password." };
  }
  const reg = await apiRequest<{ tenant: string }>("/api/v1/auth/register", {
    method: "POST",
    body: parsed.data,
    auth: false,
  });
  if (!reg.ok) return { error: reg.error };

  const login = await apiRequest<{ accessToken: string; refreshToken: string }>(
    "/api/v1/auth/login",
    {
      method: "POST",
      body: {
        email: parsed.data.email,
        password: parsed.data.password,
        tenant: reg.data.tenant,
      },
      auth: false,
    },
  );
  if (!login.ok) {
    return { error: `Organization created (${reg.data.tenant}), but login failed: ${login.error}` };
  }
  await setSessionCookies(login.data.accessToken, login.data.refreshToken);
  redirect("/");
}

export async function apiSignOut() {
  await apiRequest("/api/v1/auth/logout", { method: "POST" });
  await clearSessionCookies();
  redirect("/");
}

export async function loadConnectedWorkspace(): Promise<ConnectedData | null> {
  const me = await apiRequest<Me>("/api/v1/auth/me");
  if (!me.ok) return null;

  const [projects, tasks, notifications, activity, counts] = await Promise.all([
    apiRequest<ApiProject[]>("/api/v1/projects?limit=100"),
    apiRequest<ApiTask[]>("/api/v1/tasks?limit=100"),
    apiRequest<ApiNotification[]>("/api/v1/notifications"),
    apiRequest<ApiActivity[]>("/api/v1/activity?limit=50"),
    apiRequest<ApiCount[]>("/api/v1/project-counts"),
  ]);

  return {
    me: me.data,
    projects: projects.ok ? projects.data : [],
    tasks: tasks.ok ? tasks.data : [],
    notifications: notifications.ok ? notifications.data : [],
    activity: activity.ok ? activity.data : [],
    counts: counts.ok ? counts.data : [],
  };
}

export async function apiCreateProject(name: string) {
  const parsed = z.string().trim().min(1).max(120).safeParse(name);
  if (!parsed.success) return { ok: false as const, error: "Enter a project name." };
  const res = await apiRequest<ApiProject>("/api/v1/projects", {
    method: "POST",
    body: { name: parsed.data },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiCreateTask(projectId: string, title: string) {
  const parsed = z
    .object({ projectId: z.uuid(), title: z.string().trim().min(1).max(120) })
    .safeParse({ projectId, title });
  if (!parsed.success) return { ok: false as const, error: "Select a project and enter a task title." };
  const res = await apiRequest<ApiTask>("/api/v1/tasks", {
    method: "POST",
    body: parsed.data,
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiToggleTask(taskId: string, version: number, done: boolean) {
  const res = await apiRequest<ApiTask>(`/api/v1/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    body: { version, done },
  });
  if (!res.ok) {
    return {
      ok: false as const,
      conflict: res.status === 409,
      error:
        res.status === 409
          ? "Task was updated by someone else. Refresh to load the latest version."
          : res.error,
    };
  }
  return { ok: true as const, data: res.data };
}

export async function apiGetAnalytics(projectId: string) {
  const res = await apiRequest<Record<string, unknown>>("/api/v1/analytics", {
    method: "POST",
    body: { projectId },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiSearchTasks(projectId: string, text: string) {
  const res = await apiRequest<Array<{ task_id: string; source_version: number; score: number }>>(
    "/api/v1/ai/search",
    { method: "POST", body: { projectId, text } },
  );
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiSummarizeProject(projectId: string) {
  const res = await apiRequest<{
    summary: string;
    promptVersion: string;
    sources: string[];
    proposal?: { id: string; task_id: string; version: number; action: string };
  }>("/api/v1/ai/project-summary", {
    method: "POST",
    body: { projectId },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiApproveProposal(proposalId: string) {
  const res = await apiRequest<Record<string, unknown>>("/api/v1/ai/approve", {
    method: "POST",
    body: { proposalId, confirm: true },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiGetRecommendations(projectId: string, text: string) {
  const res = await apiRequest<Record<string, unknown>>("/api/v1/ai/recommendations", {
    method: "POST",
    body: { projectId, text },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}
