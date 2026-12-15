import {Component} from "@angular/core";
import {ComponentFixture, TestBed} from "@angular/core/testing";
import {
    ActivatedRouteSnapshot,
    Route,
    Router,
    RouterOutlet,
    provideRouter,
} from "@angular/router";
import {RouterTestingHarness} from "@angular/router/testing";
import {Subject, of, throwError} from "rxjs";
import {routes} from "src/app/app-routing.module";
import {MovementComponent} from "src/app/movement/movement.component";
import {RosService} from "src/app/shared/services/ros-service/ros.service";
import {JointStateMessage} from "src/app/shared/ros-types/msg/joint-state-message";
import {CommandRequestDetail, PibRobotView} from "@pib/robot-view";
import {ApiService} from "src/app/shared/services/api.service";
import {
    JointTelemetryByMotor,
    MotorService,
} from "src/app/shared/services/motor.service";
import {
    Robot3DComponent,
    jointStateStampMs,
    jointTelemetryHasValues,
    jointTrajectoryFromCommandMotors,
    jointTrajectoryFromCommandValues,
    trajectoryPointPositionsRad,
} from "./robot-3d.component";

@Component({
    selector: "app-route-stub",
    template: "<router-outlet></router-outlet>",
    imports: [RouterOutlet],
})
class RouteStubComponent {}

function stubbed(route: Route): Route {
    const {
        loadComponent,
        component,
        resolve: _resolve,
        canActivate: _canActivate,
        children,
        ...rest
    } = route;
    const copy: Route = {...rest};
    if (route.path === "3d") {
        copy.component = Robot3DComponent;
    } else if (loadComponent != null || component != null) {
        copy.component = RouteStubComponent;
    }
    if (children != null) {
        copy.children = children.map(stubbed);
    }
    return copy;
}

function movementRoute(): Route {
    const route = routes.find((item) => item.path === "movement");
    expect(route).toBeDefined();
    return stubbed(route as Route);
}

function leaf(snapshot: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
    let current = snapshot;
    while (current.firstChild != null) {
        current = current.firstChild;
    }
    return current;
}

describe("jointStateStampMs", () => {
    it("derives milliseconds from header stamp", () => {
        expect(
            jointStateStampMs({
                stamp: {sec: 10, nanosec: 2_500_000},
                frame_id: "",
            }),
        ).toBe(10_002);
    });
});

describe("jointTrajectoryFromCommandMotors", () => {
    it("builds one trajectory point with motor names and centidegree positions", () => {
        const motors = {head_pan: 9000, head_tilt: -4500};
        const trajectory = jointTrajectoryFromCommandMotors(motors);

        expect(trajectory.joint_names).toEqual(["head_pan", "head_tilt"]);
        expect(trajectory.points.length).toBe(1);
        expect(trajectory.points[0].positions).toEqual([9000, -4500]);
    });
});

describe("trajectoryPointPositionsRad", () => {
    it("converts centidegrees to radians", () => {
        expect(trajectoryPointPositionsRad({head_pan: 9000})[0]).toBeCloseTo(
            1.5708,
            4,
        );
    });
});

describe("jointTelemetryHasValues", () => {
    it("is false for an empty map", () => {
        expect(jointTelemetryHasValues({})).toBe(false);
    });

    it("is true when a motor reports current or temperature", () => {
        expect(
            jointTelemetryHasValues({
                elbow_left: {currentMa: 30},
                shoulder_right: {temperatureC: 66},
            }),
        ).toBe(true);
    });
});

