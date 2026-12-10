/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { combine, register, type SettingValueOf } from "../config/registry";

/** One bash-interceptor rule: commands matching `pattern` are redirected to `tool`. */
export interface BashInterceptorRule {
	pattern: string;
	flags?: string;
	tool: string;
	message: string;
	allowSubcommands?: string[];
}

export type BashPatternApproval = "allow" | "deny" | "prompt";

/** One bash approval pattern rule (`bash.patterns`). */
export interface BashApprovalPatternRule {
	match: string;
	approval: BashPatternApproval;
	/** Leading env assignment names this `allow` rule strips before matching. */
	env?: string[];
}

const EMPTY_BASH_PATTERNS: BashApprovalPatternRule[] = [];

const EMPTY_STRING_ARRAY: string[] = [];

// Perl keeps reading switches after consuming an argument to -e/-E, -I, or -m/-M.
// Treat quoted and escaped text as part of that argument, not as more switches.
const PERL_ARGUMENT = String.raw`(?:[^ \t\r\n;|&<>()'"\\]|\\[^\n]|'[^']*'|"(?:[^"\\]|\\[\s\S])*")+`;
const PERL_SWITCH_CLUSTER = "(?:[0-7acfglnpSstTuUwWX]|d(?!t?[:=])|V(?!:))*";
const PERL_SWITCH_VALUE = String.raw`(?:[eEImM](?:${PERL_ARGUMENT}|[ \t]+(?!#)${PERL_ARGUMENT})|(?:[CDFx]|dt?[:=]|V:)(?:${PERL_ARGUMENT})?)`;
const PERL_IN_PLACE_PATTERN = String.raw`^[ \t]*perl[ \t]+(?:-(?=[^ \t\r\n-])${PERL_SWITCH_CLUSTER}${PERL_SWITCH_VALUE}?[ \t]+)*-${PERL_SWITCH_CLUSTER}i`;

