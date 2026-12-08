import {formatMinutes, stepParams} from "./skill-lab.service";
import {
    epochsText,
    jobEtaText,
    planFailedText,
    previewText,
    sceneObjects,
    scenePlaces,
    skillProblem,
    stageOf,
    trainingOpen,
} from "./skill-detail/skill-detail.component";
import {decodeFloats, zUpToYUp} from "./replay-viewer/replay-scene";
import {
    bodyBox,
    derivative,
    jointLabel,
    jointSeries,
    movingJoints,
    replayTarget,
} from "./replay-viewer/replay-data";
import {niceTicks} from "./replay-viewer/joint-graphs.component";
import {parseGlb} from "./replay-viewer/glb";
import {detectedVersion, requestFromLink} from "./studio/studio.component";
import {coolingHint, pibBusy} from "./queue/queue.component";
import {scanProgress} from "./object-scan/object-scan.component";
import {
    Job,
    LabStatus,
    robotOffer,
    ScanState,
    SceneInfo,
    SkillDoc,
    SkillSummary,
    UiConfig,
} from "./skill-lab.types";
import * as THREE from "three";

function doc(status: string, extra: Partial<SkillDoc> = {}): SkillDoc {
    return {
        id: "s",
        name: "S",
        status,
        origin: "studio",
        created_at: "",
        updated_at: "",
        request: {ask: "x"},
        files: {},
        history: [],
        ...extra,
    } as SkillDoc;
}

/** A one-triangle GLB: POSITION only, one red material. */
function tinyGlb(): ArrayBuffer {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const json = {
        asset: {version: "2.0"},
        scene: 0,
        scenes: [{nodes: [0]}],
        nodes: [{mesh: 0, translation: [0, 0, 0.5]}],
        meshes: [{primitives: [{attributes: {POSITION: 0}, material: 0}]}],
        materials: [{pbrMetallicRoughness: {baseColorFactor: [1, 0, 0, 1]}}],
        accessors: [
            {bufferView: 0, componentType: 5126, count: 3, type: "VEC3"},
        ],
        bufferViews: [{buffer: 0, byteOffset: 0, byteLength: pos.byteLength}],
        buffers: [{byteLength: pos.byteLength}],
    };
    let text = JSON.stringify(json);
    while (text.length % 4) {
        text += " ";
    }
    const jsonBytes = new TextEncoder().encode(text);
    const total = 12 + 8 + jsonBytes.length + 8 + pos.byteLength;
    const buf = new ArrayBuffer(total);
    const dv = new DataView(buf);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonBytes.length, true);
    dv.setUint32(16, 0x4e4f534a, true);
    new Uint8Array(buf, 20, jsonBytes.length).set(jsonBytes);
    const binAt = 20 + jsonBytes.length;
    dv.setUint32(binAt, pos.byteLength, true);
    dv.setUint32(binAt + 4, 0x004e4942, true);
    new Uint8Array(buf, binAt + 8, pos.byteLength).set(
        new Uint8Array(pos.buffer),
    );
    return buf;
}

