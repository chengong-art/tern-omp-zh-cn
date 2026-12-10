import sys

def fix_template(src, start):
    """scan template literal starting at index start (src[start]=='`').
    returns (end_index_after_backtick, edits) where edits = list of (pos, newchar)."""
    # recursive descent: template text vs ${ interpolation } which can contain nested templates
    edits = []
    i = start + 1
    n = len(src)
    # stack entries: ('fw', pos) | ('ascii', pos) — parens in template TEXT only
    # interpolation depth tracked by braces
    parens = []
    def scan_text(pos):
        """scan template text until ` or ${ ; returns position of delimiter"""
        nonlocal i
        out = []
        while pos < n:
            c = src[pos]
            if c == '\\':
                pos += 2
                continue
            if c == '`':
                return pos, 'close'
            if c == '$' and pos + 1 < n and src[pos+1] == '{':
                return pos, 'interp'
            if c == '（':
                parens.append(('fw', pos))
            elif c == '(':
                parens.append(('ascii', pos))
            elif c == ')':
                # close innermost unmatched
                for k in range(len(parens) - 1, -1, -1):
                    if parens[k][0] == 'ascii':
                        del parens[k]
                        break
                    if parens[k][0] == 'fw':
                        del parens[k]
                        edits.append((pos, '）'))
                        break
            elif c == '）':
                for k in range(len(parens) - 1, -1, -1):
                    if parens[k][0] == 'fw':
                        del parens[k]
                        break
            pos += 1
        return pos, 'eof'
    pos = start + 1
    while pos < n:
        pos, kind = scan_text(pos)
        if kind in ('close', 'eof'):
            return pos + 1, edits
        # interpolation: skip balanced braces, nested templates recurse
        depth = 1
        pos += 2
        while pos < n and depth:
            c = src[pos]
            if c == '\\':
                pos += 2; continue
            if c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
            elif c == '`':
                end, nested_edits = fix_template(src, pos)
                edits.extend(nested_edits)
                pos = end
                continue
            pos += 1
    return pos, edits

def process(src):
    edits = []
    i = 0
    n = len(src)
    in_str = None
    while i < n:
        c = src[i]
        if in_str:
            if c == '\\':
                i += 2; continue
            if c == in_str:
                in_str = None
            i += 1; continue
        if c in ('"', "'"):
            in_str = c
            i += 1; continue
        if c == '`':
            end, ed = fix_template(src, i)
            edits.extend(ed)
            i = end
            continue
        if c == '/' and i + 1 < n and src[i+1] == '/':
            j = src.find('\n', i)
            i = n if j < 0 else j
            continue
        i += 1
    out = list(src)
    for pos, ch in edits:
        out[pos] = ch
    return ''.join(out), len(edits)

# self-tests
cases = [
    # (input, expected_output, expect_changed)
    ('throw new Error(`x（y`);', 'throw new Error(`x（y`);', False),  # no close at all — untouched
    ('throw new Error(`x（y)`);', 'throw new Error(`x（y）`);', True),  # classic splice
    ('const a = `${b ? `（c${d})` : ""}`;', 'const a = `${b ? `（c${d}）` : ""}`;', True),  # nested inner template
    ('const a = `（${f(x)})`;', 'const a = `（${f(x)}）`;', True),  # interpolation with ascii parens inside braces must not confuse
    ('const a = `text`; fn(x);', 'const a = `text`; fn(x);', False),
    ('`a（b` + `c）d`', '`a（b` + `c）d`', False),  # pair across concatenation — leave alone
]
ok = True
for inp, exp, ch in cases:
    got, cnt = process(inp)
    status = "PASS" if got == exp else "FAIL"
    if got != exp: ok = False
    print(f"{status}: {inp!r} -> {got!r} (edits={cnt})")
print("ALL PASS" if ok else "FAILURES PRESENT")
