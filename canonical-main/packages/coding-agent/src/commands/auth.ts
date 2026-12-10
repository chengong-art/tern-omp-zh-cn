/**
 * Copy stored provider credentials between machines.
 *
 * `omp auth export` prints every active credential in the local credential
 * store (`agent.db`) as JSON — API keys and OAuth logins, refresh tokens
 * included. `omp auth import <file>` merges such a file into the local store:
 * an imported OAuth login replaces the stored login of the same provider
 * account, an imported API key replaces the provider's stored API key, and
 * everything else is kept. `omp auth key` prints the master key that encrypts
 * `agent.db`; `omp auth key <key|->` installs one and re-encrypts under it.
 */
import {
	type AuthCredential,
	type AuthCredentialStore,
	CredentialRekeyError,
	isSameOAuthAccount,
	matchesReplacementCredential,
	type OAuthCredential,
	REMOTE_REFRESH_SENTINEL,
	resolveCredentialIdentityKey,
	SqliteAuthCredentialStore,
} from "@oh-my-pi/pi-ai";
import { openLocalAuthCredentialStore } from "@oh-my-pi/pi-ai/auth-broker";
import { readCredentialMasterKey } from "@oh-my-pi/pi-ai/auth/credential-cipher";
import { getAgentDbPath, isEnoent, isRecord } from "@oh-my-pi/pi-utils";
import chalk from "@oh-my-pi/pi-utils/chalk";
import { Args, CliUsageError, Command } from "@oh-my-pi/pi-utils/cli";
import { authHelp as commandHelp } from "../cli/command-help";
import { resolveAuthBrokerConfig } from "../session/auth-broker-config";

/** Format version of the `omp auth export` document. */
export const AUTH_EXPORT_VERSION = 1;

/** One stored credential in an `omp auth export` document. */
export interface AuthExportEntry {
	/** Provider id the credential authenticates (e.g. `anthropic`). */
	provider: string;
	/** The credential exactly as stored, OAuth refresh token included. */
	credential: AuthCredential;
}

/** The document `omp auth export` prints and `omp auth import` reads. */
export interface AuthExport {
	version: typeof AUTH_EXPORT_VERSION;
	credentials: AuthExportEntry[];
}

/** Result of {@link importAuthCredentials}. */
export interface AuthImportSummary {
	/** Number of credentials written. */
	imported: number;
	/** Providers that received credentials, in first-seen order. */
	providers: string[];
}

/** A malformed or unsupported credential export. */
export class AuthTransferError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "AuthTransferError";
	}
}

/** Every active credential in `store`, in storage order. */
export function exportAuthCredentials(store: Pick<AuthCredentialStore, "listAuthCredentials">): AuthExport {
	return {
		version: AUTH_EXPORT_VERSION,
		credentials: store.listAuthCredentials().map(row => ({ provider: row.provider, credential: row.credential })),
	};
}

function parseCredential(value: unknown, where: string): AuthCredential {
	if (!isRecord(value)) throw new AuthTransferError(`${where}：凭据不是对象。`);
	if (value.type === "api_key") {
		if (typeof value.key !== "string" || value.key.length === 0) {
			throw new AuthTransferError(`${where}：API key 凭据没有 key。`);
		}
		return value.source === "login"
			? { type: "api_key", key: value.key, source: "login" }
			: { type: "api_key", key: value.key };
	}
	if (value.type === "oauth") {
		if (typeof value.access !== "string" || typeof value.refresh !== "string" || typeof value.expires !== "number") {
			throw new AuthTransferError(
				`${where}：OAuth 凭据需要字符串 access/refresh token 和数值 expires。`,
			);
		}
		if (value.refresh === REMOTE_REFRESH_SENTINEL) {
			throw new AuthTransferError(
				`${where}：OAuth 凭据没有 refresh token（它来自 auth-broker 快照）。`,
			);
		}
		// Required fields are checked above; the optional identity fields are
		// carried as stored so the target store derives the same account identity.
		return value as OAuthCredential;
	}
	throw new AuthTransferError(`${where}：未知凭据类型 ${JSON.stringify(value.type)}。`);
}

/**
 * Parse and validate an `omp auth export` document. Throws
 * {@link AuthTransferError} naming the first offending entry.
 */
