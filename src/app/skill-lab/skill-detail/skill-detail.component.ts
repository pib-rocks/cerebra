import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    inject,
    signal,
} from "@angular/core";
import {DatePipe, DecimalPipe} from "@angular/common";
import {ActivatedRoute, Router, RouterLink} from "@angular/router";
import {FormsModule} from "@angular/forms";
import {Observable, Subscription} from "rxjs";
import {
    SkillLabService,
    formatMinutes,
    percent,
    stepParams,
} from "../skill-lab.service";
import {SkillLabStore, describeError} from "../skill-lab.store";
import {
    BUSY_STATUSES,
    CheckIssue,
    Estimate,
    Job,
    LayoutResult,
    SceneInfo,
    ScenePlace,
    SkillDoc,
    TeacherProgram,
} from "../skill-lab.types";
import {ReplayViewerComponent} from "../replay-viewer/replay-viewer.component";
import {ObjectPhotosComponent} from "../object-photos/object-photos.component";

export type Stage = "plan" | "test" | "train";

/** Which screen a status belongs to: plan and program, test run, or training. */
export function stageOf(doc: SkillDoc | null, jobs: Job[] = []): Stage {
    if (!doc) {
        return "plan";
    }
    switch (doc.status) {
        case "building_teacher":
        case "teacher_ready":
            return "test";
        case "generating_data":
        case "training":
        case "testing":
        case "done":
            return "train";
        case "teacher_failed":
            return doc.teacher_test ? "test" : "plan";
        case "failed":
        case "cancelled":
            if (jobs.some((j) => j.kind === "train")) {
                return "train";
            }
            return doc.teacher_test ? "test" : "plan";
        default:
            return "plan";
    }
}

/** The quick-try box's line: what the small replay shows, or that it is being made. */
export function previewText(
    d: Pick<SkillDoc, "status" | "preview"> | null,
    running: boolean,
): {text: string; tone: "good" | "bad" | "dim"} | null {
    const p = d?.preview;
    if (running && !p) {
        return {text: "Trying the plan in the twin…", tone: "dim"};
    }
    if (!p) {
        return null;
    }
    if (p.scene_only) {
        return d?.status === "not_feasible"
            ? {
                  text: "The table Claude described. pib does not try it: the request is not possible yet.",
                  tone: "dim",
              }
            : {
                  text: "The table this skill works on. pib tries it once the teacher program checks out.",
                  tone: "dim",
              };
    }
    return p.passed
        ? {
              text: "The teacher did it once in the twin (one layout; the teacher test runs more).",
              tone: "good",
          }
        : {
              text: `The teacher's first try did not work: ${
                  p.reason || "no reason given"
              }`,
              tone: "bad",
          };
}

/** What the plan box says when no plan came (null while Claude is still planning). The reason is at the top. */
export function planFailedText(
    d: Pick<SkillDoc, "status" | "note">,
): string | null {
    return d.status === "failed" ? "No plan was made." : null;
}

export interface SceneLine {
    id: string;
    label: string;
    colour: string;
    text: string;
}

/** One line per object of the table: shape and size, how it starts, which grasp of pib's hand fits. */
export function sceneObjects(sc: SceneInfo | null | undefined): SceneLine[] {
    return Object.entries(sc?.objects ?? {}).map(([id, o]) => {
        const parts = [
            o.kind + (o.size_cm?.length ? ` ${o.size_cm.join(" × ")} cm` : ""),
        ];
        if (o.fixed) {
            parts.push("fixed");
        }
        if (o.start && o.start !== "upright") {
            parts.push(`starts ${o.start.replace("_", " ")}`);
        }
        if (o.start_on) {
            parts.push(`on ${o.start_on}`);
        }
        if (o.grasps?.length) {
            parts.push(`grasp: ${o.grasps.join(" or ")}`);
        } else if (sc?.generated && !o.fixed) {
            parts.push("too big or small to hold: push only");
        }
        return {
            id,
            label: o.label,
            colour: o.colour ?? "var(--sl-mute, #888)",
            text: parts.join(" · "),
        };
    });
}

