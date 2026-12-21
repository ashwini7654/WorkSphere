"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  apiRequest,
  clearSessionCookies,
  setSessionCookies,
} from "./api-client";

export type Me = {
  user: string;
  tenant: string;
  role: "owner" | "manager" | "member" | "auditor";
};
export type ApiProject = { id: string; name: string; version: number; teamId?: string | null };
export type ApiTeam = { id: string; name: string; version: number };
export type ApiMilestone = {
  id: string;
  name: string;
  due: string;
  projectId: string;
  version: number;
};
export type ApiTask = {
  id: string;
  title: string;
  done: boolean;
  projectId: string;
  milestoneId?: string | null;
  assigneeId?: string | null;
  version: number;
};
export type ApiComment = {
  id: string;
  body: string;
  taskId: string;
  version: number;
};
export type ApiInvitation = {
  id: string;
  email: string;
  role: "member" | "manager" | "auditor";
  version: number;
};
export type ApiNotification = {
  at: string;
  id: string;
  kind: string;
  target: string | null;
  action: string | null;
  version: number | null;
};
export type ApiActivity = {
  id: string;
  kind: string;
  action: string;
  version: number;
  at: string;
};
export type ApiCount = {
  project: string;
  total: number;
  completed: number;
  updated: string;
};
export type ApiDeadJob = {
  id: string;
  kind: string;
  target: string | null;
  generation: number;
};
export type AnalyticsReport = {
  project: string;
  as_of: string;
  health: "empty" | "complete" | "at_risk" | "on_track" | "unscheduled";
  total: number;
  completed: number;
  overdue: number;
  completion_pct: number | null;
  open_workload: Record<string, number>;
  mean_cycle_hours: number | null;
  cycle_samples: number;
  on_time: number;
  late: number;
  unknown_completion_dates: number;
};
export type RecommendationResult = {
  project: string;
  source: { task: string; score: number; overdue: boolean } | null;
  suggestion: "review_overdue" | "review_match" | "no_evidence";
  mode: "local" | "model" | "fallback";
  tokens: number;
};
export type FollowupRun = {
  id: string;
  state: string;
  task?: string | null;
  recipient?: string | null;
  version?: number | null;
  delivery?: string | null;
};

export type ConnectedData = {
  me: Me;
  projects: ApiProject[];
  teams: ApiTeam[];
  milestones: ApiMilestone[];
  tasks: ApiTask[];
  invitations: ApiInvitation[];
  notifications: ApiNotification[];
  activity: ApiActivity[];
  counts: ApiCount[];
  deadJobs: ApiDeadJob[];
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
    return {
      error: "Enter a valid email, 12+ character password, and tenant UUID.",
    };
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
    return {
      error:
        "Provide an organization name, valid email, and 12+ character password.",
    };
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
    return {
      error: `Organization created (${reg.data.tenant}), but login failed: ${login.error}`,
    };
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

  const canManage = me.data.role === "owner" || me.data.role === "manager";
  const isOwner = me.data.role === "owner";

  const [
    projects,
    teams,
    milestones,
    tasks,
    invitations,
    notifications,
    activity,
    counts,
    deadJobs,
  ] = await Promise.all([
    apiRequest<ApiProject[]>("/api/v1/projects?limit=100"),
    apiRequest<ApiTeam[]>("/api/v1/teams?limit=100"),
    apiRequest<ApiMilestone[]>("/api/v1/milestones?limit=100"),
    apiRequest<ApiTask[]>("/api/v1/tasks?limit=100"),
    isOwner
      ? apiRequest<ApiInvitation[]>("/api/v1/invitations?limit=100")
      : Promise.resolve({ ok: true as const, status: 200, data: [] as ApiInvitation[] }),
    apiRequest<ApiNotification[]>("/api/v1/notifications"),
    apiRequest<ApiActivity[]>("/api/v1/activity?limit=50"),
    apiRequest<ApiCount[]>("/api/v1/project-counts"),
    canManage
      ? apiRequest<ApiDeadJob[]>("/api/v1/jobs/dead")
      : Promise.resolve({ ok: true as const, status: 200, data: [] as ApiDeadJob[] }),
  ]);

  return {
    me: me.data,
    projects: projects.ok ? projects.data : [],
    teams: teams.ok ? teams.data : [],
    milestones: milestones.ok ? milestones.data : [],
    tasks: tasks.ok ? tasks.data : [],
    invitations: invitations.ok ? invitations.data : [],
    notifications: notifications.ok ? notifications.data : [],
    activity: activity.ok ? activity.data : [],
    counts: counts.ok ? counts.data : [],
    deadJobs: deadJobs.ok ? deadJobs.data : [],
  };
}

