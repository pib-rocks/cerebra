import {
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnDestroy,
    computed,
    effect,
    input,
    output,
    signal,
    viewChildren,
} from "@angular/core";
import {DecimalPipe} from "@angular/common";
import {Replay} from "../skill-lab.types";
import {
    JointSeries,
    jointLabel,
    jointSeries,
    movingJoints,
} from "./replay-data";

/** Categorical colours for the joints, dark mode, checked with the dataviz validator on the viewer's
 *  #0b1a30 surface (lightness band, chroma, colour-blind separation of neighbours, 3:1 contrast). */
export const JOINT_COLORS = [
    "#3987e5",
    "#d95926",
    "#199e70",
    "#c98500",
    "#d55181",
    "#0ca30c",
];
const TEXT = "#dfe5ee";
const MUTED = "#9aa7b8";
const GRID = "rgba(255,255,255,0.10)";
const ZERO = "rgba(255,255,255,0.28)";

type Kind = "q" | "speed" | "accel";

interface Chart {
    kind: Kind;
    title: string;
    unit: string;
}

const CHARTS: Chart[] = [
    {kind: "q", title: "Joint angle", unit: "°"},
    {kind: "speed", title: "Speed", unit: "°/s"},
    {kind: "accel", title: "Acceleration", unit: "°/s²"},
];

const M = {left: 52, right: 12, top: 8, bottom: 20};

/**
 * The arm's joints over a replay: angle, speed and acceleration, one small chart each on the same time axis,
 * a cursor at the playback time, values on hover and a table of the values at the cursor. Clicking a chart
 * moves the replay there.
 */
