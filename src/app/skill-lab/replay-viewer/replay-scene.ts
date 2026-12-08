import * as THREE from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {RoomEnvironment} from "three/examples/jsm/environments/RoomEnvironment.js";
import {RoundedBoxGeometry} from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {Replay, ReplayShape, ViewerConfig} from "../skill-lab.types";
import {loadGlb} from "./glb";
import {
    bodyBox,
    decodeFloats,
    distance,
    replayTarget,
    sitePosition,
} from "./replay-data";

export {decodeFloats} from "./replay-data";

/**
 * Draws a Skill Lab replay: pib from the robot model the Movement tab uses (/api/robot-model, one GLB
 * per link, each link placed at the recorded MuJoCo body pose), the table, pads and cubes from the
 * replay's primitive shapes, and pib's head camera as an inset. MuJoCo is z up; everything recorded
 * lives in a group turned -90 deg about x, so three.js stays y up.
 */

interface RobotModelJson {
    links: {name: string; mesh: string}[];
}

const robotCache = new Map<string, Promise<Map<string, THREE.Object3D>>>();

/** The robot links, loaded once per page and cloned for every viewer. */
export function loadRobotLinks(
    modelUrl: string,
): Promise<Map<string, THREE.Object3D>> {
    const base = modelUrl.replace(/\/$/, "");
    let p = robotCache.get(base);
    if (!p) {
        p = (async () => {
            const res = await fetch(`${base}/model.json`);
            if (!res.ok) {
                throw new Error(`robot model: ${res.status} ${res.statusText}`);
            }
            const model = (await res.json()) as RobotModelJson;
            const out = new Map<string, THREE.Object3D>();
            await Promise.all(
                model.links.map(async (link) => {
                    out.set(link.name, await loadGlb(`${base}/${link.mesh}`));
                }),
            );
            return out;
        })();
        p.catch(() => robotCache.delete(base));
        robotCache.set(base, p);
    }
    return p;
}

/** MuJoCo point (z up) -> three.js world point (y up), as the -90 deg turn about x does. */
export function zUpToYUp(p: number[]): THREE.Vector3 {
    return new THREE.Vector3(p[0], p[2], -p[1]);
}

export type ViewMode = "free" | "head";

/** The viewer's extras, each on its own switch. */
export interface OverlayToggles {
    /** x, y, z axes where the camera told the robot the object is */
    frame: boolean;
    /** the object's own box, placed where the camera told the robot it is */
    box: boolean;
    /** lines and numbers: camera error, hand to object, object to its place */
    distances: boolean;
    /** numbers for the hand, the object, the estimate and the place, and the hand's path */
    positions: boolean;
}

export const DEFAULT_TOGGLES: OverlayToggles = {
    frame: true,
    box: true,
    distances: false,
    positions: false,
};

export interface ReadoutRow {
    key: string;
    label: string;
    /** world metres (positions) */
    xyz?: [number, number, number];
    /** centimetres (distances) */
    cm?: number;
    color?: string;
}

export interface Readout {
    positions: ReadoutRow[];
    distances: ReadoutRow[];
}

export interface FrameState {
    time: number;
    duration: number;
    playing: boolean;
    readout: Readout | null;
}

export const PIN_PREFIX = "camera_estimate";
const COLORS = {
    estimate: "#ffc400", // the camera's estimate: the pins' yellow
    hand: "#ff5fa2", // hand to object
    place: "#4fb6ff", // object to its place
    trail: "#dfe5ee",
};

interface EstimatePart {
    pin: number; // body index of the estimate
    object: number; // body index of the object
    name: string;
    axes: THREE.Object3D;
    pivot: THREE.Object3D; // turned like the object every frame
    box: THREE.Object3D | null;
}