export const DEFAULT_BASH_INTERCEPTOR_RULES: BashInterceptorRule[] = [
	{
		// `cat` that sends stdout to a file or reads a heredoc writes rather than
		// reads, also after leading redirects of other fds (`cat 2>err > out`);
		// the write rule below owns those forms. `cat 2>err file` and
		// `cat >&2 file` (stdout duplicated, not sent to a file) still read.
		// A redirect target cannot start with `>` or `|`, so each leading
		// redirect is consumed one way and matching stays linear.
		pattern:
			"^\\s*(?:(?:head|tail|less|more)\\s+|cat\\s+(?!\\s|(?:[02-9]>{1,2}\\|?\\s*[^\\s>|]\\S*\\s+)*(?:<<|1?>(?!&)|&>)))",
		tool: "read",
		message: "请用 `read` 工具代替 cat/head/tail。它提供更好的上下文并能处理二进制文件。",
	},
	{
		pattern: "^\\s*(grep|rg|ripgrep|ag|ack)\\s+",
		tool: "grep",
		message: "请用 `grep` 工具代替 grep/rg。它遵守 .gitignore 并输出结构化结果。",
	},
	{
		pattern: "^\\s*(find|fd|locate)\\s+.*(-name|-iname|-type|--type|-glob)",
		tool: "glob",
		message: "请用 `glob` 工具代替 find/fd。它遵守 .gitignore，处理 glob 模式更快。",
	},
	{
		pattern: "^\\s*sed\\s+(-i|--in-place)",
		tool: "edit",
		message: "请用 `edit` 工具代替 sed -i。它提供 diff 预览与模糊匹配。",
	},
	{
		pattern: PERL_IN_PLACE_PATTERN,
		tool: "edit",
		message: "请用 `edit` 工具代替 perl -i。它提供 diff 预览与模糊匹配。",
	},
	{
		pattern: "^\\s*awk\\s+.*-i\\s+inplace",
		tool: "edit",
		message: "请用 `edit` 工具代替 awk -i inplace。它提供 diff 预览与模糊匹配。",
	},
	{
		// `>` must sit outside quoted regions (so `echo "a -> b"` passes) and be
		// followed by a plausible filename — including `$VAR` targets; `>|`
		// (clobber) counts as a redirect; `>&2`/`2>&1` style fd duplication and
		// redirects of fds other than stdout (`2>err.log`) are not matched, and
		// the scan continues past them and past input duplication (`<&0`), so
		// `2>&1 > out.txt` is a write. The scan stops at an unquoted,
		// unescaped `;`, `&&`, `|` or newline outside a command substitution,
		// so a redirect in a later command or a heredoc body is not attributed
		// to the echo/cat, while `echo foo\; > out.txt` and
		// `echo $(printf a; printf b) > out.txt` keep theirs. Allowed device
		// sinks are consumed while looking for later real file redirects
		// because the write tool cannot replace shell output/discard targets.
		// Each character has exactly one way to be consumed (an fd-numbered
		// redirect only by the fd branch, an escape only by the escape branch,
		// a `$(`, `${` or backtick only by the substitution branch, and as a
		// plain character only when that branch cannot consume it, so a deeper
		// nesting such as `${a:-${b}}` is scanned as before), which keeps
		// matching linear on long commands.
		pattern:
			"^\\s*(?:(?:echo|printf)\\s+|cat\\s*<<|cat(?=\\s+(?:\\d+|&)?>)\\s+)(?:(?:\\\\[\\s\\S]|\\$\\((?:[^()\"'`]|\"[^\"]*\"|'[^']*'|`[^`]*`|\\([^()]*\\))*\\)|\\$\\{[^{}]*\\}|`[^`]*`|\\$(?!\\((?:[^()\"'`]|\"[^\"]*\"|'[^']*'|`[^`]*`|\\([^()]*\\))*\\)|\\{[^{}]*\\})|`(?![^`]*`)|[^\"'>;&|\\n\\\\$`]|(?<=[<>])&|(?<![<>])&(?=>)|(?<=(?:^|\\s)[02-9])>{1,2}\\|?|\"[^\"]*\"|'[^']*')|(?<!\\||>|(?:^|\\s)[02-9])>{1,2}\\|?\\s*(?:\"/dev/(?:null|tty|stdout|stderr)\"|'/dev/(?:null|tty|stdout|stderr)'|/dev/(?:null|tty|stdout|stderr))(?=[\\s;&|]|$))*(?<!\\||>|(?:^|\\s)[02-9])>{1,2}\\|?\\s*(?!(?:\"/dev/(?:null|tty|stdout|stderr)\"|'/dev/(?:null|tty|stdout|stderr)'|/dev/(?:null|tty|stdout|stderr))(?:[\\s;&|]|$))[$\\w./~\"'-]",
		tool: "write",
		message:
			"请用 `write` 工具代替 echo/cat 重定向。它处理编码并给出确认。`write` 会替换整个文件；要追加到现有文件，用 `edit` 在其最后一行后插入。",
	},
	{
		pattern:
			"^\\s*(?:(?:bun|npm|pnpm|yarn)\\s+(?:run\\s+)?(?:dev|start)(?:\\s|$)|(?:vite|next\\s+dev|nuxt\\s+dev|nodemon|lldb|gdb|tail\\s+-f)(?:\\s|$)|docker\\s+compose\\s+up(?!.*(?:\\s-d(?:\\s|$)|--detach))(?:\\s|$))",
		tool: "bash",
		message: "服务、监视器和调试器请用带 `name` 的 `bash`；用 `read proc://<name>` 查看。",
	},
	{
		pattern:
			"^\\s*(?:(?:bun|npm|pnpm|yarn)\\s+(?:run\\s+)?\\S+|cargo\\s+watch|watchexec|pytest|vitest|jest|tsc)(?:.|\\n)*(?:--watch|-w)(?:\\s|$)",
		tool: "bash",
		message: "watch 模式请用带 `name` 的 `bash`，使其输出、输入与生命周期保持受管。",
	},
];

export const cfgShellPath = register({ id: "shellPath", type: "string", default: undefined });

/** Pi shell command prefix forwarded to legacy extensions; OMP's native shell does not apply it. */
export const cfgLegacyShellCommandPrefix = register({ id: "shellCommandPrefix", type: "string", default: undefined });

export const cfgBashEnabled = register({
	id: "bash.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Bash",
		description: "启用 bash 工具执行 shell 命令",
	},
});

export const cfgBashAllowCompoundCommands = register({
	id: "bash.allowCompoundCommands",
	type: "boolean",
	default: false,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Allow Compound Commands",
		description:
			"按命令评估字面 && 链；未匹配的命令使用常规 bash 审批策略与模式",
	},
});

