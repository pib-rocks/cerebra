import {TestBed} from "@angular/core/testing";
import {of, throwError} from "rxjs";
import {ApiService} from "./api.service";
import {JointService} from "./joint.service";

describe("JointService", () => {
    let apiService: jasmine.SpyObj<ApiService>;

    beforeEach(() => {
        apiService = jasmine.createSpyObj("ApiService", ["get"]);
        TestBed.configureTestingModule({
            providers: [
                JointService,
                {provide: ApiService, useValue: apiService},
            ],
        });
    });

    it("reads the 26 joints from /joints and keeps the variant", (done) => {
        apiService.get.and.returnValue(
            of({
                variant: "pib5advanced",
                joints: [
                    {
                        key: "wrist_left",
                        urdfJoint: "dof_wrist_left",
                        minRad: -0.5,
                        maxRad: 0.5,
                    },
                ],
            }),
        );

        TestBed.inject(JointService)
            .loadJoints()
            .subscribe((snapshot) => {
                expect(apiService.get).toHaveBeenCalledWith("/joints");
                expect(snapshot.variant).toBe("pib5advanced");
                expect(snapshot.joints[0].urdfJoint).toBe("dof_wrist_left");
                done();
            });
    });

    it("returns an empty snapshot when the backend has no joint table yet", (done) => {
        apiService.get.and.returnValue(
            throwError(() => new Error("not found")),
        );

        TestBed.inject(JointService)
            .loadJoints()
            .subscribe((snapshot) => {
                expect(snapshot).toEqual({variant: "", joints: []});
                done();
            });
    });

    it("fetches once for repeated callers", () => {
        apiService.get.and.returnValue(of({variant: "pib5edu", joints: []}));
        const service = TestBed.inject(JointService);

        service.loadJoints().subscribe();
        service.loadJoints().subscribe();

        expect(apiService.get).toHaveBeenCalledTimes(1);
    });
});
