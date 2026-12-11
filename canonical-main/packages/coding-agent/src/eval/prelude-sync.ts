/** Shape shared by the JS and Python prelude snippets synchronized into an eval VM before a cell. */
export interface PreludeSnippet {
	name: string;
	exports: readonly string[];
	source: string;
}

/**
 * Index the desired preludes by name for a VM sync, rejecting duplicate names, reserved
 * globals, and globals two preludes both export, so neither runtime installs a conflicting set.
 */
export function indexPreludeSnippets<P extends PreludeSnippet>(
	preludes: readonly P[],
	isReserved: (name: string) => boolean,
): Map<string, P> {
	const desired = new Map<string, P>();
	const exportOwners = new Map<string, string>();
	for (const prelude of preludes) {
		if (desired.has(prelude.name)) throw new Error(`重复的 eval prelude 名称：${prelude.name}。`);
		for (const name of prelude.exports) {
			if (isReserved(name)) {
				throw new Error(`Eval prelude ${prelude.name} 不能替换保留的全局 ${name}。`);
			}
			const owner = exportOwners.get(name);
			if (owner) throw new Error(`Eval prelude ${owner} 和 ${prelude.name} 都导出了 ${name}。`);
			exportOwners.set(name, prelude.name);
		}
		desired.set(prelude.name, prelude);
	}
	return desired;
}

/** Whether an installed prelude matches the desired one exactly, so a sync can keep it in place. */
export function samePreludeSnippet(a: PreludeSnippet, b: PreludeSnippet): boolean {
	return (
		a.source === b.source &&
		a.exports.length === b.exports.length &&
		a.exports.every((value, index) => value === b.exports[index])
	);
}
