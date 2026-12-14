import {Injectable} from "@angular/core";
import {Observable, map, of} from "rxjs";
import {JointDTO, JointService} from "src/app/shared/services/joint.service";

export interface JointLimitRad {
    min: number;
    max: number;
}

export interface RobotJointLimits {
    variant: string;
    byKey: Record<string, JointLimitRad>;
    byUrdf: Record<string, JointLimitRad>;
    joints: JointDTO[];
}

/**
 * The operational range of the 26 joints in radians. The backend already intersects the CAD range
 * with the servo soft range in `/joints`; Cerebra only keys it for the viewer (URDF name) and for
 * the pose API (stable joint key).
 */
@Injectable()
export class RobotLimitsService {
    private cache: RobotJointLimits | null = null;
    private load$?: Observable<RobotJointLimits>;

    constructor(private readonly jointService: JointService) {}

    /** One HTTP fetch per tab open; reused for every subscriber on this instance. */
    loadLimits(): Observable<RobotJointLimits> {
        if (this.cache != null) {
            return of(this.cache);
        }
        if (this.load$ == null) {
            this.load$ = this.jointService.loadJoints().pipe(
                map((snapshot) => {
                    const limits: RobotJointLimits = {
                        variant: snapshot.variant,
                        byKey: {},
                        byUrdf: {},
                        joints: snapshot.joints,
                    };
                    for (const joint of snapshot.joints) {
                        const range = {min: joint.minRad, max: joint.maxRad};
                        limits.byKey[joint.key] = range;
                        limits.byUrdf[joint.urdfJoint] = range;
                    }
                    this.cache = limits;
                    return limits;
                }),
            );
        }
        return this.load$;
    }
}
