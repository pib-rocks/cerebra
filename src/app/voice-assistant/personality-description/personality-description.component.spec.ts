import {provideZonelessChangeDetection} from "@angular/core";
import {
    ComponentFixture,
    TestBed,
    fakeAsync,
    tick,
} from "@angular/core/testing";
import {PersonalityDescriptionComponent} from "./personality-description.component";
import {HttpClientTestingModule} from "@angular/common/http/testing";
import {BehaviorSubject} from "rxjs";
import {Router} from "@angular/router";
import {FormsModule} from "@angular/forms";
import {VoiceAssistant} from "src/app/shared/types/voice-assistant";
import {RouterTestingModule} from "@angular/router/testing";
import {VoiceAssistantService} from "src/app/shared/services/voice-assistant.service";
import {VoiceAssistantNavComponent} from "../voice-assistant-nav/voice-assistant-nav.component";
import {MarkdownModule} from "ngx-markdown";
import {TokenService} from "src/app/shared/services/token.service";
import {ChannelCapabilityService} from "src/app/shared/services/channel-capability.service";
import {
    DIRECT_CHANNEL,
    SMART_CHANNEL,
} from "src/app/shared/types/channel-router";
import {createServiceSpy} from "src/app/shared/testing/create-service-spy";

const PERSONALITY_ID = "01234567-0123-0123-0123-0123456789ab";