/** One chip per place: pad, coaster, on an object, inside a cup or bowl. */
export function scenePlaces(sc: SceneInfo | null | undefined): SceneLine[] {
    const say: Record<string, (p: ScenePlace) => string> = {
        pad: () => "pad",
        coaster: () => "coaster",
        on_object: (p) => `on ${p.object}`,
        in_object: (p) => `in ${p.object}`,
        point: () => "point",
    };
    return Object.entries(sc?.places ?? {}).map(([id, p]) => ({
        id,
        label: p.label,
        colour: "",
        text: (say[p.kind] ?? (() => p.kind))(p),
    }));
}

export interface SkillProblem {
    title: string;
    text: string;
    tone: "bad" | "warn";
}

/** A request that stopped, or a plan that changed the task, said at the top of its page with the reason
 *  (null while all is well). */
export function skillProblem(
    d: Pick<SkillDoc, "status" | "note" | "plan">,
    label: string,
): SkillProblem | null {
    const stopped: Record<string, "bad" | "warn"> = {
        failed: "bad",
        teacher_failed: "bad",
        needs_developer: "warn",
        not_feasible: "warn",
    };
    const tone = stopped[d.status];
    if (tone) {
        let text = d.note || "No reason was given.";
        if (d.status === "failed" && !d.plan) {
            text += " Change the request to try again.";
        }
        return {title: label || d.status, text, tone};
    }
    const early = ["plan_ready", "building_teacher", "teacher_ready"];
    if (d.plan?.feasible === "with changes" && early.includes(d.status)) {
        return {
            title: "Planned with changes",
            text:
                d.plan.feasibility_note ||
                "Claude changed the request; read the plan before you test.",
            tone: "warn",
        };
    }
    return null;
}

/** Training opens only after the teacher passed its test: "failed" also follows a failed teacher test (3 of 5),
 *  and a cube program for "flip a cup" was trained that way. */
export function trainingOpen(
    status: string,
    testPassed: boolean,
    running: boolean,
): boolean {
    return (
        ["teacher_ready", "done", "failed", "cancelled"].includes(status) &&
        testPassed &&
        !running
    );
}

/** Epoch budgets (8 Dec 2026): "7 epochs on this machine" (and the cap), or null for a time budget. */
export function epochsText(e: Estimate | null | undefined): string | null {
    if (!e?.training_epochs) {
        return null;
    }
    return (
        `${e.training_epochs} epochs on this machine` +
        (e.training_capped ? ", cut by the time limit" : "")
    );
}

export function jobEtaText(j: Job | null): string {
    const p = j?.progress;
    if (!j || !p || !["running", "paused"].includes(j.status)) {
        return "";
    }
    const est = (j.spec?.["estimate"] ?? null) as Estimate | null;
    const parts: string[] = [];
    if (p.stage_eta_s != null && p.stage_eta_s > 0) {
        const what = (p.stage_label ?? "this step").toLowerCase();
        parts.push(
            `about ${formatMinutes(p.stage_eta_s / 60).replace(
                /^~/,
                "",
            )} left in ${what}`,
        );
    }
    const later: Record<string, [string, number | undefined][]> = {
        data: [
            ["training", est?.training_min],
            ["tests", est?.tests_min],
        ],
        train: [["tests", est?.tests_min]],
        export: [["tests", est?.tests_min]],
    };
    const rest = (later[p.stage ?? ""] ?? []).filter(([, v]) => v != null);
    if (rest.length) {
        parts.push(
            "then " +
                rest.map(([k, v]) => `${k} ${formatMinutes(v)}`).join(", "),
        );
    }
    return parts.join(", ");
}