export async function apiCreateProject(name: string, teamId?: string) {
  const parsed = z.string().trim().min(1).max(120).safeParse(name);
  if (!parsed.success) return { ok: false as const, error: "Enter a project name." };
  const body = teamId ? { name: parsed.data, teamId } : { name: parsed.data };
  const res = await apiRequest<ApiProject>("/api/v1/projects", {
    method: "POST",
    body,
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiCreateTeam(name: string) {
  const parsed = z.string().trim().min(1).max(120).safeParse(name);
  if (!parsed.success) return { ok: false as const, error: "Enter a team name." };
  const res = await apiRequest<ApiTeam>("/api/v1/teams", {
    method: "POST",
    body: { name: parsed.data },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiCreateMilestone(
  projectId: string,
  name: string,
  due: string,
) {
  const parsed = z
    .object({
      projectId: z.uuid(),
      name: z.string().trim().min(1).max(120),
      due: z.iso.date(),
    })
    .safeParse({ projectId, name, due });
  if (!parsed.success)
    return { ok: false as const, error: "Provide project, name, and YYYY-MM-DD due date." };
  const res = await apiRequest<ApiMilestone>("/api/v1/milestones", {
    method: "POST",
    body: parsed.data,
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiCreateInvitation(
  email: string,
  role: "member" | "manager" | "auditor",
) {
  const parsed = z
    .object({ email: z.email(), role: z.enum(["member", "manager", "auditor"]) })
    .safeParse({ email: email.trim(), role });
  if (!parsed.success) return { ok: false as const, error: "Enter a valid email and role." };
  const res = await apiRequest<ApiInvitation>("/api/v1/invitations", {
    method: "POST",
    body: parsed.data,
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiCreateTask(
  projectId: string,
  title: string,
  milestoneId?: string,
  assigneeId?: string,
) {
  const parsed = z
    .object({
      projectId: z.uuid(),
      title: z.string().trim().min(1).max(120),
      milestoneId: z.uuid().optional(),
      assigneeId: z.uuid().optional(),
    })
    .safeParse({
      projectId,
      title,
      ...(milestoneId ? { milestoneId } : {}),
      ...(assigneeId ? { assigneeId } : {}),
    });
  if (!parsed.success)
    return { ok: false as const, error: "Select a project and enter a task title." };
  const res = await apiRequest<ApiTask>("/api/v1/tasks", {
    method: "POST",
    body: parsed.data,
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiToggleTask(taskId: string, version: number, done: boolean) {
  const res = await apiRequest<ApiTask>(
    `/api/v1/tasks/${encodeURIComponent(taskId)}`,
    { method: "PATCH", body: { version, done } },
  );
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

export async function apiDeleteTask(taskId: string, version: number) {
  const res = await apiRequest<ApiTask>(
    `/api/v1/tasks/${encodeURIComponent(taskId)}`,
    { method: "DELETE", body: { version } },
  );
  return res.ok
    ? { ok: true as const }
    : {
        ok: false as const,
        error:
          res.status === 409
            ? "Task changed or has linked comments; refresh first."
            : res.error,
      };
}

export async function apiLoadComments(taskId: string) {
  const res = await apiRequest<ApiComment[]>(
    `/api/v1/comments?taskId=${encodeURIComponent(taskId)}&limit=50`,
  );
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiAddComment(taskId: string, body: string) {
  const parsed = z
    .object({ taskId: z.uuid(), body: z.string().trim().min(1).max(2000) })
    .safeParse({ taskId, body });
  if (!parsed.success) return { ok: false as const, error: "Enter a comment." };
  const res = await apiRequest<ApiComment>("/api/v1/comments", {
    method: "POST",
    body: parsed.data,
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiGetAnalytics(projectId: string) {
  const res = await apiRequest<AnalyticsReport>("/api/v1/analytics", {
    method: "POST",
    body: { projectId },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiSearchTasks(projectId: string, text: string) {
  const res = await apiRequest<
    Array<{ task_id: string; source_version: number; score: number }>
  >("/api/v1/ai/search", { method: "POST", body: { projectId, text } });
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
  const res = await apiRequest<RecommendationResult>(
    "/api/v1/ai/recommendations",
    { method: "POST", body: { projectId, text } },
  );
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiDraftFollowup(projectId: string, text: string, requestId: string) {
  const res = await apiRequest<FollowupRun>("/api/v1/ai/followups", {
    method: "POST",
    body: { projectId, text, requestId },
  });
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiStepFollowup(
  runId: string,
  action: "plan" | "approve" | "cancel",
) {
  const res = await apiRequest<FollowupRun>(
    `/api/v1/ai/followups/${encodeURIComponent(runId)}`,
    { method: "POST", body: { action } },
  );
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}

export async function apiRetryJob(jobId: string) {
  const res = await apiRequest<{ id: string; generation: number }>(
    `/api/v1/jobs/${encodeURIComponent(jobId)}/retry`,
    { method: "POST" },
  );
  return res.ok
    ? { ok: true as const, data: res.data }
    : { ok: false as const, error: res.error };
}
