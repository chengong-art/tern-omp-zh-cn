import { type } from "@oh-my-pi/omptype";

export const gitlabSchema = type({
	op: type(
		"'repo_view' | 'file_read' | 'issue_view' | 'mr_create' | 'mr_update' | 'mr_checkout' | 'mr_push' | 'mr_discussions' | 'mr_note' | 'mr_discussion_resolve' | 'search_mrs' | 'search_issues' | 'search_code' | 'search_commits' | 'search_projects' | 'pipeline_list' | 'pipeline_view' | 'pipeline_watch' | 'job_log' | 'job_retry' | 'ci_lint'",
	).describe("gitlab operation"),
	"repo?": type("string").describe("[host/]group/project（支持嵌套分组）"),
	"group?": type("string").describe("用于限定搜索范围的 [host/]group 路径"),
	"ref?": type("string").describe("分支、标签、提交 sha 或本地 mr 分支"),
	"path?": type("string").describe("相对于仓库的文件或目录路径"),
	"mr?": type("string | string[]").describe("合并请求 iid、!iid、url 或分支"),
	"issue?": type("string").describe("议题 iid、#iid 或 url"),
	"force?": type("boolean").describe("重置已存在的本地分支"),
	"forceWithLease?": type("boolean").describe("force-with-lease 推送"),
	"title?": type("string").describe("合并请求标题"),
	"body?": type("string").describe("markdown 正文或评论内容"),
	"sourceBranch?": type("string").describe("mr 源分支"),
	"targetBranch?": type("string").describe("mr 目标分支"),
	"draft?": type("boolean").describe("把 mr 标记为草稿/就绪，或筛选草稿状态"),
	"fill?": type("boolean").describe("从提交自动填充 mr 标题与描述"),
	"removeSourceBranch?": type("boolean").describe("mr 合并后删除源分支"),
	"squash?": type("boolean").describe("mr 合并时压缩提交"),
	"reviewer?": type("string[]").describe("reviewer usernames"),
	"assignee?": type("string[]").describe("assignee usernames"),
	"label?": type("string[]").describe("labels"),
	"discussionId?": type("string").describe("讨论 id 或至少 8 字符的前缀"),
	"resolved?": type("boolean").describe("设置讨论的已解决状态"),
	"line?": type("number").describe("diff 评论的新侧行号"),
	"oldLine?": type("number").describe("diff 评论的旧侧行号"),
	"resolvable?": type("boolean").describe("把普通评论创建为可解决的讨论（默认 true）"),
	"internal?": type("boolean").describe("发布内部评论（diff 评论不允许）"),
	"state?": type("string").describe("筛选状态（opened/closed/merged/all/unresolved/resolved 或管线状态）"),
	"noteType?": type("'diff' | 'general' | 'system' | 'all'").describe("讨论评论类型筛选"),
	"author?": type("string").describe("作者用户名筛选"),
	"query?": type("string").describe("search query"),
	"since?": type("string").describe("日期下界筛选"),
	"until?": type("string").describe("日期上界筛选"),
	"dateField?": type("'created' | 'updated'").describe("搜索筛选使用的日期字段"),
	"limit?": type("number").describe("max results"),
	"pipeline?": type("string").describe("管线 id 或 url"),
	"job?": type("string").describe("后台任务 id、url 或任务名"),
	"tail?": type("number").describe("要显示的日志行数"),
	"dryRun?": type("boolean").describe("以试运行方式执行 ci_lint"),
	"includeJobs?": type("boolean").describe("在 ci_lint 输出中包含展开的后台任务"),
});

export type GitlabInput = typeof gitlabSchema.infer;

export interface GlUserApi {
	username?: string;
	name?: string;
}