@Component({
    selector: "app-skill-lab-skill",
    templateUrl: "./skill-detail.component.html",
    styleUrls: ["./skill-detail.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        RouterLink,
        FormsModule,
        DatePipe,
        DecimalPipe,
        ReplayViewerComponent,
        ObjectPhotosComponent,
    ],
})
export class SkillDetailComponent implements OnInit, OnDestroy {
    private api = inject(SkillLabService);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    readonly store = inject(SkillLabStore);
    readonly planFailedText = planFailedText;
    readonly skillProblem = skillProblem;
    readonly ui = this.store.ui;
    readonly fmt = formatMinutes;
    readonly percent = percent;
    readonly stepParams = stepParams;

    readonly id = signal<string>("");
    readonly doc = signal<SkillDoc | null>(null);
    readonly jobs = signal<Job[]>([]);
    readonly chosenView = signal<Stage | null>(null);
    readonly layoutIndex = signal(0);
    readonly template = signal<string>("");
    readonly estimate = signal<Estimate | null>(null);
    readonly epochsText = epochsText;
    readonly editing = signal(false);
    readonly teacherText = signal("");
    readonly error = signal<string | null>(null);
    readonly acting = signal<string | null>(null);
    readonly notFound = signal(false);

    private timer: ReturnType<typeof setTimeout> | null = null;
    private sub?: Subscription;

    readonly stage = computed<Stage>(() => stageOf(this.doc(), this.jobs()));
    readonly view = computed<Stage>(() => this.chosenView() ?? this.stage());
    readonly label = computed(() => this.store.statusLabel(this.doc()?.status));
    readonly busy = computed(
        () =>
            BUSY_STATUSES.has(this.doc()?.status ?? "") ||
            this.activeJob() !== null,
    );

    readonly activeJob = computed<Job | null>(
        () =>
            this.jobs().find(
                (j) =>
                    j.status === "running" ||
                    j.status === "queued" ||
                    j.status === "paused",
            ) ?? null,
    );
    readonly testJob = computed<Job | null>(
        () =>
            this.jobs().find(
                (j) =>
                    j.kind === "teacher_test" &&
                    ["running", "queued"].includes(j.status),
            ) ?? null,
    );
    readonly trainJob = computed<Job | null>(
        () => this.jobs().find((j) => j.kind === "train") ?? null,
    );

    /** Progress chips: 0 request, 1 plan, 2 test run, 3 training, 4 library. */
    readonly reached = computed(() => {
        const d = this.doc();
        if (!d) {
            return 1;
        }
        if (d.status === "done") {
            return 4;
        }
        return {plan: 1, test: 2, train: 3}[this.stage()];
    });
    readonly current = computed(() => {
        const d = this.doc();
        if (d?.status === "done" && this.view() === "train") {
            return 4;
        }
        return {plan: 1, test: 2, train: 3}[this.view()];
    });

    /** The plan card's quick try: the teacher once in the twin, or the table when the plan stops. */
    readonly previewJob = computed(
        () =>
            this.doc()?.preview_job ??
            this.jobs().find(
                (j) =>
                    j.kind === "preview" &&
                    ["queued", "running"].includes(j.status),
            ) ??
            null,
    );
    readonly previewUrl = computed(() => {
        const p = this.doc()?.preview;
        return p?.run_id ? this.api.replayUrl(p.run_id, "layout_1") : null;
    });
    readonly previewText = computed(() =>
        previewText(this.doc(), !!this.previewJob()),
    );

