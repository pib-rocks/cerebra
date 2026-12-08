import {
    ChangeDetectionStrategy,
    Component,
    OnInit,
    inject,
    signal,
} from "@angular/core";
import {ActivatedRoute, Router} from "@angular/router";
import {MarkdownComponent} from "ngx-markdown";
import {SkillLabService} from "../skill-lab.service";
import {describeError} from "../skill-lab.store";
import {DocPage} from "../skill-lab.types";

/** Docs: the Markdown pages in the service's config/docs (how a skill is made, blocks, files, safety). */
@Component({
    selector: "app-skill-lab-docs",
    templateUrl: "./docs.component.html",
    styleUrls: ["./docs.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MarkdownComponent],
})
export class DocsComponent implements OnInit {
    private api = inject(SkillLabService);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    readonly pages = signal<DocPage[]>([]);
    readonly current = signal<DocPage | null>(null);
    readonly error = signal<string | null>(null);

    ngOnInit(): void {
        this.api.docs().subscribe({
            next: (pages) => {
                this.pages.set(pages);
                const want =
                    this.route.snapshot.queryParamMap.get("page") ??
                    pages[0]?.id;
                if (want) {
                    this.open(want, false);
                }
            },
            error: (err) => this.error.set(describeError(err)),
        });
    }

    open(id: string, navigate = true): void {
        this.api.doc(id).subscribe({
            next: (page) => {
                this.current.set(page);
                if (navigate) {
                    this.router.navigate([], {
                        queryParams: {page: id},
                        replaceUrl: true,
                    });
                }
            },
            error: (err) => this.error.set(describeError(err)),
        });
    }
}
