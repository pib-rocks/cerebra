import {Injectable, inject} from "@angular/core";
import {HttpClient, HttpParams} from "@angular/common/http";
import {Observable, shareReplay} from "rxjs";
import {
    DocPage,
    Estimate,
    Job,
    LabStatus,
    Replay,
    ResultsDoc,
    RunReport,
    SkillDoc,
    SkillSummary,
    TeacherProgram,
    UiConfig,
    ObjectScanSummary,
    ScanState,
} from "./skill-lab.types";

/** The Skill Lab service in pib-backend (nginx: /api/skill-lab/ -> skill-lab:8090). */
export const SKILL_LAB_API = "/api/skill-lab";

export interface NewSkillRequest {
    ask: string;
    objects?: string;
    /** Normally left out: the service fills in the version it detects on this pib. */
    version?: string;
    success?: string;
    /** data:image/...;base64 photos of the object (sent to Claude with the plan request) */
    photos?: string[];
    /** id of a saved object scan: its size goes into the plan, its views to Claude */
    object_scan?: string;
    template?: string;
}

export interface RunRequest {
    target: "twin" | "robot";
    dry_run?: boolean;
    seed?: number;
}

@Injectable({providedIn: "root"})
export class SkillLabService {
    private http = inject(HttpClient);
    private ui$?: Observable<UiConfig>;

    /** Texts, defaults and timings from the service's config (cached; `reload` rereads). */
    ui(reload = false): Observable<UiConfig> {
        if (!this.ui$ || reload) {
            this.ui$ = this.http
                .get<UiConfig>(`${SKILL_LAB_API}/ui`)
                .pipe(shareReplay({bufferSize: 1, refCount: false}));
        }
        return this.ui$;
    }

    status(): Observable<LabStatus> {
        return this.http.get<LabStatus>(`${SKILL_LAB_API}/status`);
    }

    reloadConfig(): Observable<unknown> {
        return this.http.post(`${SKILL_LAB_API}/config/reload`, {});
    }

    skills(origin?: string): Observable<SkillSummary[]> {
        const params = origin
            ? new HttpParams().set("origin", origin)
            : undefined;
        return this.http.get<SkillSummary[]>(`${SKILL_LAB_API}/skills`, {
            params,
        });
    }

