import {
    ChangeDetectorRef,
    Component,
    ElementRef,
    OnDestroy,
    OnInit,
    Optional,
    ViewChild,
    ChangeDetectionStrategy,
} from "@angular/core";
import {FormControl, ReactiveFormsModule} from "@angular/forms";
import {Observable, Subscription, map} from "rxjs";
import {CameraSettings} from "../shared/types/camera-settings";
import {
    CameraService,
    CameraStatusResponse,
} from "../shared/services/camera.service";
import {MotorService} from "../shared/services/motor.service";
import {
    NgbDropdown,
    NgbDropdownToggle,
    NgbDropdownMenu,
    NgbDropdownButtonItem,
    NgbDropdownItem,
} from "@ng-bootstrap/ng-bootstrap/dropdown";
import {NgbPopover} from "@ng-bootstrap/ng-bootstrap/popover";
import {HorizontalSliderComponent} from "../sliders/horizontal-slider/horizontal-slider.component";
import {
    Detection,
    DetectionArray,
} from "../shared/ros-types/msg/detection-array";
import {ModelListComponent} from "./model-list/model-list.component";
import {
    GAZE_MODEL_ID,
    HAND_MODEL_IDS,
    boxRule,
    HEAD_POSE_MODEL_ID,
    LabelScalar,
    labelScalars,
    topologyConnections,
} from "./detection-topology";

interface DetectionLayer {
    modelId: string;
    color: string;
    message?: DetectionArray;
    /** Times this layer accepted a result. Empty and incomplete hands do not increment. */
    appliedUpdates: number;
    /** Circles the current message actually draws. Not a model-wide constant. */
    renderedKeypoints: number;
    /** Connecting lines the current message actually draws. */
    renderedConnections: number;
    sourceSequence?: number;
    sourceStampMs?: number;
}

interface PendingDetection {
    message: DetectionArray;
    sequence: number;
    stampMs: number;
}

interface OverlayKeypoint {
    name: string;
    x: number;
    y: number;
}

interface OverlayAnchor {
    x: number;
    y: number;
}

interface OverlayConnection {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

interface OverlayScalar {
    name: string;
    value: number;
}

interface OverlayAxis extends OverlayConnection {
    color: string;
}

/** Scalars the models publish in degrees: head pose angles and gaze angles. */
const DEGREE_SCALAR_NAMES = ["yaw", "pitch", "roll", "gaze_yaw", "gaze_pitch"];

/**
 * The MJPEG <img> fires its DOM load event only once, when the stream starts,
 * so the camera frames shown in the diagnostic badge are counted from the
 * frame sequence of GET /api/camera/status while the stream is live.
 */
export const CAMERA_STATUS_POLL_MS = 1000;

/** One status sample may cover a burst; older frames fall out of the 5s window anyway. */
const MAX_FRAMES_PER_CAMERA_STATUS_SAMPLE = 120;

@Component({
    selector: "app-vision",
    templateUrl: "./vision.component.html",
    styleUrls: ["./vision.component.scss"],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ReactiveFormsModule,
        NgbDropdown,
        NgbDropdownToggle,
        NgbDropdownMenu,
        NgbDropdownButtonItem,
        NgbDropdownItem,
        NgbPopover,
        HorizontalSliderComponent,
        ModelListComponent,
    ],
})
export class VisionComponent implements OnInit, OnDestroy {
    private static readonly DETECTION_STALE_MS = 1500;
    private static readonly DIAGNOSTIC_WINDOW_MS = 5000;
    private static readonly DEFAULT_REFRESH_RATE_SECONDS = 0.1;
    private static readonly HAND_KEYPOINT_COUNT = 21;
    /**
     * Gaze ray length, as a share of the shortest side of the face box: long
     * enough to read as a direction, short enough to stay next to the face.
     */
    private static readonly GAZE_RAY_SCALE = 0.5;
    private static readonly RECONFIGURING_TIMEOUT_MS = 8000;

    @ViewChild("videobox") videoBox?: ElementRef;
    @ViewChild("refreshRate") refreshRateSlider!: ElementRef;
    @ViewChild("qualityFactor") qualityFactorSlider!: ElementRef;
    qualityReceiver$!: Observable<number[]>;
    refreshRateReceiver$!: Observable<number[]>;
    isLoading = false;
    cameraReconfiguring = false;
    cameraErrorDetail: string | null = null;
    toggleCamera = new FormControl(false);

    /**
     * True once ngOnInit started the camera for this visit. The stored settings may still say the
     * camera is inactive while the page shows a live picture, so the toggle has to follow what the
     * user actually sees.
     */
    private cameraStartedOnEntry = false;
    imageSrc!: string;
    selectedSize!: string;
    cameraActiveIcon =
        "M880-275 720-435v111L244-800h416q24 0 42 18t18 42v215l160-160v410ZM848-27 39-836l42-42L890-69l-42 42ZM159-800l561 561v19q0 24-18 42t-42 18H140q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h19Z";

