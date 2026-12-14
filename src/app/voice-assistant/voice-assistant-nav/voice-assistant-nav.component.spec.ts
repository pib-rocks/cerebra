import {Provider, provideZonelessChangeDetection} from "@angular/core";
import {ComponentFixture, TestBed} from "@angular/core/testing";

import {VoiceAssistantNavComponent} from "./voice-assistant-nav.component";
import {RouterTestingModule} from "@angular/router/testing";
import {ReactiveFormsModule} from "@angular/forms";
import {BoolToOnOffPipe} from "../../shared/pipes/bool-to-on-off-pipe.pipe";
import {SidebarElement} from "src/app/shared/interfaces/sidebar-element.interface";
import {ActivatedRoute, Event, NavigationStart, Router} from "@angular/router";
import {BehaviorSubject, Subject} from "rxjs";
import {NgbModal} from "@ng-bootstrap/ng-bootstrap";
import {VoiceAssistant} from "src/app/shared/types/voice-assistant";
import {VoiceAssistantService} from "src/app/shared/services/voice-assistant.service";
import {TokenService} from "src/app/shared/services/token.service";
import {VisibleStateService} from "src/app/shared/services/visible-state.service";
import {visibleConversation} from "src/app/shared/types/visible-state";
import {createServiceSpy} from "src/app/shared/testing/create-service-spy";

