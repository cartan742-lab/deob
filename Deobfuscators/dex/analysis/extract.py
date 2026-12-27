"""Pull the plaintext AST and the constant pool out of a built file.

    python3 analysis/extract.py out.lua ast.bin consts.lua

Writes the decrypted AST bytes and a Lua table of the pool, which is what
analysis/interp.lua needs to execute the program the file carries.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gen.template import parse_container, const_map
from gen.peel import _rc4


def lua_quote(value):
    if isinstance(value, (int, float)):
        return repr(value)
    out = ['"']
    for ch in value:
        code = ord(ch)
        if ch == '"':
            out.append('\\"')
        elif ch == '\\':
            out.append('\\\\')
        elif ch == '\n':
            out.append('\\n')
        elif 32 <= code < 127:
            out.append(ch)
        else:
            out.append('\\%03d' % code)
    out.append('"')
    return ''.join(out)


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    src = open(sys.argv[1], encoding='latin-1', newline='').read()
    c = parse_container(src)
    n, entries, vals = const_map(c)
    u = bytearray(c['u'])
    z, l = c['Z'], c['L']
    key = [(c['keys'][i % 16] >> ((i % 4) * 8)) & 0xFF for i in range(16)]
    ast = _rc4(u[z:z + l], key)
    with open(sys.argv[2], 'wb') as fh:
        fh.write(bytes(ast))
    with open(sys.argv[3], 'w') as fh:
        fh.write('return {\n')
        for i in sorted(vals):
            fh.write('  [%d]=%s,\n' % (i, lua_quote(vals[i])))
        fh.write('}\n')
    print('ast %d bytes, %d constants' % (len(ast), len(vals)))


if __name__ == '__main__':
    main()