describe("Skill Lab helpers", () => {
    it("offers Run on pib as the service says, else by the library flag", () => {
        const base = {
            id: "x",
            name: "X",
            status: "done",
            origin: "built-in",
            created_at: "",
            updated_at: "",
        } as SkillSummary;
        expect(
            robotOffer({
                ...base,
                robot_offer: {offered: false, reason: "twin only"},
            }),
        ).toEqual({offered: false, reason: "twin only"});
        expect(
            robotOffer({...base, library: {robot: {offered: false}}}).offered,
        ).toBeFalse();
        expect(robotOffer(base).offered).toBeTrue();
    });

    it("formats minutes the way the mockup does", () => {
        expect(formatMinutes(0.4)).toBe("<1 min");
        expect(formatMinutes(45)).toBe("~45 min");
        expect(formatMinutes(120)).toBe("about 2 h");
        expect(formatMinutes(null)).toBe("–");
    });

    it("lists a teacher step's parameters without the block name", () => {
        expect(
            stepParams({
                block: "pick",
                object: "cube_red",
                lift_cm: 11,
                note: null,
            }),
        ).toBe("object cube_red · lift cm 11");
    });

    it("says at the top why a request stopped, and the plan box stops spinning", () => {
        const failed = doc("failed", {
            note: "ClaudeUnavailable: Claude API answered 400: `temperature` is deprecated for this model.",
        });
        const p = skillProblem(failed, "Failed");
        expect(p?.tone).toBe("bad");
        expect(p?.title).toBe("Failed");
        expect(p?.text).toContain("temperature` is deprecated");
        expect(p?.text).toContain("Change the request");
        expect(planFailedText(failed)).toBe("No plan was made.");
        expect(skillProblem(doc("failed"), "Failed")?.text).toContain(
            "No reason was given.",
        );
        expect(
            skillProblem(
                doc("needs_developer", {note: "rotate_in_place"}),
                "Needs a new block",
            )?.tone,
        ).toBe("warn");
        expect(
            skillProblem(doc("teacher_failed"), "Teacher test failed")?.tone,
        ).toBe("bad");
        expect(
            skillProblem(doc("planning"), "Planning with Claude"),
        ).toBeNull();
        expect(
            skillProblem(doc("plan_ready"), "Plan and program ready"),
        ).toBeNull();
        expect(planFailedText(doc("planning"))).toBeNull();
    });

    it("says when Claude calls a request not possible, and when it changed the task", () => {
        const no = skillProblem(
            doc("not_feasible", {
                note: "Claude: No scene has a cup. Needed first: cup scene; flip block.",
            }),
            "Not possible yet",
        );
        expect(no?.tone).toBe("warn");
        expect(no?.title).toBe("Not possible yet");
        expect(no?.text).toContain("Needed first: cup scene");
        const changed = skillProblem(
            doc("plan_ready", {
                plan: {
                    feasible: "with changes",
                    feasibility_note: "Stacking needs about 1 cm.",
                } as SkillDoc["plan"],
            }),
            "Plan and program ready",
        );
        expect(changed?.title).toBe("Planned with changes");
        expect(changed?.text).toBe("Stacking needs about 1 cm.");
        const fine = doc("plan_ready", {
            plan: {feasible: "yes", feasibility_note: "ok"} as SkillDoc["plan"],
        });
        expect(skillProblem(fine, "Plan and program ready")).toBeNull();
    });

    it("starts a new request empty, never with the examples", () => {
        const none = {get: () => null};
        expect(requestFromLink(none)).toEqual({
            ask: "",
            objects: "",
            success: "",
        });
        const link = {
            get: (k: string) =>
                ({ask: "flip a cup", objects: "a mug", success: "upside down"})[
                    k
                ] ?? null,
        };
        expect(requestFromLink(link).success).toBe("upside down");
    });

    it("opens training only after the teacher passed its test", () => {
        expect(trainingOpen("failed", false, false)).toBeFalse();
        expect(trainingOpen("failed", true, false)).toBeTrue();
        expect(trainingOpen("teacher_ready", true, false)).toBeTrue();
        expect(trainingOpen("teacher_ready", true, true)).toBeFalse();
        expect(trainingOpen("plan_ready", true, false)).toBeFalse();
    });

    it("maps statuses to the plan, test and training screens", () => {
        expect(stageOf(doc("planning"))).toBe("plan");
        expect(stageOf(doc("teacher_ready"))).toBe("test");
        expect(stageOf(doc("teacher_failed"))).toBe("plan");
        expect(stageOf(doc("training"))).toBe("train");
        expect(stageOf(doc("failed"), [{kind: "train"} as Job])).toBe("train");
    });

    it("explains the time left of a training job", () => {
        const job = {
            status: "running",
            spec: {estimate: {training_min: 45, tests_min: 10}},
            progress: {
                stage: "data",
                stage_label: "Recording demonstrations",
                stage_eta_s: 23 * 60,
            },
        } as unknown as Job;
        expect(jobEtaText(job)).toBe(
            "about 23 min left in recording demonstrations, then training ~45 min, tests ~10 min",
        );
        expect(jobEtaText({...job, status: "done"} as Job)).toBe("");
    });

    it("decodes base64 float32 poses and turns z up into y up", () => {
        const f = new Float32Array([1.5, -2, 0.25]);
        const b64 = btoa(String.fromCharCode(...new Uint8Array(f.buffer)));
        expect(Array.from(decodeFloats(b64))).toEqual([1.5, -2, 0.25]);
        expect(zUpToYUp([1, 2, 3]).toArray()).toEqual([1, 3, -2]);
    });

    it("reads a GLB mesh with its material and node offset", () => {
        const root = parseGlb(tinyGlb());
        const meshes: THREE.Mesh[] = [];
        root.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
                meshes.push(o as THREE.Mesh);
            }
        });
        expect(meshes.length).toBe(1);
        expect(meshes[0].geometry.getAttribute("position").count).toBe(3);
        expect(
            (meshes[0].material as THREE.MeshStandardMaterial).color.r,
        ).toBeCloseTo(1, 5);
        expect(root.children[0].position.z).toBeCloseTo(0.5, 6);
    });

    it("shows the detected pib version and refuses an unsupported one", () => {
        const ui = {
            studio: {
                version_sources: {pib_api: "detected on this pib"},
            },
        } as unknown as UiConfig;
        const status = (variant: string, supported: boolean, source: string) =>
            ({
                robot: {
                    variant,
                    variant_source: source,
                    version: supported ? "advanced" : "edu",
                    version_label: supported
                        ? "pib advanced (Feetech)"
                        : "pib edu (PWM)",
                    version_supported: supported,
                },
            }) as unknown as LabStatus;
        expect(detectedVersion(null, ui)).toBeNull();
        expect(
            detectedVersion(status("pib5advanced", true, "pib_api"), ui),
        ).toEqual({
            label: "pib advanced (Feetech)",
            variant: "pib5advanced",
            source: "detected on this pib",
            detected: true,
            supported: true,
        });
        const edu = detectedVersion(status("pib5edu", false, "default"), ui);
        expect(edu?.supported).toBeFalse();
        expect(edu?.detected).toBeFalse();
        expect(edu?.source).toBe("default");
    });

    it("counts the object scan's progress: table, views, noise spots", () => {
        const s = {
            step: "turn",
            steps: ["table", "place", "turn", "noise", "save"],
            views: 3,
            views_needed: 6,
            noise_spot: 0,
            noise_spots: ["left", "middle", "right"],
            plane: {height_m: 0.45, tilt_deg: 50, inliers: 1},
        } as unknown as ScanState;
        expect(scanProgress(null)).toBe(0);
        expect(scanProgress(s)).toBe(40); // (1 + 3) of 10
        expect(
            scanProgress({...s, step: "noise", views: 6, noise_spot: 2}),
        ).toBe(90);
        expect(scanProgress({...s, step: "done"})).toBe(100);
    });
    it("lists a described table: objects with size and grasp, places by kind", () => {
        const sc: SceneInfo = {
            id: "gen_mug_and_coaster_1234abcd",
            label: "Mug and coaster",
            generated: true,
            warnings: [],
            training: true,
            objects: {
                mug: {
                    label: "white mug",
                    kind: "cup",
                    size_cm: [7, 12],
                    grasps: ["power"],
                    colour: "#eeeeec",
                },
                plate: {
                    label: "plate",
                    kind: "cylinder",
                    size_cm: [20, 2],
                    grasps: [],
                },
                bowl: {
                    label: "bowl",
                    kind: "bowl",
                    size_cm: [13, 6],
                    fixed: true,
                    start: "upside_down",
                },
            },
            places: {
                coaster: {
                    label: "blue coaster",
                    kind: "coaster",
                    xy: [-0.22, -0.37],
                },
                in_bowl: {
                    label: "in the bowl",
                    kind: "in_object",
                    object: "bowl",
                },
            },
        };
        const lines = sceneObjects(sc);
        expect(lines[0]).toEqual({
            id: "mug",
            label: "white mug",
            colour: "#eeeeec",
            text: "cup 7 × 12 cm · grasp: power",
        });
        expect(lines[1].text).toContain("push only");
        expect(lines[2].text).toBe(
            "bowl 13 × 6 cm · fixed · starts upside down",
        );
        expect(scenePlaces(sc).map((p) => p.text)).toEqual([
            "coaster",
            "in bowl",
        ]);
        expect(sceneObjects(null)).toEqual([]);
    });

    it("derives joint speed and acceleration from the replay's angles", () => {
        // 3 frames at 10 fps of two joints: the first turns 0, 0.1, 0.2 rad, the second stays at 0
        const q = new Float32Array([0, 0, 0.1, 0, 0.2, 0]);
        const b64 = btoa(String.fromCharCode(...new Uint8Array(q.buffer)));
        const rp = {
            fps: 10,
            frames: 3,
            joints: {
                names: ["rotation_elbow", "rotation_elbow_1"],
                arms: ["right", "left"],
                q: b64,
                unit: "rad",
            },
        } as unknown as Parameters<typeof jointSeries>[0];
        const js = jointSeries(rp);
        expect(js.length).toBe(2);
        expect(js[0].q[2]).toBeCloseTo(0.2 * (180 / Math.PI), 3);
        expect(js[0].speed[1]).toBeCloseTo(1 * (180 / Math.PI), 2); // 0.1 rad per frame at 10 fps
        expect(movingJoints(js).map((j) => j.arm)).toEqual(["right"]);
        expect(Array.from(derivative([0, 1, 4], 2))).toEqual([2, 4, 6]);
        expect(jointLabel("rotation_inner_shoulder_1")).toBe("inner shoulder");
        expect(jointLabel("rotation_wrist_right")).toBe("wrist");
    });

    it("finds an object's box from its shapes and what the program works on", () => {
        const shapes = [
            {
                name: "mug",
                body: "mug",
                shape: "cylinder",
                size: [0.035, 0.06, 0],
                pos: [0, 0, 0],
                quat: [1, 0, 0, 0],
                color: "#fff",
                movable: true,
            },
            {
                name: "mug_w0",
                body: "mug",
                shape: "box",
                size: [0.01, 0.01, 0.02],
                pos: [0.045, 0, 0],
                quat: [1, 0, 0, 0],
                color: "#fff",
                movable: true,
            },
            {
                name: "pad",
                body: null,
                shape: "box",
                size: [0.05, 0.05, 0.001],
                pos: [0.1, 0.2, 0.8],
                quat: [1, 0, 0, 0],
                color: "#00f",
                movable: false,
            },
        ] as Parameters<typeof bodyBox>[0];
        const bb = bodyBox(shapes, "mug")!;
        expect(bb.half[0]).toBeCloseTo((0.055 + 0.035) / 2, 6);
        expect(bb.half[2]).toBeCloseTo(0.06, 6);
        expect(bodyBox(shapes, "nothing")).toBeNull();
        expect(
            replayTarget({
                meta: {target: {object: "mug", place: "pad"}},
            } as never)?.place,
        ).toBe("pad");
        expect(replayTarget({meta: {}} as never)).toBeNull();
    });

    it("picks round ticks for the joint graphs", () => {
        expect(niceTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
        expect(niceTicks(-95, 40, 4)).toEqual([-50, 0]);
    });

    it("says what the plan card's quick try shows", () => {
        expect(previewText(doc("plan_ready"), true)?.text).toContain(
            "Trying the plan",
        );
        expect(previewText(doc("plan_ready"), false)).toBeNull();
        expect(
            previewText(
                doc("plan_ready", {preview: {run_id: "r", passed: true}}),
                false,
            )?.tone,
        ).toBe("good");
        expect(
            previewText(
                doc("plan_ready", {
                    preview: {run_id: "r", passed: false, reason: "slipped"},
                }),
                false,
            )?.text,
        ).toContain("slipped");
        expect(
            previewText(
                doc("not_feasible", {preview: {run_id: "r", scene_only: true}}),
                false,
            )?.text,
        ).toContain("not possible yet");
    });
});

