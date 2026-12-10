import * as path from "node:path";
import { CLIP_DESCRIPTION_MAX, STREAM_TITLE_MAX } from "@oh-my-pi/pi-wire";
import { isEnoent } from "@oh-my-pi/pi-utils";
import { Args, CliUsageError, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { clipHelp as commandHelp } from "../cli/command-help";
import { Settings } from "../config/settings";
import { StencilCredential } from "../stencil/credential";
import { uploadClip } from "../stream/clip-upload";
import { latestRecording, recordingsDir } from "../stream/recording";

import { cfgStreamServerUrl } from "../stream/settings";

export default class Clip extends Command {
	static description = commandHelp.description;

	static args = {
		file: Args.string({ description: "要上传的录制（默认：最新的 /record 录制）" }),
	};

	static flags = {
		title: Flags.string({ char: "t", description: "剪辑标题（默认为录制的标题）" }),
		description: Flags.string({ char: "d", description: "播放器下方显示的剪辑描述" }),
		server: Flags.string({ description: "流媒体服务器 base URL（覆盖 stream.serverUrl）" }),
	};

	static examples = [
		"omp clip",
		'omp clip -t "Streaming the lexer" -d "Rewrote the tokenizer live"',
		"omp clip /tmp/omp-recordings/2026-09-22T10-00-00-1a2b3c4d.ompcast",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Clip);
		if (flags.title !== undefined && flags.title.length > STREAM_TITLE_MAX) {
			throw new CliUsageError(`--title 最多只能有 ${STREAM_TITLE_MAX} 个字符`);
		}
		if (flags.description !== undefined && flags.description.length > CLIP_DESCRIPTION_MAX) {
			throw new CliUsageError(`--description 最多只能有 ${CLIP_DESCRIPTION_MAX} 个字符`);
		}
		const file = args.file ? path.resolve(args.file) : await latestRecording();
		if (!file) throw new CliUsageError(`no recordings in ${recordingsDir()} 中没有录制；用 /record 开始一个`);
		let recording: string;
		try {
			recording = await Bun.file(file).text();
		} catch (error) {
			if (isEnoent(error)) throw new CliUsageError(`找不到录制：${file}`);
			throw error;
		}

		const settings = await Settings.loadReadOnly({ cwd: process.cwd() });
		const credential = new StencilCredential();
		try {
			const token = await credential.resolve();
			if (!token) {
				process.stderr.write(`clip: ${StencilCredential.missingMessage}\n`);
				process.exitCode = 1;
				return;
			}
			const clip = await uploadClip({
				serverUrl: flags.server ?? cfgStreamServerUrl.get(settings),
				token,
				recording,
				title: flags.title,
				description: flags.description,
			});
			process.stdout.write(`${clip.url}\n`);
		} catch (error) {
			process.stderr.write(`clip: ${error instanceof Error ? error.message : String(error)}\n`);
			process.exitCode = 1;
		} finally {
			credential.close();
		}
	}
}
