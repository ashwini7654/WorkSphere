"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Layers,
  LayoutDashboard,
  Folder,
  LogOut,
  Plus,
  Sparkles,
  CheckCircle2,
  Circle,
  BarChart3,
  Bell,
  RefreshCw,
  Users,
  Trash2,
  MessageSquare,
} from "lucide-react";
import {
  apiAddComment,
  apiApproveProposal,
  apiCreateInvitation,
  apiCreateMilestone,
  apiCreateProject,
  apiCreateTask,
  apiCreateTeam,
  apiDeleteTask,
  apiDraftFollowup,
  apiGetAnalytics,
  apiGetRecommendations,
  apiLoadComments,
  apiRetryJob,
  apiSearchTasks,
  apiSignOut,
  apiStepFollowup,
  apiSummarizeProject,
  apiToggleTask,
  type AnalyticsReport,
  type ApiComment,
  type ConnectedData,
  type FollowupRun,
  type RecommendationResult,
} from "./workspace-actions";

type Tab = "tasks" | "analytics" | "org" | "activity";

const healthStyles: Record<AnalyticsReport["health"], { label: string; cls: string }> = {
  on_track: { label: "On track", cls: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  complete: { label: "Complete", cls: "bg-indigo-100 text-indigo-800 border-indigo-300" },
  at_risk: { label: "At risk (overdue)", cls: "bg-red-100 text-red-800 border-red-300" },
  unscheduled: { label: "Unscheduled", cls: "bg-amber-100 text-amber-800 border-amber-300" },
  empty: { label: "No tasks", cls: "bg-slate-100 text-slate-700 border-slate-300" },
};

export default function ConnectedWorkspace({
  data,
  assistantEnabled,
}: {
  data: ConnectedData;
  assistantEnabled: boolean;
}) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(data.projects[0]?.id ?? "");
  const [tab, setTab] = useState<Tab>("tasks");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // Forms
  const [newProject, setNewProject] = useState("");
  const [newTask, setNewTask] = useState("");
  const [newTaskMilestone, setNewTaskMilestone] = useState("");
  const [assignSelf, setAssignSelf] = useState(true);
  const [newTeam, setNewTeam] = useState("");
  const [msName, setMsName] = useState("");
  const [msDue, setMsDue] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "manager" | "auditor">("member");

  // Comments
  const [openCommentsTask, setOpenCommentsTask] = useState<string | null>(null);
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [commentBody, setCommentBody] = useState("");

  // Analytics & Recommendations
  const [analytics, setAnalytics] = useState<AnalyticsReport | null>(null);
  const [rec, setRec] = useState<RecommendationResult | null>(null);

  // AI Assistant & Follow-up Agent
  const [aiQuery, setAiQuery] = useState("Review");
  const [aiSummary, setAiSummary] = useState<{
    summary: string;
    promptVersion: string;
    sources: string[];
  } | null>(null);
  const [searchMatches, setSearchMatches] = useState<
    Array<{ task_id: string; source_version: number; score: number }> | null
  >(null);
  const [proposal, setProposal] = useState<{
    id: string;
    task_id: string;
    version: number;
    action: string;
  } | null>(null);
  const [followup, setFollowup] = useState<FollowupRun | null>(null);

  const canManage = data.me.role === "owner" || data.me.role === "manager";
  const isOwner = data.me.role === "owner";
  const canEditTasks = canManage || data.me.role === "member";

  const visibleTasks = projectId
    ? data.tasks.filter((t) => t.projectId === projectId)
    : data.tasks;
  const projectMilestones = projectId
    ? data.milestones.filter((m) => m.projectId === projectId)
    : data.milestones;
  const doneCount = visibleTasks.filter((t) => t.done).length;
  const projectName = (id: string) =>
    data.projects.find((p) => p.id === id)?.name ?? id.slice(0, 8);
  const taskTitle = (id: string) =>
    data.tasks.find((t) => t.id === id)?.title ?? id.slice(0, 8);

  async function runAction(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  async function loadAnalyticsFor(id: string) {
    if (!id) return;
    await runAction(async () => {
      const res = await apiGetAnalytics(id);
      if (!res.ok) return setError(res.error);
      setAnalytics(res.data);
    });
  }

  async function toggleComments(id: string) {
    if (openCommentsTask === id) {
      setOpenCommentsTask(null);
      return;
    }
    setOpenCommentsTask(id);
    setCommentBody("");
    const res = await apiLoadComments(id);
    if (res.ok) setComments(res.data);
    else setError(res.error);
  }

  const maxWorkload = analytics
    ? Math.max(1, ...Object.values(analytics.open_workload))
    : 1;

  return (
    <div className="lg:grid lg:grid-cols-[260px_1fr] min-h-screen">
      <aside className="p-6 bg-[#151d34] text-white flex flex-col gap-6">
        <strong className="flex items-center gap-3 text-xl">
          <Layers color="#a99aff" /> WorkSphere
        </strong>
        <div className="text-xs text-slate-300 break-all">
          <div>Role: {data.me.role}</div>
          <div>Tenant: {data.me.tenant}</div>
        </div>
        <nav aria-label="Workspace views" className="grid gap-1">
          <button type="button" aria-pressed={tab === "tasks"} onClick={() => setTab("tasks")}>
            <LayoutDashboard size={17} /> Tasks & Projects
          </button>
          {canManage && (
            <button
              type="button"
              aria-pressed={tab === "analytics"}
              onClick={() => {
                setTab("analytics");
                if (projectId && !analytics) void loadAnalyticsFor(projectId);
              }}
            >
              <BarChart3 size={17} /> Analytics
            </button>
          )}
          <button type="button" aria-pressed={tab === "org"} onClick={() => setTab("org")}>
            <Users size={17} /> Teams & Milestones
          </button>
          <button
            type="button"
            aria-pressed={tab === "activity"}
            onClick={() => setTab("activity")}
          >
            <Bell size={17} /> Inbox & Activity
          </button>
        </nav>

        <div className="grid gap-1">
          <small className="text-slate-400">Projects</small>
          <button type="button" aria-pressed={projectId === ""} onClick={() => setProjectId("")}>
            <Folder size={16} /> All projects
          </button>
          {data.projects.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={projectId === p.id}
              onClick={() => {
                setProjectId(p.id);
                setAnalytics(null);
                setRec(null);
                setProposal(null);
                setAiSummary(null);
                setSearchMatches(null);
                setFollowup(null);
                setNewTaskMilestone("");
                if (tab === "analytics") void loadAnalyticsFor(p.id);
              }}
            >
              <Folder size={16} /> {p.name}
            </button>
          ))}
        </div>

        <form action={apiSignOut} className="mt-auto">
          <button type="submit">
            <LogOut size={17} /> Sign out
          </button>
        </form>
      </aside>

      <main className="p-5 lg:p-10 min-w-0 grid gap-5 content-start">
        <header className="flex flex-wrap justify-between gap-3 items-center">
          <div>
            <p>Connected API workspace · {data.me.role}</p>
            <h1>
              {tab === "tasks"
                ? "Tasks & Projects"
                : tab === "analytics"
                  ? "Project Analytics"
                  : tab === "org"
                    ? "Teams, Milestones & Invitations"
                    : "Inbox, Activity & Jobs"}
            </h1>
          </div>
          <button type="button" onClick={() => router.refresh()} disabled={busy}>
            <RefreshCw size={16} /> Refresh
          </button>
        </header>

        {error && (
          <div role="alert" className="panel border-red-300 text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="panel border-emerald-300 text-emerald-800">
            {notice}
          </div>
        )}

        {tab === "tasks" && (
          <>
            {canManage && (
              <div className="grid xl:grid-cols-2 gap-4">
                <form
                  className="panel flex gap-2 items-end"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      const res = await apiCreateProject(newProject);
                      if (!res.ok) return setError(res.error);
                      setNewProject("");
                      setProjectId(res.data.id);
                      setNotice(`Created project "${res.data.name}".`);
                      router.refresh();
                    });
                  }}
                >
                  <label className="grow">
                    New project
                    <input
                      value={newProject}
                      onChange={(e) => setNewProject(e.target.value)}
                      placeholder="Website redesign"
                      required
                    />
                  </label>
                  <button className="primary" disabled={busy}>
                    <Plus size={16} /> Add
                  </button>
                </form>

                <form
                  className="panel grid gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!projectId) return setError("Select a project first.");
                    void runAction(async () => {
                      const res = await apiCreateTask(
                        projectId,
                        newTask,
                        newTaskMilestone || undefined,
                        assignSelf ? data.me.user : undefined,
                      );
                      if (!res.ok) return setError(res.error);
                      setNewTask("");
                      setNotice(`Created task "${res.data.title}".`);
                      router.refresh();
                    });
                  }}
                >
                  <div className="flex gap-2 items-end">
                    <label className="grow">
                      New task
                      <input
                        value={newTask}
                        onChange={(e) => setNewTask(e.target.value)}
                        placeholder="Review homepage copy"
                        required
                      />
                    </label>
                    <button className="primary" disabled={busy || !projectId}>
                      <Plus size={16} /> Add
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-3 items-center text-sm">
                    <label className="flex items-center gap-2">
                      <select
                        value={newTaskMilestone}
                        onChange={(e) => setNewTaskMilestone(e.target.value)}
                        aria-label="Task milestone"
                      >
                        <option value="">No milestone</option>
                        {projectMilestones.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} (due {m.due})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      <input
                        type="checkbox"
                        className="w-auto"
                        checked={assignSelf}
                        onChange={(e) => setAssignSelf(e.target.checked)}
                      />
                      Assign to me
                    </label>
                  </div>
                </form>
              </div>
            )}

            <section className="grid grid-cols-3 gap-4">
              {["Total tasks", "Open", "Completed"].map((label, i) => (
                <div key={label} className="panel">
                  <p>{label}</p>
                  <strong className="text-3xl">
                    {[visibleTasks.length, visibleTasks.length - doneCount, doneCount][i]}
                  </strong>
                  <progress
                    aria-label={label}
                    max={visibleTasks.length || 1}
                    value={[visibleTasks.length, visibleTasks.length - doneCount, doneCount][i]}
                  />
                </div>
              ))}
            </section>

            <div className={assistantEnabled ? "grid xl:grid-cols-[1fr_360px] gap-6" : ""}>
              <section className="panel min-w-0">
                <h2>Tasks</h2>
                {!visibleTasks.length && <p>No tasks yet.</p>}
                {visibleTasks.map((t) => {
                  const ms = t.milestoneId
                    ? data.milestones.find((m) => m.id === t.milestoneId)
                    : null;
                  return (
                    <div key={t.id} className="py-3 border-b border-gray-100">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={!canEditTasks || busy}
                          aria-label={t.title}
                          aria-pressed={t.done}
                          onClick={() =>
                            void runAction(async () => {
                              const res = await apiToggleTask(t.id, t.version, !t.done);
                              if (!res.ok) return setError(res.error);
                              router.refresh();
                            })
                          }
                        >
                          {t.done ? (
                            <CheckCircle2 color="#148368" />
                          ) : (
                            <Circle color="#79839b" />
                          )}
                        </button>
                        <div className="min-w-0 grow break-words">
                          <b className={t.done ? "line-through text-slate-500" : ""}>
                            {t.title}
                          </b>
                          <p>
                            {projectName(t.projectId)} · v{t.version}
                            {ms ? ` · due ${ms.due}` : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Comments for ${t.title}`}
                          onClick={() => void toggleComments(t.id)}
                        >
                          <MessageSquare size={16} />
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            aria-label={`Delete ${t.title}`}
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                const res = await apiDeleteTask(t.id, t.version);
                                if (!res.ok) return setError(res.error);
                                setNotice(`Deleted "${t.title}".`);
                                router.refresh();
                              })
                            }
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                      {openCommentsTask === t.id && (
                        <div className="mt-2 ml-9 p-3 bg-slate-50 rounded-lg grid gap-2">
                          {comments.length === 0 && <small>No comments yet.</small>}
                          {comments.map((c) => (
                            <div key={c.id} className="text-sm border-b border-slate-200 pb-1">
                              {c.body}
                            </div>
                          ))}
                          {canEditTasks && (
                            <form
                              className="flex gap-2"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void runAction(async () => {
                                  const res = await apiAddComment(t.id, commentBody);
                                  if (!res.ok) return setError(res.error);
                                  setCommentBody("");
                                  const refreshed = await apiLoadComments(t.id);
                                  if (refreshed.ok) setComments(refreshed.data);
                                });
                              }}
                            >
                              <input
                                value={commentBody}
                                onChange={(e) => setCommentBody(e.target.value)}
                                placeholder="Add a comment…"
                                required
                              />
                              <button className="primary" disabled={busy}>
                                Post
                              </button>
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>

              {assistantEnabled && (
                <section className="panel self-start grid gap-3">
                  <h2>
                    <Sparkles size={18} /> AI Assistant
                  </h2>
                  <p>Gracefully degrades if DISABLE_AI=true.</p>
                  <label>
                    Search / Recommendation / Follow-up query
                    <input
                      value={aiQuery}
                      onChange={(e) => setAiQuery(e.target.value)}
                      maxLength={256}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || !projectId}
                      onClick={() =>
                        void runAction(async () => {
                          const res = await apiSearchTasks(projectId, aiQuery);
                          if (!res.ok) return setError(res.error);
                          setSearchMatches(res.data);
                        })
                      }
                    >
                      Search
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || !projectId}
                          onClick={() =>
                            void runAction(async () => {
                              const res = await apiSummarizeProject(projectId);
                              if (!res.ok) return setError(res.error);
                              setAiSummary({
                                summary: res.data.summary,
                                promptVersion: res.data.promptVersion,
                                sources: res.data.sources,
                              });
                              setProposal(res.data.proposal ?? null);
                            })
                          }
                        >
                          Summarize
                        </button>
                        <button
                          type="button"
                          disabled={busy || !projectId}
                          onClick={() =>
                            void runAction(async () => {
                              const res = await apiGetRecommendations(projectId, aiQuery);
                              if (!res.ok) return setError(res.error);
                              setRec(res.data);
                            })
                          }
                        >
                          Recommend
                        </button>
                        <button
                          type="button"
                          disabled={busy || !projectId}
                          onClick={() =>
                            void runAction(async () => {
                              const res = await apiDraftFollowup(
                                projectId,
                                aiQuery,
                                crypto.randomUUID(),
                              );
                              if (!res.ok) return setError(res.error);
                              setFollowup(res.data);
                            })
                          }
                        >
                          Draft follow-up
                        </button>
                      </>
                    )}
                  </div>

                  {aiSummary && (
                    <div className="border rounded-lg p-3 bg-indigo-50 grid gap-1 text-sm">
                      <strong>Summary ({aiSummary.promptVersion})</strong>
                      <p className="text-slate-800">{aiSummary.summary}</p>
                      <small>Sources: {aiSummary.sources.map(taskTitle).join(", ")}</small>
                    </div>
                  )}

                  {searchMatches && (
                    <div className="border rounded-lg p-3 bg-slate-50 grid gap-1 text-sm">
                      <strong>Search matches ({searchMatches.length})</strong>
                      {searchMatches.length === 0 && <small>No matching chunks.</small>}
                      {searchMatches.map((m, i) => (
                        <small key={`${m.task_id}-${i}`}>
                          {taskTitle(m.task_id)} · v{m.source_version} · score{" "}
                          {m.score.toFixed(3)}
                        </small>
                      ))}
                    </div>
                  )}

                  {rec && (
                    <div className="border rounded-lg p-3 bg-slate-50 grid gap-1 text-sm">
                      <strong>Recommendation ({rec.mode})</strong>
                      <div>
                        Action: <b>{rec.suggestion.replaceAll("_", " ")}</b>
                      </div>
                      {rec.source && (
                        <small>
                          Task: {taskTitle(rec.source.task)} · score{" "}
                          {rec.source.score.toFixed(3)}
                          {rec.source.overdue ? " · overdue" : ""}
                        </small>
                      )}
                    </div>
                  )}

                  {proposal && (
                    <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 grid gap-2">
                      <small>
                        Proposed action: {proposal.action} &ldquo;{taskTitle(proposal.task_id)}&rdquo;
                        (v{proposal.version})
                      </small>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            const res = await apiApproveProposal(proposal.id);
                            if (!res.ok) return setError(res.error);
                            setProposal(null);
                            setNotice("Approved completion proposal.");
                            router.refresh();
                          })
                        }
                      >
                        Approve completion
                      </button>
                    </div>
                  )}

                  {followup && (
                    <div className="border border-indigo-200 bg-indigo-50 rounded-lg p-3 grid gap-2 text-sm">
                      <div>
                        <strong>Follow-up run</strong> · state: <b>{followup.state}</b>
                      </div>
                      {followup.task && (
                        <small>
                          Target: {taskTitle(followup.task)} (v{followup.version})
                        </small>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {followup.state === "planned" && (
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                const res = await apiStepFollowup(followup.id, "plan");
                                if (!res.ok) return setError(res.error);
                                setFollowup(res.data);
                              })
                            }
                          >
                            Plan
                          </button>
                        )}
                        {followup.state === "approval" && (
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                const res = await apiStepFollowup(followup.id, "approve");
                                if (!res.ok) return setError(res.error);
                                setFollowup(res.data);
                                setNotice("Follow-up reminder approved and queued.");
                              })
                            }
                          >
                            Approve reminder
                          </button>
                        )}
                        {["planned", "approval"].includes(followup.state) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                const res = await apiStepFollowup(followup.id, "cancel");
                                if (!res.ok) return setError(res.error);
                                setFollowup(res.data);
                              })
                            }
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          </>
        )}

        {tab === "analytics" && canManage && (
          <div className="grid gap-5">
            <div className="panel flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2>FastAPI Project Analytics</h2>
                <p>
                  {projectId
                    ? `Selected project: ${projectName(projectId)}`
                    : "Select a project in the sidebar to compute metrics."}
                </p>
              </div>
              <button
                type="button"
                className="primary"
                disabled={busy || !projectId}
                onClick={() => void loadAnalyticsFor(projectId)}
              >
                <RefreshCw size={16} /> Refresh metrics
              </button>
            </div>

            {analytics && (
              <>
                <div className="flex items-center gap-3">
                  <span
                    className={`px-3 py-1 rounded-full text-sm font-semibold border ${healthStyles[analytics.health].cls}`}
                  >
                    {healthStyles[analytics.health].label}
                  </span>
                  <small>As of {analytics.as_of}</small>
                </div>

                <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                  {[
                    ["Total", analytics.total],
                    ["Completed", analytics.completed],
                    ["Overdue", analytics.overdue],
                    [
                      "Completion",
                      analytics.completion_pct !== null
                        ? `${analytics.completion_pct}%`
                        : "—",
                    ],
                    [
                      "Mean cycle",
                      analytics.mean_cycle_hours !== null
                        ? `${analytics.mean_cycle_hours}h`
                        : "—",
                    ],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="panel">
                      <p>{label}</p>
                      <strong className="text-2xl">{val}</strong>
                    </div>
                  ))}
                </section>

                <div className="grid md:grid-cols-2 gap-5">
                  <section className="panel grid gap-3">
                    <h2>Delivery Breakdown</h2>
                    {[
                      ["On-time completions", analytics.on_time, "bg-emerald-500"],
                      ["Late completions", analytics.late, "bg-red-500"],
                      [
                        "Unknown completion date",
                        analytics.unknown_completion_dates,
                        "bg-slate-400",
                      ],
                    ].map(([label, count, color]) => (
                      <div key={String(label)} className="grid gap-1">
                        <div className="flex justify-between text-sm">
                          <span>{label}</span>
                          <b>{count}</b>
                        </div>
                        <div className="h-2 rounded bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full ${color}`}
                            style={{
                              width: `${analytics.total ? (Number(count) / analytics.total) * 100 : 0}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                    <small>Cycle-time samples: {analytics.cycle_samples}</small>
                  </section>

                  <section className="panel grid gap-3">
                    <h2>Open Workload by Assignee</h2>
                    {Object.keys(analytics.open_workload).length === 0 ? (
                      <p>No open tasks.</p>
                    ) : (
                      Object.entries(analytics.open_workload).map(([assignee, count]) => (
                        <div key={assignee} className="grid gap-1">
                          <div className="flex justify-between text-sm">
                            <span className="truncate">
                              {assignee === "unassigned"
                                ? "Unassigned"
                                : assignee === data.me.user
                                  ? "You"
                                  : assignee.slice(0, 8)}
                            </span>
                            <b>{count}</b>
                          </div>
                          <div className="h-2 rounded bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-indigo-600"
                              style={{ width: `${(count / maxWorkload) * 100}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </section>
                </div>
              </>
            )}

            <section className="panel grid gap-2">
              <h2>Worker Recomputed Project Counts</h2>
              {data.counts.length === 0 ? (
                <p>No background counts recorded yet.</p>
              ) : (
                data.counts.map((c) => (
                  <div
                    key={c.project}
                    className="flex justify-between py-2 border-b border-gray-100 text-sm"
                  >
                    <span>{projectName(c.project)}</span>
                    <b>
                      {c.completed} / {c.total} done
                    </b>
                  </div>
                ))
              )}
            </section>
          </div>
        )}

        {tab === "org" && (
          <div className="grid md:grid-cols-2 gap-6">
            <section className="panel grid gap-3">
              <h2>Teams ({data.teams.length})</h2>
              {canManage && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      const res = await apiCreateTeam(newTeam);
                      if (!res.ok) return setError(res.error);
                      setNewTeam("");
                      setNotice(`Created team "${res.data.name}".`);
                      router.refresh();
                    });
                  }}
                >
                  <input
                    value={newTeam}
                    onChange={(e) => setNewTeam(e.target.value)}
                    placeholder="Engineering"
                    required
                  />
                  <button className="primary" disabled={busy}>
                    Add
                  </button>
                </form>
              )}
              {data.teams.length === 0 && <p>No teams yet.</p>}
              {data.teams.map((t) => (
                <div key={t.id} className="py-2 border-b border-gray-100 text-sm">
                  <b>{t.name}</b> · v{t.version}
                </div>
              ))}
            </section>

            <section className="panel grid gap-3">
              <h2>Milestones ({data.milestones.length})</h2>
              {canManage && (
                <form
                  className="grid gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!projectId) return setError("Select a project first.");
                    void runAction(async () => {
                      const res = await apiCreateMilestone(projectId, msName, msDue);
                      if (!res.ok) return setError(res.error);
                      setMsName("");
                      setMsDue("");
                      setNotice(`Created milestone "${res.data.name}".`);
                      router.refresh();
                    });
                  }}
                >
                  <div className="flex gap-2">
                    <input
                      value={msName}
                      onChange={(e) => setMsName(e.target.value)}
                      placeholder="Beta launch"
                      required
                    />
                    <input
                      type="date"
                      value={msDue}
                      onChange={(e) => setMsDue(e.target.value)}
                      required
                    />
                  </div>
                  <button className="primary w-fit" disabled={busy || !projectId}>
                    Add milestone
                  </button>
                </form>
              )}
              {data.milestones.length === 0 && <p>No milestones yet.</p>}
              {data.milestones.map((m) => (
                <div key={m.id} className="py-2 border-b border-gray-100 text-sm">
                  <b>{m.name}</b> · due {m.due} · {projectName(m.projectId)}
                </div>
              ))}
            </section>

            {isOwner && (
              <section className="panel md:col-span-2 grid gap-3">
                <h2>Invitations ({data.invitations.length})</h2>
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      const res = await apiCreateInvitation(inviteEmail, inviteRole);
                      if (!res.ok) return setError(res.error);
                      setInviteEmail("");
                      setNotice(`Invited ${res.data.email} (${res.data.role}).`);
                      router.refresh();
                    });
                  }}
                >
                  <input
                    type="email"
                    className="max-w-sm"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@example.org"
                    required
                  />
                  <select
                    className="max-w-[160px]"
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(e.target.value as "member" | "manager" | "auditor")
                    }
                  >
                    <option value="member">member</option>
                    <option value="manager">manager</option>
                    <option value="auditor">auditor</option>
                  </select>
                  <button className="primary" disabled={busy}>
                    Invite
                  </button>
                </form>
                {data.invitations.length === 0 && <p>No invitations yet.</p>}
                {data.invitations.map((inv) => (
                  <div key={inv.id} className="py-2 border-b border-gray-100 text-sm">
                    <b>{inv.email}</b> · {inv.role} · v{inv.version}
                  </div>
                ))}
              </section>
            )}
          </div>
        )}

        {tab === "activity" && (
          <div className="grid md:grid-cols-2 gap-6">
            <section className="panel">
              <h2>Notifications ({data.notifications.length})</h2>
              {!data.notifications.length && <p>No notifications yet.</p>}
              {data.notifications.map((n) => (
                <div key={`${n.id}-${n.at}`} className="py-2 border-b border-gray-100 text-sm">
                  <b>{n.kind}</b> {n.action ? `· ${n.action}` : ""}{" "}
                  {n.version ? `· v${n.version}` : ""}
                </div>
              ))}
            </section>
            <section className="panel">
              <h2>Activity Log ({data.activity.length})</h2>
              {!data.activity.length && <p>No activity yet.</p>}
              {data.activity.map((a) => (
                <div key={a.id} className="py-2 border-b border-gray-100 text-sm">
                  <b>{a.kind}</b> · {a.action} · v{a.version}
                </div>
              ))}
            </section>
            {canManage && (
              <section className="panel md:col-span-2 grid gap-2">
                <h2>Dead-Letter Jobs ({data.deadJobs.length})</h2>
                {!data.deadJobs.length && <p>No failed jobs awaiting recovery.</p>}
                {data.deadJobs.map((j) => (
                  <div
                    key={j.id}
                    className="flex justify-between items-center py-2 border-b border-gray-100 text-sm"
                  >
                    <span>
                      <b>{j.kind}</b> · gen {j.generation} · {j.id.slice(0, 8)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(async () => {
                          const res = await apiRetryJob(j.id);
                          if (!res.ok) return setError(res.error);
                          setNotice(`Requeued job ${j.id.slice(0, 8)}.`);
                          router.refresh();
                        })
                      }
                    >
                      Retry
                    </button>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
