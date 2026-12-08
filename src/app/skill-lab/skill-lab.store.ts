import {Injectable, computed, inject, signal} from "@angular/core";
import {HttpErrorResponse} from "@angular/common/http";
import {SkillLabService} from "./skill-lab.service";
import {LabStatus, LabelTone, UiConfig} from "./skill-lab.types";

export interface StudioDraft {
    ask: string;
    objects: string;
    success: string;
    photos: string[];
    scanId: string | null;
}

/** Shared state of the tab: the UI config and the service status, polled while the tab is open. */
@Injectable({providedIn: "root"})
export class SkillLabStore {
    private api = inject(SkillLabService);
    readonly ui = signal<UiConfig | null>(null);
    readonly status = signal<LabStatus | null>(null);
    readonly offline = signal<string | null>(null);
    /** The Studio's unsent request: kept while the person scans the object. */
    readonly draft = signal<StudioDraft | null>(null);
    private timer: ReturnType<typeof setInterval> | null = null;
    private users = 0;

    readonly dryRunOnly = computed(
        () => this.status()?.robot.dry_run_only ?? true,
    );

    /** Called by the tab shell; the last one to leave stops the polling. */
    attach(): void {
        this.users++;
        if (this.users > 1) {
            return;
        }
        this.loadUi();
        this.refreshStatus();
        this.timer = setInterval(() => this.refreshStatus(), 10000);
    }

    detach(): void {
        this.users = Math.max(0, this.users - 1);
        if (this.users === 0 && this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    loadUi(reload = false): void {
        this.api.ui(reload).subscribe({
            next: (ui) => {
                this.ui.set(ui);
                this.offline.set(null);
                if (this.timer && ui.polling?.status_ms) {
                    clearInterval(this.timer);
                    this.timer = setInterval(
                        () => this.refreshStatus(),
                        ui.polling.status_ms,
                    );
                }
            },
            error: (err: HttpErrorResponse) =>
                this.offline.set(describeError(err)),
        });
    }

    refreshStatus(): void {
        this.api.status().subscribe({
            next: (s) => {
                this.status.set(s);
                this.offline.set(null);
                if (!this.ui()) {
                    this.loadUi(true);
                }
            },
            error: (err: HttpErrorResponse) =>
                this.offline.set(describeError(err)),
        });
    }

    statusLabel(status: string | undefined): LabelTone {
        const st = status ? this.ui()?.statuses?.[status] : undefined;
        return st ?? {label: status ?? "", tone: "neutral"};
    }

    pollMs(kind: "jobs" | "status"): number {
        const p = this.ui()?.polling;
        return (
            (kind === "jobs" ? p?.jobs_ms : p?.status_ms) ??
            (kind === "jobs" ? 1500 : 10000)
        );
    }
}

export function describeError(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
        if (err.status === 0 || err.status === 502 || err.status === 504) {
            return "The Skill Lab service is not reachable (container skill-lab).";
        }
        const detail =
            (err.error && (err.error.detail || err.error.message)) ||
            err.message;
        return typeof detail === "string" ? detail : JSON.stringify(detail);
    }
    return String(err);
}
