import {Injectable} from "@angular/core";
import {Observable, catchError, map, of, shareReplay} from "rxjs";
import {ApiService} from "./api.service";
import {UrlConstants} from "./url.constants";

/** One of the 26 driven joints the backend publishes in joint radians. */
export interface JointDTO {
    key: string;
    urdfJoint: string;
    minRad: number;
    maxRad: number;
    zeroRad: number;
    mechanicalMinRad: number;
    mechanicalMaxRad: number;
    verified: boolean;
    source: string;
    variant: string;
}

export interface JointSnapshot {
    variant: string;
    joints: JointDTO[];
}

/**
 * The joint table of the active hardware variant. This is the only source Cerebra uses for the
 * natural joint names, limits and zero offsets; motor centidegrees stay on the motor routes.
 */
@Injectable({
    providedIn: "root",
})
export class JointService {
    private load$?: Observable<JointSnapshot>;

    constructor(private readonly apiService: ApiService) {}

    loadJoints(): Observable<JointSnapshot> {
        if (this.load$ == null) {
            this.load$ = this.apiService.get(UrlConstants.JOINTS).pipe(
                map((dto: {variant?: string; joints?: JointDTO[]}) => ({
                    variant: dto.variant ?? "",
                    joints: dto.joints ?? [],
                })),
                catchError(() => of({variant: "", joints: []})),
                shareReplay({bufferSize: 1, refCount: false}),
            );
        }
        return this.load$;
    }
}
