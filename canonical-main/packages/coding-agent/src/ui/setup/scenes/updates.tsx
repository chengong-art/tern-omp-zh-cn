/** @jsxImportSource @oh-my-pi/pi-tui */
/** Updates: install new releases automatically, or only announce them. */
import "../../styles/setup";
import type { SetupScene } from "../types";
import { ChoiceList, ChoiceModel } from "./choice";

type UpdateMode = "auto" | "notify";

export const updatesScene: SetupScene = {
	id: "auto-update",
	title: "保持 omp 为最新",
	subtitle: "选择新版本的获取方式。",
	step: "Updates",
	minVersion: 3,
	mount(context) {
		const model = new ChoiceModel<UpdateMode>({
			context,
			choices: [
				{
					value: "auto",
					label: "1 Update automatically",
					detail: "后台安装；下次启动时生效",
				},
				{ value: "notify", label: "2 Notify me", detail: "启动时显示提示；你自己跑 omp update" },
			],
			initial: context.host.autoUpdate ? "auto" : "notify",
			commit: mode => context.host.saveAutoUpdate(mode === "auto"),
		});
		return {
			body: (
				<col
					role="omp.setup.updates"
					gap="sm"
					term={() => ({ maxLines: context.maxLines() })}
					onKey={key => model.key(key)}
				>
					<text
						wrap="word"
						spans={[
							{
								s: "muted",
								t: "更新按 omp 的安装方式安装：独立二进制、Homebrew、mise、bun 或 npm。之后可在 /settings 更改。",
							},
						]}
					/>
					<ChoiceList model={model} />
				</col>
			),
			wheel: delta => model.move(delta, false),
		};
	},
};
