/**
 * `omp auth-gateway` — run a forward proxy that injects auth from the broker.
 */

import { Args, Command, Flags, renderCommandHelp } from "@oh-my-pi/pi-utils/cli";
import {
	AUTH_GATEWAY_ACTIONS,
	type AuthGatewayAction,
	type AuthGatewayCommandArgs,
	runAuthGatewayCommand,
} from "../cli/auth-gateway-cli";
import { authGatewayHelp as commandHelp } from "../cli/command-help";
import { initTheme } from "../ui/theme/service";

export default class AuthGateway extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Sub-command",
			required: false,
			options: [...AUTH_GATEWAY_ACTIONS],
		}),
	};

	static flags = {
		json: Flags.boolean({ description: "输出 JSON（token/status/check）" }),
		bind: Flags.string({ description: "`serve` 的绑定地址（host:port）", char: "b" }),
		regenerate: Flags.boolean({ description: "重新生成网关 bearer token（token）" }),
		"no-auth": Flags.boolean({
			description:
				"禁用入站 bearer-token 认证（serve）。绑定到回环地址时有用——任何调用方都被允许。",
		}),
		"trust-proxy-headers": Flags.boolean({
			description: "信任反向代理转发的对端 IP 头（serve）；默认关闭。",
		}),
		clients: Flags.string({
			description:
				"受限客户端 token 的 JSON 文件（serve），各 token 限定自己的模型与 broker 账户；服务期间会重读",
		}),
		strict: Flags.boolean({
			description:
				"`check` 时额外用每个凭据探测其服务商的 chat-completion 端点。较慢；每凭据消耗极少配额。",
		}),
	};

	static examples = [
		"# 以已配置的 broker 启动网关\n  omp auth-gateway serve",
		'# 用你自己的凭据在 stdin/stdout 上以 JSON 行提供同样的路由\n  echo \'{"id":1,"path":"/v1/chat/completions","body":{"model":"@smol","messages":[{"role":"user","content":"hi"}]}}\' | omp auth-gateway stdio',
		"# 在非默认端口启动\n  omp auth-gateway serve --bind=127.0.0.1:4000",
		'# 通过正在运行的 serve 网关调用已配置的角色（`modelRoles.smol`）\n  curl http://127.0.0.1:4000/v1/chat/completions -H \'Content-Type: application/json\' -d \'{"model":"@smol","messages":[{"role":"user","content":"hi"}]}\'',
		"# 信任来自可信反向代理的客户端 IP 头\n  omp auth-gateway serve --trust-proxy-headers",
		"# 打印网关 bearer 令牌（首次运行会创建）\n  omp auth-gateway token",
		"# 轮换网关 bearer 令牌\n  omp auth-gateway token --regenerate",
		"# 在回环地址上无 bearer 运行（本机任何人可调用）\n  omp auth-gateway serve --no-auth",
		"# 也可以接纳记录在文件中的限定范围客户端 token\n  omp auth-gateway serve --clients=/etc/omp/gateway-clients.json",
		"# 显示本地网关 + broker 配置状态\n  omp auth-gateway status",
		"# 探测各 broker 凭据以定位产生 401 的凭据\n  omp auth-gateway check",
		"# 同上，面向脚本的机器可读输出\n  omp auth-gateway check --json",
		"# 严格检查——还会用真实 chat-completion ping 验证每个凭据\n  omp auth-gateway check --strict",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(AuthGateway);
		if (!args.action) {
			renderCommandHelp("omp", "auth-gateway", AuthGateway);
			return;
		}
		const cmd: AuthGatewayCommandArgs = {
			action: args.action as AuthGatewayAction,
			flags: {
				json: flags.json,
				bind: flags.bind,
				regenerate: flags.regenerate,
				noAuth: flags["no-auth"],
				trustProxyHeaders: flags["trust-proxy-headers"],
				strict: flags.strict,
				clients: flags.clients,
			},
		};
		initTheme();
		await runAuthGatewayCommand(cmd);
	}
}
