import {
    Component,
    EventEmitter,
    Input,
    OnInit,
    Output,
    ChangeDetectionStrategy,
    DestroyRef,
    inject,
} from "@angular/core";
import {takeUntilDestroyed} from "@angular/core/rxjs-interop";
import {VoiceAssistantService} from "src/app/shared/services/voice-assistant.service";
import {VoiceAssistant} from "src/app/shared/types/voice-assistant";
import {ChannelCapabilityService} from "src/app/shared/services/channel-capability.service";
import {
    DIRECT_CHANNEL,
    SMART_CHANNEL,
    effectiveChannel,
    identityText,
} from "src/app/shared/types/channel-router";

/**
 * Identity editor shown in the personality header's description modal.
 *
 * The editor writes nothing on its own: typing only changes the local text.
 * The two explicit actions are the only write path (PR-2418):
 * - Save writes the visible text once and asks the parent to close the dialog.
 * - Cancel discards the edit and asks the parent to close without a write.
 * A dismissal (backdrop click, Escape) simply destroys the component, which
 * holds no timer and therefore cannot write either.
 */
@Component({
    selector: "app-personality-description",
    templateUrl: "./personality-description.component.html",
    styleUrls: ["./personality-description.component.scss"],
    changeDetection: ChangeDetectionStrategy.Eager,
})
export class PersonalityDescriptionComponent implements OnInit {
    private readonly destroyRef = inject(DestroyRef);

    /** The personality the header modal edits. */
    @Input() personalityId: string | null = null;

    /** Save was clicked: the description has been written once. */
    @Output() readonly saved = new EventEmitter<void>();

    /** Cancel was clicked: the edit was discarded and nothing was written. */
    @Output() readonly cancelled = new EventEmitter<void>();

    personality?: VoiceAssistant;
    textAreaContent: string = "";
    smartChatsEnabled = true;

    constructor(
        private voiceAssistantService: VoiceAssistantService,
        private channelCapability: ChannelCapabilityService,
    ) {}

    ngOnInit(): void {
        this.channelCapability.smartChatsEnabled$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((enabled) => {
                this.smartChatsEnabled = enabled;
            });
        this.loadPersonality();
        this.voiceAssistantService.personalitiesSubject
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                if (this.personality) {
                    this.personality =
                        this.voiceAssistantService.getPersonality(
                            this.personality?.getUUID(),
                        );
                }
            });
    }

    private loadPersonality(): void {
        if (this.personalityId == null || this.personalityId === "") {
            return;
        }
        this.personality = this.voiceAssistantService.getPersonality(
            this.personalityId,
        );
        this.textAreaContent = this.personality?.description ?? "";
    }

    currentChannel() {
        return effectiveChannel(
            this.personality?.channel,
            this.smartChatsEnabled,
        );
    }

    showMemoryNote(): boolean {
        return this.currentChannel() === SMART_CHANNEL;
    }

    identityHint(): string {
        if (this.currentChannel() === DIRECT_CHANNEL) {
            return "This is the only identity for this personality. Direct sends it as the system prompt.";
        }
        return "This is the only identity for this personality. Smart loads it as SOUL.md. MEMORY.md stays on Smart.";
    }

    /** Typing is local only. There is no autosave and no debounce. */
    onIdentityInput(event: Event): void {
        const target = event.target;
        if (!(target instanceof HTMLTextAreaElement)) {
            return;
        }
        this.textAreaContent = target.value;
    }

    /** Writes the visible text exactly once, then asks the modal to close. */
    saveDescription(): void {
        const personality = this.personality;
        if (!personality) {
            return;
        }
        personality.description = identityText(this.textAreaContent);
        this.voiceAssistantService.updatePersonalityById(personality);
        this.saved.emit();
    }

    /** Discards the edit, restores the loaded text and asks the modal to close. */
    cancelDescription(): void {
        this.textAreaContent = this.personality?.description ?? "";
        this.cancelled.emit();
    }
}
