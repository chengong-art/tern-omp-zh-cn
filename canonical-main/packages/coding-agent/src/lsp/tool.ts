import * as fs from "node:fs";
import * as os from "node:os";
import path from "node:path";
import type {
	AgentTool,
	AgentToolContext,
	AgentToolResult,
	AgentToolUpdateCallback,
	ToolApprovalDecision,
} from "@oh-my-pi/pi-agent-core";
import { isEnoent, isFsError, logger, prompt, ptree, untilAborted } from "@oh-my-pi/pi-utils";
import { earlierCalls, OBSERVED_BY } from "../tools/earlier-calls";
import { findRepoRoot } from "../capability/fs";
import lspDescription from "../prompts/tools/lsp.md" with { type: "text" };
import type { ToolSession } from "../tools";
import { truncateForPrompt } from "../tools/approval";
import { formatPathRelativeToCwd, resolveSyscallTarget, resolveToCwd } from "../tools/path-utils";
import { replaceTabs } from "../utils/text-width";
import { shortenPath } from "../utils/render-utils";
import { ToolAbortError, throwIfAborted } from "../tools/tool-errors";
import { ToolError } from "../tools/tool-errors";
import { clampTimeout, resolveLspTimeouts, TOOL_TIMEOUTS } from "../tools/tool-timeouts";
import {
	applyWorkspaceEditWithLsp,
	clearInitializationFailure,
	describeActiveProgress,
	ensureWorkspaceFolders,
	getActiveClients,
	getOrCreateClient,
	isRustAnalyzerClient,
	type LspServerStatus,
	realPathOf,
	reconcileFileFromDisk,
	reconcileIdleChecker,
	reconcileOpenFilesFromDisk,
	rebuildFile,
	refreshFile,
	reopenFile,
	sendNotification,
	sendRequest,
	shutdownStaleClients,
	supportsDocumentDiagnostics,
	supportsMethod,
	unservedCheckout,
	waitForProjectLoaded,
	workspaceDocumentPath,
} from "./client";
import { getLinterClient } from "./clients";
import { locationsNotMentioning, missingOccurrencesNote } from "./completeness";
import { configCache, describeMissingServers, getConfig, getServersForFile } from "./config";
import {
	formatLocationWithContext,
	hasRustWorkspaceAncestor,
	isOnlyQueriedDeclaration,
	MAX_GLOB_DIAGNOSTIC_TARGETS,
	normalizeLocationResult,
	PROJECT_INDEXED_ACTIONS,
	REFERENCE_CONTEXT_LIMIT,
	REFERENCES_RETRY_COUNT,
	REFERENCES_RETRY_DELAY_MS,
	SINGLE_DIAGNOSTICS_WAIT_TIMEOUT_MS,
	WORKSPACE_SYMBOL_LIMIT,
	waitForDiagnostics,
	waitForRebuiltDiagnostics,
} from "./diagnostics";
import {
	applyEditsThenRename,
	flattenWorkspaceTextEdits,
	type RenameReferenceEdit,
	rangesOverlap,
	sortAndValidateTextEdits,
} from "./edits";
import { detectLspmux } from "./lspmux";
import {
	getLspServerForFile,
	getLspServers,
	getLspServersForFile,
	isMethodNotFoundError,
	isProjectAwareLspServer,
	LSP_READONLY_ACTIONS,
	reloadServer,
} from "./servers";
import {
	type CodeAction,
	type CodeActionContext,
	type Command,
	type Diagnostic,
	type DocumentSymbol,
	type Hover,
	type Location,
	type LocationLink,
	type LspClient,
	lspSchema,
	type ServerConfig,
	type SymbolInformation,
	type TextEdit,
	type WorkspaceEdit,
} from "./types";
import type { LspIdentitySplit } from "./mux/protocol";
import { type LspParams, type LspToolDetails } from "../tools/details/lsp";
import {
	applyCodeAction,
	dedupeWorkspaceSymbols,
	extractHoverText,
	filterWorkspaceSymbols,
	findSymbolInFile,
	formatCodeAction,
	formatDiagnostic,
	formatDiagnosticsSummary,
	formatDocumentSymbol,
	formatLocation,
	formatMatchingDocumentSymbols,
	formatSymbolInformation,
	formatWorkspaceEdit,
	mergeCodeActions,
	parseSymbolSpec,
	resolveDiagnosticTargets,
	resolveSymbolColumn,
	symbolKindToIcon,
	uniqueSortedDiagnostics,
} from "./utils";
import { formatGroupedDiagnosticMessages } from "../tools/output-meta-format";
import { fileToUri, uriToFile } from "./uri";
import { runWorkspaceDiagnostics } from "./workspace-diagnostics";

import { cfgToolsMaxTimeout } from "../tools/settings";
import { cfgLspRequestTimeout, cfgOperatorLspSources, cfgOperatorLspWorkspaceDiagnostics } from "./settings";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { type Theme } from "@oh-my-pi/pi-tui/theme/contract";

const MAX_RENAME_PAIRS = 1000;

interface FileRenamePair {
	oldUri: string;
	newUri: string;
}

/**
 * Enumerate the {oldUri, newUri} pairs needed for an LSP willRenameFiles/didRenameFiles request.
 * For files this is a single pair. For directories this walks every regular file underneath
 * and produces a parallel pair anchored at the new directory root.
 */
