import { ToolError } from "../tools/tool-errors";

/** Normalize explicit distribution requirements without accepting package-manager flags. */
export function normalizePackageRequirements(requirements: readonly string[]): string[] {
	const normalized = new Set<string>();
	for (const requirement of requirements) {
		if (typeof requirement !== "string") {
			throw new ToolError("Eval 包必须是发行版 requirement 字符串。");
		}
		const value = requirement.trim();
		if (!value || value.startsWith("-") || /[\r\n\0]/.test(value)) {
			throw new ToolError(
				"Eval 包必须是非空的发行版 requirement，不能是安装器 flag 或控制字符。",
			);
		}
		normalized.add(value);
	}
	return [...normalized];
}