    cameraSettings: CameraSettings | undefined;
    cameraReceiverSubscription?: Subscription;
    cameraSettingsSubscription?: Subscription;
    detectionSubscription?: Subscription;
    detectionModelsSubscription?: Subscription;
    detectionClearSubscription?: Subscription;
    connectionStatusSubscription?: Subscription;
    detectionLayers = new Map<string, DetectionLayer>();
    detectionModels: DetectionLayer[] = [];
    cameraFramesLastWindow = 0;
    detectionMessagesLastWindow = 0;
    rosbridgeConnected = false;
    modelListCollapsed = false;
    zoomLevel = 1;
    readonly minZoom = 1;
    readonly maxZoom = 3;
    readonly zoomStep = 0.5;
    headPanCentideg = 0;
    headTiltCentideg = 0;
    readonly headStepCentideg = 1000;
    private headPanSubscription?: Subscription;
    private headTiltSubscription?: Subscription;
    private detectionExpiryTimers = new Map<
        string,
        ReturnType<typeof setTimeout>
    >();
    private cameraFrameTimes: number[] = [];
    private detectionMessageTimes: number[] = [];
    private diagnosticTimer?: ReturnType<typeof setTimeout>;
    private displayRefreshTimer?: ReturnType<typeof setTimeout>;
    private detectionFrame?: number;
    private pendingCameraFrame?: string;
    private pendingDetections = new Map<string, PendingDetection>();
    private nextDetectionSequence = 0;
    private imageIsLive = false;
    private reconfiguringTimer?: ReturnType<typeof setTimeout>;
    private statusPollTimer?: ReturnType<typeof setTimeout>;
    private statusPollingActive = false;
    private statusPollInFlight = false;
    private statusPollGeneration = 0;
    /** Last `sequence` seen on /api/camera/status; undefined until the first sample. */
    private lastStatusSequence?: number;
    private lastStatusSampleAt?: number;

    /** Hand results written onto hand layers. Camera redraws do not increment this. */
    get appliedHandUpdates(): number {
        return this.handLayers().reduce(
            (total, layer) => total + layer.appliedUpdates,
            0,
        );
    }

    /** Keypoints drawn on hand layers for the message currently applied there. */
    get renderedHandKeypoints(): number {
        return this.handLayers().reduce(
            (total, layer) => total + layer.renderedKeypoints,
            0,
        );
    }

    get visibleDetectionLayers(): DetectionLayer[] {
        if (!this.imageIsLive) return [];
        return this.detectionModels.filter(
            (layer) => layer.message !== undefined,
        );
    }

    zoomIn(): void {
        this.zoomLevel = Math.min(
            this.maxZoom,
            +(this.zoomLevel + this.zoomStep).toFixed(2),
        );
        this.changeDetectorRef.markForCheck();
    }

    zoomOut(): void {
        this.zoomLevel = Math.max(
            this.minZoom,
            +(this.zoomLevel - this.zoomStep).toFixed(2),
        );
        this.changeDetectorRef.markForCheck();
    }

    resetZoom(): void {
        this.zoomLevel = 1;
        this.changeDetectorRef.markForCheck();
    }

    nudgeHead(direction: "left" | "right" | "up" | "down" | "center"): void {
        switch (direction) {
            case "left":
                this.headPanCentideg = Math.max(
                    -9000,
                    this.headPanCentideg - this.headStepCentideg,
                );
                this.motorService?.setPosition(
                    "turn_head_motor",
                    this.headPanCentideg,
                );
                break;
            case "right":
                this.headPanCentideg = Math.min(
                    9000,
                    this.headPanCentideg + this.headStepCentideg,
                );
                this.motorService?.setPosition(
                    "turn_head_motor",
                    this.headPanCentideg,
                );
                break;
            case "up":
                this.headTiltCentideg = Math.min(
                    4500,
                    this.headTiltCentideg + this.headStepCentideg,
                );
                this.motorService?.setPosition(
                    "tilt_forward_motor",
                    this.headTiltCentideg,
                );
                break;
            case "down":
                this.headTiltCentideg = Math.max(
                    -4500,
                    this.headTiltCentideg - this.headStepCentideg,
                );
                this.motorService?.setPosition(
                    "tilt_forward_motor",
                    this.headTiltCentideg,
                );
                break;
            case "center":
                this.headPanCentideg = 0;
                this.headTiltCentideg = 0;
                this.motorService?.setPosition("turn_head_motor", 0);
                this.motorService?.setPosition("tilt_forward_motor", 0);
                break;
        }
    }

    toggleModelList(): void {
        this.modelListCollapsed = !this.modelListCollapsed;
    }

    isModelListVisible(): boolean {
        return !this.modelListCollapsed;
    }

    constructor(
        private cameraService: CameraService,
        private changeDetectorRef: ChangeDetectorRef,
        @Optional() private motorService?: MotorService,
    ) {
        this.subscribeCameraSettings();
    }

