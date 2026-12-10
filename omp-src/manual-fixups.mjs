#!/usr/bin/env bun
// Idempotent manual-domain fixups: the corrections string-translation cannot carry.
// Each fixup: named, anchored, idempotent (skips when already applied or anchor absent).
// Domains: (1) regex literal bilingual pairing, (2) logic exemptions, (3) message rewrites.
// Anchors failing on a new upstream version = the fixup needs review — reported, never silently dropped.
import { readFileSync, writeFileSync, existsSync } from 'fs';

const repo = process.argv[2] || process.cwd();
const results = [];

function patch(rel, name, fn) {
  const path = `${repo}/${rel}`;
  if (!existsSync(path)) { results.push({ name, status: 'file-missing', rel }); return; }
  let s = readFileSync(path, 'utf8');
  const r = fn(s);
  if (r === 'already') { results.push({ name, status: 'already', rel }); return; }
  if (r === null) { results.push({ name, status: 'ANCHOR-MISS', rel }); return; }
  writeFileSync(path, r);
  results.push({ name, status: 'applied', rel });
}

function extendOnce(s, anchor, extension, alreadyMark) {
  if (s.includes(alreadyMark)) return 'already';
  if (!s.includes(anchor)) return null;
  return s.replace(anchor, anchor + extension);
}

// ── 1. error classifier bilingual pairing (round-8 domain) ─────────────────
patch('packages/ai/src/error/flags.ts', 'transient-transport-zh', s =>
  extendOnce(s,
    'stream stall|no error details in response',
    '|首个事件时超时|等待首个事件|流停滞|等待下一个事件',
    '首个事件时超时'));

patch('packages/ai/src/error/flags.ts', 'timeout-pattern-zh', s =>
  extendOnce(s,
    '\\bstream stall(?:ed|s|ing)?\\b',
    '|超时|流停滞',
    '|超时|流停滞/'));

patch('packages/ai/src/error/flags.ts', 'envelope-zh', s =>
  extendOnce(s,
    'const TRANSIENT_ENVELOPE_PATTERN = /anthropic stream envelope error:',
    '|Anthropic 流包络错误',
    'Anthropic 流包络错误/i'));

patch('packages/ai/src/error/flags.ts', 'stream-drop-zh', s =>
  extendOnce(s,
    'socket disconnected before secure tls connection',
    '|流在收到(?:终止响应事件（messageStop）|finish_reason)?前关闭',
    '终止响应事件（messageStop）|finish_reason)?前关闭/i'));

patch('packages/ai/src/error/flags.ts', 'stream-parse-truncation-zh', s =>
  extendOnce(s,
    'eof while parsing|truncated',
    '|JSON 输入意外结束|未终结的字符串|解析时遇到 EOF',
    'JSON 输入意外结束|未终结的字符串'));

patch('packages/ai/src/error/flags.ts', 'stream-parse-diagnostic-zh', s => {
  if (s.includes('eof while parsing|JSON 输入意外结束)/i;')) return 'already';
  const anchor = 'unexpected eof|eof while parsing)/i;';
  if (!s.includes(anchor)) return null;
  // insert the zh alternative INSIDE the group, before its closing paren
  return s.replace(anchor, 'unexpected eof|eof while parsing|JSON 输入意外结束)/i;');
});

patch('packages/ai/src/error/flags.ts', 'provider-finish-zh', s =>
  extendOnce(s,
    'finish_reason:\\s*error)\\b',
    '|服务商返回了错误 finish_reason',
    '服务商返回了错误 finish_reason'));

// ── 2. placeholder exemption (isOpaqueStatusBody invariant) ────────────────
patch('packages/ai/src/error/rate-limit.ts', 'opaque-placeholder-exemption', s => {
  if (s.includes('服务商返回了带内')) return 'already';
  const anchor = 'export function isOpaqueStatusBody(message: string): boolean {';
  if (!s.includes(anchor)) return null;
  return s.replace(anchor, anchor + '\n\t// zh-CN fixup: our own in-band placeholder is informative prose on purpose;\n\t// the opaque-429 rotation judgement must never be triggered by wording of ours.\n\tif (/in-band provider error|服务商返回了带内/.test(message)) return false;');
});

// ── 3. retry budget message rewrite ────────────────────────────────────────
patch('packages/coding-agent/src/session/turn-recovery.ts', 'retry-budget-zh', s => {
  if (s.includes('重试预算已耗尽')) return 'already';
  const en = '`Retry budget exhausted after ${attempt} ${attempt === 1 ? "retry" : "retries"}: ${terminalError}`';
  if (!s.includes(en)) return null;
  return s.replace(en, '`重试预算已耗尽（${attempt} 次重试后）：${terminalError}`');
});

patch('packages/coding-agent/src/session/turn-recovery.ts', 'reserve-preflight-zh', s => {
  if (s.includes('预留策略为 fail-closed（')) return 'already';
  // upstream en form (main) and half-zh form (19.4.10 manual tree) both rewrite to full zh
  const forms = [
    '`${USAGE_PREFLIGHT_BLOCKED_PREFIX} ${condition} for ${currentSelector}; reserve policy is fail-closed.`',
    '`${USAGE_PREFLIGHT_BLOCKED_PREFIX} ${condition}；预留策略为 fail-closed。${currentSelector}; reserve policy is fail-closed.`',
  ];
  for (const en of forms) {
    if (s.includes(en)) return s.replace(en, '`${USAGE_PREFLIGHT_BLOCKED_PREFIX} ${condition}；预留策略为 fail-closed（${currentSelector}）。`');
  }
  return null;
});

let counts = { applied: 0, already: 0, 'ANCHOR-MISS': 0, 'file-missing': 0 };
for (const r of results) counts[r.status]++;
console.log('manual-fixups:', JSON.stringify(counts));
for (const r of results) if (r.status === 'ANCHOR-MISS' || r.status === 'file-missing') console.log(' !!', r.status, r.name, r.rel);
if (counts['ANCHOR-MISS']) process.exit(2);
