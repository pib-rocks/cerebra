import "@pib/robot-view";

import {
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    CUSTOM_ELEMENTS_SCHEMA,
    ElementRef,
    OnDestroy,
    ViewChild,
} from "@angular/core";
import {Subscription} from "rxjs";
import {CommandRequestDetail, PibRobotView} from "@pib/robot-view";
import {RosService} from "src/app/shared/services/ros-service/ros.service";
import {motorLabels} from "src/app/shared/types/joint-configuration";
import {JointStateMessage} from "src/app/shared/ros-types/msg/joint-state-message";
import {StdMessageHeader} from "src/app/shared/ros-types/msg/std-message-header";
import {
    JointTrajectoryMessage,
    createEmptyJointTrajectoryMessage,
} from "src/app/shared/ros-types/msg/joint-trajectory-message";
import {centidegToRad} from "src/app/shared/types/joint-angle-units";
import {
    JointTelemetryByMotor,
    MotorService,
} from "src/app/shared/services/motor.service";
import {RobotJointLimits, RobotLimitsService} from "./robot-limits.service";

export function jointTelemetryHasValues(
    byMotor: JointTelemetryByMotor,
): boolean {
    return Object.values(byMotor).some(
        ({currentMa, temperatureC}) =>
            currentMa !== undefined || temperatureC !== undefined,
    );
}

export function jointStateStampMs(
    header: StdMessageHeader | undefined,
): number {
    const stamp = header?.stamp;
    if (stamp == null) {
        return Date.now();
    }
    return stamp.sec * 1000 + Math.floor(stamp.nanosec / 1_000_000);
}

/** Positions are centidegrees — {@link RosService.applyJointTrajectory} converts to radians. */
export function jointTrajectoryFromCommandMotors(
    motors: Record<string, number>,
): JointTrajectoryMessage {
    const joint_names = Object.keys(motors);
    const message = createEmptyJointTrajectoryMessage();
    message.joint_names = joint_names;
    message.points = [
        {
            positions: joint_names.map((name) => motors[name]),
            time_from_start: {sec: 0, nanosec: 0},
        },
    ];
    return message;
}

export function jointTrajectoryFromCommandValues(
    values: Record<string, number>,
): JointTrajectoryMessage {
    const joint_names = Object.keys(values);
    const message = createEmptyJointTrajectoryMessage();
    message.joint_names = joint_names;
    message.points = [
        {
            positions: joint_names.map((name) => values[name]),
            time_from_start: {sec: 0, nanosec: 0},
        },
    ];
    return message;
}

type NativeCommandRequestDetail = CommandRequestDetail & {native?: boolean};

export function trajectoryPointPositionsRad(
    motors: Record<string, number>,
): number[] {
    return Object.keys(motors).map((name) => centidegToRad(motors[name]));
}