    ngOnInit(): void {
        this.startCamera();
        // Entering the page starts the camera, so the picture is live immediately. Mirror that in the
        // toggle instead of the stored settings, which left a running video looking switched off.
        this.cameraStartedOnEntry = true;
        if (this.cameraSettings) {
            this.cameraSettings.isActive = true;
        }
        this.toggleCamera.setValue(true);
        this.cameraReceiverSubscription =
            this.cameraService.cameraReciver$.subscribe((message) => {
                this.receiveCameraFrame(message);
            });
        this.detectionModelsSubscription =
            this.cameraService.detectionModelsReceiver$.subscribe((models) =>
                this.updateDetectionModels(models),
            );
        this.detectionSubscription =
            this.cameraService.detectionReceiver$.subscribe((message) =>
                this.updateDetections(message),
            );
        this.detectionClearSubscription =
            this.cameraService.detectionClearReceiver$.subscribe((modelId) =>
                this.clearDetections(modelId),
            );
        this.qualityReceiver$ =
            this.cameraService.rosCameraQualityFactorReceiver.pipe(
                map((n) => [n]),
            );
        this.refreshRateReceiver$ = this.cameraService.cameraSettings.pipe(
            map((settings) => [
                settings.refreshRate ??
                    VisionComponent.DEFAULT_REFRESH_RATE_SECONDS,
            ]),
        );
        this.connectionStatusSubscription =
            this.cameraService.connectionStatus$.subscribe((connected) => {
                this.rosbridgeConnected = connected;
                this.changeDetectorRef.markForCheck();
            });
        if (this.motorService) {
            this.headPanSubscription = this.motorService
                .getPositionObservable("turn_head_motor")
                .subscribe((position) => {
                    this.headPanCentideg = position;
                    this.changeDetectorRef.markForCheck();
                });
            this.headTiltSubscription = this.motorService
                .getPositionObservable("tilt_forward_motor")
                .subscribe((position) => {
                    this.headTiltCentideg = position;
                    this.changeDetectorRef.markForCheck();
                });
        }
    }

    ngOnDestroy(): void {
        this.cameraReceiverSubscription?.unsubscribe();
        this.cameraSettingsSubscription?.unsubscribe();
        this.detectionSubscription?.unsubscribe();
        this.detectionModelsSubscription?.unsubscribe();
        this.detectionClearSubscription?.unsubscribe();
        this.connectionStatusSubscription?.unsubscribe();
        this.headPanSubscription?.unsubscribe();
        this.headTiltSubscription?.unsubscribe();
        this.clearCameraReconfiguring();
        this.clearDisplayRefreshTimer();
        this.clearDetectionFlushTimer();
        this.pendingCameraFrame = undefined;
        this.pendingDetections.clear();
        this.clearDetections();
        this.stopCamera();
        if (this.cameraSettings) this.cameraSettings.isActive = false;
    }

    setResolution(
        width: number,
        height: number,
        resolution: string,
        publish: boolean = true,
    ): void {
        const settings = this.cameraSettings;
        const resolutionChanged =
            settings === undefined ||
            settings.resolution !== resolution ||
            settings.resX !== width ||
            settings.resY !== height;
        if (publish && resolutionChanged) {
            this.markCameraReconfiguring();
        }
        this.setSize(width, height, resolution, publish);
    }

    setSize(
        width: number,
        height: number,
        resolution: string,
        publish: boolean = true,
    ) {
        this.cameraSettings!.resX = width;
        this.cameraSettings!.resY = height;

        this.videoBox?.nativeElement.style.setProperty(
            "max-height",
            height + "px",
        );
        this.cameraSettings!.resolution = resolution;
        this.selectedSize = height + "px" + "(" + resolution + ")";
        if (publish) {
            this.isLoading = true;
            this.cameraService.setPreviewSize(width, height);
            setTimeout(() => {
                this.isLoading = false; // Stop the spinner
                this.changeDetectorRef.markForCheck();
            }, 1500);
        }
        this.publishCameraSettings(this.cameraSettings!);
    }

    startCamera() {
        this.cameraErrorDetail = null;
        this.cameraService.startCamera();
        this.imageSrc = this.cameraService.streamUrl();
        this.imageIsLive = true;
        this.startStatusPolling();
        this.changeDetectorRef.markForCheck();
    }

    retryCameraStream(): void {
        this.cameraErrorDetail = null;
        this.cameraService.startCamera();
        this.imageSrc = this.cameraService.streamUrl(Date.now());
        this.imageIsLive = true;
        this.startStatusPolling();
        this.changeDetectorRef.markForCheck();
    }

    stopCamera() {
        this.cameraService.stopCamera();
        this.pendingCameraFrame = undefined;
        this.pendingDetections.clear();
        this.clearDisplayRefreshTimer();
        this.clearDetectionFlushTimer();
        this.clearStatusPolling();
        this.clearDiagnostics();
        this.cameraErrorDetail = null;
        this.imageSrc = "../../assets/camera-placeholder.jpg";
        this.imageIsLive = false;
        this.clearDetections();
    }

    onMjpegLoad(): void {
        this.clearCameraReconfiguring();
        this.cameraErrorDetail = null;
        this.onStreamLoad();
    }

