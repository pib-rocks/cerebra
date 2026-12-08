import {
    AfterViewInit,
    Component,
    ElementRef,
    EventEmitter,
    Input,
    OnChanges,
    OnDestroy,
    OnInit,
    Output,
    SimpleChanges,
    ViewChild,
    ChangeDetectionStrategy,
    inject,
} from "@angular/core";
import {HttpClient} from "@angular/common/http";
import * as Blockly from "blockly";
import {toolbox} from "../../blockly";
import {ITheme} from "blockly/core/theme";
import {pythonGenerator} from "../../../../pib-blockly/program-generators/custom-generators";
import {customBlockDefinition} from "../../../../pib-blockly/program-blocks/custom-blocks";
import {Abstract} from "blockly/core/events/events_abstract";
import {GuardsCheckStart, Router} from "@angular/router";
import {Subscription} from "rxjs";
import {PoseService} from "src/app/shared/services/pose.service";
import {Pose} from "src/app/shared/types/pose";
import {SKILL_LAB_API} from "src/app/skill-lab/skill-lab.service";
import {SkillSummary} from "src/app/skill-lab/skill-lab.types";
import {NO_SKILLS} from "../../../../pib-blockly/program-blocks/learned-skill-blocks";

const LEARNED_SKILL_BLOCKS = ["run_learned_skill", "learned_skill_succeeds"];

