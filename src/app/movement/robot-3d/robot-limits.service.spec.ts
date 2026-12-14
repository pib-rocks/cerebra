import {TestBed} from "@angular/core/testing";
import {of, throwError} from "rxjs";
import {ApiService} from "src/app/shared/services/api.service";
import {JointService} from "src/app/shared/services/joint.service";
import {RobotLimitsService} from "./robot-limits.service";

const joint = (
    key: string,
    urdfJoint: string,
    minRad: number,
    maxRad: number,
) => ({
    key,
    urdfJoint,
    minRad,
    maxRad,
    zeroRad: 0,
    mechanicalMinRad: minRad,
    mechanicalMaxRad: maxRad,
    verified: true,
    source: "cad",
    variant: "pib5advanced",
});

describe("RobotLimitsService", () => {
    let apiService: jasmine.SpyObj<ApiService>;

    beforeEach(() => {
        apiService = jasmine.createSpyObj("ApiService", ["get"]);
        TestBed.configureTestingModule({
            providers: [
                RobotLimitsService,
                JointService,
                {provide: ApiService, useValue: apiService},
            ],
        });
    });

    it("keys the joint radians by stable key and URDF name", (done) => {
        apiService.get.and.returnValue(
            of({
                variant: "pib5advanced",
                joints: [
                    joint("wrist_left", "dof_wrist_left", -0.523599, 0.523599),
                ],
            }),
        );
        const service = TestBed.inject(RobotLimitsService);

        service.loadLimits().subscribe((limits) => {
            expect(limits.variant).toBe("pib5advanced");
            expect(limits.byKey["wrist_left"]).toEqual({
                min: -0.523599,
                max: 0.523599,
            });
            expect(limits.byUrdf["dof_wrist_left"]).toEqual({
                min: -0.523599,
                max: 0.523599,
            });
            expect(apiService.get).toHaveBeenCalledWith("/joints");
            done();
        });
    });

    it("returns empty maps when the joint API fails", (done) => {
        apiService.get.and.returnValue(throwError(() => new Error("network")));
        const service = TestBed.inject(RobotLimitsService);

        service.loadLimits().subscribe((limits) => {
            expect(limits.joints).toEqual([]);
            expect(limits.byKey).toEqual({});
            expect(limits.byUrdf).toEqual({});
            done();
        });
    });

    it("caches the result for the lifetime of the service instance", () => {
        apiService.get.and.returnValue(
            of({
                variant: "pib5advanced",
                joints: [joint("elbow_left", "dof_elbow_left", 0, 2.35619)],
            }),
        );
        const service = TestBed.inject(RobotLimitsService);

        service.loadLimits().subscribe();
        service.loadLimits().subscribe();

        expect(apiService.get).toHaveBeenCalledTimes(1);
    });
});
