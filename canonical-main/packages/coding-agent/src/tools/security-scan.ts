import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolResult, ToolTier } from "@oh-my-pi/pi-agent-core";
import securityScanDescription from "../prompts/tools/security-scan.md" with { type: "text" };
import { selectSecurityOAuthAccount } from "../security/auth";
import {
	CodexSecurityCloudClient,
	type CodexSecurityCloudConfiguration,
	type CodexSecurityCloudStats,
	pullCodexSecurityCloudResults,
} from "../security/cloud";
import { createSecurityEvidenceId, type SecurityEvidence, type SecurityValidationStatus } from "../security/contracts";
import type { SecurityOperationSnapshot } from "../security/coordinator";
import type { SecurityTargetRequest } from "../security/preflight";
import { SecurityStore } from "../security/store";
import { spawnRootSessionId } from "../task/root-session";
import type { ToolSession } from "./index";
import { cfgSecurityEnabled } from "./settings";
import { ToolError } from "./tool-errors";

const securityScanSchema = type({
	action:
		"'preflight' | 'start' | 'status' | 'cancel' | 'validate' | 'cloud_scans' | 'cloud_start' | 'cloud_status' | 'cloud_pull'",
	"plan_id?": "string",
	"operation_id?": "string",
	"target_kind?": "'repository' | 'scoped_path' | 'ref_diff' | 'working_tree'",
	"include_paths?": "string[]",
	"exclude_paths?": "string[]",
	"base_revision?": "string",
	"head_revision?": "string",
	"knowledge_base_paths?": "string[]",
	"output_root?": "string",
	"archive_existing?": "boolean",
	"credential_id?": "number.integer >= 1",
	"scan_id?": "string",
	"finding_id?": "string",
	"validation_status?": "'unvalidated' | 'validated' | 'rejected' | 'partial' | 'error'",
	"validation_summary?": "string",
	"validation_evidence?": type({ label: "string > 0", explanation: "string" }).array(),
	"cloud_configuration_id?": "string",
	"repository_id?": "string",
	"repository_url?": "string",
	"environment_id?": "string",
	"lookback_days?": "number.integer >= 1 | 'all'",
});

type SecurityScanParams = typeof securityScanSchema.infer;

export interface SecurityScanToolDetails {
	action: SecurityScanParams["action"];
	plan?: { id: string; fingerprint: string };
	operation?: SecurityOperationSnapshot;
	cancelled?: boolean;
	finding?: { id: string; validationStatus: SecurityValidationStatus };
	cloudConfigurations?: CodexSecurityCloudConfiguration[];
	cloudStats?: CodexSecurityCloudStats;
	cloudScan?: { id: string; repositoryUrl: string };
	importedScan?: { id: string; findingCount: number };
}

function targetFromParams(params: SecurityScanParams): SecurityTargetRequest {
	const { include_paths: includePaths, exclude_paths: excludePaths } = params;
	switch (params.target_kind) {
		case "scoped_path":
			if (!includePaths?.some(value => value.trim().length > 0)) {
				throw new ToolError("scoped_path 安全扫描至少需要一个 include 路径");
			}
			return { kind: "scoped_path", includePaths, excludePaths };
		case "ref_diff": {
			const { base_revision: baseRevision, head_revision: headRevision } = params;
			if (!baseRevision || !headRevision) {
				throw new ToolError("ref_diff 预检需要 base_revision 与 head_revision");
			}
			return { kind: "ref_diff", baseRevision, headRevision, includePaths, excludePaths };
		}
		default:
			return { kind: params.target_kind ?? "repository", includePaths, excludePaths };
	}
}

function requireValue(value: string | undefined, label: string): string {
	if (!value?.trim()) throw new ToolError(`此操作需要 ${label}`);
	return value.trim();
}

type ScanOutcome = [text: string, details: Omit<SecurityScanToolDetails, "action">];

export class SecurityScanTool implements AgentTool<typeof securityScanSchema, SecurityScanToolDetails> {
	readonly name = "security_scan";
	readonly approval: ToolTier = "exec";
	readonly label = "Security Scan";
	readonly loadMode = "discoverable";
	readonly summary = "运行 OMP 原生扫描及显式的 Codex Security 云操作";
	readonly description = securityScanDescription.trim();
	readonly parameters = securityScanSchema;
	readonly strict = true;

	constructor(readonly session: ToolSession) {}

	async execute(
		_toolCallId: string,
		params: SecurityScanParams,
		signal?: AbortSignal,
	): Promise<AgentToolResult<SecurityScanToolDetails>> {
		if (!cfgSecurityEnabled.get(this.session.settings)) {
			throw new ToolError("安全功能已禁用。启用 security.enabled 后再用 security_scan。");
		}
		const [text, details] = await this.#run(params, signal);
		return { content: [{ type: "text", text }], details: { action: params.action, ...details } };
	}