export interface GlProjectApi {
	name?: string;
	path_with_namespace?: string;
	description?: string | null;
	visibility?: string;
	default_branch?: string | null;
	web_url?: string;
	http_url_to_repo?: string;
	ssh_url_to_repo?: string;
	star_count?: number;
	forks_count?: number;
	open_issues_count?: number;
	archived?: boolean;
	topics?: string[];
	tag_list?: string[];
	readme_url?: string | null;
	last_activity_at?: string;
}

export interface GlPipelineSummaryApi {
	id?: number;
	project_id?: number;
	sha?: string;
	ref?: string;
	status?: string;
	source?: string;
	created_at?: string;
	updated_at?: string;
	web_url?: string;
}

/** Run timing shared by pipelines, jobs, and bridges. */
interface GlRunTimingApi {
	started_at?: string | null;
	finished_at?: string | null;
	duration?: number | null;
}

export type GlPipelineApi = GlPipelineSummaryApi & GlRunTimingApi;

/** Fields jobs and bridges share as pipeline graph nodes. */
interface GlCiNodeApi extends GlRunTimingApi {
	id?: number;
	name?: string;
	stage?: string;
	status?: string;
	allow_failure?: boolean;
	web_url?: string;
}

export interface GlJobApi extends GlCiNodeApi {
	failure_reason?: string | null;
	ref?: string;
	pipeline?: GlPipelineSummaryApi | null;
}

export interface GlBridgeApi extends GlCiNodeApi {
	downstream_pipeline?: GlPipelineSummaryApi | null;
}

/** Fields merge requests and issues share. */
interface GlWorkItemApi {
	iid?: number;
	title?: string;
	description?: string | null;
	state?: string;
	author?: GlUserApi | null;
	assignees?: GlUserApi[];
	labels?: string[];
	milestone?: { title?: string } | null;
	web_url?: string;
	created_at?: string;
	updated_at?: string;
}

export interface GlMrApi extends GlWorkItemApi {
	source_project_id?: number;
	target_project_id?: number;
	draft?: boolean;
	work_in_progress?: boolean;
	source_branch?: string;
	target_branch?: string;
	sha?: string;
	merge_status?: string;
	detailed_merge_status?: string;
	has_conflicts?: boolean;
	blocking_discussions_resolved?: boolean;
	reviewers?: GlUserApi[];
	diff_refs?: { base_sha?: string | null; head_sha?: string | null; start_sha?: string | null } | null;
	head_pipeline?: GlPipelineSummaryApi | null;
	pipeline?: GlPipelineSummaryApi | null;
	remove_source_branch?: boolean;
	squash?: boolean;
	allow_collaboration?: boolean;
}

export interface GlApprovalsApi {
	approvals_required?: number;
	approved_by?: Array<{ user?: GlUserApi | null }>;
}

export interface GlNotePositionApi {
	old_path?: string | null;
	new_path?: string | null;
	old_line?: number | null;
	new_line?: number | null;
}

export interface GlNoteApi {
	id?: number;
	type?: string | null;
	body?: string;
	author?: GlUserApi | null;
	created_at?: string;
	system?: boolean;
	resolvable?: boolean;
	resolved?: boolean;
	internal?: boolean;
	position?: GlNotePositionApi | null;
}

export interface GlDiscussionApi {
	id?: string;
	notes?: GlNoteApi[];
}

export interface GlIssueApi extends GlWorkItemApi {
	confidential?: boolean;
	issue_type?: string;
}

export interface GlTreeEntryApi {
	name?: string;
	type?: "tree" | "blob" | "commit" | string;
	path?: string;
}

export interface GlFileApi {
	size?: number;
	encoding?: string;
	content?: string;
	ref?: string;
}

export interface GlSearchCodeItemApi {
	data?: string;
	path?: string;
	filename?: string;
	ref?: string;
	startline?: number;
	project_id?: number;
}

export interface GlSearchCommitItemApi {
	id?: string;
	short_id?: string;
	title?: string;
	message?: string;
	author_name?: string;
	authored_date?: string;
	committed_date?: string;
	web_url?: string;
	project_id?: number;
}
