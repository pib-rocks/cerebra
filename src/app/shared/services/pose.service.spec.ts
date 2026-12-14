import {TestBed, fakeAsync, flush, tick} from "@angular/core/testing";

import {PoseService} from "./pose.service";
import {ApiService} from "./api.service";
import {MotorService} from "./motor.service";
import {Pose, PoseDTO} from "../types/pose";
import {Subject, of} from "rxjs";
import {JointService} from "./joint.service";
import {RosService} from "./ros-service/ros.service";

describe("PoseService", () => {
    let poseService: PoseService;
    let apiService: jasmine.SpyObj<ApiService>;
    let rosService: jasmine.SpyObj<RosService>;
    const jointStates$ = new Subject<any>();

    let posesSubscriber: jasmine.Spy;
    const indexLeftSubject: Subject<number> = new Subject();

    const pose1 = new Pose("pose-1", "id-1");
    const pose2 = new Pose("pose-2", "id-2");
    const pose3 = new Pose("pose-3", "id-3");

    beforeEach(() => {
        const apiServiceSpy: jasmine.SpyObj<ApiService> = jasmine.createSpyObj(
            "ApiService",
            ["post", "get", "patch", "delete"],
        );
        const motorServiceSpy: jasmine.SpyObj<MotorService> =
            jasmine.createSpyObj("MotorService", [
                "getPositionObservable",
                "setPositions",
            ]);
        const jointServiceSpy = jasmine.createSpyObj("JointService", [
            "loadJoints",
        ]);
        jointServiceSpy.loadJoints.and.returnValue(
            of({
                variant: "pib5advanced",
                joints: [
                    {
                        key: "index_left_stretch",
                        urdfJoint: "dof_index_left_stretch",
                        minRad: 0,
                        maxRad: 1.5708,
                        zeroRad: 0,
                        mechanicalMinRad: 0,
                        mechanicalMaxRad: 1.5708,
                        verified: true,
                        source: "cad",
                        variant: "pib5advanced",
                    },
                    {
                        key: "index_right_stretch",
                        urdfJoint: "dof_index_right_stretch",
                        minRad: 0,
                        maxRad: 1.5708,
                        zeroRad: 0,
                        mechanicalMinRad: 0,
                        mechanicalMaxRad: 1.5708,
                        verified: true,
                        source: "cad",
                        variant: "pib5advanced",
                    },
                ],
            }),
        );
        const rosServiceSpy = jasmine.createSpyObj("RosService", [
            "applyJointTrajectory",
        ]);
        rosServiceSpy.jointStatesReceiver$ = jointStates$;
        rosServiceSpy.applyJointTrajectory.and.returnValue(of(undefined));

        const poses: PoseDTO[] = [
            {
                name: pose1.name,
                poseId: pose1.poseId,
                deletable: pose1.deletable,
            },
            {
                name: pose2.name,
                poseId: pose2.poseId,
                deletable: pose2.deletable,
            },
        ];

        apiServiceSpy.get.and.returnValue(of({poses}));

        TestBed.configureTestingModule({
            providers: [
                PoseService,
                [
                    {
                        provide: ApiService,
                        useValue: apiServiceSpy,
                    },
                    {
                        provide: MotorService,
                        useValue: motorServiceSpy,
                    },
                    {
                        provide: JointService,
                        useValue: jointServiceSpy,
                    },
                    {
                        provide: RosService,
                        useValue: rosServiceSpy,
                    },
                ],
            ],
        });

        motorServiceSpy.getPositionObservable.and.callFake((motorName) => {
            return motorName == "index_left_stretch" ? indexLeftSubject : of();
        });

        poseService = TestBed.inject(PoseService);
        apiService = TestBed.inject(ApiService) as jasmine.SpyObj<ApiService>;
        rosService = TestBed.inject(RosService) as jasmine.SpyObj<RosService>;

        apiServiceSpy.get = jasmine.createSpy();

        posesSubscriber = jasmine.createSpy();
        poseService.getPosesObservable().subscribe(posesSubscriber);
    });

    it("should be created", () => {
        expect(poseService).toBeTruthy();
    });

    it("should return the correct observable", () => {
        expect(posesSubscriber).toHaveBeenCalledOnceWith([pose1, pose2]);
    });

    it("should save the current pose in joint radians", () => {
        apiService.post.and.returnValue(of(pose3));
        const savePoseSubcriber = jasmine.createSpy();

        jointStates$.next({
            name: ["dof_index_left_stretch", "dof_index_right_stretch"],
            position: [0.3, 0.4],
        });
        poseService.saveCurrentPose(pose3.name).subscribe(savePoseSubcriber);

        const [url, requestBody]: [string, Record<string, any>] =
            apiService.post.calls.argsFor(0);
        expect(url).toEqual("/pose/joints");
        expect(requestBody["name"]).toEqual(pose3.name);
        expect(requestBody["joints"]).toEqual({
            index_left_stretch: 0.3,
            index_right_stretch: 0.4,
        });
        expect(posesSubscriber).toHaveBeenCalledWith([pose1, pose2, pose3]);
        expect(savePoseSubcriber).toHaveBeenCalledOnceWith(pose3);
    });

    it("should rename the pose", () => {
        const name = "updated-name";
        const updatedPose1Dto: PoseDTO = {
            name,
            poseId: pose1.poseId,
            deletable: true,
        };
        const updatedPose1 = new Pose(name, pose1.poseId);
        apiService.patch.and.returnValue(of(updatedPose1Dto));

        poseService.renamePose(pose1.poseId, name);

        expect(apiService.patch).toHaveBeenCalledOnceWith(
            "/pose/" + pose1.poseId,
            {name},
        );
        expect(posesSubscriber).toHaveBeenCalledWith([updatedPose1, pose2]);
    });

    it("should delete the pose", () => {
        apiService.delete.and.returnValue(of(undefined));

        poseService.deletePose(pose1.poseId);

        expect(apiService.delete).toHaveBeenCalledOnceWith(
            "/pose/" + pose1.poseId,
        );
        expect(posesSubscriber).toHaveBeenCalledWith([pose2]);
    });

    it("should not apply the pose if it cannot be found", () => {
        const unknownPoseId = "unknown-pose-id";

        poseService.applyPose(unknownPoseId);

        expect(rosService.applyJointTrajectory).not.toHaveBeenCalled();
    });

    it("should apply the pose as joint radians", fakeAsync(() => {
        const pose1Deactivated = new Pose(pose1.name, pose1.poseId);
        pose1Deactivated.active = false;

        apiService.get.and.returnValue(
            of({
                poseId: pose1.poseId,
                name: pose1.name,
                joints: [
                    {
                        key: "index_left_stretch",
                        urdfJoint: "dof_index_left_stretch",
                        rad: 0.3,
                    },
                    {
                        key: "index_right_stretch",
                        urdfJoint: "dof_index_right_stretch",
                        rad: 0.4,
                    },
                ],
            }),
        );

        poseService.applyPose(pose1.poseId);

        expect(apiService.get).toHaveBeenCalledWith(
            `/pose/${pose1.poseId}/joints`,
        );
        expect(rosService.applyJointTrajectory.calls.argsFor(0)).toEqual([
            jasmine.objectContaining({
                joint_names: [
                    "dof_index_left_stretch",
                    "dof_index_right_stretch",
                ],
                points: [jasmine.objectContaining({positions: [0.3, 0.4]})],
            }),
            true,
        ]);
        expect(posesSubscriber.calls.argsFor(1)).toEqual([
            [pose1Deactivated, pose2],
        ]);

        tick(500); // pose1 should not have been reactivated yet

        poseService.applyPose(pose1.poseId);
        // joint radians should now be cached locally and api-service should not have been
        // called again
        expect(apiService.get).toHaveBeenCalledTimes(1);
        // not called again, because the pose is not active
        expect(rosService.applyJointTrajectory).toHaveBeenCalledTimes(1);
        // new poses should not have been published yet
        expect(posesSubscriber).toHaveBeenCalledTimes(2);

        tick(500); // now, pose1 should be active again

        // the reactivated pose1 should have been published
        expect(posesSubscriber.calls.argsFor(2)).toEqual([[pose1, pose2]]);

        poseService.applyPose(pose1.poseId);
        // joint radians should now be cached locally and api-service should not have been
        // called again
        expect(apiService.get).toHaveBeenCalledTimes(1);
        expect(rosService.applyJointTrajectory).toHaveBeenCalledTimes(2);

        flush();
    }));

    it("should update motor positions of the pose", () => {
        apiService.patch.and.returnValue(of(undefined));

        poseService.updatePoseMotorPositions(pose2.poseId).subscribe();

        expect(apiService.patch).toHaveBeenCalledOnceWith(
            `/pose/${pose2.poseId}/motor-positions`,
            jasmine.objectContaining({motorPositions: jasmine.any(Array)}),
        );
    });
});
