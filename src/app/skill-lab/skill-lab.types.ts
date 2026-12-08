/**
 * Shapes of the Skill Lab service's JSON (pib-backend skill_lab/, reached at /api/skill-lab/).
 * Labels and texts come from the service's config/ui.yaml through GET /ui, so this tab changes
 * without a rebuild when the config does.
 */

export type Tone = "neutral" | "busy" | "good" | "bad" | "warn";

export interface LabelTone {
    label: string;
    tone: Tone;
}

export interface TabDef {
    id: string;
    label: string;
}

export interface HowMadeStep {
    title: string;
    tag: string;
    by: "claude" | "fixed";
    text: string;
}

export interface CatalogueItem {
    id: string;
    label: string;
    description?: string;
    ready: boolean;
}

export interface CatalogueGroup {
    id: string;
    label: string;
    items: CatalogueItem[];
}

export interface VersionDef {
    id: string;
    label: string;
    variants?: string[];
    servo_mode?: string;
    default?: boolean;
    supported?: boolean;
}

export interface TrainTemplateDef {
    id: string;
    label: string;
    description: string;
    observation?: string;
}

export interface ViewerLights {
    hemisphere?: number;
    key_intensity?: number;
    key_position?: [number, number, number];
    fill_intensity?: number;
    fill_position?: [number, number, number];
    rim_intensity?: number;
    rim_position?: [number, number, number];
    target?: [number, number, number];
    shadow_radius_m?: number;
}

export interface ViewerConfig {
    /** Under the replay when it carries the camera's estimate pins. */
    pin_legend?: string;
    camera_position: [number, number, number];
    camera_target: [number, number, number];
    background: string;
    table_color: string;
    floor_color: string;
    table_bodies: string[];
    inset_width: number;
    playback_speeds: number[];
    /** Look of the twin (all optional; defaults match the Movement tab's 3D view). */
    exposure?: number;
    environment_intensity?: number;
    shadows?: boolean;
    shadow_map_size?: number;
    lights?: ViewerLights;
    grid?: {
        size?: number;
        divisions?: number;
        color_center?: string;
        color_grid?: string;
    } | null;
    /** Colours by shape name, e.g. the robot's stand. */
    shape_colors?: Record<string, string>;
}

export interface UiConfig {
    title: string;
    subtitle: string;
    /** the Skill Lab guide (Confluence); a header button opens it */
    documentation?: {label: string; url: string; hint?: string};
    tabs: TabDef[];
    progress_steps: TabDef[];
    statuses: Record<string, LabelTone>;
    studio: {
        heading: string;
        ask_label: string;
        ask_example: string;
        objects_label: string;
        objects_example: string;
        version_label: string;
        version_sources: Record<string, string>;
        version_detecting: string;
        version_unsupported: string;
        object_heading: string;
        object_hint: string;
        scan_button: string;
        photos_button: string;
        saved_scans_label: string;
        saved_scans_none: string;
        pib_objects_label?: string;
        your_objects_label?: string;
        mesh_button?: string;
        mesh_busy?: string;
        mesh_units_label?: string;
        mesh_units_auto?: string;
        photos_note: string;
        remove_label: string;
        scan: {
            heading: string;
            intro: string;
            simulated_badge: string;
            camera_badge: string;
            capture_button: string;
            undo_button: string;
            finish_button: string;
            skip_button: string;
            restart_button: string;
            use_button: string;
            back_button: string;
            steps: Record<string, string>;
        };
        success_label: string;
        success_example: string;
        plan_button: string;
        plan_hint: string;
        test_button: string;
        start_training_button: string;
        how_made: HowMadeStep[];
    };
    library: {
        heading: string;
        run_twin_button: string;
        run_twin_again_button: string;
        run_robot_button: string;
        run_robot_dry_hint: string;
        twin_badge: string;
        robot_heading: string;
        robot_dry_badge: string;
        robot_text: string;
        robot_lines: string[];
        laptop_only_note: string;
    };
    queue: {
        heading_waiting: string;
        rules_heading: string;
        rules: string[];
        pipeline: TabDef[];
        job_status: Record<string, string>;
    };
    viewer: ViewerConfig;
    polling: {jobs_ms: number; status_ms: number};
    versions: VersionDef[];
    train_templates: TrainTemplateDef[];
    default_template: string;
    catalogue: {groups: CatalogueGroup[]; scenes: unknown};
    robot_model_url: string;
    test_layouts: number;
    fix_rounds_max: number;
    photos_max: number;
    object_scan_source: string;
}

