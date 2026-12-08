import {
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnDestroy,
    computed,
    effect,
    inject,
    input,
    signal,
    viewChild,
} from "@angular/core";
import {DecimalPipe} from "@angular/common";
import {SkillLabService} from "../skill-lab.service";
import {Replay, StepResult, ViewerConfig} from "../skill-lab.types";
import {
    DEFAULT_TOGGLES,
    OverlayToggles,
    Readout,
    ReplayScene,
    ViewMode,
} from "./replay-scene";
import {describeError} from "../skill-lab.store";
import {JointGraphsComponent} from "./joint-graphs.component";

const TOGGLES_KEY = "skill-lab.viewer.toggles";
type Toggles = OverlayToggles & {graphs: boolean};

/** The viewer's switches, remembered in this browser (a light convenience: it falls back to the defaults). */
function loadToggles(): Toggles {
    try {
        const raw = localStorage.getItem(TOGGLES_KEY);
        if (raw) {
            return {...DEFAULT_TOGGLES, graphs: false, ...JSON.parse(raw)};
        }
    } catch {
        // storage blocked: defaults
    }
    return {...DEFAULT_TOGGLES, graphs: false};
}

/** A recorded twin run, replayed in three.js: free camera or pib's head camera, steps, scrubbing. */
@Component({
    selector: "app-replay-viewer",
    templateUrl: "./replay-viewer.component.html",
    styleUrls: ["./replay-viewer.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DecimalPipe, JointGraphsComponent],
    host: {"[class.compact]": "compact()"},
})
export class ReplayViewerComponent implements AfterViewInit, OnDestroy {
    private api = inject(SkillLabService);

    readonly replayUrl = input<string | null>(null);
    readonly robotModelUrl = input<string>("/api/robot-model");
    readonly config = input<ViewerConfig | null>(null);
    readonly autoplay = input<boolean>(true);
    readonly headCaption = input<string>(
        "pib's head camera, simulated OAK-D Lite",
    );
    /** A small looping view without controls (the plan card's quick try). */
    readonly compact = input<boolean>(false);

    private host = viewChild.required<ElementRef<HTMLDivElement>>("stage");
    private sceneRef: ReplayScene | null = null;
    private loadedUrl: string | null = null;

    readonly replay = signal<Replay | null>(null);
    readonly time = signal(0);
    readonly duration = signal(0);
    readonly playing = signal(false);
    readonly speed = signal(1);
    readonly view = signal<ViewMode>("free");
    readonly loading = signal<string | null>("Loading pib's model…");
    readonly error = signal<string | null>(null);
    readonly ready = signal(false);
    readonly toggles = signal<Toggles>(loadToggles());
    readonly readout = signal<Readout | null>(null);

    readonly steps = computed<StepResult[]>(() => this.replay()?.steps ?? []);
    readonly speeds = computed(
        () => this.config()?.playback_speeds ?? [0.5, 1, 2],
    );
    readonly hasHead = computed(() => !!this.replay()?.head_camera);
    /** The camera's estimates (replays from 21 Nov on): drawn as axes and the object's box. */
    readonly hasEstimates = computed(() => {
        const est = this.replay()?.meta?.["camera_estimates"];
        return Array.isArray(est) && est.length > 0;
    });
    readonly pinLegend = computed(() =>
        this.hasEstimates() && (this.toggles().frame || this.toggles().box)
            ? this.config()?.pin_legend ??
              "Yellow box and axes: where the camera told the robot the object is"
            : null,
    );
    /** Joint angles and grasp sites (replays from 22 Nov on). */
    readonly hasJoints = computed(() => !!this.replay()?.joints);
    readonly toggleDefs = computed(() => {
        const defs: {key: keyof Toggles; label: string; title: string}[] = [];
        if (this.hasEstimates()) {
            defs.push(
                {
                    key: "frame",
                    label: "Estimate axes",
                    title: "x, y, z axes where the camera told the robot the object is",
                },
                {
                    key: "box",
                    label: "Estimate box",
                    title: "The object's own box, placed where the camera told the robot it is",
                },
            );
        }
        defs.push(
            {
                key: "distances",
                label: "Distances",
                title: "Camera error, hand to object, object to its place",
            },
            {
                key: "positions",
                label: "Positions",
                title: "Where the hand, the object, the estimate and the place are, and the hand's path",
            },
        );
        if (this.hasJoints()) {
            defs.push({
                key: "graphs",
                label: "Joint graphs",
                title: "Angle, speed and acceleration of the arm's joints",
            });
        }
        return defs;
    });
    readonly readoutRows = computed(() => {
        const r = this.readout();
        const t = this.toggles();
        if (!r || this.compact()) {
            return null;
        }
        const pos = t.positions ? r.positions : [];
        const dist = t.distances ? r.distances : [];
        return pos.length || dist.length ? {pos, dist} : null;
    });

    /** "Step 3 · grasp" from the teacher steps, or the newest event label of a network run. */
    readonly overlay = computed(() => {
        const t = this.time();
        const steps = this.steps();
        if (steps.length) {
            const cur = this.currentStep(t);
            return cur ? `Step ${cur.step} · ${cur.block}` : "";
        }
        const ev = (this.replay()?.events ?? []).filter((e) => e.t <= t + 1e-6);
        return ev.length ? ev[ev.length - 1].label : "";
    });

    constructor() {
        effect(() => {
            const url = this.replayUrl();
            if (this.sceneRef && url && url !== this.loadedUrl) {
                this.loadReplay(url);
            }
        });
    }

    ngAfterViewInit(): void {
        const cfg = this.config() ?? ({} as ViewerConfig);
        try {
            this.sceneRef = new ReplayScene(this.host().nativeElement, cfg);
        } catch (e) {
            this.error.set(`3D view not available: ${e}`);
            this.loading.set(null);
            return;
        }
        this.sceneRef.onFrame = (s) => {
            this.time.set(s.time);
            this.duration.set(s.duration);
            this.playing.set(s.playing);
            this.readout.set(s.readout);
        };
        if (this.compact()) {
            this.sceneRef.loopPlayback = true;
            this.sceneRef.showInset = false;
            this.sceneRef.setToggles({...DEFAULT_TOGGLES});
        } else {
            const {graphs: _graphs, ...scene} = this.toggles();
            this.sceneRef.setToggles(scene);
        }
        this.sceneRef
            .setRobot(this.robotModelUrl())
            .then(() => {
                this.ready.set(true);
                this.loading.set(
                    this.replay()
                        ? null
                        : this.replayUrl()
                        ? "Loading the replay…"
                        : null,
                );
            })
            .catch((e) => {
                this.error.set(
                    `pib's model did not load (${e}). The objects are still shown.`,
                );
                this.loading.set(null);
            });
        const url = this.replayUrl();
        if (url) {
            this.loadReplay(url);
        }
    }

    ngOnDestroy(): void {
        this.sceneRef?.dispose();
        this.sceneRef = null;
    }

    private loadReplay(url: string): void {
        this.loadedUrl = url;
        this.loading.set("Loading the replay…");
        this.error.set(null);
        this.api.replay(url).subscribe({
            next: (rp) => {
                if (url !== this.loadedUrl || !this.sceneRef) {
                    return;
                }
                this.replay.set(rp);
                this.sceneRef.setReplay(rp);
                this.sceneRef.speed = this.speed();
                if (this.view() === "head" && !rp.head_camera) {
                    this.setView("free");
                }
                this.loading.set(this.ready() ? null : "Loading pib's model…");
                if (this.autoplay()) {
                    this.sceneRef.play();
                }
            },
            error: (err) => {
                this.loading.set(null);
                this.error.set(
                    `The replay did not load: ${describeError(err)}`,
                );
            },
        });
    }

    currentStep(t: number): StepResult | null {
        const steps = this.steps();
        let cur: StepResult | null = null;
        for (const s of steps) {
            if (t + 1e-6 >= s.t0) {
                cur = s;
            }
        }
        return cur;
    }

    stepState(s: StepResult): "done" | "current" | "failed" | "pending" {
        const t = this.time();
        const cur = this.currentStep(t);
        if (!s.ok && t + 1e-6 >= s.t0) {
            return "failed";
        }
        if (cur && cur.step === s.step) {
            return t >= s.t1 && s === this.steps()[this.steps().length - 1]
                ? "done"
                : "current";
        }
        return t >= s.t1 ? "done" : "pending";
    }

    toggle(): void {
        if (!this.sceneRef) {
            return;
        }
        if (this.sceneRef.playing) {
            this.sceneRef.pause();
        } else {
            this.sceneRef.play();
        }
        this.playing.set(this.sceneRef.playing);
    }

    onScrub(ev: Event): void {
        const v = Number((ev.target as HTMLInputElement).value);
        this.sceneRef?.seek(v / 10);
    }

    seekStep(s: StepResult): void {
        this.sceneRef?.seek(s.t0);
    }

    setSpeed(v: string): void {
        const n = Number(v);
        this.speed.set(n);
        if (this.sceneRef) {
            this.sceneRef.speed = n;
        }
    }

    isOn(key: keyof Toggles): boolean {
        return this.toggles()[key];
    }

    flip(key: keyof Toggles): void {
        const next: Toggles = {...this.toggles(), [key]: !this.toggles()[key]};
        this.toggles.set(next);
        try {
            localStorage.setItem(TOGGLES_KEY, JSON.stringify(next));
        } catch {
            // storage blocked: the switch still works on this page
        }
        if (key !== "graphs") {
            this.sceneRef?.setToggles({[key]: next[key]});
        }
    }

    seekTo(t: number): void {
        this.sceneRef?.seek(t);
    }

    cm(v: number): string {
        return (v * 100).toFixed(1);
    }

    setView(v: string): void {
        const mode = v === "head" ? "head" : "free";
        this.view.set(mode);
        this.sceneRef?.setView(mode);
    }
}
