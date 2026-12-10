/** Operational classification of a built-in blob destination. */
export type BlobDestinationStatus = "available" | "requires-account" | "incompatible" | "defunct";

/** Supported value shapes for destination configuration fields. */
export type BlobDestinationFieldType = "string" | "boolean" | "number" | "select";

/** A non-secret configuration field accepted by a destination. */
export interface BlobDestinationOptionDescriptor {
	/** Stable key stored below `images.urls.options`. */
	readonly key: string;
	/** Human-readable field label. */
	readonly label: string;
	/** Shape of the stored value. */
	readonly type: BlobDestinationFieldType;
	/** Whether configuration must provide the field. */
	readonly required?: boolean;
	/** Suggested value when the field is omitted. */
	readonly default?: string | number | boolean;
	/** Allowed values for a select field. */
	readonly choices?: readonly string[];
}

/** A secret or account identifier accepted by a destination. */
export interface BlobDestinationCredentialDescriptor {
	/** Stable key stored below `images.urls.credentials`. */
	readonly key: string;
	/** Human-readable field label. */
	readonly label: string;
	/** Whether the destination cannot operate without the credential. */
	readonly required?: boolean;
	/** Whether the value must be hidden in user interfaces and logs. */
	readonly secret: boolean;
}

/** Static capability and configuration metadata for a built-in destination. */
export interface BlobDestinationMetadata<Id extends string = string> {
	/** Stable registry identifier. */
	readonly id: Id;
	/** Human-readable destination name. */
	readonly label: string;
	/** Broad implementation family used for diagnostics and dispatch. */
	readonly family: string;
	/** Current operational classification. */
	readonly status: BlobDestinationStatus;
	/** Whether a publication URL serves image bytes rather than a viewer page. */
	readonly directImage: boolean;
	/** Explanation for an unavailable or constrained destination. */
	readonly reason?: string;
	/** Non-secret destination settings. */
	readonly options: readonly BlobDestinationOptionDescriptor[];
	/** Account identifiers and secrets required by the destination. */
	readonly credentials: readonly BlobDestinationCredentialDescriptor[];
}

const noFields = [] as const;

/** Access key credentials every S3-compatible destination takes. */
const s3Credentials: readonly BlobDestinationCredentialDescriptor[] = [
	{ key: "accessKeyId", label: "Access key ID（访问密钥 ID）", required: true, secret: false },
	{ key: "secretAccessKey", label: "Secret access key（私有访问密钥）", required: true, secret: true },
	{ key: "sessionToken", label: "Session token（会话令牌）", secret: true },
];

/** Object placement and publication options shared by the S3-compatible stores; `pathStyle` is its default. */
function s3ObjectOptions(pathStyle: boolean): BlobDestinationOptionDescriptor[] {
	return [
		{ key: "keyPrefix", label: "对象键前缀", type: "string" },
		{ key: "prefix", label: "对象前缀", type: "string" },
		{ key: "path", label: "对象路径", type: "string" },
		{ key: "pathStyle", label: "路径式请求", type: "boolean", default: pathStyle },
		{ key: "publicBaseUrl", label: "公开基础 URL", type: "string" },
		{ key: "cacheControl", label: "Cache-Control", type: "string" },
	];
}