describe("Robot3DComponent", () => {
    let fixture: ComponentFixture<Robot3DComponent>;
    let jointStates$: Subject<JointStateMessage>;
    let jointTelemetry$: Subject<JointTelemetryByMotor>;
    let applyJointTrajectory$: Subject<void>;
    let applyJointTrajectory: jasmine.Spy;
    let apiService: jasmine.SpyObj<ApiService>;
    let viewer: PibRobotView;

    beforeEach(async () => {
        spyOn(PibRobotView.prototype as any, "load").and.returnValue(
            Promise.resolve(),
        );
        jointStates$ = new Subject<JointStateMessage>();
        jointTelemetry$ = new Subject<JointTelemetryByMotor>();
        applyJointTrajectory$ = new Subject<void>();
        applyJointTrajectory = jasmine
            .createSpy("applyJointTrajectory")
            .and.returnValue(applyJointTrajectory$.asObservable());
        apiService = jasmine.createSpyObj("ApiService", ["get"]);
        apiService.get.and.returnValue(
            of({
                variant: "pib5advanced",
                joints: [
                    {
                        key: "turn_head_motor",
                        urdfJoint: "dof_turn_head_motor",
                        minRad: -1.5708,
                        maxRad: 1.5708,
                        zeroRad: 0,
                        mechanicalMinRad: -1.5708,
                        mechanicalMaxRad: 1.5708,
                        verified: true,
                        source: "cad",
                        variant: "pib5advanced",
                    },
                ],
            }),
        );

        await TestBed.configureTestingModule({
            imports: [Robot3DComponent],
            providers: [
                {
                    provide: RosService,
                    useValue: {
                        jointStatesReceiver$: jointStates$,
                        applyJointTrajectory,
                    },
                },
                {provide: ApiService, useValue: apiService},
                {
                    provide: MotorService,
                    useValue: {
                        getJointTelemetryByMotor$: () =>
                            jointTelemetry$.asObservable(),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(Robot3DComponent);
        fixture.detectChanges();
        viewer = fixture.nativeElement.querySelector(
            "pib-robot-view",
        ) as PibRobotView;
        spyOn(viewer, "setJointStateSample");
        spyOn(viewer, "setJointTelemetry");
        spyOn(viewer, "dispose");
        spyOn(viewer, "confirmCommand");
        spyOn(viewer, "reportCommandFailure");
        spyOn(viewer, "setExpectedMotors");
        // The mode is a static attribute now; keep the element from acting on it so it does
        // not fetch model.json and mapping.json, which this test does not stub.
        spyOnProperty(viewer, "mode", "set");
    });

    it("forwards motor telemetry to the viewer keyed by motor name", () => {
        const byMotor: JointTelemetryByMotor = {
            shoulder_vertical_right: {currentMa: 290, temperatureC: 66},
            tilt_forward_motor: {currentMa: 40},
        };

        jointTelemetry$.next(byMotor);

        expect(viewer.setJointTelemetry).toHaveBeenCalledOnceWith(byMotor);
    });

    it("does not call setJointTelemetry when telemetry is still empty", () => {
        jointTelemetry$.next({});

        expect(viewer.setJointTelemetry).not.toHaveBeenCalled();
    });

    it("replays the latest motor telemetry when the model fires ready", () => {
        const byMotor: JointTelemetryByMotor = {
            elbow_right: {currentMa: 30, temperatureC: 33},
        };

        jointTelemetry$.next(byMotor);
        (viewer.setJointTelemetry as jasmine.Spy).calls.reset();

        viewer.dispatchEvent(new CustomEvent("ready"));

        expect(viewer.setJointTelemetry).toHaveBeenCalledOnceWith(byMotor);
    });

    it("forwards joint state samples to the viewer", () => {
        const message: JointStateMessage = {
            header: {
                stamp: {sec: 5, nanosec: 0},
                frame_id: "base",
            },
            name: ["motor_a", "motor_b"],
            position: [0.1, -0.2],
        };

        jointStates$.next(message);

        expect(viewer.setJointStateSample).toHaveBeenCalledWith({
            names: ["motor_a", "motor_b"],
            positions: [0.1, -0.2],
            stampMs: 5000,
        });
    });

    it("asks the viewer for command mode without waiting for a ready event", () => {
        // The element's `ready` can fire before this component attaches its listener (warm cache),
        // which left the tab read-only and the sliders dead. The mode is therefore a static
        // attribute; the element gates itself until mapping and limits are there.
        expect(viewer.getAttribute("mode")).toBe("command");
    });

    it("sets joint limits on the viewer when the model is ready", () => {
        viewer.dispatchEvent(new CustomEvent("ready"));

        expect(viewer.jointLimits).toEqual({
            dof_turn_head_motor: {min: -1.5708, max: 1.5708},
        });
    });

    it("replays the latest joint state sample when the model fires ready", () => {
        const message: JointStateMessage = {
            header: {
                stamp: {sec: 9, nanosec: 0},
                frame_id: "base",
            },
            name: ["elbow_left", "index_left_stretch"],
            position: [0.52, -1.57],
        };

        jointStates$.next(message);
        (viewer.setJointStateSample as jasmine.Spy).calls.reset();

        viewer.dispatchEvent(new CustomEvent("ready"));

        expect(viewer.setJointStateSample).toHaveBeenCalledWith({
            names: ["elbow_left", "index_left_stretch"],
            positions: [0.52, -1.57],
            stampMs: 9000,
        });
    });

    it("gives the viewer the catalogue instead of a motor consistency list", () => {
        expect(viewer.getAttribute("catalogue-url")).toBe(
            "/api/robot-model/catalogue.json",
        );
        expect(viewer.getAttribute("mapping-url")).toBeNull();
        expect(viewer.setExpectedMotors).not.toHaveBeenCalled();
    });

    it("confirms a successful command and logs audit data", () => {
        const detail: CommandRequestDetail = {
            commandId: "cmd-1",
            values: {head_pan: 0.5},
            motors: {head_pan: 9000},
            source: "ui",
        };
        spyOn(console, "info");

        viewer.dispatchEvent(
            new CustomEvent("commandrequest", {detail, cancelable: true}),
        );
        // Acknowledged at dispatch: the service only answers once the motion is done, which used to
        // show up as "no acknowledgement" for slow joints.
        expect(viewer.confirmCommand).toHaveBeenCalledWith("cmd-1");
        applyJointTrajectory$.next();
        applyJointTrajectory$.complete();
        fixture.detectChanges();

        expect(applyJointTrajectory).toHaveBeenCalledOnceWith(
            jointTrajectoryFromCommandMotors(detail.motors),
            false,
        );
        expect(viewer.confirmCommand).toHaveBeenCalledWith("cmd-1");
        expect(console.info).toHaveBeenCalledWith("command", {
            commandId: "cmd-1",
            joints: {head_pan: 0.5},
            source: "ui",
            units: "centideg",
            ok: true,
        });
    });

    it("sends a native command as joint radians without motor conversion", () => {
        const detail = {
            commandId: "native-1",
            values: {dof_turn_head_motor: 0.4, dof_wrist_left: -0.2},
            motors: {},
            native: true,
            source: "ui",
        } as CommandRequestDetail;

        viewer.dispatchEvent(
            new CustomEvent("commandrequest", {detail, cancelable: true}),
        );

        expect(applyJointTrajectory).toHaveBeenCalledOnceWith(
            jointTrajectoryFromCommandValues(detail.values),
            true,
        );
        const trajectory = applyJointTrajectory.calls.mostRecent()
            .args[0] as ReturnType<typeof jointTrajectoryFromCommandValues>;
        expect(trajectory.joint_names).toEqual([
            "dof_turn_head_motor",
            "dof_wrist_left",
        ]);
        expect(trajectory.points[0].positions).toEqual([0.4, -0.2]);
    });

    it("forwards native pose commands and keeps relaying joint_states after confirmation", () => {
        const detail = {
            commandId: "pose-1",
            values: {dof_turn_head_motor: 0.15, dof_elbow_left: 0.45},
            motors: {},
            native: true,
            source: "api",
        } as CommandRequestDetail;

        viewer.dispatchEvent(
            new CustomEvent("commandrequest", {detail, cancelable: true}),
        );

        expect(applyJointTrajectory).toHaveBeenCalledOnceWith(
            jointTrajectoryFromCommandValues(detail.values),
            true,
        );
        expect(viewer.confirmCommand).toHaveBeenCalledWith("pose-1");

        jointStates$.next({
            header: {stamp: {sec: 1, nanosec: 0}, frame_id: ""},
            name: ["dof_turn_head_motor", "dof_elbow_left"],
            position: [0.1, 0.2],
        });

        expect(viewer.setJointStateSample).toHaveBeenCalledWith({
            names: ["dof_turn_head_motor", "dof_elbow_left"],
            positions: [0.1, 0.2],
            stampMs: 1000,
        });
    });

    it("renders command errors as an overlay without displacing the 3D viewer", () => {
        const host = fixture.nativeElement as HTMLElement;
        const viewer = host.querySelector("pib-robot-view") as HTMLElement;
        const viewerOffsetBefore = viewer.offsetTop;

        fixture.componentInstance.commandError =
            "head_pan: trajectory rejected";
        fixture.detectChanges();

        const errorEl = host.querySelector(".robot-3d-error") as HTMLElement;
        expect(errorEl).not.toBeNull();
        expect(errorEl.textContent).toContain("head_pan: trajectory rejected");

        const errorStyle = getComputedStyle(errorEl);
        expect(errorStyle.position).toBe("absolute");
        expect(errorStyle.pointerEvents).toBe("none");

        expect(
            (host.querySelector("pib-robot-view") as HTMLElement).offsetTop,
        ).toBe(viewerOffsetBefore);
    });

    it("rejects a failed command and shows per-motor errors", () => {
        const detail: CommandRequestDetail = {
            commandId: "cmd-2",
            values: {head_pan: 0.5, head_tilt: 0.1},
            motors: {head_pan: 100, head_tilt: 200},
            source: "api",
        };
        applyJointTrajectory.and.returnValue(
            throwError(() => new Error("trajectory rejected")),
        );

        viewer.dispatchEvent(
            new CustomEvent("commandrequest", {detail, cancelable: true}),
        );
        fixture.detectChanges();

        expect(viewer.reportCommandFailure).toHaveBeenCalledWith(
            "cmd-2",
            "trajectory rejected",
        );
        expect(fixture.componentInstance.commandError).toBe(
            "head_pan: trajectory rejected; head_tilt: trajectory rejected",
        );
    });

    it("unsubscribes and disposes the viewer on destroy", () => {
        const subscription = (fixture.componentInstance as any).subscription;
        const telemetrySubscription = (fixture.componentInstance as any)
            .telemetrySubscription;
        spyOn(subscription, "unsubscribe").and.callThrough();
        spyOn(telemetrySubscription, "unsubscribe").and.callThrough();

        fixture.destroy();

        expect(subscription.unsubscribe).toHaveBeenCalled();
        expect(telemetrySubscription.unsubscribe).toHaveBeenCalled();
        expect(viewer.dispose).toHaveBeenCalled();
    });
});

describe("movement 3d route", () => {
    let harness: RouterTestingHarness;
    let router: Router;

    beforeEach(async () => {
        spyOn(PibRobotView.prototype as any, "load").and.returnValue(
            Promise.resolve(),
        );
        TestBed.configureTestingModule({
            imports: [MovementComponent, Robot3DComponent],
            providers: [
                provideRouter([movementRoute()]),
                {
                    provide: RosService,
                    useValue: {
                        jointStatesReceiver$: new Subject(),
                    },
                },
                {
                    provide: ApiService,
                    useValue: {
                        get: () =>
                            of({
                                motors: [],
                            }),
                    },
                },
                {
                    provide: MotorService,
                    useValue: {
                        getJointTelemetryByMotor$: () => new Subject(),
                    },
                },
            ],
        });
        harness = await RouterTestingHarness.create();
        router = TestBed.inject(Router);
    });

    it("activates Robot3DComponent at /movement/3d", async () => {
        await harness.navigateByUrl("/movement/3d");

        expect(router.url).toBe("/movement/3d");
        const active = leaf(router.routerState.snapshot.root);
        expect(active.routeConfig?.path).toBe("3d");
        expect(active.routeConfig?.component).toBe(Robot3DComponent);
    });

    it("does not treat 3d as a joint-name parameter route", async () => {
        await harness.navigateByUrl("/movement/3d");

        const active = leaf(router.routerState.snapshot.root);
        expect(active.routeConfig?.path).not.toBe(":joint-name");
        expect(active.routeConfig?.component).toBe(Robot3DComponent);
    });
});
