import * as Blockly from "blockly";
import {CustomFieldDropdown} from "./pose-block";

/**
 * "Learned skills": skills trained in the Skill Lab, run from a program. The skill list comes from the
 * Skill Lab when the workspace opens (finished skills only, see program-workspace.component.ts), the
 * same way the pose blocks get the saved poses.
 */

export const LEARNED_SKILL_COLOUR = 330;
export const NO_SKILLS = "NO_SKILL";

/** Where a learned skill runs; on pib the Skill Lab still runs it dry on a machine without motors. */
export const LEARNED_SKILL_TARGETS: [string, string][] = [
    ["in the twin", "twin"],
    ["on pib, dry run", "robot_dry"],
    ["on pib, with motors", "robot"],
];

export function learnedSkillOptions(): [string, string][] {
    const block = Blockly.Blocks["run_learned_skill"] as
        | {getSkills?: () => [string, string][]}
        | undefined;
    const options = block?.getSkills?.();
    return Array.isArray(options) && options.length
        ? options
        : [["Loading…", "LOADING"]];
}

function skillInputs(block: Blockly.Block, verb: string): void {
    block
        .appendDummyInput()
        .appendField(verb)
        .appendField(
            new CustomFieldDropdown(() => learnedSkillOptions()),
            "SKILL",
        )
        // FieldDropdown is Field<string>; appendField wants Field<string | undefined> (as in move-motors-block.ts)
        .appendField(
            new Blockly.FieldDropdown(
                LEARNED_SKILL_TARGETS,
            ) as unknown as Blockly.Field,
            "TARGET",
        );
}

export const learnedSkillBlocks = {
    run_learned_skill: {
        init(this: Blockly.Block) {
            skillInputs(this, "run learned skill");
            this.setPreviousStatement(true, null);
            this.setNextStatement(true, null);
            this.setColour(LEARNED_SKILL_COLOUR);
            this.setTooltip(
                "Runs a skill trained in the Skill Lab and waits until it is done. On pib the motors move only " +
                    "on a real pib that allows it; anywhere else the run is dry.",
            );
            this.setHelpUrl("");
        },

        getSkills(): [string, string][] {
            return [["Loading…", "LOADING"]];
        },
    },

    learned_skill_succeeds: {
        init(this: Blockly.Block) {
            skillInputs(this, "learned skill");
            this.appendDummyInput().appendField("works");
            this.setInputsInline(true);
            this.setOutput(true, "Boolean");
            this.setColour(LEARNED_SKILL_COLOUR);
            this.setTooltip(
                "Runs a skill trained in the Skill Lab, waits, and gives true when it worked (in the twin: its " +
                    "success test passed; on pib: the skill runner finished).",
            );
            this.setHelpUrl("");
        },
    },
};