/** A saved object scan (GET /objects). */
export interface ObjectScanSummary {
    id: string;
    name: string;
    created_at?: string;
    shape?: string;
    summary: string;
    size_mm: Record<string, number>;
    colour_rgb?: number[] | null;
    photos: string[];
    glb?: string | null;
    source?: string | null;
    /** "pib": one of pib's own trained objects (id pib:...); "scan": a camera scan or an uploaded 3D model */
    kind?: "pib" | "scan";
    /** this repeats an object listed before it (same shape and size): the list shows it once */
    duplicate_of?: string | null;
    trained?: string | null;
    ships_with_pib?: boolean;
    /** what the card shows beside the object: a scan's first photo, or a drawn picture (pib's objects, models) */
    picture?: string | null;
    mass_g?: number | null;
}

/** The live guided scan (GET /objects/scan). */
export interface ScanState {
    step: string;
    steps: string[];
    message: string;
    warning: string;
    name: string;
    views: number;
    views_needed: number;
    noise_spot: number;
    noise_spots: string[];
    plane: {height_m: number; tilt_deg: number; inliers: number} | null;
    live: {
        height: number;
        length: number;
        width: number;
        diameter: number;
        shape: string;
    } | null;
    result: {shape: string; folder: string; [k: string]: unknown} | null;
    scan_id: string | null;
    source: string;
    running: boolean;
    error: string | null;
    warnings: string[];
}

export interface LabStatus {
    claude: {ready: boolean; mode: string; model: string};
    machine: {
        cores: number;
        arch: string;
        cpu: string;
        virtual_machine: boolean;
        label: string;
    };
    runner: {dry_run_default: boolean};
    robot: {
        variant: string;
        variant_source: string;
        version: string;
        version_label: string;
        version_supported: boolean;
        motion_allowed: boolean;
        dry_run_only: boolean;
    };
    benchmark: {measured_at: string; cores: number} | null;
    assets: {model: boolean; networks: boolean};
    busy: {interactive: boolean; training: boolean};
}

export interface PlanPhase {
    name: string;
    teacher_does: string;
    privileged?: string;
    check?: string;
}

export interface Plan {
    name: string;
    feasible: string;
    feasibility_note: string;
    scene: string | null;
    objects?: string;
    version?: string;
    reuses?: string[];
    phases: PlanPhase[];
    network_sees: string[];
    randomize: string[];
    success_test: string;
    estimates_h?: Record<string, number>;
    risks: string[];
    needs_new_blocks: string[];
}

export interface TeacherStep {
    block: string;
    [param: string]: unknown;
}

export interface TeacherProgram {
    skill: string;
    scene: string;
    arm?: string;
    target?: {object?: string; place?: string};
    steps: TeacherStep[];
    success: {test: string; [key: string]: unknown};
    needs_new_blocks?: string[];
}

export interface CheckIssue {
    step: number | null;
    kind: string;
    message: string;
    block: string | null;
}

export interface CheckResult {
    ok: boolean;
    issues: CheckIssue[];
    needs_developer: string[];
    summary: string;
}

export interface StepResult {
    step: number;
    block: string;
    ok: boolean;
    reason: string;
    t0: number;
    t1: number;
    info?: Record<string, unknown>;
}

export interface LayoutResult {
    seed: number;
    passed: boolean;
    reason: string;
    replay?: string;
    steps?: StepResult[];
    failed_step?: number | null;
    others_moved_cm?: Record<string, number>;
    detail?: Record<string, unknown>;
    sim_seconds?: number;
}

