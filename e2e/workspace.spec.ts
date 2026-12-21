import { test, expect } from "@playwright/test";

test.describe("WorkSphere demo workspace", () => {
  test("project manager can create, validate, complete, and summarize tasks", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Explore the workspace" }),
    ).toBeVisible();

    await page.getByLabel("Demo role").selectOption("Project manager");
    await page.getByRole("button", { name: /Enter demo/i }).click();

    await expect(
      page.getByRole("heading", { name: "Project overview" }),
    ).toBeVisible();

    // Invalid short title shows validation alert
    await page.getByRole("button", { name: "New task" }).click();
    await page.getByLabel("Task title").fill("Hi");
    await page.getByRole("button", { name: "Save task" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Use 3–90 characters for the task title.",
    );

    // Create a valid task
    const title = "Verify release checklist";
    await page.getByLabel("Task title").fill(title);
    await page.getByRole("button", { name: "Save task" }).click();
    const toggle = page.getByRole("button", { name: title });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    // Mark task complete
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Assistant summarizes and cites sources
    await page
      .getByLabel("Ask about open or completed tasks")
      .fill("What is completed?");
    await page.getByRole("button", { name: /Summarize tasks/i }).click();
    await expect(page.getByText(/Sources \(\d+\)/)).toBeVisible();
    await page.getByRole("button", { name: "Helpful" }).click();
    await expect(page.getByText("Helpful")).toBeVisible();
  });

  test("auditor has a read-only workspace view", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Demo role").selectOption("Auditor");
    await page.getByRole("button", { name: /Enter demo/i }).click();

    await expect(
      page.getByRole("heading", { name: "Task review" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);

    const firstTaskToggle = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Tasks" }) })
      .getByRole("button")
      .first();
    await expect(firstTaskToggle).toBeDisabled();
  });
});
