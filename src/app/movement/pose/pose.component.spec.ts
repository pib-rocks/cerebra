import {ComponentFixture, TestBed} from "@angular/core/testing";

import {PoseComponent} from "./pose.component";
import {NgbModal, NgbModalRef} from "@ng-bootstrap/ng-bootstrap";
import {PoseService} from "src/app/shared/services/pose.service";
import {Subject, of} from "rxjs";
import {Pose} from "src/app/shared/types/pose";
import {MatSnackBar} from "@angular/material/snack-bar";

describe("PoseComponent", () => {
    let component: PoseComponent;
    let fixture: ComponentFixture<PoseComponent>;

    let poseService: jasmine.SpyObj<PoseService>;
    let modalService: jasmine.SpyObj<NgbModal>;
    let matSnackBarService: jasmine.SpyObj<MatSnackBar>;

    const posesSubject = new Subject();

    let posesSubscriber: jasmine.Spy;

    const pose1 = new Pose("pose-1", "id-1");
    const pose2 = new Pose("pose-2", "id-2");
    const pose3 = new Pose("pose-3", "id-3");

    beforeEach(async () => {
        const poseServiceSpy = jasmine.createSpyObj("PoseService", [
            "getPosesObservable",
            "saveCurrentPose",
            "renamePose",
            "deletePose",
            "applyPose",
            "updatePoseFromCurrentJoints",
        ]);

        const modalServiceSpy = jasmine.createSpyObj("ModalService", ["open"]);
        const matSnackBarServiceSpy = jasmine.createSpyObj("MatSnackBar", [
            "open",
        ]);

        poseServiceSpy.getPosesObservable.and.returnValue(posesSubject);

        await TestBed.configureTestingModule({
            imports: [PoseComponent],
            providers: [
                {
                    provide: PoseService,
                    useValue: poseServiceSpy,
                },
                {
                    provide: NgbModal,
                    useValue: modalServiceSpy,
                },
                {
                    provide: MatSnackBar,
                    useValue: matSnackBarServiceSpy,
                },
            ],
        }).compileComponents();

        poseService = TestBed.inject(
            PoseService,
        ) as jasmine.SpyObj<PoseService>;
        modalService = TestBed.inject(NgbModal) as jasmine.SpyObj<NgbModal>;
        matSnackBarService = TestBed.inject(
            MatSnackBar,
        ) as jasmine.SpyObj<MatSnackBar>;

        posesSubscriber = jasmine.createSpy();

        fixture = TestBed.createComponent(PoseComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();

        component.poses.subscribe(posesSubscriber);
    });

    it("should create", () => {
        expect(component).toBeTruthy();
    });

    it("should get its poses from the service", () => {
        posesSubject.next([pose1, pose2]);
        expect(posesSubscriber).toHaveBeenCalledWith([pose1, pose2]);
        posesSubject.next([pose3]);
        expect(posesSubscriber).toHaveBeenCalledWith([pose3]);
    });

    it("should save the pose", async () => {
        const name = "name";
        let nameFormValueBefore: string = "";
        let modalPromise!: Promise<any>;
        const mockRef: NgbModalRef = {
            get result() {
                const promise = new Promise((resolve, _reject) => {
                    nameFormValueBefore = component.nameFormControl.value!;
                    component.nameFormControl.setValue(name);
                    resolve(undefined);
                });
                modalPromise = promise;
                return promise;
            },
        } as NgbModalRef;
        modalService.open.and.returnValue(mockRef);
        poseService.saveCurrentPose.and.returnValue(of(pose3));

        component.savePose();
        await modalPromise;

        expect(nameFormValueBefore).toEqual("New pose");
        expect(component.modalTitle).toEqual("Add new pose");
        expect(poseService.saveCurrentPose).toHaveBeenCalledOnceWith(name);
        expect(component.selectedPoseId).toEqual(pose3.poseId);
    });

    it("should rename the pose", async () => {
        const name = "name";
        const pose2Renamed = new Pose(name, pose2.poseId);
        let nameFormValueBefore: string = "";
        let modalPromise!: Promise<any>;
        const mockRef: NgbModalRef = {
            get result() {
                const promise = new Promise((resolve, _reject) => {
                    nameFormValueBefore = component.nameFormControl.value!;
                    component.nameFormControl.setValue(name);
                    resolve(undefined);
                });
                modalPromise = promise;
                return promise;
            },
        } as NgbModalRef;
        modalService.open.and.returnValue(mockRef);
        poseService.saveCurrentPose.and.returnValue(of(pose2Renamed));

        component.renamePose(pose2);
        await modalPromise;

        expect(nameFormValueBefore).toEqual(pose2.name);
        expect(component.modalTitle).toEqual("Rename pose");
        expect(poseService.renamePose).toHaveBeenCalledOnceWith(
            pose2.poseId,
            name,
        );
        expect(component.selectedPoseId).toEqual(pose2.poseId);
    });

    it("should delete the pose", () => {
        component.deletePose(pose1);
        expect(poseService.deletePose).toHaveBeenCalledOnceWith(pose1.poseId);
    });

    it("should apply the pose", () => {
        component.applyPose(pose2);
        expect(poseService.applyPose).toHaveBeenCalledOnceWith(pose2.poseId);
        expect(component.selectedPoseId).toEqual(pose2.poseId);
    });

    it("should select the pose", () => {
        component.selectPose(pose3);
        expect(component.selectedPoseId).toEqual(pose3.poseId);
    });

    it("should prompt before overwriting the selected pose from current joints", () => {
        component.requestUpdatePose(pose1);

        expect(component.selectedPoseId).toEqual(pose1.poseId);
        expect(component.pendingUpdatePose).toEqual(pose1);
        expect(poseService.updatePoseFromCurrentJoints).not.toHaveBeenCalled();
    });

    it("should update the pose from current joints after confirmation", () => {
        poseService.updatePoseFromCurrentJoints.and.returnValue(of(undefined));

        component.requestUpdatePose(pose1);
        component.confirmUpdatePoseFromCurrentJoints();

        expect(
            poseService.updatePoseFromCurrentJoints,
        ).toHaveBeenCalledOnceWith(pose1.poseId);
        expect(component.selectedPoseId).toEqual(pose1.poseId);
        expect(component.pendingUpdatePose).toBeUndefined();
        expect(matSnackBarService.open).toHaveBeenCalledOnceWith(
            "Pose updated successfully",
            "",
            {panelClass: "cerebra-toast", duration: 3000},
        );
    });

    it("should not update the pose when update confirmation is cancelled", () => {
        component.requestUpdatePose(pose1);
        component.cancelUpdatePoseMotorPositions();

        expect(poseService.updatePoseFromCurrentJoints).not.toHaveBeenCalled();
        expect(component.pendingUpdatePose).toBeUndefined();
    });

    it("should not rename a non-deletable pose", () => {
        const nonDeletablePose = new Pose(
            "Calibration",
            "id-calibration",
            false,
        );
        component.renamePose(nonDeletablePose);
        expect(poseService.renamePose).not.toHaveBeenCalled();
    });

    it("should not update a non-deletable, non-Startup/Resting pose", () => {
        const nonDeletablePose = new Pose(
            "Calibration",
            "id-calibration",
            false,
        );
        component.requestUpdatePose(nonDeletablePose);
        expect(poseService.updatePoseFromCurrentJoints).not.toHaveBeenCalled();
        expect(component.pendingUpdatePose).toBeUndefined();
    });
});