	async #coordinator() {
		const { modelRegistry, authStorage } = this.session;
		if (!modelRegistry || !authStorage) {
			throw new ToolError("安全扫描需要会话模型与认证注册表");
		}
		// Only local operation actions need the coordinator and its scan runtime.
		const { getSecurityCoordinator } = await import("../security/coordinator");
		return getSecurityCoordinator({
			cwd: this.session.cwd,
			settings: this.session.settings,
			authStorage,
			modelRegistry,
			activeModel: this.session.getActiveModel?.(),
			sessionId: this.session.getSessionId?.() ?? undefined,
			rootSessionId: spawnRootSessionId(this.session),
			agentId: this.session.getAgentId?.() ?? undefined,
			asyncJobManager: this.session.asyncJobManager,
		});
	}

	#cloudClient(credentialId?: number): CodexSecurityCloudClient {
		const { authStorage } = this.session;
		if (!authStorage) throw new ToolError("Codex Security 云需要认证注册表");
		const sessionId = this.session.getSessionId?.() ?? undefined;
		const account = selectSecurityOAuthAccount(authStorage, "openai-codex", credentialId, sessionId);
		return new CodexSecurityCloudClient({ authStorage, account });
	}

	async #run(params: SecurityScanParams, signal?: AbortSignal): Promise<ScanOutcome> {
		switch (params.action) {
			case "preflight": {
				const model = this.session.getActiveModel?.();
				const coordinator = await this.#coordinator();
				const plan = await coordinator.preflight({
					target: targetFromParams(params),
					knowledgeBasePaths: params.knowledge_base_paths,
					outputRoot: params.output_root,
					archiveExisting: params.archive_existing,
					credentialId: params.credential_id,
					model,
					signal,
				});
				return [
					`Security plan ${plan.id} is ready. Fingerprint: ${plan.fingerprint}. Start it with action=start and plan_id=${plan.id}.`,
					{ plan: { id: plan.id, fingerprint: plan.fingerprint } },
				];
			}
			case "start": {
				const coordinator = await this.#coordinator();
				const operation = await coordinator.start({ planId: requireValue(params.plan_id, "plan_id") });
				return [`安全扫描 ${operation.scanId} 已作为 ${operation.operationId} 启动。`, { operation }];
			}
			case "status": {
				const operationId = requireValue(params.operation_id, "operation_id");
				const operation = await (await this.#coordinator()).status(operationId);
				if (!operation) throw new ToolError(`未知的安全操作：${operationId}`);
				return [
					`安全扫描 ${operation.scanId}: ${operation.phase}; ${operation.findingCount} 个发现。`,
					{ operation },
				];
			}
			case "cancel": {
				const operationId = requireValue(params.operation_id, "operation_id");
				const coordinator = await this.#coordinator();
				const cancelled = await coordinator.cancel(operationId);
				return [
					cancelled ? `已请求取消 ${operationId}。` : `没有正在运行的操作 ${operationId}。`,
					{ cancelled, operation: (await coordinator.status(operationId)) ?? undefined },
				];
			}
			case "cloud_scans": {
				const configurations = await this.#cloudClient(params.credential_id).listAllConfigurations(signal);
				const lines = configurations.map(
					item =>
						`${item.id} ${item.currentStep ?? "unknown"} repo=${item.repositoryId} environment=${item.environmentId} ${item.repositoryUrl}`,
				);
				return [
					lines.length === 0 ? "没有可用的 Codex Security 云扫描配置。" : lines.join("\n"),
					{ cloudConfigurations: configurations },
				];
			}
			case "cloud_start": {
				const { id, repositoryUrl } = await this.#cloudClient(params.credential_id).startScan({
					repositoryId: requireValue(params.repository_id, "repository_id"),
					repositoryUrl: requireValue(params.repository_url, "repository_url"),
					environmentId: requireValue(params.environment_id, "environment_id"),
					lookbackDays: params.lookback_days,
					signal,
				});
				return [
					`Codex Security 云扫描 ${id} 已为 ${repositoryUrl} 启动。这会消耗云扫描额度。`,
					{ cloudScan: { id, repositoryUrl } },
				];
			}
			case "cloud_status": {
				const stats = await this.#cloudClient(params.credential_id).getStats(
					requireValue(params.cloud_configuration_id, "cloud_configuration_id"),
					signal,
				);
				return [
					`Codex Security 云扫描 ${stats.configurationId}: ${stats.currentStep ?? "unknown"}; ${stats.finishedCommits} 个提交已完成，${stats.pendingCommits} 个待处理。`,
					{ cloudStats: stats },
				];
			}
			case "cloud_pull": {
				const store = await SecurityStore.openForCwd(this.session.cwd, { signal });
				const { scan, findings } = await pullCodexSecurityCloudResults({
					client: this.#cloudClient(params.credential_id),
					configurationId: requireValue(params.cloud_configuration_id, "cloud_configuration_id"),
					store,
					signal,
				});
				return [
					`已将 ${findings.length} 条 Codex Security 云发现导入为安全扫描 ${scan.id}。`,
					{ importedScan: { id: scan.id, findingCount: findings.length } },
				];
			}
			case "validate": {
				const scanId = requireValue(params.scan_id, "scan_id");
				const findingId = requireValue(params.finding_id, "finding_id");
				const status = params.validation_status;
				if (!status) throw new ToolError("此操作需要 validation_status");
				const summary = requireValue(params.validation_summary, "validation_summary");
				const store = await SecurityStore.openForCwd(this.session.cwd, { signal });
				const finding = await store.getFinding(scanId, findingId);
				if (!finding) throw new ToolError(`未知的安全发现：${findingId}`);
				const evidenceBase = finding.evidence.length;
				const evidence = (params.validation_evidence ?? []).map(({ label, explanation }, i): SecurityEvidence => ({
					id: createSecurityEvidenceId(finding.fingerprint, `validation:${label}`, evidenceBase + i),
					kind: "validation",
					label,
					explanation,
				}));
				const evidenceIds = evidence.map(item => item.id);
				const validation = { status, summary, evidenceIds, validatedAt: new Date().toISOString() };
				const updated = await store.updateValidation(scanId, findingId, validation, evidence);
				return [
					`发现 ${updated.id} 的校验状态现在是 ${updated.validation.status}。`,
					{ finding: { id: updated.id, validationStatus: updated.validation.status } },
				];
			}
		}
	}
}