describe("VoiceAssistantNavComponent", () => {
    let component: VoiceAssistantNavComponent;
    let fixture: ComponentFixture<VoiceAssistantNavComponent>;
    let elements: SidebarElement[];
    let personalities: VoiceAssistant[];
    let router: Router;
    let subject: BehaviorSubject<SidebarElement[]>;
    let spyOnRouterUrl: jasmine.Spy;
    let navigate: jasmine.Spy;
    let _voiceAssistantService: jasmine.SpyObj<VoiceAssistantService>;

    beforeEach(async () => {
        personalities = [];
        await TestBed.configureTestingModule({
            imports: [
                RouterTestingModule,
                ReactiveFormsModule,
                VoiceAssistantNavComponent,
                BoolToOnOffPipe,
            ],
            providers: navProviders(personalities),
        }).compileComponents();
        router = TestBed.inject(Router);
        elements = navElements();
        personalities.push(...(elements as VoiceAssistant[]));
        subject = new BehaviorSubject<SidebarElement[]>(elements);
        fixture = TestBed.createComponent(VoiceAssistantNavComponent);
        component = fixture.componentInstance;
        component.subject = subject;
        spyOnRouterUrl = spyOnProperty(router, "url").and.returnValue(
            "/voice-assistant/01234567-0123-0123-0123-0123456789ab",
        );
        navigate = spyOn(router, "navigate").and.resolveTo(true);
        _voiceAssistantService = TestBed.inject(
            VoiceAssistantService,
        ) as jasmine.SpyObj<VoiceAssistantService>;

        fixture.detectChanges();
    });

    afterEach(() => {
        TestBed.inject(NgbModal).dismissAll();
    });

    it("should create", () => {
        expect(component).toBeTruthy();
    });

    it("should retrieve the correct route or undefined", () => {
        component.sidebarElements = elements;
        let route = component.getRedirectRoute();
        expect(route).toBe(component.sidebarElements[0].getUUID());
        spyOnRouterUrl.and.returnValue("123");
        route = component.getRedirectRoute();
        expect(route).toBeFalsy();
    });

    it("lists every personality in a drop-down with the active one selected", () => {
        const select = personalitySelect(fixture);
        const label = fixture.nativeElement.querySelector(
            "label[for='personality-select']",
        ) as HTMLLabelElement;
        expect(label.textContent?.trim()).toBe("Personality");
        expect(select.getAttribute("aria-labelledby")).toBe(
            "personality-select-label",
        );
        expect(optionLabels(select)).toEqual(
            elements.map((element) => element.getName()),
        );
        expect(select.value).toBe(elements[0].getUUID());
        // One place, one name: the drop-down shows it, the header does not repeat it.
        expect(
            fixture.nativeElement.querySelector("#active-personality-name"),
        ).toBeNull();
        expect(optionLabels(select)).toContain(elements[0].getName());
    });

    it("navigates to the personality chosen in the drop-down", () => {
        navigate.calls.reset();
        const select = personalitySelect(fixture);
        const target = elements[2];

        select.value = target.getUUID();
        select.dispatchEvent(new Event("change"));

        expect(navigate).toHaveBeenCalledWith([target.getUUID(), "chat"], {
            relativeTo: TestBed.inject(ActivatedRoute),
        });
        expect(component.selectedPersonalityId).toBe(target.getUUID());
    });

    it("shows a newly created personality in the drop-down as the selected one", () => {
        const created = new VoiceAssistant(
            "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            "Fresh Persona",
            "",
            0,
            "",
        );

        subject.next([...elements, created]);
        fixture.detectChanges();

        const select = personalitySelect(fixture);
        expect(optionLabels(select)).toContain("Fresh Persona");
        expect(select.value).toBe(created.getUUID());
        const selected = Array.from(select.options).find(
            (option) => option.selected,
        );
        expect(selected?.value).toBe(created.getUUID());
        // The name lives in the drop-down only; the header must not repeat it.
        expect(
            fixture.nativeElement.querySelector("#active-personality-name"),
        ).toBeNull();
        expect(
            optionLabels(select).filter((label) =>
                label.includes("Fresh Persona"),
            ),
        ).toHaveSize(1);
    });

    it("places labelled person and settings buttons beside the add button", () => {
        component.button = {enabled: true, func: () => undefined};
        fixture.detectChanges();

        const header = fixture.nativeElement.querySelector(
            ".personality-header",
        ) as HTMLElement;
        expect(
            Array.from(header.querySelectorAll("button")).map(
                (button) => button.id,
            ),
        ).toEqual([
            "add-personality-button",
            "personality-description-button",
            "personality-settings-button",
        ]);

        const person = header.querySelector(
            "#personality-description-button",
        ) as HTMLButtonElement;
        const settings = header.querySelector(
            "#personality-settings-button",
        ) as HTMLButtonElement;
        expect(person.getAttribute("aria-label")).toBe(
            "Edit personality description",
        );
        expect(person.getAttribute("title")).toBe(
            "Edit personality description",
        );
        expect(person.querySelector(".bi-person")).not.toBeNull();
        expect(settings.getAttribute("aria-label")).toBe(
            "Personality settings",
        );
        expect(settings.getAttribute("title")).toBe("Personality settings");
        expect(settings.querySelector(".bi-gear")).not.toBeNull();
    });

    it("opens the personality description for editing from the person button", () => {
        openDescriptionEditor(fixture);

        const modal = descriptionModal();
        expect(modal).not.toBeNull();
        expect(
            modal
                ?.querySelector(".modal-content")
                ?.classList.contains("cerebra-modal"),
        ).toBeFalse();
        const editor = modal?.querySelector(
            "#textarea-personality",
        ) as HTMLTextAreaElement | null;
        expect(editor).not.toBeNull();
        expect(editor?.value).toBe("A written personality");
        expect(
            modal?.querySelector("#voice-assistant-model-select-right-sidebar"),
        ).toBeNull();
    });

    it("shows no close X in the identity dialog header", () => {
        openDescriptionEditor(fixture);

        const modal = descriptionModal();
        expect(modal).not.toBeNull();
        expect(
            modal?.querySelector("#personality-description-modal-header"),
        ).not.toBeNull();
        // PR-2418: the X is gone; only the explicit Save/Cancel actions close it.
        expect(
            modal?.querySelector("#personality-description-modal-close"),
        ).toBeNull();
        expect(
            modal?.querySelectorAll(
                "#personality-description-modal-header button",
            ).length,
        ).toBe(0);
        expect(
            modal?.querySelector("#personality-description-modal-title")
                ?.textContent,
        ).toContain("Personality description");
        expect(
            modal?.querySelectorAll("#personality-description-actions button")
                .length,
        ).toBe(2);
    });

    it("saves the typed identity once and closes the dialog from its Save action", async () => {
        openDescriptionEditor(fixture);
        typeInto(fixture, "Edited identity");
        _voiceAssistantService.updatePersonalityById.calls.reset();

        (
            descriptionModal()?.querySelector(
                "#personality-description-save",
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).toHaveBeenCalledTimes(1);
        const written =
            _voiceAssistantService.updatePersonalityById.calls.argsFor(0)[0];
        expect(written.getUUID()).toBe("01234567-0123-0123-0123-0123456789ab");
        expect(written.description).toBe("Edited identity");

        await settle(fixture);
        expect(descriptionModal()).toBeNull();
    });

    it("cancels without a write and reopens the previous description", async () => {
        openDescriptionEditor(fixture);
        typeInto(fixture, "Discarded identity");

        (
            descriptionModal()?.querySelector(
                "#personality-description-cancel",
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();

        await settle(fixture);
        expect(descriptionModal()).toBeNull();

        openDescriptionEditor(fixture);
        const reopened = descriptionModal()?.querySelector(
            "#textarea-personality",
        ) as HTMLTextAreaElement | null;
        expect(reopened?.value).toBe("A written personality");
        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
    });

    it("writes nothing while the user types in the identity dialog", async () => {
        openDescriptionEditor(fixture);
        typeInto(fixture, "Typed but not saved");

        await new Promise((resolve) => setTimeout(resolve, 1200));

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
        expect(descriptionModal()).not.toBeNull();
    });

    it("closes on a backdrop click without writing and keeps the old text", async () => {
        openDescriptionEditor(fixture);
        typeInto(fixture, "Backdrop loses this");

        descriptionModal()?.click();
        await settle();

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
        expect(descriptionModal()).toBeNull();

        openDescriptionEditor(fixture);
        expect(
            (
                descriptionModal()?.querySelector(
                    "#textarea-personality",
                ) as HTMLTextAreaElement | null
            )?.value,
        ).toBe("A written personality");
    });

    it("closes on Escape without writing and keeps the old text", async () => {
        openDescriptionEditor(fixture);
        typeInto(fixture, "Escape loses this");

        descriptionModal()?.dispatchEvent(
            new KeyboardEvent("keydown", {key: "Escape"}),
        );
        await settle();

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
        expect(descriptionModal()).toBeNull();

        openDescriptionEditor(fixture);
        expect(
            (
                descriptionModal()?.querySelector(
                    "#textarea-personality",
                ) as HTMLTextAreaElement | null
            )?.value,
        ).toBe("A written personality");
    });

    it("opens the shared add/edit dialog for the active personality from the settings button", () => {
        const openEdit = jasmine.createSpy("openEdit");
        component.editButton = {enabled: true, func: openEdit};
        fixture.detectChanges();

        const settings = fixture.nativeElement.querySelector(
            "#personality-settings-button",
        ) as HTMLButtonElement;
        expect(settings.disabled).toBeFalse();
        settings.click();

        expect(openEdit).toHaveBeenCalledWith(
            "01234567-0123-0123-0123-0123456789ab",
        );
        expect(document.body.querySelector(".modal.cerebra-modal")).toBeNull();
    });

    it("does not repeat the installation mode at the right of the chat header", () => {
        // The header carries the personality drop-down and the voice holder; the
        // installation mode is not a UI fact and must not be rendered at all.
        expect(
            fixture.nativeElement.querySelector(
                "[data-test=LBL_Installation_Mode]",
            ),
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector("#assistant-installation-mode"),
        ).toBeNull();
        const headerText = (
            fixture.nativeElement.querySelector(
                ".personality-header",
            ) as HTMLElement
        ).textContent;
        expect(headerText).not.toContain("Hermes agent");
        expect(headerText).not.toContain("Direct LLM");
    });

    it("shows who holds the voice at the right end of the personality row", () => {
        const header = fixture.nativeElement.querySelector(
            ".personality-header",
        ) as HTMLElement;
        const tools = header.querySelector(".personality-tools") as HTMLElement;
        const holder = header.querySelector(
            "app-conversation-status",
        ) as HTMLElement;
        const line = header.querySelector(
            "#assistant-voice-holder",
        ) as HTMLElement;

        expect(holder).not.toBeNull();
        expect(header.lastElementChild).toBe(holder);
        expect(tools.nextElementSibling).toBe(holder);
        expect(line.textContent).toContain("Nobody holds the voice");
        expect(header.querySelector("#animated-face")).toBeNull();
        expect(header.querySelector("#voice-channel-holder")).toBeNull();
        expect(header.querySelector("#header-conversation-state")).toBeNull();

        const headerStyle = getComputedStyle(header);
        expect(headerStyle.display).toBe("flex");
        expect(headerStyle.flexWrap).toBe("nowrap");

        const host = fixture.nativeElement as HTMLElement;
        host.style.maxWidth = "none";
        host.style.width = "1200px";
        fixture.detectChanges();
        expect(getComputedStyle(holder).marginLeft).not.toBe("0px");
        let headerBox = header.getBoundingClientRect();
        let holderBox = holder.getBoundingClientRect();
        expect(Math.abs(holderBox.right - headerBox.right)).toBeLessThan(2);

        host.style.width = "480px";
        fixture.detectChanges();
        headerBox = header.getBoundingClientRect();
        holderBox = holder.getBoundingClientRect();
        const selectBox = personalitySelect(fixture).getBoundingClientRect();
        const toolsBox = tools.getBoundingClientRect();
        const buttons = Array.from(
            tools.querySelectorAll("button"),
        ) as HTMLElement[];
        expect(holderBox.width).toBeGreaterThan(0);
        expect(holderBox.left).toBeGreaterThanOrEqual(selectBox.right - 1);
        expect(toolsBox.right).toBeLessThanOrEqual(holderBox.left + 1);
        expect(holderBox.right).toBeLessThanOrEqual(headerBox.right + 1);
        expect(Math.abs(holderBox.right - headerBox.right)).toBeLessThan(2);
        expect(holderBox.top).toBeLessThan(selectBox.bottom);
        expect(holderBox.bottom).toBeGreaterThan(selectBox.top);
        expect(selectBox.left).toBeGreaterThanOrEqual(headerBox.left - 1);
        for (const button of buttons) {
            const buttonBox = button.getBoundingClientRect();
            expect(buttonBox.left).toBeGreaterThanOrEqual(headerBox.left - 1);
            expect(buttonBox.right).toBeLessThanOrEqual(holderBox.left + 1);
        }
    });

    it("leaves the route alone when a personality is edited", () => {
        navigate.calls.reset();
        subject.next([...elements]);
        fixture.detectChanges();

        expect(navigate).not.toHaveBeenCalled();
    });

    it("redirects only when the routed personality is gone", () => {
        navigate.calls.reset();
        const remaining = elements.filter(
            (element) =>
                element.getUUID() !== "01234567-0123-0123-0123-0123456789ab",
        );
        subject.next(remaining);
        fixture.detectChanges();

        expect(navigate).toHaveBeenCalled();
    });

    it("opens the first remaining personality's chat when the active one is deleted", () => {
        navigate.calls.reset();
        const remaining = elements.slice(1);

        subject.next(remaining);
        fixture.detectChanges();

        expect(navigate).toHaveBeenCalledOnceWith(
            [remaining[0].getUUID(), "chat"],
            {relativeTo: TestBed.inject(ActivatedRoute)},
        );
        expect(component.selectedPersonalityId).toBe(remaining[0].getUUID());
        expect(personalitySelect(fixture).value).toBe(remaining[0].getUUID());
        // The remaining personality is shown by the drop-down alone.
        expect(
            fixture.nativeElement.querySelector("#active-personality-name"),
        ).toBeNull();
    });

    it("lands on the empty voice assistant root without a loop when the last personality is deleted", () => {
        component.defaultRoute = "/voice-assistant";
        navigate.calls.reset();

        subject.next([]);
        fixture.detectChanges();

        expect(navigate).toHaveBeenCalledOnceWith(["/voice-assistant"]);
        expect(component.selectedPersonalityId).toBe("");
        expect(optionLabels(personalitySelect(fixture))).toEqual([]);

        (router.events as Subject<Event>).next(
            new NavigationStart(1, "/voice-assistant"),
        );
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it("keeps the current chat when an inactive personality is deleted", () => {
        navigate.calls.reset();
        const active = elements[0].getUUID();

        subject.next(elements.filter((element) => element !== elements[2]));
        fixture.detectChanges();

        expect(navigate).not.toHaveBeenCalled();
        expect(component.selectedPersonalityId).toBe(active);
        expect(personalitySelect(fixture).value).toBe(active);
        expect(optionLabels(personalitySelect(fixture))).not.toContain(
            elements[2].getName(),
        );
    });
});

describe("VoiceAssistantNavComponent (zoneless)", () => {
    it("refreshes the selection after the active personality is deleted", async () => {
        const personalities: VoiceAssistant[] = [];
        await TestBed.configureTestingModule({
            imports: [RouterTestingModule, VoiceAssistantNavComponent],
            providers: [
                provideZonelessChangeDetection(),
                ...navProviders(personalities),
            ],
        }).compileComponents();
        const elements = navElements();
        personalities.push(...(elements as VoiceAssistant[]));
        const router = TestBed.inject(Router);
        spyOnProperty(router, "url").and.returnValue(
            "/voice-assistant/01234567-0123-0123-0123-0123456789ab",
        );
        const navigate = spyOn(router, "navigate").and.resolveTo(true);
        const subject = new BehaviorSubject<SidebarElement[]>(elements);
        const fixture = TestBed.createComponent(VoiceAssistantNavComponent);
        fixture.componentInstance.subject = subject;
        await fixture.whenStable();
        navigate.calls.reset();

        const remaining = elements.slice(1);
        subject.next(remaining);
        await fixture.whenStable();

        expect(navigate).toHaveBeenCalledOnceWith(
            [remaining[0].getUUID(), "chat"],
            {relativeTo: TestBed.inject(ActivatedRoute)},
        );
        expect(personalitySelect(fixture).value).toBe(remaining[0].getUUID());
        expect(
            fixture.nativeElement.querySelector("#active-personality-name"),
        ).toBeNull();
        TestBed.inject(NgbModal).dismissAll();
    });

    it("edits the personality the deep link points at before the list arrives", async () => {
        // A reload on /voice-assistant/<uuid>/chat/<id> fetches only that one
        // personality, so the sidebar list has not emitted yet and
        // selectedPersonalityId is still empty when the dialog opens.
        const personalities: VoiceAssistant[] = [];
        await TestBed.configureTestingModule({
            imports: [RouterTestingModule, VoiceAssistantNavComponent],
            providers: [
                provideZonelessChangeDetection(),
                ...navProviders(personalities),
            ],
        }).compileComponents();
        const deepLinked = new VoiceAssistant(
            "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            "Deep Link",
            "Female",
            0.8,
            "Identity from the deep link",
        );
        personalities.push(deepLinked);
        const router = TestBed.inject(Router);
        spyOnProperty(router, "url").and.returnValue(
            `/voice-assistant/${deepLinked.getUUID()}/chat/1`,
        );
        const navigate = spyOn(router, "navigate").and.resolveTo(true);
        const fixture = TestBed.createComponent(VoiceAssistantNavComponent);

        await fixture.whenStable();

        expect(fixture.componentInstance.selectedPersonalityId).toBe("");
        expect(navigate).not.toHaveBeenCalled();

        openDescriptionEditor(fixture);
        await fixture.whenStable();

        const editor = descriptionModal()?.querySelector(
            "#textarea-personality",
        ) as HTMLTextAreaElement | null;
        expect(editor).not.toBeNull();
        expect(editor?.value).toBe("Identity from the deep link");
        const service = TestBed.inject(
            VoiceAssistantService,
        ) as jasmine.SpyObj<VoiceAssistantService>;
        expect(service.getPersonality).toHaveBeenCalledWith(
            deepLinked.getUUID(),
        );

        // Close through the editor's own Cancel and let ng-bootstrap finish
        // its hide transition, so no modal outlives this spec.
        (
            descriptionModal()?.querySelector(
                "#personality-description-cancel",
            ) as HTMLButtonElement
        ).click();
        await settle(fixture);
        expect(descriptionModal()).toBeNull();
    });
});

function navElements(): SidebarElement[] {
    return [
        new VoiceAssistant(
            "01234567-0123-0123-0123-0123456789ab",
            "123",
            "Female",
            0.8,
            "A written personality",
        ),
        new VoiceAssistant("223", "223", "", 0, ""),
        new VoiceAssistant("323", "323", "", 0, ""),
        new VoiceAssistant("423", "424", "", 0, ""),
        new VoiceAssistant("525", "525", "", 0, ""),
    ];
}

function navProviders(personalities: VoiceAssistant[]): Provider[] {
    const voiceAssistantServiceSpy = createServiceSpy<VoiceAssistantService>(
        "VoiceAssistantService",
        ["getPersonality", "updatePersonalityById", "deletePersonalityById"],
        {
            personalitiesSubject: new BehaviorSubject<VoiceAssistant[]>([]),
            assistantModelsSubject: new BehaviorSubject([]),
            personalities,
        },
    );
    voiceAssistantServiceSpy.getPersonality.and.callFake((id: string) =>
        personalities.find((item) => item.getUUID() === id),
    );
    const idle = visibleConversation({
        voiceTurnedOn: false,
        listening: false,
        assistantSpeaking: false,
        holderName: null,
        keyStoreDegraded: false,
        liveUnavailable: false,
    });
    return [
        {
            provide: VisibleStateService,
            useValue: {
                snapshot: idle,
                snapshot$: new BehaviorSubject(idle),
            },
        },
        {
            provide: VoiceAssistantService,
            useValue: voiceAssistantServiceSpy,
        },
        {
            provide: TokenService,
            useValue: {
                tokenStatus$: new BehaviorSubject({
                    tokenExists: true,
                    tokenActive: true,
                }),
            },
        },
    ];
}

function personalitySelect(
    fixture: ComponentFixture<VoiceAssistantNavComponent>,
): HTMLSelectElement {
    const select = fixture.nativeElement.querySelector(
        "#personality-select",
    ) as HTMLSelectElement | null;
    expect(select).not.toBeNull();
    return select as HTMLSelectElement;
}

function optionLabels(select: HTMLSelectElement): string[] {
    return Array.from(select.options).map((option) =>
        (option.textContent ?? "").trim(),
    );
}

/** The open identity dialog in the document body, or null when it is closed. */
function descriptionModal(): HTMLElement | null {
    return document.body.querySelector(
        ".modal.cerebra-modal",
    ) as HTMLElement | null;
}

function openDescriptionEditor(
    fixture: ComponentFixture<VoiceAssistantNavComponent>,
): void {
    const person = fixture.nativeElement.querySelector(
        "#personality-description-button",
    ) as HTMLButtonElement;
    person.click();
    fixture.detectChanges();
}

function typeInto(
    fixture: ComponentFixture<VoiceAssistantNavComponent>,
    value: string,
): void {
    const field = descriptionModal()?.querySelector(
        "#textarea-personality",
    ) as HTMLTextAreaElement | null;
    expect(field).not.toBeNull();
    (field as HTMLTextAreaElement).value = value;
    (field as HTMLTextAreaElement).dispatchEvent(new Event("input"));
    fixture.detectChanges();
}

/** Lets ng-bootstrap finish its hide transition before asserting. */
async function settle(
    fixture?: ComponentFixture<VoiceAssistantNavComponent>,
): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        fixture?.detectChanges();
    }
}
