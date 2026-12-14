import {Injectable} from "@angular/core";
import {
    BehaviorSubject,
    Observable,
    Subject,
    map,
    of,
    switchMap,
    tap,
} from "rxjs";
import {Pose, PoseDTO} from "../types/pose";
import {PoseTransfer} from "../types/pose-transfer";
import {ApiService} from "./api.service";
import {UrlConstants} from "./url.constants";
import {MotorPosition} from "../types/motor-position";
import {MotorService} from "./motor.service";
import {motors} from "../types/motor-configuration";
import {JointService} from "./joint.service";
import {RosService} from "./ros-service/ros.service";
import {
    JointTrajectoryMessage,
    createEmptyJointTrajectoryMessage,
} from "../ros-types/msg/joint-trajectory-message";

interface PoseJointsDTO {
    poseId: string;
    name: string;
    joints: {key: string; urdfJoint: string; rad: number}[];
}

@Injectable({
    providedIn: "root",
})
export class PoseService {
    private poses: Pose[] = [];
    private posesSubject: Subject<Pose[]> = new BehaviorSubject(this.poses);
    private poseIdToMotorPositions: Map<string, MotorPosition[]> = new Map();
    private poseIdToJointRad: Map<string, Record<string, number>> = new Map();
    private currentMotorPositions: MotorPosition[];
    private latestJointRadByUrdf: Map<string, number> = new Map();

    constructor(
        private apiService: ApiService,
        private motorService: MotorService,
        private jointService: JointService,
        private rosService: RosService,
    ) {
        this.rosService.jointStatesReceiver$.subscribe((message) => {
            const next = new Map<string, number>();
            message.name?.forEach((name, index) => {
                const rad = message.position?.[index];
                if (typeof rad === "number") next.set(name, rad);
            });
            this.latestJointRadByUrdf = next;
        });
        this.currentMotorPositions = motors
            .filter((motor) => !motor.isMultiMotor)
            .map((motor) => ({motorName: motor.motorName, position: 0}));
        this.currentMotorPositions.forEach((motorPosition) => {
            motorService
                .getPositionObservable(motorPosition.motorName)
                .subscribe((position) => (motorPosition.position = position));
        });
        this.getAllPosesFromDb().subscribe((poses) => {
            this.poses.unshift(...poses);
            this.publishPoses();
        });
    }

    public getPosesObservable(): Observable<Pose[]> {
        return this.posesSubject;
    }

    public saveCurrentPose(name: string): Observable<Pose> {
        return this.jointService.loadJoints().pipe(
            map((snapshot) => {
                const joints: Record<string, number> = {};
                for (const joint of snapshot.joints) {
                    joints[joint.key] =
                        this.latestJointRadByUrdf.get(joint.urdfJoint) ?? 0;
                }
                return joints;
            }),
            switchMap((joints) =>
                this.apiService
                    .post(`${UrlConstants.POSE}/joints`, {name, joints})
                    .pipe(
                        map(
                            (dto: PoseDTO) =>
                                new Pose(dto.name, dto.poseId, dto.deletable),
                        ),
                        tap((pose) => {
                            this.poses.push(pose);
                            this.publishPoses();
                            this.poseIdToJointRad.set(pose.poseId, {...joints});
                        }),
                    ),
            ),
        );
    }

    public renamePose(poseId: string, name: string) {
        this.renamePoseInDb(poseId, name).subscribe(() => {
            const pose = this.getCachedPoseOfId(poseId);
            if (pose) {
                pose.name = name;
                this.publishPoses();
            }
        });
    }

    public deletePose(poseId: string) {
        this.deletePoseFromDb(poseId).subscribe(() => {
            this.poses = this.poses.filter((pose) => pose.poseId !== poseId);
            this.publishPoses();
        });
    }

    public applyPose(poseId: string) {
        const pose = this.getCachedPoseOfId(poseId);
        if (!pose?.active) return;
        const cached = this.poseIdToJointRad.get(poseId);
        const jointsObservable = cached
            ? of(cached)
            : this.getJointRadOfPoseFromDb(poseId).pipe(
                  tap((joints) => this.poseIdToJointRad.set(poseId, joints)),
              );
        this.jointService
            .loadJoints()
            .pipe(
                switchMap((snapshot) =>
                    jointsObservable.pipe(
                        map((joints) => ({snapshot, joints})),
                    ),
                ),
            )
            .subscribe(({snapshot, joints}) => {
                const driven = snapshot.joints.filter(
                    (joint) => joints[joint.key] !== undefined,
                );
                const trajectory: JointTrajectoryMessage =
                    createEmptyJointTrajectoryMessage();
                trajectory.joint_names = driven.map((joint) => joint.urdfJoint);
                trajectory.points = [
                    {
                        positions: driven.map((joint) => joints[joint.key]),
                        time_from_start: {sec: 0, nanosec: 0},
                    },
                ];
                this.rosService
                    .applyJointTrajectory(trajectory, true)
                    .subscribe();
                pose.active = false;
                this.publishPoses();
                setTimeout(() => {
                    pose.active = true;
                    this.publishPoses();
                }, 1000);
            });
    }

