import { coreWeaveProjectHeaders } from "@oh-my-pi/pi-catalog/wire/coreweave";
import { $env } from "@oh-my-pi/pi-utils";
import * as AIError from "../../error";

const PROJECT_PERSIST_INSTRUCTIONS =
	"把 export COREWEAVE_PROJECT=<team>/<project> 加到你的 shell 启动文件（如 ~/.zshrc、~/.bashrc 或 shell 的 profile/rc 文件）";

export function requireCoreWeaveProjectHeaders(): Record<string, string> {
	const headers = coreWeaveProjectHeaders($env);
	if (!headers) {
		throw new AIError.ConfigurationError(
			`CoreWeave Serverless Inference 需要 OpenAI-Project。运行 /login coreweave 前设置 COREWEAVE_PROJECT=<team>/<project>。要持久化，${PROJECT_PERSIST_INSTRUCTIONS}。`,
		);
	}
	return headers;
}