    readonly report = computed(() => this.doc()?.teacher_test ?? null);
    readonly history = computed(() =>
        (this.doc()?.history ?? [])
            .filter((h) => h.status || h.note)
            .slice()
            .reverse()
            .slice(0, 12),
    );
    readonly layouts = computed<LayoutResult[]>(
        () => this.report()?.layouts ?? [],
    );
    readonly layout = computed<LayoutResult | null>(
        () => this.layouts()[this.layoutIndex()] ?? null,
    );
    readonly replayUrl = computed(() => {
        const rep = this.report();
        const lay = this.layout();
        if (!rep || !lay) {
            return null;
        }
        return this.api.replayUrl(
            rep.run_id,
            lay.replay ?? `layout_${this.layoutIndex() + 1}`,
        );
    });
    readonly firstFailure = computed(() => {
        const idx = this.layouts().findIndex((l) => !l.passed);
        if (idx < 0) {
            return null;
        }
        const l = this.layouts()[idx];
        const failed = (l.steps ?? []).find((s) => !s.ok);
        return {index: idx, layout: l, step: failed ?? null};
    });
    readonly testPassed = computed(() => {
        const r = this.report();
        return !!r && (r.ok ?? r.passed === r.total);
    });
    readonly fixRounds = computed(() => this.doc()?.fix_rounds ?? []);
    readonly canAskFix = computed(() => {
        const d = this.doc();
        const max = this.ui()?.fix_rounds_max ?? 3;
        return (
            !!d &&
            !!this.report() &&
            !this.testPassed() &&
            this.fixRounds().length < max &&
            !this.testJob() &&
            d.status !== "building_teacher"
        );
    });
    readonly canTrain = computed(() =>
        trainingOpen(
            this.doc()?.status ?? "",
            this.testPassed(),
            this.trainRunning(),
        ),
    );
    readonly trainRunning = computed(() => {
        const j = this.trainJob();
        return !!j && ["running", "queued", "paused"].includes(j.status);
    });
    readonly issuesByStep = computed(() => {
        const m = new Map<number, CheckIssue[]>();
        for (const i of this.doc()?.check?.issues ?? []) {
            if (i.step != null) {
                m.set(i.step, [...(m.get(i.step) ?? []), i]);
            }
        }
        return m;
    });
    readonly programIssues = computed(() =>
        (this.doc()?.check?.issues ?? []).filter((i) => i.step == null),
    );
    readonly teacherJson = computed(() =>
        JSON.stringify(this.doc()?.teacher ?? {}, null, 2),
    );
    readonly measured = computed(() =>
        (this.estimate()?.basis ?? "").startsWith("measured"),
    );

    readonly pipelineIndex = computed(() => {
        const d = this.doc();
        const stage = this.trainJob()?.progress?.stage;
        if (d?.status === "done") {
            return 5;
        }
        if (stage === "test" || stage === "export" || d?.status === "testing") {
            return 4;
        }
        if (stage === "train" || d?.status === "training") {
            return 3;
        }
        return 2;
    });

    ngOnInit(): void {
        this.sub = this.route.paramMap.subscribe((pm) => {
            const id = pm.get("id") ?? "";
            if (id !== this.id()) {
                this.id.set(id);
                this.doc.set(null);
                this.jobs.set([]);
                this.chosenView.set(null);
                this.layoutIndex.set(0);
                this.estimate.set(null);
                this.refresh();
            }
        });
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
        if (this.timer) {
            clearTimeout(this.timer);
        }
    }

    refresh(): void {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        const id = this.id();
        if (!id) {
            return;
        }
        this.api.skill(id).subscribe({
            next: (doc) => {
                const before = this.doc();
                this.doc.set(doc);
                this.notFound.set(false);
                if (!this.template()) {
                    this.template.set(
                        (doc.train?.["template"] as string) ??
                            doc.request?.template ??
                            this.ui()?.default_template ??
                            "",
                    );
                }
                if (!this.estimate() && doc.estimate) {
                    this.estimate.set(doc.estimate);
                }
                // a new test report: start from its first failed layout
                if (
                    doc.teacher_test &&
                    doc.teacher_test.run_id !== before?.teacher_test?.run_id
                ) {
                    const failed = doc.teacher_test.layouts.findIndex(
                        (l) => !l.passed,
                    );
                    this.layoutIndex.set(Math.max(0, failed));
                }
                this.schedule();
            },
            error: (err) => {
                if (err?.status === 404) {
                    this.notFound.set(true);
                    return;
                }
                this.error.set(describeError(err));
                this.schedule();
            },
        });
        this.api.jobs(40).subscribe({
            next: (jobs) =>
                this.jobs.set(jobs.filter((j) => j.skill_id === id)),
            error: () => undefined,
        });
    }