    onStreamLoad() {
        if (
            !this.imageSrc ||
            this.imageSrc.includes("camera-placeholder") ||
            this.imageSrc.includes("camera-error")
        ) {
            return;
        }
        this.imageIsLive = true;
        this.cameraFrameTimes.push(Date.now());
        this.updateDiagnostics();
        this.changeDetectorRef.markForCheck();
    }

    onStreamError() {
        if (!this.imageSrc || this.imageSrc.includes("camera-placeholder")) {
            return;
        }
        this.pendingCameraFrame = undefined;
        this.pendingDetections.clear();
        this.clearDisplayRefreshTimer();
        this.clearDetectionFlushTimer();
        this.clearStatusPolling();
        this.imageSrc = "../../assets/camera-error-image.svg";
        this.imageIsLive = false;
        this.clearDetections();
        this.clearCameraFrameDiagnostics();
        this.cameraService.getCameraStatus().subscribe((status) => {
            if (!status) {
                this.cameraErrorDetail =
                    "Camera service is unreachable (ros-camera container not responding).";
            } else if (status.usbDevicePresent === false) {
                this.cameraErrorDetail =
                    status.lastError ||
                    "No OAK-D Lite camera detected on the USB bus. Check the camera USB cable.";
            } else if (status.lastError) {
                this.cameraErrorDetail = `Camera pipeline error: ${status.lastError}`;
            } else {
                this.cameraErrorDetail =
                    "Camera stream is currently unavailable.";
            }
            this.changeDetectorRef.markForCheck();
        });
    }

    keypoints(detection: Detection): OverlayKeypoint[] {
        const count = Math.min(
            detection.keypoint_x.length,
            detection.keypoint_y.length,
        );
        return Array.from({length: count}, (_, index) => ({
            name: detection.keypoint_names[index] ?? `Landmark ${index + 1}`,
            x: detection.keypoint_x[index],
            y: detection.keypoint_y[index],
        })).filter(
            (keypoint) =>
                Number.isFinite(keypoint.x) && Number.isFinite(keypoint.y),
        );
    }

    showsBox(modelId: string, detection: Detection): boolean {
        const rule = boxRule(modelId);
        if (rule === "none") return false;
        if (rule === "skeleton" && this.keypoints(detection).length > 0) {
            return false;
        }
        return (
            detection.x_max > detection.x_min &&
            detection.y_max > detection.y_min
        );
    }

    labelAnchor(detection: Detection): OverlayAnchor {
        const keypoint = this.keypoints(detection)[0];
        if (keypoint) {
            return {x: keypoint.x + 6, y: keypoint.y - 6};
        }
        return {x: detection.x_min + 4, y: detection.y_min + 18};
    }

    connections(modelId: string, detection: Detection): OverlayConnection[] {
        return topologyConnections(modelId, this.keypoints(detection));
    }

    /** Scalars drawn below the box: the ones the label does not carry. */
    scalars(modelId: string, detection: Detection): OverlayScalar[] {
        const onLabel = new Set(
            labelScalars(modelId).map((scalar) => scalar.name),
        );
        return this.allScalars(detection).filter(
            (scalar) => !onLabel.has(scalar.name),
        );
    }

    private allScalars(detection: Detection): OverlayScalar[] {
        const count = Math.min(
            detection.scalar_names.length,
            detection.scalar_values.length,
        );
        return Array.from({length: count}, (_, index) => ({
            name: detection.scalar_names[index],
            value: detection.scalar_values[index],
        })).filter(
            (scalar) => scalar.name.length > 0 && Number.isFinite(scalar.value),
        );
    }

    scalarLabel(scalar: OverlayScalar): string {
        const unit = DEGREE_SCALAR_NAMES.includes(scalar.name) ? "°" : "";
        return `${scalar.name}: ${scalar.value.toFixed(1)}${unit}`;
    }

    headPoseAxes(modelId: string, detection: Detection): OverlayAxis[] {
        if (modelId !== HEAD_POSE_MODEL_ID) return [];

        const angles = new Map(
            this.allScalars(detection).map((scalar) => [
                scalar.name,
                scalar.value,
            ]),
        );
        const yaw = angles.get("yaw");
        const pitch = angles.get("pitch");
        const roll = angles.get("roll");
        if (yaw === undefined || pitch === undefined || roll === undefined) {
            return [];
        }

        const originX = (detection.x_min + detection.x_max) / 2;
        const originY = (detection.y_min + detection.y_max) / 2;
        const size =
            Math.min(
                detection.x_max - detection.x_min,
                detection.y_max - detection.y_min,
            ) * 0.25;
        if (!Number.isFinite(size) || size <= 0) return [];

        const radians = Math.PI / 180;
        const sinY = Math.sin(yaw * radians);
        const sinP = Math.sin(pitch * radians);
        const sinR = Math.sin(roll * radians);
        const cosY = Math.cos(yaw * radians);
        const cosP = Math.cos(pitch * radians);
        const cosR = Math.cos(roll * radians);

        // Projection from Luxonis' head-posture/gaze reference overlay.
        return [
            {
                x1: originX,
                y1: originY,
                x2: originX + size * (cosR * cosY + sinY * sinP * sinR),
                y2: originY + size * cosP * sinR,
                color: "#ff0000",
            },
            {
                x1: originX,
                y1: originY,
                x2: originX + size * (cosR * sinY * sinP + cosY * sinR),
                y2: originY - size * cosP * cosR,
                color: "#00ff00",
            },
            {
                x1: originX,
                y1: originY,
                x2: originX + size * sinY * cosP,
                y2: originY + size * sinP,
                color: "#0000ff",
            },
        ];
    }

