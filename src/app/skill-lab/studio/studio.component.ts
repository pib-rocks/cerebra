import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    effect,
    inject,
    signal,
} from "@angular/core";
import {FormsModule} from "@angular/forms";
import {ActivatedRoute, Router, RouterLink} from "@angular/router";
import {SkillLabService} from "../skill-lab.service";
import {SkillLabStore, describeError} from "../skill-lab.store";
import {
    LabStatus,
    ObjectScanSummary,
    SkillSummary,
    UiConfig,
} from "../skill-lab.types";

export interface DetectedVersion {
    label: string;
    variant: string;
    source: string;
    detected: boolean;
    supported: boolean;
}

/** What the Studio says about the pib version: the service's detection with the config's wording. */
export function detectedVersion(
    status: LabStatus | null,
    ui: UiConfig | null,
): DetectedVersion | null {
    const robot = status?.robot;
    if (!robot || !ui) {
        return null;
    }
    return {
        label: robot.version_label || robot.variant,
        variant: robot.variant,
        source:
            ui.studio.version_sources?.[robot.variant_source] ??
            robot.variant_source,
        detected: robot.variant_source !== "default",
        supported: robot.version_supported !== false,
    };
}

/** Studio: ask for a new skill, see how a skill is made, the building blocks and recent requests. */
/** The request fields a link brings ("Change the request"); empty otherwise, never the examples: a cube success
 *  line left from the example once sent a cup request to cube sorting. */
export function requestFromLink(q: {get(name: string): string | null}): {
    ask: string;
    objects: string;
    success: string;
} {
    return {
        ask: q.get("ask") ?? "",
        objects: q.get("objects") ?? "",
        success: q.get("success") ?? "",
    };
}