    private schedule(): void {
        const ms = this.busy()
            ? this.store.pollMs("jobs")
            : this.store.pollMs("status");
        this.timer = setTimeout(() => this.refresh(), ms);
    }

    /** A progress chip is ticked when its stage is behind the furthest one reached (the library once done). */
    stepDone(i: number): boolean {
        if (i === this.current()) {
            return false;
        }
        return i < this.reached() || (i === 4 && this.doc()?.status === "done");
    }

    goTo(index: number): void {
        if (index > this.reached() || index === 0) {
            return;
        }
        if (index === 4) {
            this.router.navigate(["/skill-lab", "library"], {
                queryParams: {skill: this.id()},
            });
            return;
        }
        this.chosenView.set(
            (["plan", "plan", "test", "train"] as Stage[])[index],
        );
    }

    changeRequest(): void {
        const r = this.doc()?.request;
        this.router.navigate(["/skill-lab", "studio"], {
            queryParams: {
                ask: r?.ask,
                objects: r?.objects,
                success: r?.success,
            },
        });
    }

    private act(
        name: string,
        obs: Observable<unknown>,
        then?: () => void,
    ): void {
        this.acting.set(name);
        this.error.set(null);
        obs.subscribe({
            next: () => {
                this.acting.set(null);
                then?.();
                this.refresh();
            },
            error: (err) => {
                this.acting.set(null);
                this.error.set(describeError(err));
            },
        });
    }

    runTest(): void {
        this.act(
            "test",
            this.api.testTeacher(this.id(), this.ui()?.test_layouts),
            () => this.chosenView.set("test"),
        );
    }

    askFix(): void {
        this.act("fix", this.api.askFix(this.id()));
    }

    tryPreview(): void {
        this.act("preview", this.api.preview(this.id()));
    }

    benchmark(): void {
        this.act("benchmark", this.api.benchmark());
    }

    startTraining(force = false): void {
        this.act(
            "train",
            this.api.startTraining(this.id(), this.template(), force),
            () => this.chosenView.set("train"),
        );
    }

    setTemplate(t: string): void {
        this.template.set(t);
        this.api.estimate(this.id(), t).subscribe({
            next: (e) => this.estimate.set(e),
            error: (err) => this.error.set(describeError(err)),
        });
    }

    startEdit(): void {
        this.teacherText.set(this.teacherJson());
        this.editing.set(true);
    }

    saveTeacher(): void {
        let program: TeacherProgram;
        try {
            program = JSON.parse(this.teacherText());
        } catch (e) {
            this.error.set(`teacher.json is not valid JSON: ${e}`);
            return;
        }
        this.acting.set("save");
        this.api.saveTeacher(this.id(), program).subscribe({
            next: () => {
                this.acting.set(null);
                this.editing.set(false);
                this.refresh();
            },
            error: (err) => {
                this.acting.set(null);
                this.error.set(describeError(err));
            },
        });
    }

    readonly sceneObjects = sceneObjects;
    readonly scenePlaces = scenePlaces;

    feasibleTone(f: string | undefined): string {
        const v = (f ?? "").toLowerCase();
        return v.startsWith("yes")
            ? "good"
            : v.startsWith("no")
            ? "bad"
            : "warn";
    }

    stepIssue(n: number): CheckIssue[] {
        return this.issuesByStep().get(n) ?? [];
    }

    jobFraction(j: Job | null): number {
        return Math.round(
            100 * Math.max(0, Math.min(1, j?.progress?.fraction ?? 0)),
        );
    }

    /** "about 23 min left in generating data, then training ~45 min, tests ~10 min". */
    jobEta(j: Job | null): string {
        return jobEtaText(j);
    }

    changeText(c: {step: number; param: string; value: unknown}): string {
        return `step ${c.step} ${c.param} → ${
            typeof c.value === "object" ? JSON.stringify(c.value) : c.value
        }`;
    }
}