export interface RunReport {
    run_id: string;
    skill_id: string;
    kind: string;
    teacher?: string;
    created_at: string;
    layouts: LayoutResult[];
    passed: number;
    total: number;
    ok?: boolean;
    fix_round?: number;
}

export interface FixRound {
    round: number;
    at: string;
    diagnosis: string;
    changes: {step: number; param: string; value: unknown; why: string}[];
    give_up: boolean;
    refused?: unknown[];
    teacher_file?: string;
    result?: string;
    passed?: boolean;
}

export interface Estimate {
    teacher_test_min: number;
    data_min: number;
    training_min: number;
    tests_min: number;
    total_min: number;
    layouts: number;
    test_layouts: number;
    workers: number;
    basis: string;
    /** Training in steps: the total if the first quick test passes. */
    early_total_min?: number;
    steps?: number[];
    /** Correction rounds: their minutes (already counted in data, training and tests). */
    corrections_min?: number;
    correction_rounds?: number;
    /** Epoch budget (8 Dec 2026): the epochs, how the minutes were worked out, and whether a minutes cap ends it. */
    training_epochs?: number | null;
    training_basis?: string;
    training_quality?: string;
    training_capped?: boolean;
    /** When the whole job would end if it started now (ISO 8601). */
    end_at?: string;
}

export interface ResultLine {
    label: string;
    value: string;
    note?: string;
}

export interface SkillSummary {
    id: string;
    name: string;
    status: string;
    origin: "studio" | "built-in";
    created_at: string;
    updated_at: string;
    scene?: string | null;
    available?: "ready" | "laptop_only" | string;
    note?: string;
    results?: SkillResults;
    description?: string;
    results_display?: ResultLine[] | null;
    /** Whether "Run on pib" is offered (the service decides from the library and the network's inputs). */
    robot_offer?: RobotOffer;
    library?: {
        twin?: Record<string, unknown>;
        robot?: {offered: boolean};
        video?: string;
        trained?: string;
    };
}

export interface RobotOffer {
    offered: boolean;
    reason: string;
}

/** The service's answer, or the library flag where an older service sends none. */
export function robotOffer(s: SkillSummary): RobotOffer {
    return (
        s.robot_offer ?? {
            offered: s.library?.robot?.offered !== false,
            reason: "",
        }
    );
}

export interface SkillResults {
    teacher_test?: {passed: number; total: number; run_id: string};
    tests?: {
        layouts: number;
        passed: number;
        rate: number;
        ci95: [number, number];
        policy: string;
    };
    training?: {params: number; epochs: number; val_loss: number};
    data?: {layouts: number; new: number; usable_new: number};
    last_twin_run?: {run_id: string; passed: boolean; seed: number};
}

/** The table a skill works on (GET /skills/{id} scene_info): a built-in scene or one Claude described. */
export interface SceneObject {
    label: string;
    kind: string;
    size_cm?: number[];
    start?: string;
    start_on?: string;
    fixed?: boolean;
    grasps?: string[];
    colour?: string;
}

export interface ScenePlace {
    label: string;
    kind: string;
    object?: string;
    xy?: number[];
}

export interface SceneInfo {
    id: string;
    label: string;
    description?: string;
    objects: Record<string, SceneObject>;
    places: Record<string, ScenePlace>;
    generated: boolean;
    warnings: string[];
    training: boolean;
}

