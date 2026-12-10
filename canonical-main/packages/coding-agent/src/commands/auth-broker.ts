/**
 * `omp auth-broker` — manage the omp credential vault.
 */

import { Args, Command, Flags, renderCommandHelp } from "@oh-my-pi/pi-utils/cli";
import {
	AUTH_BROKER_ACTIONS,
	type AuthBrokerAction,
	type AuthBrokerCommandArgs,
	runAuthBrokerCommand,
} from "../cli/auth-broker-cli";
import { authBrokerHelp as commandHelp } from "../cli/command-help";
import { initTheme } from "../ui/theme/service";

export default class AuthBroker extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Sub-command",
			required: false,
			options: [...AUTH_BROKER_ACTIONS],
		}),
		// Second positional: provider id (login/logout) or filesystem path (import).
		source: Args.string({
			description: "OAuth 服务商 id（login/logout）或路径（import）",
			required: false,
		}),
	};

	static flags = {
		json: Flags.boolean({ description: "Output JSON" }),
		bind: Flags.string({ description: "`serve` 的绑定地址（host:port）", char: "b" }),
		regenerate: Flags.boolean({ description: "重新生成 bearer token" }),
		via: Flags.string({
			description: "远程登录的 SSH user@host（login --via=user@host）",
		}),
		provider: Flags.string({
			description: "为 `import` 覆盖服务商 id（例如 JSON） `type` 无法识别时）",
		}),
		"include-disabled": Flags.boolean({
			description: "导入 JSON 含 `disabled: true` 的凭据（import）",
		}),
		"from-local": Flags.boolean({
			description: "迁移来源：本地 SQLite + 环境变量（`migrate` 必需）",
		}),
		"include-env": Flags.boolean({
			description: "为尚未接入 broker 的服务商捕获环境变量 API key（migrate）",
		}),
		"include-oauth": Flags.boolean({
			description: "迁移时也上传本地 SQLite 中的 OAuth（默认跳过）",
		}),
		"dry-run": Flags.boolean({ description: "只打印操作而不执行（import / login --via / migrate）" }),
		"trust-proxy-headers": Flags.boolean({
			description: "信任反向代理转发的对端 IP 头（serve）；默认关闭。",
		}),
	};

	static examples = [
		"# 基于本地 SQLite 存储启动 broker（代理服务）\n  omp auth-broker serve",
		"# 在非默认端口上启动\n  omp auth-broker serve --bind=127.0.0.1:9000",
		"# 信任来自可信反向代理的客户端 IP 头\n  omp auth-broker serve --trust-proxy-headers",
		"# 打印 bearer 令牌\n  omp auth-broker token",
		"# 轮换 bearer 令牌\n  omp auth-broker token --regenerate",
		"# 列出支持的 OAuth 服务商\n  omp auth-broker list",
		"# 本地登录（在 broker 主机上运行）\n  omp auth-broker login anthropic",
		"# 交互式选择服务商\n  omp auth-broker login",
		"# 通过 SSH 隧道远程登录\n  omp auth-broker login anthropic --via=user@broker",
		"# 登出某个服务商（不带服务商参数时为交互式）\n  omp auth-broker logout anthropic",
		"# 导入 CLIProxyAPI 认证转储\n  omp auth-broker import ~/.cliproxy/auth",
		"# 导入单个 CLIProxyAPI JSON，并覆盖服务商映射\n  omp auth-broker import ~/.cliproxy/auth/claude-foo.json --provider anthropic",
		"# 预览从本地存储 + 环境变量迁移到已配置 broker\n  omp auth-broker migrate --from-local --include-env --dry-run",
		"# 执行迁移\n  omp auth-broker migrate --from-local --include-env",
		"# 对已配置的远程 broker 做健康检查\n  omp auth-broker status",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(AuthBroker);
		if (!args.action) {
			renderCommandHelp("omp", "auth-broker", AuthBroker);
			return;
		}
		const action = args.action as AuthBrokerAction;
		const cmd: AuthBrokerCommandArgs = {
			action,
			flags: {
				json: flags.json,
				bind: flags.bind,
				regenerate: flags.regenerate,
				via: flags.via,
				// `login`/`logout` reuse the legacy `provider` slot; `import` keeps `source` separate
				// so `provider` flag (used as an override) is unambiguous.
				provider: action === "import" ? flags.provider : (args.source ?? flags.provider),
				source: args.source,
				includeDisabled: flags["include-disabled"],
				fromLocal: flags["from-local"],
				includeEnv: flags["include-env"],
				includeOauth: flags["include-oauth"],
				dryRun: flags["dry-run"],
				trustProxyHeaders: flags["trust-proxy-headers"],
			},
		};
		initTheme();
		await runAuthBrokerCommand(cmd);
	}
}
