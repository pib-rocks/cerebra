import {ApplicationRef, provideZonelessChangeDetection} from "@angular/core";
import {ComponentFixture, TestBed} from "@angular/core/testing";

import {VoiceAssistantComponent} from "./voice-assistant.component";
import {ActivatedRoute, Router} from "@angular/router";
import {VoiceAssistantNavComponent} from "./voice-assistant-nav/voice-assistant-nav.component";
import {ReactiveFormsModule} from "@angular/forms";
import {RouterTestingModule} from "@angular/router/testing";
import {BoolToOnOffPipe} from "../shared/pipes/bool-to-on-off-pipe.pipe";
import {VoiceAssistantService} from "../shared/services/voice-assistant.service";
import {NgbModal} from "@ng-bootstrap/ng-bootstrap";
import {HttpClientTestingModule} from "@angular/common/http/testing";
import {VoiceAssistant} from "../shared/types/voice-assistant";
import {createServiceSpy} from "../shared/testing/create-service-spy";
import {BehaviorSubject, Subject} from "rxjs";
import {
    TokenService,
    normalizeTokenStatus,
} from "../shared/services/token.service";
import {AssistantModel} from "../shared/types/assistantModel";
import {
    CLOUD_TOKEN_API_NAME,
    DEFAULT_PROVIDER_REF,
    ProviderCapabilities,
    retiredModelNotice,
} from "../shared/types/provider-registry";
import {ChannelCapabilityService} from "../shared/services/channel-capability.service";
import {VisibleStateService} from "../shared/services/visible-state.service";
import {visibleConversation} from "../shared/types/visible-state";
import {DIRECT_CHANNEL, SMART_CHANNEL} from "../shared/types/channel-router";
import {
    DEFAULT_IDLE_TIMEOUT_SECONDS,
    LOCAL_VOICE_INPUT,
    LOCAL_VOICE_OUTPUT,
    NEW_PERSONALITY_REASONING_EFFORT,
    REASONING_EFFORTS,
    REASONING_EFFORT_UNMANAGED,
    REASONING_EFFORT_UNMANAGED_LABEL,
    REASONING_NO_CAPABILITY,
} from "../shared/types/personality-dialog";
export class MockNgbModalRef {
    componentInstance = {
        prompt: undefined,
        title: undefined,
    };
    result: Promise<any> = Promise.resolve(true);
}
describe("VoiceAssistantComponent", () => {
    let component: VoiceAssistantComponent;
    let fixture: ComponentFixture<VoiceAssistantComponent>;
    let voiceAssistantService: jasmine.SpyObj<VoiceAssistantService>;
    let modalService: NgbModal;
    let _router: Router;
    const models = [
        new AssistantModel(1, "gemini-3.8-flash", "Gemini 3.8 Flash", false),
        new AssistantModel(2, "gpt-6", "GPT-6", true),
    ];

    const mockModalRef: MockNgbModalRef = new MockNgbModalRef();

    beforeEach(async () => {
        // PC-72: built with createServiceSpy so the state stream, the uuid
        // stream and the model catalogue are real values on the double - the
        // component subscribes to them in ngOnInit and data arrives via
        // .next(...), never via an assignment jasmine would swallow.
        const voiceAssistantServiceSpy =
            createServiceSpy<VoiceAssistantService>(
                "VocieAssistantService",
                [
                    "setVoiceAssistantState",
                    "getSubject",
                    "setVoiceAssistantState",
                    "getPersonality",
                    "createPersonality",
                    "updatePersonalityById",
                    "getAllAssistantModels",
                ],
                {
                    voiceAssistantStateObservable: new BehaviorSubject({
                        turnedOn: false,
                        chatId: "",
                    }),
                    uuidSubject: new BehaviorSubject({}),
                    personalities: [],
                    assistantModelsSubject: new BehaviorSubject<
                        AssistantModel[]
                    >([]),
                },
            );
        const idle = visibleConversation({
            voiceTurnedOn: false,
            listening: false,
            assistantSpeaking: false,
            holderName: null,
            keyStoreDegraded: false,
            liveUnavailable: false,
        });
        await TestBed.configureTestingModule({
            providers: [
                {
                    provide: VisibleStateService,
                    useValue: {
                        snapshot: idle,
                        snapshot$: new BehaviorSubject(idle),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {},
                },
                {
                    provide: VoiceAssistantService,
                    useValue: voiceAssistantServiceSpy,
                },
                {
                    provide: Router,
                    useValue: {
                        events: new Subject(),
                        navigate: jasmine.createSpy("navigate"),
                        get url() {
                            return "/test-url";
                        },
                    },
                },
                {
                    provide: TokenService,
                    useValue: {
                        tokenStatus$: new BehaviorSubject({
                            tokenExists: true,
                            tokenActive: true,
                        }),
                        requestOpenModal: jasmine.createSpy("requestOpenModal"),
                    },
                },
            ],
            imports: [
                ReactiveFormsModule,
                RouterTestingModule,
                HttpClientTestingModule,
                VoiceAssistantComponent,
                VoiceAssistantNavComponent,
                BoolToOnOffPipe,
            ],
        }).compileComponents();
        voiceAssistantService = TestBed.inject(
            VoiceAssistantService,
        ) as jasmine.SpyObj<VoiceAssistantService>;
        modalService = TestBed.inject(NgbModal);
        _router = TestBed.inject(Router);
        fixture = TestBed.createComponent(VoiceAssistantComponent);
        component = fixture.componentInstance;
        voiceAssistantService.assistantModelsSubject.next(models);
        component.ngOnInit();
    });

    afterEach(() => {
        if (typeof component.ngbModalRef?.close === "function") {
            component.ngbModalRef.close();
        }
        fixture.destroy();
    });

    it("should create", () => {
        expect(component).toBeTruthy();
    });

    it("should show a modal when calling showModal", () => {
        const spyOnShowModal = spyOn(modalService, "open").and.returnValue(
            mockModalRef as any,
        );
        component.showModal();
        expect(spyOnShowModal).toHaveBeenCalled();
    });

    it("should show a modal when calling openAddModal", () => {
        const spyOnShowModal = spyOn(modalService, "open").and.returnValue(
            mockModalRef as any,
        );
        const spyOnAddModal = spyOn(
            component,
            "openAddModal",
        ).and.callThrough();
        component.openAddModal();
        expect(spyOnShowModal).toHaveBeenCalled();
        expect(spyOnAddModal).toHaveBeenCalled();
    });

    it("should show a modal when calling openEditModal", () => {
        const spyOnShowModal = spyOn(modalService, "open").and.returnValue(
            mockModalRef as any,
        );
        const spyOnEditModal = spyOn(
            component,
            "openEditModal",
        ).and.callThrough();
        voiceAssistantService.getPersonality.and.returnValue(
            new VoiceAssistant("123", "123", "123", 0.3),
        );
        voiceAssistantService.personalities.push(
            new VoiceAssistant("123", "123", "123", 0.3),
        );
        component.openEditModal("123");
        expect(spyOnShowModal).toHaveBeenCalled();
        expect(spyOnEditModal).toHaveBeenCalled();
        expect(voiceAssistantService.getPersonality).toHaveBeenCalled();
        expect(component.personalityForm.controls["name-input"].value).toBe(
            "123",
        );
    });

    it("should call editPersonality or addPersonality when savePersonality is called", () => {
        const spyOnEditPersonality = spyOn(
            component,
            "editPersonality",
        ).and.callFake(() => {
            return;
        });
        const spyOnAddPersonality = spyOn(
            component,
            "addPersonality",
        ).and.callFake(() => {
            return;
        });
        const spyOnSavePersonality = spyOn(
            component,
            "savePersonality",
        ).and.callThrough();
        component.personalityForm.patchValue({
            "name-input": "Test",
            gender: "Female",
            pausethreshold: 0.4,
        });
        component.uuid = undefined;
        component.savePersonality();
        expect(spyOnAddPersonality).toHaveBeenCalled();
        component.uuid = "123";
        component.savePersonality();
        expect(spyOnEditPersonality).toHaveBeenCalled();
        expect(spyOnSavePersonality).toHaveBeenCalled();
    });

    it("stores the default provider pointer on a new personality", () => {
        component.personalityForm.patchValue({
            "name-input": "Ada",
            gender: "Female",
            pausethreshold: 0.8,
            messageHistory: 10,
            assistantModel: DEFAULT_PROVIDER_REF,
        });
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.providerRef).toBe(DEFAULT_PROVIDER_REF);
        expect(created.assistantModelId).toBeNull();
        expect(created.channel).toBe(SMART_CHANNEL);
    });

    it("stores an explicit provider id when that row is selected", () => {
        component.personalityForm.patchValue({
            "name-input": "Ada",
            gender: "Female",
            pausethreshold: 0.8,
            messageHistory: 10,
            assistantModel: "9",
        });
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.providerRef).toBe("9");
        expect(created.assistantModelId).toBe(9);
    });

    it("offers only rows with the images capability and disables the rest by that flag", () => {
        const flags = (images: boolean): ProviderCapabilities => ({
            tools: true,
            images,
            live: false,
            stt: false,
            tts: false,
        });
        const text = new AssistantModel(
            8,
            "shared-api",
            "Text row",
            false,
            null,
            flags(false),
            null,
            false,
        );
        const vision = new AssistantModel(
            9,
            "shared-api",
            "Vision row",
            true,
            "https://example.test/v1",
            flags(true),
            "provider-key",
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([text, vision]);
        expect(component.selectionModels.map((model) => model.id)).toEqual([
            vision.id,
        ]);
        expect(component.providerOptionValue(vision)).toBe(
            DEFAULT_PROVIDER_REF,
        );
        expect(
            component.isProviderOptionDisabled(
                text,
                component.cloudTokenStored,
            ),
        ).toBeTrue();
        expect(
            component.isProviderOptionDisabled(
                vision,
                component.cloudTokenStored,
            ),
        ).toBeFalse();
        expect(text.apiName).toBe(vision.apiName);
    });

    it("drops a provider from the list as soon as its key is removed", () => {
        const flags = (images: boolean): ProviderCapabilities => ({
            tools: true,
            images,
            live: false,
            stt: false,
            tts: false,
        });
        const keyed = new AssistantModel(
            4,
            "gpt-6",
            "GPT-6",
            true,
            "https://api.openai.example/v1",
            flags(true),
            "provider-4",
            false,
        );
        voiceAssistantService.assistantModelsSubject.next([keyed]);
        expect(component.selectionModels.map((model) => model.id)).toEqual([4]);
        const cleared = new AssistantModel(
            4,
            "gpt-6",
            "GPT-6",
            true,
            "https://api.openai.example/v1",
            flags(true),
            null,
            false,
        );
        voiceAssistantService.assistantModelsSubject.next([cleared]);
        expect(component.selectionModels).toEqual([]);
        const personality = new VoiceAssistant(
            "persona-1",
            "Ada",
            "Female",
            0.8,
            "",
            4,
        );
        voiceAssistantService.getPersonality.and.returnValue(personality);
        component.models = [cleared];
        expect(component.needsAttention("persona-1")).toBeTrue();
    });

    it("keeps the stored channel and identity text when editing unrelated fields", () => {
        const existing = new VoiceAssistant(
            "persona-1",
            "Ada",
            "Female",
            0.8,
            "Du bist pib.",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            DIRECT_CHANNEL,
        );
        voiceAssistantService.getPersonality.and.returnValue(existing);
        component.personalityForm.patchValue({
            "name-input": "Ada",
            gender: "Female",
            pausethreshold: 0.8,
            messageHistory: 10,
        });
        component.editPersonality("persona-1");
        const updated =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updated.channel).toBe(DIRECT_CHANNEL);
        expect(updated.description).toBe("Du bist pib.");
    });

    it("stores the channel from installation mode and keeps a stored channel on edit", () => {
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(
            document.body.querySelector("[data-test=TGL_Channel]"),
        ).toBeNull();
        expect(component.personalityForm.controls["channel"].value).toBe(
            SMART_CHANNEL,
        );
        component.personalityForm.patchValue({"name-input": "Ada"});
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.channel).toBe(SMART_CHANNEL);
        component.ngbModalRef?.close();

        const storedDirect = new VoiceAssistant(
            "persona-direct",
            "Ada",
            "Female",
            0.8,
            "Du bist pib.",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            DIRECT_CHANNEL,
        );
        voiceAssistantService.personalities.push(storedDirect);
        voiceAssistantService.getPersonality.and.returnValue(storedDirect);
        component.openEditModal(storedDirect.personalityId);
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(component.personalityForm.controls["channel"].value).toBe(
            DIRECT_CHANNEL,
        );
        component.personalityForm.patchValue({"name-input": "Ada renamed"});
        component.editPersonality(storedDirect.personalityId);
        const updatedDirect =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updatedDirect.channel).toBe(DIRECT_CHANNEL);
        component.ngbModalRef?.close();

        const storedSmart = new VoiceAssistant(
            "persona-smart",
            "Eva",
            "Female",
            0.8,
            "Du bist pib.",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
        );
        voiceAssistantService.personalities.push(storedSmart);
        voiceAssistantService.getPersonality.and.returnValue(storedSmart);
        component.openEditModal(storedSmart.personalityId);
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(component.personalityForm.controls["channel"].value).toBe(
            SMART_CHANNEL,
        );
        component.editPersonality(storedSmart.personalityId);
        const updatedSmart =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updatedSmart.channel).toBe(SMART_CHANNEL);
        component.ngbModalRef?.close();
    });

    it("stores Direct and shows the installation note when Hermes is disabled", () => {
        const capability = TestBed.inject(ChannelCapabilityService);
        capability.applyInstallerFlag(false);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(
            document.body.querySelector("[data-test=TGL_Channel]"),
        ).toBeNull();
        expect(
            document.body.querySelector("[data-test=LBL_Installation_Mode]")
                ?.textContent,
        ).toContain("Direct LLM, no agent");
        expect(
            document.body.querySelector(
                "[data-test=LBL_Channel_Installation_Fixed]",
            ),
        ).not.toBeNull();
        expect(
            document.body.querySelector(
                "[data-test=LBL_Channel_Offline_Explanation]",
            ),
        ).toBeNull();
        component.personalityForm.patchValue({
            "name-input": "Ada",
            gender: "Female",
            pausethreshold: 0.8,
            messageHistory: 10,
        });
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.channel).toBe(DIRECT_CHANNEL);
        const stored = new VoiceAssistant(
            "persona-1",
            "Ada",
            "Female",
            0.8,
            "Du bist pib.",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
        );
        voiceAssistantService.getPersonality.and.returnValue(stored);
        component.editPersonality("persona-1");
        const updated =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updated.channel).toBe(SMART_CHANNEL);
        expect(updated.description).toBe("Du bist pib.");
        component.ngbModalRef?.close();
    });

    it("shows the Hermes agent installation mode without a channel control", () => {
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(
            document.body.querySelector("[data-test=LBL_Installation_Mode]")
                ?.textContent,
        ).toContain("Hermes agent");
        expect(
            document.body.querySelector("[data-test=TGL_Channel]"),
        ).toBeNull();
        expect(
            document.body.querySelector(
                "[data-test=LBL_Channel_Installation_Fixed]",
            ),
        ).toBeNull();
        component.ngbModalRef?.close();
    });

    it("keeps a stored Smart channel visible when installation mode is Direct", () => {
        const capability = TestBed.inject(ChannelCapabilityService);
        capability.applyInstallerFlag(false);
        const stored = new VoiceAssistant(
            "persona-smart",
            "Ada",
            "Female",
            0.8,
            "Du bist pib.",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);
        fixture.detectChanges();
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        expect(
            document.body.querySelector("[data-test=LBL_Installation_Mode]")
                ?.textContent,
        ).toContain("Direct LLM, no agent");
        expect(
            document.body.querySelector("[data-test=TGL_Channel]"),
        ).toBeNull();
        expect(component.personalityForm.controls["channel"].value).toBe(
            SMART_CHANNEL,
        );
        component.ngbModalRef?.close();
    });

    it("stores Smart for a new on-device personality when Hermes is enabled", () => {
        const cloud = new AssistantModel(
            2,
            "gpt-6",
            "GPT-6",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
            },
            "provider-2",
            true,
        );
        const onDevice = new AssistantModel(
            6,
            "local-model",
            "On device",
            false,
            null,
            {
                tools: false,
                images: false,
                live: false,
                stt: false,
                tts: false,
                offline: true,
            },
        );
        voiceAssistantService.assistantModelsSubject.next([cloud, onDevice]);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(
            document.body.querySelector("[data-test=TGL_Channel]"),
        ).toBeNull();
        component.personalityForm.controls["assistantModel"].setValue(
            String(onDevice.id),
        );
        fixture.detectChanges();
        expect(component.personalityForm.controls["channel"].value).toBe(
            SMART_CHANNEL,
        );
        component.personalityForm.patchValue({
            "name-input": "Ada",
            gender: "Female",
            pausethreshold: 0.8,
            messageHistory: 10,
        });
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.channel).toBe(SMART_CHANNEL);
        component.ngbModalRef?.close();
    });

    it("keeps a stored Smart channel when an on-device personality is edited", () => {
        const onDevice = new AssistantModel(
            6,
            "local-model",
            "On device",
            false,
            null,
            {
                tools: false,
                images: false,
                live: false,
                stt: false,
                tts: false,
                offline: true,
            },
        );
        voiceAssistantService.assistantModelsSubject.next([onDevice]);
        const stored = new VoiceAssistant(
            "persona-1",
            "Ada",
            "Female",
            0.8,
            "Du bist pib.",
            onDevice.id,
            10,
            String(onDevice.id),
            SMART_CHANNEL,
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);
        fixture.detectChanges();
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        expect(component.personalityForm.controls["assistantModel"].value).toBe(
            String(onDevice.id),
        );
        expect(component.personalityForm.controls["channel"].value).toBe(
            SMART_CHANNEL,
        );
        expect(stored.channel).toBe(SMART_CHANNEL);
        expect(
            document.body.querySelector("[data-test=TGL_Channel]"),
        ).toBeNull();
        component.editPersonality(stored.personalityId);
        const updated =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updated.channel).toBe(SMART_CHANNEL);
        expect(stored.channel).toBe(SMART_CHANNEL);
        component.ngbModalRef?.close();
    });

    it("saves Smart and pib.Cloud from the name alone", () => {
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(document.body.querySelector("#name-input")).not.toBeNull();
        const advanced = document.body.querySelector(
            "[data-test=SEC_Advanced]",
        ) as HTMLDetailsElement;
        expect(advanced).not.toBeNull();
        expect(advanced.open).toBeFalse();
        expect(
            document.body
                .querySelector("[data-test=TGL_Advanced]")
                ?.textContent?.trim(),
        ).toBe("Advanced");
        expect(
            document.body.querySelector("[data-test=BTN_Advanced]"),
        ).toBeNull();
        expect(
            advanced.querySelector("#voice-assistant-model-select"),
        ).not.toBeNull();
        const save = document.body.querySelector(
            "#modal-save-button",
        ) as HTMLButtonElement;
        expect(save.disabled).toBeTrue();
        component.personalityForm.patchValue({"name-input": "Ada"});
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(
            (
                document.body.querySelector(
                    "#modal-save-button",
                ) as HTMLButtonElement
            ).disabled,
        ).toBeFalse();
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.channel).toBe(SMART_CHANNEL);
        expect(created.providerRef).toBe(DEFAULT_PROVIDER_REF);
        expect(created.assistantModelId).toBeNull();
        expect(created.voiceInput).toBe(LOCAL_VOICE_INPUT);
        expect(created.voiceOutput).toBe(LOCAL_VOICE_OUTPUT);
        expect(created.toolCalling).toBeTrue();
        expect(created.images).toBeFalse();
        expect(created.live).toBeFalse();
        expect(created.idleTimeoutSeconds).toBe(DEFAULT_IDLE_TIMEOUT_SECONDS);
        expect(created.reasoningEffort).toBe(NEW_PERSONALITY_REASONING_EFFORT);
    });

    it("shows none for a new personality, a stored level as itself, and leaves an untouched NULL as NULL", () => {
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        const select = () =>
            document.body.querySelector(
                "#reasoning-effort-select",
            ) as HTMLSelectElement;
        expect(select().value).toBe(NEW_PERSONALITY_REASONING_EFFORT);
        expect(
            Array.from(select().options).map((option) => option.value),
        ).toEqual([REASONING_EFFORT_UNMANAGED, ...REASONING_EFFORTS]);
        expect(select().selectedOptions[0].textContent?.trim()).toBe("None");
        component.ngbModalRef?.close();

        const unmanaged = new VoiceAssistant(
            "persona-unmanaged",
            "Ada",
            "Female",
            0.8,
            "",
        );
        expect(unmanaged.reasoningEffort).toBeNull();
        voiceAssistantService.personalities.push(unmanaged);
        voiceAssistantService.getPersonality.and.returnValue(unmanaged);
        component.openEditModal(unmanaged.personalityId);
        fixture.detectChanges();
        expect(select().value).toBe(REASONING_EFFORT_UNMANAGED);
        expect(select().selectedOptions[0].textContent?.trim()).toBe(
            REASONING_EFFORT_UNMANAGED_LABEL,
        );
        component.personalityForm.patchValue({"name-input": "Ada renamed"});
        component.editPersonality(unmanaged.personalityId);
        const kept =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(kept.name).toBe("Ada renamed");
        expect(kept.reasoningEffort).toBeNull();

        component.personalityForm.controls["reasoningEffort"].setValue("high");
        component.editPersonality(unmanaged.personalityId);
        const chosen =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(chosen.reasoningEffort).toBe("high");
        component.ngbModalRef?.close();

        const stored = new VoiceAssistant(
            "persona-level",
            "Ada",
            "Female",
            0.8,
            "",
            null,
            10,
            undefined,
            undefined,
            {reasoningEffort: "low"},
        );
        voiceAssistantService.getPersonality.and.returnValue(stored);
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        expect(select().value).toBe("low");
        component.editPersonality(stored.personalityId);
        const roundTrip =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(roundTrip.reasoningEffort).toBe("low");
        component.ngbModalRef?.close();
    });

    it("keeps channel, model, voice, and switches inside Advanced", () => {
        const speech = new AssistantModel(
            6,
            "openai",
            "OpenAI",
            true,
            "https://api.openai.example/v1",
            {
                tools: true,
                images: true,
                live: true,
                stt: true,
                tts: true,
            },
            "provider-6",
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([speech]);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(
            document.body.querySelector(
                "[data-test=DDN_Voice_Assistant_Model]",
            ),
        ).not.toBeNull();
        expect(
            document.body.querySelector("[data-test=DDN_Voice_Input]"),
        ).not.toBeNull();
        expect(
            document.body.querySelector("[data-test=DDN_Voice_Output]"),
        ).not.toBeNull();
        expect(
            document.body
                .querySelector("[data-test=DDN_Voice_Input]")
                ?.closest(".col")?.parentElement,
        ).toBe(
            document.body
                .querySelector("[data-test=DDN_Voice_Output]")
                ?.closest(".col")?.parentElement,
        );
        expect(
            document.body.querySelector("[data-test=TXT_Threshold]"),
        ).not.toBeNull();
        // The voice of the spoken answer sits in its own bordered card (#row-voice-gender)
        // in the 3-column advanced-controls-grid, in front of the pause threshold and Use tools.
        const voiceSelect = document.body.querySelector(
            "[data-test=DDN_Voice]",
        ) as HTMLSelectElement;
        expect(voiceSelect).not.toBeNull();
        expect(
            Array.from(voiceSelect.options).map((option) => option.value),
        ).toEqual(["Female", "Male"]);
        expect(voiceSelect.value).toBe("Female");
        const voiceCard = voiceSelect.closest(
            "#row-voice-gender.advanced-inline-row",
        );
        const thresholdCard = document.body.querySelector(
            "#row-pause-threshold.advanced-inline-row",
        );
        const toolsCard = document.body.querySelector(
            "#row-tool-calling.advanced-inline-row",
        );
        expect(voiceCard).not.toBeNull();
        expect(thresholdCard).not.toBeNull();
        expect(toolsCard).not.toBeNull();
        expect(voiceCard).not.toBe(thresholdCard);
        const grid = document.body.querySelector(
            ".advanced-controls-grid",
        ) as HTMLElement;
        expect(voiceCard?.parentElement).toBe(grid);
        expect(thresholdCard?.parentElement).toBe(grid);
        expect(toolsCard?.parentElement).toBe(grid);
        expect(
            voiceCard!.compareDocumentPosition(thresholdCard!) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(
            thresholdCard!.compareDocumentPosition(toolsCard!) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        voiceSelect.value = "Male";
        voiceSelect.dispatchEvent(new Event("change"));
        fixture.detectChanges();
        expect(component.personalityForm.controls["gender"].value).toBe("Male");
        expect(
            document.body.querySelector("[data-test=CHK_Tool_Calling]"),
        ).not.toBeNull();
        // PC-108: the Images switch is gone from the dialog.
        expect(
            document.body.querySelector("[data-test=CHK_Images]"),
        ).toBeNull();
        expect(document.body.querySelector("[data-test=CHK_Live]")).toBeNull();
        // PC-58: exactly one tools control, labelled "Use tools". The second
        // switch ("MCP server") is gone from the dialog.
        expect(document.body.querySelector("[data-test=CHK_Mcp]")).toBeNull();
        expect(document.body.querySelector("#row-mcp")).toBeNull();
        expect(
            document.body.querySelectorAll(
                "#row-tool-calling input[type=checkbox]",
            ).length,
        ).toBe(1);
        expect(
            document.body
                .querySelector("#label-tool-calling")
                ?.textContent?.trim(),
        ).toBe("Use tools");
        expect(
            document.body.querySelector("[data-test=DDN_Reasoning_Effort]"),
        ).not.toBeNull();
        expect(
            document.body.querySelector("[data-test=TXT_Idle_Timeout]"),
        ).not.toBeNull();
        const voiceInput = document.body.querySelector(
            "#voice-input-select",
        ) as HTMLSelectElement;
        const labels = Array.from(voiceInput.options).map(
            (option) => option.value,
        );
        expect(labels).toContain(LOCAL_VOICE_INPUT);
        expect(labels).toContain("6");
        const plain = new AssistantModel(
            8,
            "gpt-6",
            "GPT-6",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
            },
            "provider-8",
            false,
        );
        voiceAssistantService.assistantModelsSubject.next([speech, plain]);
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        component.personalityForm.controls["assistantModel"].setValue("8");
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(
            document.body.querySelector("[data-test=TXT_Idle_Timeout]"),
        ).toBeNull();
        expect(component.personalityForm.getRawValue()["live"]).toBeFalse();
        component.personalityForm.controls["assistantModel"].setValue(
            DEFAULT_PROVIDER_REF,
        );
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(
            document.body.querySelector("[data-test=TXT_Idle_Timeout]"),
        ).not.toBeNull();
        expect(component.personalityForm.getRawValue()["live"]).toBeTrue();
    });

    it("greys the reasoning level out when the chosen row cannot reason and keeps its value", () => {
        const cloud = new AssistantModel(
            9,
            CLOUD_TOKEN_API_NAME,
            "pib.Cloud",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
                reasoning: false,
            },
            null,
            false,
        );
        // No reasoning flag at all: PC-109 delivers it, and a missing flag
        // must leave the control usable.
        const plain = new AssistantModel(
            7,
            "gpt-6",
            "GPT-6",
            true,
            "https://api.openai.example/v1",
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
            },
            "provider-7",
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([cloud, plain]);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        const reasoning = () =>
            document.body.querySelector(
                "#reasoning-effort-select",
            ) as HTMLSelectElement;
        const reason = () =>
            document.body.querySelector("[data-test=LBL_Reasoning_Reason]")
                ?.textContent ?? "";
        // Right of the model select, in the same row.
        expect(reasoning().closest("#row-model")).not.toBeNull();
        expect(reasoning().closest(".col")).toBe(
            document.body
                .querySelector("#voice-assistant-model-select")
                ?.closest(".col")?.nextElementSibling ?? null,
        );
        expect(reasoning().disabled).toBeTrue();
        expect(reason()).toContain(REASONING_NO_CAPABILITY);
        // Disabled means not editable, not cleared.
        expect(
            component.personalityForm.controls["reasoningEffort"].value,
        ).toBe(NEW_PERSONALITY_REASONING_EFFORT);

        component.personalityForm.controls["assistantModel"].setValue(
            String(plain.id),
        );
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(reasoning().disabled).toBeFalse();
        expect(
            document.body.querySelector("[data-test=LBL_Reasoning_Reason]"),
        ).toBeNull();
        component.personalityForm.controls["reasoningEffort"].setValue("high");

        component.personalityForm.controls["assistantModel"].setValue(
            String(cloud.id),
        );
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(reasoning().disabled).toBeTrue();
        expect(reason()).toContain(REASONING_NO_CAPABILITY);
        expect(
            component.personalityForm.controls["reasoningEffort"].value,
        ).toBe("high");
        component.ngbModalRef?.close();
    });

    it("sends a stored images value back although the switch is gone", () => {
        const stored = new VoiceAssistant(
            "persona-images",
            "Ada",
            "Female",
            0.8,
            "",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
            {images: true},
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);
        fixture.detectChanges();
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        expect(component.personalityForm.contains("images")).toBeFalse();
        expect(
            document.body.querySelector("[data-test=CHK_Images]"),
        ).toBeNull();
        component.personalityForm.patchValue({"name-input": "Ada renamed"});
        component.editPersonality(stored.personalityId);
        const updated =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updated.name).toBe("Ada renamed");
        expect(updated.images).toBeTrue();
        component.ngbModalRef?.close();
    });

    it("does not offer live models in the personality dialog model list", () => {
        const flash = new AssistantModel(
            3,
            "gemini-3.8-flash",
            "Gemini 3.8 Flash",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
            },
            "provider-3",
            false,
        );
        const live = new AssistantModel(
            11,
            "gemini-3.8-live",
            "Gemini 3.8 Live",
            false,
            null,
            {
                tools: true,
                images: false,
                live: true,
                stt: false,
                tts: false,
            },
            "provider-3",
            false,
        );
        voiceAssistantService.assistantModelsSubject.next([flash, live]);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        const options = Array.from(
            (
                document.body.querySelector(
                    "#voice-assistant-model-select",
                ) as HTMLSelectElement
            ).options,
        );
        expect(
            options.some(
                (option) => option.textContent?.includes("Gemini 3.8 Live"),
            ),
        ).toBeFalse();
        expect(
            options.some(
                (option) => option.textContent?.includes("Gemini 3.8 Flash"),
            ),
        ).toBeTrue();
        component.ngbModalRef?.close();
    });

    it("hides the idle timeout when the chosen model is not a live model", () => {
        const text = new AssistantModel(
            8,
            "anthropic",
            "Claude",
            true,
            "https://api.anthropic.example/v1",
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
            },
            "provider-8",
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([text]);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        expect(document.body.querySelector("#live-input")).toBeNull();
        expect(
            document.body.querySelector("[data-test=LBL_Live_Reason]"),
        ).toBeNull();
        expect(component.personalityForm.getRawValue()["live"]).toBeFalse();
        expect(
            document.body.querySelector("[data-test=TXT_Idle_Timeout]"),
        ).toBeNull();
        const offered = Array.from(
            (
                document.body.querySelector(
                    "#voice-assistant-model-select",
                ) as HTMLSelectElement
            ).options,
        ).filter((option) => !option.disabled);
        expect(offered.map((option) => option.textContent?.trim())).toEqual([
            "Claude",
        ]);
    });

    it("shows the catalogue, keeps a retired model out of a new personality, and clears the prompt when a new model is chosen", () => {
        const flags = (live: boolean): ProviderCapabilities => ({
            tools: true,
            images: true,
            live,
            stt: false,
            tts: false,
        });
        const gemini = new AssistantModel(
            3,
            "gemini-3.8-flash",
            "Gemini 3.8 Flash",
            true,
            null,
            flags(false),
            "provider-3",
            false,
        );
        const geminiLive = new AssistantModel(
            11,
            "gemini-3.8-live",
            "Gemini 3.8 Live",
            true,
            null,
            flags(true),
            "provider-3",
            false,
        );
        const gpt = new AssistantModel(
            4,
            "gpt-6",
            "GPT-6",
            true,
            null,
            flags(false),
            "provider-4",
            false,
        );
        const claude = new AssistantModel(
            5,
            "claude-sonnet-5-5",
            "Claude Sonnet 5.5",
            true,
            null,
            flags(false),
            "provider-5",
            false,
        );
        const cloud = new AssistantModel(
            6,
            "pib-cloud",
            "pib.Cloud",
            true,
            null,
            flags(false),
            "provider-6",
            true,
        );
        const retired = new AssistantModel(
            1,
            "retired-entry",
            "Retired entry",
            true,
            null,
            flags(false),
            "provider-1",
            false,
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([
            gemini,
            geminiLive,
            gpt,
            claude,
            cloud,
            retired,
        ]);
        fixture.detectChanges();
        component.openAddModal();
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        const offered = () =>
            Array.from(
                (
                    document.body.querySelector(
                        "#voice-assistant-model-select",
                    ) as HTMLSelectElement
                ).options,
            );
        const selectable = offered()
            .filter((option) => !option.disabled)
            .map((option) => option.textContent?.trim());
        expect(selectable).toEqual([
            "Gemini 3.8 Flash",
            "GPT-6",
            "Claude Sonnet 5.5",
            "pib.Cloud",
            "pib.Cloud - Natural Chat",
        ]);
        expect(selectable).not.toContain(retired.visualName);
        expect(
            document.body.querySelector("[data-test=LBL_Retired_Model]"),
        ).toBeNull();
        component.ngbModalRef?.close();

        const persona = new VoiceAssistant(
            "persona-retired",
            "Eva",
            "Female",
            0.8,
            "",
            retired.id,
            10,
            String(retired.id),
        );
        voiceAssistantService.personalities.push(persona);
        voiceAssistantService.getPersonality.and.returnValue(persona);
        expect(component.needsAttention(persona.personalityId)).toBeTrue();
        expect(component.attentionLabel(persona.personalityId)).toBe(
            retiredModelNotice(retired),
        );
        component.openEditModal(persona.personalityId);
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(component.personalityForm.controls["assistantModel"].value).toBe(
            String(retired.id),
        );
        const retiredOption = offered().find(
            (option) => option.value === String(retired.id),
        );
        expect(retiredOption?.disabled).toBeTrue();
        expect(
            document.body.querySelector("[data-test=LBL_Retired_Model]")
                ?.textContent,
        ).toContain(retiredModelNotice(retired));
        component.editPersonality(persona.personalityId);
        const kept =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(kept.providerRef).toBe(String(retired.id));

        component.personalityForm.controls["assistantModel"].setValue(
            String(gemini.id),
        );
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(
            document.body.querySelector("[data-test=LBL_Retired_Model]"),
        ).toBeNull();
        component.editPersonality(persona.personalityId);
        const updated =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updated.providerRef).toBe(String(gemini.id));
        persona.providerRef = String(gemini.id);
        expect(component.needsAttention(persona.personalityId)).toBeFalse();
        component.ngbModalRef?.close();
    });

    it("asks for a choice when the model row is gone and keeps the stored reference", () => {
        const flags = (live: boolean): ProviderCapabilities => ({
            tools: true,
            images: !live,
            live,
            stt: false,
            tts: false,
        });
        const flash = new AssistantModel(
            7,
            "gemini-3.8-flash",
            "Gemini 3.8 Flash",
            true,
            null,
            flags(false),
            "provider-1",
            false,
        );
        const live = new AssistantModel(
            11,
            "gemini-3.8-live",
            "Gemini 3.8 Live",
            false,
            null,
            flags(true),
            "provider-1",
            false,
        );
        voiceAssistantService.assistantModelsSubject.next([flash, live]);
        fixture.detectChanges();
        const persona = new VoiceAssistant(
            "persona-gone",
            "Ada",
            "Female",
            0.8,
            "",
            null,
            10,
            "12",
        );
        persona.needsNewModel = true;
        voiceAssistantService.personalities.push(persona);
        voiceAssistantService.getPersonality.and.returnValue(persona);
        component.openEditModal(persona.personalityId);
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();

        expect(component.personalityForm.controls["assistantModel"].value).toBe(
            "12",
        );
        const goneOption = Array.from(
            (
                document.body.querySelector(
                    "#voice-assistant-model-select",
                ) as HTMLSelectElement
            ).options,
        ).find((option) => option.value === "12");
        expect(goneOption?.disabled).toBeTrue();
        expect(
            document.body.querySelector("[data-test=LBL_Retired_Model]")
                ?.textContent,
        ).toContain("This model is gone. Choose a new one.");

        component.editPersonality(persona.personalityId);
        const kept =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(kept.providerRef).toBe("12");
        expect(kept.assistantModelId).toBe(12);

        component.personalityForm.controls["assistantModel"].setValue("7");
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(
            document.body.querySelector("[data-test=LBL_Retired_Model]"),
        ).toBeNull();
        component.editPersonality(persona.personalityId);
        const chosen =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(chosen.providerRef).toBe("7");
        expect(chosen.assistantModelId).toBe(7);
        component.ngbModalRef?.close();
    });

    it("loads the example personalities on pib.Cloud with the model enabled", () => {
        const flags = (live: boolean): ProviderCapabilities => ({
            tools: true,
            images: true,
            live,
            stt: false,
            tts: false,
        });
        voiceAssistantService.assistantModelsSubject.next([
            new AssistantModel(
                7,
                "gemini-3.8-flash",
                "Gemini 3.8 Flash",
                true,
                null,
                flags(true),
                null,
                false,
            ),
            new AssistantModel(
                8,
                "gpt-6",
                "GPT-6",
                true,
                null,
                flags(false),
                null,
                false,
            ),
            new AssistantModel(
                9,
                "claude-sonnet-5-5",
                "Claude Sonnet 5.5",
                true,
                null,
                flags(false),
                null,
                false,
            ),
            new AssistantModel(
                6,
                "pib-cloud",
                "pib.Cloud",
                true,
                null,
                flags(false),
                "provider-6",
                true,
            ),
        ]);
        fixture.detectChanges();
        const examples = [
            new VoiceAssistant(
                "66ed525d-42bb-41a2-8a52-f2c1b6e989ad",
                "Eva",
                "Female",
                0.5,
                "You are a helpful assistant.",
                null,
                15,
                DEFAULT_PROVIDER_REF,
                SMART_CHANNEL,
            ),
            new VoiceAssistant(
                "2cb257e4-d173-44a6-869c-6488c98e8edb",
                "Tom",
                "Male",
                0.9,
                "You are a helpful assistant.",
                null,
                5,
                DEFAULT_PROVIDER_REF,
                DIRECT_CHANNEL,
            ),
        ];
        for (const persona of examples) {
            voiceAssistantService.personalities.length = 0;
            voiceAssistantService.personalities.push(persona);
            voiceAssistantService.getPersonality.and.returnValue(persona);
            expect(component.needsAttention(persona.personalityId)).toBeFalse();
            component.openEditModal(persona.personalityId);
            fixture.detectChanges();
            TestBed.inject(ApplicationRef).tick();
            expect(
                document.body.querySelector("[data-test=LBL_Retired_Model]"),
            ).toBeNull();
            const select = document.body.querySelector(
                "#voice-assistant-model-select",
            ) as HTMLSelectElement;
            const options = Array.from(select.options);
            expect(
                options
                    .filter((option) => !option.disabled)
                    .map((option) => option.textContent?.trim()),
            ).toEqual(["pib.Cloud", "pib.Cloud - Natural Chat"]);
            expect(select.value).toBe(DEFAULT_PROVIDER_REF);
            const selected = options.find(
                (option) => option.value === select.value,
            );
            expect(selected?.disabled).toBeFalse();
            expect(component.personalityForm.controls["name-input"].value).toBe(
                persona.name,
            );
            expect(component.personalityForm.controls["channel"].value).toBe(
                persona.channel,
            );
            component.ngbModalRef?.close();
        }
    });

    function listedModel(
        id: number,
        apiName: string,
        visualName: string,
        credentialRef: string | null,
        isDefault: boolean,
        offline = false,
    ): AssistantModel {
        return new AssistantModel(
            id,
            apiName,
            visualName,
            !offline,
            null,
            {
                tools: !offline,
                images: !offline,
                live: false,
                stt: false,
                tts: false,
                offline,
            },
            credentialRef,
            isDefault,
        );
    }

    function setCloudToken(stored: boolean): void {
        (
            TestBed.inject(TokenService) as unknown as {
                tokenStatus$: BehaviorSubject<
                    Parameters<typeof normalizeTokenStatus>[0]
                >;
            }
        ).tokenStatus$.next({tokenExists: stored, tokenActive: stored});
    }

    function openNewPersonality(): void {
        component.openAddModal();
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
    }

    function modelSelect(): HTMLSelectElement {
        return document.body.querySelector(
            "#voice-assistant-model-select",
        ) as HTMLSelectElement;
    }

    it("starts a new personality on pib.Cloud when that row is available", () => {
        const local = listedModel(
            6,
            "qwen-fast",
            "Local (qwen-fast)",
            null,
            false,
            true,
        );
        const keyed = listedModel(20, "gpt-6", "GPT-6", "provider-20", false);
        const cloud = listedModel(10, "pib-cloud", "pib.Cloud", null, true);
        voiceAssistantService.assistantModelsSubject.next([
            local,
            keyed,
            cloud,
        ]);
        fixture.detectChanges();
        openNewPersonality();
        expect(component.personalityForm.controls["assistantModel"].value).toBe(
            String(cloud.id),
        );
        expect(modelSelect().value).toBe(String(cloud.id));
        expect(modelSelect().selectedOptions[0].textContent?.trim()).toBe(
            "pib.Cloud",
        );
        component.personalityForm.patchValue({"name-input": "Ada"});
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.providerRef).toBe(String(cloud.id));
        expect(created.assistantModelId).toBe(cloud.id);
        expect(created.channel).toBe(SMART_CHANNEL);
        component.ngbModalRef?.close();
    });

    it("starts a new personality on pib.Cloud for both speech selects", () => {
        const cloud = new AssistantModel(
            10,
            CLOUD_TOKEN_API_NAME,
            "pib.Cloud",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: true,
                tts: true,
                reasoning: false,
            },
            null,
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([cloud]);
        fixture.detectChanges();
        openNewPersonality();
        const voiceInput = document.body.querySelector(
            "#voice-input-select",
        ) as HTMLSelectElement;
        const voiceOutput = document.body.querySelector(
            "#voice-output-select",
        ) as HTMLSelectElement;
        expect(
            Array.from(voiceInput.options).map((option) => option.value),
        ).toEqual([String(cloud.id), LOCAL_VOICE_INPUT]);
        expect(
            Array.from(voiceOutput.options).map((option) => option.value),
        ).toEqual([String(cloud.id), LOCAL_VOICE_OUTPUT]);
        expect(voiceInput.value).toBe(String(cloud.id));
        expect(voiceOutput.value).toBe(String(cloud.id));
        component.personalityForm.patchValue({"name-input": "Ada"});
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.voiceInput).toBe(String(cloud.id));
        expect(created.voiceOutput).toBe(String(cloud.id));
        component.ngbModalRef?.close();
    });

    it("locks Voice input and Voice output to pib.Cloud and disables both when Natural Chat is selected", () => {
        const cloud = new AssistantModel(
            10,
            CLOUD_TOKEN_API_NAME,
            "pib.Cloud",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: true,
                tts: true,
                reasoning: false,
            },
            null,
            true,
        );
        const naturalChat = new AssistantModel(
            11,
            "gemini-3.8-live",
            "Gemini 3.8 Live",
            false,
            null,
            {
                tools: true,
                images: false,
                live: true,
                stt: false,
                tts: false,
                reasoning: false,
            },
            null,
            false,
        );
        voiceAssistantService.assistantModelsSubject.next([cloud, naturalChat]);
        fixture.detectChanges();
        openNewPersonality();

        const voiceInput = document.body.querySelector(
            "#voice-input-select",
        ) as HTMLSelectElement;
        const voiceOutput = document.body.querySelector(
            "#voice-output-select",
        ) as HTMLSelectElement;

        component.personalityForm.controls["voiceInput"].setValue(
            LOCAL_VOICE_INPUT,
        );
        component.personalityForm.controls["voiceOutput"].setValue(
            LOCAL_VOICE_OUTPUT,
        );
        fixture.detectChanges();
        expect(voiceInput.disabled).toBeFalse();
        expect(voiceOutput.disabled).toBeFalse();

        component.personalityForm.controls["assistantModel"].setValue(
            String(naturalChat.id),
        );
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();

        expect(voiceInput.value).toBe(String(cloud.id));
        expect(voiceOutput.value).toBe(String(cloud.id));
        expect(voiceInput.selectedOptions[0]?.textContent?.trim()).toBe(
            "pib.Cloud",
        );
        expect(voiceOutput.selectedOptions[0]?.textContent?.trim()).toBe(
            "pib.Cloud",
        );
        expect(voiceInput.disabled).toBeTrue();
        expect(voiceOutput.disabled).toBeTrue();

        component.personalityForm.patchValue({"name-input": "Natural Ada"});
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.voiceInput).toBe(String(cloud.id));
        expect(created.voiceOutput).toBe(String(cloud.id));

        component.personalityForm.controls["assistantModel"].setValue(
            String(cloud.id),
        );
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();
        expect(voiceInput.disabled).toBeFalse();
        expect(voiceOutput.disabled).toBeFalse();
        component.ngbModalRef?.close();
    });

    it("toggles Use wake word and enables or disables the Wake up and Go sleep program dropdowns", () => {
        component.programs = [
            {programNumber: "prog-wake", name: "Wave Hello"} as any,
            {programNumber: "prog-sleep", name: "Rest Pose"} as any,
        ];
        fixture.detectChanges();
        openNewPersonality();

        const useWakeWord = document.body.querySelector(
            "#use-wake-word-input",
        ) as HTMLInputElement;
        const wakeUpSelect = document.body.querySelector(
            "#wake-up-program-select",
        ) as HTMLSelectElement;
        const goSleepSelect = document.body.querySelector(
            "#go-sleep-program-select",
        ) as HTMLSelectElement;

        expect(useWakeWord.checked).toBeFalse();
        expect(wakeUpSelect.disabled).toBeTrue();
        expect(goSleepSelect.disabled).toBeTrue();

        component.personalityForm.controls["useWakeWord"].setValue(true);
        fixture.detectChanges();
        TestBed.inject(ApplicationRef).tick();

        expect(wakeUpSelect.disabled).toBeFalse();
        expect(goSleepSelect.disabled).toBeFalse();
        expect(
            Array.from(wakeUpSelect.options).map((option) => option.value),
        ).toEqual(["", "prog-wake", "prog-sleep"]);

        component.personalityForm.patchValue({
            "name-input": "Wake Ada",
            wakeUpProgram: "prog-wake",
            goSleepProgram: "prog-sleep",
        });
        component.addPersonality();
        const created =
            voiceAssistantService.createPersonality.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(created.useWakeWord).toBeTrue();
        expect(created.wakeUpProgram).toBe("prog-wake");
        expect(created.goSleepProgram).toBe("prog-sleep");
        component.ngbModalRef?.close();
    });

    it("keeps an existing personality on its stored speech engines", () => {
        const cloud = new AssistantModel(
            10,
            CLOUD_TOKEN_API_NAME,
            "pib.Cloud",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: true,
                tts: true,
                reasoning: false,
            },
            null,
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([cloud]);
        const stored = new VoiceAssistant(
            "persona-voice",
            "Ada",
            "Female",
            0.8,
            "",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
            {voiceInput: LOCAL_VOICE_INPUT, voiceOutput: LOCAL_VOICE_OUTPUT},
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);
        fixture.detectChanges();
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        expect(component.personalityForm.controls["voiceInput"].value).toBe(
            LOCAL_VOICE_INPUT,
        );
        expect(component.personalityForm.controls["voiceOutput"].value).toBe(
            LOCAL_VOICE_OUTPUT,
        );
        component.ngbModalRef?.close();
    });

    it("keeps stored cloud_whisper and cloud_tts on pib.Cloud when a live model precedes pib-cloud (PR-2436)", () => {
        const live = new AssistantModel(
            3,
            "gemini-3.8-live",
            "Gemini 3.8 Live",
            false,
            null,
            {
                live: true,
                stt: false,
                tts: false,
                tools: true,
                images: false,
                reasoning: false,
            },
            null,
            false,
        );
        const cloud = new AssistantModel(
            6,
            CLOUD_TOKEN_API_NAME,
            "pib.Cloud",
            true,
            null,
            {
                stt: true,
                tts: true,
                tools: true,
                images: true,
                live: false,
                reasoning: false,
            },
            "provider-4",
            true,
        );
        const stored = new VoiceAssistant(
            "persona-cloud",
            "jb3",
            "Female",
            0.8,
            "",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
            {voiceInput: "cloud_whisper", voiceOutput: "cloud_tts"},
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);

        // Even if the modal opens before models load, the stored cloud values
        // are not overwritten and resolve to pib.Cloud once the catalogue arrives.
        voiceAssistantService.assistantModelsSubject.next([]);
        fixture.detectChanges();
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        voiceAssistantService.assistantModelsSubject.next([live, cloud]);
        fixture.detectChanges();

        expect(component.personalityForm.controls["voiceInput"].value).toBe(
            "6",
        );
        expect(component.personalityForm.controls["voiceOutput"].value).toBe(
            "6",
        );
        component.editPersonality(stored.personalityId);
        const updated =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(updated.voiceInput).toBe("6");
        expect(updated.voiceOutput).toBe("6");
        component.ngbModalRef?.close();
    });

    it("renders pib.Cloud in both speech <select> elements and preserves it across local<->cloud edits with a live row in the catalogue (PR-2437)", () => {
        const flash = new AssistantModel(
            1,
            "gemini-3.8-flash",
            "Gemini 3.8 Flash",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
                reasoning: true,
            },
            null,
            false,
        );
        const live = new AssistantModel(
            3,
            "gemini-3.8-live",
            "Gemini 3.8 Live",
            false,
            null,
            {
                tools: true,
                images: false,
                live: true,
                stt: false,
                tts: false,
                reasoning: false,
            },
            null,
            false,
        );
        const cloud = new AssistantModel(
            6,
            CLOUD_TOKEN_API_NAME,
            "pib.Cloud",
            true,
            null,
            {
                tools: true,
                images: true,
                live: false,
                stt: true,
                tts: true,
                reasoning: false,
            },
            "provider-4",
            true,
        );
        voiceAssistantService.assistantModelsSubject.next([flash, live, cloud]);
        const stored = new VoiceAssistant(
            "persona-roundtrip",
            "HWK Saarland",
            "Female",
            0.8,
            "",
            null,
            10,
            DEFAULT_PROVIDER_REF,
            SMART_CHANNEL,
            {voiceInput: "cloud_whisper", voiceOutput: "cloud_tts"},
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);
        fixture.detectChanges();

        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        const voiceInput = document.body.querySelector(
            "#voice-input-select",
        ) as HTMLSelectElement;
        const voiceOutput = document.body.querySelector(
            "#voice-output-select",
        ) as HTMLSelectElement;
        expect(voiceInput.value).toBe("6");
        expect(voiceOutput.value).toBe("6");
        expect(voiceInput.selectedOptions[0]?.textContent?.trim()).toBe(
            "pib.Cloud",
        );
        expect(voiceOutput.selectedOptions[0]?.textContent?.trim()).toBe(
            "pib.Cloud",
        );

        // Switch to local, save, reopen with local, then switch back to pib.Cloud.
        component.personalityForm.patchValue({
            voiceInput: LOCAL_VOICE_INPUT,
            voiceOutput: LOCAL_VOICE_OUTPUT,
        });
        component.editPersonality(stored.personalityId);
        const savedLocal =
            voiceAssistantService.updatePersonalityById.calls.mostRecent()
                .args[0] as VoiceAssistant;
        expect(savedLocal.voiceInput).toBe(LOCAL_VOICE_INPUT);
        expect(savedLocal.voiceOutput).toBe(LOCAL_VOICE_OUTPUT);
        component.ngbModalRef?.close();

        stored.voiceInput = "cloud_whisper";
        stored.voiceOutput = "cloud_tts";
        component.openEditModal(stored.personalityId);
        fixture.detectChanges();
        expect(
            (
                document.body.querySelector(
                    "#voice-input-select",
                ) as HTMLSelectElement
            ).value,
        ).toBe("6");
        expect(
            (
                document.body.querySelector(
                    "#voice-output-select",
                ) as HTMLSelectElement
            ).value,
        ).toBe("6");
        component.ngbModalRef?.close();
    });

    it("starts a new personality on the first external model with a stored key", () => {
        setCloudToken(false);
        const keyless = listedModel(2, "gemini", "Gemini", null, false);
        const first = listedModel(20, "gpt-6", "GPT-6", "provider-20", false);
        const later = listedModel(4, "claude", "Claude", "provider-4", true);
        const cloud = listedModel(10, "pib-cloud", "pib.Cloud", null, false);
        voiceAssistantService.assistantModelsSubject.next([
            keyless,
            first,
            later,
            cloud,
        ]);
        fixture.detectChanges();
        openNewPersonality();
        expect(component.personalityForm.controls["assistantModel"].value).toBe(
            String(first.id),
        );
        expect(modelSelect().value).toBe(String(first.id));
        expect(modelSelect().selectedOptions[0].textContent?.trim()).toBe(
            "GPT-6",
        );
        component.ngbModalRef?.close();
    });

    it("shows clear empty-state guidance when no SmartConnect token or provider key is configured (PR-2333)", () => {
        setCloudToken(false);
        const keyless = listedModel(8, "gpt-6", "GPT-6", null, false);
        const cloud = listedModel(10, "pib-cloud", "pib.Cloud", null, true);
        voiceAssistantService.assistantModelsSubject.next([keyless, cloud]);
        fixture.detectChanges();
        openNewPersonality();
        expect(component.noConfiguredModelsAvailable).toBeTrue();
        const notice = document.body.querySelector(
            "[data-test=LBL_No_Models_Configured]",
        );
        expect(notice).not.toBeNull();
        expect(notice?.textContent).toContain("SmartConnect");
        expect(notice?.textContent).toContain("System > Keys");
        expect(
            document.body.querySelector("[data-test=BTN_Dialog_Smart_Connect]"),
        ).not.toBeNull();
        expect(
            document.body.querySelector("[data-test=BTN_Dialog_System_Keys]"),
        ).not.toBeNull();
        const tokenSvc = TestBed.inject(TokenService);
        const requestOpenSpy = tokenSvc.requestOpenModal as jasmine.Spy;
        requestOpenSpy.calls.reset();
        (
            document.body.querySelector(
                "[data-test=BTN_Dialog_Smart_Connect]",
            ) as HTMLButtonElement
        ).click();
        expect(requestOpenSpy).toHaveBeenCalledTimes(1);

        openNewPersonality();
        const router = TestBed.inject(Router);
        const routerSpy = router.navigate as jasmine.Spy;
        routerSpy.calls.reset();
        (
            document.body.querySelector(
                "[data-test=BTN_Dialog_System_Keys]",
            ) as HTMLButtonElement
        ).click();
        expect(routerSpy).toHaveBeenCalledWith(["/system/keys"]);
        component.ngbModalRef?.close();
    });

    it("leaves an existing personality on its stored model", () => {
        const keyed = listedModel(4, "gpt-6", "GPT-6", "provider-4", false);
        const cloud = listedModel(10, "pib-cloud", "pib.Cloud", null, true);
        voiceAssistantService.assistantModelsSubject.next([keyed, cloud]);
        const stored = new VoiceAssistant(
            "persona-1",
            "Ada",
            "Female",
            0.8,
            "",
            keyed.id,
            10,
            String(keyed.id),
            SMART_CHANNEL,
        );
        voiceAssistantService.personalities.push(stored);
        voiceAssistantService.getPersonality.and.returnValue(stored);
        fixture.detectChanges();
        component.openEditModal(stored.personalityId);
        expect(component.personalityForm.controls["assistantModel"].value).toBe(
            String(keyed.id),
        );
        expect(stored.providerRef).toBe(String(keyed.id));
        component.ngbModalRef?.close();
    });

    it("structures the Advanced section with a mode bar, paired Model/Reasoning labels, and a grouped controls panel", () => {
        fixture.detectChanges();
        openNewPersonality();

        const advancedPanel = document.body.querySelector(
            "#personality-advanced.personality-advanced-panel",
        ) as HTMLElement;
        expect(advancedPanel).not.toBeNull();
        expect(
            advancedPanel.querySelector(
                "#row-installation-mode.advanced-mode-bar .advanced-mode-pill",
            ),
        ).not.toBeNull();
        expect(
            advancedPanel.querySelector("#label-reasoning-effort")?.textContent,
        ).toContain("Reasoning level");
        expect(
            advancedPanel.querySelector(
                ".threshold-stepper #pause-threshold-input",
            ),
        ).not.toBeNull();
        expect(
            advancedPanel.querySelector(
                ".advanced-controls-grid #row-tool-calling",
            ),
        ).not.toBeNull();
        component.ngbModalRef?.close();
    });
});

