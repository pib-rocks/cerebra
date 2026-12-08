import {Replay, ReplayShape, ReplayTarget} from "../skill-lab.types";

/**
 * Numbers read from a Skill Lab replay for the viewer's extras: the arms' joint angles with their speed and
 * acceleration, the hands' grasp sites, an object's size from its primitive shapes, and what the program works on.
 * Plain functions without three.js, so they are easy to test.
 */

export function decodeFloats(b64: string): Float32Array {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
    }
    return new Float32Array(bytes.buffer);
}

/** One joint over the replay: angle (deg), speed (deg/s) and acceleration (deg/s²) per frame. */
export interface JointSeries {
    name: string;
    arm: string;
    q: Float64Array;
    speed: Float64Array;
    accel: Float64Array;
}

/** Central differences of a series sampled at `fps` (one-sided at both ends). */
export function derivative(v: ArrayLike<number>, fps: number): Float64Array {
    const n = v.length;
    const out = new Float64Array(n);
    if (n < 2) {
        return out;
    }
    for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1);
        const b = Math.min(n - 1, i + 1);
        out[i] = ((v[b] - v[a]) * fps) / (b - a);
    }
    return out;
}

/** Moving average over 2k+1 frames: acceleration from 30 fps positions is noisy without it. */
export function smooth(v: ArrayLike<number>, k: number): Float64Array {
    const n = v.length;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        let s = 0;
        let c = 0;
        for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j++) {
            s += v[j];
            c++;
        }
        out[i] = c ? s / c : 0;
    }
    return out;
}

/** The joint series of a replay (none for replays recorded before 22 Nov). Angles in degrees. */
export function jointSeries(rp: Replay): JointSeries[] {
    const j = rp.joints;
    if (!j || !j.names.length || rp.frames < 1) {
        return [];
    }
    const q = decodeFloats(j.q);
    const nj = j.names.length;
    const k = 180 / Math.PI;
    return j.names.map((name, c) => {
        const deg = new Float64Array(rp.frames);
        for (let f = 0; f < rp.frames; f++) {
            deg[f] = q[f * nj + c] * k;
        }
        const speed = derivative(deg, rp.fps);
        const accel = derivative(smooth(speed, 2), rp.fps);
        return {name, arm: j.arms[c] ?? "", q: deg, speed, accel};
    });
}

/** Joints that moved more than `minDeg` over the replay: the graphs leave out the arm that stood still. */
export function movingJoints(series: JointSeries[], minDeg = 1): JointSeries[] {
    return series.filter((s) => {
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of s.q) {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
        }
        return hi - lo > minDeg;
    });
}

/** "rotation_elbow" -> "elbow", "rotation_inner_shoulder_1" -> "inner shoulder": short labels for the legend. */
export function jointLabel(name: string): string {
    return name
        .replace(/^rotation_|^rotate_/, "")
        .replace(/_(right|left|1)$/, "")
        .replace(/_1$/, "")
        .replace(/_/g, " ")
        .trim();
}

/** A grasp site's position at frame f (world metres), or null. */
export function sitePosition(
    rp: Replay,
    sites: Float32Array | null,
    name: string,
    f: number,
): [number, number, number] | null {
    if (!rp.sites || !sites) {
        return null;
    }
    const k = rp.sites.names.indexOf(name);
    if (k < 0) {
        return null;
    }
    const ns = rp.sites.names.length;
    const i = (Math.max(0, Math.min(rp.frames - 1, f)) * ns + k) * 3;
    return [sites[i], sites[i + 1], sites[i + 2]];
}

/** The box around one body's primitive shapes, in the body's own frame: centre and half sizes (metres). */
export function bodyBox(
    shapes: ReplayShape[],
    body: string,
): {centre: [number, number, number]; half: [number, number, number]} | null {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    let any = false;
    for (const s of shapes) {
        if (s.body !== body) {
            continue;
        }
        const [a, b, c] = s.size;
        let h: [number, number, number];
        switch (s.shape) {
            case "box":
                h = [a, b, c];
                break;
            case "sphere":
                h = [a, a, a];
                break;
            case "cylinder":
                h = [a, a, b];
                break;
            case "capsule":
                h = [a, a, b + a];
                break;
            default:
                continue;
        }
        // the 8 corners of the shape, turned by its quaternion (w, x, y, z) and moved to its position
        const [w, x, y, z] = s.quat;
        for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    const p = [sx * h[0], sy * h[1], sz * h[2]];
                    const r = rotate([w, x, y, z], p);
                    for (let i = 0; i < 3; i++) {
                        const v = r[i] + s.pos[i];
                        lo[i] = Math.min(lo[i], v);
                        hi[i] = Math.max(hi[i], v);
                    }
                }
            }
        }
        any = true;
    }
    if (!any) {
        return null;
    }
    return {
        centre: [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2) as [
            number,
            number,
            number,
        ],
        half: [0, 1, 2].map((i) => (hi[i] - lo[i]) / 2) as [
            number,
            number,
            number,
        ],
    };
}

function rotate(q: number[], p: number[]): number[] {
    const [w, x, y, z] = q;
    // v' = v + 2w (u x v) + 2 u x (u x v), u = (x, y, z)
    const ux = y * p[2] - z * p[1];
    const uy = z * p[0] - x * p[2];
    const uz = x * p[1] - y * p[0];
    return [
        p[0] + 2 * (w * ux + (y * uz - z * uy)),
        p[1] + 2 * (w * uy + (z * ux - x * uz)),
        p[2] + 2 * (w * uz + (x * uy - y * ux)),
    ];
}

/** What the program works on (replay meta "target"), if the replay says. */
export function replayTarget(rp: Replay): ReplayTarget | null {
    const t = rp.meta?.["target"] as ReplayTarget | null | undefined;
    return t && typeof t.object === "string" ? t : null;
}

export function distance(a: number[], b: number[]): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
