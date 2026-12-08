import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    input,
    signal,
} from "@angular/core";
import {forkJoin, of} from "rxjs";
import {catchError} from "rxjs/operators";
import {SkillLabService} from "../skill-lab.service";
import {SkillDoc} from "../skill-lab.types";

/** What Claude got about the object with a request: the measured size and the photos. */
@Component({
    selector: "app-skill-lab-object-photos",
    template: `
        @if (request().object_scan || request().photos?.length) {
            <div
                class="obj"
                data-test="BOX_RequestObject">
                <span class="label">{{ heading() }}</span>
                @if (request().object_scan; as s) {
                    <p>
                        <b>{{ s.name }}</b> · {{ s.summary }}
                    </p>
                }
                @if (urls().length) {
                    <ul>
                        @for (u of urls(); track u) {
                            <li><img
                                    [src]="u"
                                    alt="Photo of the object" /></li>
                        }
                    </ul>
                }
            </div>
        }
    `,
    styles: [
        `
            .obj {
                margin: 8px 0 14px;
                padding: 10px 12px;
                background-color: rgba(4, 25, 57, 0.65);
                border-left: 3px solid #4fb8ef;
            }
            .label {
                font-size: 14px;
                color: #c9d2de;
            }
            p {
                margin: 4px 0 8px;
                color: #dfe5ee;
            }
            ul {
                list-style: none;
                margin: 0;
                padding: 0;
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
            }
            img {
                width: 112px;
                height: 84px;
                object-fit: cover;
                display: block;
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ObjectPhotosComponent {
    private api = inject(SkillLabService);
    readonly skillId = input.required<string>();
    readonly request = input.required<SkillDoc["request"]>();
    readonly heading = input("The object, sent to Claude with the request");
    readonly urls = signal<string[]>([]);

    constructor() {
        effect((onCleanup) => {
            const id = this.skillId();
            const req = this.request();
            const scan = req.object_scan;
            const loads = [
                ...(req.photos ?? []).map((n) => this.api.skillPhoto(id, n)),
                ...(scan?.photos ?? [])
                    .slice(0, 2)
                    .map((p) => this.api.objectFile(scan!.id, p)),
            ].map((o) => o.pipe(catchError(() => of(null))));
            let made: string[] = [];
            const sub = (loads.length ? forkJoin(loads) : of([])).subscribe(
                (blobs) => {
                    made = blobs
                        .filter((b): b is Blob => !!b)
                        .map((b) => URL.createObjectURL(b));
                    this.urls.set(made);
                },
            );
            onCleanup(() => {
                sub.unsubscribe();
                made.forEach((u) => URL.revokeObjectURL(u));
            });
        });
    }
}
