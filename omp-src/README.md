# omp 源码级简体中文汉化（v19.2.1）

对 [oh-my-pi](https://github.com/can1357/oh-my-pi) 做**源码级**全量汉化的产物。与 `../omp/` 的就地补丁不同，这里直接改源码树里的英文字符串字面量，覆盖全部用户可见文案。

**非官方项目。** 补丁打在你自己克隆的 oh-my-pi 仓库上；omp 的名称和程序归原作者所有。

| 项 | 值 |
| --- | --- |
| 基线 | `@oh-my-pi/pi-coding-agent` **19.2.1**，commit `b55cd1bb664d8ab46ddc77f2a34eb47555dbf1ac` |
| 词表 | `zh-CN-src.json`，**24,262 条** `{en, zh}` 对照，覆盖 2,689 个文件；另有 19.4.9 全量主词表 `zh-CN-full-19.4.9.json`（25,780 条，见下表） |
| 补丁 | `omp-zh-src.patch`，**2,697 个文件**改动，`git apply` 干净应用 |
| 测试 | `bun test` 39,631 个测试：失败项经纯净基线对照核实全部为"断言英文原文"类或环境性(基线同样失败)；二进制 `--smoke-test` 通过 |

## 用法

```sh
git clone https://github.com/can1357/oh-my-pi.git && cd oh-my-pi
git checkout b55cd1bb664d8ab46ddc77f2a34eb47555dbf1ac
git apply /path/to/omp-zh-src.patch
bun install
bun packages/coding-agent/src/cli.ts   # 中文界面
```

编译单文件二进制：在仓库根目录 `bun packages/coding-agent/scripts/build-binary.ts`（需要 bun 在 PATH 里），产物在 `packages/coding-agent/dist/omp`。

## 翻译约定

- 专有名词 / 产品名 / 标识符保留英文，后接全角括号中文注释（≤8 字），如 `MCP（模型上下文协议）`
- 斜杠命令名（`/xxx`）、flag 名（`--xxx`）、模型名、URL、协议字段名、发给 LLM 的 prompt 文本、`prompts/*.md` 一律不译
- `{}`、`{{var}}`、`${x}` 占位符数量与顺序不变；英文复数占位（`skill${s}`）按中文习惯省略
- 术语：session→会话、plan mode→计划模式、provider→服务商、context→上下文、token→词元
- 机器比较值（枚举、wire 字段、状态码、主题名）保持英文；仅显示文本中文化

## 文件

| 文件 | 内容 |
| --- | --- |
| `omp-zh-src.patch` | `git diff` 产物，打在 b55cd1bb 上 |
| `zh-CN-src.json` | `{文件相对路径: [{en, zh}]}`，全部 24,262 条对照 |
| `apply-global.mjs` | 全局内容键回灌：`bun apply-global.mjs <dict.json> [repo]`；含空格/换行的多词条目在任意文件应用，其余条目只在词表原文件内应用（避免误伤机器字面量） |
| `apply-delta.mjs` | 增量回灌（文件级）：`bun apply-delta.mjs <dict.json> [repo]`；逐文件按 AST 匹配字符串字面量，含模板片段（template part）的精确匹配 |
| `regen-dict.mjs` | 反向重建词表：按 AST 对齐原版（`git show HEAD`）与补丁后源码树的字符串字面量，输出 `zh-CN-src.json.new` |
| `apply-dict.mjs` | 词表回灌工具：`bun apply-dict.mjs <dict.json>`，早期（19.1.x 流程）遗留/兼容工具；增量更新请用 `apply-global.mjs` + `apply-delta.mjs` |
| `validate.py` | 译文表与补丁静态校验，CI 自动运行 |
| `zh-CN-full-19.4.9.json` | omp **19.4.9** 全量主词表，同 `{文件相对路径: [{en, zh}]}` 结构，**25,780 条**对照覆盖 2,026 个文件；面向新版本的回灌/翻译母本 |
| `zh-CN-full-19.4.10.json` | omp **19.4.10** 全量主词表，同 `{文件相对路径: [{en, zh}]}` 结构，**25,083 条**对照覆盖 1,955 个文件；更新的 19.4.x 主词表 |
| `apply-whole.mjs` | 整模板替换回灌：`bun apply-whole.mjs <dict.json> [repo]`；针对以 `'${}'` 拼接出的整模板形态键，整体替换模板表达式，并把原表达式源码按位置拼回 zh 片段 |
| `audit-remaining.mjs` | 漏译审计：扫描汉化后源码树中仍为英文且疑似用户可见的字面量（自然语言词组启发式过滤） |
| `extract-newstrings.mjs` | 新串提取：`bun extract-newstrings.mjs <repo> <dict.json>`；AST 提取 19.4.9 生产文件中词表完全没有条目的字符串字面量 |
| `extract-r3.mjs` | 第 3 轮提取：用户可见语义位置的英文字面量——UI 键（`description`/`title`/`label`/`message`/`tooltip` 等）的属性值、`throw new Error(...)` 单字面量、`logger.*`/`console.*` 直接字面量、≥40 字符且 ≥5 词的字面量 |
| `repair-mixed2.mjs` | 修复半翻译模板（中英文混杂的模板片段）：删纯英文噪声尾巴、按整模板词表逐段重对齐；**含本机硬编码路径，使用前需编辑** |
| `merge-r2.py` | 合并第 2 轮批量翻译结果 `tr2-results/batch-r2-*.json` 为 `merge-r2-delta.json`，校验占位符数量/顺序并剔除重复冲突 |
| `merge-results.py` | 合并第 1 轮批量翻译结果 `tr-results/batch-*.json`（对照 `tbatches/batch-*.json` 源批）为 `merge-delta.json`，同类校验 |
| `scan-corrupt.py` | 扫描翻译结果中的「伪译」条目：译文归一化（全角转 ASCII 等）后与原文相同，即看似翻译实为照搬 |
| `autofix-test-strings.py` | 自动改写仍断言英文文案的测试用例：解析 `bun test` 输出，优先按断言的栈帧行精确定位；`--apply` 实际写入 |
| `triage-test-failures.py` | 汉化后 `bun test` 失败分类：A 断言英文而源码已出中文（改测试）/ B 断言中文而源码出英文（协议/结构性，改回英文）/ C 其他行为性失败（需排查） |

`apply-global.mjs` / `apply-delta.mjs` / `apply-dict.mjs` / `apply-whole.mjs` / `audit-remaining.mjs` / `extract-r3.mjs` 的 typescript 库与 oh-my-pi 仓库路径均可由环境变量/参数控制（typescript 库：`TS_LIB` 环境变量，缺省 `typescript`；仓库：位置参数或 `OMP_REPO`，缺省 cwd），一般无需改动即可运行。仍硬编码本机绝对路径、使用前需手工编辑的只有两处：`regen-dict.mjs` 第 65 行的输出路径（`/Users/devin/repos/tern-omp-zh-cn/omp-src/zh-CN-src.json.new`）与 `repair-mixed2.mjs` 第 6、18 行的 typescript 库与词表路径（`/Users/cechen/.omp/work/omp-zh-build/...`）。

## 自动校验

`validate.py` 固化了几类容易漏进大词表的错误：`${}` / `{}` / `{{name}}` 占位符数量和顺序、`\${` 转义、译文额外包一层引号、以及小写标识符字面量（枚举、action id、union、wire 值等）被翻译。小写标识符一律保守保持英文；需要汉化某个仅用于显示的小写词时，先确认同文件没有机器消费同一字面量。

```sh
python3 omp-src/validate.py
```

GitHub Actions 还会克隆上游 `v19.2.1`，确认 `omp-zh-src.patch` 能干净应用，并扫描补丁后的源码中是否再次出现 locale 引号嵌套（如 `"'zh-CN'"`）。`--audit-machine-usage` 可额外列出中文文案出现在比较、`case`、`includes` 等位置的可疑点；这些是启发式警告，需要人工判断生产者和比较方是否成对翻译。

## 已知边界

- 约 100 条刻意保留的英文：产品名、模型/方言名、单位（`1 KB`、`30 fps`）、协议字段
- 测试断言英文原文的用例必然失败（预期，非缺陷）
- 新版 upstream 发布后 patch 需要重出——`zh-CN-src.json` 里按文件分组的 `en` 原文可用于快速核对哪些条目已失效
- 19.2.1 词表由补丁后源码树反向提取生成：小写标识符形态的条目（含时长单位后缀 `s`/`m`/`ms` 等约 64 条）与 2 条引号边界模板片段未收入词表，未来增量回灌时这些字符串会保持英文；补丁本身不受影响
- 全局内容键回灌仅对多词字符串生效；单词级显示文案在文件移动后可能保持英文（防止污染 wire 协议枚举值的有意取舍）