export function parseAuthExport(text: string, source = "credential file"): AuthExport {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new AuthTransferError(`${source} 不是有效 JSON。`);
	}
	if (!isRecord(value)) throw new AuthTransferError(`${source} 不是 \`omp auth export\` 文档。`);
	if (value.version !== AUTH_EXPORT_VERSION) {
		throw new AuthTransferError(
			`${source} 的导出版本为 ${JSON.stringify(value.version)}；此 omp 读取版本 ${AUTH_EXPORT_VERSION}。`,
		);
	}
	if (!Array.isArray(value.credentials)) throw new AuthTransferError(`${source} 没有 credentials 数组。`);
	const credentials = value.credentials.map((entry: unknown, index): AuthExportEntry => {
		const where = `${source}: credentials[${index}]`;
		if (!isRecord(entry) || typeof entry.provider !== "string" || entry.provider.length === 0) {
			throw new AuthTransferError(`${where} 没有 provider。`);
		}
		return {
			provider: entry.provider,
			credential: parseCredential(entry.credential, `${where} (${entry.provider})`),
		};
	});
	return { version: AUTH_EXPORT_VERSION, credentials };
}

/**
 * Whether importing `incoming` for `provider` replaces the stored `existing`
 * credential: an API key replaces the provider's API key; an OAuth login
 * replaces the stored login of the same account.
 */
function replacesCredential(provider: string, existing: AuthCredential, incoming: AuthCredential): boolean {
	if (incoming.type === "api_key") return existing.type === "api_key";
	if (existing.type !== "oauth") return false;
	return (
		matchesReplacementCredential(provider, existing, resolveCredentialIdentityKey(provider, existing), incoming) ||
		isSameOAuthAccount(existing, incoming)
	);
}

/**
 * Merge `data` into `store`, one provider at a time: stored credentials that
 * an imported one replaces (same provider and account) are swapped for it,
 * all others are kept. Each provider is written in one store transaction.
 */
export async function importAuthCredentials(
	store: Pick<AuthCredentialStore, "listAuthCredentials" | "replaceAuthCredentials">,
	data: AuthExport,
): Promise<AuthImportSummary> {
	const byProvider = new Map<string, AuthCredential[]>();
	for (const { provider, credential } of data.credentials) {
		const list = byProvider.get(provider);
		if (list) list.push(credential);
		else byProvider.set(provider, [credential]);
	}
	for (const [provider, incoming] of byProvider) {
		let merged = store.listAuthCredentials(provider).map(row => row.credential);
		for (const credential of incoming) {
			merged = merged.filter(existing => !replacesCredential(provider, existing, credential));
			merged.push(credential);
		}
		await store.replaceAuthCredentials(provider, merged);
	}
	return { imported: data.credentials.length, providers: [...byProvider.keys()] };
}

/**
 * `omp auth key`: print the credential master key from the OS vault, or, given
 * a key (or `-` to read it from stdin), make it this machine's key and re-seal
 * every encrypted credential in agent.db under it.
 */
