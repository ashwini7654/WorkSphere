"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import {
  create,
  roleSchema,
  seed,
  visible,
  canEdit,
  summarize,
  type Role,
  type Task,
} from "./domain";
import { z } from "zod";
type Session = { role: Role; tasks: Task[]; expires: number };
const cache = globalThis as typeof globalThis & {
  demoSessions?: Map<string, Session>;
};
const sessions = (cache.demoSessions ??= new Map<string, Session>());
async function current() {
  const id = (await cookies()).get("demo")?.value;
  const session = id && sessions.get(id);
  if (
    session &&
    session.expires > Date.now() &&
    process.env.WORKSPHERE_DEMO === "true"
  )
    return session;
}
export async function login(form: FormData) {
  if (process.env.WORKSPHERE_DEMO !== "true") redirect("/");
  const role = roleSchema.parse(form.get("role"));
  const jar = await cookies();
  sessions.delete(jar.get("demo")?.value ?? "");
  for (const [id, s] of sessions)
    if (s.expires <= Date.now()) sessions.delete(id);
  const id = randomUUID();
  sessions.set(id, { role, tasks: seed(), expires: Date.now() + 3600000 });
  jar.set("demo", id, {
    httpOnly: true,
    sameSite: "strict",
    maxAge: 3600,
    secure: process.env.NODE_ENV === "production",
  });
  redirect("/");
}
export async function logout() {
  const jar = await cookies();
  sessions.delete(jar.get("demo")?.value ?? "");
  jar.delete("demo");
  redirect("/");
}
export async function workspace() {
  const s = await current();
  return s ? { role: s.role, tasks: visible(s.role, s.tasks) } : null;
}
export async function change(value: unknown) {
  const s = await current();
  if (!s || !canEdit(s.role)) return "Session expired or read-only.";
  if (typeof value === "number") {
    const task = visible(s.role, s.tasks)[value];
    if (!task) return "Task unavailable.";
    task.done = !task.done;
  } else {
    if (s.tasks.length >= 100) return "Demo limit reached.";
    try {
      s.tasks.push(create(s.role, value));
    } catch {
      return "Check the task title and project.";
    }
  }
  return "";
}
export async function ask(query: string, project: string) {
  const s = await workspace();
  if (
    !s ||
    process.env.DISABLE_ASSISTANT === "true" ||
    !z.string().trim().min(1).max(200).safeParse(query).success
  )
    return null;
  return summarize(
    s.tasks.filter((t) => !project || t.project === project),
    query,
  );
}
