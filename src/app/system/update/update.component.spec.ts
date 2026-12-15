import {
    ComponentFixture,
    TestBed,
    fakeAsync,
    tick,
} from "@angular/core/testing";
import {HttpErrorResponse} from "@angular/common/http";
import {DatePipe} from "@angular/common";
import {of, throwError} from "rxjs";
import {UpdateComponent} from "./update.component";
import {
    AvailableUpdates,
    InstalledRevisions,
    UpdateService,
    UpdateStatus,
} from "./update.service";

describe("UpdateComponent", () => {
    let component: UpdateComponent;
    let fixture: ComponentFixture<UpdateComponent>;
    let updateServiceSpy: jasmine.SpyObj<UpdateService>;

    // Copy of the live GET /api/system/revision document (192.168.1.217, 2026-09-21).
    const installed: InstalledRevisions = {
        imageVersion: "v0.6.2",
        isReleaseTag: true,
        channel: "release",
        repositories: {
            cerebra: {
                buildTime: "2026-09-21T13:21:15.376559+00:00",
                channel: "develop",
                gitSha: "0cafe8d7cadcc038f9f4dc855cc3eea2f9d9681a",
                repository: "cerebra",
            },
            "pib-backend": {
                buildTime: "2026-09-21T13:21:15.332111+00:00",
                channel: "develop",
                gitSha: "ce2ec8fd337b76c18174382aac2b12d8222c79bd",
                repository: "pib-backend",
            },
        },
    };
    const cerebraSha = "0cafe8d7cadcc038f9f4dc855cc3eea2f9d9681a";
    const backendSha = "ce2ec8fd337b76c18174382aac2b12d8222c79bd";
    const availability: AvailableUpdates = {
        checkedAt: "2026-09-21T11:00:00Z",
        repositories: {
            "pib-backend": {
                installed: backendSha,
                target: "333333333333cccccccc",
                updateAvailable: true,
            },
            cerebra: {
                installed: cerebraSha,
                updateAvailable: "unknown",
            },
        },
    };
    const idleStatus: UpdateStatus = {
        state: "idle",
        classification: "idle",
    };
    // Timestamps of the live GET /api/system/update/status document.
    const startedAt = "2026-09-21T13:13:26Z";
    const updatedAt = "2026-09-21T13:21:15.423006+00:00";
    const formatDate = (value: string): string =>
        new DatePipe("en-US").transform(value, "medium") ?? "";

    it("should format the release notes as a list and keep the rest behind a click", () => {
        const notes = [
            "## Highlights",
            ...Array.from({length: 10}, (_, index) => `* Bullet ${index + 1}`),
        ].join("\n");
        component.availability = {
            ...availability,
            checkedAt: "2026-10-14T00:00:00Z",
            checkId: "check-1",
            state: "completed",
            channel: "release",
            recommendation: {
                tag: "v0.6.5",
                relation: "channel-change",
                installable: true,
                ordinaryUpdate: true,
                notes,
            },
            releases: [
                {
                    tag: "v0.6.5",
                    relation: "channel-change",
                    installable: true,
                    notes,
                },
            ],
        };
        component.chosenTag = "v0.6.5";
        fixture.detectChanges();

        const notesBox = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test="TXT_Release_Notes"]',
        ) as HTMLElement;

        // The Markdown bullets are a list now instead of one flowing text.
        expect(notesBox.querySelectorAll("li").length).toBeGreaterThan(0);
        expect(notesBox.textContent).toContain("Bullet 1");
        expect(notesBox.textContent).not.toContain("##");

        // Collapsed: a few lines and "...", the rest waits for the click.
        expect(component.hasMoreReleaseNotes).toBeTrue();
        expect(notesBox.textContent).toContain("...");
        expect(notesBox.textContent).not.toContain("Bullet 10");

        // Clicking the button is the real path: the template event marks the component for a check,
        // which a direct call to the method would not (OnPush), so the DOM follows.
        const toggleButton = notesBox.querySelector(
            "#btn-toggle-release-notes",
        ) as HTMLButtonElement;
        expect(toggleButton).not.toBeNull();
        toggleButton.click();
        fixture.detectChanges();

        expect(component.releaseNotesExpanded).toBeTrue();
        expect(component.hasMoreReleaseNotes).toBeFalse();

        // The list is rebuilt on expand, so the element has to be queried again.
        const expandedBox = (
            fixture.nativeElement as HTMLElement
        ).querySelector('[data-test="TXT_Release_Notes"]') as HTMLElement;
        expect(expandedBox.textContent).not.toContain("...");
        expect(expandedBox.textContent).toContain("Show fewer release notes");
    });

    beforeEach(async () => {
        updateServiceSpy = jasmine.createSpyObj("UpdateService", [
            "getInstalledRevisions",
            "getAvailableUpdates",
            "checkForUpdates",
            "getStatus",
            "getLog",
            "startUpdate",
            "cancelUpdate",
            "purgeDockerCache",
        ]);
        updateServiceSpy.getInstalledRevisions.and.returnValue(of(installed));
        updateServiceSpy.getAvailableUpdates.and.returnValue(of(availability));
        updateServiceSpy.checkForUpdates.and.returnValue(
            of({
                schemaVersion: 1,
                checkId: "check-default",
                channel: "release",
                requestedAt: "2026-10-10T00:00:00Z",
                actor: "test",
            }),
        );
        updateServiceSpy.getStatus.and.returnValue(of(idleStatus));
        updateServiceSpy.getLog.and.returnValue(
            of({offset: 0, nextOffset: 4, content: "log\n"}),
        );
        updateServiceSpy.startUpdate.and.returnValue(
            of({
                job: {
                    schemaVersion: 1,
                    jobId: "job-1",
                    requestedAt: "2026-10-10T00:00:00Z",
                    actor: "test",
                    channel: "develop",
                    force: true,
                    confirmation: "UPDATE" as const,
                    targetKind: "develop-pin",
                    targets: {
                        "pib-backend": "a".repeat(40),
                        cerebra: "b".repeat(40),
                    },
                },
                status: {
                    state: "queued",
                    classification: "queued",
                    jobId: "job-1",
                },
            }),
        );
        updateServiceSpy.cancelUpdate.and.returnValue(
            of({
                status: {
                    state: "cancelled",
                    classification: "failed",
                },
            }),
        );

        await TestBed.configureTestingModule({
            imports: [UpdateComponent],
            providers: [{provide: UpdateService, useValue: updateServiceSpy}],
        }).compileComponents();

        fixture = TestBed.createComponent(UpdateComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        sessionStorage.removeItem("pib.update.jobId");
        fixture.destroy();
    });

    it("loads and renders installed revisions and availability", () => {
        const compiled = fixture.nativeElement as HTMLElement;

        expect(updateServiceSpy.getInstalledRevisions).toHaveBeenCalled();
        expect(updateServiceSpy.getAvailableUpdates).toHaveBeenCalled();
        expect(compiled.textContent).toContain("v0.6.2");
        expect(compiled.textContent).toContain(backendSha.slice(0, 12));
        expect(compiled.textContent).toContain("Update available");
        expect(compiled.textContent).toContain(
            "Update availability is unknown.",
        );
        expect(compiled.textContent).not.toContain(
            "target revision was not provided",
        );
    });

    it("renders the gitSha of the API document in the revision column and in the result list", fakeAsync(() => {
        const compiled = fixture.nativeElement as HTMLElement;
        const revisionCells = Array.from(
            compiled.querySelectorAll<HTMLElement>(
                "#table-installed-revisions tbody code.revision",
            ),
        );

        expect(revisionCells.map((cell) => cell.textContent?.trim())).toEqual([
            cerebraSha.slice(0, 12),
            backendSha.slice(0, 12),
        ]);
        expect(revisionCells.map((cell) => cell.getAttribute("title"))).toEqual(
            [cerebraSha, backendSha],
        );
        expect(
            compiled.querySelector("#table-installed-revisions")?.textContent,
        ).not.toContain("unknown");

        updateServiceSpy.getStatus.and.returnValue(
            of({
                state: "done",
                classification: "succeeded",
                startedAt,
                updatedAt,
            }),
        );
        component.refreshStatus();
        tick();
        fixture.detectChanges();

        const resultRevisions = Array.from(
            compiled.querySelectorAll<HTMLElement>(
                "#update-result code.revision",
            ),
        );
        expect(resultRevisions.map((cell) => cell.textContent?.trim())).toEqual(
            [cerebraSha.slice(0, 12), backendSha.slice(0, 12)],
        );
        expect(
            compiled.querySelector("#update-result")?.textContent,
        ).not.toContain("unknown");
    }));

    it("renders the timestamps of the status document and 'not reported' for a missing one", fakeAsync(() => {
        const compiled = fixture.nativeElement as HTMLElement;
        const timestampText = (test: string): string =>
            compiled
                .querySelector(`[data-test='${test}']`)
                ?.textContent?.trim() ?? "";

        updateServiceSpy.getStatus.and.returnValue(
            of({
                state: "done",
                classification: "succeeded",
                jobId: "job-42",
                startedAt,
                updatedAt,
            }),
        );
        component.refreshStatus();
        tick();
        fixture.detectChanges();

        expect(timestampText("TXT_Update_Started_At")).toBe(
            formatDate(startedAt),
        );
        expect(timestampText("TXT_Update_Updated_At")).toBe(
            formatDate(updatedAt),
        );
        expect(
            compiled.querySelector("[data-test='TXT_Update_Completed_At']"),
        ).toBeNull();

        updateServiceSpy.getStatus.and.returnValue(
            of({
                state: "failed",
                classification: "failed",
                jobId: "job-43",
                updatedAt,
            }),
        );
        component.refreshStatus();
        tick();
        fixture.detectChanges();

        expect(timestampText("TXT_Update_Started_At")).toBe("not reported");
        expect(timestampText("TXT_Update_Updated_At")).toBe(
            formatDate(updatedAt),
        );
    }));

    it("treats unknown, blank, and unparseable timestamps as missing dates", () => {
        expect(component.validDate("unknown")).toBeNull();
        expect(component.validDate(" unknown ")).toBeNull();
        expect(component.validDate("")).toBeNull();
        expect(component.validDate("   ")).toBeNull();
        expect(component.validDate(null)).toBeNull();
        expect(component.validDate(undefined)).toBeNull();
        expect(component.validDate("not-a-date")).toBeNull();

        expect(component.validDate(startedAt)).toBe(startedAt);
        expect(component.validDate(updatedAt)).toBe(updatedAt);
    });

    it("renders 'not reported' instead of passing unknown timestamps to DatePipe", () => {
        const errorSpy = spyOn(console, "error");
        component.installed = {
            imageVersion: "v0.6.2",
            isReleaseTag: true,
            channel: "release",
            repositories: {
                cerebra: {
                    buildTime: "unknown",
                    channel: "release",
                    gitSha: cerebraSha,
                },
                "pib-backend": {
                    buildTime: "unknown",
                    channel: "release",
                    gitSha: backendSha,
                },
            },
        };
        component.availability = {
            ...availability,
            checkedAt: "unknown",
            state: "completed",
        };
        component.status = {
            state: "done",
            classification: "succeeded",
            startedAt: "unknown",
            updatedAt: "unknown",
            completedAt: "unknown",
        };
        expect(() => fixture.detectChanges()).not.toThrow();

        const el = fixture.nativeElement as HTMLElement;
        const buildTimeCells = Array.from(
            el.querySelectorAll<HTMLElement>(
                "#table-installed-revisions tbody tr td:last-child",
            ),
        );
        expect(buildTimeCells.length).toBe(2);
        buildTimeCells.forEach((cell) => {
            expect(cell.textContent?.trim()).toBe("not reported");
        });

        const timestampText = (test: string): string =>
            el.querySelector(`[data-test='${test}']`)?.textContent?.trim() ??
            "";
        expect(timestampText("TXT_Update_Started_At")).toBe("not reported");
        expect(timestampText("TXT_Update_Updated_At")).toBe("not reported");
        expect(el.textContent).toContain("time not reported");
        expect(el.textContent).not.toContain("Unable to convert");

        const datePipeErrors = errorSpy.calls
            .allArgs()
            .filter((args) =>
                args.some(
                    (arg) =>
                        typeof arg === "string" &&
                        (arg.includes("NG02100") ||
                            arg.includes("Unable to convert")),
                ),
            );
        expect(datePipeErrors).toEqual([]);
    });

    it("omits the confirmation-type install blocker from the DOM while other blockers render", () => {
        component.status = {
            state: "idle",
            classification: "idle",
            readiness: {ready: true, checks: []},
        };
        component.confirmation = "";
        fixture.detectChanges();

        expect(component.installBlocker).toBe("Type UPDATE to confirm.");
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test="TXT_Install_Blocker"]',
            ),
        ).toBeNull();

        component.confirmation = "UPDATE";
        component.channel = "release";
        component.chosenTag = "v0.6.2";
        component.availability = {
            ...availability,
            checkId: "check-1",
            state: "completed",
            channel: "release",
            releases: [
                {
                    tag: "v0.6.2",
                    relation: "current",
                    installable: true,
                },
            ],
        };
        (component as any).cdr.markForCheck();
        fixture.detectChanges();

        expect(component.installBlocker).toBe(
            "That published release is already installed.",
        );
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test="TXT_Install_Blocker"]',
            )?.textContent,
        ).toContain("That published release is already installed.");
    });

    it("accepts only release or develop and the exact confirmation token", () => {
        component.confirmation = "UPDATE";
        component.channel = "main";
        expect(component.canStart).toBeFalse();

        component.channel = "release";
        component.confirmation = "update";
        expect(component.canStart).toBeFalse();

        component.confirmation = "UPDATE";
        component.availability = {
            ...availability,
            checkId: "check-1",
            state: "completed",
            recommendation: {
                tag: "v1.2.3",
                relation: "newer",
                installable: true,
                ordinaryUpdate: true,
            },
        };
        component.status = {
            state: "idle",
            classification: "idle",
            readiness: {ready: true, checks: []},
        };
        expect(component.canStart).toBeTrue();
    });

    it("starts only on demand with channel, force, and confirmation", () => {
        expect(updateServiceSpy.startUpdate).not.toHaveBeenCalled();

        component.channel = "develop";
        component.force = true;
        component.acknowledgeException = true;
        component.confirmation = "UPDATE";
        component.availability = {
            ...availability,
            checkId: "check-dev",
            channel: "develop",
            state: "completed",
            repositories: {
                "pib-backend": {
                    installed: backendSha,
                    target: "a".repeat(40),
                    updateAvailable: true,
                },
                cerebra: {
                    installed: cerebraSha,
                    target: "b".repeat(40),
                    updateAvailable: true,
                },
            },
        };
        component.status = {
            state: "idle",
            classification: "idle",
            readiness: {ready: true, checks: []},
        };
        component.startUpdate();

        expect(updateServiceSpy.startUpdate).toHaveBeenCalledWith({
            channel: "develop",
            force: true,
            confirmation: "UPDATE",
            pin: true,
            checkId: "check-dev",
        });
        expect(component.status?.state).toBe("queued");
        expect(component.isActive).toBeTrue();
    });

    it("keeps polling until the availability document matches the requested check", fakeAsync(() => {
        const stale = {
            ...availability,
            checkId: "old-check",
            state: "completed",
        };
        const fresh = {
            ...availability,
            checkId: "new-check",
            state: "completed",
            checkedAt: "2026-10-10T00:05:00Z",
        };
        updateServiceSpy.checkForUpdates.and.returnValue(
            of({
                schemaVersion: 1,
                checkId: "new-check",
                channel: "release",
                requestedAt: "2026-10-10T00:00:00Z",
                actor: "test",
            }),
        );
        updateServiceSpy.getAvailableUpdates.and.returnValues(
            of(stale),
            of(fresh),
        );
        updateServiceSpy.checkForUpdates.calls.reset();
        updateServiceSpy.getAvailableUpdates.calls.reset();

        component.channel = "release";
        component.checkForUpdates();

        expect(updateServiceSpy.checkForUpdates).toHaveBeenCalledWith(
            "release",
        );
        expect(component.availabilityLoading).toBeTrue();
        expect(component.availability?.checkId).not.toBe("new-check");
        tick(2000);
        expect(component.availability?.checkId).toBe("new-check");
        expect(component.availabilityLoading).toBeFalse();
    }));

    it("degrades clearly when PR-1813 availability returns 404", () => {
        updateServiceSpy.getAvailableUpdates.and.returnValue(
            throwError(
                () =>
                    new HttpErrorResponse({
                        status: 404,
                        error: {error: "not found"},
                    }),
            ),
        );

        component.loadAvailableUpdates();
        fixture.detectChanges();

        expect(component.availabilityUnavailable).toContain(
            "not available yet (backend story PR-1813)",
        );
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                "[data-test='TXT_Availability_Unavailable']",
            ),
        ).toBeTruthy();
    });

    it("shows a repair hint when the update runner returns 503", () => {
        updateServiceSpy.getStatus.and.returnValue(
            throwError(
                () =>
                    new HttpErrorResponse({
                        status: 503,
                        error: {state: "runner_missing"},
                    }),
            ),
        );

        component.refreshStatus();
        fixture.detectChanges();

        expect(component.serviceUnavailable).toContain(
            "update runner is missing",
        );
    });

    it("polls live status and appends logs using nextOffset", fakeAsync(() => {
        const running: UpdateStatus = {
            state: "building",
            classification: "running",
            jobId: "job-2",
            attempt: 1,
            maxAttempts: 3,
        };
        const done: UpdateStatus = {
            ...running,
            state: "done",
            classification: "succeeded",
        };
        updateServiceSpy.getStatus.calls.reset();
        updateServiceSpy.getLog.calls.reset();
        updateServiceSpy.getStatus.and.returnValues(of(running), of(done));
        updateServiceSpy.getLog.and.returnValues(
            of({offset: 0, nextOffset: 5, content: "first"}),
            of({offset: 5, nextOffset: 9, content: "next"}),
        );

        const pollingFixture = TestBed.createComponent(UpdateComponent);
        pollingFixture.detectChanges();
        tick(2000);

        expect(updateServiceSpy.getStatus.calls.count()).toBe(2);
        expect(updateServiceSpy.getLog.calls.argsFor(0)).toEqual([0]);
        expect(updateServiceSpy.getLog.calls.argsFor(1)).toEqual([5]);
        expect(pollingFixture.componentInstance.log).toBe("firstnext");
        expect(pollingFixture.componentInstance.status?.state).toBe("done");

        pollingFixture.destroy();
    }));

    it("retries log reads after an error instead of stopping on the first failure", fakeAsync(() => {
        const running: UpdateStatus = {
            state: "fetching",
            classification: "running",
        };
        updateServiceSpy.getStatus.and.returnValue(of(running));
        updateServiceSpy.getLog.and.returnValue(
            throwError(
                () =>
                    new HttpErrorResponse({
                        status: 500,
                        error: {error: "log failed"},
                    }),
            ),
        );

        const pollingFixture = TestBed.createComponent(UpdateComponent);
        pollingFixture.detectChanges();
        tick(4000);

        expect(updateServiceSpy.getLog.calls.count()).toBeGreaterThan(1);
        expect(pollingFixture.componentInstance.logError).toBe("log failed");
        expect(pollingFixture.componentInstance.isActive).toBeTrue();

        pollingFixture.destroy();
    }));

    it("renders failure warnings and cancelled results distinctly", fakeAsync(() => {
        const rolledBack: UpdateStatus = {
            state: "rolled_back",
            classification: "rolled_back",
            message: "verification failed",
            unhealthyServices: ["camera"],
        };
        const cancelled: UpdateStatus = {
            state: "cancelled",
            classification: "failed",
            message: "cancelled by operator",
        };

        updateServiceSpy.getStatus.and.returnValue(of(rolledBack));
        component.refreshStatus();
        tick();
        fixture.detectChanges();

        let compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.textContent).toContain(
            "Update failed and was rolled back",
        );
        expect(compiled.textContent).toContain("verification failed");
        expect(compiled.textContent).toContain(
            "already unhealthy before the update do not fail it",
        );

        updateServiceSpy.getStatus.and.returnValue(of(cancelled));
        component.refreshStatus();
        tick();
        fixture.detectChanges();

        compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.textContent).toContain("Update cancelled");
        expect(compiled.textContent).toContain("cancelled by operator");
        expect(compiled.querySelector(".result-cancelled")).toBeTruthy();
    }));

    it("states both replacement downtime and force data loss warnings", () => {
        const text = (fixture.nativeElement as HTMLElement).textContent ?? "";

        expect(text).toContain("replaces the running stack");
        expect(text).toContain("running programs to stop");
        expect(text).toContain("git reset --hard");
        expect(text).toContain("git clean -fd");
    });

    it("shows release image version and channel on the installed-version card", () => {
        component.installed = {
            imageVersion: "v0.7.12",
            isReleaseTag: true,
            channel: "release",
            repositories: {},
        };
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(
            el
                .querySelector('[data-test="TXT_Image_Version"]')
                ?.textContent?.trim(),
        ).toBe("v0.7.12");
        expect(
            el
                .querySelector('[data-test="TXT_Device_Channel"]')
                ?.textContent?.trim(),
        ).toBe("release");
    });

    it("formats develop installs with git revision and date on the installed-version card", () => {
        component.installed = {
            imageVersion: "develop",
            isReleaseTag: false,
            channel: "unknown",
            repositories: {
                "pib-backend": {
                    gitSha: "47021d5a99887766",
                    buildTime: "2026-11-10T14:00:00Z",
                    channel: "unknown",
                },
            },
        };
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(
            el
                .querySelector('[data-test="TXT_Image_Version"]')
                ?.textContent?.trim(),
        ).toBe("develop (47021d5a, 2026-11-10)");
        expect(
            el
                .querySelector('[data-test="TXT_Device_Channel"]')
                ?.textContent?.trim(),
        ).toBe("develop");
    });

    it("offers a one-click Retry with force update button when an update fails due to local changes", fakeAsync(() => {
        component.availability = {
            ...availability,
            checkId: "check-1",
            state: "completed",
            channel: "release",
            recommendation: {
                tag: "v1.2.3",
                relation: "newer",
                installable: true,
                ordinaryUpdate: true,
            },
        };
        updateServiceSpy.getStatus.and.returnValue(
            of({
                state: "failed",
                classification: "failed",
                message:
                    "pib-backend has local changes; retry with force=true to discard: ?? tests/results/",
                readiness: {ready: true, checks: []},
            }),
        );
        component.refreshStatus();
        tick();
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        const retryBtn = el.querySelector<HTMLButtonElement>(
            '[data-test="BTN_Retry_Force_Update"]',
        );
        expect(retryBtn).toBeTruthy();

        retryBtn!.click();
        tick();

        expect(component.force).toBeTrue();
        expect(updateServiceSpy.startUpdate).toHaveBeenCalledWith(
            jasmine.objectContaining({
                channel: "release",
                force: true,
                confirmation: "UPDATE",
            }),
        );
    }));

    it("renders preflight readiness checks and blocks update start when disk_space fails", () => {
        component.status = {
            state: "idle",
            classification: "idle",
            readiness: {
                ready: false,
                checks: [
                    {
                        name: "shared_directory",
                        status: "ok",
                        detail: "Shared update directory is mounted and writable.",
                    },
                    {
                        name: "disk_space",
                        status: "failed",
                        detail: "Insufficient free disk space for this update: required 16384 MiB (16777216 KiB), available 15597 MiB (15971308 KiB).",
                        repair: "Free space (docker builder prune -af; docker image prune -f), then retry.",
                    },
                ],
            },
        };
        component.confirmation = "UPDATE";
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(component.canStart).toBeFalse();
        expect(
            el
                .querySelector('[data-test="BADGE_Update_Readiness"]')
                ?.textContent?.trim(),
        ).toBe("Prerequisites not met");
        const diskChip = el.querySelector(
            '[data-test="CHK_Preflight_disk_space"]',
        );
        expect(diskChip).toBeTruthy();
        expect(diskChip?.classList.contains("preflight-failed")).toBeTrue();
        expect(diskChip?.textContent).toContain("Free disk space");
        expect(diskChip?.textContent).toContain("15597 MiB");

        const purgeBtn = el.querySelector<HTMLButtonElement>(
            '[data-test="BTN_Update_Purge_Docker"]',
        );
        expect(purgeBtn).toBeTruthy();
        expect(purgeBtn?.textContent).toContain(
            "Purge unused Docker resources",
        );
        expect(purgeBtn?.title).toContain("unused volumes");
        spyOn(window, "confirm").and.returnValue(true);
        updateServiceSpy.purgeDockerCache.and.returnValue(
            of({
                status: "success",
                message: "Docker purge completed: 4.2 GB freed.",
                reclaimedHuman: "4.2 GB",
            }),
        );
        purgeBtn!.click();
        fixture.detectChanges();
        expect(window.confirm).toHaveBeenCalledWith(
            jasmine.stringMatching(
                /unused volumes.*stopped containers.*permanently delete/i,
            ),
        );
        expect(updateServiceSpy.purgeDockerCache).toHaveBeenCalled();
        expect(component.purgeNotice).toContain("4.2 GB freed");
    });

    it("does not purge Docker resources when the destructive confirmation is canceled", () => {
        spyOn(window, "confirm").and.returnValue(false);

        component.purgeDockerForUpdate();

        expect(updateServiceSpy.purgeDockerCache).not.toHaveBeenCalled();
        expect(component.purgingDocker).toBeFalse();
    });

    it("shows partial Docker cleanup as a failure with the backend reason", () => {
        spyOn(window, "confirm").and.returnValue(true);
        updateServiceSpy.purgeDockerCache.and.returnValue(
            of({
                status: "partial",
                message:
                    "Docker cleanup completed: 1.0 GB freed. 1 step failed.",
                reclaimedHuman: "1.0 GB",
                errors: ["images: cannot read deployment recovery state"],
            }),
        );

        component.purgeDockerForUpdate();
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(
            el.querySelector('[data-test="TXT_Update_Purge_Notice"]'),
        ).toBeNull();
        expect(el.querySelector(".alert-danger")?.textContent).toContain(
            "images: cannot read deployment recovery state",
        );
    });

    it("does not collapse release notes when only 1 or 2 lines would be hidden", () => {
        const notes = [
            "## Highlights",
            ...Array.from({length: 6}, (_, index) => `* Bullet ${index + 1}`),
        ].join("\n");
        component.availability = {
            ...availability,
            checkedAt: "2026-10-14T00:00:00Z",
            checkId: "check-1",
            state: "completed",
            channel: "release",
            recommendation: {
                tag: "v0.6.5",
                relation: "newer",
                installable: true,
                ordinaryUpdate: true,
                notes,
            },
        };
        fixture.detectChanges();

        expect(component.hasMoreReleaseNotes).toBeFalse();
        const notesBox = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test="TXT_Release_Notes"]',
        ) as HTMLElement;
        expect(notesBox.textContent).toContain("Bullet 6");
        expect(notesBox.querySelector("#btn-toggle-release-notes")).toBeNull();
    });

    it("renders active log preview, elapsed timer, and structured expert sections", () => {
        const startedIso = new Date(Date.now() - 65000).toISOString();
        component.status = {
            state: "building",
            classification: "active",
            startedAt: startedIso,
            message: "Updating and recreating pib-backend containers",
        };
        component.log =
            "[2026-11-11T22:00:00Z] Pulling ghcr.io/pib-rocks/cerebra:v0.7.13";
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(
            el.querySelector('[data-test="TXT_Update_Elapsed"]')?.textContent,
        ).toContain("1m");
        expect(
            el.querySelector('[data-test="TXT_Update_Active_Log_Preview"]')
                ?.textContent,
        ).toContain("Pulling ghcr.io/pib-rocks/cerebra:v0.7.13");
        expect(
            el.querySelector('[data-test="SEC_Expert_Channel"]'),
        ).toBeTruthy();
        expect(
            el.querySelector('[data-test="SEC_Expert_Revisions"]'),
        ).toBeTruthy();
        expect(el.querySelector('[data-test="SEC_Expert_Log"]')).toBeTruthy();
    });
});
