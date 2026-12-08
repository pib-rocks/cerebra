import {
    ChangeDetectionStrategy,
    Component,
    OnInit,
    inject,
    signal,
} from "@angular/core";
import {DecimalPipe} from "@angular/common";
import {RouterLink} from "@angular/router";
import {SkillLabService, percent} from "../skill-lab.service";
import {SkillLabStore, describeError} from "../skill-lab.store";
import {ResultsDoc, SkillSummary} from "../skill-lab.types";

/** Results + videos: every skill's numbers (teacher test, tests on new layouts, network) and the videos. */
@Component({
    selector: "app-skill-lab-results",
    templateUrl: "./results.component.html",
    styleUrls: ["./results.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, DecimalPipe],
})
export class ResultsComponent implements OnInit {
    private api = inject(SkillLabService);
    readonly store = inject(SkillLabStore);
    readonly data = signal<ResultsDoc | null>(null);
    readonly error = signal<string | null>(null);
    readonly percent = percent;

    ngOnInit(): void {
        this.api.results().subscribe({
            next: (d) => this.data.set(d),
            error: (err) => this.error.set(describeError(err)),
        });
    }

    videoUrl(name: string): string {
        return this.api.videoUrl(name);
    }

    teacher(s: SkillSummary): string {
        const t = s.results?.teacher_test;
        return t ? `${t.passed} of ${t.total}` : "–";
    }

    tests(s: SkillSummary): string {
        const disp = s.results_display?.[0];
        if (disp) {
            return disp.value;
        }
        const t = s.results?.tests;
        return t ? `${t.passed} of ${t.layouts} (${percent(t.rate)})` : "–";
    }

    interval(s: SkillSummary): string {
        const disp = s.results_display?.[0];
        if (disp?.note) {
            return disp.note;
        }
        const t = s.results?.tests;
        return t
            ? `95 % interval ${percent(t.ci95[0])}–${percent(t.ci95[1])}`
            : "";
    }
}