export class ReplayScene {
    readonly renderer: THREE.WebGLRenderer;
    private scene = new THREE.Scene();
    private zup = new THREE.Group();
    private freeCam: THREE.PerspectiveCamera;
    private headCam: THREE.PerspectiveCamera | null = null;
    private controls: OrbitControls;
    private bodyObjects: (THREE.Object3D | null)[] = [];
    private ownGeometries: THREE.BufferGeometry[] = [];
    private ownMaterials: THREE.Material[] = [];
    private replayGroup = new THREE.Group();
    private poses: Float32Array | null = null;
    private camPoses: Float32Array | null = null;
    private replay: Replay | null = null;
    private robot: Map<string, THREE.Object3D> | null = null;
    private raf = 0;
    private last = 0;
    private dirty = true;
    private resizeObs: ResizeObserver;
    private tmpA = new THREE.Quaternion();
    private tmpB = new THREE.Quaternion();
    private envTexture: THREE.Texture | null = null;
    private sites: Float32Array | null = null;
    private estimates: EstimatePart[] = [];
    private lines = new Map<string, THREE.Line>();
    private trail: THREE.Line | null = null;
    private readout: Readout | null = null;
    private toggles: OverlayToggles = {...DEFAULT_TOGGLES};

    time = 0;
    speed = 1;
    playing = false;
    view: ViewMode = "free";
    showInset = true;
    /** Start again at the end (the plan card's small preview). */
    loopPlayback = false;
    onFrame: ((s: FrameState) => void) | null = null;

