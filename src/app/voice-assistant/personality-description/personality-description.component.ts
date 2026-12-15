import {
    Component,
    EventEmitter,
    Input,
    OnChanges,
    OnInit,
    Output,
    SimpleChanges,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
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
 *
 * The header hands over the personality id, not the personality itself, so the
 * dialog can open before the personality list has arrived (a deep link loads a
 * single personality). The editor therefore re-reads the id whenever it
 * changes and whenever the list is published anew, and it keeps a local edit
 * ("dirty") from being overwritten by a list that arrives late.
 */
@Component({
    selector: "app-personality-description",
    templateUrl: "./personality-description.component.html",
    styleUrls: ["./personality-description.component.scss"],
    changeDetection: ChangeDetectionStrategy.Eager,
})
export class PersonalityDescriptionComponent implements OnInit, OnChanges {
    private readonly destroyRef = inject(DestroyRef);
    private readonly cdr = inject(ChangeDetectorRef);

    /** The personality the header modal edits. */
    @Input() personalityId: string | null = null;

    /** Save was clicked: the description has been written once. */
    @Output() readonly saved = new EventEmitter<void>();

    /** Cancel was clicked: the edit was discarded and nothing was written. */
    @Output() readonly cancelled = new EventEmitter<void>();

    personality?: VoiceAssistant;
    textAreaContent: string = "";
    smartChatsEnabled = true;

    /** True while the textarea holds an edit the user has not saved yet. */
    private dirty = false;

    constructor(
        private voiceAssistantService: VoiceAssistantService,
        private channelCapability: ChannelCapabilityService,
    ) {}

    ngOnInit(): void {
        this.channelCapability.smartChatsEnabled$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((enabled) => {
                this.smartChatsEnabled = enabled;
                // Zoneless: an installation fact that arrives late does not
                // refresh the hint on its own.
                this.cdr.markForCheck();
            });
        this.voiceAssistantService.personalitiesSubject
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                // The list may arrive after the dialog opened, and a save
                // elsewhere may replace the entry this dialog points at.
                this.loadPersonality();
            });
        this.loadPersonality();
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes["personalityId"] == null) {
            return;
        }
        // Another personality means another text: an unsaved edit of the
        // previous one must not leak into it.
        this.dirty = false;
        this.loadPersonality();
    }

    /**
     * Reads the personality the header points at. A missing entry leaves the
     * dialog open but without a target, so Save cannot write to nothing.
     */
    private loadPersonality(): void {
        const personalityId = this.personalityId;
        if (personalityId == null || personalityId === "") {
            this.personality = undefined;
            if (!this.dirty) {
                this.textAreaContent = "";
            }
            this.cdr.markForCheck();
            return;
        }
        const loaded = this.voiceAssistantService.getPersonality(personalityId);
        this.personality = loaded;
        if (!this.dirty) {
            this.textAreaContent = identityText(loaded?.description);
        }
        // Zoneless: the list arrives through a subscription, so the view has
        // to be told that the loaded identity changed.
        this.cdr.markForCheck();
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
        this.dirty = true;
    }

    /** Writes the visible text exactly once, then asks the modal to close. */
    saveDescription(): void {
        const personality = this.personality;
        if (!personality) {
            return;
        }
        // The list entry is shared with the rest of the app, so the write goes
        // out as a copy: an unsaved or failed write never edits it in place.
        const updated = personality.clone();
        updated.description = identityText(this.textAreaContent);
        this.dirty = false;
        this.voiceAssistantService.updatePersonalityById(updated);
        this.saved.emit();
    }

    /** Discards the edit, restores the loaded text and asks the modal to close. */
    cancelDescription(): void {
        this.dirty = false;
        this.textAreaContent = identityText(this.personality?.description);
        this.cancelled.emit();
    }
}
