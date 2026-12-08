import * as Blockly from "blockly";
import {Block} from "blockly/core/block";
import {Order, pythonGenerator} from "blockly/python";
import {
    learnedSkillBlocks,
    NO_SKILLS,
} from "../program-blocks/learned-skill-blocks";
import {
    learned_skill_succeeds,
    run_learned_skill,
} from "./learned-skill-generators";

type MockGenerator = typeof pythonGenerator & {
    definitions_: Record<string, string>;
};

function createGenerator(): MockGenerator {
    const generator = Object.create(pythonGenerator) as MockGenerator;
    generator.definitions_ = {};
    generator.provideFunction_ = (name: string, code: string | string[]) => {
        const declaration = Array.isArray(code) ? code.join("\n") : code;
        generator.definitions_[`function_${name}`] = declaration.replace(
            generator.FUNCTION_NAME_PLACEHOLDER_,
            name,
        );
        return name;
    };
    return generator;
}

describe("learned skill generators", () => {
    let workspace: Blockly.Workspace;

    beforeAll(() => {
        Blockly.common.defineBlocks(learnedSkillBlocks);
    });

    beforeEach(() => {
        (
            Blockly.Blocks["run_learned_skill"] as {
                getSkills: () => [string, string][];
            }
        ).getSkills = () => [
            ["Sort the cubes", "sort-cubes"],
            [
                "Pick and place, any of 6 objects",
                "pick-place-6-objects-20261122",
            ],
        ];
        workspace = new Blockly.Workspace();
    });

    afterEach(() => workspace.dispose());

    function block(type: string, skill: string, target: string): Block {
        Blockly.Events.disable();
        try {
            const b = workspace.newBlock(type);
            b.setFieldValue(skill, "SKILL");
            b.setFieldValue(target, "TARGET");
            return b;
        } finally {
            Blockly.Events.enable();
        }
    }

    it("runs the chosen skill through the Skill Lab and waits", () => {
        const generator = createGenerator();
        const code = run_learned_skill(
            block("run_learned_skill", "sort-cubes", "robot_dry"),
            generator,
        );
        expect(code).toBe('run_learned_skill("sort-cubes", "robot_dry")\n');
        const fn = generator.definitions_["function_run_learned_skill"];
        expect(fn).toContain(
            "def run_learned_skill(skill_id: str, target: str",
        );
        expect(fn).toContain("from pib_sdk.features.skills import run_skill");
        expect(fn).toContain(
            'os.getenv("SKILL_LAB_URL", "http://skill-lab:8090")',
        );
        expect(fn).toContain('"dry_run": target != "robot"');
        expect(Object.values(generator.definitions_)).toContain(
            "import urllib.request",
        );
        expect(Object.values(generator.definitions_)).toContain("import json");
    });

    it("gives true or false for an if", () => {
        const generator = createGenerator();
        const [code, order] = learned_skill_succeeds(
            block(
                "learned_skill_succeeds",
                "pick-place-6-objects-20261122",
                "twin",
            ),
            generator,
        );
        expect(code).toBe(
            'run_learned_skill("pick-place-6-objects-20261122", "twin")["ok"]',
        );
        expect(order).toBe(Order.MEMBER);
    });

    it("writes nothing that runs while no skill is chosen", () => {
        (
            Blockly.Blocks["run_learned_skill"] as {
                getSkills: () => [string, string][];
            }
        ).getSkills = () => [["no trained skill yet", NO_SKILLS]];
        const generator = createGenerator();
        expect(
            run_learned_skill(
                block("run_learned_skill", NO_SKILLS, "twin"),
                generator,
            ),
        ).toBe("# run learned skill: no finished skill chosen\n");
        expect(
            learned_skill_succeeds(
                block("learned_skill_succeeds", NO_SKILLS, "twin"),
                generator,
            ),
        ).toEqual(["False", Order.ATOMIC]);
        expect(
            generator.definitions_["function_run_learned_skill"],
        ).toBeUndefined();
    });
});