    /**
     * Ray from the face centre along the gaze direction, in image pixels.
     *
     * The gaze model publishes no keypoints, only its face box and the gaze as
     * yaw and pitch in degrees (face_crop.py translate_gaze), so the direction
     * vector is rebuilt from the two angles and projected onto the image, whose
     * y axis grows downwards while a positive pitch looks upwards.
     */
    gazeRay(
        modelId: string,
        detection: Detection,
    ): OverlayConnection | undefined {
        if (modelId !== GAZE_MODEL_ID) return undefined;

        const angles = new Map(
            this.scalars(modelId, detection).map((scalar) => [
                scalar.name,
                scalar.value,
            ]),
        );
        const yaw = angles.get("gaze_yaw");
        const pitch = angles.get("gaze_pitch");
        if (yaw === undefined || pitch === undefined) return undefined;

        const originX = (detection.x_min + detection.x_max) / 2;
        const originY = (detection.y_min + detection.y_max) / 2;
        const length =
            Math.min(
                detection.x_max - detection.x_min,
                detection.y_max - detection.y_min,
            ) * VisionComponent.GAZE_RAY_SCALE;
        if (!Number.isFinite(length) || length <= 0) return undefined;

        const radians = Math.PI / 180;
        return {
            x1: originX,
            y1: originY,
            x2:
                originX +
                length * Math.sin(yaw * radians) * Math.cos(pitch * radians),
            y2: originY - length * Math.sin(pitch * radians),
        };
    }

    detectionLabel(modelId: string, detection: Detection): string {
        const percentage = Number.isFinite(detection.score)
            ? ` ${Math.round(detection.score * 100)}%`
            : "";
        const promoted = labelScalars(modelId)
            .map((scalar) => this.labelScalarText(detection, scalar))
            .filter((text): text is string => text !== undefined);
        return [`${detection.label}${percentage}`, ...promoted].join(" | ");
    }

    private labelScalarText(
        detection: Detection,
        scalar: LabelScalar,
    ): string | undefined {
        const value = this.scalarValue(detection, scalar.name);
        if (value === undefined) return undefined;
        return `${scalar.name} ${value.toFixed(scalar.digits)}`;
    }

    /** Scalars are parallel arrays, so a value is only valid via its name. */
    private scalarValue(
        detection: Detection,
        name: string,
    ): number | undefined {
        const index = detection.scalar_names.indexOf(name);
        if (index < 0) return undefined;
        const value = detection.scalar_values[index];
        return Number.isFinite(value) ? value : undefined;
    }

    private updateDetectionModels(modelIds: string[]) {
        const availableModels = new Set(modelIds);
        for (const modelId of modelIds) {
            this.ensureDetectionLayer(modelId);
        }
        this.detectionModels = [...this.detectionLayers.values()].filter(
            (layer) => availableModels.has(layer.modelId),
        );
        for (const modelId of this.pendingDetections.keys()) {
            if (!availableModels.has(modelId)) {
                this.pendingDetections.delete(modelId);
            }
        }
        this.changeDetectorRef.markForCheck();
    }

    private updateDetections(message: DetectionArray) {
        this.detectionMessageTimes.push(Date.now());
        this.updateDiagnostics();
        if (
            !message.model_id ||
            message.frame_width <= 0 ||
            message.frame_height <= 0
        ) {
            return;
        }

        this.pendingDetections.set(message.model_id, {
            message,
            sequence: ++this.nextDetectionSequence,
            stampMs: Date.now(),
        });
        this.scheduleDetectionFlush();
    }

    private ensureDetectionLayer(modelId: string): DetectionLayer {
        let layer = this.detectionLayers.get(modelId);
        if (!layer) {
            layer = {
                modelId,
                color: this.modelColor(modelId),
                appliedUpdates: 0,
                renderedKeypoints: 0,
                renderedConnections: 0,
            };
            this.detectionLayers.set(modelId, layer);
        }
        return layer;
    }

    private clearDetections(modelId?: string) {
        const modelIds = modelId ? [modelId] : [...this.detectionLayers.keys()];
        for (const id of modelIds) {
            this.pendingDetections.delete(id);
            const layer = this.detectionLayers.get(id);
            if (layer) {
                layer.message = undefined;
                layer.renderedKeypoints = 0;
                layer.renderedConnections = 0;
            }
            const timer = this.detectionExpiryTimers.get(id);
            if (timer !== undefined) clearTimeout(timer);
            this.detectionExpiryTimers.delete(id);
        }
        this.changeDetectorRef.markForCheck();
    }