@Component({
    selector: "app-robot-3d",
    providers: [RobotLimitsService],
    template: `
        @if (loadError) {
            <p class="robot-3d-error">{{ loadError }}</p>
        }
        @if (commandError) {
            <p class="robot-3d-error">{{ commandError }}</p>
        }
        <pib-robot-view
            #robotView
            class="robot-3d-view"
            mode="command"
            model-url="/api/robot-model/model.json"
            catalogue-url="/api/robot-model/catalogue.json"
            eyes-url="assets/robot-view/pib-eyes.gif"
            hardware-url="assets/robot-view/hardware-meshes.glb"
            ik-url="/api/kinematics/inverse"
            poses-url="/api/pose"
            [class.d-none]="loadError"></pib-robot-view>
    `,
    styles: [
        `
            :host {
                position: relative;
                display: block;
                width: 100%;
                min-height: 28rem;
            }

            .robot-3d-view {
                display: block;
                width: 100%;
                min-height: 28rem;
            }

            .robot-3d-error {
                position: absolute;
                top: 0.75rem;
                left: 50%;
                transform: translateX(-50%);
                z-index: 10;
                background: rgba(61, 18, 20, 0.92);
                border: 1px solid #f85149;
                color: #ffa198;
                border-radius: 6px;
                padding: 0.5rem 1rem;
                margin: 0;
                pointer-events: none;
            }
        `,
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
export class Robot3DComponent implements AfterViewInit, OnDestroy {
    @ViewChild("robotView") robotViewRef?: ElementRef<PibRobotView>;

    loadError: string | null = null;
    commandError: string | null = null;
    private subscription?: Subscription;
    private telemetrySubscription?: Subscription;
    private limitsSubscription?: Subscription;
    private errorListener?: (event: Event) => void;
    private readyListener?: (event: Event) => void;
    private commandListener?: (event: Event) => void;
    private modelReady = false;
    private limitsMap: RobotJointLimits | null = null;
    private latestJointState: JointStateMessage | null = null;
    private latestJointTelemetry: JointTelemetryByMotor | null = null;

    constructor(
        private readonly rosService: RosService,
        private readonly robotLimitsService: RobotLimitsService,
        private readonly motorService: MotorService,
    ) {}

    ngAfterViewInit(): void {
        const element = this.robotViewRef?.nativeElement;
        if (element) {
            this.errorListener = (event: Event) => {
                const detail = (event as CustomEvent<{message?: string}>)
                    .detail;
                this.loadError =
                    detail?.message ??
                    "Robot model is not available. Install the model via the backend.";
            };
            element.addEventListener("error", this.errorListener);

            this.readyListener = () => {
                this.modelReady = true;
                this.applyLimitsToViewer();
                if (this.latestJointState) {
                    this.forwardJointState(this.latestJointState);
                }
                if (
                    this.latestJointTelemetry &&
                    jointTelemetryHasValues(this.latestJointTelemetry)
                ) {
                    this.forwardJointTelemetry(this.latestJointTelemetry);
                }
            };
            element.addEventListener("ready", this.readyListener);

            this.commandListener = (event: Event) => {
                const detail = (event as CustomEvent<CommandRequestDetail>)
                    .detail;
                this.handleCommandRequest(detail);
            };
            element.addEventListener("commandrequest", this.commandListener);
        }

        this.limitsSubscription = this.robotLimitsService
            .loadLimits()
            .subscribe((limits) => {
                this.limitsMap = limits;
                this.applyLimitsToViewer();
            });

        this.subscription = this.rosService.jointStatesReceiver$.subscribe(
            (message: JointStateMessage) => {
                this.forwardJointState(message);
            },
        );

        this.telemetrySubscription = this.motorService
            .getJointTelemetryByMotor$()
            .subscribe((byMotor) => {
                this.forwardJointTelemetry(byMotor);
            });
    }

    ngOnDestroy(): void {
        this.subscription?.unsubscribe();
        this.telemetrySubscription?.unsubscribe();
        this.limitsSubscription?.unsubscribe();
        const element = this.robotViewRef?.nativeElement;
        if (element) {
            if (this.errorListener) {
                element.removeEventListener("error", this.errorListener);
            }
            if (this.readyListener) {
                element.removeEventListener("ready", this.readyListener);
            }
            if (this.commandListener) {
                element.removeEventListener(
                    "commandrequest",
                    this.commandListener,
                );
            }
        }
        element?.dispose();
    }

    private applyLimitsToViewer(): void {
        const element = this.robotViewRef?.nativeElement;
        if (!element || !this.modelReady || this.limitsMap === null) {
            return;
        }
        element.jointLimits = this.limitsMap.byUrdf;
        // The panel names each row after the same motor names the joint tabs use; the catalogue
        // keys are those motor names.
        element.labels = motorLabels;
        // No setExpectedMotors: the catalogue is the driven authority on a native model. A legacy
        // mapping, if the backend still serves one, keeps its own consistency check.
    }

    private handleCommandRequest(detail: NativeCommandRequestDetail): void {
        const viewer = this.robotViewRef?.nativeElement;
        if (!viewer) {
            return;
        }
        const native =
            detail.native === true || Object.keys(detail.motors).length === 0;
        const trajectory = native
            ? jointTrajectoryFromCommandValues(detail.values)
            : jointTrajectoryFromCommandMotors(detail.motors);
        // apply_joint_trajectory only answers once the motion is done - seconds for a big move. The
        // dispatch itself is the acknowledgement: waiting for the service made the viewer report
        // "no acknowledgement" for every slow joint. A real failure still arrives below.
        viewer.confirmCommand(detail.commandId);
        this.rosService.applyJointTrajectory(trajectory, native).subscribe({
            next: () => {
                this.commandError = null;
                console.info("command", {
                    commandId: detail.commandId,
                    joints: detail.values,
                    source: detail.source,
                    units: native ? "rad" : "centideg",
                    ok: true,
                });
            },
            error: (err: unknown) => {
                const message =
                    err instanceof Error
                        ? err.message
                        : "failed to apply joint-trajectory.";
                viewer.reportCommandFailure(detail.commandId, message);
                this.commandError = Object.keys(
                    native ? detail.values : detail.motors,
                )
                    .map((joint) => `${joint}: ${message}`)
                    .join("; ");
            },
        });
    }

    private forwardJointState(message: JointStateMessage): void {
        this.latestJointState = message;
        if (this.loadError) {
            return;
        }
        const viewer = this.robotViewRef?.nativeElement;
        if (!viewer) {
            return;
        }
        viewer.setJointStateSample({
            names: message.name,
            positions: message.position,
            stampMs: jointStateStampMs(message.header),
        });
    }

    private forwardJointTelemetry(byMotor: JointTelemetryByMotor): void {
        this.latestJointTelemetry = byMotor;
        if (!jointTelemetryHasValues(byMotor)) {
            return;
        }
        if (this.loadError) {
            return;
        }
        const viewer = this.robotViewRef?.nativeElement;
        if (!viewer) {
            return;
        }
        viewer.setJointTelemetry(byMotor);
    }
}
