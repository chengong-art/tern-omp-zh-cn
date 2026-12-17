# omp 汉化版「回收版」自建流水线（bundle 级）

当官方汉化仓库**还没发布**某个 omp 版本时（上游已远新于 19.2.1，`tern-omp-zh-cn` 最新 release 仍是 `omp-19.2.1-zh-cn`），
用这里的脚本把最新的**明文 npm dist bundle** 就地汉化并编译成单文件二进制，不必 `bun install` 上游 monorepo。

与另外两条路线的分工：

| 目录 | 路线 | 适用 |
| --- | --- | --- |
| `../omp/` | 就地补丁（18.x 时代的 `cli.js` 替换） | 旧版本 |
| `../omp-src/` | 源码级全量汉化（`git apply` + `build-binary.ts`） | 有完整上游仓库、愿意跑 monorepo 安装 |
| `./` | **bundle 级**（本目录） | 只想要新版本单文件二进制、几分钟出结果 |

## ⚠️ 不要做的事

**不要在被汉化的机器上直接跑 `omp update`。** 它下载的是英文原版 `omp-darwin-arm64`，并覆盖
`~/.omp/omp-zh/<ver>/omp-zh-darwin-arm64`，中文化会静默丢失（你会看到半成品
`omp-zh-darwin-arm64.<ts>.<pid>.0.new`）。

## 前置

- `bun` ≥ 1.4（编译与 AST 改写）
- `gh`（拉词表）或本地已有 `zh-CN-src.json`
- `bun install`（本目录，装 `typescript` 5.x；**注意 `typescript` 7.x 是 tsgo，没有 `typescript.js`**）

## 快速开始

```sh
VER=19.3.0
WORK=~/.omp/work/omp-zh-$VER && mkdir -p "$WORK" && cd "$WORK"

# 1. 取上游明文 bundle（dist/cli.js 是明文，同级 *.zst 是运行时资源）
curl -sSLo pi.tgz "https://registry.npmjs.org/@oh-my-pi/pi-coding-agent/-/pi-coding-agent-$VER.tgz"
mkdir -p pkg && tar xzf pi.tgz -C pkg --strip-components=1
cd pkg && bun install --production          # ~2 min，动态 import 需要

# 2. 资源静态化（否则编译后运行即 ENOENT /$bunfs/root/*.zst）
bun <repo>/omp-bundle/patch-assets.mjs dist/cli.js

# 3. 应用词表（+ 本版本的补充行）
bun <repo>/omp-bundle/patch-zh.mjs dist/cli.js <dict.json> \
    <repo>/omp-bundle/supplemental-$VER.json "$WORK/zh-report.json"

# 3.5 嵌入 @babel/parser（否则用户 TS 扩展全部「Cannot find module」加载失败）
bun <repo>/omp-bundle/patch-runtime-requires.mjs dist/cli.js.zh.js

# 4. 编译（build.sh 自动优先选 cli*.rr.js 入口）
<repo>/omp-bundle/build.sh dist "$WORK/omp-zh-darwin-arm64"
```

词表取哪一份：

- 用 `../omp-src/zh-CN-src.json`（当前已与 19.2.1 release 词表逐字节一致，`sha256 231a7fb3…`）；面向 19.4.x 汉化优先用 `../omp-src/zh-CN-full-19.4.10.json`（25,083 条的 19.4.10 全量主词表；若需 19.4.9 则回退到 `zh-CN-full-19.4.9.json`，25,780 条）。
- 若它落后于最新 release（19.2.1 之前曾停在 19.1.1，两者仅 11k/18k 条重合，覆盖率会从 16.6k 掉到 9.9k 条
  唯一字符串），改用 release 资产：
  `gh release download <最新 tag> -R chengong-art/tern-omp-zh-cn --pattern zh-CN-src.json`

## 原生 addon（必做，否则启动即失败）

编译产物**不嵌入** `pi_natives.<platform>.node`，按下列顺序查找，任一命中即可：

1. `~/.omp/natives/<ver>/pi_natives.darwin-arm64.node`（官方按需安装位置，推荐）
2. `~/.local/bin/…`
3. `$bunfs/native/…`
4. **二进制同目录**

来源：npm 包 `@oh-my-pi/pi-natives-darwin-arm64@<ver>` 自带该文件（`node_modules` 里就有）。
注意 GitHub 的 `releases/latest/download/pi_natives.darwin-arm64.node` 是 **404**，别照报错提示去拉。

## 已踩过的坑

1. **`Bun.build({ files })` 救不了运行时路径**：`readFileSync(resolve(import.meta.dir, "./x.zst"))`
   在编译后指向 `/$bunfs/root/x.zst`，`files` 只对**构建期静态解析**的模块生效。必须把加载点改成
   `import X from "./x.zst" with { type: "file" }`（`patch-assets.mjs` 自动做：5 处）。
2. **引号取错会语法错**：AST 改写时 `quote = src[rawStart]` 拿到的是内容首字符，
   `"xAI OIDC…"` 会变成 `"\xAI OIDC…"`。引号必须取 `src[node.getStart(sf)]`。
3. **汉化二进制里的中文不是 UTF-8**：bun 会输出大写 `\uXXXX` 转义。用 UTF-8 字节搜索会误判「没汉化」。
4. **bundle 里没有文件归属**：`zh-CN-src.json` 的键是「源文件路径」，bundle 拿不到，因此只应用
   **含空格/换行**的条目（单词条目会撞标识符、协议字段、枚举值）。这与 `../omp-src/apply-dict.mjs` 的守卫一致。