    private modelColor(modelId: string): string {
        let hash = 0;
        for (const character of modelId) {
            hash = (hash * 31 + character.charCodeAt(0)) % 360;
        }
        return `hsl(${hash}, 85%, 55%)`;
    }

    toggleCameraState() {
        // The user takes over here: from now on the stored settings decide again, instead of the
        // "page started the camera" state forced on entry.
        this.cameraStartedOnEntry = false;
        if (!this.cameraSettings!.isActive) {
            this.startCamera();
        } else {
            this.stopCamera();
        }
        this.cameraSettings!.isActive = !this.cameraSettings!.isActive;
        this.changeCameraIcon();
        this.publishCameraSettings(this.cameraSettings!);
    }

    changeCameraIcon() {
        if (this.cameraSettings!.isActive) {
            this.cameraActiveIcon =
                "M140-160q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h520q24 0 42 18t18 42v215l160-160v410L720-435v215q0 24-18 42t-42 18H140Z";
        } else {
            this.cameraActiveIcon =
                "M880-275 720-435v111L244-800h416q24 0 42 18t18 42v215l160-160v410ZM848-27 39-836l42-42L890-69l-42 42ZM159-800l561 561v19q0 24-18 42t-42 18H140q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h19Z";
        }
    }

    updateRefreshRateLabel(sliderNumber: number) {
        this.cameraSettings!.refreshRate = sliderNumber;
        this.clearDisplayRefreshTimer();
        if (this.pendingCameraFrame !== undefined) {
            this.scheduleDisplayFlush();
        }
    }

    updateQualityFactorLabel(sliderNumber: number) {
        this.cameraSettings!.qualityFactor = sliderNumber;
    }

    removeCssClass() {
        const videoSettingsButton = document.getElementById("videosettings");
        videoSettingsButton?.classList.remove("showPopover");
    }

    addCssClass() {
        const videoSettingsButton = document.getElementById("videosettings");
        videoSettingsButton?.classList.add("showPopover");
    }

    subscribeCameraSettings() {
        this.cameraSettingsSubscription =
            this.cameraService.cameraSettings.subscribe(
                (message: CameraSettings) => {
                    if (this.cameraStartedOnEntry) {
                        message.isActive = true;
                    }
                    this.cameraSettings = message;
                    this.toggleCamera.setValue(message.isActive ?? false);
                    this.changeDetectorRef.markForCheck();
                },
            );
    }

    publishCameraSettings(cameraSettings: CameraSettings) {
        this.cameraService.publishCameraSettings(cameraSettings);
    }

    updateCameraSettings(): void {
        this.markCameraReconfiguring();
    }

    qualityControlPublish = (formControlValue: number) => {
        this.updateCameraSettings();
        this.cameraService.qualityControlPublish(formControlValue);
    };

    refreshRatePublish = (formControlValue: number) => {
        this.updateCameraSettings();
        this.cameraService.refreshRatePublish(formControlValue);
    };

    markCameraReconfiguring(): void {
        this.cameraReconfiguring = true;
        if (this.reconfiguringTimer !== undefined) {
            clearTimeout(this.reconfiguringTimer);
        }
        this.reconfiguringTimer = setTimeout(
            () => this.clearCameraReconfiguring(),
            VisionComponent.RECONFIGURING_TIMEOUT_MS,
        );
        this.changeDetectorRef.markForCheck();
    }

    clearCameraReconfiguring(): void {
        this.cameraReconfiguring = false;
        if (this.reconfiguringTimer !== undefined) {
            clearTimeout(this.reconfiguringTimer);
            this.reconfiguringTimer = undefined;
        }
        this.changeDetectorRef.markForCheck();
    }

    private receiveCameraFrame(message: string) {
        this.cameraFrameTimes.push(Date.now());
        this.updateDiagnostics();

        if (message.startsWith("Camera not available")) {
            this.pendingCameraFrame = undefined;
            this.pendingDetections.clear();
            this.clearDisplayRefreshTimer();
            this.clearDetectionFlushTimer();
            this.clearStatusPolling();
            this.imageSrc = "../../assets/camera-error-image.svg";
            this.imageIsLive = false;
            this.clearDetections();
            this.clearCameraFrameDiagnostics();
            return;
        }

        if (this.cameraReconfiguring) {
            this.clearCameraReconfiguring();
        }
        this.pendingCameraFrame = "data:image/jpeg;base64," + message;
        this.scheduleDisplayFlush();
    }

    private scheduleDisplayFlush() {
        if (this.displayRefreshTimer !== undefined) return;
        this.flushPendingDisplay();
        this.displayRefreshTimer = setTimeout(() => {
            this.displayRefreshTimer = undefined;
            if (this.pendingCameraFrame !== undefined) {
                this.scheduleDisplayFlush();
            }
        }, this.displayRefreshDelayMs());
    }