describe("PersonalityDescriptionComponent", () => {
    let component: PersonalityDescriptionComponent;
    let fixture: ComponentFixture<PersonalityDescriptionComponent>;

    let _voiceAssistantService: jasmine.SpyObj<VoiceAssistantService>;

    beforeEach(async () => {
        // PC-72: service doubles are built with createServiceSpy - the subject
        // the component subscribes to in ngOnInit is handed over as a plain
        // writable field, so it is the same subject the assertions see.
        const voiceAssistantServiceSpy =
            createServiceSpy<VoiceAssistantService>(
                "VoiceAssistantService",
                [
                    "getPersonality",
                    "updatePersonalityById",
                    "deletePersonalityById",
                    "getAllPersonalities",
                ],
                {
                    personalitiesSubject: new BehaviorSubject<VoiceAssistant[]>(
                        [],
                    ),
                },
            );
        voiceAssistantServiceSpy.getPersonality.and.returnValue(
            new VoiceAssistant(
                PERSONALITY_ID,
                "FakeName",
                "Female",
                1.5,
                "FakeDescription",
            ),
        );
        // PC-64: no assistantModelsSubject assignment here. This component never
        // reads the model catalogue (verified in
        // personality-description.component.ts), so the spec was not exercising
        // that data at all; the assignment is removed rather than converted.

        await TestBed.configureTestingModule({
            imports: [
                HttpClientTestingModule,
                FormsModule,
                RouterTestingModule,
                VoiceAssistantNavComponent,
                MarkdownModule.forRoot(),
            ],
            providers: [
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
                {
                    provide: Router,
                    useValue: {
                        get url() {
                            return "/test-url";
                        },
                    },
                },
            ],
        }).compileComponents();
        _voiceAssistantService = TestBed.inject(
            VoiceAssistantService,
        ) as jasmine.SpyObj<VoiceAssistantService>;
        fixture = TestBed.createComponent(PersonalityDescriptionComponent);
        component = fixture.componentInstance;
        component.personalityId = PERSONALITY_ID;
        fixture.detectChanges();
    });

    function textarea(): HTMLTextAreaElement {
        return fixture.nativeElement.querySelector(
            "#textarea-personality",
        ) as HTMLTextAreaElement;
    }

    function type(value: string): void {
        const field = textarea();
        field.value = value;
        field.dispatchEvent(new Event("input"));
        fixture.detectChanges();
    }

    it("should create", () => {
        expect(component).toBeTruthy();
        expect(TestBed.inject(Router).url).toBe("/test-url");
    });

    it("renders only the identity editor, without the obsolete Chat/Personality toggle", () => {
        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector("#personality-description-editor"),
        ).not.toBeNull();
        expect(textarea().value).toBe("FakeDescription");
        expect(
            host.querySelector(
                "#personality-description-toggle-voice-assistant",
            ),
        ).toBeNull();
        expect(host.querySelector("[data-test=TGL_Chat]")).toBeNull();
        expect(host.querySelector(".pink-corner-frame")).toBeNull();
        expect(host.querySelector("a")).toBeNull();
    });

    it("loads the personality given by the header", () => {
        expect(_voiceAssistantService.getPersonality).toHaveBeenCalledWith(
            PERSONALITY_ID,
        );
        expect(component.personality?.getUUID()).toBe(PERSONALITY_ID);
        expect(component.textAreaContent).toBe("FakeDescription");
    });

    it("offers exactly the two explicit actions Save and Cancel", () => {
        const host = fixture.nativeElement as HTMLElement;
        const buttons = Array.from(
            host.querySelectorAll("#personality-description-actions button"),
        ) as HTMLButtonElement[];
        expect(buttons.map((button) => button.id)).toEqual([
            "personality-description-save",
            "personality-description-cancel",
        ]);
        expect(buttons.map((button) => button.textContent?.trim())).toEqual([
            "Save",
            "Cancel",
        ]);
        expect(buttons.map((button) => button.type)).toEqual([
            "button",
            "button",
        ]);
    });

    it("writes nothing while the user types, however long they wait", fakeAsync(() => {
        type("Du bist pib.");

        expect(component.textAreaContent).toBe("Du bist pib.");
        expect(textarea().value).toBe("Du bist pib.");
        tick(1000);
        tick(5000);

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
        expect(component.personality?.description).toBe("FakeDescription");
    }));

    it("keeps no timer that could write after the dialog is dismissed", fakeAsync(() => {
        type("Du bist pib.");

        fixture.destroy();
        tick(5000);

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
    }));

    it("saves the visible text exactly once when Save is clicked", () => {
        const saved = spyOn(component.saved, "emit");
        type("Du bist pib.");

        (
            fixture.nativeElement.querySelector(
                "#personality-description-save",
            ) as HTMLButtonElement
        ).click();

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).toHaveBeenCalledTimes(1);
        const written =
            _voiceAssistantService.updatePersonalityById.calls.argsFor(0)[0];
        expect(written.getUUID()).toBe(PERSONALITY_ID);
        expect(written.description).toBe("Du bist pib.");
        expect(saved).toHaveBeenCalledTimes(1);
    });

    it("does not write a second time after Save", fakeAsync(() => {
        type("Du bist pib.");
        (
            fixture.nativeElement.querySelector(
                "#personality-description-save",
            ) as HTMLButtonElement
        ).click();
        tick(5000);

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).toHaveBeenCalledTimes(1);
    }));

    it("cancel discards the edit, restores the loaded text and writes nothing", fakeAsync(() => {
        const cancelled = spyOn(component.cancelled, "emit");
        type("verworfen");

        (
            fixture.nativeElement.querySelector(
                "#personality-description-cancel",
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();
        tick(5000);

        expect(
            _voiceAssistantService.updatePersonalityById,
        ).not.toHaveBeenCalled();
        expect(cancelled).toHaveBeenCalledTimes(1);
        expect(component.personality?.description).toBe("FakeDescription");
        expect(component.textAreaContent).toBe("FakeDescription");
        expect(textarea().value).toBe("FakeDescription");
    }));

    it("does not mutate the loaded description while the edit is pending", fakeAsync(() => {
        const personality = component.personality as VoiceAssistant;
        const loaded = personality.clone();

        type("nur lokal");

        expect(personality.description).toBe("FakeDescription");
        expect(personality).toEqual(loaded);
        tick(5000);
        expect(personality.description).toBe("FakeDescription");
    }));

    it("keeps the same identity text when the channel switches", () => {
        const personality = new VoiceAssistant(
            "1234",
            "fakePersonality",
            "Female",
            0.8,
            "Du bist pib.",
        );
        component.personality = personality;
        component.textAreaContent = "Du bist pib.";
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                "[data-test=LBL_Memory_Smart_Only]",
            ),
        ).not.toBeNull();

        personality.channel = DIRECT_CHANNEL;
        fixture.detectChanges();

        expect(component.textAreaContent).toBe("Du bist pib.");
        expect(personality.description).toBe("Du bist pib.");
        expect(
            fixture.nativeElement.querySelector("[data-test=LBL_Identity_Hint]")
                .textContent,
        ).toContain("system prompt");
        expect(
            fixture.nativeElement.querySelector(
                "[data-test=LBL_Memory_Smart_Only]",
            ),
        ).toBeNull();

        personality.channel = SMART_CHANNEL;
        fixture.detectChanges();
        expect(component.textAreaContent).toBe("Du bist pib.");
        expect(
            fixture.nativeElement.querySelector(
                "[data-test=LBL_Memory_Smart_Only]",
            ),
        ).not.toBeNull();
    });

    it("hides the Smart memory note when the installer disabled Hermes", () => {
        const capability = TestBed.inject(ChannelCapabilityService);
        capability.applyInstallerFlag(false);
        component.personality = new VoiceAssistant(
            "1234",
            "fakePersonality",
            "Female",
            0.8,
            "Du bist pib.",
            null,
            10,
            undefined,
            SMART_CHANNEL,
        );
        fixture.detectChanges();
        expect(component.currentChannel()).toBe(DIRECT_CHANNEL);
        expect(component.textAreaContent).not.toBe("");
        expect(
            fixture.nativeElement.querySelector(
                "[data-test=LBL_Memory_Smart_Only]",
            ),
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector("[data-test=LBL_Identity_Hint]")
                .textContent,
        ).toContain("system prompt");
    });
});