/** Complete static registry of built-in blob publication destinations. */
export const BUILTIN_BLOB_DESTINATIONS = {
	imgur: {
		id: "imgur",
		label: "Imgur",
		family: "image-host",
		status: "requires-account",
		directImage: true,
		reason: "上传需要 Imgur access token 或 client ID。",
		options: [{ key: "album", label: "Album", type: "string" }],
		credentials: [
			{ key: "clientId", label: "Client ID（客户端 ID）", secret: true },
			{ key: "accessToken", label: "Access token（访问令牌）", secret: true },
		],
	},
	imageshack: {
		id: "imageshack",
		label: "ImageShack",
		family: "image-host",
		status: "requires-account",
		directImage: true,
		reason: "该 API 需要付费订阅。",
		options: [{ key: "public", label: "公开图片", type: "boolean", default: false }],
		credentials: [
			{ key: "apiKey", label: "API 密钥", required: true, secret: true },
			{ key: "authToken", label: "认证 token", required: true, secret: true },
		],
	},
	flickr: {
		id: "flickr",
		label: "Flickr",
		family: "image-host",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "title", label: "Title", type: "string" },
			{ key: "description", label: "Description", type: "string" },
			{ key: "tags", label: "Tags", type: "string" },
			{ key: "isPublic", label: "公开可见", type: "string" },
			{ key: "isFriend", label: "好友可见", type: "string" },
			{ key: "isFamily", label: "家人可见", type: "string" },
			{ key: "safetyLevel", label: "安全级别", type: "string" },
			{ key: "contentType", label: "内容类型", type: "string" },
			{ key: "hidden", label: "搜索中隐藏", type: "string" },
		],
		credentials: [
			{ key: "apiKey", label: "API 密钥", required: true, secret: false },
			{ key: "apiSecret", label: "API 机密密钥", required: true, secret: true },
			{ key: "oauthToken", label: "OAuth 令牌", required: true, secret: true },
			{ key: "oauthTokenSecret", label: "OAuth 令牌密钥", required: true, secret: true },
		],
	},
	photobucket: {
		id: "photobucket",
		label: "Photobucket",
		family: "image-host",
		status: "defunct",
		directImage: false,
		reason: "旧版上传 API 已停用，第三方嵌入需付费。",
		options: noFields,
		credentials: noFields,
	},
	chevereto: {
		id: "chevereto",
		label: "Chevereto",
		family: "self-hosted",
		status: "requires-account",
		directImage: true,
		options: [{ key: "endpoint", label: "API 端点", type: "string", required: true }],
		credentials: [{ key: "apiKey", label: "API 密钥", required: true, secret: true }],
	},
	vgyme: {
		id: "vgyme",
		label: "vgy.me",
		family: "image-host",
		status: "available",
		directImage: true,
		options: noFields,
		credentials: [{ key: "userKey", label: "用户密钥", secret: true }],
	},
	"custom-image-uploader": {
		id: "custom-image-uploader",
		label: "ShareX 自定义图片上传器",
		family: "sharex-custom",
		status: "incompatible",
		directImage: false,
		reason: "内置注册表有意不支持任意 .sxcu 定义。",
		options: noFields,
		credentials: noFields,
	},
	"file-uploader": {
		id: "file-uploader",
		label: "ShareX 委托文件上传器",
		family: "sharex-routing",
		status: "incompatible",
		directImage: false,
		reason: "该 ShareX 路由哨兵不是发布服务。",
		options: noFields,
		credentials: noFields,
	},
	dropbox: {
		id: "dropbox",
		label: "Dropbox",
		family: "cloud-files",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "uploadPath", label: "上传路径", type: "string", default: "ShareX/%y/%mo" },
			{ key: "createShareableLink", label: "创建可分享链接", type: "boolean", default: true },
			{ key: "directLink", label: "使用直链", type: "boolean", default: true },
		],
		credentials: [{ key: "oauthToken", label: "OAuth 令牌", required: true, secret: true }],
	},
	ftp: {
		id: "ftp",
		label: "FTP / FTPS / SFTP",
		family: "file-transfer",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "protocol", label: "Protocol", type: "select", default: "sftp", choices: ["ftp", "ftps", "sftp"] },
			{ key: "host", label: "Host", type: "string", required: true },
			{ key: "port", label: "Port", type: "number", default: 22 },
			{ key: "path", label: "远程路径", type: "string" },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string", required: true },
			{ key: "commandBinary", label: "FTP 命令二进制", type: "string" },
		],
		credentials: [
			{ key: "username", label: "Username", required: true, secret: false },
			{ key: "password", label: "Password", secret: true },
			{ key: "privateKey", label: "私钥路径", secret: true },
		],
	},
	onedrive: {
		id: "onedrive",
		label: "OneDrive",
		family: "cloud-files",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "folderId", label: "文件夹 ID", type: "string" },
			{ key: "directLink", label: "使用嵌入链接", type: "boolean", default: true },
		],
		credentials: [{ key: "oauthToken", label: "OAuth 令牌", required: true, secret: true }],
	},
	"google-drive": {
		id: "google-drive",
		label: "Google Drive",
		family: "cloud-files",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "folderId", label: "文件夹 ID", type: "string" },
			{ key: "public", label: "设为公开", type: "boolean", default: true },
		],
		credentials: [{ key: "oauthToken", label: "OAuth 令牌", required: true, secret: true }],
	},
	puush: {
		id: "puush",
		label: "兼容 puush 的端点",
		family: "legacy-host",
		status: "requires-account",
		directImage: true,
		reason: "公共服务已失效；需要替代端点。",
		options: [{ key: "endpoint", label: "替代端点", type: "string", required: true }],
		credentials: [{ key: "apiKey", label: "API 密钥", required: true, secret: true }],
	},
	box: {
		id: "box",
		label: "Box",
		family: "cloud-files",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "folderId", label: "文件夹 ID", type: "string", default: "0" },
			{ key: "directLink", label: "使用直链", type: "boolean", default: true },
			{
				key: "shareAccess",
				label: "共享访问",
				type: "select",
				default: "open",
				choices: ["open", "company", "collaborators"],
			},
		],
		credentials: [{ key: "oauthToken", label: "OAuth 令牌", required: true, secret: true }],
	},
	"amazon-s3": {
		id: "amazon-s3",
		label: "Amazon S3",
		family: "s3",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string" },
			{ key: "region", label: "Region", type: "string", default: "us-east-1" },
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			{ key: "keyPrefix", label: "对象键前缀", type: "string" },
			{ key: "prefix", label: "对象前缀", type: "string" },
			{ key: "path", label: "对象路径", type: "string" },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string" },
			{ key: "pathStyle", label: "路径式请求", type: "boolean", default: false },
			{ key: "cacheControl", label: "Cache-Control", type: "string" },
		],
		credentials: s3Credentials,
	},
	"google-cloud-storage": {
		id: "google-cloud-storage",
		label: "Google Cloud Storage",
		family: "object-storage",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			{ key: "keyPrefix", label: "对象键前缀", type: "string" },
			{ key: "prefix", label: "对象前缀", type: "string" },
			{ key: "path", label: "对象路径", type: "string" },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string" },
			{ key: "cacheControl", label: "Cache-Control", type: "string" },
		],
		credentials: [{ key: "oauthToken", label: "OAuth 令牌", required: true, secret: true }],
	},
	"azure-storage": {
		id: "azure-storage",
		label: "Azure Blob Storage",
		family: "object-storage",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string" },
			{ key: "container", label: "Container", type: "string", required: true },
			{ key: "keyPrefix", label: "对象键前缀", type: "string" },
			{ key: "prefix", label: "对象前缀", type: "string" },
			{ key: "path", label: "上传路径", type: "string" },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string" },
			{ key: "cacheControl", label: "Cache-Control", type: "string" },
		],
		credentials: [
			{ key: "accountName", label: "Account name", required: true, secret: false },
			{ key: "accountKey", label: "账号密钥", required: true, secret: true },
		],
	},
	"backblaze-b2": {
		id: "backblaze-b2",
		label: "Backblaze B2",
		family: "object-storage",
		status: "requires-account",
		directImage: true,
		reason: "请配置原生 B2 application key 或 S3 兼容的访问密钥。",
		options: [
			{ key: "endpoint", label: "S3 端点", type: "string" },
			{ key: "region", label: "S3 区域", type: "string", default: "us-west-004" },
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			{ key: "keyPrefix", label: "对象键前缀", type: "string" },
			{ key: "prefix", label: "对象前缀", type: "string" },
			{ key: "path", label: "上传路径", type: "string" },
			{ key: "pathStyle", label: "路径式请求", type: "boolean", default: false },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string" },
			{ key: "cacheControl", label: "Cache-Control", type: "string" },
			{
				key: "authorizeEndpoint",
				label: "授权端点",
				type: "string",
				default: "https://api.backblazeb2.com/b2api/v2/b2_authorize_account",
			},
		],
		credentials: [
			{ key: "applicationKeyId", label: "Application key ID（应用密钥 ID）", secret: false },
			{ key: "applicationKey", label: "Application key（应用密钥）", secret: true },
			{ key: "accessKeyId", label: "S3 access key ID", secret: false },
			{ key: "secretAccessKey", label: "S3 secret access key", secret: true },
			{ key: "sessionToken", label: "S3 会话令牌", secret: true },
		],
	},
	owncloud: {
		id: "owncloud",
		label: "ownCloud / Nextcloud",
		family: "webdav",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "host", label: "Host", type: "string", required: true },
			{ key: "path", label: "远程路径", type: "string" },
			{ key: "directLink", label: "使用直链", type: "boolean", default: true },
			{ key: "previewLink", label: "使用预览链接", type: "boolean", default: false },
			{ key: "expiryDays", label: "过期天数", type: "number" },
		],
		credentials: [
			{ key: "username", label: "Username", required: true, secret: false },
			{ key: "password", label: "Password", required: true, secret: true },
		],
	},
	mediafire: {
		id: "mediafire",
		label: "兼容 MediaFire 的端点",
		family: "legacy-host",
		status: "available",
		directImage: true,
		reason: "公开 API 已弃用；需要替代端点。",
		options: [
			{ key: "endpoint", label: "替代端点", type: "string", required: true },
			{ key: "path", label: "上传路径", type: "string" },
		],
		credentials: [
			{ key: "username", label: "Username", secret: false },
			{ key: "password", label: "Password", secret: true },
			{ key: "apiKey", label: "API 密钥", secret: true },
		],
	},
	pushbullet: {
		id: "pushbullet",
		label: "Pushbullet",
		family: "messaging",
		status: "requires-account",
		directImage: false,
		options: [{ key: "deviceId", label: "设备 ID", type: "string" }],
		credentials: [{ key: "apiKey", label: "API 密钥", required: true, secret: true }],
	},
	sendspace: {
		id: "sendspace",
		label: "兼容 SendSpace 的端点",
		family: "legacy-host",
		status: "available",
		directImage: true,
		reason: "公开 discovery API 已弃用；需要替代端点。",
		options: [{ key: "endpoint", label: "替代 discovery 端点", type: "string", required: true }],
		credentials: [{ key: "apiKey", label: "API 密钥", secret: true }],
	},
	localhostr: {
		id: "localhostr",
		label: "兼容 Hostr 的端点",
		family: "legacy-host",
		status: "available",
		directImage: true,
		reason: "公共服务已下线；需要替代端点。",
		options: [
			{ key: "endpoint", label: "替代端点", type: "string", required: true },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string" },
		],
		credentials: [
			{ key: "email", label: "Email", secret: false },
			{ key: "password", label: "Password", secret: true },
		],
	},
	lambda: {
		id: "lambda",
		label: "兼容 Lambda 的端点",
		family: "legacy-host",
		status: "requires-account",
		directImage: true,
		reason: "公共服务已下线；需要替代端点。",
		options: [
			{ key: "endpoint", label: "替代端点", type: "string", required: true },
			{ key: "resultBaseUrl", label: "结果 base URL", type: "string" },
		],
		credentials: [{ key: "apiKey", label: "API 密钥", required: true, secret: true }],
	},
	pomf: {
		id: "pomf",
		label: "Pomf",
		family: "pomf",
		status: "available",
		directImage: true,
		options: [
			{ key: "uploadUrl", label: "上传 URL", type: "string", required: true },
			{ key: "resultBaseUrl", label: "结果 base URL", type: "string" },
			{ key: "fileField", label: "multipart 文件字段", type: "string", default: "files[]" },
			{ key: "urlPath", label: "JSON URL 路径", type: "string", default: "files.0.url" },
		],
		credentials: noFields,
	},
	uguu: {
		id: "uguu",
		label: "Uguu",
		family: "anonymous-host",
		status: "available",
		directImage: true,
		reason: "公开上传约在 3 小时后过期。",
		options: noFields,
		credentials: noFields,
	},
	seafile: {
		id: "seafile",
		label: "Seafile",
		family: "cloud-files",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "apiUrl", label: "API URL", type: "string", required: true },
			{ key: "repositoryId", label: "仓库 ID", type: "string", required: true },
			{ key: "path", label: "远程路径", type: "string" },
			{ key: "raw", label: "Use raw link", type: "boolean", default: true },
			{ key: "expiryDays", label: "过期天数", type: "number" },
		],
		credentials: [
			{ key: "authToken", label: "认证 token", required: true, secret: true },
			{ key: "sharePassword", label: "分享密码", secret: true },
		],
	},
	streamable: {
		id: "streamable",
		label: "Streamable",
		family: "video-host",
		status: "incompatible",
		directImage: false,
		reason: "Streamable 接受视频，不接受图片 blob。",
		options: noFields,
		credentials: noFields,
	},
	"s-ul": {
		id: "s-ul",
		label: "s-ul",
		family: "file-host",
		status: "requires-account",
		directImage: true,
		options: noFields,
		credentials: [{ key: "apiKey", label: "API 密钥", required: true, secret: true }],
	},
	lobfile: {
		id: "lobfile",
		label: "兼容 LobFile 的端点",
		family: "legacy-host",
		status: "requires-account",
		directImage: true,
		reason: "公共服务已下线；需要替代端点。",
		options: [{ key: "endpoint", label: "替代端点", type: "string", required: true }],
		credentials: [{ key: "apiKey", label: "API 密钥", required: true, secret: true }],
	},
	"transfer-sh": {
		id: "transfer-sh",
		label: "兼容 transfer.sh 的端点",
		family: "anonymous-host",
		status: "available",
		directImage: true,
		reason: "已失效的公开端点被封禁；需要自托管替代端点。",
		options: [{ key: "endpoint", label: "替代端点", type: "string", required: true }],
		credentials: noFields,
	},
	plik: {
		id: "plik",
		label: "Plik",
		family: "self-hosted",
		status: "available",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string", required: true },
			{ key: "ttlSeconds", label: "TTL 秒数", type: "number" },
			{ key: "removable", label: "允许删除", type: "boolean", default: true },
		],
		credentials: [{ key: "apiKey", label: "API 密钥", secret: true }],
	},
	youtube: {
		id: "youtube",
		label: "YouTube",
		family: "video-host",
		status: "incompatible",
		directImage: false,
		reason: "YouTube 接受视频，不接受图片 blob。",
		options: noFields,
		credentials: noFields,
	},
	vault: {
		id: "vault",
		label: "Vault.ooo",
		family: "encrypted-host",
		status: "defunct",
		directImage: false,
		reason: "服务已下线；其密文查看器也不兼容图片直链。",
		options: noFields,
		credentials: noFields,
	},
	"shared-folder": {
		id: "shared-folder",
		label: "共享文件夹",
		family: "filesystem",
		status: "available",
		directImage: true,
		options: [
			{ key: "root", label: "Root directory", type: "string", required: true },
			{ key: "path", label: "子文件夹路径", type: "string" },
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string", required: true },
		],
		credentials: noFields,
	},
	email: {
		id: "email",
		label: "Email",
		family: "messaging",
		status: "incompatible",
		directImage: false,
		reason: "SMTP 附件不会生成公开 URL。",
		options: noFields,
		credentials: noFields,
	},
	"custom-file-uploader": {
		id: "custom-file-uploader",
		label: "ShareX 自定义文件上传器",
		family: "sharex-custom",
		status: "incompatible",
		directImage: false,
		reason: "内置注册表有意不支持任意 .sxcu 定义。",
		options: noFields,
		credentials: noFields,
	},
	catbox: {
		id: "catbox",
		label: "Catbox",
		family: "anonymous-host",
		status: "available",
		directImage: true,
		options: noFields,
		credentials: [{ key: "userHash", label: "用户 hash", secret: true }],
	},
	litterbox: {
		id: "litterbox",
		label: "Litterbox",
		family: "anonymous-host",
		status: "available",
		directImage: true,
		reason: "上传为临时存储。",
		options: [
			{ key: "ttl", label: "Retention", type: "select", default: "24h", choices: ["1h", "12h", "24h", "72h"] },
		],
		credentials: noFields,
	},
	"0x0": {
		id: "0x0",
		label: "0x0.st",
		family: "anonymous-host",
		status: "available",
		directImage: true,
		reason: "公开上传在按文件大小决定的留存期后过期。",
		options: noFields,
		credentials: noFields,
	},
	tmpfiles: {
		id: "tmpfiles",
		label: "tmpfiles.org",
		family: "anonymous-host",
		status: "available",
		directImage: true,
		reason: "公开上传为临时存储。",
		options: [{ key: "ttl", label: "Retention", type: "string", default: "1h" }],
		credentials: noFields,
	},
	discord: {
		id: "discord",
		label: "Discord",
		family: "messaging",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "content", label: "消息内容", type: "string" },
			{ key: "threadId", label: "Thread ID（帖子 ID）", type: "string" },
		],
		credentials: [{ key: "webhookUrl", label: "Webhook URL", required: true, secret: true }],
	},
	"provider-files": {
		id: "provider-files",
		label: "模型服务商文件",
		family: "provider-files",
		status: "requires-account",
		directImage: false,
		reason: "服务商文件引用是 API 内部的，而非公开图片 URL。",
		options: [
			{
				key: "provider",
				label: "Provider",
				type: "select",
				required: true,
				choices: ["openai", "anthropic", "google"],
			},
		],
		credentials: noFields,
	},
	direct: {
		id: "direct",
		label: "直接公开 URL",
		family: "local-serving",
		status: "available",
		directImage: true,
		options: [{ key: "publicBaseUrl", label: "公开基础 URL", type: "string", required: true }],
		credentials: noFields,
	},
	cloudflared: {
		id: "cloudflared",
		label: "Cloudflare 快速隧道",
		family: "tunnel",
		status: "available",
		directImage: true,
		options: noFields,
		credentials: noFields,
	},
	ngrok: {
		id: "ngrok",
		label: "ngrok",
		family: "tunnel",
		status: "requires-account",
		directImage: true,
		options: noFields,
		credentials: [{ key: "authToken", label: "认证 token", required: true, secret: true }],
	},
	tailscale: {
		id: "tailscale",
		label: "Tailscale Funnel",
		family: "tunnel",
		status: "requires-account",
		directImage: true,
		options: noFields,
		credentials: noFields,
	},
	ssh: {
		id: "ssh",
		label: "SSH 反向隧道",
		family: "tunnel",
		status: "requires-account",
		directImage: true,
		options: [{ key: "host", label: "SSH 主机", type: "string", required: true }],
		credentials: [{ key: "privateKey", label: "SSH 私钥", secret: true }],
	},
	command: {
		id: "command",
		label: "上传命令",
		family: "external-command",
		status: "available",
		directImage: true,
		options: [{ key: "command", label: "命令模板", type: "string", required: true }],
		credentials: noFields,
	},
	"localhost-run": {
		id: "localhost-run",
		label: "localhost.run",
		family: "tunnel",
		status: "available",
		directImage: true,
		options: noFields,
		credentials: noFields,
	},
	pinggy: {
		id: "pinggy",
		label: "Pinggy",
		family: "tunnel",
		status: "available",
		directImage: true,
		options: [{ key: "publicBaseUrl", label: "稳定的公开 base URL", type: "string" }],
		credentials: [{ key: "token", label: "Pro 令牌", secret: true }],
	},
	devtunnel: {
		id: "devtunnel",
		label: "Microsoft 开发隧道",
		family: "tunnel",
		status: "requires-account",
		directImage: true,
		reason: "devtunnel CLI 必须已在本地登录。",
		options: noFields,
		credentials: noFields,
	},
	zrok: {
		id: "zrok",
		label: "zrok",
		family: "tunnel",
		status: "requires-account",
		directImage: true,
		reason: "必须先启用本地 zrok 环境。",
		options: noFields,
		credentials: noFields,
	},
	bore: {
		id: "bore",
		label: "bore",
		family: "tunnel",
		status: "available",
		directImage: true,
		options: [{ key: "server", label: "Bore 服务器", type: "string", default: "bore.pub" }],
		credentials: [{ key: "secret", label: "认证密钥", secret: true }],
	},
	"named-cloudflared": {
		id: "named-cloudflared",
		label: "命名 Cloudflare Tunnel",
		family: "tunnel",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "publicBaseUrl", label: "公开基础 URL", type: "string", required: true },
			{ key: "configFile", label: "cloudflared 配置文件", type: "string" },
			{ key: "tunnelName", label: "隧道名或 UUID", type: "string" },
		],
		credentials: [{ key: "tunnelToken", label: "隧道 token", secret: true }],
	},
	r2: {
		id: "r2",
		label: "Cloudflare R2",
		family: "s3",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string" },
			{ key: "accountId", label: "账号 ID", type: "string" },
			{ key: "region", label: "Region", type: "string", default: "auto" },
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			...s3ObjectOptions(true),
		],
		credentials: s3Credentials,
	},
	tigris: {
		id: "tigris",
		label: "Tigris",
		family: "s3",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string" },
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			{ key: "region", label: "Region", type: "string", default: "auto" },
			...s3ObjectOptions(false),
		],
		credentials: s3Credentials,
	},
	minio: {
		id: "minio",
		label: "MinIO",
		family: "s3",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string", required: true },
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			{ key: "region", label: "Region", type: "string", default: "us-east-1" },
			...s3ObjectOptions(true),
		],
		credentials: s3Credentials,
	},
	garage: {
		id: "garage",
		label: "Garage",
		family: "s3",
		status: "requires-account",
		directImage: true,
		options: [
			{ key: "endpoint", label: "Endpoint", type: "string", required: true },
			{ key: "bucket", label: "Bucket（存储桶）", type: "string", required: true },
			{ key: "region", label: "Region", type: "string", default: "garage" },
			...s3ObjectOptions(true),
		],
		credentials: s3Credentials,
	},
} as const satisfies Record<string, BlobDestinationMetadata>;

/** Identifier of any built-in blob destination, derived from registry keys. */
export type BlobDestinationId = keyof typeof BUILTIN_BLOB_DESTINATIONS;

/** Destinations that make the local blob server reachable instead of uploading its bytes. */
export type ExposureKind = Extract<
	(typeof BUILTIN_BLOB_DESTINATIONS)[BlobDestinationId],
	{ family: "tunnel" | "local-serving" }
>["id"];

/** Test the serving mode without loading the local server or its upload clients. */
export function isServeKind(kind: BlobDestinationId): kind is ExposureKind {
	const family = BUILTIN_BLOB_DESTINATIONS[kind]?.family;
	return family === "tunnel" || family === "local-serving";
}
