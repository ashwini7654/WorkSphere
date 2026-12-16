from collections import Counter
from datetime import UTC, date
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, model_validator


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Task(Contract):
    id: UUID
    assignee: UUID | None
    due: date | None
    created: AwareDatetime | None
    finished: AwareDatetime | None
    done: StrictBool

    @model_validator(mode="after")
    def timeline(self):
        if self.finished and (not self.done or (self.created and self.finished < self.created)):
            raise ValueError("Invalid completion")
        return self


class Snapshot(Contract):
    project: UUID
    as_of: date
    tasks: list[Task] = Field(max_length=5000)

    @model_validator(mode="after")
    def unique(self):
        if len({t.id for t in self.tasks}) != len(self.tasks):
            raise ValueError("Repeated task")
        return self


class Report(Contract):
    project: UUID
    as_of: date
    health: Literal["empty", "complete", "at_risk", "on_track", "unscheduled"]
    total: int
    completed: int
    overdue: int
    completion_pct: float | None
    open_workload: dict[str, int]
    mean_cycle_hours: float | None
    cycle_samples: int
    on_time: int
    late: int
    unknown_completion_dates: int


def calculate(snapshot: Snapshot) -> Report:
    workload = Counter()
    cycles = []
    completed = overdue = on_time = late = unknown = scheduled = 0
    for task in snapshot.tasks:
        if not task.done:
            workload[str(task.assignee or "unassigned")] += 1
            if task.due:
                scheduled += 1
                overdue += task.due < snapshot.as_of
            continue
        completed += 1
        if not task.finished:
            unknown += 1
            continue
        if task.created:
            cycles.append((task.finished - task.created).total_seconds() / 3600)
        if task.due:
            if task.finished.astimezone(UTC).date() <= task.due:
                on_time += 1
            else:
                late += 1
    total = len(snapshot.tasks)
    if not total:
        health = "empty"
    elif completed == total:
        health = "complete"
    elif overdue:
        health = "at_risk"
    elif scheduled < total - completed:
        health = "unscheduled"
    else:
        health = "on_track"
    return Report(project=snapshot.project, as_of=snapshot.as_of, health=health,
                  total=total, completed=completed, overdue=overdue,
                  completion_pct=round(100 * completed / total, 2) if total else None,
                  open_workload=dict(workload),
                  mean_cycle_hours=round(sum(cycles) / len(cycles), 3) if cycles else None,
                  cycle_samples=len(cycles), on_time=on_time, late=late,
                  unknown_completion_dates=unknown)
