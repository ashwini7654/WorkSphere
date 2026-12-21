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
} from "lucide-react";
import {
  apiApproveProposal,
  apiCreateProject,
  apiCreateTask,
  apiGetAnalytics,
  apiGetRecommendations,
  apiSearchTasks,
  apiSignOut,
  apiSummarizeProject,
  apiToggleTask,
  type ConnectedData,
} from "./workspace-actions";

type Tab = "tasks" | "analytics" | "activity";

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

  const [newProject, setNewProject] = useState("");
  const [newTask, setNewTask] = useState("");
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null);

  const [aiQuery, setAiQuery] = useState("Review");
  const [aiResult, setAiResult] = useState<string>("");
  const [proposal, setProposal] = useState<{
    id: string;
    task_id: string;
    version: number;
    action: string;
  } | null>(null);

  const canManage = data.me.role === "owner" || data.me.role === "manager";
  const canEditTasks = canManage || data.me.role === "member";
  const visibleTasks = projectId
    ? data.tasks.filter((t) => t.projectId === projectId)
    : data.tasks;
  const doneCount = visibleTasks.filter((t) => t.done).length;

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
        <nav aria-label="Workspace views" className="grid gap-2">
          <button
            type="button"
            aria-pressed={tab === "tasks"}
            onClick={() => setTab("tasks")}
          >
            <LayoutDashboard size={17} /> Tasks & Projects
          </button>
          {canManage && (
            <button
              type="button"
              aria-pressed={tab === "analytics"}
              onClick={() => setTab("analytics")}
            >
              <BarChart3 size={17} /> Analytics
            </button>
          )}
          <button
            type="button"
            aria-pressed={tab === "activity"}
            onClick={() => setTab("activity")}
          >
            <Bell size={17} /> Inbox & Activity
          </button>
        </nav>

        <div className="grid gap-2">
          <small className="text-slate-400">Projects</small>
          <button
            type="button"
            aria-pressed={projectId === ""}
            onClick={() => setProjectId("")}
          >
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
                setProposal(null);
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
                  : "Inbox & Activity"}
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
              <div className="grid md:grid-cols-2 gap-4">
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
                  className="panel flex gap-2 items-end"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!projectId) return setError("Select a project first.");
                    void runAction(async () => {
                      const res = await apiCreateTask(projectId, newTask);
                      if (!res.ok) return setError(res.error);
                      setNewTask("");
                      setNotice(`Created task "${res.data.title}".`);
                      router.refresh();
                    });
                  }}
                >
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

            <div className={assistantEnabled ? "grid xl:grid-cols-[1fr_340px] gap-6" : ""}>
              <section className="panel min-w-0">
                <h2>Tasks</h2>
                {!visibleTasks.length && <p>No tasks yet.</p>}
                {visibleTasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center gap-3 py-3 border-b border-gray-100"
                  >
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
                      <p>v{t.version}</p>
                    </div>
                  </div>
                ))}
              </section>

              {assistantEnabled && (
                <section className="panel self-start grid gap-3">
                  <h2>
                    <Sparkles size={18} /> AI Assistant
                  </h2>
                  <p>Gracefully degrades if DISABLE_AI=true.</p>
                  <label>
                    Search / Recommendation query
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
                          setProposal(null);
                          setAiResult(JSON.stringify(res.data, null, 2));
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
                              setProposal(res.data.proposal ?? null);
                              setAiResult(
                                `${res.data.summary}\n\nPrompt: ${res.data.promptVersion}\nSources: ${res.data.sources.join(", ")}`,
                              );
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
                              setProposal(null);
                              setAiResult(JSON.stringify(res.data, null, 2));
                            })
                          }
                        >
                          Recommend
                        </button>
                      </>
                    )}
                  </div>
                  {aiResult && (
                    <pre className="bg-slate-50 border rounded-lg p-3 text-xs overflow-auto whitespace-pre-wrap">
                      {aiResult}
                    </pre>
                  )}
                  {proposal && (
                    <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 grid gap-2">
                      <small>
                        Proposed action: {proposal.action} task {proposal.task_id} (v
                        {proposal.version})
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
                </section>
              )}
            </div>
          </>
        )}

        {tab === "analytics" && canManage && (
          <section className="panel grid gap-3">
            <h2>Project Analytics (FastAPI)</h2>
            <button
              type="button"
              className="primary w-fit"
              disabled={busy || !projectId}
              onClick={() =>
                void runAction(async () => {
                  const res = await apiGetAnalytics(projectId);
                  if (!res.ok) return setError(res.error);
                  setAnalytics(res.data);
                })
              }
            >
              Load analytics for selected project
            </button>
            {!projectId && <p>Select a specific project in the sidebar first.</p>}
            {analytics && (
              <pre className="bg-slate-50 border rounded-lg p-4 text-xs overflow-auto">
                {JSON.stringify(analytics, null, 2)}
              </pre>
            )}
          </section>
        )}

        {tab === "activity" && (
          <div className="grid md:grid-cols-2 gap-6">
            <section className="panel">
              <h2>Notifications ({data.notifications.length})</h2>
              {!data.notifications.length && <p>No notifications yet.</p>}
              {data.notifications.map((n) => (
                <div key={n.id} className="py-2 border-b border-gray-100 text-sm">
                  <b>{n.kind}</b> {n.message ?? n.target ?? ""}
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
          </div>
        )}
      </main>
    </div>
  );
}
