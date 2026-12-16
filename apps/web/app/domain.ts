import { z } from "zod";
export const roles = [
  "Platform administrator",
  "Organization owner",
  "Project manager",
  "Team member",
  "Auditor",
] as const;
export type Role = (typeof roles)[number];
export const roleSchema = z.enum(roles);
export const projects = [
  "Website redesign",
  "Mobile app",
  "Brand studio",
] as const;
export const input = z.object({
  title: z.string().trim().min(3).max(90),
  project: z.enum(projects),
});
export type Task = z.infer<typeof input> & { done: boolean; owner: string };
export function canEdit(role: Role) {
  return role === roles[1] || role === roles[2] || role === roles[3];
}
export function visible(role: Role, tasks: Task[]) {
  return role === roles[3] ? tasks.filter((t) => t.owner === "You") : tasks;
}
export function create(role: Role, data: unknown) {
  if (!canEdit(role)) throw Error("Read only");
  return { ...input.parse(data), owner: "You", done: false };
}
export function seed(): Task[] {
  return [
    "Review homepage wireframes",
    "Test onboarding flow",
    "Finalize color palette",
    "Update navigation copy",
    "Check push notifications",
    "Prepare launch assets",
    "Review accessibility report",
  ].map((title, i) => ({
    title,
    project: projects[i % 3],
    done: [2, 4, 5].includes(i),
    owner: ["You", "Mia Chen", "You", "Leo Park"][i % 4],
  }));
}
export function summarize(tasks: Task[], query: string) {
  const open = tasks.filter((t) => !t.done);
  const sources = /complete|finished/i.test(query)
    ? tasks.filter((t) => t.done)
    : open;
  return {
    text: `${tasks.length - open.length} of ${tasks.length} tasks complete. ${open.length} remaining. Showing ${sources === open ? "open" : "completed"} tasks.`,
    sources: sources.map((t) => t.title),
  };
}
