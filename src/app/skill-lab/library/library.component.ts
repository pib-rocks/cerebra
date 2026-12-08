import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    inject,
    signal,
} from "@angular/core";
import {ActivatedRoute, Router} from "@angular/router";
import {SkillLabService, percent} from "../skill-lab.service";
import {SkillLabStore, describeError} from "../skill-lab.store";
import {
    Job,
    RobotOffer,
    robotOffer,
    RunReport,
    SkillDoc,
    SkillSummary,
} from "../skill-lab.types";
import {ReplayViewerComponent} from "../replay-viewer/replay-viewer.component";

/** Library: trained skills; run one in the twin (replayed here) or on pib through the ROS skill runner. */
@Component({
    selector: "app-skill-lab-library",
    templateUrl: "./library.component.html",
    styleUrls: ["./library.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ReplayViewerComponent],
})
export class LibraryComponent implements OnInit, OnDestroy {
    private api = inject(SkillLabService);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    readonly store = inject(SkillLabStore);
    readonly ui = this.store.ui;

    readonly skills = signal<SkillSummary[]>([]);
    readonly selectedId = signal<string | null>(null);
    readonly doc = signal<SkillDoc | null>(null);
    readonly twinReport = signal<RunReport | null>(null);
    readonly twinJob = signal<Job | null>(null);
    readonly robotJob = signal<Job | null>(null);
    readonly dryRun = signal(true);
    readonly error = signal<string | null>(null);
    private timer: ReturnType<typeof setTimeout> | null = null;

    readonly library = computed(() =>
        this.skills()
            .filter(
                (s) =>
                    s.status === "done" &&
                    (s.available === "ready" || s.available === "laptop_only"),
            )
            .sort(
                (a, b) =>
                    Number(b.available === "ready") -
                    Number(a.available === "ready"),
            ),
    );
    readonly selected = computed(
        () => this.library().find((s) => s.id === this.selectedId()) ?? null,
    );
    readonly ready = computed(() => this.selected()?.available === "ready");
    readonly replayUrl = computed(() => {
        const rep = this.twinReport();
        const lay = rep?.layouts?.[0];
        return rep && lay
            ? this.api.replayUrl(rep.run_id, lay.replay ?? "layout_1")
            : null;
    });
    readonly twinBusy = computed(() => {
        const j = this.twinJob();
        return !!j && ["queued", "running"].includes(j.status);
    });
    readonly robotBusy = computed(() => {
        const j = this.robotJob();
        return !!j && ["queued", "running"].includes(j.status);
    });
    readonly dryOnly = this.store.dryRunOnly;

    offer(s: SkillSummary): RobotOffer {
        return robotOffer(s);
    }

    ngOnInit(): void {
        this.dryRun.set(this.store.status()?.runner?.dry_run_default ?? true);
        this.route.queryParamMap.subscribe((q) => {
            const id = q.get("skill");
            if (id && id !== this.selectedId()) {
                this.select(id, false);
            }
        });
        this.loadList();
    }

    ngOnDestroy(): void {
        if (this.timer) {
            clearTimeout(this.timer);
        }
    }

    loadList(): void {
        this.api.skills().subscribe({
            next: (list) => {
                this.skills.set(list);
                if (!this.selectedId()) {
                    const first =
                        this.library().find((s) => s.available === "ready") ??
                        this.library()[0];
                    if (first) {
                        this.select(first.id, false);
                    }
                }
            },
            error: (err) => this.error.set(describeError(err)),
        });
    }

    select(id: string, navigate = true): void {
        this.selectedId.set(id);
        this.doc.set(null);
        this.twinReport.set(null);
        this.twinJob.set(null);
        this.robotJob.set(null);
        if (navigate) {
            this.router.navigate([], {
                queryParams: {skill: id},
                replaceUrl: true,
            });
        }
        this.loadDoc();
    }

    private loadDoc(): void {
        const id = this.selectedId();
        if (!id) {
            return;
        }
        this.api.skill(id).subscribe({
            next: (d) => {
                if (d.id !== this.selectedId()) {
                    return;
                }
                this.doc.set(d);
                const run = d.results?.last_twin_run?.run_id;
                if (run && run !== this.twinReport()?.run_id) {
                    this.api.runReport(run).subscribe({
                        next: (r) => this.twinReport.set(r),
                        error: () => undefined,
                    });
                }
            },
            error: (err) => this.error.set(describeError(err)),
        });
    }

    runTwin(): void {
        const id = this.selectedId();
        if (!id) {
            return;
        }
        this.error.set(null);
        this.api.run(id, {target: "twin"}).subscribe({
            next: (job) => {
                this.twinJob.set(job);
                this.follow();
            },
            error: (err) => this.error.set(describeError(err)),
        });
    }

    runRobot(): void {
        const id = this.selectedId();
        if (!id) {
            return;
        }
        this.error.set(null);
        this.api
            .run(id, {
                target: "robot",
                dry_run: this.dryOnly() || this.dryRun(),
            })
            .subscribe({
                next: (job) => {
                    this.robotJob.set(job);
                    this.follow();
                },
                error: (err) => this.error.set(describeError(err)),
            });
    }

    /** Polls the running twin or robot job; a finished twin run reloads the skill (new replay). */
    private follow(): void {
        if (this.timer) {
            clearTimeout(this.timer);
        }
        const jobs = [this.twinJob(), this.robotJob()].filter(
            (j): j is Job => !!j && ["queued", "running"].includes(j.status),
        );
        if (!jobs.length) {
            return;
        }
        this.timer = setTimeout(() => {
            for (const j of jobs) {
                this.api.job(j.id, 20).subscribe({
                    next: (fresh) => {
                        if (fresh.kind === "twin_run") {
                            this.twinJob.set(fresh);
                            if (fresh.status === "done") {
                                this.loadDoc();
                            }
                        } else {
                            this.robotJob.set(fresh);
                        }
                        this.follow();
                    },
                    error: () => this.follow(),
                });
            }
        }, this.store.pollMs("jobs"));
    }

    detailLine(s: SkillSummary): string {
        return s.description ?? "";
    }

    resultLine(s: SkillSummary): {text: string; tone: string} {
        const disp = s.results_display?.[0];
        if (disp) {
            return {text: `${disp.label}: ${disp.value}`, tone: "tone-good"};
        }
        const t = s.results?.tests;
        if (t) {
            const rate = t.rate ?? 0;
            return {
                text: `${t.passed} of ${t.layouts} new layouts (${percent(
                    rate,
                )})`,
                tone:
                    rate >= 0.8
                        ? "tone-good"
                        : rate >= 0.5
                        ? "tone-warn"
                        : "tone-bad",
            };
        }
        return {text: "", tone: ""};
    }

    jobFraction(j: Job | null): number {
        return Math.round(
            100 * Math.max(0, Math.min(1, j?.progress?.fraction ?? 0)),
        );
    }

    robotResult(j: Job): string {
        const r = (j.result ?? {}) as Record<string, unknown>;
        if (j.status === "failed") {
            return j.error ?? "failed";
        }
        if (r["state"]) {
            return `${r["state"]}${r["message"] ? ": " + r["message"] : ""}`;
        }
        return j.progress?.message ?? j.status;
    }

    /** What the runner reported besides the state: warnings and the first trajectory it would send. */
    robotDetails(j: Job): {warnings: string[]; first: string | null} {
        const r = (j.result ?? {}) as Record<string, unknown>;
        const first = r["first_trajectory"] as
            | {
                  joint_names: string[];
                  points: {positions: number[]; time_from_start: number}[];
              }
            | undefined;
        let text: string | null = null;
        if (first?.points?.length) {
            const p0 = first.points[0];
            text =
                `first trajectory: ${first.points.length} points, ${first.joint_names.length} joints\n` +
                first.joint_names
                    .map(
                        (n, i) =>
                            `${n.padEnd(26)} ${p0.positions[i].toFixed(3)} rad`,
                    )
                    .join("\n");
        }
        return {warnings: (r["warnings"] as string[]) ?? [], first: text};
    }

    twinVerdict(): string {
        const rep = this.twinReport();
        const lay = rep?.layouts?.[0];
        if (!lay) {
            return "";
        }
        const d = (lay.detail ?? {}) as Record<string, unknown>;
        if (typeof d["sorted"] === "number") {
            return `Cubes on their pads: ${d["sorted"]} of 3`;
        }
        return lay.passed ? "Success test passed" : `Not done: ${lay.reason}`;
    }
}