@Component({
    selector: "app-skill-lab-studio",
    templateUrl: "./studio.component.html",
    styleUrls: ["./studio.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, RouterLink],
})
export class StudioComponent implements OnInit, OnDestroy {
    private api = inject(SkillLabService);
    private router = inject(Router);
    private route = inject(ActivatedRoute);
    readonly store = inject(SkillLabStore);
    readonly ui = this.store.ui;

    readonly ask = signal("");
    readonly objects = signal("");
    readonly success = signal("");
    readonly sending = signal(false);
    readonly error = signal<string | null>(null);
    readonly recent = signal<SkillSummary[]>([]);
    /** Photos of the object, as data:image/jpeg URLs (downscaled here). */
    readonly photos = signal<string[]>([]);
    /** A saved object scan attached to the request. */
    readonly scanId = signal<string | null>(null);
    readonly scans = signal<ObjectScanSummary[]>([]);
    readonly scanThumb = signal<string | null>(null);
    private timer: ReturnType<typeof setInterval> | null = null;
    private prefilled = false;

    readonly groups = computed(() => this.ui()?.catalogue?.groups ?? []);

    /** The pib version the service detected (pib API, env var, setup file or default); never asked. */
    readonly detected = computed(() =>
        detectedVersion(this.store.status(), this.ui()),
    );

    readonly photosMax = computed(() => this.ui()?.photos_max ?? 4);
    /** pib's own trained objects first, then scans and 3D models (a repeated one once) */
    readonly pibObjects = computed(() =>
        this.scans().filter((s) => s.kind === "pib"),
    );
    readonly ownObjects = computed(() =>
        this.scans().filter((s) => s.kind !== "pib" && !s.duplicate_of),
    );
    readonly meshUnits = signal("auto");
    readonly meshBusy = signal(false);
    readonly selectedScan = computed(
        () => this.scans().find((s) => s.id === this.scanId()) ?? null,
    );
    readonly photosNote = computed(() =>
        (this.ui()?.studio.photos_note ?? "{n} of {max}")
            .replace("{n}", String(this.photos().length))
            .replace("{max}", String(this.photosMax())),
    );

    readonly canSend = computed(
        () =>
            this.ask().trim().length >= 4 &&
            !this.sending() &&
            this.detected()?.supported === true,
    );

    constructor() {
        // examples from the config as the starting text, once the config is there
        effect(() => {
            const ui = this.ui();
            if (!ui || this.prefilled) {
                return;
            }
            this.prefilled = true;
            const q = this.route.snapshot.queryParamMap;
            const draft = this.store.draft();
            if (draft) {
                // back from the object scan: the request as it was, plus the scan
                this.store.draft.set(null);
                this.ask.set(draft.ask);
                this.objects.set(draft.objects);
                this.success.set(draft.success);
                this.photos.set(draft.photos);
                this.scanId.set(q.get("scan") ?? draft.scanId);
                return;
            }
            // a new request starts empty (the examples are grey hints only); "Change the request" brings its text
            const start = requestFromLink(q);
            this.ask.set(start.ask);
            this.objects.set(start.objects);
            this.success.set(start.success);
            this.scanId.set(q.get("scan"));
        });
        // the chosen object's picture beside it: a scan's first photo, a drawing of pib's object or of a model
        effect((onCleanup) => {
            const s = this.selectedScan();
            const file = s?.picture ?? s?.photos[0];
            if (!s || !file) {
                this.scanThumb.set(null);
                return;
            }
            let url: string | null = null;
            const sub = this.api.objectFile(s.id, file).subscribe({
                next: (blob) => {
                    url = URL.createObjectURL(blob);
                    this.scanThumb.set(url);
                },
                error: () => this.scanThumb.set(null),
            });
            onCleanup(() => {
                sub.unsubscribe();
                if (url) {
                    URL.revokeObjectURL(url);
                }
            });
        });
    }

    ngOnInit(): void {
        this.loadRecent();
        this.api.objects().subscribe({
            next: (list) => this.scans.set(list),
            error: () => this.scans.set([]),
        });
        this.timer = setInterval(
            () => this.loadRecent(),
            this.store.pollMs("status"),
        );
    }

    ngOnDestroy(): void {
        if (this.timer) {
            clearInterval(this.timer);
        }
    }

    loadRecent(): void {
        this.api.skills("studio").subscribe({
            next: (list) =>
                this.recent.set(
                    [...list]
                        .sort((a, b) =>
                            (b.updated_at ?? "").localeCompare(
                                a.updated_at ?? "",
                            ),
                        )
                        .slice(0, 8),
                ),
            error: () => undefined,
        });
    }

    submit(): void {
        if (!this.canSend()) {
            return;
        }
        this.sending.set(true);
        this.error.set(null);
        this.api
            .createSkill({
                ask: this.ask().trim(),
                objects: this.objects().trim(),
                success: this.success().trim(),
                photos: this.photos(),
                object_scan: this.scanId() ?? undefined,
            })
            .subscribe({
                next: (doc) => {
                    this.sending.set(false);
                    this.router.navigate(["/skill-lab", "studio", doc.id]);
                },
                error: (err) => {
                    this.sending.set(false);
                    this.error.set(describeError(err));
                },
            });
    }

    /** Guided scan with pib's camera; the request waits in the store meanwhile. */
    scanObject(): void {
        this.store.draft.set({
            ask: this.ask(),
            objects: this.objects(),
            success: this.success(),
            photos: this.photos(),
            scanId: this.scanId(),
        });
        this.router.navigate(["/skill-lab", "scan"], {
            queryParams: {name: this.objects().trim() || "object"},
        });
    }

    async addPhotos(ev: Event): Promise<void> {
        const input = ev.target as HTMLInputElement;
        const files = Array.from(input.files ?? []);
        input.value = "";
        for (const f of files) {
            if (this.photos().length >= this.photosMax()) {
                break;
            }
            try {
                const url = await downscalePhoto(f, 1280);
                this.photos.update((p) => [...p, url]);
            } catch {
                this.error.set(`${f.name} could not be read as a picture.`);
            }
        }
    }

    /** A 3D model file as a new object: the Skill Lab measures it, the list shows it, the request uses it. */
    addMesh(ev: Event): void {
        const input = ev.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = "";
        if (!file) {
            return;
        }
        this.meshBusy.set(true);
        const reader = new FileReader();
        reader.onerror = () => {
            this.meshBusy.set(false);
            this.error.set(`${file.name} could not be read.`);
        };
        reader.onload = () => {
            this.api
                .uploadMesh({
                    name: file.name.replace(/\.[^.]+$/, ""),
                    filename: file.name,
                    data: String(reader.result),
                    units: this.meshUnits(),
                })
                .subscribe({
                    next: (o) => {
                        this.meshBusy.set(false);
                        this.api.objects().subscribe({
                            next: (list) => {
                                this.scans.set(list);
                                this.scanId.set(o.id);
                            },
                        });
                    },
                    error: (e) => {
                        this.meshBusy.set(false);
                        this.error.set(
                            e?.error?.detail ??
                                `${file.name} could not be used as a 3D model.`,
                        );
                    },
                });
        };
        reader.readAsDataURL(file);
    }

    removePhoto(i: number): void {
        this.photos.update((p) => p.filter((_, k) => k !== i));
    }

    statusOf(s: SkillSummary) {
        return this.store.statusLabel(s.status);
    }
}

/** A photo as a JPEG data URL no larger than maxSide pixels (keeps uploads small). */
export async function downscalePhoto(
    file: Blob,
    maxSide: number,
): Promise<string> {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return canvas.toDataURL("image/jpeg", 0.85);
}
