/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";
import { DEFAULT_SHARE_URL } from "@oh-my-pi/pi-wire";

export const cfgShareServerUrl = register({
	id: "share.serverUrl",
	type: "string",
	default: DEFAULT_SHARE_URL,
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Share Server",
		description:
			"/share 使用的查看器/上传 base（加密 blob 上传 + 查看器；链接为 <base>/<id>#<key>）",
	},
});

export const cfgShareStore = register({
	id: "share.store",
	type: "enum",
	values: ["blob", "gist"] as const,
	default: "blob",
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Share Store",
		description: "/share 上传加密会话 blob 的位置",
		options: [
			{
				value: "blob",
				label: "Encrypted Blob",
				description: "上传到分享服务器（无需 GitHub 账户；避开 gist API 速率限制）",
			},
			{
				value: "gist",
				label: "GitHub Gist",
				description: "推送到私密 gist（需要已认证的 gh），失败时回退到分享服务器",
			},
		],
	},
});

export const cfgShareRedactSecrets = register({
	id: "share.redactSecrets",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Share Secret Redaction",
		description: "上传前对 /share 快照运行密钥混淆器（使用 secrets.* 配置）",
	},
});
