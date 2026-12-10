/**
 * Prompts Capability
 *
 * Reusable prompt templates (Codex format) available via /prompts: menu.
 */
import { defineCapability } from ".";
import type { SourceMeta } from "./types";

/**
 * A reusable prompt template.
 */
export interface Prompt {
	/** Prompt name (filename without extension) */
	name: string;
	/** Absolute path to prompt file */
	path: string;
	/** Prompt content (markdown) */
	content: string;
	/** Source metadata */
	_source: SourceMeta;
}

export const promptCapability = defineCapability<Prompt>({
	id: "prompts",
	displayName: "Prompts",
	description: "可通过 /prompts: 菜单使用的可复用 prompt 模板",
	key: prompt => prompt.name,
	toExtensionId: prompt => `prompt:${prompt.name}`,
	validate: prompt => {
		if (!prompt.name) return "Missing name";
		if (!prompt.path) return "Missing path";
		if (prompt.content === undefined) return "Missing content";
		return undefined;
	},
});
