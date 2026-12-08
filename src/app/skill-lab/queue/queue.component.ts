import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    inject,
    signal,
} from "@angular/core";
import {DatePipe} from "@angular/common";
import {RouterLink} from "@angular/router";
import {SkillLabService} from "../skill-lab.service";
import {SkillLabStore, describeError} from "../skill-lab.store";
import {Job} from "../skill-lab.types";
import {jobEtaText} from "../skill-detail/skill-detail.component";

const ACTIVE = ["running", "paused"];

/** pib first (8 Dec 2026): a running job that waits at its next layout or batch because pib is busy. */
export function pibBusy(j: Job): {badge: string; line: string} | null {
    const why = j.progress?.paused;
    if (!why || j.status !== "running") {
        return null;
    }
    return {
        badge: "Paused: pib busy",
        line: `Waiting for pib: ${why}. It goes on by itself when pib is free again.`,
    };
}

/** The cooling hint when pib's Pi ran hot or throttled during the job; else null. */
export function coolingHint(j: Job): string | null {
    const th = j.progress?.thermal;
    if (!th?.hint) {
        return null;
    }
    return th.hint + (th.max_c ? ` (up to ${th.max_c} °C).` : ".");
}

/** Queue: the running job with its pipeline and progress, then everything waiting and done. */
@Component({
    selector: "app-skill-lab-queue",
    templateUrl: "./queue.component.html",
    styleUrls: ["./queue.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, DatePipe],
})
export class QueueComponent implements OnInit, OnDestroy {
    private api = inject(SkillLabService);
    readonly store = inject(SkillLabStore);
    readonly ui = this.store.ui;
    readonly pibBusy = pibBusy;
    readonly coolingHint = coolingHint;
    readonly jobs = signal<Job[]>([]);
    readonly log = signal<string[]>([]);
    readonly error = signal<string | null>(null);
    readonly acting = signal<string | null>(null);
    private timer: ReturnType<typeof setTimeout> | null = null;

    /** The job shown on top: a running training first, then any running job, then the newest queued. */
    readonly running = computed<Job | null>(() => {
        const list = this.jobs();
        return (
            list.find(
                (j) => ACTIVE.includes(j.status) && j.lane === "training",
            ) ??
            list.find((j) => ACTIVE.includes(j.status)) ??
            null
        );
    });
    readonly others = computed(() =>
        this.jobs().filter((j) => j.id !== this.running()?.id),
    );

    readonly pipelineIndex = computed(() => {
        const j = this.running();
        if (!j || j.kind !== "train") {
            return -1;
        }
        const stage = j.progress?.stage;
        return stage === "train"
            ? 3
            : stage === "export" || stage === "test"
            ? 4
            : 2;
    });

    ngOnInit(): void {
        this.refresh();
    }

    ngOnDestroy(): void {
        if (this.timer) {
            clearTimeout(this.timer);
        }
    }

    refresh(): void {
        if (this.timer) {
            clearTimeout(this.timer);
        }
        this.api.jobs(40).subscribe({
            next: (jobs) => {
                this.jobs.set(jobs);
                this.error.set(null);
                const r = this.running();
                if (r) {
                    this.api.job(r.id, 12).subscribe({
                        next: (j) => this.log.set(j.log ?? []),
                        error: () => undefined,
                    });
                } else {
                    this.log.set([]);
                }
                this.timer = setTimeout(
                    () => this.refresh(),
                    this.running() ? this.store.pollMs("jobs") : 4000,
                );
            },
            error: (err) => {
                this.error.set(describeError(err));
                this.timer = setTimeout(
                    () => this.refresh(),
                    this.store.pollMs("status"),
                );
            },
        });
    }

    action(job: Job, what: "pause" | "resume" | "cancel"): void {
        this.acting.set(job.id + what);
        this.api.jobAction(job.id, what).subscribe({
            next: () => {
                this.acting.set(null);
                this.refresh();
            },
            error: (err) => {
                this.acting.set(null);
                this.error.set(describeError(err));
            },
        });
    }

    fraction(j: Job): number {
        return Math.round(
            100 * Math.max(0, Math.min(1, j.progress?.fraction ?? 0)),
        );
    }

    eta(j: Job): string {
        return jobEtaText(j);
    }

    statusText(j: Job): string {
        return this.ui()?.queue.job_status[j.status] ?? j.status;
    }

    /** One line for a finished or waiting job: its result where it has one. */
    summary(j: Job): string {
        const r = (j.result ?? {}) as Record<string, unknown>;
        if (j.status === "failed" || j.status === "interrupted") {
            return `${this.statusText(j)}${j.error ? ": " + j.error : ""}`;
        }
        if (j.status === "done") {
            if (r["passed"] !== undefined && r["total"] !== undefined) {
                return `Done · ${r["passed"]} of ${r["total"]} passed`;
            }
            if (typeof r["passed"] === "boolean") {
                return r["passed"]
                    ? "Done · success"
                    : "Done · did not succeed";
            }
            if (r["state"]) {
                return `Done · ${r["state"]}${
                    r["message"] ? ": " + r["message"] : ""
                }`;
            }
            return "Done";
        }
        return this.statusText(j);
    }

    tone(j: Job): string {
        if (j.status === "failed" || j.status === "interrupted") {
            return "tone-bad";
        }
        if (j.status === "done") {
            const r = (j.result ?? {}) as Record<string, unknown>;
            return r["ok"] === false || r["passed"] === false
                ? "tone-warn"
                : "tone-good";
        }
        return j.status === "queued" ? "tone-neutral" : "tone-busy";
    }
}