    /**
     * Paint the latest pending result on the next animation frame.
     * Arrivals that land while that frame is already scheduled replace the
     * pending message, so a faster source does not build a backlog. A result
     * every ~98ms is its own frame; it is not held for a 100ms trailing timer.
     */
    private scheduleDetectionFlush() {
        if (this.detectionFrame !== undefined) return;
        this.detectionFrame = requestAnimationFrame(() => {
            this.detectionFrame = undefined;
            this.flushDetections();
        });
    }

    private flushPendingDisplay() {
        if (this.pendingCameraFrame !== undefined) {
            this.imageSrc = this.pendingCameraFrame;
            this.pendingCameraFrame = undefined;
            this.imageIsLive = true;
        }
        this.changeDetectorRef.markForCheck();
    }

    private flushDetections() {
        if (this.pendingDetections.size === 0) return;
        for (const [modelId, pending] of this.pendingDetections) {
            const message = pending.message;
            const layer = this.ensureDetectionLayer(modelId);
            layer.message = message;
            layer.sourceSequence = pending.sequence;
            layer.sourceStampMs = pending.stampMs;
            if (!this.detectionModels.includes(layer)) {
                this.detectionModels = [...this.detectionModels, layer];
            }
            const geometry = this.renderedGeometry(modelId, message);
            layer.renderedKeypoints = geometry.keypoints;
            layer.renderedConnections = geometry.connections;
            const oldTimer = this.detectionExpiryTimers.get(modelId);
            if (oldTimer !== undefined) clearTimeout(oldTimer);
            this.detectionExpiryTimers.set(
                modelId,
                setTimeout(
                    () => this.clearDetections(modelId),
                    VisionComponent.DETECTION_STALE_MS,
                ),
            );
            const countable =
                message.detections.length > 0 &&
                (!this.isHandModel(modelId) ||
                    this.isHandResult(modelId, message));
            if (countable) layer.appliedUpdates += 1;
        }
        this.pendingDetections.clear();
        this.changeDetectorRef.markForCheck();
    }

    private renderedGeometry(
        modelId: string,
        message: DetectionArray,
    ): {keypoints: number; connections: number} {
        let keypoints = 0;
        let connections = 0;
        for (const detection of message.detections) {
            keypoints += this.keypoints(detection).length;
            connections += this.connections(modelId, detection).length;
        }
        return {keypoints, connections};
    }

    handAppliedUpdates(layer: DetectionLayer): number | null {
        return this.isHandModel(layer.modelId) ? layer.appliedUpdates : null;
    }

    handRenderedKeypoints(layer: DetectionLayer): number | null {
        return this.isHandModel(layer.modelId) ? layer.renderedKeypoints : null;
    }

    private handLayers(): DetectionLayer[] {
        return [...this.detectionLayers.values()].filter((layer) =>
            this.isHandModel(layer.modelId),
        );
    }

    private isHandModel(modelId: string): boolean {
        return HAND_MODEL_IDS.includes(modelId);
    }

    private isHandResult(modelId: string, message: DetectionArray): boolean {
        if (!this.isHandModel(modelId)) return false;
        return message.detections.some((detection) => {
            const points = this.keypoints(detection);
            return (
                points.length === VisionComponent.HAND_KEYPOINT_COUNT &&
                detection.keypoint_z.length ===
                    VisionComponent.HAND_KEYPOINT_COUNT
            );
        });
    }

    private displayRefreshDelayMs(): number {
        const refreshRate = this.cameraSettings?.refreshRate;
        const seconds =
            refreshRate !== undefined && refreshRate > 0
                ? refreshRate
                : VisionComponent.DEFAULT_REFRESH_RATE_SECONDS;
        return seconds * 1000;
    }

    private clearDisplayRefreshTimer() {
        if (this.displayRefreshTimer !== undefined) {
            clearTimeout(this.displayRefreshTimer);
            this.displayRefreshTimer = undefined;
        }
    }

    private clearDetectionFlushTimer() {
        if (this.detectionFrame !== undefined) {
            cancelAnimationFrame(this.detectionFrame);
            this.detectionFrame = undefined;
        }
    }

    /**
     * The MJPEG <img> load event fires once, when the stream starts, so from
     * then on the frame count comes from the frame sequence the camera service
     * reports on /api/camera/status.
     */
    private startStatusPolling(): void {
        // A restarted stream gets a fresh loop, anchored on its own sequence.
        this.clearStatusPolling();
        this.statusPollingActive = true;
        this.pollCameraStatus();
    }

    private pollCameraStatus(): void {
        if (!this.statusPollingActive || this.statusPollInFlight) return;
        this.statusPollInFlight = true;
        const generation = this.statusPollGeneration;
        // One sample per poll: an overlapping response is dropped instead of
        // counting the same sequence twice.
        const finish = (status: CameraStatusResponse | null) => {
            if (generation !== this.statusPollGeneration) return;
            this.statusPollInFlight = false;
            if (!this.statusPollingActive) return;
            this.applyCameraStatus(status);
            this.scheduleStatusPoll();
        };
        this.cameraService.getCameraStatus().subscribe({
            next: finish,
            error: () => finish(null),
        });
    }