@Component({
    selector: "app-joint-graphs",
    templateUrl: "./joint-graphs.component.html",
    styleUrls: ["./joint-graphs.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DecimalPipe],
})
export class JointGraphsComponent implements AfterViewInit, OnDestroy {
    readonly replay = input<Replay | null>(null);
    readonly time = input(0);
    readonly seek = output<number>();

    private canvases = viewChildren<ElementRef<HTMLCanvasElement>>("chart");
    private resizeObs: ResizeObserver | null = null;
    readonly charts = CHARTS;
    readonly hover = signal<{
        chart: number;
        t: number;
        x: number;
        y: number;
    } | null>(null);

    readonly series = computed<JointSeries[]>(() => {
        const rp = this.replay();
        return rp
            ? movingJoints(jointSeries(rp)).slice(0, JOINT_COLORS.length)
            : [];
    });
    readonly legend = computed(() =>
        this.series().map((s, i) => ({
            label: `${s.arm} · ${jointLabel(s.name)}`,
            color: JOINT_COLORS[i],
        })),
    );
    /** The values at the playback time, one row per joint (the numbers behind the charts). */
    readonly rows = computed(() => {
        const rp = this.replay();
        const f = rp ? this.frameAt(this.time()) : 0;
        return this.series().map((s, i) => ({
            label: `${s.arm} · ${jointLabel(s.name)}`,
            color: JOINT_COLORS[i],
            q: s.q[f],
            speed: s.speed[f],
            accel: s.accel[f],
        }));
    });
    readonly hoverRows = computed(() => {
        const h = this.hover();
        if (!h) {
            return [];
        }
        const f = this.frameAt(h.t);
        const kind = CHARTS[h.chart].kind;
        return this.series().map((s, i) => ({
            label: `${s.arm} · ${jointLabel(s.name)}`,
            color: JOINT_COLORS[i],
            v: s[kind][f],
        }));
    });

    constructor() {
        effect(() => {
            this.series();
            this.time();
            this.draw();
        });
    }

    ngAfterViewInit(): void {
        this.resizeObs = new ResizeObserver(() => this.draw());
        for (const c of this.canvases()) {
            this.resizeObs.observe(c.nativeElement);
        }
        this.draw();
    }

    ngOnDestroy(): void {
        this.resizeObs?.disconnect();
    }

    unitOf(i: number): string {
        return CHARTS[i].unit;
    }

    private frameAt(t: number): number {
        const rp = this.replay();
        if (!rp || rp.frames < 1) {
            return 0;
        }
        return Math.max(0, Math.min(rp.frames - 1, Math.round(t * rp.fps)));
    }

    private tAtX(canvas: HTMLCanvasElement, clientX: number): number {
        const rp = this.replay();
        const r = canvas.getBoundingClientRect();
        const w = r.width - M.left - M.right;
        const x = Math.max(0, Math.min(w, clientX - r.left - M.left));
        return rp ? (x / w) * rp.duration : 0;
    }

    onMove(ev: MouseEvent, chart: number): void {
        const canvas = ev.currentTarget as HTMLCanvasElement;
        const r = canvas.getBoundingClientRect();
        this.hover.set({
            chart,
            t: this.tAtX(canvas, ev.clientX),
            x: ev.clientX - r.left,
            y: ev.clientY - r.top,
        });
        this.draw();
    }

    onLeave(): void {
        this.hover.set(null);
        this.draw();
    }

    onClick(ev: MouseEvent): void {
        this.seek.emit(
            this.tAtX(ev.currentTarget as HTMLCanvasElement, ev.clientX),
        );
    }

    private draw(): void {
        const canvases = this.canvases();
        const series = this.series();
        const rp = this.replay();
        canvases.forEach((ref, ci) => {
            const canvas = ref.nativeElement;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = Math.max(1, canvas.clientWidth);
            const h = Math.max(1, canvas.clientHeight);
            if (
                canvas.width !== Math.round(w * dpr) ||
                canvas.height !== Math.round(h * dpr)
            ) {
                canvas.width = Math.round(w * dpr);
                canvas.height = Math.round(h * dpr);
            }
            const g = canvas.getContext("2d");
            if (!g) {
                return;
            }
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
            g.clearRect(0, 0, w, h);
            if (!rp || !series.length) {
                return;
            }
            const kind = CHARTS[ci].kind;
            let lo = Infinity;
            let hi = -Infinity;
            for (const s of series) {
                for (const v of s[kind]) {
                    lo = Math.min(lo, v);
                    hi = Math.max(hi, v);
                }
            }
            if (kind !== "q") {
                lo = Math.min(lo, 0);
                hi = Math.max(hi, 0);
            }
            if (hi - lo < 1e-6) {
                hi += 1;
                lo -= 1;
            }
            const pad = (hi - lo) * 0.06;
            lo -= pad;
            hi += pad;
            const pw = w - M.left - M.right;
            const ph = h - M.top - M.bottom;
            const X = (t: number) =>
                M.left + (t / Math.max(rp.duration, 1e-6)) * pw;
            const Y = (v: number) => M.top + (1 - (v - lo) / (hi - lo)) * ph;
            // grid and y labels (recessive)
            g.font = "11px system-ui, sans-serif";
            g.textBaseline = "middle";
            g.textAlign = "right";
            for (const v of niceTicks(lo, hi, 4)) {
                const y = Math.round(Y(v)) + 0.5;
                g.strokeStyle =
                    Math.abs(v) < 1e-9 && kind !== "q" ? ZERO : GRID;
                g.lineWidth = 1;
                g.beginPath();
                g.moveTo(M.left, y);
                g.lineTo(w - M.right, y);
                g.stroke();
                g.fillStyle = MUTED;
                g.fillText(formatTick(v), M.left - 6, y);
            }
            // x labels on every chart's bottom edge (seconds)
            g.textAlign = "center";
            g.textBaseline = "top";
            for (const t of niceTicks(0, rp.duration, 6)) {
                if (t < 0 || t > rp.duration + 1e-6) {
                    continue;
                }
                g.fillStyle = MUTED;
                g.fillText(`${formatTick(t)} s`, X(t), h - M.bottom + 4);
            }
            // the joints: 2 px lines
            series.forEach((s, i) => {
                const v = s[kind];
                g.strokeStyle = JOINT_COLORS[i];
                g.lineWidth = 2;
                g.lineJoin = "round";
                g.beginPath();
                for (let f = 0; f < v.length; f++) {
                    const x = X(f / rp.fps);
                    const y = Y(v[f]);
                    if (f === 0) {
                        g.moveTo(x, y);
                    } else {
                        g.lineTo(x, y);
                    }
                }
                g.stroke();
            });
            // playback cursor with a dot per joint, and the hover crosshair
            const cur = this.time();
            const f = this.frameAt(cur);
            const cx = Math.round(X(cur)) + 0.5;
            g.strokeStyle = TEXT;
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(cx, M.top);
            g.lineTo(cx, M.top + ph);
            g.stroke();
            series.forEach((s, i) => {
                g.fillStyle = JOINT_COLORS[i];
                g.strokeStyle = "#0b1a30";
                g.lineWidth = 2;
                g.beginPath();
                g.arc(cx, Y(s[kind][f]), 4, 0, Math.PI * 2);
                g.fill();
                g.stroke();
            });
            const hv = this.hover();
            if (hv && hv.chart === ci) {
                const hx = Math.round(X(hv.t)) + 0.5;
                g.strokeStyle = "rgba(223,229,238,0.55)";
                g.setLineDash([3, 3]);
                g.beginPath();
                g.moveTo(hx, M.top);
                g.lineTo(hx, M.top + ph);
                g.stroke();
                g.setLineDash([]);
            }
        });
    }
}

/** About n round tick values covering [lo, hi]. */
export function niceTicks(lo: number, hi: number, n: number): number[] {
    const span = hi - lo;
    if (!(span > 0) || !isFinite(span)) {
        return [lo];
    }
    const raw = span / Math.max(1, n);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step =
        [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ??
        10 * mag;
    const out: number[] = [];
    for (
        let v = Math.ceil(lo / step) * step;
        v <= hi + step * 1e-6;
        v += step
    ) {
        out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    }
    return out;
}

function formatTick(v: number): string {
    const a = Math.abs(v);
    if (a >= 1000) {
        return `${(v / 1000).toFixed(a >= 10000 ? 0 : 1)}k`;
    }
    return a >= 10 || a === 0 ? v.toFixed(0) : v.toFixed(1);
}
