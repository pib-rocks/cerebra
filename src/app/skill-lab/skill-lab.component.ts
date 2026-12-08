import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    inject,
} from "@angular/core";
import {RouterLink, RouterLinkActive, RouterOutlet} from "@angular/router";
import {SkillLabStore} from "./skill-lab.store";

interface Chip {
    text: string;
    tone: "good" | "warn" | "bad" | "busy";
    link?: string;
}

/** The Skill Lab tab: header with the status chips, the section tabs and the outlet. */
@Component({
    selector: "app-skill-lab",
    templateUrl: "./skill-lab.component.html",
    styleUrls: ["./skill-lab.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [RouterLink, RouterLinkActive, RouterOutlet],
})
export class SkillLabComponent implements OnInit, OnDestroy {
    readonly store = inject(SkillLabStore);
    readonly ui = this.store.ui;

    readonly tabs = computed(
        () =>
            this.ui()?.tabs ?? [
                {id: "studio", label: "Studio"},
                {id: "queue", label: "Queue"},
                {id: "library", label: "Library"},
            ],
    );

    readonly chips = computed<Chip[]>(() => {
        const s = this.store.status();
        if (!s) {
            return [];
        }
        const claude: Chip = s.claude.ready
            ? {
                  text: s.claude.mode.startsWith("mock")
                      ? "Claude · mock answers, no key used"
                      : `Claude · key ready (${s.claude.mode})`,
                  tone: s.claude.mode.startsWith("mock") ? "warn" : "good",
              }
            : {
                  text: "Claude · no key: add or unlock it in System › Keys",
                  tone: "bad",
                  link: "/system/keys",
              };
        const busy = s.busy.training
            ? "training running"
            : s.busy.interactive
            ? "twin busy"
            : "idle";
        const machine: Chip = {
            text: `This machine · ${s.machine.label}, ${s.machine.cores} cores · ${busy}`,
            tone: s.busy.training || s.busy.interactive ? "busy" : "good",
        };
        const robot: Chip = s.robot.dry_run_only
            ? {
                  text: "Robot · no motors here, twin and dry runs only",
                  tone: "warn",
              }
            : {text: `Robot · ${s.robot.variant}`, tone: "good"};
        const out = [claude, machine, robot];
        if (!s.assets.model) {
            out.push({
                text: "Twin model missing: install the Skill Lab data",
                tone: "bad",
            });
        }
        return out;
    });

    ngOnInit(): void {
        this.store.attach();
    }

    ngOnDestroy(): void {
        this.store.detach();
    }
}