describe("Skill Lab on pib's Pi (8 Dec 2026)", () => {
    const job = (status: string, progress: Record<string, unknown>) =>
        ({
            id: "j",
            kind: "train",
            lane: "training",
            title: "T",
            skill_id: "s",
            status,
            created_at: "",
            spec: {},
            progress,
        }) as unknown as Job;

    it("shows a running job that waits for pib as paused, with the reason", () => {
        const j = job("running", {
            paused: "a skill runs on pib",
            message: "paused: pib busy (a skill runs on pib)",
        });
        expect(pibBusy(j)).toEqual({
            badge: "Paused: pib busy",
            line: "Waiting for pib: a skill runs on pib. It goes on by itself when pib is free again.",
        });
        expect(pibBusy(job("running", {paused: null}))).toBeNull();
        expect(pibBusy(job("done", {paused: "x"}))).toBeNull();
    });

    it("gives the cooling hint only when the Pi ran hot or throttled", () => {
        expect(coolingHint(job("running", {thermal: {temp_c: 61}}))).toBeNull();
        expect(
            coolingHint(
                job("running", {
                    thermal: {
                        temp_c: 84,
                        max_c: 85.2,
                        throttled: true,
                        hint: "pib's Pi throttles: an Active Cooler (or more air) keeps trainings at full speed",
                    },
                }),
            ),
        ).toBe(
            "pib's Pi throttles: an Active Cooler (or more air) keeps trainings at full speed (up to 85.2 °C).",
        );
    });

    it("says how many epochs an epoch budget trains, and when a time cap cuts it", () => {
        const e = {training_epochs: 7} as never;
        expect(epochsText(e)).toBe("7 epochs on this machine");
        expect(
            epochsText({training_epochs: 7, training_capped: true} as never),
        ).toBe("7 epochs on this machine, cut by the time limit");
        expect(epochsText({training_epochs: null} as never)).toBeNull();
        expect(epochsText(null)).toBeNull();
    });
});