export const cfgBashGitGuard = register({
	id: "bash.gitGuard",
	type: "boolean",
	default: false,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Git Guard",
		description:
			"Refuse git commands that discard or move shared work in a repository's main checkout: stash, reset --hard or to another commit, rebase/merge/pull/cherry-pick/revert (except continuing or aborting an active one), commit --amend, non-dry-run clean, and checkout/switch/restore outside a merge or rebase conflict. In a non-bare linked worktree they run, saving uncommitted changes discarded by reset/checkout/switch/restore first",
	},
});

export const cfgBashPatterns = register({
	id: "bash.patterns",
	type: "array",
	default: EMPTY_BASH_PATTERNS,
	pathScoped: { valuesKey: "patterns", itemType: "object" },
	merge: "prepend",
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Bash Approval Patterns",
		description:
			"有序的 bash 命令审批规则。每项有 match 与 approval 字段；仅支持 '*' 通配符。",
	},
});

export const cfgBashAllowedEnvVars = register({
	id: "bash.allowedEnvVars",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Bash Allowed Environment Variables",
		description:
			"匹配 bash.patterns allow 规则时允许作为前导 KEY=VALUE 的精确环境变量名（无通配符）。任意值都接受，所以只列无害的构建/测试变量；会改变执行的变量（PATH、LD_PRELOAD、BASH_ENV、*_RUNNER、*_WRAPPER）可绕过任意命令执行。",
	},
});

// Bash interceptor
export const cfgBashInterceptorEnabled = register({
	id: "bashInterceptor.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Bash Interceptor",
		description: "阻止已有专用工具的 shell 命令",
	},
});

export const cfgBashInterceptorPatterns = register({
	id: "bashInterceptor.patterns",
	type: "array",
	default: DEFAULT_BASH_INTERCEPTOR_RULES,
	pathScoped: { valuesKey: "patterns", itemType: "object" },
	merge: "prepend",
});

export const cfgBashDirenv = register({
	id: "bash.direnv",
	type: "enum",
	values: ["auto", "off"] as const,
	default: "auto",
	ui: {
		tab: "shell",
		group: "Bash",
		label: "direnv Auto-Load",
		description:
			"用内嵌 direnv 内建加载项目环境变量，遵守 direnv 的 allow/deny 规则",
	},
});

export const cfgBashDirenvLoadTimeoutMs = register({
	id: "bash.direnvLoadTimeoutMs",
	type: "number",
	default: 30_000,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "direnv 加载超时（ms）",
		description:
			"内嵌 .envrc 求值的最长等待（冷 devenv shell 可能很慢）；超时后会话不带其导出运行",
	},
});

// Shell output minimizer
export const cfgShellMinimizerEnabled = register({
	id: "shellMinimizer.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Shell Minimizer",
		description: "先压缩冗长的 shell 输出（git、npm、cargo 等）再返回给代理",
	},
});

export const cfgShellMinimizerSettingsPath = register({
	id: "shellMinimizer.settingsPath",
	type: "string",
	default: undefined,
});

export const cfgShellMinimizerOnly = register({
	id: "shellMinimizer.only",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

export const cfgShellMinimizerExcept = register({
	id: "shellMinimizer.except",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

export const cfgShellMinimizerMaxCaptureBytes = register({
	id: "shellMinimizer.maxCaptureBytes",
	type: "number",
	default: 4 * 1024 * 1024,
});

export const cfgShellMinimizerSourceOutlineLevel = register({
	id: "shellMinimizer.sourceOutlineLevel",
	type: "enum",
	values: ["default", "aggressive"] as const,
	default: "default",
	ui: {
		tab: "shell",
		group: "Bash",
		label: "Shell Minimizer Source Outline",
		description: "cat/read 源文件时的源码大纲模式：default 或 aggressive",
	},
});

export const cfgShellMinimizerLegacyFilters = register({
	id: "shellMinimizer.legacyFilters",
	type: "boolean",
	default: undefined,
});

/** Shell output minimizer configuration (`shellMinimizer.*`). */
export const cfgShellMinimizer = combine({
	enabled: cfgShellMinimizerEnabled,
	settingsPath: cfgShellMinimizerSettingsPath,
	only: cfgShellMinimizerOnly,
	except: cfgShellMinimizerExcept,
	maxCaptureBytes: cfgShellMinimizerMaxCaptureBytes,
	sourceOutlineLevel: cfgShellMinimizerSourceOutlineLevel,
	legacyFilters: cfgShellMinimizerLegacyFilters,
});

/** Shell output minimizer configuration ({@link cfgShellMinimizer}). */
export type ShellMinimizerSettings = SettingValueOf<typeof cfgShellMinimizer>;
