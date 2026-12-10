export interface ToolsMarkdownBindings {
	tools: ReadonlyArray<{ description: string; name: string }>;
	/** Tools mounted as commands, listed after the active set. */
	mountedCommands?: ReadonlyArray<{ name: string; summary: string }>;
}

function escapeTableCell(value: string): string {
	return value
		.replace(/\|/g, "\\|")
		.replace(/\r?\n+/g, " ")
		.trim();
}

export function buildToolsMarkdown(bindings: ToolsMarkdownBindings): string {
	if (bindings.tools.length === 0 && !bindings.mountedCommands?.length) {
		return "当前代理看不到任何工具。";
	}

	const rows: string[] = [];
	for (const tool of bindings.tools) {
		const description = escapeTableCell(tool.description) || "未提供描述。";
		rows.push(`| \`${tool.name}\` | ${description} |`);
	}
	for (const mounted of bindings.mountedCommands ?? []) {
		rows.push(`| \`${mounted.name}\` | ${escapeTableCell(mounted.summary) || "未提供描述。"} |`);
	}

	return ["| Tool | Description |", "|------|-------------|", ...rows].join("\n");
}
