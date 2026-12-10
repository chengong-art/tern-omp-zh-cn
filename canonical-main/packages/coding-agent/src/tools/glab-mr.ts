import { errorMessage, isEnoent, logger } from "@oh-my-pi/pi-utils";
import type { Settings } from "../config/settings";
import { CwdLookupMemo } from "../utils/forge-cli";
import { gitlab, gitlabHostFromEnv } from "../utils/gitlab";
import { type PrDiffPayload, parsePrUnifiedDiff } from "./gh-pr-diff";
import type { ViewLookupResult } from "./gh-view";
import type { GlMrApi } from "./gl-types";
import {
	type FreshResult,
	GITLAB_TOKEN_ENV_VARS,
	getGlabConfigPath,
	getOrFetchView,
	resolveGitlabCacheAuthKey,
} from "./github-cache";
import { ToolAbortError, ToolError } from "./tool-errors";

/** glab `-R` for a `<host>/<namespace…>/<project>` ref: a full URL disambiguates nested groups and self-managed hosts. */
export function formatGitlabProjectArg(project: string): string {
	return `https://${project}`;
}

/** One namespace or project path segment of a GitLab project ref. */
export const GITLAB_PATH_SEGMENT_PATTERN = /^[A-Za-z0-9_.-]+$/;

/** Parse a GitLab project web URL into a `<host>/<namespace…>/<project>` ref. */
export function parseGitlabProjectWebUrl(webUrl: string): string | undefined {
	let url: URL;
	try {
		url = new URL(webUrl);
	} catch {
		return undefined;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
	const segments = url.pathname.split("/").filter(Boolean);
	if (segments.length < 2 || !segments.every(segment => GITLAB_PATH_SEGMENT_PATTERN.test(segment))) return undefined;
	return `${url.host.toLowerCase()}/${segments.join("/")}`;
}

/**
 * glab sends env tokens (`GITLAB_TOKEN`, …) to whatever host it talks to, so while one is set MR hosts must
 * already be trusted: gitlab.com, the default host, a host in glab's config, or the checkout's own GitLab host.
 */
export async function assertGitlabHostTrustedForEnvToken(
	host: string,
	cwd: string,
	signal?: AbortSignal,
): Promise<void> {
	if (!GITLAB_TOKEN_ENV_VARS.some(name => process.env[name])) return;
	const trusted = new Set(["gitlab.com"]);
	const envHost = gitlabHostFromEnv();
	if (envHost) trusted.add(envHost);
	if (trusted.has(host)) return;
	try {
		const config = Bun.YAML.parse(await Bun.file(getGlabConfigPath()).text()) as { hosts?: unknown } | null;
		const hosts = config?.hosts;
		if (typeof hosts === "object" && hosts !== null) for (const name in hosts) trusted.add(name.toLowerCase());
	} catch (err) {
		if (!isEnoent(err)) logger.debug("glab：读取配置中的主机失败", { err: String(err) });
	}
	if (trusted.has(host)) return;
	try {
		// The checkout's remote is the user's own; `glab repo view` already talks to it.
		const ownProject = await resolveDefaultGitlabProjectMemoized(cwd, signal);
		if (ownProject.split("/")[0] === host) return;
	} catch (err) {
		if (signal?.aborted) throw new ToolAbortError();
		logger.debug("glab：检查主机信任时，当前目录没有对应的 GitLab 项目", { err: String(err) });
	}
	throw new ToolError(
		`拒绝把 GitLab 词元环境变量发送到 ${host}：它不是 gitlab.com、GITLAB_HOST、glab 配置中的主机，也不是本检出目录的 GitLab 主机。请运行 \`glab auth login --hostname ${host}\` 或设置 GITLAB_HOST 以信任它。`,
	);
}

const defaultProjectMemo = new CwdLookupMemo(resolveGitlabProjectFromCwd);

async function resolveGitlabProjectFromCwd(cwd: string): Promise<string> {
	const view = await gitlab.json<{ web_url?: string; http_url_to_repo?: string }>(cwd, ["repo", "view", "-F", "json"]);
	const project =
		parseGitlabProjectWebUrl(view.web_url ?? "") ??
		parseGitlabProjectWebUrl(view.http_url_to_repo?.replace(/\.git$/, "") ?? "");
	if (!project) throw new ToolError(`GitLab CLI 返回了无法识别的项目 URL：${String(view.web_url)}`);
	return project;
}

/** `glab repo view` for `cwd`, memoized per absolute cwd. */
export function resolveDefaultGitlabProjectMemoized(cwd: string, signal?: AbortSignal): Promise<string> {
	return defaultProjectMemo.get(cwd, signal);
}

export function resetDefaultGitlabProjectMemoForTests(): void {
	defaultProjectMemo.clear();
}

async function fetchMrDiffFresh({
	cwd,
	project,
	iid,
	signal,
}: MrDiffLookupOptions): Promise<FreshResult<PrDiffPayload>> {
	const baseArgs = ["mr", "diff", String(iid), "-R", formatGitlabProjectArg(project)];
	let text: string;
	try {
		text = await gitlab.text(cwd, [...baseArgs, "--raw", "--color", "never"], signal, { trimOutput: false });
	} catch (err) {
		const message = errorMessage(err);
		// Without `--raw`, old glab prints bare `---`/`+++` headers per diff version that no parser can split.
		if (message.includes("unknown flag: --raw")) {
			throw new ToolError("GitLab CLI 太旧，不支持 `glab mr diff --raw`；升级 glab。");
		}
		// Instances without `raw_diffs`: the rendered latest-version diff still carries `diff --git` headers.
		if (!(message.includes("could not obtain raw diff") && message.includes("404"))) throw err;
		logger.debug("GitLab raw_diffs 端点不可用；正在不带 --raw 重试", { project, iid, err: message });
		text = await gitlab.text(cwd, [...baseArgs, "--color", "never"], signal, { trimOutput: false });
	}
	const payload = parsePrUnifiedDiff(text);
	if (payload.files.length === 0 && text.trim()) {
		throw new ToolError("GitLab CLI 返回的 diff 没有 `diff --git` 文件头；升级 glab。");
	}
	// The cache row stores the verbatim diff once, in `rendered`; `getOrFetchMrDiff` rehydrates `unified`.
	return { rendered: text, sourceUrl: undefined, payload: { unified: "", files: payload.files } };
}

async function fetchMrDiffRevision({ cwd, project, iid, signal }: MrDiffLookupOptions): Promise<string | undefined> {
	const [host, ...projectPath] = project.split("/");
	if (!host || projectPath.length < 2) throw new ToolError(`无效的 GitLab 项目引用 '${project}'。`);
	const mr = await gitlab.json<Pick<GlMrApi, "sha" | "diff_refs">>(
		cwd,
		["api", "--hostname", host, `projects/${encodeURIComponent(projectPath.join("/"))}/merge_requests/${iid}`],
		signal,
	);
	const refs = mr.diff_refs;
	if (!refs?.base_sha || !refs.head_sha) return undefined;
	if (mr.sha && mr.sha !== refs.head_sha) throw new ToolError("GitLab MR diff 仍在准备中；请重试。");
	return JSON.stringify([refs.base_sha, refs.head_sha, refs.start_sha ?? null]);
}

export interface MrDiffLookupOptions {
	cwd: string;
	/** `<host>/<namespace…>/<project>`. */
	project: string;
	iid: number;
	signal?: AbortSignal;
	settings?: Settings;
	/** `null` bypasses the cache; `undefined` derives the key from glab credentials. */
	cacheAuthKey?: string | null;
}

/** Cache-aware MR diff fetcher; one `mr-diff` cache row backs every variant of `mr://…/diff`. */
export async function getOrFetchMrDiff(options: MrDiffLookupOptions): Promise<ViewLookupResult<PrDiffPayload>> {
	const host = options.project.split("/")[0]!;
	await assertGitlabHostTrustedForEnvToken(host, options.cwd, options.signal);
	const authKey =
		options.cacheAuthKey === undefined ? (resolveGitlabCacheAuthKey(host) ?? null) : options.cacheAuthKey;
	const lookup = await getOrFetchView<PrDiffPayload>({
		repo: options.project,
		kind: "mr-diff",
		number: options.iid,
		includeComments: false,
		settings: options.settings,
		authKey,
		fetchRevision: () => fetchMrDiffRevision(options),
		fetchFresh: () => fetchMrDiffFresh(options),
	});
	return { ...lookup, payload: { unified: lookup.rendered, files: lookup.payload.files } };
}