@Component({
    selector: "app-program-workspace",
    templateUrl: "./program-workspace.component.html",
    styleUrls: ["./program-workspace.component.scss"],
    changeDetection: ChangeDetectionStrategy.Eager,
})
export class ProgramWorkspaceComponent
    implements OnInit, AfterViewInit, OnDestroy, OnChanges
{
    routerEventSubscription!: Subscription;
    poseSubscription?: Subscription;
    skillSubscription?: Subscription;
    /** Optional: the Skill Lab's skill list for the "Learned skills" blocks (absent in some tests). */
    private http = inject(HttpClient, {optional: true});
    observer!: ResizeObserver;
    @ViewChild("blocklyDiv") blocklyDiv!: ElementRef<HTMLDivElement>;

    workspace!: Blockly.WorkspaceSvg;
    toolbox: string = toolbox;

    @Input() codeVisual: string = "{}";

    @Output() codePythonChange = new EventEmitter<string>();
    @Output() codeVisualChange = new EventEmitter<string>();
    @Output() trashcanFlyoutChange = new EventEmitter<number>();

    supportedEvents = new Set([
        Blockly.Events.BLOCK_CHANGE,
        Blockly.Events.BLOCK_CREATE,
        Blockly.Events.BLOCK_DELETE,
        Blockly.Events.BLOCK_MOVE,
    ]);

    readonly customTheme: ITheme = Blockly.Theme.defineTheme("customTheme", {
        base: Blockly.Themes.Classic,
        name: "transparentBackground",
        componentStyles: {
            workspaceBackgroundColour: "transparent",
            toolboxBackgroundColour: "#ffffff12",
            flyoutBackgroundColour: "#314969",
        },
    });

    constructor(
        private router: Router,
        private poseService: PoseService,
    ) {}

    get workspaceContent(): string {
        return JSON.stringify(
            Blockly.serialization.workspaces.save(this.workspace),
        );
    }

    set workspaceContent(content: string | undefined) {
        Blockly.serialization.workspaces.load(
            JSON.parse(content ?? "{}"),
            this.workspace,
        );
    }

    get codePython(): string {
        return pythonGenerator.workspaceToCode(this.workspace);
    }

    ngOnChanges(changes: SimpleChanges): void {
        if ("codeVisual" in changes && !changes["codeVisual"].isFirstChange()) {
            const codeVisual = changes["codeVisual"].currentValue;
            this.workspaceContent = codeVisual;
            this.codePythonChange.emit(this.codePython);
        }
    }

    ngOnInit() {
        this.routerEventSubscription = this.router.events.subscribe((event) => {
            if (event instanceof GuardsCheckStart) {
                this.codeVisualChange.emit(this.workspaceContent);
                Blockly.hideChaff();
            }
        });

        customBlockDefinition();

        this.poseSubscription = this.poseService
            .getPosesObservable()
            .subscribe((poses) => {
                if (poses.length > 0) {
                    this.updatePoseBlockDropdown(poses);
                } else {
                    this.updatePoseBlockDropdown([
                        new Pose("no pose available", "NO POSE"),
                    ]);
                }
            });

        this.loadLearnedSkills();

        this.workspace = Blockly.inject("blocklyDiv", {
            toolbox: this.toolbox,
            theme: this.customTheme,
        });

        this.observer = new ResizeObserver(() => {
            this.resizeBlockly();
        });

        const trashWorkspace = this.workspace.trashcan?.flyout?.getWorkspace();
        trashWorkspace!.addChangeListener(this.flyoutChangeCallback);
        this.workspace.addChangeListener(this.flyoutChangeCallback);

        const blocklyMainBackground: SVGRectElement | null =
            document.querySelector(".blocklyMainBackground");
        if (blocklyMainBackground) {
            blocklyMainBackground.style.stroke = "none";
        }

        this.workspace.addChangeListener((event: Abstract) => {
            if (this.workspace.isDragging()) return;
            if (!this.supportedEvents.has(event.type)) return;
            this.codePythonChange.emit(this.codePython);
            this.codeVisualChange.emit(this.workspaceContent);
        });

        this.workspace.registerButtonCallback("CREATE_VARIABLE_ARRAY", () => {
            Blockly.Variables.createVariableButtonHandler(
                this.workspace,
                undefined,
                "Array",
            );
        });

        const variableCallback =
            this.workspace.getToolboxCategoryCallback("VARIABLE_DYNAMIC");
        this.workspace.removeToolboxCategoryCallback("VARIABLE_DYNAMIC");
        this.workspace.registerToolboxCategoryCallback(
            "VARIABLE_DYNAMIC",
            (workspaceSvg) => {
                const items = variableCallback?.(workspaceSvg) as HTMLElement[];
                const stringButton = items[0];
                const listButton = stringButton.cloneNode(true) as HTMLElement;
                listButton.setAttribute("text", "Create list variable...");
                listButton.setAttribute("callbackKey", "CREATE_VARIABLE_ARRAY");
                return [listButton, ...items];
            },
        );
    }

    ngAfterViewInit() {
        this.observer.observe(this.blocklyDiv.nativeElement);
        this.workspaceContent = this.codeVisual;
        this.codePythonChange.emit(this.codePython);
    }

    ngOnDestroy(): void {
        this.observer.unobserve(this.blocklyDiv.nativeElement);
        Blockly.registry.unregister("theme", "customtheme");
        this.routerEventSubscription.unsubscribe();
        this.poseSubscription?.unsubscribe();
        this.skillSubscription?.unsubscribe();
    }

    /** The finished skills of the Skill Lab for the "Learned skills" dropdowns (like the poses). */
    loadLearnedSkills(): void {
        if (!this.http) {
            return;
        }
        this.skillSubscription = this.http
            .get<SkillSummary[]>(`${SKILL_LAB_API}/skills`)
            .subscribe({
                next: (skills) =>
                    this.updateLearnedSkillDropdown(
                        skills
                            .filter(
                                (s) =>
                                    s.status === "done" &&
                                    (s.available ?? "ready") === "ready",
                            )
                            .map((s) => [s.name, s.id] as [string, string]),
                    ),
                error: () =>
                    this.updateLearnedSkillDropdown(
                        [],
                        "Skill Lab not reachable",
                    ),
            });
    }

    updateLearnedSkillDropdown(
        options: [string, string][],
        emptyLabel = "no trained skill yet",
    ): void {
        const list: [string, string][] = options.length
            ? options
            : [[emptyLabel, NO_SKILLS]];
        (
            Blockly.Blocks["run_learned_skill"] as {
                getSkills?: () => [string, string][];
            }
        ).getSkills = () => list;
        if (!this.workspace) {
            return;
        }
        for (const type of LEARNED_SKILL_BLOCKS) {
            for (const block of this.workspace.getBlocksByType(type, false)) {
                const field = block.getField(
                    "SKILL",
                ) as Blockly.FieldDropdown | null;
                if (!field) {
                    continue;
                }
                const current = field.getValue();
                field.getOptions(false);
                if (!current || current === "LOADING") {
                    field.setValue(list[0][1]);
                }
            }
        }
    }

    resizeBlockly() {
        Blockly.svgResize(this.workspace);
    }

    flyoutChangeCallback = () => {
        const contentOpen = this.workspace.trashcan?.contentsIsOpen();
        const flyoutWidth = contentOpen
            ? this.workspace.trashcan?.flyout?.getWidth() ?? 0
            : 0;
        this.trashcanFlyoutChange.emit(flyoutWidth);
    };

    updatePoseBlockDropdown(poses: Pose[]): void {
        const poseOptions = poses.map((pose) => [pose.name, pose.poseId]);
        const fallbackValue = poseOptions[0]?.[1];
        Blockly.Blocks["move_to_pose"].getPoses = () => poseOptions;
        if (!this.workspace) {
            return;
        }
        const refreshPoseField = (field: Blockly.FieldDropdown | null) => {
            if (!field) {
                return;
            }
            const currentValue = field.getValue();
            field.getOptions(false);
            if (currentValue && currentValue !== "LOADING") {
                field.setValue(currentValue);
            } else if (fallbackValue) {
                field.setValue(fallbackValue);
            }
        };
        for (const block of this.workspace.getBlocksByType(
            "move_to_pose",
            false,
        )) {
            refreshPoseField(
                block.getField("POSE") as Blockly.FieldDropdown | null,
            );
        }
        for (const block of this.workspace.getBlocksByType(
            "play_pose_sequence",
            false,
        )) {
            let rowIndex = 0;
            while (block.getInput(`STEP_${rowIndex}`)) {
                refreshPoseField(
                    block.getField(
                        `POSE_${rowIndex}`,
                    ) as Blockly.FieldDropdown | null,
                );
                rowIndex++;
            }
        }
    }
}
