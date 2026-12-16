import { it, expect } from "vitest";
import { roles, create, seed, visible, summarize } from "./domain";
const data = { title: "  New task ", project: "Mobile app" };
it("normalizes new work", () =>
  expect(create(roles[2], data).title).toBe("New task"));
it("rejects blank titles", () =>
  expect(() => create(roles[2], { ...data, title: "   " })).toThrow());
it("rejects unknown projects", () =>
  expect(() => create(roles[2], { ...data, project: "Other" })).toThrow());
it("blocks audit writes", () => expect(() => create(roles[4], data)).toThrow());
it("limits assistant sources to assigned open work", () =>
  expect(summarize(visible(roles[3], seed()), "open").sources).toEqual([
    "Review homepage wireframes", "Review accessibility report",
  ]));
it("handles empty projects", () =>
  expect(summarize([], "completed").sources).toEqual([]));