    public updatePoseMotorPositions(poseId: string): Observable<void> {
        const motorPositions = this.currentMotorPositions;
        return this.updatePoseMotorPositionsInDb(poseId, motorPositions).pipe(
            tap(() => {
                this.poseIdToMotorPositions.set(
                    poseId,
                    structuredClone(motorPositions),
                );
                this.poseIdToJointRad.delete(poseId);
            }),
        );
    }

    public importPose(poseTransfer: PoseTransfer): Observable<Pose> {
        const motorPositions = structuredClone(poseTransfer.motorPositions);

        return this.createPoseInDb(poseTransfer.name, motorPositions).pipe(
            tap((pose) => {
                this.poses.push(pose);
                this.poseIdToMotorPositions.set(pose.poseId, motorPositions);
                this.publishPoses();
            }),
        );
    }

    public exportPose(poseId: string): Observable<PoseTransfer> {
        const pose = this.getCachedPoseOfId(poseId);

        if (!pose) {
            throw new Error(
                `Pose mit ID ${poseId} wurde nicht im lokalen Cache gefunden.`,
            );
        }

        const cachedMotorPositions = this.poseIdToMotorPositions.get(poseId);
        const motorPositionsObservable: Observable<MotorPosition[]> =
            cachedMotorPositions
                ? of(cachedMotorPositions)
                : this.getMotorPositionsOfPoseFromDb(poseId).pipe(
                      tap((motorPositions) =>
                          this.poseIdToMotorPositions.set(
                              poseId,
                              motorPositions,
                          ),
                      ),
                  );

        return motorPositionsObservable.pipe(
            map((motorPositions) => ({
                name: pose.name,
                motorPositions: structuredClone(motorPositions),
            })),
        );
    }

    private getJointRadOfPoseFromDb(
        poseId: string,
    ): Observable<Record<string, number>> {
        return this.apiService
            .get(`${UrlConstants.POSE}/${poseId}/joints`)
            .pipe(
                map((dto: PoseJointsDTO) => {
                    const joints: Record<string, number> = {};
                    for (const joint of dto.joints ?? []) {
                        joints[joint.key] = joint.rad;
                    }
                    return joints;
                }),
            );
    }

    private getMotorPositionsOfPoseFromDb(
        poseId: string,
    ): Observable<MotorPosition[]> {
        return this.apiService
            .get(`${UrlConstants.POSE}/${poseId}/motor-positions`)
            .pipe(map((dto) => dto["motorPositions"]));
    }
    private getAllPosesFromDb(): Observable<Pose[]> {
        return this.apiService.get(UrlConstants.POSE).pipe(
            map((posesDto) => {
                const poseDtos: PoseDTO[] = posesDto["poses"];
                return poseDtos.map(
                    (dto) => new Pose(dto.name, dto.poseId, dto.deletable),
                );
            }),
        );
    }

    private renamePoseInDb(poseId: string, name: string): Observable<any> {
        return this.apiService.patch(`${UrlConstants.POSE}/${poseId}`, {name});
    }

    private createPoseInDb(
        name: string,
        motorPositions: MotorPosition[],
    ): Observable<Pose> {
        return this.apiService
            .post(UrlConstants.POSE, {name, motorPositions})
            .pipe(
                map(
                    (dto: PoseDTO) =>
                        new Pose(dto.name, dto.poseId, dto.deletable),
                ),
            );
    }

    private deletePoseFromDb(poseId: string): Observable<any> {
        return this.apiService.delete(`${UrlConstants.POSE}/${poseId}`);
    }

    private updatePoseMotorPositionsInDb(
        poseId: string,
        motorPositions: MotorPosition[],
    ): Observable<void> {
        return this.apiService.patch(
            `${UrlConstants.POSE}/${poseId}/motor-positions`,
            {motorPositions},
        );
    }

    private publishPoses() {
        this.posesSubject.next([...this.poses]);
    }

    private getCachedPoseOfId(poseId: string): Pose | undefined {
        return this.poses.find((pose) => pose.poseId === poseId);
    }
}