export interface SkillDoc extends SkillSummary {
    request: {
        ask: string;
        objects?: string;
        photos?: string[];
        object_scan?: ObjectScanSummary;
        version?: string;
        version_label?: string;
        variant?: string;
        variant_source?: string;
        success?: string;
        template?: string;
    };
    files: Record<string, string>;
    history: {at: string; status: string; note?: string}[];
    claude?: Record<
        string,
        {
            model: string;
            input_tokens?: number;
            output_tokens?: number;
            seconds?: number;
        }
    >;
    plan?: Plan | null;
    scene_info?: SceneInfo | null;
    scene_generated?: {id: string; warnings: string[]} | null;
    teacher?: TeacherProgram | null;
    check?: CheckResult | null;
    train?: Record<string, unknown> | null;
    policy?: {
        file: string;
        params?: number;
        call_seconds?: number;
        observation?: string;
    } | null;
    teacher_test?: RunReport | null;
    /** The plan card's quick try in the twin (backend 20261122a on). */
    preview?: SkillPreview | null;
    /** The quick try's job while it is queued or running. */
    preview_job?: {id: string; status: string; progress?: JobProgress} | null;
    estimate?: Estimate | null;
    fix_rounds?: FixRound[];
    version?: string;
}

export interface JobThermal {
    temp_c?: number | null;
    max_c?: number | null;
    throttled?: boolean;
    flags?: string | null;
    hint?: string | null;
}

export interface JobProgress {
    stage?: string;
    stage_label?: string;
    stage_fraction?: number;
    fraction?: number;
    elapsed_s?: number;
    stage_eta_s?: number;
    eta_s?: number;
    message?: string;
    updated_at?: string;
    /** pib first: why the job waits at its next layout or batch (pib is busy), or null. */
    paused?: string | null;
    paused_since?: string | null;
    /** The Pi's CPU temperature and throttling during the job. */
    thermal?: JobThermal;
}

export interface Job {
    id: string;
    kind: string;
    lane: "interactive" | "training";
    title: string;
    skill_id: string | null;
    status:
        | "queued"
        | "running"
        | "paused"
        | "done"
        | "failed"
        | "cancelled"
        | "interrupted";
    created_at: string;
    started_at?: string;
    finished_at?: string;
    error?: string | null;
    spec: Record<string, unknown>;
    progress: JobProgress;
    result: Record<string, unknown> | null;
    log?: string[];
}

export interface DocPage {
    id: string;
    title?: string;
    markdown?: string;
}

export interface ResultsDoc {
    skills: (SkillSummary & {video?: string | null})[];
    videos: string[];
}

/** One replay file: every body's world pose per frame (MuJoCo, z up), base64 float32 [frames][bodies][7]. */
export interface ReplayShape {
    name: string;
    body: string | null;
    shape: "box" | "cylinder" | "plane" | "sphere" | "capsule";
    size: number[];
    pos: number[];
    quat: number[];
    color: string;
    movable: boolean;
    /** drawn edge radius in metres (the foam dice' filleted edges); look only */
    round?: number;
}

export interface Replay {
    version: number;
    fps: number;
    frames: number;
    duration: number;
    bodies: string[];
    poses: string;
    shapes: ReplayShape[];
    events: {t: number; label: string}[];
    steps: StepResult[];
    meta: Record<string, unknown>;
    head_camera?: {poses: string; fovy: number; aspect: number};
    /** Both arms' joint angles per frame (radians, frames x joints), replays from 22 Nov on. */
    joints?: {names: string[]; arms: string[]; q: string; unit: string};
    /** The hands' grasp sites per frame (world metres, frames x sites x 3), replays from 22 Nov on. */
    sites?: {names: string[]; pos: string};
}

/** What a replay's meta says the program works on (described scenes, replays from 22 Nov on). */
export interface ReplayTarget {
    object: string;
    place?: string | null;
    place_kind?: string | null;
    place_xy?: [number, number] | null;
    place_object?: string | null;
}

/** The plan card's quick try (GET /skills/{id} "preview"). */
export interface SkillPreview {
    run_id: string;
    seed?: number;
    scene?: string;
    scene_only?: boolean;
    passed?: boolean | null;
    reason?: string;
    wall_s?: number;
    duration_s?: number;
    created_at?: string;
}

export const BUSY_STATUSES = new Set([
    "requested",
    "planning",
    "building_teacher",
    "generating_data",
    "training",
    "testing",
]);