    constructor(
        private container: HTMLElement,
        private cfg: ViewerConfig,
    ) {
        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            preserveDrawingBuffer: true,
        });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.autoClear = false;
        // same output as the Movement tab's 3D view (@pib/robot-view), plus soft shadows
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = cfg.exposure ?? 1.05;
        this.renderer.shadowMap.enabled = cfg.shadows !== false;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.shadowMap.autoUpdate = false; // once per frame, not again for the inset
        container.appendChild(this.renderer.domElement);
        this.renderer.domElement.style.display = "block";
        this.renderer.domElement.style.width = "100%";
        this.renderer.domElement.style.height = "100%";

        this.scene.background = new THREE.Color(cfg.background || "#0d1117");
        this.zup.rotation.x = -Math.PI / 2;
        this.scene.add(this.zup);
        this.zup.add(this.replayGroup);
        this.addLights();

        this.freeCam = new THREE.PerspectiveCamera(45, 1, 0.02, 30);
        this.freeCam.position.copy(
            zUpToYUp(cfg.camera_position ?? [-1.05, -1.25, 1.45]),
        );
        this.controls = new OrbitControls(
            this.freeCam,
            this.renderer.domElement,
        );
        this.controls.target.copy(
            zUpToYUp(cfg.camera_target ?? [-0.25, -0.32, 0.85]),
        );
        this.controls.enableDamping = true;
        this.controls.addEventListener("change", () => (this.dirty = true));
        this.controls.update();

        this.resizeObs = new ResizeObserver(() => this.resize());
        this.resizeObs.observe(container);
        this.resize();
        this.loop = this.loop.bind(this);
        this.raf = requestAnimationFrame(this.loop);
    }

    /** The Movement tab's light rig (hemisphere, key, cool fill, rim) placed around the table, a soft
     *  room reflection for the materials, the key light's shadow and the floor grid. Positions are in
     *  the twin's frame (metres, z up). */
    private addLights(): void {
        const cfg = this.cfg;
        const L = cfg.lights ?? {};
        const envIntensity = cfg.environment_intensity ?? 0.35;
        if (envIntensity > 0) {
            const pmrem = new THREE.PMREMGenerator(this.renderer);
            const room = new RoomEnvironment();
            this.envTexture = pmrem.fromScene(room, 0.04).texture;
            room.dispose();
            pmrem.dispose();
            this.scene.environment = this.envTexture;
            this.scene.environmentIntensity = envIntensity;
        }
        this.scene.add(
            new THREE.HemisphereLight(0xffffff, 0x2b3138, L.hemisphere ?? 1.1),
        );
        const target = new THREE.Object3D();
        target.position.copy(zUpToYUp(L.target ?? [-0.07, -0.25, 0.8]));
        this.scene.add(target);
        const key = new THREE.DirectionalLight(
            0xffffff,
            L.key_intensity ?? 2.0,
        );
        key.position.copy(zUpToYUp(L.key_position ?? [-1.0, -1.7, 2.9]));
        key.target = target;
        if (this.renderer.shadowMap.enabled) {
            key.castShadow = true;
            const r = L.shadow_radius_m ?? 1.1;
            const cam = key.shadow.camera;
            cam.left = -r;
            cam.right = r;
            cam.top = r;
            cam.bottom = -r;
            cam.near = 0.1;
            cam.far = 8;
            const n = cfg.shadow_map_size ?? 2048;
            key.shadow.mapSize.set(n, n);
            key.shadow.bias = -0.0004;
            key.shadow.normalBias = 0.02;
        }
        this.scene.add(key);
        const fill = new THREE.DirectionalLight(
            0xbfd3ff,
            L.fill_intensity ?? 0.75,
        );
        fill.position.copy(zUpToYUp(L.fill_position ?? [1.6, 1.4, 1.8]));
        fill.target = target;
        this.scene.add(fill);
        const rim = new THREE.DirectionalLight(
            0xffffff,
            L.rim_intensity ?? 0.5,
        );
        rim.position.copy(zUpToYUp(L.rim_position ?? [0.3, 2.2, 2.4]));
        rim.target = target;
        this.scene.add(rim);
        if (cfg.grid !== null) {
            const g = cfg.grid ?? {};
            const grid = new THREE.GridHelper(
                g.size ?? 4,
                g.divisions ?? 40,
                new THREE.Color(g.color_center ?? "#3d434d"),
                new THREE.Color(g.color_grid ?? "#21262d"),
            );
            (grid.material as THREE.Material).transparent = false;
            grid.position.y = 0.001; // just above the twin's floor
            this.scene.add(grid);
        }
    }

    async setRobot(modelUrl: string): Promise<void> {
        const links = await loadRobotLinks(modelUrl);
        this.robot = new Map();
        for (const [name, obj] of links) {
            this.robot.set(name, obj);
        }
        if (this.replay) {
            this.build();
        }
    }

    setReplay(replay: Replay): void {
        this.replay = replay;
        this.poses = decodeFloats(replay.poses);
        this.camPoses = replay.head_camera
            ? decodeFloats(replay.head_camera.poses)
            : null;
        this.sites = replay.sites ? decodeFloats(replay.sites.pos) : null;
        this.time = 0;
        this.build();
    }

    /** Turn the viewer's extras on or off (see OverlayToggles). */
    setToggles(t: Partial<OverlayToggles>): void {
        this.toggles = {...this.toggles, ...t};
        this.apply();
        this.dirty = true;
        this.emit();
    }

    get hasEstimates(): boolean {
        return this.estimates.length > 0;
    }

    get hasSites(): boolean {
        return this.sites !== null;
    }

    get duration(): number {
        return this.replay?.duration ?? 0;
    }

    get hasHeadCamera(): boolean {
        return this.camPoses !== null;
    }

    play(): void {
        if (this.time >= this.duration - 1e-3) {
            this.time = 0;
        }
        this.playing = true;
        this.dirty = true;
    }

    pause(): void {
        this.playing = false;
        this.emit();
    }

    seek(t: number): void {
        this.time = Math.max(0, Math.min(this.duration, t));
        this.apply();
        this.dirty = true;
        this.emit();
    }

    setView(v: ViewMode): void {
        this.view = v;
        this.controls.enabled = v === "free";
        this.dirty = true;
    }

    dispose(): void {
        cancelAnimationFrame(this.raf);
        this.resizeObs.disconnect();
        this.controls.dispose();
        this.clearReplay();
        this.envTexture?.dispose();
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }

    // ---- building -----------------------------------------------------------------------------------
    private clearReplay(): void {
        this.zup.remove(this.replayGroup);
        this.ownGeometries.forEach((g) => g.dispose());
        this.ownMaterials.forEach((m) => m.dispose());
        this.ownGeometries = [];
        this.ownMaterials = [];
        this.replayGroup = new THREE.Group();
        this.zup.add(this.replayGroup);
        this.bodyObjects = [];
        this.headCam = null;
        this.estimates = [];
        this.lines.clear();
        this.trail = null;
        this.readout = null;
    }

    private build(): void {
        const rp = this.replay;
        if (!rp) {
            return;
        }
        this.clearReplay();
        const byName = new Map<string, THREE.Object3D>();
        this.bodyObjects = rp.bodies.map((name) => {
            const link = this.robot?.get(name);
            const g = new THREE.Group();
            g.name = name;
            if (link) {
                const copy = link.clone(true);
                copy.traverse((o) => {
                    o.castShadow = true;
                    o.receiveShadow = true;
                });
                g.add(copy);
            }
            this.replayGroup.add(g);
            byName.set(name, g);
            return g;
        });
        for (const shape of rp.shapes) {
            if (shape.name.startsWith(PIN_PREFIX)) {
                continue; // the estimate is drawn as axes and a box (buildEstimates)
            }
            const mesh = this.shapeMesh(shape);
            if (!mesh) {
                continue;
            }
            const parent =
                (shape.body && byName.get(shape.body)) || this.replayGroup;
            mesh.position.set(shape.pos[0], shape.pos[1], shape.pos[2]);
            mesh.quaternion.set(
                shape.quat[1],
                shape.quat[2],
                shape.quat[3],
                shape.quat[0],
            );
            parent.add(mesh);
        }
        this.buildEstimates(rp, byName);
        this.buildLines(rp);
        if (rp.head_camera) {
            this.headCam = new THREE.PerspectiveCamera(
                rp.head_camera.fovy,
                rp.head_camera.aspect,
                0.02,
                20,
            );
            this.zup.add(this.headCam);
        }
        this.apply();
        this.dirty = true;
        this.emit();
    }

    /** Per estimated object: x, y, z axes at the estimate and the object's own box there (wireframe). */
    private buildEstimates(
        rp: Replay,
        byName: Map<string, THREE.Object3D>,
    ): void {
        rp.bodies.forEach((name, pin) => {
            if (!name.startsWith(PIN_PREFIX + ":")) {
                return;
            }
            const objName = name.slice(PIN_PREFIX.length + 1);
            const object = rp.bodies.indexOf(objName);
            const group = byName.get(name);
            if (!group) {
                return;
            }
            const axes = new THREE.Group();
            const len = 0.06;
            const dirs: [THREE.Vector3, string][] = [
                [new THREE.Vector3(1, 0, 0), "#ff5f56"],
                [new THREE.Vector3(0, 1, 0), "#5fd4a0"],
                [new THREE.Vector3(0, 0, 1), "#4fb6ff"],
            ];
            for (const [dir, color] of dirs) {
                const geo = new THREE.CylinderGeometry(0.0018, 0.0018, len, 8);
                // a cylinder stands on its y axis: turn it onto the axis and move it half its length out
                geo.translate(0, len / 2, 0);
                const mat = new THREE.MeshBasicMaterial({
                    color,
                    depthTest: false,
                    transparent: true,
                });
                this.ownGeometries.push(geo);
                this.ownMaterials.push(mat);
                const m = new THREE.Mesh(geo, mat);
                m.quaternion.setFromUnitVectors(
                    new THREE.Vector3(0, 1, 0),
                    dir,
                );
                m.renderOrder = 10;
                axes.add(m);
            }
            const dotGeo = new THREE.SphereGeometry(0.004, 12, 8);
            const dotMat = new THREE.MeshBasicMaterial({
                color: COLORS.estimate,
                depthTest: false,
                transparent: true,
            });
            this.ownGeometries.push(dotGeo);
            this.ownMaterials.push(dotMat);
            const dot = new THREE.Mesh(dotGeo, dotMat);
            dot.renderOrder = 10;
            axes.add(dot);
            group.add(axes);
            const pivot = new THREE.Group();
            group.add(pivot);
            let box: THREE.Object3D | null = null;
            const bb = bodyBox(rp.shapes, objName);
            if (bb) {
                const geo = new THREE.EdgesGeometry(
                    new THREE.BoxGeometry(
                        2 * bb.half[0],
                        2 * bb.half[1],
                        2 * bb.half[2],
                    ),
                );
                const mat = new THREE.LineBasicMaterial({
                    color: COLORS.estimate,
                    transparent: true,
                    opacity: 0.95,
                });
                this.ownGeometries.push(geo);
                this.ownMaterials.push(mat);
                box = new THREE.LineSegments(geo, mat);
                box.position.set(bb.centre[0], bb.centre[1], bb.centre[2]);
                pivot.add(box);
            }
            this.estimates.push({pin, object, name: objName, axes, pivot, box});
        });
    }

    /** The distance lines (two points each, moved every frame) and the hand's whole path. */
    private buildLines(rp: Replay): void {
        const add = (key: string, color: string, opacity = 1): THREE.Line => {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute(
                "position",
                new THREE.BufferAttribute(new Float32Array(6), 3),
            );
            const mat = new THREE.LineBasicMaterial({
                color,
                transparent: true,
                opacity,
                depthTest: false,
            });
            this.ownGeometries.push(geo);
            this.ownMaterials.push(mat);
            const line = new THREE.Line(geo, mat);
            line.renderOrder = 11;
            line.frustumCulled = false;
            line.visible = false;
            this.replayGroup.add(line);
            this.lines.set(key, line);
            return line;
        };
        for (const e of this.estimates) {
            add(`err:${e.name}`, COLORS.estimate);
        }
        add("hand", COLORS.hand);
        add("place", COLORS.place);
        const S = this.sites;
        const k = rp.sites?.names.indexOf("grasp_right") ?? -1;
        if (S && rp.sites && k >= 0) {
            const ns = rp.sites.names.length;
            const pts = new Float32Array(rp.frames * 3);
            for (let f = 0; f < rp.frames; f++) {
                pts.set(
                    S.subarray((f * ns + k) * 3, (f * ns + k) * 3 + 3),
                    f * 3,
                );
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
            const mat = new THREE.LineBasicMaterial({
                color: COLORS.trail,
                transparent: true,
                opacity: 0.45,
            });
            this.ownGeometries.push(geo);
            this.ownMaterials.push(mat);
            this.trail = new THREE.Line(geo, mat);
            this.trail.frustumCulled = false;
            this.trail.visible = false;
            this.replayGroup.add(this.trail);
        }
    }

    private setLine(
        key: string,
        a: number[] | null,
        b: number[] | null,
        show: boolean,
    ): void {
        const line = this.lines.get(key);
        if (!line) {
            return;
        }
        line.visible = show && !!a && !!b;
        if (line.visible && a && b) {
            const attr = line.geometry.getAttribute(
                "position",
            ) as THREE.BufferAttribute;
            attr.setXYZ(0, a[0], a[1], a[2]);
            attr.setXYZ(1, b[0], b[1], b[2]);
            attr.needsUpdate = true;
        }
    }

    /** Positions and distances at the current time (the readout), and the extras' visibility. */
    private applyExtras(
        f: number,
        pos: (body: number) => number[] | null,
    ): void {
        const rp = this.replay;
        if (!rp) {
            return;
        }
        const T = this.toggles;
        const positions: ReadoutRow[] = [];
        const distances: ReadoutRow[] = [];
        const round = (v: number[]): [number, number, number] => [
            v[0],
            v[1],
            v[2],
        ];
        const hand = sitePosition(rp, this.sites, "grasp_right", Math.round(f));
        if (hand) {
            positions.push({
                key: "hand",
                label: "hand (grasp point)",
                xyz: hand,
            });
        }
        const target = replayTarget(rp);
        const labels =
            (rp.meta?.["labels"] as Record<string, string> | undefined) ?? {};
        const label = (id: string) => labels[id] ?? id;
        for (const e of this.estimates) {
            const pin = this.bodyObjects[e.pin];
            const obj = this.bodyObjects[e.object];
            const seen = !!pin && pin.position.z > -1;
            e.axes.visible = T.frame && seen;
            if (e.box) {
                e.box.visible = T.box && seen;
            }
            if (obj) {
                e.pivot.quaternion.copy(obj.quaternion);
            }
            const est = seen && pin ? round(pin.position.toArray()) : null;
            const at = obj ? round(obj.position.toArray()) : null;
            this.setLine(`err:${e.name}`, est, at, T.distances);
            if (est && at) {
                distances.push({
                    key: `err:${e.name}`,
                    label: `camera error · ${label(e.name)}`,
                    cm: distance(est, at) * 100,
                    color: COLORS.estimate,
                });
                positions.push({
                    key: `est:${e.name}`,
                    label: `camera's estimate · ${label(e.name)}`,
                    xyz: est,
                });
            }
        }
        let objPos: number[] | null = null;
        if (target) {
            const i = rp.bodies.indexOf(target.object);
            objPos = i >= 0 ? pos(i) : null;
            if (objPos) {
                positions.unshift({
                    key: "obj",
                    label: label(target.object),
                    xyz: round(objPos),
                });
            }
            this.setLine("hand", hand, objPos, T.distances);
            if (hand && objPos) {
                distances.push({
                    key: "hand",
                    label: `hand → ${label(target.object)}`,
                    cm: distance(hand, objPos) * 100,
                    color: COLORS.hand,
                });
            }
            let placePos: number[] | null = null;
            if (target.place_object) {
                const j = rp.bodies.indexOf(target.place_object);
                placePos = j >= 0 ? pos(j) : null;
            } else if (target.place) {
                const shape = rp.shapes.find(
                    (s) => s.name === target.place && !s.body,
                );
                placePos = shape
                    ? [shape.pos[0], shape.pos[1], shape.pos[2]]
                    : target.place_xy
                    ? [
                          target.place_xy[0],
                          target.place_xy[1],
                          objPos ? objPos[2] : 0,
                      ]
                    : null;
            }
            if (placePos && target.place) {
                positions.push({
                    key: "place",
                    label: label(target.place),
                    xyz: round(placePos),
                });
            }
            // to a pad or coaster: the distance on the table (its height is the object's own)
            const flat = !target.place_object && placePos && objPos;
            const b = flat
                ? [placePos![0], placePos![1], objPos![2]]
                : placePos;
            this.setLine("place", objPos, b, T.distances);
            if (objPos && b && target.place) {
                distances.push({
                    key: "place",
                    label: `${label(target.object)} → ${label(target.place)}`,
                    cm: distance(objPos, b) * 100,
                    color: COLORS.place,
                });
            }
        } else {
            this.setLine("hand", null, null, false);
            this.setLine("place", null, null, false);
        }
        if (this.trail) {
            this.trail.visible = T.positions;
        }
        this.readout = {positions, distances};
    }

    private shapeMesh(s: ReplayShape): THREE.Mesh | null {
        const isTable =
            s.body !== null &&
            (this.cfg.table_bodies ?? ["table"]).includes(s.body);
        const isFloor = s.shape === "plane";
        const color = isFloor
            ? this.cfg.floor_color || "#13243d"
            : (s.name && this.cfg.shape_colors?.[s.name]) ||
              (isTable ? this.cfg.table_color || s.color : s.color);
        let geo: THREE.BufferGeometry;
        const [a, b, c] = s.size;
        switch (s.shape) {
            case "box":
                // a die's filleted edges (replay shape "round", metres); look only: the twin's box is sharp
                geo =
                    s.round && s.round > 0
                        ? new RoundedBoxGeometry(
                              2 * a,
                              2 * b,
                              2 * c,
                              4,
                              Math.min(s.round, 0.99 * Math.min(a, b, c)),
                          )
                        : new THREE.BoxGeometry(2 * a, 2 * b, 2 * c);
                break;
            case "sphere":
                geo = new THREE.SphereGeometry(a, 24, 16);
                break;
            case "cylinder":
                geo = new THREE.CylinderGeometry(a, a, 2 * b, 32).rotateX(
                    Math.PI / 2,
                );
                break;
            case "capsule":
                geo = new THREE.CapsuleGeometry(a, 2 * b, 8, 16).rotateX(
                    Math.PI / 2,
                );
                break;
            case "plane":
                geo = new THREE.PlaneGeometry(2 * (a || 4), 2 * (b || 4));
                break;
            default:
                return null;
        }
        const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(color),
            roughness: isFloor ? 1.0 : isTable ? 0.8 : 0.5,
            metalness: 0.0,
        });
        this.ownGeometries.push(geo);
        this.ownMaterials.push(mat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        mesh.castShadow = !isFloor;
        return mesh;
    }

    // ---- playback -----------------------------------------------------------------------------------
    private apply(): void {
        const rp = this.replay;
        const P = this.poses;
        if (!rp || !P || rp.frames < 1) {
            return;
        }
        const nb = rp.bodies.length;
        const f = Math.max(0, Math.min(rp.frames - 1, this.time * rp.fps));
        const i0 = Math.floor(f);
        const i1 = Math.min(rp.frames - 1, i0 + 1);
        const a = f - i0;
        for (let b = 0; b < nb; b++) {
            const obj = this.bodyObjects[b];
            if (!obj) {
                continue;
            }
            const o0 = (i0 * nb + b) * 7;
            const o1 = (i1 * nb + b) * 7;
            obj.position.set(
                P[o0] + (P[o1] - P[o0]) * a,
                P[o0 + 1] + (P[o1 + 1] - P[o0 + 1]) * a,
                P[o0 + 2] + (P[o1 + 2] - P[o0 + 2]) * a,
            );
            this.tmpA.set(P[o0 + 4], P[o0 + 5], P[o0 + 6], P[o0 + 3]);
            this.tmpB.set(P[o1 + 4], P[o1 + 5], P[o1 + 6], P[o1 + 3]);
            obj.quaternion.slerpQuaternions(this.tmpA, this.tmpB, a);
        }
        const C = this.camPoses;
        if (C && this.headCam) {
            const k = Math.round(f) * 7;
            this.headCam.position.set(C[k], C[k + 1], C[k + 2]);
            this.headCam.quaternion.set(C[k + 4], C[k + 5], C[k + 6], C[k + 3]);
        }
        this.applyExtras(f, (b) => {
            const o = this.bodyObjects[b];
            return o ? o.position.toArray() : null;
        });
    }

    private emit(): void {
        this.onFrame?.({
            time: this.time,
            duration: this.duration,
            playing: this.playing,
            readout: this.readout,
        });
    }

    private resize(): void {
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.renderer.setSize(w, h, false);
        this.freeCam.aspect = w / h;
        this.freeCam.updateProjectionMatrix();
        this.dirty = true;
    }

    private loop(now: number): void {
        this.raf = requestAnimationFrame(this.loop);
        const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
        this.last = now;
        if (this.playing && this.replay) {
            this.time += dt * this.speed;
            if (this.time >= this.duration) {
                if (this.loopPlayback && this.duration > 0) {
                    this.time = 0;
                } else {
                    this.time = this.duration;
                    this.playing = false;
                }
            }
            this.apply();
            this.dirty = true;
            this.emit();
        }
        if (this.controls.enableDamping && this.view === "free") {
            this.controls.update();
        }
        if (this.dirty) {
            this.render();
            this.dirty = false;
        }
    }

    private render(): void {
        const r = this.renderer;
        const size = r.getSize(new THREE.Vector2());
        const main =
            this.view === "head" && this.headCam ? this.headCam : this.freeCam;
        if (main === this.headCam) {
            this.headCam.aspect = size.x / size.y;
            this.headCam.updateProjectionMatrix();
        }
        if (r.shadowMap.enabled) {
            r.shadowMap.needsUpdate = true;
        }
        r.setScissorTest(false);
        r.setViewport(0, 0, size.x, size.y);
        r.clear();
        r.render(this.scene, main);
        if (this.view === "free" && this.headCam && this.showInset) {
            const w = Math.round(size.x * (this.cfg.inset_width || 0.34));
            const h = Math.round(
                w / (this.replay?.head_camera?.aspect ?? 4 / 3),
            );
            const x = size.x - w - 14;
            const y = 14;
            this.headCam.aspect = w / h;
            this.headCam.updateProjectionMatrix();
            r.setScissorTest(true);
            r.setViewport(x, y, w, h);
            r.setScissor(x, y, w, h);
            r.clear();
            r.render(this.scene, this.headCam);
            r.setScissorTest(false);
        }
    }
}