5. **新版 help 模板被 `${Z.dim(...)}` 切碎**：整块词表匹配不上，需要按行回灌（`supplemental-<ver>.json`）。
6. **不要就地覆盖已存在的二进制**：bun 产物是 ad-hoc 签名（`flags=0x20002(adhoc,linker-signed)`），
   用 `cp` 覆盖一个已存在的文件后执行会直接 `rc=137`（SIGKILL，无任何输出）。先 `rm` 再 `cp`（新 inode）即可；
   同样的字节拷到别的路径也能跑，说明不是签名坏了而是 AMFI 对旧 inode 的缓存判定。
7. **`import.meta.require(...)` 在编译产物里永远失败**（19.3.0 用户扩展全挂的根因）。
   实测三种形态（最小编译探针）：字面量 `import("@babel/parser")` → 嵌入并可用；
   `import.meta.require("@babel/parser")`（压缩后 `ty`）→ `Cannot find module`，require stack 只有 `/$bunfs/root/<bin>`。
   扩展加载器走同步路径 `function MEf(e,t){let{parse:n}=ty("@babel/parser"),…}`，所以每个 `.ts` 扩展都加载失败。
   修法两件套（`patch-runtime-requires.mjs`）：① 初始化器改成 `globalThis.__OMP_BABEL_PARSER__||ty("@babel/parser")`；
   ② 在被改 bundle 的**第一条 import 位置**插 `import "./<cli>.anchor.js";`，anchor 静态 import `@babel/parser` 并挂到
   `globalThis`。**不要另建 wrapper 入口模块**：Bun 的 `import.meta.main` 随入口变 false，而 cli 尾部是
   `qKt=import.meta.main||process.env.PI_COMPILED==="true"`——wrapper 会让整个 CLI 静默不执行（`--version` 无输出、rc=0）。
8. **`external` 清单里的包在编译产物里同样不可用**：上游 `build.mjs` 把 `@huggingface/transformers`、`fastembed`、
   `onnxruntime-node` 列为 external，本流水线只编 `dist/cli.js`，这些包不在 `node_modules`，用到时才炸（暂未触发）。

## 可复现性

`bun build --compile` **不是逐字节可复现的**：同一输入连编两次，产物有 33 字节不同（内嵌的 outfile 名 +
Mach-O 末尾的 ad-hoc 签名哈希）。所以复现判据是「大小 + `--version`/`--smoke-test`/help 中文占比/PTY 词条」，
不是 sha256；`receipts/<ver>.json` 里的 sha256 只标识**那一次**的产物，用于回滚与传播核对。

## 验收

```sh
BIN=~/.omp/omp-zh/$VER/omp-zh-darwin-arm64
"$BIN" --version        # omp/<ver>
"$BIN" --smoke-test     # smoke-test: ok
python3 <repo>/omp-bundle/pty-zh-probe.py "$BIN" 30     # 中文 TUI（20 组词条）
NO_COLOR=1 "$BIN" --help | grep -c '[一-龥]'            # 中文行占比（19.3.0 实测 91%）
python3 <repo>/omp-bundle/ext-load-probe.py "$BIN" 18   # 扩展加载失败必须为 0（19.3.0 修前 4 个 .ts 全挂）
bun <repo>/omp-bundle/audit-safety.mjs <patched-cli.js> # 不得有 CJK 落进 regex / 比较运算异常位点
```

切换入口用原子替换（旧版本目录保留以便回滚）：

```python
import os, tempfile
from pathlib import Path
link = Path("/opt/homebrew/bin/omp"); new = Path.home()/f".omp/omp-zh/{ver}/omp-zh-darwin-arm64"
with tempfile.TemporaryDirectory(prefix=".omp-cutover-", dir=link.parent) as d:
    t = Path(d)/"omp"; t.symlink_to(new); os.replace(t, link)
```

## 文件

| 文件 | 作用 |
| --- | --- |
| `patch-assets.mjs` | 把 `resolve(import.meta.dir, …)` 的资源加载改成静态 `with { type: "file" }` 导入 |
| `patch-zh.mjs` | 词表 AST 精确替换（`patch-zh.mjs <cli.js> <dict> [supplemental] [report]`） |
| `patch-runtime-requires.mjs` | 把 `ty("@babel/parser")`（`import.meta.require`）改为静态嵌入副本 + 生成 `.anchor.js`（`<cli.zh.js> [--check]`） |
| `supplemental-<ver>.json` | 本版本新增/改动的 help 行手工译文（行级 `en → zh`） |
| `make-supplemental.mjs` | 由 `help-gap.json` 生成 supplemental（`[help-gap.json] [out.json]`，路径相对 CWD） |
| `build.sh` | `bun build --compile` 包装 |
| `census.mjs` | 与旧版 bundle 做字面量差分，统计「共用已译 / 新版未译」 |
| `extract-help-gap.mjs` | 从 `--help` 输出反查未汉化的字面量 |
| `audit-safety.mjs` | 汉化后安全检查（regex 字面量 / `RegExp()` / 比较运算） |
| `pty-zh-probe.py` | PTY 抓中文 TUI 证据 |
| `receipts/<ver>.json` | 每次构建的输入/产物 sha256 与验收数据 |

## 归属

omp 的名称与程序归原作者（[oh-my-pi](https://github.com/can1357/oh-my-pi)）。本目录只包含汉化补丁脚本，
不包含 omp 源码或二进制。**非官方项目。**
