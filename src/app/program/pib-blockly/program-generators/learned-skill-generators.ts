import {Block} from "blockly/core/block";
import {Order, pythonGenerator} from "blockly/python";
import {
    CONFIGURE_LOGGING,
    IMPORT_JSON,
    IMPORT_LOGGING,
    IMPORT_OS,
    IMPORT_SYS,
    IMPORT_TIME,
    IMPORT_URLLIB_ERROR,
    IMPORT_URLLIB_PARSE,
    IMPORT_URLLIB_REQUEST,
    addDefinitions,
} from "./util/definitions";
import {NO_SKILLS} from "../program-blocks/learned-skill-blocks";
import {RUN_LEARNED_SKILL_FUNCTION} from "./util/function-declarations";

function chosen(block: Block): {skill: string; target: string} | null {
    const skill = String(block.getFieldValue("SKILL") ?? "").trim();
    const target = String(block.getFieldValue("TARGET") ?? "twin");
    if (!skill || skill === "LOADING" || skill === NO_SKILLS) {
        return null;
    }
    return {skill, target};
}

function provideRunner(generator: typeof pythonGenerator): string {
    addDefinitions(generator, {
        IMPORT_OS,
        IMPORT_SYS,
        IMPORT_TIME,
        IMPORT_JSON,
        IMPORT_LOGGING,
        IMPORT_URLLIB_REQUEST,
        IMPORT_URLLIB_PARSE,
        IMPORT_URLLIB_ERROR,
        CONFIGURE_LOGGING,
    });
    return generator.provideFunction_(
        "run_learned_skill",
        RUN_LEARNED_SKILL_FUNCTION(generator),
    );
}

export function run_learned_skill(
    block: Block,
    generator: typeof pythonGenerator,
): string {
    const c = chosen(block);
    if (!c) {
        return "# run learned skill: no finished skill chosen\n";
    }
    const fn = provideRunner(generator);
    return `${fn}(${JSON.stringify(c.skill)}, ${JSON.stringify(c.target)})\n`;
}

export function learned_skill_succeeds(
    block: Block,
    generator: typeof pythonGenerator,
): [string, Order] {
    const c = chosen(block);
    if (!c) {
        return ["False", Order.ATOMIC];
    }
    const fn = provideRunner(generator);
    return [
        `${fn}(${JSON.stringify(c.skill)}, ${JSON.stringify(c.target)})["ok"]`,
        Order.MEMBER,
    ];
}