/**
 * PR-2423: the header hands the dialog a personality id, and the personality
 * itself may arrive later (deep link, list still loading). These specs run
 * without zone.js so a refreshed textarea also proves the dialog asks for a
 * change detection pass of its own.
 */
describe("PersonalityDescriptionComponent (zoneless)", () => {
    function loadedPersonality(
        description = "FakeDescription",
    ): VoiceAssistant {
        return new VoiceAssistant(
            PERSONALITY_ID,
            "FakeName",
            "Female",
            1.5,
            description,
        );
    }

    interface Setup {
        fixture: ComponentFixture<PersonalityDescriptionComponent>;
        component: PersonalityDescriptionComponent;
        service: jasmine.SpyObj<VoiceAssistantService>;
        personalities: VoiceAssistant[];
        personalitiesSubject: BehaviorSubject<VoiceAssistant[]>;
    }

    async function setup(options?: {
        personalityId?: string;
        personalities?: VoiceAssistant[];
    }): Promise<Setup> {
        const personalityId = options?.personalityId ?? PERSONALITY_ID;
        const personalities = [...(options?.personalities ?? [])];
        const personalitiesSubject = new BehaviorSubject<VoiceAssistant[]>([
            ...personalities,
        ]);
        const service = createServiceSpy<VoiceAssistantService>(
            "VoiceAssistantService",
            [
                "getPersonality",
                "updatePersonalityById",
                "deletePersonalityById",
                "getAllPersonalities",
            ],
            {personalitiesSubject},
        );
        service.getPersonality.and.callFake((id: string) =>
            personalities.find((item) => item.getUUID() === id),
        );

        await TestBed.configureTestingModule({
            imports: [
                HttpClientTestingModule,
                FormsModule,
                RouterTestingModule,
                VoiceAssistantNavComponent,
                MarkdownModule.forRoot(),
            ],
            providers: [
                provideZonelessChangeDetection(),
                {provide: VoiceAssistantService, useValue: service},
                {
                    provide: TokenService,
                    useValue: {
                        tokenStatus$: new BehaviorSubject({
                            tokenExists: true,
                            tokenActive: true,
                        }),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        get url() {
                            return "/test-url";
                        },
                    },
                },
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(
            PersonalityDescriptionComponent,
        );
        fixture.componentRef.setInput("personalityId", personalityId);
        await fixture.whenStable();

        return {
            fixture,
            component: fixture.componentInstance,
            service,
            personalities,
            personalitiesSubject,
        };
    }

    it("shows the description that arrives after the dialog opened", async () => {
        const {
            fixture,
            component,
            service,
            personalities,
            personalitiesSubject,
        } = await setup();

        expect(identityTextarea(fixture).value).toBe("");

        personalities.push(loadedPersonality("Loaded after opening"));
        personalitiesSubject.next([...personalities]);
        await fixture.whenStable();

        expect(component.personality?.getUUID()).toBe(PERSONALITY_ID);
        expect(identityTextarea(fixture).value).toBe("Loaded after opening");

        saveButton(fixture).click();

        expect(service.updatePersonalityById).toHaveBeenCalledTimes(1);
        expect(
            service.updatePersonalityById.calls.argsFor(0)[0].description,
        ).toBe("Loaded after opening");
    });

    it("loads the personality when the id arrives after the dialog opened", async () => {
        const {fixture, component} = await setup({
            personalityId: "",
            personalities: [loadedPersonality()],
        });

        expect(identityTextarea(fixture).value).toBe("");
        expect(component.personality).toBeUndefined();

        fixture.componentRef.setInput("personalityId", PERSONALITY_ID);
        await fixture.whenStable();

        expect(component.personality?.getUUID()).toBe(PERSONALITY_ID);
        expect(identityTextarea(fixture).value).toBe("FakeDescription");
    });

    it("keeps Save disabled and writes nothing while the personality is unknown", async () => {
        const {fixture, component, service} = await setup();
        const saved = spyOn(component.saved, "emit");

        const button = saveButton(fixture);
        expect(button.disabled).toBeTrue();

        button.click();
        component.saveDescription();
        await fixture.whenStable();

        expect(service.updatePersonalityById).not.toHaveBeenCalled();
        expect(saved).not.toHaveBeenCalled();
    });

    it("keeps an unsaved edit when the personality list arrives late", async () => {
        const {
            fixture,
            component,
            service,
            personalities,
            personalitiesSubject,
        } = await setup();

        typeIntoIdentity(fixture, "Mein Text");
        await fixture.whenStable();
        expect(component.textAreaContent).toBe("Mein Text");

        personalities.push(loadedPersonality());
        personalitiesSubject.next([...personalities]);
        await fixture.whenStable();

        expect(component.personality?.getUUID()).toBe(PERSONALITY_ID);
        expect(identityTextarea(fixture).value).toBe("Mein Text");
        expect(service.updatePersonalityById).not.toHaveBeenCalled();

        cancelButton(fixture).click();
        await fixture.whenStable();

        expect(component.textAreaContent).toBe("FakeDescription");
        expect(identityTextarea(fixture).value).toBe("FakeDescription");
        expect(service.updatePersonalityById).not.toHaveBeenCalled();

        // Cancel dropped the edit, so the dialog follows the list again.
        personalities[0].description = "Changed elsewhere";
        personalitiesSubject.next([...personalities]);
        await fixture.whenStable();

        expect(identityTextarea(fixture).value).toBe("Changed elsewhere");
    });

    it("writes a copy and leaves the loaded personality untouched", async () => {
        const original = loadedPersonality();
        const {fixture, service} = await setup({personalities: [original]});

        typeIntoIdentity(fixture, "Neu geschrieben");
        saveButton(fixture).click();
        await fixture.whenStable();

        expect(service.updatePersonalityById).toHaveBeenCalledTimes(1);
        const written = service.updatePersonalityById.calls.argsFor(0)[0];
        expect(written).not.toBe(original);
        expect(written.getUUID()).toBe(PERSONALITY_ID);
        expect(written.description).toBe("Neu geschrieben");
        expect(original.description).toBe("FakeDescription");
    });
});

function identityTextarea(
    fixture: ComponentFixture<PersonalityDescriptionComponent>,
): HTMLTextAreaElement {
    const field = fixture.nativeElement.querySelector("#textarea-personality");
    expect(field).not.toBeNull();
    return field as HTMLTextAreaElement;
}

function saveButton(
    fixture: ComponentFixture<PersonalityDescriptionComponent>,
): HTMLButtonElement {
    return fixture.nativeElement.querySelector(
        "#personality-description-save",
    ) as HTMLButtonElement;
}

function cancelButton(
    fixture: ComponentFixture<PersonalityDescriptionComponent>,
): HTMLButtonElement {
    return fixture.nativeElement.querySelector(
        "#personality-description-cancel",
    ) as HTMLButtonElement;
}

function typeIntoIdentity(
    fixture: ComponentFixture<PersonalityDescriptionComponent>,
    value: string,
): void {
    const field = identityTextarea(fixture);
    field.value = value;
    field.dispatchEvent(new Event("input"));
}
