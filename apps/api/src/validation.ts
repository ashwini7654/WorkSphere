import { z } from "zod";
export const kinds = [
  "organizations",
  "teams",
  "invitations",
  "projects",
  "milestones",
  "tasks",
  "comments",
] as const;
export type Kind = (typeof kinds)[number];
const name = z.string().trim().min(1).max(120),
  id = z.uuid();
const named = z.strictObject({ name });
export const schemas = {
  organizations: named,
  teams: named,
  invitations: z.strictObject({
    email: z.email().max(254).toLowerCase(),
    role: z.enum(["member", "manager", "auditor"]),
  }),
  projects: named.extend({ teamId: id.optional() }),
  milestones: named.extend({ projectId: id, due: z.iso.date() }),
  tasks: z.strictObject({
    title: name,
    projectId: id,
    milestoneId: id.optional(),
    assigneeId: id.nullable().optional(),
    done: z.boolean().default(false),
  }),
  comments: z.strictObject({
    taskId: id,
    body: z.string().trim().min(1).max(2000),
  }),
};
export const list = z.strictObject({
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  projectId: id.optional(),
  taskId: id.optional(),
});
export class Fault extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