    skill(id: string): Observable<SkillDoc> {
        return this.http.get<SkillDoc>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}`,
        );
    }

    // ---- objects: saved scans and the live guided scan ------------------------------------------------
    objects(): Observable<ObjectScanSummary[]> {
        return this.http.get<ObjectScanSummary[]>(`${SKILL_LAB_API}/objects`);
    }

    /** a 3D model file (STL, OBJ, PLY, GLB, glTF, OFF) as a new object, measured by the Skill Lab */
    uploadMesh(body: {
        name: string;
        filename: string;
        data: string;
        units: string;
    }): Observable<ObjectScanSummary> {
        return this.http.post<ObjectScanSummary>(
            `${SKILL_LAB_API}/objects/mesh`,
            body,
        );
    }

    objectFile(id: string, path: string): Observable<Blob> {
        return this.http.get(
            `${SKILL_LAB_API}/objects/${encodeURIComponent(id)}/${path}`,
            {responseType: "blob"},
        );
    }

    scanState(): Observable<ScanState> {
        return this.http.get<ScanState>(`${SKILL_LAB_API}/objects/scan`);
    }

    startScan(name: string): Observable<ScanState> {
        return this.http.post<ScanState>(`${SKILL_LAB_API}/objects/scan`, {
            name,
        });
    }

    scanAction(name: string, value?: string): Observable<ScanState> {
        return this.http.post<ScanState>(
            `${SKILL_LAB_API}/objects/scan/action`,
            {name, value},
        );
    }

    stopScan(): Observable<unknown> {
        return this.http.delete(`${SKILL_LAB_API}/objects/scan`);
    }

    scanFrame(): Observable<Blob> {
        return this.http.get(`${SKILL_LAB_API}/objects/scan/frame.jpg`, {
            responseType: "blob",
        });
    }

    skillPhoto(id: string, name: string): Observable<Blob> {
        return this.http.get(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(
                id,
            )}/photos/${encodeURIComponent(name)}`,
            {responseType: "blob"},
        );
    }

    createSkill(req: NewSkillRequest): Observable<SkillSummary> {
        return this.http.post<SkillSummary>(`${SKILL_LAB_API}/skills`, req);
    }

    saveTeacher(
        id: string,
        program: TeacherProgram,
    ): Observable<{file: string}> {
        return this.http.put<{file: string}>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/teacher`,
            program,
        );
    }

    testTeacher(id: string, layouts?: number): Observable<Job> {
        const params = layouts
            ? new HttpParams().set("layouts", layouts)
            : undefined;
        return this.http.post<Job>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/test`,
            {},
            {params},
        );
    }

    /** The plan card's quick try in the twin, again (backend 20261122a on). */
    preview(id: string): Observable<Job> {
        return this.http.post<Job>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/preview`,
            {},
        );
    }

    askFix(id: string): Observable<unknown> {
        return this.http.post(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/fix`,
            {},
        );
    }

    estimate(id: string, template?: string): Observable<Estimate> {
        const params = template
            ? new HttpParams().set("template", template)
            : undefined;
        return this.http.get<Estimate>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/estimate`,
            {params},
        );
    }

    startTraining(
        id: string,
        template: string,
        force = false,
    ): Observable<Job> {
        return this.http.post<Job>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/train`,
            {
                template,
                force,
            },
        );
    }

    run(id: string, body: RunRequest): Observable<Job> {
        return this.http.post<Job>(
            `${SKILL_LAB_API}/skills/${encodeURIComponent(id)}/run`,
            body,
        );
    }

    runReport(runId: string): Observable<RunReport> {
        return this.http.get<RunReport>(
            `${SKILL_LAB_API}/runs/${encodeURIComponent(runId)}`,
        );
    }

    replayUrl(runId: string, layout: string): string {
        return `${SKILL_LAB_API}/runs/${encodeURIComponent(
            runId,
        )}/replay/${encodeURIComponent(layout)}`;
    }

    replay(url: string): Observable<Replay> {
        return this.http.get<Replay>(url);
    }

    jobs(limit = 50): Observable<Job[]> {
        return this.http.get<Job[]>(`${SKILL_LAB_API}/jobs`, {
            params: new HttpParams().set("limit", limit),
        });
    }

    job(id: string, logLines = 30): Observable<Job> {
        return this.http.get<Job>(
            `${SKILL_LAB_API}/jobs/${encodeURIComponent(id)}`,
            {
                params: new HttpParams().set("log", logLines),
            },
        );
    }

    jobAction(
        id: string,
        action: "cancel" | "pause" | "resume",
    ): Observable<Job> {
        return this.http.post<Job>(
            `${SKILL_LAB_API}/jobs/${encodeURIComponent(id)}/${action}`,
            {},
        );
    }

    benchmark(): Observable<Job> {
        return this.http.post<Job>(`${SKILL_LAB_API}/benchmark`, {});
    }

    docs(): Observable<DocPage[]> {
        return this.http.get<DocPage[]>(`${SKILL_LAB_API}/docs-pages`);
    }

    doc(id: string): Observable<DocPage> {
        return this.http.get<DocPage>(
            `${SKILL_LAB_API}/docs-pages/${encodeURIComponent(id)}`,
        );
    }

    results(): Observable<ResultsDoc> {
        return this.http.get<ResultsDoc>(`${SKILL_LAB_API}/results`);
    }

    videoUrl(name: string): string {
        return `${SKILL_LAB_API}/videos/${encodeURIComponent(name)}`;
    }
}

/** "about 2 h", "~45 min", "under a minute": the rounding the mockup uses. */
export function formatMinutes(min: number | null | undefined): string {
    if (min == null || !isFinite(min)) {
        return "–";
    }
    if (min < 1) {
        return "<1 min";
    }
    if (min < 90) {
        return `~${Math.round(min)} min`;
    }
    const h = min / 60;
    return `about ${h < 10 ? Math.round(h * 2) / 2 : Math.round(h)} h`;
}

export function formatSeconds(s: number | null | undefined): string {
    if (s == null || !isFinite(s)) {
        return "";
    }
    if (s < 60) {
        return `${Math.round(s)} s`;
    }
    return formatMinutes(s / 60);
}

export function percent(x: number | null | undefined, digits = 1): string {
    if (x == null || !isFinite(x)) {
        return "–";
    }
    return `${(x * 100).toFixed(digits)} %`;
}

/** Short "param value" text of a teacher step, for the program list. */
export function stepParams(step: Record<string, unknown>): string {
    return Object.entries(step)
        .filter(
            ([k, v]) =>
                k !== "block" && v !== null && v !== undefined && v !== "",
        )
        .map(
            ([k, v]) =>
                `${k.replace(/_/g, " ")} ${
                    typeof v === "object" ? JSON.stringify(v) : v
                }`,
        )
        .join(" · ");
}