async function enumerateRenamePairs(
	rename: { source: string; dest: string },
	resolved: { source: string; dest: string },
	directory: boolean,
	cwd: string,
): Promise<{ pairs: FileRenamePair[]; workspaceProbes: string[]; exceeded: boolean }> {
	// URIs use the spelling open documents use (`workspaceDocumentPath` of the path as
	// supplied), so `openFiles` lookups and the server's documents match. The final entry
	// is never followed.
	const [documentSource, documentDest] = await Promise.all(
		[rename.source, rename.dest].map(async filePath =>
			path.join(await workspaceDocumentPath(cwd, path.dirname(filePath)), path.basename(filePath)),
		),
	);
	const { source, dest } = resolved;
	// Resolved files for workspace-folder discovery, one per directory.
	const probes = new Map<string, string>();
	const probe = (filePath: string) => {
		if (!probes.has(path.dirname(filePath))) probes.set(path.dirname(filePath), filePath);
	};
	const pairs: FileRenamePair[] = [];
	const add = (rel: string) => {
		probe(path.join(source, rel));
		probe(path.join(dest, rel));
		pairs.push({
			oldUri: fileToUri(path.join(documentSource, rel)),
			newUri: fileToUri(path.join(documentDest, rel)),
		});
	};
	if (!directory) {
		add("");
		return { pairs, workspaceProbes: [...probes.values()], exceeded: false };
	}
	const entries = await fs.promises.readdir(source, { recursive: true, withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		if (pairs.length >= MAX_RENAME_PAIRS) {
			return { pairs, workspaceProbes: [...probes.values()], exceeded: true };
		}
		const parent = entry.parentPath ?? source;
		add(path.relative(source, path.join(parent, entry.name)));
	}
	return { pairs, workspaceProbes: [...probes.values()], exceeded: false };
}

function formatRenameStatPath(filePath: string, cwd: string): string {
	const relative = formatPathRelativeToCwd(filePath, cwd);
	// formatPathRelativeToCwd normalizes Windows separators. Shorten the
	// original native path first when it stayed absolute so home matching uses
	// the same separator form as os.homedir().
	return replaceTabs(path.isAbsolute(relative) ? shortenPath(filePath) : relative);
}

/** Filesystem error detail safe for model/TUI output: never echo raw paths. */
function formatRenameStatError(error: unknown): string {
	if (!isFsError(error)) return "未知文件系统错误";
	const syscall = error.syscall ? ` during ${replaceTabs(error.syscall)}` : "";
	return `${replaceTabs(error.code)}${syscall}`;
}

/**
 * `shared server split from sha256:afc2…: initializationOptions.tsserver.maxTsServerMemory`:
 * the identity inputs that kept this daemon-shared server from joining one of the same command.
 */
function describeIdentitySplit(split: LspIdentitySplit): string {
	const fieldsWithKeys = new Set(split.keys.map(key => key.slice(0, key.indexOf("."))));
	const inputs = [...split.fields.filter(field => !fieldsWithKeys.has(field)), ...split.keys];
	const from = split.differsFrom.length > 15 ? `${split.differsFrom.slice(0, 15)}…` : split.differsFrom;
	return `shared server split from ${from}: ${inputs.join(", ")}`;
}

/**
 * LSP tool for language server protocol operations.
 */
/** Status glyph for result text. */
function statusSymbol(kind: "success" | "warning" | "error"): string {
	return currentTheme().symbols.symbol(`status.${kind}`);
}

/** The server capability and request method each single-server action needs. */
const ACTION_PROVIDERS: Readonly<Record<string, { capability: string; method: string }>> = {
	definition: { capability: "definitionProvider", method: "textDocument/definition" },
	type_definition: { capability: "typeDefinitionProvider", method: "textDocument/typeDefinition" },
	implementation: { capability: "implementationProvider", method: "textDocument/implementation" },
	references: { capability: "referencesProvider", method: "textDocument/references" },
	hover: { capability: "hoverProvider", method: "textDocument/hover" },
	code_actions: { capability: "codeActionProvider", method: "textDocument/codeAction" },
	symbols: { capability: "documentSymbolProvider", method: "textDocument/documentSymbol" },
	rename: { capability: "renameProvider", method: "textDocument/rename" },
};

/** Whether a started client can serve `provider`; a client with no initialize result is assumed to. */
function clientServes(client: LspClient, provider: { capability: string; method: string } | undefined): boolean {
	if (!provider || client.serverCapabilities === undefined) return true;
	return supportsMethod(client, provider.capability, provider.method);
}

interface SelectedClient {
	name: string;
	config: ServerConfig;
	client: LspClient;
	/** Why each better-ranked candidate was passed over. */
	skipped: string[];
}

/**
 * Pick the first server for the file that advertises the action, starting each
 * candidate in rank order. A lint-only server (e.g. ruff) ranked first for a
 * file would otherwise get definition/references and answer "-32601 Unknown
 * request". When none advertises it, the first that started still gets the
 * request (servers may implement methods they do not advertise). A sole
 * candidate's startup error propagates; with several, each failure becomes a
 * note, and an `unsupported` answer when none started.
 */
async function selectClientForAction(
	candidates: Array<[string, ServerConfig]>,
	action: string,
	cwd: string,
	signal: AbortSignal | undefined,
): Promise<SelectedClient | { unsupported: string[] }> {
	const provider = ACTION_PROVIDERS[action];
	const notes: string[] = [];
	let fallback: Omit<SelectedClient, "skipped"> | undefined;
	for (const [name, config] of candidates) {
		let client: LspClient;
		try {
			client = await getOrCreateClient(config, cwd, undefined, signal);
		} catch (err) {
			if (candidates.length === 1 || err instanceof ToolAbortError || signal?.aborted) throw err;
			notes.push(`${name}：启动失败（${err instanceof Error ? err.message : String(err)}）`);
			continue;
		}
		if (clientServes(client, provider)) return { name, config, client, skipped: notes };
		fallback ??= { name, config, client };
		notes.push(`${name}: does not implement ${provider!.method}`);
	}
	return fallback ? { ...fallback, skipped: notes } : { unsupported: notes };
}

/**
 * A note listing returned locations whose line does not mention the queried
 * symbol, with clangd's usual cause when it applies; empty when all do.
 */
async function offTargetNote(
	locations: readonly Location[],
	symbolName: string | undefined,
	serverName: string,
	cwd: string,
): Promise<string> {
	if (!symbolName) return "";
	const misses = await locationsNotMentioning(locations, symbolName);
	if (misses.length === 0) return "";
	const examples = misses
		.slice(0, 3)
		.map(location => formatLocation(location, cwd))
		.join(", ");
	const hasCompileDb = ["compile_commands.json", path.join("build", "compile_commands.json")].some(file =>
		fs.existsSync(path.join(cwd, file)),
	);
	const clangdHint =
		serverName === "clangd" && !hasCompileDb
			? "；clangd 没有 compile_commands.json，正在用回退参数解析"
			: "";
	return `\n⚠ ${misses.length} location(s) do not mention ${symbolName} (${examples})${clangdHint}`;
}

type CheckoutAnswer = Location[] | WorkspaceEdit | (CodeAction | Command)[];

function* answerFileUris(answer: CheckoutAnswer): Iterable<string> {
	if (Array.isArray(answer)) {
		for (const item of answer) {
			if ("uri" in item) yield item.uri;
			else if ("edit" in item && item.edit) yield* answerFileUris(item.edit);
		}
		return;
	}
	if (answer.changes) {
		for (const uri in answer.changes) {
			if (answer.changes[uri].length > 0) yield uri;
		}
	}
	if (answer.documentChanges) {
		for (const change of answer.documentChanges) {
			if ("textDocument" in change && change.edits.length > 0) yield change.textDocument.uri;
		}
	}
}

/** Opening one document is not evidence of indexing the checkout; answering from another file is. */
async function answerShowsCheckout(answer: CheckoutAnswer, targetFile: string, checkout: string): Promise<boolean> {
	const queriedFile = await realPathOf(targetFile);
	const seen = new Set([targetFile, queriedFile]);
	for (const uri of answerFileUris(answer)) {
		const file = uriToFile(uri);
		if (!path.isAbsolute(file) || seen.has(file)) continue;
		seen.add(file);
		const resolved = await realPathOf(file);
		if (resolved !== queriedFile && (await findRepoRoot(path.dirname(resolved))) === checkout) return true;
	}
	return false;
}

const RUSTUP_PROXY_PROBE_MS = 5_000;

/**
 * A rustup proxy (`$CARGO_HOME/bin/rust-analyzer`) resolves on PATH even when the
 * active toolchain lacks the component, and then exits at startup. Run it once
 * and return its error, or undefined when it works or is not a rustup proxy.
 */
async function probeRustupProxy(command: string, signal: AbortSignal | undefined): Promise<string | undefined> {
	const cargoBin = path.join(process.env.CARGO_HOME ?? path.join(os.homedir(), ".cargo"), "bin");
	if (path.dirname(command) !== cargoBin) return undefined;
	const timeout = AbortSignal.timeout(RUSTUP_PROXY_PROBE_MS);
	try {
		const result = await ptree.exec([command, "--version"], {
			stderr: "full",
			allowNonZero: true,
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		});
		if (result.ok) return undefined;
		return (
			(result.stderr || result.stdout).trim().split("\n").slice(0, 2).join(" ") || `exit code ${result.exitCode}`
		);
	} catch {
		return undefined;
	}
}

export class LspTool implements AgentTool<typeof lspSchema, LspToolDetails, Theme> {
	readonly name = "lsp";
	readonly approval = (args: unknown): ToolApprovalDecision => {
		const rawAction = (args as Partial<LspParams>).action;
		const action = typeof rawAction === "string" ? rawAction.toLowerCase() : "";
		return LSP_READONLY_ACTIONS.has(action) ? "read" : "write";
	};
	readonly formatApprovalDetails = (args: unknown): string[] => {
		const params = args as Partial<LspParams>;
		const lines = [`操作：${typeof params.action === "string" ? params.action : "(missing)"}`];
		if (typeof params.file === "string" && params.file.length > 0) {
			lines.push(`文件：${truncateForPrompt(params.file)}`);
		}
		return lines;
	};
	readonly label = "LSP";
	readonly loadMode = "discoverable";
	readonly summary = "查询 LSP（语言服务协议）获取诊断、悬停信息与引用";
	readonly parameters = lspSchema;
	readonly strict = true;

	constructor(private readonly session: ToolSession) {}

	get description(): string {
		const maxTimeout = cfgToolsMaxTimeout.get(this.session.settings);
		const defaults = resolveLspTimeouts(undefined, cfgLspRequestTimeout.get(this.session.settings), maxTimeout);
		return prompt.render(lspDescription, {
			defaultTimeoutSec: defaults.call,
			defaultWaitSec: defaults.wait,
			maxTimeoutSec: clampTimeout("lsp", TOOL_TIMEOUTS.lsp.max, maxTimeout),
		});
	}

	static createIf(session: ToolSession): LspTool | null {
		return session.enableLsp === false ? null : new LspTool(session);
	}

	async execute(
		_toolCallId: string,
		params: LspParams,
		signal?: AbortSignal,
		_onUpdate?: AgentToolUpdateCallback<LspToolDetails>,
		context?: AgentToolContext,
	): Promise<AgentToolResult<LspToolDetails>> {
		// Diagnostics, hovers and renames see the files as the batch's earlier calls left them.
		const earlier = earlierCalls(context, signal, OBSERVED_BY.read);
		if (earlier) await earlier;
		const { action, file, line, symbol, query, new_name, apply, timeout } = params;
		if (this.session.lspReadOnly && !LSP_READONLY_ACTIONS.has(action)) {
			throw new ToolError(`LSP 操作 ${action} 在此只读会话中被禁用`);
		}
		const budget = resolveLspTimeouts(
			timeout,
			cfgLspRequestTimeout.get(this.session.settings),
			cfgToolsMaxTimeout.get(this.session.settings),
		);
		const timeoutSec = budget.call;
		const waitMs = budget.wait * 1000;
		const timeoutSignal = AbortSignal.timeout(timeoutSec * 1000);
		const callerSignal = signal;
		signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
		throwIfAborted(signal);
		/**
		 * Rethrow an abort; return for any other error. A caller cancel stays a
		 * ToolAbortError, while the call's own deadline becomes a ToolError naming the
		 * budget and server instead of an opaque "Operation aborted".
		 */
		const rethrowAbort = (err: unknown, serverName?: string): void => {
			if (!(err instanceof ToolAbortError) && !signal?.aborted) return;
			if (timeoutSignal.aborted && !callerSignal?.aborted) {
				if (err instanceof ToolError) throw err;
				const server = serverName ? ` 在 ${serverName}` : "";
				throw new ToolError(
					`LSP ${action} 在 ${timeoutSec}s${server}。服务器可能还在索引；请重试或传 timeout=<更大值>。`,
				);
			}
			throw new ToolAbortError();
		};

		const sourcePolicy = cfgOperatorLspSources.get(this.session.settings);
		const config = getConfig(this.session.cwd, sourcePolicy);

		// Status action doesn't need a file
		if (action === "status") {
			const configuredNames = Object.keys(config.servers);
			const lspmuxState = await detectLspmux();
			const lspmuxStatus = lspmuxState.available
				? lspmuxState.running
					? "lspmux：活跃（已启用多路复用）"
					: "lspmux：已安装但服务器未运行"
				: "";

			// `Object.keys(config.servers)` reflects what is *configured & resolvable
			// on PATH* — it does NOT prove the server actually starts. A wrapper
			// binary that exits immediately (e.g. rustup without the rust-analyzer
			// component) still appears here. Distinguish "configured" from
			// "started" (have a live in-process client) so callers cannot mistake
			// presence-on-PATH for a working server.
			const startedClients = getActiveClients();
			const startedByConfigName = new Map<string, LspServerStatus>();
			// getActiveClients() reports `name = client.config.command` (the
			// unresolved binary name from defaults.json), so match against
			// `serverConfig.command`, not the resolved path.
			for (const [name, serverConfig] of Object.entries(config.servers)) {
				const matched = startedClients.find(c => c.name === serverConfig.command);
				if (matched) startedByConfigName.set(name, matched);
			}

			const lines: string[] = [];
			if (configuredNames.length === 0) {
				lines.push("此项目没有配置语言服务器");
			} else {
				const labelled = await Promise.all(
					configuredNames.map(async name => {
						const started = startedByConfigName.get(name);
						if (started) {
							const state =
								started.status === "ready" && started.progress
									? `indexing: ${started.progress}`
									: started.status;
							const split = started.identitySplit ? `; ${describeIdentitySplit(started.identitySplit)}` : "";
							return `${name} (${state}${split})`;
						}
						const serverConfig = config.servers[name]!;
						const command = serverConfig.resolvedCommand ?? serverConfig.command;
						const proxyError = await probeRustupProxy(command, signal);
						return proxyError ? `${name} (unusable: ${proxyError})` : `${name}（已配置，未启动）`;
					}),
				);
				lines.push(`语言服务器：${labelled.join(", ")}`);
				lines.push(
					"  note: 'configured, not started' means the binary resolves on PATH but no request has spawned it yet; 'ready' means a client process is live for this cwd; 'indexing' means it is live but still importing or indexing the project, so its diagnostics may be missing.",
				);
			}
			if (lspmuxStatus) lines.push(lspmuxStatus);

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: { action, success: true, request: params },
			};
		}

		// Diagnostics can be batch or single-file - queries all applicable servers
		if (action === "diagnostics") {
			if (file === "*") {
				if (!cfgOperatorLspWorkspaceDiagnostics.get(this.session.settings)) {
					return {
						content: [
							{
								type: "text",
								text: 'Workspace diagnostics are disabled (lsp.workspaceDiagnostics). Pass a file path or glob instead of "*".',
							},
						],
						details: { action, success: false, request: params },
					};
				}
				// `*` => run workspace diagnostics across all configured servers
				const result = await runWorkspaceDiagnostics(this.session.cwd, signal).catch(err => {
					rethrowAbort(err);
					throw err;
				});
				return {
					content: [
						{
							type: "text",
							text: `工作区诊断（${result.projectType.description}）:\n${result.output}`,
						},
					],
					details: { action, success: true, request: params },
				};
			}

			if (!file) {
				return {
					content: [
						{
							type: "text",
							text: "错误：需要 file 参数。工作区级诊断用 `*`，指定文件用路径/glob。",
						},
					],
					details: { action, success: false, request: params },
				};
			}

			let truncatedGlobTargets = false;
			const resolvedTargets = await resolveDiagnosticTargets(file, this.session.cwd, MAX_GLOB_DIAGNOSTIC_TARGETS);
			const targets = resolvedTargets.matches;
			truncatedGlobTargets = resolvedTargets.truncated;

			if (targets.length === 0) {
				return {
					content: [{ type: "text", text: `没有文件匹配模式：${file}` }],
					details: { action, success: true, request: params },
				};
			}

			const detailed = targets.length > 1 || truncatedGlobTargets;
			const results: string[] = [];
			const allServerNames = new Set<string>();
			let totalServerAttempts = 0;
			let totalServerFailures = 0;
			if (truncatedGlobTargets) {
				results.push(
					`${statusSymbol("warning")} 模式匹配超过 ${MAX_GLOB_DIAGNOSTIC_TARGETS} 个文件；显示前 ${MAX_GLOB_DIAGNOSTIC_TARGETS} 个。请收窄 glob 或用工作区诊断。`,
				);
			}

			for (const [index, target] of targets.entries()) {
				if (detailed && timeoutSignal.aborted && !callerSignal?.aborted) {
					results.push(
						`${statusSymbol("warning")} Deadline reached; unverified: ${targets.slice(index).join(", ")}`,
					);
					break;
				}
				throwIfAborted(signal);
				const resolved = resolveToCwd(target, this.session.cwd);
				const servers = getServersForFile(config, resolved);
				if (servers.length === 0) {
					results.push(`${statusSymbol("error")} ${target}: ${describeMissingServers(config, resolved)}`);
					continue;
				}

				const documentPath = await workspaceDocumentPath(this.session.cwd, resolved);
				const uri = fileToUri(documentPath);
				const relPath = formatPathRelativeToCwd(resolved, this.session.cwd);
				const allDiagnostics: Diagnostic[] = [];
				const failedServers: string[] = [];
				const reportedServers: string[] = [];
				let succeededServers = 0;
				// Servers with no fresh report within the wait: the file is unverified, not clean.
				const unreportedServers: string[] = [];
				// Servers still importing/indexing the project when they answered, with their progress.
				const indexingServers = new Map<string, string>();

				// Query all applicable servers for this file
				for (const [index, [serverName, serverConfig]] of servers.entries()) {
					allServerNames.add(serverName);
					totalServerAttempts++;
					try {
						throwIfAborted(signal);
						if (serverConfig.createClient) {
							const linterClient = getLinterClient(serverName, serverConfig, this.session.cwd);
							const diagnostics = await linterClient.lint(documentPath, signal);
							allDiagnostics.push(...diagnostics);
							succeededServers++;
							reportedServers.push(serverName);
							continue;
						}
						const client = await getOrCreateClient(serverConfig, this.session.cwd, undefined, signal);
						// Sync open dependencies, then make the server compute the target's
						// diagnostics against current disk state. A report cached from an earlier
						// call cannot be trusted: a dependency OMP never opened may have changed.
						await reconcileOpenFilesFromDisk(client, signal, uri);
						const minVersion = client.diagnosticsVersion;
						// Set when clangd was asked to rebuild: its report is final only once its
						// build status settles.
						let rebuildStatusSeq: number | undefined;
						if (supportsDocumentDiagnostics(client)) {
							await reconcileFileFromDisk(client, documentPath, signal);
						} else if (client.buildStatus) {
							// clangd with build status: rebuild the main file in place, keeping the
							// headers it can reuse, rather than paying a full rebuild on reopen.
							const sinceSeq = client.buildStatusSeq ?? 0;
							if (await rebuildFile(client, documentPath, signal)) rebuildStatusSeq = sinceSeq;
						} else if (client.publishesDocumentVersions) {
							// A push server need not republish unchanged text (clangd does not), but
							// it does on open, and the echoed version identifies that report at once.
							await reopenFile(client, documentPath, signal);
						} else {
							// Without echoed versions a reopen's report cannot be told apart from the
							// empty one its close may publish; resend the text instead.
							await refreshFile(client, documentPath, signal);
						}
						const expectedDocumentVersion = client.openFiles.get(uri)?.version;
						// Project-aware servers (Roslyn, tsserver, …) compute pull diagnostics
						// on demand; their first response routinely overruns the 3s single-file
						// budget, which would otherwise surface as a false "OK". An explicit
						// diagnostics request can afford to wait: `lsp.requestTimeout`, or the
						// call's `timeout`, bounded by the tool timeout.
						const waitCapMs = isProjectAwareLspServer(serverConfig) ? waitMs : SINGLE_DIAGNOSTICS_WAIT_TIMEOUT_MS;
						const timeoutMs = Math.min(waitCapMs, timeoutSec * 1000);
						const diagnostics =
							rebuildStatusSeq !== undefined && expectedDocumentVersion !== undefined
								? await waitForRebuiltDiagnostics(client, uri, {
										version: expectedDocumentVersion,
										sinceSeq: rebuildStatusSeq,
										timeoutMs,
										signal,
									})
								: await waitForDiagnostics(client, uri, {
										timeoutMs,
										signal,
										minVersion,
										expectedDocumentVersion,
										// Decided per pull, not above: a server can register pulls after this call began.
										afterProjectLoad: isProjectAwareLspServer(serverConfig),
									});
						if (diagnostics === undefined) {
							unreportedServers.push(serverName);
							continue;
						}
						// A server mid-import has not analyzed the file yet: an empty report is
						// unverified, not clean, and a non-empty one may be incomplete.
						const progress = describeActiveProgress(client);
						if (progress !== undefined) {
							indexingServers.set(serverName, progress);
							if (diagnostics.length === 0) {
								unreportedServers.push(serverName);
								continue;
							}
						}
						allDiagnostics.push(...diagnostics);
						succeededServers++;
						reportedServers.push(serverName);
					} catch (err) {
						if (detailed && timeoutSignal.aborted && !callerSignal?.aborted) {
							unreportedServers.push(...servers.slice(index).map(([name]) => name));
							break;
						}
						rethrowAbort(err, serverName);
						// Server failed; record it so a total failure is not reported as clean.
						failedServers.push(serverName);
						totalServerFailures++;
						logger.debug("LSP diagnostics server failed", {
							server: serverName,
							file: relPath,
							error: err instanceof Error ? err.message : String(err),
						});
					}
				}

				const uniqueDiagnostics = uniqueSortedDiagnostics(allDiagnostics);

				const notes: string[] = [];
				const silentServers = unreportedServers.filter(name => !indexingServers.has(name));
				if (silentServers.length > 0) {
					const hint = "分析完成后重试";
					notes.push(
						`${statusSymbol("warning")} ${relPath}: no diagnostics report yet from ${silentServers.join(", ")}; ${hint}`,
					);
				}
				for (const [name, progress] of indexingServers) {
					const effect = unreportedServers.includes(name)
						? "diagnostics not available yet"
						: "diagnostics may be incomplete";
					notes.push(
						`${statusSymbol("warning")} ${relPath}: ${name} is still indexing (${progress}); ${effect}, retry once it finishes`,
					);
				}
				if (failedServers.length > 0 && (succeededServers > 0 || unreportedServers.length > 0)) {
					notes.push(`${statusSymbol("warning")} ${relPath}：部分服务器失败（${failedServers.join(", ")}）`);
				}
				const lines: string[] = [];
				if (succeededServers === 0 && unreportedServers.length === 0) {
					lines.push(
						`${statusSymbol("error")} ${relPath}：所有语言服务器都失败（${failedServers.join(", ")}）`,
					);
				} else if (uniqueDiagnostics.length > 0) {
					const summary = formatDiagnosticsSummary(uniqueDiagnostics);
					lines.push(detailed ? `${statusSymbol("error")} ${relPath}: ${summary}` : `${summary}:`);
					lines.push(formatGroupedDiagnosticMessages(uniqueDiagnostics.map(d => formatDiagnostic(d, relPath))));
				} else if (succeededServers > 0 && unreportedServers.length > 0) {
					// Clean so far, but not verified until the pending servers report.
					const partial = `no issues from ${reportedServers.join(", ")}`;
					lines.push(detailed ? `${statusSymbol("warning")} ${relPath}: ${partial}` : partial);
				} else if (succeededServers > 0) {
					lines.push(detailed ? `${statusSymbol("success")} ${relPath}：无问题` : "OK");
				}
				lines.push(...notes);

				if (!detailed) {
					return {
						content: [{ type: "text", text: lines.join("\n") }],
						// Unverified is not failed: success unless every server errored.
						details: {
							action,
							serverName: Array.from(allServerNames).join(", "),
							success: succeededServers > 0 || unreportedServers.length > 0,
						},
					};
				}
				results.push(...lines);
			}

			const allServersFailed = totalServerAttempts > 0 && totalServerFailures === totalServerAttempts;
			return {
				content: [{ type: "text", text: results.join("\n") }],
				details: { action, serverName: Array.from(allServerNames).join(", "), success: !allServersFailed },
			};
		}

		if (action === "rename_file") {
			if (!file || !new_name) {
				return {
					content: [
						{
							type: "text",
							text: "错误：rename_file 需要 `file`（源路径）和 `new_name`（目标路径）",
						},
					],
					details: { action, success: false, request: params },
				};
			}

			const source = resolveToCwd(file, this.session.cwd);
			// A bare name renames in place: it stays next to the source.
			const dest = /[\\/]/.test(new_name)
				? resolveToCwd(new_name, this.session.cwd)
				: path.join(path.dirname(source), new_name);

			if (source === dest) {
				return {
					content: [{ type: "text", text: "错误：源路径与目标路径相同" }],
					details: { action, success: false, request: params },
				};
			}

			let sourceStat: fs.Stats;
			try {
				sourceStat = await fs.promises.lstat(source);
			} catch (err) {
				// Only ENOENT means "missing". Reporting EACCES/ELOOP/EIO as a
				// missing path sends the caller hunting the wrong problem — and
				// silently invites them to recreate a file that is already there.
				const relSource = formatRenameStatPath(source, this.session.cwd);
				return {
					content: [
						{
							type: "text",
							text: isEnoent(err)
								? `错误：源路径不存在：${relSource}`
								: `错误：无法读取源路径 ${relSource}: ${formatRenameStatError(err)}`,
						},
					],
					details: { action, success: false, request: params },
				};
			}

			try {
				await fs.promises.lstat(dest);
				return {
					content: [
						{
							type: "text",
							text: `错误：目标已存在：${formatRenameStatPath(dest, this.session.cwd)}`,
						},
					],
					details: { action, success: false, request: params },
				};
			} catch (err) {
				// ENOENT is the success case: the destination is free. Any other
				// failure means we never established that, so renaming onto it
				// could clobber a file we simply could not see.
				if (!isEnoent(err)) {
					return {
						content: [
							{
								type: "text",
								text: `错误：无法读取目标路径 ${formatRenameStatPath(dest, this.session.cwd)}: ${formatRenameStatError(err)}`,
							},
						],
						details: { action, success: false, request: params },
					};
				}
			}

			// Rename follows ancestors, but moves the final directory entry, even a dangling symlink.
			const [renameSource, renameDest] = await Promise.all([
				resolveSyscallTarget(source, false),
				resolveSyscallTarget(dest, false),
			]);
			if (renameSource === null || renameDest === null) {
				throw new ToolError("无法解析重命名源或目标的父目录");
			}
			const enumerated = await enumerateRenamePairs(
				{ source, dest },
				{ source: renameSource, dest: renameDest },
				sourceStat.isDirectory(),
				this.session.cwd,
			);
			if (enumerated.exceeded) {
				return {
					content: [
						{
							type: "text",
							text: `错误：目录内文件超过 ${MAX_RENAME_PAIRS} 个；请分批小重命名以保持 LSP 编辑准确`,
						},
					],
					details: { action, success: false, request: params },
				};
			}
			const { pairs, workspaceProbes } = enumerated;
			if (pairs.length === 0) {
				return {
					content: [{ type: "text", text: "错误：没有要重命名的文件" }],
					details: { action, success: false, request: params },
				};
			}

			const lspParams = { files: pairs };
			// Filter to servers whose fileTypes match either the source or any
			// destination path. Asking every configured server about a .md/.sql/.txt
			// rename used to stack up willRenameFiles requests against irrelevant
			// language servers and hit the wall-clock timeout. A server only has
			// something useful to say about a rename if it understands one of the
			// affected file extensions.
			const allLspServers = getLspServers(config);
			const relevantNames = new Set<string>();
			const collectRelevant = (filePath: string) => {
				for (const [name] of getLspServersForFile(config, filePath)) {
					relevantNames.add(name);
				}
			};
			collectRelevant(source);
			collectRelevant(dest);
			for (const pair of pairs) {
				collectRelevant(uriToFile(pair.oldUri));
				collectRelevant(uriToFile(pair.newUri));
			}
			const servers = allLspServers.filter(([name]) => relevantNames.has(name));
			const respondingServers = new Set<string>();
			const perServerEdits: Array<{ serverName: string; edit: WorkspaceEdit }> = [];
			const serverNotes: string[] = [];
			// Servers that support workspace/willRenameFiles (i.e. did not reply
			// method-not-found) but failed the request. Their semantic edits are
			// owed but missing, so on apply the rename MUST NOT mutate the workspace
			// — moving the path without those edits leaves dangling references
			// (issue #8380).
			const hardFailures: string[] = [];
			// Relevant servers that do not implement workspace/willRenameFiles: they rewrite no imports.
			const nonRenamingServers: string[] = [];

			for (const [serverName, serverConfig] of servers) {
				throwIfAborted(signal);
				let client: LspClient;
				// A server that never received the rename's checkouts answers without them.
				let folderError: unknown;
				try {
					client = await getOrCreateClient(serverConfig, this.session.cwd, undefined, signal);
					// Per renamed file, both sides, not per directory: a rename can span checkouts.
					// One file per directory is enough, and one notification adds them all.
					try {
						await ensureWorkspaceFolders(client, workspaceProbes, signal, { canonical: true });
					} catch (err) {
						if (err instanceof ToolAbortError || signal?.aborted) throw err;
						folderError = err;
					}
					if (isProjectAwareLspServer(serverConfig)) {
						await waitForProjectLoaded(client, signal);
					}
				} catch (err) {
					if (err instanceof ToolAbortError || signal?.aborted) {
						throw err;
					}
					// Could not reach the server at all; note it but don't block —
					// this is not a willRenameFiles failure.
					const msg = err instanceof Error ? err.message : String(err);
					serverNotes.push(`  ${serverName}: ${msg}`);
					continue;
				}
				try {
					// Edits are computed against the server's documents: sync any changed on disk first.
					await reconcileOpenFilesFromDisk(client, signal, undefined, "throw");
					const result = (await sendRequest(
						client,
						"workspace/willRenameFiles",
						lspParams,
						signal,
					)) as WorkspaceEdit | null;
					respondingServers.add(serverName);
					if (folderError !== undefined) {
						// Its edits leave out the checkout it never loaded; method-not-found
						// (below) means it has no rename edits to miss.
						const msg = folderError instanceof Error ? folderError.message : String(folderError);
						serverNotes.push(`  ${serverName}：无法把重命名的检出加入其工作区：${msg}`);
						hardFailures.push(serverName);
					} else if (result && (result.changes || result.documentChanges)) {
						perServerEdits.push({ serverName, edit: result });
					}
				} catch (err) {
					if (err instanceof ToolAbortError || signal?.aborted) {
						throw err;
					}
					// method-not-found means the server doesn't implement the request.
					// Any other error is a genuine failure from a server that supports
					// willRenameFiles.
					if (isMethodNotFoundError(err)) {
						nonRenamingServers.push(serverName);
					} else {
						const msg = err instanceof Error ? err.message : String(err);
						serverNotes.push(`  ${serverName}: ${msg}`);
						hardFailures.push(serverName);
					}
				}
			}

			const sourceLabel = formatPathRelativeToCwd(source, this.session.cwd);
			const destLabel = formatPathRelativeToCwd(dest, this.session.cwd);
			const fileCountLabel = sourceStat.isDirectory()
				? `${pairs.length} file${pairs.length !== 1 ? "s" : ""} under ${sourceLabel}`
				: sourceLabel;

			// Nothing will update imports when no relevant server implements willRenameFiles.
			const importsNote =
				respondingServers.size === 0
					? `imports NOT rewritten: ${
							nonRenamingServers.length > 0
								? `${nonRenamingServers.join(", ")} ${nonRenamingServers.length === 1 ? "does" : "do"} not implement workspace/willRenameFiles`
								: "没有语言服务器处理这些文件"
						}`
					: undefined;

			const shouldApply = apply !== false;
			if (!shouldApply) {
				const lines: string[] = [];
				lines.push(`重命名预览：${fileCountLabel} → ${destLabel}${importsNote ? `; ${importsNote}` : ""}`);
				if (perServerEdits.length === 0) {
					lines.push("  不会应用任何 LSP 编辑");
				} else {
					for (const { serverName, edit } of perServerEdits) {
						const edits = formatWorkspaceEdit(edit, this.session.cwd);
						if (edits.length === 0) continue;
						lines.push(`  ${serverName}:`);
						for (const e of edits) {
							lines.push(`    ${e}`);
						}
					}
				}
				if (serverNotes.length > 0) {
					lines.push("  服务器备注：");
					lines.push(...serverNotes);
				}
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: {
						action,
						serverName: Array.from(respondingServers).join(", "),
						success: true,
						request: params,
					},
				};
			}

			// A relevant server that supports willRenameFiles failed. Applying
			// partial edits and moving the path would leave references dangling,
			// so abort before any mutation and surface the failure (issue #8380).
			if (hardFailures.length > 0) {
				const lines: string[] = [
					`错误：已中止重命名；${hardFailures.join(", ")} 上 workspace/willRenameFiles 失败，语义引用将不会更新。没有文件被移动。`,
				];
				lines.push("  服务器备注：");
				lines.push(...serverNotes);
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: {
						action,
						serverName: Array.from(respondingServers).join(", "),
						success: false,
						request: params,
					},
				};
			}

			const summary: string[] = [];

			// Coalesce per-URI edits across servers before applying. Each server
			// computed positions against the pre-edit file content, so applying
			// server A then re-reading for server B yields stale positions and
			// produces malformed imports. Group all text edits by URI, prefer the
			// project-primary (project-aware) server on overlap, and apply once
			// per URI from a single snapshot.
			const serverConfigByName = new Map(servers);
			interface AcceptedBucket {
				primaryServer: string;
				edits: TextEdit[];
				discarded: number;
				conflictServers: Set<string>;
			}
			const acceptedByUri = new Map<string, AcceptedBucket>();
			for (const { serverName, edit } of perServerEdits) {
				const cfg = serverConfigByName.get(serverName);
				const incomingPrimary = cfg ? isProjectAwareLspServer(cfg) : false;
				const flat = flattenWorkspaceTextEdits(edit);
				for (const [uri, edits] of flat) {
					const existing = acceptedByUri.get(uri);
					if (!existing) {
						acceptedByUri.set(uri, {
							primaryServer: serverName,
							edits: [...edits],
							discarded: 0,
							conflictServers: new Set(),
						});
						continue;
					}
					const existingCfg = serverConfigByName.get(existing.primaryServer);
					const existingIsPrimary = existingCfg ? isProjectAwareLspServer(existingCfg) : false;
					if (incomingPrimary && !existingIsPrimary) {
						// Promote incoming to primary; keep existing edits that don't overlap.
						const keptOld: TextEdit[] = [];
						let discardedOld = 0;
						for (const oe of existing.edits) {
							if (edits.some(ne => rangesOverlap(ne.range, oe.range))) discardedOld++;
							else keptOld.push(oe);
						}
						if (discardedOld > 0) existing.conflictServers.add(existing.primaryServer);
						existing.discarded += discardedOld;
						existing.primaryServer = serverName;
						existing.edits = [...edits, ...keptOld];
					} else {
						// Existing wins; discard incoming edits that overlap any accepted edit.
						let discardedNew = 0;
						for (const ne of edits) {
							if (existing.edits.some(ae => rangesOverlap(ae.range, ne.range))) {
								discardedNew++;
							} else {
								existing.edits.push(ne);
							}
						}
						if (discardedNew > 0) {
							existing.conflictServers.add(serverName);
							existing.discarded += discardedNew;
						}
					}
				}
			}

			// Validate every accepted bucket (overlap + snippet-format rejection)
			// before writing any file, so a snippet edit in a later URI cannot
			// leave earlier files half-applied.
			for (const bucket of acceptedByUri.values()) {
				sortAndValidateTextEdits(bucket.edits);
			}

			const referenceEdits: RenameReferenceEdit[] = [];
			for (const [uri, bucket] of acceptedByUri) {
				const filePath = uriToFile(uri);
				referenceEdits.push({ filePath, edits: bucket.edits });
				const rel = formatPathRelativeToCwd(filePath, this.session.cwd);
				summary.push(`  ${bucket.primaryServer}：已应用 ${bucket.edits.length} 处编辑到 ${rel}`);
				if (bucket.discarded > 0) {
					const others = Array.from(bucket.conflictServers).join(", ");
					summary.push(
						`    注：丢弃了 ${bucket.discarded} 处重叠编辑（来自 ${others}，保留 ${bucket.primaryServer}）`,
					);
					logger.warn(
						`lsp rename_file: discarded ${bucket.discarded} 处重叠编辑（来自 ${others} 在 ${rel}; kept ${bucket.primaryServer}`,
					);
				}
			}

			// Apply the reference edits and move as one unit: a failed move rolls
			// the reference edits back so the source, destination, and every
			// reference file are left unchanged.
			await applyEditsThenRename(referenceEdits, renameSource, renameDest);
			summary.push(`  已重命名 ${sourceLabel} → ${destLabel}`);

			for (const [serverName, serverConfig] of servers) {
				try {
					const client = await getOrCreateClient(serverConfig, this.session.cwd, undefined, signal);
					for (const { oldUri } of pairs) {
						if (client.openFiles.has(oldUri)) {
							await sendNotification(client, "textDocument/didClose", { textDocument: { uri: oldUri } }, signal);
							client.openFiles.delete(oldUri);
						}
					}
					await sendNotification(client, "workspace/didRenameFiles", lspParams, signal);
				} catch (err) {
					if (err instanceof ToolAbortError || signal?.aborted) {
						throw err;
					}
					const msg = err instanceof Error ? err.message : String(err);
					serverNotes.push(`  ${serverName}: ${msg}`);
				}
			}

			if (serverNotes.length > 0) {
				summary.push("  服务器备注：");
				summary.push(...serverNotes);
			}

			const header = `Renamed ${fileCountLabel} → ${destLabel}${importsNote ? `; ${importsNote}` : ""}`;
			return {
				content: [{ type: "text", text: `${header}\n${summary.join("\n")}` }],
				details: {
					action,
					serverName: Array.from(respondingServers).join(", "),
					success: true,
					request: params,
				},
			};
		}

		if (action === "capabilities") {
			let serverList: Array<[string, ServerConfig]>;
			if (file && file !== "*") {
				const resolved = resolveToCwd(file, this.session.cwd);
				serverList = getLspServersForFile(config, resolved);
				if (serverList.length === 0) {
					return {
						content: [{ type: "text", text: "此文件没有可用的语言服务器" }],
						details: { action, success: false, request: params },
					};
				}
			} else {
				serverList = getLspServers(config);
			}

			if (serverList.length === 0) {
				return {
					content: [{ type: "text", text: "没有配置语言服务器" }],
					details: { action, success: false, request: params },
				};
			}

			const sections: string[] = [];
			const respondingServers = new Set<string>();
			for (const [serverName, serverConfig] of serverList) {
				throwIfAborted(signal);
				try {
					const client = await getOrCreateClient(serverConfig, this.session.cwd, undefined, signal);
					respondingServers.add(serverName);
					const caps = client.serverCapabilities ?? {};
					sections.push(`${serverName}:`);
					sections.push(`  能力：${JSON.stringify(caps, null, 2).split("\n").join("\n  ")}`);
				} catch (err) {
					if (err instanceof ToolAbortError || signal?.aborted) {
						throw err;
					}
					const msg = err instanceof Error ? err.message : String(err);
					sections.push(`${serverName}：启动失败（${msg}）`);
				}
			}

			return {
				content: [{ type: "text", text: sections.join("\n") }],
				details: {
					action,
					serverName: Array.from(respondingServers).join(", "),
					success: true,
					request: params,
				},
			};
		}

		if (action === "request") {
			const method = query?.trim();
			if (!method) {
				return {
					content: [
						{
							type: "text",
							text: "错误：action=request 需要 `query` 指定 LSP 方法名（如 'rust-analyzer/expandMacro'）",
						},
					],
					details: { action, success: false, request: params },
				};
			}

			let chosenServer: [string, ServerConfig] | null = null;
			let resolvedTarget: string | null = null;
			if (file && file !== "*") {
				resolvedTarget = resolveToCwd(file, this.session.cwd);
				chosenServer = getLspServerForFile(config, resolvedTarget);
				if (!chosenServer) {
					return {
						content: [{ type: "text", text: "此文件没有可用的语言服务器" }],
						details: { action, success: false, request: params },
					};
				}
			} else {
				const all = getLspServers(config);
				if (all.length === 0) {
					return {
						content: [{ type: "text", text: "没有配置语言服务器" }],
						details: { action, success: false, request: params },
					};
				}
				chosenServer = all[0];
			}

			const [chosenName, chosenConfig] = chosenServer;
			const documentPath = resolvedTarget ? await workspaceDocumentPath(this.session.cwd, resolvedTarget) : null;
			let requestParams: unknown;
			if (params.payload !== undefined) {
				try {
					requestParams = JSON.parse(params.payload);
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					return {
						content: [{ type: "text", text: `错误：payload 中 JSON 无效：${msg}` }],
						details: { action, serverName: chosenName, success: false, request: params },
					};
				}
			} else if (documentPath) {
				const uri = fileToUri(documentPath);
				if (line !== undefined) {
					const character = await resolveSymbolColumn(documentPath, line, symbol);
					requestParams = { textDocument: { uri }, position: { line: line - 1, character } };
				} else {
					requestParams = { textDocument: { uri } };
				}
			} else {
				requestParams = {};
			}

			try {
				const client = await getOrCreateClient(chosenConfig, this.session.cwd, undefined, signal);
				if (documentPath) {
					await reconcileFileFromDisk(client, documentPath, signal);
				}
				const result = await sendRequest(client, method, requestParams, signal);
				const formatted =
					result === null || result === undefined
						? "null"
						: typeof result === "string"
							? result
							: JSON.stringify(result, null, 2);
				return {
					content: [{ type: "text", text: `${chosenName} ← ${method}:\n${formatted}` }],
					details: { action, serverName: chosenName, success: true, request: params },
				};
			} catch (err) {
				if (err instanceof ToolAbortError || signal?.aborted) {
					throw new ToolAbortError();
				}
				const msg = err instanceof Error ? err.message : String(err);
				// Echo a (truncated) preview of the params we sent so the caller can
				// tell parse / shape errors (e.g. nested args dropped, missing field)
				// apart from genuine server errors without spinning up another debug call.
				const previewRaw = JSON.stringify(requestParams ?? null);
				const preview = previewRaw.length > 400 ? `${previewRaw.slice(0, 397)}...` : previewRaw;
				return {
					content: [
						{ type: "text", text: `LSP error from ${chosenName} on ${method}: ${msg}\n  params: ${preview}` },
					],
					details: { action, serverName: chosenName, success: false, request: params },
				};
			}
		}

		// `*` means workspace scope for symbols/reload; other actions need a concrete file.
		const isWorkspace = file === "*";
		const requiresFile = !file && action !== "reload";

		if (requiresFile) {
			return {
				content: [
					{
						type: "text",
						text: "错误：需要 file 参数。支持处用 `*` 表示工作区范围。",
					},
				],
				details: { action, success: false },
			};
		}

		const resolvedFile = file && !isWorkspace ? resolveToCwd(file, this.session.cwd) : null;
		if (action === "symbols" && (isWorkspace || !resolvedFile)) {
			const normalizedQuery = query?.trim();
			if (!normalizedQuery) {
				return {
					content: [{ type: "text", text: "错误：工作区符号搜索需要 query 参数" }],
					details: { action, success: false, request: params },
				};
			}
			const servers = getLspServers(config);
			if (servers.length === 0) {
				return {
					content: [{ type: "text", text: "此操作没有可用的语言服务器" }],
					details: { action, success: false, request: params },
				};
			}
			const aggregatedSymbols: SymbolInformation[] = [];
			const respondingServers = new Set<string>();
			const serverFailures: string[] = [];
			const workspaceSymbolProvider = { capability: "workspaceSymbolProvider", method: "workspace/symbol" };
			const nonProviders: string[] = [];
			for (const [workspaceServerName, workspaceServerConfig] of servers) {
				throwIfAborted(signal);
				try {
					const workspaceClient = await getOrCreateClient(
						workspaceServerConfig,
						this.session.cwd,
						undefined,
						signal,
					);
					if (!clientServes(workspaceClient, workspaceSymbolProvider)) {
						nonProviders.push(workspaceServerName);
						continue;
					}
					// Results point into every open document, so sync those edited outside OMP first.
					await reconcileOpenFilesFromDisk(workspaceClient, signal, undefined, "close");
					const workspaceResult = (await sendRequest(
						workspaceClient,
						"workspace/symbol",
						{ query: normalizedQuery },
						signal,
					)) as SymbolInformation[] | null;
					respondingServers.add(workspaceServerName);
					if (workspaceResult && workspaceResult.length > 0) {
						aggregatedSymbols.push(...filterWorkspaceSymbols(workspaceResult, normalizedQuery));
					}
				} catch (err) {
					if (err instanceof ToolAbortError || signal?.aborted) {
						throw err;
					}
					const message = replaceTabs(err instanceof Error ? err.message : String(err));
					serverFailures.push(`  ${workspaceServerName}: ${message}`);
				}
			}
			const serverFailureSection =
				serverFailures.length > 0 ? `\nServer failures:\n${serverFailures.join("\n")}` : "";
			if (respondingServers.size === 0) {
				const reason =
					serverFailures.length === 0
						? `no configured language server implements workspace/symbol (${nonProviders.join(", ")})`
						: "所有语言服务器都失败";
				return {
					content: [
						{
							type: "text",
							text: `工作区符号搜索失败：${reason}${serverFailureSection}`,
						},
					],
					details: { action, serverName: "", success: false, request: params },
				};
			}
			const dedupedSymbols = dedupeWorkspaceSymbols(aggregatedSymbols);
			if (dedupedSymbols.length === 0) {
				return {
					content: [
						{
							type: "text",
							text: `没有匹配 "${normalizedQuery}"${serverFailureSection}`,
						},
					],
					details: {
						action,
						serverName: Array.from(respondingServers).join(", "),
						success: true,
						request: params,
					},
				};
			}
			const limitedSymbols = dedupedSymbols.slice(0, WORKSPACE_SYMBOL_LIMIT);
			const lines = limitedSymbols.map(s => formatSymbolInformation(s, this.session.cwd));
			const truncationLine =
				dedupedSymbols.length > WORKSPACE_SYMBOL_LIMIT
					? `\n[…${dedupedSymbols.length - WORKSPACE_SYMBOL_LIMIT} 个符号…]`
					: "";
			return {
				content: [
					{
						type: "text",
						text:
							"Found " +
							dedupedSymbols.length +
							' symbol(s) matching "' +
							normalizedQuery +
							'":\n' +
							lines.map(line => `  ${line}`).join("\n") +
							truncationLine +
							serverFailureSection,
					},
				],
				details: {
					action,
					serverName: Array.from(respondingServers).join(", "),
					success: true,
					request: params,
				},
			};
		}

		if (action === "reload" && (isWorkspace || !resolvedFile)) {
			// `reload *` is the user's explicit request to re-read config from
			// disk. Drop the per-cwd cache entry so `.omp/lsp.json`, root markers,
			// and plugin configs added after the first LSP call become visible —
			// otherwise `getConfig` returns the first observation for the rest of
			// the process lifetime (#3546).
			configCache.delete(this.session.cwd);
			const refreshedConfig = getConfig(this.session.cwd, sourcePolicy);
			reconcileIdleChecker();
			const servers = getLspServers(refreshedConfig);
			// Identity-aware client keys make a changed server resolve to a fresh
			// client below, but the process spawned from the superseded config
			// would stay registered and running otherwise (#8384). This also
			// clears every old client when the refreshed config removes all servers.
			const stopped = await shutdownStaleClients(
				this.session.cwd,
				servers.map(([, serverConfig]) => serverConfig),
				signal,
			);
			if (servers.length === 0) {
				return {
					content: [{ type: "text", text: "此操作没有可用的语言服务器" }],
					details: { action, success: false, request: params },
				};
			}
			const outputs: string[] = [];
			if (stopped.length > 0) {
				outputs.push(`Stopped ${stopped.length} server(s) with superseded configuration: ${stopped.join(", ")}`);
			}
			for (const [workspaceServerName, workspaceServerConfig] of servers) {
				throwIfAborted(signal);
				clearInitializationFailure(workspaceServerConfig, this.session.cwd);
				try {
					const workspaceClient = await getOrCreateClient(
						workspaceServerConfig,
						this.session.cwd,
						undefined,
						signal,
					);
					outputs.push(await reloadServer(workspaceClient, workspaceServerName, signal));
				} catch (err) {
					if (err instanceof ToolAbortError || signal?.aborted) {
						throw err;
					}
					const errorMessage = err instanceof Error ? err.message : String(err);
					outputs.push(`Failed to reload ${workspaceServerName}: ${errorMessage}`);
				}
			}
			return {
				content: [{ type: "text", text: outputs.join("\n") }],
				details: { action, serverName: servers.map(([name]) => name).join(", "), success: true, request: params },
			};
		}

		const candidates = resolvedFile ? getLspServersForFile(config, resolvedFile) : [];
		if (candidates.length === 0) {
			return {
				content: [
					{
						type: "text",
						text: resolvedFile
							? describeMissingServers(config, resolvedFile)
							: "此操作没有可用的语言服务器",
					},
				],
				details: { action, success: false },
			};
		}

		let [serverName, serverConfig] = candidates[0]!;
		// Candidates passed over for not advertising the action; reported if the one used lacks it too.
		let unsupportedNotes: string[] = [];

		if (action === "reload") clearInitializationFailure(serverConfig, this.session.cwd);

		try {
			const selected = await selectClientForAction(candidates, action, this.session.cwd, signal);
			if ("unsupported" in selected) {
				const ext = path.extname(resolvedFile!) || path.basename(resolvedFile!);
				const notes = selected.unsupported.map(note => `  ${note}`).join("\n");
				return {
					content: [
						{ type: "text", text: `No configured language server for ${ext} supports ${action}:\n${notes}` },
					],
					details: {
						action,
						serverName: candidates.map(([name]) => name).join(", "),
						success: false,
						request: params,
					},
				};
			}
			[serverName, serverConfig] = [selected.name, selected.config];
			const { client } = selected;
			unsupportedNotes = selected.skipped;
			const targetFile = resolvedFile ? await workspaceDocumentPath(client.cwd, resolvedFile) : null;
			const isRustAnalyzerServer = isRustAnalyzerClient(client) || serverName === "rust-analyzer";
			const isProjectIndexed = PROJECT_INDEXED_ACTIONS.has(action);
			const isCrossFile = isProjectIndexed || action === "code_actions";
			const needsProjectIndex = targetFile !== null && isProjectIndexed && isProjectAwareLspServer(serverConfig);
			const rustWorkspaceWait =
				needsProjectIndex && isRustAnalyzerServer && targetFile !== null && hasRustWorkspaceAncestor(targetFile);

			let reconciledFromDisk = false;
			if (targetFile) {
				reconciledFromDisk = await reconcileFileFromDisk(client, targetFile, signal);
			}
			if (rustWorkspaceWait) {
				await waitForProjectLoaded(client, signal);
			}

			// For project-aware servers, references/rename/definition without a `symbol`
			// silently falls back to the first non-whitespace column on the line, which
			// frequently points at the wrong identifier (decorator, keyword, parameter)
			// and the server returns plausible-looking but unrelated results. Require
			// `symbol` explicitly so callers cannot accidentally trigger that fallback.
			if (
				targetFile &&
				line !== undefined &&
				!symbol &&
				(action === "references" || action === "rename" || action === "definition") &&
				isProjectAwareLspServer(serverConfig)
			) {
				throw new ToolError(
					`面向项目的 ${action} 需要 symbol；请传 symbol=<name>，重名可用 symbol#N`,
				);
			}
			const uri = targetFile ? fileToUri(targetFile) : "";
			// A symbol without a line names its first (or #Nth) occurrence in the file.
			const usesPosition = action !== "symbols" && action !== "reload";
			const located =
				usesPosition && targetFile && line === undefined && symbol
					? await findSymbolInFile(targetFile, symbol)
					: undefined;
			const resolvedLine = located?.line ?? line ?? 1;
			const resolvedCharacter =
				located?.character ?? (targetFile ? await resolveSymbolColumn(targetFile, resolvedLine, symbol) : 0);
			const position = { line: resolvedLine - 1, character: resolvedCharacter };
			const symbolName = symbol ? parseSymbolSpec(symbol).symbol : undefined;

			let output: string;
			let answer: CheckoutAnswer | undefined;
			// Set on bare empty-lookup outcomes (no definition/references/…): the
			// result carries no information once consumed, so compaction may elide
			// it. Clean diagnostics runs are NOT useless — they are verification
			// evidence.
			let useless = false;

			if (needsProjectIndex && !isRustAnalyzerServer) {
				await waitForProjectLoaded(client, signal);
			}

			// Answers that span files are computed from every open document, and one
			// edited outside OMP still holds its stale overlay: references and
			// definitions then point at old lines, and a rename or code action
			// writes its edits onto them. Sync them all after the waits, right
			// before the request. An action that writes edits fails on an open file
			// it cannot read; a read-only query closes that file and goes on.
			if (isCrossFile) {
				const writesEdits = action === "rename" || (action === "code_actions" && apply === true);
				await reconcileOpenFilesFromDisk(client, signal, undefined, writesEdits ? "throw" : "close");
			}

			switch (action) {
				// =====================================================================
				// Standard LSP Operations
				// =====================================================================

				case "definition": {
					const result = (await sendRequest(
						client,
						"textDocument/definition",
						{
							textDocument: { uri },
							position,
						},
						signal,
					)) as Location | Location[] | LocationLink | LocationLink[] | null;

					const locations = normalizeLocationResult(result);

					if (locations.length === 0) {
						output = "未找到定义";
						useless = true;
					} else {
						answer = locations;
						const lines = await Promise.all(
							locations.map(location => formatLocationWithContext(location, this.session.cwd)),
						);
						output = `找到 ${locations.length} definition(s):\n${lines.join("\n")}`;
						output += await offTargetNote(locations, symbolName, serverName, this.session.cwd);
					}
					break;
				}

				case "type_definition": {
					const result = (await sendRequest(
						client,
						"textDocument/typeDefinition",
						{
							textDocument: { uri },
							position,
						},
						signal,
					)) as Location | Location[] | LocationLink | LocationLink[] | null;

					const locations = normalizeLocationResult(result);

					if (locations.length === 0) {
						output = "未找到类型定义";
						useless = true;
					} else {
						answer = locations;
						const lines = await Promise.all(
							locations.map(location => formatLocationWithContext(location, this.session.cwd)),
						);
						output = `找到 ${locations.length} type definition(s):\n${lines.join("\n")}`;
					}
					break;
				}

				case "implementation": {
					const result = (await sendRequest(
						client,
						"textDocument/implementation",
						{
							textDocument: { uri },
							position,
						},
						signal,
					)) as Location | Location[] | LocationLink | LocationLink[] | null;

					const locations = normalizeLocationResult(result);

					if (locations.length === 0) {
						output = "未找到实现";
						useless = true;
					} else {
						answer = locations;
						const lines = await Promise.all(
							locations.map(location => formatLocationWithContext(location, this.session.cwd)),
						);
						output = `找到 ${locations.length} implementation(s):\n${lines.join("\n")}`;
					}
					break;
				}
				case "references": {
					let result: Location[] | null = null;
					for (let attempt = 0; attempt <= REFERENCES_RETRY_COUNT; attempt++) {
						result = (await sendRequest(
							client,
							"textDocument/references",
							{
								textDocument: { uri },
								position,
								context: { includeDeclaration: true },
							},
							signal,
						)) as Location[] | null;

						const locations = result ?? [];
						if (!isProjectAwareLspServer(serverConfig) || attempt === REFERENCES_RETRY_COUNT) {
							break;
						}
						if (locations.length > 0 && !isOnlyQueriedDeclaration(locations, uri, position)) {
							break;
						}

						await waitForProjectLoaded(client, signal);
						throwIfAborted(signal);
						await untilAborted(signal, () => Bun.sleep(REFERENCES_RETRY_DELAY_MS));
					}

					if (!result || result.length === 0) {
						output = "未找到引用";
						const missing = symbolName
							? await missingOccurrencesNote(symbolName, client, targetFile!, [], this.session.cwd, signal)
							: undefined;
						if (missing) output += `\n${missing}`;
						else useless = true;
					} else {
						answer = result;
						const contextualReferences = result.slice(0, REFERENCE_CONTEXT_LIMIT);
						const plainReferences = result.slice(REFERENCE_CONTEXT_LIMIT);
						const contextualLines = await Promise.all(
							contextualReferences.map(location => formatLocationWithContext(location, this.session.cwd)),
						);
						const plainLines = plainReferences.map(location => `  ${formatLocation(location, this.session.cwd)}`);
						const lines = plainLines.length
							? [
									...contextualLines,
									`  ... ${plainLines.length} 处引用仅列出（无上下文）`,
									...plainLines,
								]
							: contextualLines;
						output = `找到 ${result.length} reference(s):\n${lines.join("\n")}`;
						output += await offTargetNote(result, symbolName, serverName, this.session.cwd);
						const missing = symbolName
							? await missingOccurrencesNote(symbolName, client, targetFile!, result, this.session.cwd, signal)
							: undefined;
						if (missing) output += `\n${missing}`;
					}
					break;
				}

				case "hover": {
					const result = (await sendRequest(
						client,
						"textDocument/hover",
						{
							textDocument: { uri },
							position,
						},
						signal,
					)) as Hover | null;

					if (!result?.contents) {
						output = "无悬停信息";
					} else {
						output = extractHoverText(result.contents);
					}
					break;
				}

				case "code_actions": {
					let diagnostics = client.diagnostics.get(uri)?.diagnostics ?? [];
					// A reconcile dropped the stale diagnostics and pushed a didChange (or
					// reopened a document closed for idleness); the server re-publishes (or a
					// pull answers) asynchronously, so read the map now and quick-fix
					// providers see an empty context.diagnostics.
					// Wait for diagnostics matching the reconciled document version first.
					// Non-diagnostic actions (refactors, source actions) still return if the
					// wait cannot complete, so a diagnostics failure never breaks code_actions.
					if (reconciledFromDisk) {
						try {
							const reported = await waitForDiagnostics(client, uri, {
								timeoutMs: Math.min(
									isProjectAwareLspServer(serverConfig) ? waitMs : SINGLE_DIAGNOSTICS_WAIT_TIMEOUT_MS,
									timeoutSec * 1000,
								),
								signal,
								expectedDocumentVersion: client.openFiles.get(uri)?.version,
							});
							// No fresh report: the cached one belongs to an older document version.
							diagnostics = reported ?? [];
						} catch (err) {
							if (err instanceof ToolAbortError || signal?.aborted) throw err;
							diagnostics = client.diagnostics.get(uri)?.diagnostics ?? [];
						}
					}
					const requestActions = async (only: string[] | undefined) => {
						const context: CodeActionContext = { diagnostics, only, triggerKind: 1 };
						return (await sendRequest(
							client,
							"textDocument/codeAction",
							{
								textDocument: { uri },
								range: { start: position, end: position },
								context,
							},
							signal,
						)) as (CodeAction | Command)[] | null;
					};
					// Servers like typescript-language-server return source actions (organize
					// imports, fix all) only when `context.only` asks for them, as VS Code does.
					// The unfiltered set backs both listing and apply (by title or index), so it
					// also requests `source` kinds; a kind query narrows listing to that kind.
					const result =
						!apply && query
							? ((await requestActions([query])) ?? [])
							: mergeCodeActions(
									...(await Promise.all([requestActions(undefined), requestActions(["source"])])),
								);

					if (result.length === 0) {
						output = "无可用代码操作";
						break;
					}

					if (apply === true) {
						const normalizedQuery = query?.trim() ?? "";
						const parsedIndex = /^\d+$/.test(normalizedQuery) ? Number.parseInt(normalizedQuery, 10) : null;
						// Without a query, apply the one action there is, or the server's one preferred action.
						const preferred = result.filter(actionItem => "isPreferred" in actionItem && actionItem.isPreferred);
						const selectedAction =
							normalizedQuery.length === 0
								? result.length === 1
									? result[0]
									: preferred.length === 1
										? preferred[0]
										: undefined
								: parsedIndex !== null
									? result[parsedIndex]
									: result.find(actionItem =>
											actionItem.title.toLowerCase().includes(normalizedQuery.toLowerCase()),
										);

						if (!selectedAction) {
							const actionLines = result.map((actionItem, index) => `  ${formatCodeAction(actionItem, index)}`);
							const reason =
								normalizedQuery.length === 0
									? "apply=true 需要 query（动作的标题或序号）来选择"
									: `没有匹配 "${normalizedQuery}" 的代码操作。可用操作：`;
							output = `${reason}\n${actionLines.join("\n")}`;
							break;
						}

						const appliedAction = await applyCodeAction(selectedAction, {
							resolveCodeAction: async actionItem =>
								(await sendRequest(client, "codeAction/resolve", actionItem, signal)) as CodeAction,
							applyWorkspaceEdit: edit => {
								answer = edit;
								return applyWorkspaceEditWithLsp(edit, this.session.cwd, signal);
							},
							executeCommand: async commandItem => {
								await sendRequest(
									client,
									"workspace/executeCommand",
									{
										command: commandItem.command,
										arguments: commandItem.arguments ?? [],
									},
									signal,
								);
							},
						});

						if (!appliedAction) {
							output = `操作 "${selectedAction.title}" 没有可应用的工作区编辑或命令`;
							break;
						}

						const summaryLines: string[] = [];
						if (appliedAction.edits.length > 0) {
							summaryLines.push("  工作区编辑：");
							summaryLines.push(...appliedAction.edits.map(item => `    ${item}`));
						}
						if (appliedAction.executedCommands.length > 0) {
							summaryLines.push("  已执行的命令：");
							summaryLines.push(...appliedAction.executedCommands.map(commandName => `    ${commandName}`));
						}

						output = `已应用 "${appliedAction.title}":\n${summaryLines.join("\n")}`;
						break;
					}

					answer = result;
					const actionLines = result.map((actionItem, index) => `  ${formatCodeAction(actionItem, index)}`);
					output = `${result.length} code action(s):\n${actionLines.join("\n")}`;
					break;
				}
				case "symbols": {
					if (!targetFile) {
						output = "错误：文档符号需要 file 参数";
						break;
					}
					// File-based document symbols
					const result = (await sendRequest(
						client,
						"textDocument/documentSymbol",
						{
							textDocument: { uri },
						},
						signal,
					)) as (DocumentSymbol | SymbolInformation)[] | null;

					if (!result || result.length === 0) {
						output = "找不到符号";
						useless = true;
					} else {
						const relPath = formatPathRelativeToCwd(targetFile, this.session.cwd);
						const needle = query?.trim().toLowerCase();
						let lines: string[];
						if ("selectionRange" in result[0]) {
							const symbols = result as DocumentSymbol[];
							lines = needle
								? formatMatchingDocumentSymbols(symbols, needle)
								: symbols.flatMap(s => formatDocumentSymbol(s));
						} else {
							lines = (result as SymbolInformation[])
								.filter(
									s =>
										!needle ||
										s.name.toLowerCase().includes(needle) ||
										(s.containerName ?? "").toLowerCase().includes(needle),
								)
								.map(s => {
									const line = s.location.range.start.line + 1;
									const icon = symbolKindToIcon(s.kind);
									return `${icon} ${s.name} @ line ${line}`;
								});
						}
						if (lines.length === 0) {
							output = `没有匹配 "${query?.trim()}" in ${relPath}`;
							useless = true;
						} else {
							const matching = needle ? ` matching "${query?.trim()}"` : "";
							output = `符号${matching}（${relPath}:\n${lines.join("\n")}`;
						}
					}
					break;
				}

				case "rename": {
					if (!new_name) {
						return {
							content: [{ type: "text", text: "错误：rename 需要 new_name 参数" }],
							details: { action, serverName, success: false },
						};
					}

					const result = (await sendRequest(
						client,
						"textDocument/rename",
						{
							textDocument: { uri },
							position,
							newName: new_name,
						},
						signal,
					)) as WorkspaceEdit | null;

					if (!result) {
						output = "重命名没有返回编辑";
					} else {
						answer = result;
						const shouldApply = apply !== false;
						if (shouldApply) {
							const applied = await applyWorkspaceEditWithLsp(result, this.session.cwd, signal);
							output = `Applied rename:\n${applied.map(a => `  ${a}`).join("\n")}`;
							// Whatever still names the old symbol was not renamed.
							const leftover = symbolName
								? await missingOccurrencesNote(symbolName, client, targetFile!, [], this.session.cwd, signal, {
										where: "重命名后仍存在",
									})
								: undefined;
							if (leftover) output += `\n${leftover}`;
						} else {
							const preview = formatWorkspaceEdit(result, this.session.cwd);
							output = `Rename preview:\n${preview.map(p => `  ${p}`).join("\n")}`;
						}
					}
					break;
				}

				case "reload": {
					output = await reloadServer(client, serverName, signal);
					break;
				}

				default:
					output = `未知操作：${action}`;
			}

			if (located) output = `${symbol} at line ${located.line}:\n${output}`;
			if (isCrossFile && client.activeProgressTokens.size > 0) {
				output += `\nnote: ${serverName} is still indexing; results may be incomplete`;
			}
			if (targetFile && isCrossFile) {
				const checkout = await unservedCheckout(client, targetFile);
				if (checkout && (!answer || !(await answerShowsCheckout(answer, targetFile, checkout)))) {
					output += `\nnote: ${serverName} indexes ${client.cwd} only and cannot load the checkout ${checkout}; these results may describe ${client.cwd}'s copy of the code`;
				}
			}
			return {
				content: [{ type: "text", text: output }],
				details: { serverName, action, success: true, request: params },
				...(useless ? { useless: true } : {}),
			};
		} catch (err) {
			if (err instanceof ToolError) throw err;
			rethrowAbort(err, serverName);
			// An applied code action also sends resolve/executeCommand, whose method-not-found is not the action's.
			const provider = action === "code_actions" && apply === true ? undefined : ACTION_PROVIDERS[action];
			if (provider && isMethodNotFoundError(err)) {
				const ext = path.extname(resolvedFile!) || path.basename(resolvedFile!);
				const notes = [...unsupportedNotes, `${serverName}: does not implement ${provider.method}`];
				const uniqueNotes = [...new Set(notes)].map(note => `  ${note}`).join("\n");
				return {
					content: [
						{
							type: "text",
							text: `No configured language server for ${ext} supports ${action}:\n${uniqueNotes}`,
						},
					],
					details: { serverName, action, success: false, request: params },
				};
			}
			const errorMessage = err instanceof Error ? err.message : String(err);
			return {
				content: [{ type: "text", text: `LSP 错误：${errorMessage}` }],
				details: { serverName, action, success: false, request: params },
			};
		}
	}
}
