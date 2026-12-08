import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    inject,
    signal,
} from "@angular/core";
import {HttpErrorResponse} from "@angular/common/http";
import {ActivatedRoute, Router} from "@angular/router";
import {SkillLabService} from "../skill-lab.service";
import {SkillLabStore, describeError} from "../skill-lab.store";
import {ScanState} from "../skill-lab.types";

/** Share of the scan that is done: table, the views, the noise spots. */
export function scanProgress(s: ScanState | null): number {
    if (!s) {
        return 0;
    }
    if (s.step === "done") {
        return 100;
    }
    const total = 1 + s.views_needed + s.noise_spots.length;
    const noise = ["noise", "save"].includes(s.step) ? s.noise_spot : 0;
    const got = (s.plane ? 1 : 0) + s.views + noise;
    return Math.round((100 * got) / total);
}

/** "Show pib the object": the guided scan the Skill Lab service runs with pib's head camera. */
@Component({
    selector: "app-skill-lab-object-scan",
    templateUrl: "./object-scan.component.html",
    styleUrls: ["./object-scan.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ObjectScanComponent implements OnInit, OnDestroy {
    private api = inject(SkillLabService);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    readonly store = inject(SkillLabStore);
    readonly ui = this.store.ui;

    readonly st = signal<ScanState | null>(null);
    readonly frameUrl = signal<string | null>(null);
    readonly error = signal<string | null>(null);
    private timer: ReturnType<typeof setTimeout> | null = null;
    private alive = true;

    readonly progress = computed(() => scanProgress(this.st()));
    readonly simulated = computed(() => this.st()?.source === "synthetic");
    readonly stepIndex = computed(() => {
        const s = this.st();
        return s ? s.steps.indexOf(s.step) : -1;
    });

    ngOnInit(): void {
        const name = this.route.snapshot.queryParamMap.get("name") ?? "object";
        this.api.startScan(name).subscribe({
            next: (s) => {
                this.st.set(s);
                this.poll();
            },
            error: (err: HttpErrorResponse) => {
                if (err.status === 409) {
                    this.poll(); // one is running already: follow it
                } else {
                    this.error.set(describeError(err));
                }
            },
        });
    }

    ngOnDestroy(): void {
        this.alive = false;
        if (this.timer) {
            clearTimeout(this.timer);
        }
        const url = this.frameUrl();
        if (url) {
            URL.revokeObjectURL(url);
        }
    }

    private poll(): void {
        if (!this.alive) {
            return;
        }
        this.api.scanState().subscribe({
            next: (s) => {
                this.st.set(s);
                this.error.set(s.error);
                this.api.scanFrame().subscribe({
                    next: (blob) => {
                        const old = this.frameUrl();
                        this.frameUrl.set(URL.createObjectURL(blob));
                        if (old) {
                            URL.revokeObjectURL(old);
                        }
                    },
                    error: () => undefined,
                });
                if (s.step !== "done") {
                    this.timer = setTimeout(() => this.poll(), 400);
                }
            },
            error: (err: HttpErrorResponse) => {
                this.error.set(describeError(err));
                this.timer = setTimeout(() => this.poll(), 1500);
            },
        });
    }

    act(name: string): void {
        this.api.scanAction(name).subscribe({
            next: (s) => {
                this.st.set(s);
                if (name === "restart" && !this.timer) {
                    this.poll();
                }
            },
            error: (err) => this.error.set(describeError(err)),
        });
    }

    /** Back to the request with this scan attached. */
    use(): void {
        const id = this.st()?.scan_id;
        this.router.navigate(["/skill-lab", "studio"], {
            queryParams: id ? {scan: id} : {},
        });
    }

    back(): void {
        if (this.st()?.step !== "done") {
            this.api.stopScan().subscribe({error: () => undefined});
        }
        this.router.navigate(["/skill-lab", "studio"]);
    }

    mm(v: number | undefined): string {
        return v === undefined ? "–" : `${v} mm`;
    }
}
