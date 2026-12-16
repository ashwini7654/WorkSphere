"use client";
import { useState, useRef } from "react";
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
  ArrowUpRight,
} from "lucide-react";
import {
  roles,
  projects,
  input,
  canEdit,
  type Task,
  type Role,
  type summarize,
} from "./domain";
import { change, ask, logout } from "./actions";

function Assistant({ project }: { project: string }) {
  const [history, set] = useState<
    { q: string; a: ReturnType<typeof summarize>; vote?: string }[]
  >([]);
  const [busy, loading] = useState(false);
  const [error, fail] = useState("");
  const request = useRef(0);
  return (
    <section className="panel self-start">
      <h2>
        <Sparkles size={20} /> Project assistant
      </h2>
      <p>Demo · Rule-based summaries</p>
      {history.map(({ q, a, vote }, i) => (
        <article
          key={i}
          className="my-4 border-t border-gray-200 pt-3 break-words"
        >
          <b>{q}</b>
          <p>{a.text}</p>
          <details>
            <summary>Sources ({a.sources.length})</summary>
            {a.sources.map((s, j) => (
              <p key={j}>{s}</p>
            ))}
          </details>
          {vote ? (
            <small>{vote}</small>
          ) : (
            ["Helpful", "Needs correction"].map((v) => (
              <button
                key={v}
                className="text-xs mr-3 text-indigo-700"
                onClick={() =>
                  set(
                    history.map((item, k) =>
                      i === k ? { ...item, vote: v } : item,
                    ),
                  )
                }
              >
                {v}
              </button>
            ))
          )}
        </article>
      ))}
      <form
        className="grid gap-3 mt-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const q = String(
            new FormData(e.currentTarget).get("question"),
          ).trim();
          if (!q) return fail("Enter a question.");
          const id = ++request.current;
          loading(true);
          fail("");
          const a = await ask(q, project).catch(() => null);
          if (id !== request.current) return;
          loading(false);
          if (a) set([...history, { q, a }]);
          else fail("Assistant unavailable. Try again.");
        }}
      >
        <textarea
          aria-label="Ask about open or completed tasks"
          name="question"
          required
          maxLength={200}
          defaultValue="What’s still open?"
        />
        {busy ? (
          <button
            type="button"
            onClick={() => {
              request.current++;
              loading(false);
            }}
          >
            Working… Cancel
          </button>
        ) : (
          <button className="primary">
            Summarize tasks <ArrowUpRight size={16} />
          </button>
        )}
        <span role="alert">{error}</span>
      </form>
    </section>
  );
}
export default function Dashboard({
  role,
  tasks,
  assistant,
}: {
  role: Role;
  tasks: Task[];
  assistant: boolean;
}) {
  const [project, select] = useState("");
  const [adding, show] = useState(false);
  const [error, fail] = useState("");
  const [busy, loading] = useState(false);
  const router = useRouter();
  const rows = tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => !project || task.project === project);
  const done = rows.filter((r) => r.task.done).length;
  async function save(data: unknown) {
    loading(true);
    const msg = await change(data).catch(() => "Unable to save. Try again.");
    loading(false);
    fail(msg);
    if (!msg) {
      show(false);
      router.refresh();
    }
  }
  return (
    <div className="lg:grid lg:grid-cols-[245px_1fr] min-h-screen">
      <aside className="p-6 bg-[#151d34] text-white flex flex-col gap-7">
        <strong className="flex items-center gap-3 text-xl">
          <Layers color="#a99aff" /> WorkSphere
        </strong>
        <nav
          aria-label="Workspace"
          className="flex flex-wrap lg:flex-col gap-2"
        >
          {["", ...projects].map((p) => (
            <button
              key={p}
              aria-pressed={project === p}
              onClick={() => {
                select(p);
                show(false);
                fail("");
              }}
            >
              {p ? <Folder size={17} /> : <LayoutDashboard size={17} />}
              {p || "Overview"}
            </button>
          ))}
        </nav>
        <form action={logout} className="mt-auto">
          <button>
            <LogOut size={17} /> Exit demo
          </button>
        </form>
      </aside>
      <main className="p-5 lg:p-10 min-w-0">
        <header className="flex flex-wrap justify-between gap-4 items-center mb-8">
          <div>
            <p>Northstar Studio / {role}</p>
            <h1>
              {project ||
                [
                  "Platform overview",
                  "Organization overview",
                  "Project overview",
                  "My tasks",
                  "Task review",
                ][roles.indexOf(role)]}
            </h1>
          </div>
          {canEdit(role) && (
            <button
              className="primary"
              aria-expanded={adding}
              onClick={() => show(!adding)}
            >
              <Plus size={18} />
              New task
            </button>
          )}
        </header>
        {adding && (
          <form
            className="panel mb-5 flex gap-3 items-end flex-wrap"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = input.safeParse(
                Object.fromEntries(new FormData(e.currentTarget)),
              );
              if (!parsed.success)
                return fail("Use 3–90 characters for the task title.");
              void save(parsed.data);
            }}
          >
            <label className="grow">
              Task title
              <input name="title" required maxLength={90} />
            </label>
            <label>
              Project
              <select name="project" defaultValue={project || projects[0]}>
                {projects.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <button disabled={busy} className="primary">
              Save task
            </button>
            <button
              type="button"
              onClick={() => {
                show(false);
                fail("");
              }}
            >
              Cancel
            </button>
          </form>
        )}
        <div role="alert" className="text-red-700">
          {error}
        </div>
        <section className="grid grid-cols-3 gap-2 sm:gap-5 mb-6">
          {["Total tasks", "Open", "Completed"].map((label, i) => (
            <div key={label} className="panel">
              <p>{label}</p>
              <strong className="text-3xl">
                {[rows.length, rows.length - done, done][i]}
              </strong>
              <progress
                aria-label={label}
                max={rows.length || 1}
                value={[rows.length, rows.length - done, done][i]}
              />
            </div>
          ))}
        </section>
        <div className={assistant ? "grid xl:grid-cols-[1fr_320px] gap-6" : ""}>
          <section className="panel min-w-0">
            <h2>Tasks</h2>
            {!rows.length && <p>No tasks yet.</p>}
            {rows.map(({ task: t, index }) => (
              <div
                key={index}
                className="flex items-center gap-3 py-4 border-b border-gray-100"
              >
                <button
                  disabled={!canEdit(role) || busy}
                  aria-label={t.title}
                  aria-pressed={t.done}
                  onClick={() => save(index)}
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
                  <p>{t.project}</p>
                </div>
                <small>{t.owner}</small>
              </div>
            ))}
          </section>
          {assistant && <Assistant key={project} project={project} />}
        </div>
      </main>
    </div>
  );
}