async function runKey(value: string | undefined): Promise<void> {
	try {
		if (value === undefined) {
			const key = await readCredentialMasterKey();
			if (key === null) {
				process.stderr.write(`${chalk.red("error: 本机的凭据保险库中没有主密钥。")}\n`);
				process.exitCode = 1;
				return;
			}
			process.stderr.write(
				`${chalk.yellow("warning: 此密钥可解密 agent.db 中每一项已加密的凭据。")}\n`,
			);
			process.stdout.write(`${key}\n`);
			return;
		}
		const text = (value === "-" ? await Bun.stdin.text() : value).trim();
		const key = Buffer.from(text, "base64");
		if (key.length !== 32 || key.toString("base64") !== text) {
			throw new Error("主密钥为 32 字节，以 base64 编码，与 `omp auth key` 打印的形式一致");
		}
		const store = await SqliteAuthCredentialStore.open(getAgentDbPath());
		try {
			const resealed = await store.rekey(key);
			process.stderr.write(`已保存主密钥；重新加密了 ${resealed} 项凭据。
`);
		} finally {
			store.close();
		}
	} catch (error) {
		if (error instanceof CredentialRekeyError) {
			process.stderr.write(
				`${chalk.red(`error：${error.message}。请用下方的旧密钥运行 \`omp auth key -\` 来恢复它。`)}\n`,
			);
			process.stdout.write(`${error.previousMasterKey}\n`);
			process.exitCode = 1;
			return;
		}
		process.stderr.write(`${chalk.red(`error: ${error instanceof Error ? error.message : String(error)}`)}\n`);
		process.exitCode = 1;
	}
}

export default class Auth extends Command {
	static description = commandHelp.description;

	static args = {
		action: Args.string({
			description: "export、import 或 key",
			required: true,
			options: ["export", "import", "key"],
		}),
		file: Args.string({
			description:
				"由 `omp auth export` 写入的文件，或 - 表示 stdin（import）；新的主密钥，或 - 表示 stdin（key）",
			required: false,
		}),
	};

	static examples = [
		"# 把每一项已存储的凭据写入文件（请妥善保密）\n  omp auth export > credentials.json",
		"# 将它们合并进本机的凭据存储\n  omp auth import credentials.json",
		"# 通过 SSH 把凭据复制到另一台机器\n  omp auth export | ssh host omp auth import -",
		"# 打印加密本机 agent.db 的主密钥（请妥善保密）\n  omp auth key",
		"# 把同一主密钥交给另一台机器，并重新加密其已存储的凭据\n  omp auth key | ssh host omp auth key -",
	];

	async run(): Promise<void> {
		const { args, argv } = await this.parse(Auth);
		const action = args.action;
		if (action === "export" && argv.length > 1) {
			throw new CliUsageError(`意外参数 "${argv[1]}"。用法：omp auth export`);
		}
		if (action === "import" && !args.file) {
			throw new CliUsageError("缺少凭据文件。用法：omp auth import <file|->");
		}
		if (action === "import" && argv.length > 2) {
			throw new CliUsageError(`意外参数 "${argv[2]}"。用法：omp auth import <file|->`);
		}
		if (action === "key" && argv.length > 2) {
			throw new CliUsageError(`意外参数 "${argv[2]}". Usage: omp auth key [<key>|-]`);
		}
		// The master key protects this machine's agent.db, broker or not.
		if (action === "key") {
			await runKey(args.file);
			return;
		}

		const broker = await resolveAuthBrokerConfig();
		if (broker) {
			process.stderr.write(
				`${chalk.red(`error：omp 使用位于 ${broker.url} 的 auth broker；凭据在那里，不在本机的 agent.db。`)}\n` +
					"请在 broker 主机上运行，或先禁用 broker（`omp config reset auth.broker.url`）。\n",
			);
			process.exitCode = 1;
			return;
		}

		if (action === "export") {
			const store = await SqliteAuthCredentialStore.open(getAgentDbPath());
			let data: AuthExport;
			try {
				data = exportAuthCredentials(store);
			} finally {
				store.close();
			}
			const oauthCount = data.credentials.filter(entry => entry.credential.type === "oauth").length;
			if (oauthCount > 0) {
				process.stderr.write(
					`${chalk.yellow(`警告：此输出包含活动密钥，包括 ${oauthCount} 个 OAuth refresh token。会在使用时轮换 refresh token 的服务商只接受最新的一个：导入机器一旦刷新，本机可能会退出这些账户的登录。`)}\n`,
				);
			}
			process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
			return;
		}

		const file = args.file ?? "";
		let text: string;
		try {
			text = file === "-" ? await Bun.stdin.text() : await Bun.file(file).text();
		} catch (error) {
			if (!isEnoent(error)) throw error;
			process.stderr.write(`${chalk.red(`error：找不到凭据文件：${file}`)}\n`);
			process.exitCode = 1;
			return;
		}
		let data: AuthExport;
		try {
			data = parseAuthExport(text, file === "-" ? "stdin" : file);
		} catch (error) {
			if (!(error instanceof AuthTransferError)) throw error;
			process.stderr.write(`${chalk.red(`error: ${error.message}`)}\n`);
			process.exitCode = 1;
			return;
		}
		const store = await openLocalAuthCredentialStore();
		try {
			const summary = await importAuthCredentials(store, data);
			process.stderr.write(
				summary.imported === 0
					? "没有可导入的凭据。\n"
					: `Imported ${summary.imported} credential(s) for ${summary.providers.join(", ")}.\n`,
			);
		} finally {
			store.close();
		}
	}
}
