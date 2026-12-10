/**
 * Slash Commands Capability
 *
 * File-based slash commands defined as markdown files.
 */
import { defineCapability } from ".";
import type { SourceMeta } from "./types";

/**
 * A file-based slash command.
 */
export interface SlashCommand {
	/** Command name (without leading slash) */
	name: string;
	/** Absolute path to command file */
	path: string;
	/** Command content (markdown template) */
	content: string;
	/** Source level */
	level: "user" | "project" | "native";
	/** Already-parsed display description, when discovery stripped frontmatter from `content`. */
	description?: string;
	/** Already-parsed argument hint (`argumentHint` or `argument-hint`). */
	argumentHint?: string;
	/** Already-parsed `side: true` frontmatter (literal boolean only), when discovery stripped it from `content`. */
	side?: boolean;
	/** Source metadata */
	_source: SourceMeta;
}

export const slashCommandCapability = defineCapability<SlashCommand>({
	id: "slash-commands",
	displayName: "Slash Commands",
	description: "以 markdown 文件定义的自定义斜杠命令",
	key: cmd => cmd.name,
	toExtensionId: cmd => `slash-command:${cmd.name}`,
	validate: cmd => {
		if (!cmd.name) return "Missing name";
		if (!cmd.path) return "Missing path";
		if (cmd.content === undefined) return "Missing content";
		if (cmd.level !== "user" && cmd.level !== "project" && cmd.level !== "native") {
			return "无效的 level：必须是 'user'、'project' 或 'native'";
		}
		return undefined;
	},
});
