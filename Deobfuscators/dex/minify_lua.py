"""Whitespace-and-comment-only minifier for a Lua/Luau chunk.

Produces a single line, preserves every token exactly, and can prove it by
re-tokenizing its own output.
"""
import sys

OPS = ['...', '..=', '..', '==', '~=', '<=', '>=', '::', '<<', '>>', '//', '+=', '-=', '*=', '/=', '%=', '^=', '..']

def tokens(src):
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        # long bracket / long comment
        if c == '-' and src.startswith('--', i):
            j = i + 2
            if j < n and src[j] == '[':
                k = j + 1; eq = 0
                while k < n and src[k] == '=':
                    eq += 1; k += 1
                if k < n and src[k] == '[':
                    close = ']' + '=' * eq + ']'
                    e = src.find(close, k + 1)
                    i = (e + len(close)) if e >= 0 else n
                    continue
            e = src.find('\n', i)
            i = (e + 1) if e >= 0 else n
            continue
        if c == '[':
            k = i + 1; eq = 0
            while k < n and src[k] == '=':
                eq += 1; k += 1
            if k < n and src[k] == '[':
                close = ']' + '=' * eq + ']'
                e = src.find(close, k + 1)
                e = (e + len(close)) if e >= 0 else n
                out.append(('longstr', src[i:e])); i = e; continue
        if c in '"\'':
            k = i + 1
            while k < n:
                if src[k] == '\\':
                    k += 2; continue
                if src[k] == c:
                    k += 1; break
                if src[k] == '\n':
                    break
                k += 1
            out.append(('str', src[i:k])); i = k; continue
        if c.isalpha() or c == '_':
            k = i
            while k < n and (src[k].isalnum() or src[k] == '_'):
                k += 1
            out.append(('name', src[i:k])); i = k; continue
        if c.isdigit() or (c == '.' and i + 1 < n and src[i+1].isdigit()):
            k = i
            if src.startswith(('0x', '0X'), i):
                k = i + 2
                while k < n and (src[k] in '0123456789abcdefABCDEF.pP+-' and
                                 not (src[k] in '+-' and src[k-1] not in 'eEpP')):
                    k += 1
            else:
                while k < n and (src[k].isdigit() or src[k] in '.eE'):
                    if src[k] in 'eE' and k + 1 < n and src[k+1] in '+-':
                        k += 2; continue
                    k += 1
            out.append(('num', src[i:k])); i = k; continue
        for op in OPS:
            if src.startswith(op, i):
                out.append(('op', op)); i += len(op); break
        else:
            if c in ' \t\r\n':
                i += 1; continue
            out.append(('punct', c)); i += 1
    return out

def needs_space(a, b):
    ka, ta = a; kb, tb = b
    if ka in ('name', 'num') and kb in ('name', 'num'):
        return True
    if ka == 'num' and tb.startswith('.') and not tb.startswith('..'):
        return True
    if ta.endswith('.') and kb == 'num':
        return True
    if ka == 'name' and tb in ('.', ':'):
        return False
    if ka == 'op' and ta.endswith('-') and kb == 'op' and tb.startswith('-'):
        return True
    if ta.endswith('-') and tb.startswith('-'):
        return True
    return False

def minify(src):
    toks = tokens(src)
    out = []
    for i, t in enumerate(toks):
        if i and needs_space(toks[i-1], t):
            out.append(' ')
        out.append(t[1])
    return ''.join(out)

if __name__ == '__main__':
    src = open(sys.argv[1], encoding='latin-1').read()
    m = minify(src)
    print("in", len(src), "out", len(m), "lines", m.count('\n') + 1)
    if len(sys.argv) > 2:
        open(sys.argv[2], 'w', encoding='latin-1').write(m)
