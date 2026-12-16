import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Fault, schemas, type Kind } from "./validation.js";
import { Repository, type Row } from "./repository.js";
const links = {
  projectId: "projects",
  teamId: "teams",
  milestoneId: "milestones",
  taskId: "tasks",
} as const;
export class Service {
  constructor(
    public repo: Repository,
    public tenant: string,
    public requestId: string,
  ) {}
  async require(kind: Kind, id: string) {
    const row = await this.repo.get(this.tenant, kind, id);
    if (!row) throw new Fault(404, "Record unavailable");
    return row;
  }
  write(kind: Kind, input: unknown, id?: string, remove = false) {
    return this.repo.transaction((repo) =>
      new Service(repo, this.tenant, this.requestId).mutate(
        kind,
        input,
        id,
        remove,
      ),
    );
  }
  async approve(id: string) {
    return this.repo.transaction(async (repo) => {
      const p = await repo.claim(this.tenant, id);
      if (!p) throw new Fault(409, "Proposal unavailable");
      return new Service(repo, this.tenant, this.requestId).mutate(
        "tasks",
        { version: p.version, done: true },
        p.task_id,
        false,
      );
    });
  }
  private async mutate(
    kind: Kind,
    input: unknown,
    id: string | undefined,
    remove: boolean,
  ) {
    const old = id ? await this.require(kind, id) : undefined;
    if (
      !old &&
      kind === "organizations" &&
      (await this.repo.get(this.tenant, kind, this.tenant))
    )
      throw new Fault(409, "Organization exists");
    if (kind !== "organizations")
      await this.require("organizations", this.tenant);
    let fields = input;
    if (old) {
      const { version, ...patch } = z
        .object({ version: z.number().int().positive() })
        .loose()
        .parse(input);
      if (version !== old.version) throw new Fault(409, "Stale version");
      const { id: _, version: __, ...rest } = old;
      if (remove) {
        if (kind === "organizations" || Object.keys(patch).length)
          throw new Fault(400, "Invalid deletion");
        const dependencies: Partial<Record<Kind, [string, string][]>> = {
          teams: [["projects", "teamId"]],
          projects: [
            ["tasks", "projectId"],
            ["milestones", "projectId"],
          ],
          tasks: [["comments", "taskId"]],
          milestones: [["tasks", "milestoneId"]],
        };
        for (const [child, key] of dependencies[kind] ?? []) {
          if (await this.repo.references(this.tenant, child, key, old.id))
            throw new Fault(409, "Dependent records exist");
        }
      } else if (
        !Object.keys(patch).length ||
        Object.keys(patch).some((key) => Object.hasOwn(links, key))
      )
        throw new Fault(400, "Invalid patch");
      fields = { ...rest, ...patch };
    }
    const row: Row = {
      ...schemas[kind].parse(fields),
      id: id ?? (kind === "organizations" ? this.tenant : randomUUID()),
      version: (old?.version ?? 0) + 1,
    };
    for (const [key, parent] of Object.entries(links)) {
      if (row[key]) {
        const ref = await this.require(parent, String(row[key]));
        if (key === "milestoneId" && ref.projectId !== row.projectId)
          throw new Fault(400, "Milestone belongs to another project");
      }
    }
    if (row.assigneeId && row.assigneeId !== old?.assigneeId)
      await this.repo.assertMember(this.tenant, String(row.assigneeId));
    await this.repo.save(
      this.tenant,
      kind,
      row,
      this.requestId,
      remove,
      old?.done,
    );
    return row;
  }
}
