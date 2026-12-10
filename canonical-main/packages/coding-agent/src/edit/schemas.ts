import { type } from "@oh-my-pi/omptype";

export const replaceEditSchema = type({
	path: "string",
	old_string: "string",
	new_string: "string",
	"replace_all?": "boolean",
});

export type ReplaceParams = typeof replaceEditSchema.infer;

/** Internal batch form produced only by the Cursor exec bridge. */
export interface ReplaceBatchParams {
	path: string;
	edits: Omit<ReplaceParams, "path">[];
}

export const patchEditEntrySchema = type({
	"op?": "'create' | 'delete' | 'update'",
	"rename?": "string",
	"diff?": "string",
});

export type PatchEditEntry = typeof patchEditEntrySchema.infer;

export const patchEditSchema = type({
	path: "string",
	edits: patchEditEntrySchema.array(),
});

export type PatchParams = typeof patchEditSchema.infer;

export const applyPatchSchema = type({
	input: "string",
});

export type ApplyPatchParams = typeof applyPatchSchema.infer;

export const hashlineEditParamsSchema = type({
	input: "string",
});

export type HashlineParams = typeof hashlineEditParamsSchema.infer;

export const sloppyEditSchema = type({
	input: type("string").describe(
		"完整补丁。整块替换用 `*** Replace Block: opener` 加新代码。对 `*** Find`，在发送前把动作（Replace、Insert、Cut 或 Paste）写进这同一个字符串里。",
	),
});

export type SloppyParams = typeof sloppyEditSchema.infer;

/** `edit.mode: magic`: changes in words, per file; an auxiliary model writes the patches. */
export const magicEditSchema = type({
	input: type("string").describe("每个文件一个小节：先是文件，然后是对它的文字描述修改。"),
});

export type MagicEditParams = typeof magicEditSchema.infer;