describe("VoiceAssistantComponent (zoneless)", () => {
    it("rebuilds model selection after cloud credential metadata arrives", async () => {
        const tokenStatus = new BehaviorSubject({
            tokenExists: false,
            tokenActive: false,
            service: "available" as const,
            error: null,
        });
        const models = new BehaviorSubject<AssistantModel[]>([]);
        const voiceAssistantServiceSpy =
            createServiceSpy<VoiceAssistantService>(
                "VoiceAssistantService",
                [
                    "setVoiceAssistantState",
                    "getSubject",
                    "getPersonality",
                    "createPersonality",
                    "updatePersonalityById",
                    "getAllAssistantModels",
                ],
                {
                    voiceAssistantStateObservable: new BehaviorSubject({
                        turnedOn: false,
                        chatId: "",
                    }),
                    uuidSubject: new BehaviorSubject({}),
                    personalities: [],
                    assistantModelsSubject: models,
                },
            );
        const channelCapability = createServiceSpy<ChannelCapabilityService>(
            "ChannelCapabilityService",
            [],
            {smartChatsEnabled$: new BehaviorSubject(true)},
        );
        const idle = visibleConversation({
            voiceTurnedOn: false,
            listening: false,
            assistantSpeaking: false,
            holderName: null,
            keyStoreDegraded: false,
            liveUnavailable: false,
        });
        const tokenProbeSubject = new Subject<unknown>();

        await TestBed.configureTestingModule({
            imports: [
                VoiceAssistantComponent,
                ReactiveFormsModule,
                RouterTestingModule,
                HttpClientTestingModule,
            ],
            providers: [
                provideZonelessChangeDetection(),
                {
                    provide: VoiceAssistantService,
                    useValue: voiceAssistantServiceSpy,
                },
                {
                    provide: TokenService,
                    useValue: {
                        tokenStatus$: tokenStatus.asObservable(),
                        checkTokenExists: () => tokenProbeSubject,
                    },
                },
                {
                    provide: ChannelCapabilityService,
                    useValue: channelCapability,
                },
                {
                    provide: VisibleStateService,
                    useValue: {
                        snapshot: idle,
                        snapshot$: new BehaviorSubject(idle),
                    },
                },
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(VoiceAssistantComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        const cloud = new AssistantModel(
            10,
            "pib-cloud",
            "pib.Cloud",
            true,
            "https://cloud.example/v1",
            {
                tools: true,
                images: true,
                live: false,
                stt: false,
                tts: false,
            },
            "provider-10",
            true,
        );
        models.next([cloud]);
        await fixture.whenStable();

        expect(fixture.componentInstance.cloudTokenStored).toBeTrue();
    });
});