    private scheduleStatusPoll(): void {
        if (!this.statusPollingActive) return;
        if (this.statusPollTimer !== undefined) {
            clearTimeout(this.statusPollTimer);
        }
        this.statusPollTimer = setTimeout(() => {
            this.statusPollTimer = undefined;
            this.pollCameraStatus();
        }, CAMERA_STATUS_POLL_MS);
    }

    private applyCameraStatus(status: CameraStatusResponse | null): void {
        if (!status) {
            // Service unreachable: there is no sequence to follow, and the
            // counts already collected age out of the window on their own.
            this.resetStatusSequence();
            return;
        }
        if (
            status.available !== true ||
            !Number.isFinite(status.sequence) ||
            !this.imageIsLive
        ) {
            this.resetStatusSequence();
            // The HTTP stream has no load events after the first one, so a
            // camera that reports itself unavailable cannot have produced the
            // frames counted from its sequence. Base64 frames from rosbridge
            // keep their own count.
            if (!this.imageSrc?.startsWith("data:image")) {
                this.clearCameraFrameDiagnostics();
            }
            return;
        }

        const sequence = status.sequence;
        const now = Date.now();
        if (this.lastStatusSequence === undefined) {
            // First sample only anchors the counter: frames produced before the
            // poll started are not "frames in the last 5s".
            this.lastStatusSequence = sequence;
        } else if (sequence > this.lastStatusSequence) {
            const delta = Math.min(
                sequence - this.lastStatusSequence,
                MAX_FRAMES_PER_CAMERA_STATUS_SAMPLE,
            );
            this.pushCameraFrameTimes(
                delta,
                this.lastStatusSampleAt ?? now,
                now,
            );
            this.lastStatusSequence = sequence;
        } else if (sequence < this.lastStatusSequence) {
            // The camera node restarted and counts from zero again.
            this.lastStatusSequence = sequence;
        }
        this.lastStatusSampleAt = now;
        this.updateDiagnostics();
        this.changeDetectorRef.markForCheck();
    }

    /** Spread a burst over the sampling interval so the window drains evenly. */
    private pushCameraFrameTimes(
        delta: number,
        since: number,
        now: number,
    ): void {
        const span = Math.max(0, now - since);
        for (let index = 0; index < delta; index += 1) {
            const offset = span === 0 ? 0 : (span * (index + 1)) / delta;
            this.cameraFrameTimes.push(Math.round(since + offset));
        }
    }

    private resetStatusSequence(): void {
        this.lastStatusSequence = undefined;
        this.lastStatusSampleAt = undefined;
    }

    private clearStatusPolling(): void {
        this.statusPollingActive = false;
        this.statusPollGeneration += 1;
        this.statusPollInFlight = false;
        this.resetStatusSequence();
        if (this.statusPollTimer !== undefined) {
            clearTimeout(this.statusPollTimer);
            this.statusPollTimer = undefined;
        }
    }

    private clearCameraFrameDiagnostics(): void {
        this.cameraFrameTimes = [];
        this.updateDiagnostics();
        this.changeDetectorRef.markForCheck();
    }

    private clearDiagnostics() {
        if (this.diagnosticTimer !== undefined) {
            clearTimeout(this.diagnosticTimer);
            this.diagnosticTimer = undefined;
        }
        this.cameraFrameTimes = [];
        this.detectionMessageTimes = [];
        this.cameraFramesLastWindow = 0;
        this.detectionMessagesLastWindow = 0;
    }

    private updateDiagnostics() {
        const now = Date.now();
        const cutoff = now - VisionComponent.DIAGNOSTIC_WINDOW_MS;
        this.cameraFrameTimes = this.cameraFrameTimes.filter(
            (timestamp) => timestamp >= cutoff,
        );
        this.detectionMessageTimes = this.detectionMessageTimes.filter(
            (timestamp) => timestamp >= cutoff,
        );
        this.cameraFramesLastWindow = this.cameraFrameTimes.length;
        this.detectionMessagesLastWindow = this.detectionMessageTimes.length;

        if (
            this.diagnosticTimer === undefined &&
            (this.cameraFrameTimes.length > 0 ||
                this.detectionMessageTimes.length > 0)
        ) {
            const oldestTimestamp = Math.min(
                this.cameraFrameTimes[0] ?? Number.POSITIVE_INFINITY,
                this.detectionMessageTimes[0] ?? Number.POSITIVE_INFINITY,
            );
            this.diagnosticTimer = setTimeout(
                () => {
                    this.diagnosticTimer = undefined;
                    this.updateDiagnostics();
                    this.changeDetectorRef.markForCheck();
                },
                Math.max(
                    0,
                    oldestTimestamp +
                        VisionComponent.DIAGNOSTIC_WINDOW_MS -
                        now +
                        1,
                ),
            );
        }
    }
}
