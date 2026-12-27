"""Template build: keep the sample's line 3 byte for byte, replace only the
payload body, and pad inside the container so the payload keeps the sample's
character count.

The sample's own loader and AST stay untouched; the constant pool keeps its
layout, and only the blob entry and the `total` constant change value.
"""
import os, random, re, struct, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from gen.build import build_stage2, build_stage3, b85, rc4, lrot32, rrot32, pool_xor, u32

SAMPLE = os.path.join(HERE, 'template', 'sample-v104.lua')
ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+,-./:;<=>?@[]^_`{|}~'


def _unescape(st):
    out, i = [], 0
    while i < len(st):
        if st[i] == '\\' and i + 1 < len(st):
            c = st[i + 1]
            if c == 'n':
                out.append('\n')
            elif c == 'r':
                out.append('\r')
            elif c == 't':
                out.append('\t')
            elif c.isdigit():
                j = i + 1
                while j < min(i + 4, len(st)) and st[j].isdigit():
                    j += 1
                out.append(chr(int(st[i + 1:j])))
                i = j
                continue
            else:
                out.append(c)
            i += 2
        else:
            out.append(st[i])
            i += 1
    return ''.join(out)


def parse_container(src):
    p_start = src.find('[==[')
    p_end = src.rfind(']==],')
    body = src[p_start + 4:p_end]
    assert body.startswith('DEX&')
    outer = src[:p_start + 4] + src[p_end:]
    m = re.search(r"\{(\[\"(?:\\.|[^\"])*\"\]=\"(?:\\.|[^\"])*\"(?:,\[\"(?:\\.|[^\"])*\"\]=\"(?:\\.|[^\"])*\"){9})\}", outer)
    repl = {_unescape(km.group(1)): _unescape(km.group(2))
            for km in re.finditer(r"\[\"((?:\\.|[^\"])*)\"\]=\"((?:\\.|[^\"])*)\"", m.group(1))}
    wb = ''.join(repl.get(c, c) for c in body[4:])
    a = bytearray((len(wb) // 5) * 4)
    for i in range(0, len(wb) // 5 * 5, 5):
        v = ((ord(wb[i]) - 38) * 52200625 + (ord(wb[i + 1]) - 38) * 614125 +
             (ord(wb[i + 2]) - 38) * 7225 + (ord(wb[i + 3]) - 38) * 85 + (ord(wb[i + 4]) - 38))
        struct.pack_into('<I', a, (i // 5) * 4, v)
    F, e, Z, L, w = struct.unpack_from('<5I', a, 0)
    keys = None
    for km in re.finditer(r"_[A-Z0-9_]+=\{(\d+(?:,\d+){15})\}", outer):
        c = [int(x) for x in km.group(1).split(',')]
        if (c[0] ^ c[1]) & 0xFFFFFFFF == F:
            keys = c
    key1 = [((keys[i] ^ (e >> ((i % 4) * 8))) & 0xFFFFFFFF) & 0xFF for i in range(16)]
    U = Z + L + w
    u = rc4(a[20:20 + U], key1)
    return dict(src=src, p_start=p_start, p_end=p_end, body=body, a=a, F=F, e=e, Z=Z, L=L, w=w,
                keys=keys, key1=key1, u=u)


def pool_entries(u, Z):
    """[(X, J, q, V, h, plaintext_bytes, offset)]"""
    n = struct.unpack_from('<I', u, 0)[0]
    out = []
    H = 4
    for X in range(1, n + 1):
        J, q, V = u[H], u[H + 1], u[H + 2]
        h = struct.unpack_from('<I', u, H + 3)[0]
        P = lrot32(keys_g[V - 1], q) ^ rrot32((X * 93901) & 0xFFFFFFFF, (q % 7) + 1)
        ct = bytes(u[H + 7:H + 7 + h])
        out.append((X, J, q, V, h, bytes(pool_xor(ct, P)), H))
        H += 7 + h
    return n, out, H


keys_g = None


def const_map(container):
    """index -> plaintext for every pool entry, plus the locals order."""
    global keys_g
    keys_g = container['keys']
    n, entries, end = pool_entries(container['u'], container['Z'])
    vals = {}
    for (X, J, q, V, h, pt, off) in entries:
        if J == 2:
            v = struct.unpack('<d', pt)[0]
            if v % 1 == 0 and -2 ** 53 < v < 2 ** 53:
                v = int(v)
            vals[X] = v
        else:
            vals[X] = pt.decode('utf-8', 'surrogateescape')
    return n, entries, vals


def build(inp_path, out_path, sample_path=SAMPLE, seed=1234, tamper_path=None):
    src = open(sample_path, encoding='latin-1', newline='').read()
    c = parse_container(src)
    n, entries, vals = const_map(c)
    # the eleven locals, in the order the AST declares them
    from gen.peel import locals_of
    idx = locals_of(c, vals)
    alpha_i, blob_i = idx[0], idx[1]
    sa_i, sb_i = idx[2], idx[3]
    s1_i, s2_i, m1_i, m2_i, a1_i, a2_i, total_i = idx[4:]
    alpha = vals[alpha_i]
    sa = [vals[i] for i in sa_i]
    sb = [vals[i] for i in sb_i]
    s1, s2, m1, m2, a1, a2 = [vals[i] for i in (s1_i, s2_i, m1_i, m2_i, a1_i, a2_i)]
    blob_len = len(vals[blob_i])

    rng = random.Random(seed)
    stage4 = open(inp_path, 'rb').read()
    stage3 = build_stage3(stage4, rng).encode()
    stage2 = build_stage2(stage3, rng).encode()
    import os
    if os.environ.get('PAD_STAGE2'):
        target = int(vals[total_i])
        if len(stage2) < target:
            stage2 = stage2 + b'\n--' + b'x' * (target - len(stage2) - 3)
            assert len(stage2) == target, (len(stage2), target)
    total = len(stage2)

    # stage-1 stream with the sample's own parameters
    enc = bytearray(total)
    _s1, _s2 = s1, s2
    for bi in range(total):
        _s1 = (_s1 * m1 + a1 + bi * 131 + sa[bi % len(sa)]) & 0xFFFFFFFF
        _s2 = (_s2 * m2 + a2 + bi * 137 + sb[bi % len(sb)]) & 0xFFFFFFFF
        r8 = (_s1 >> 8) & 0xFF
        k = (r8 ^ (_s2 & 0xFF) ^ ((_s1 + _s2) & 0xFF)) & 0xFF
        k = (k ^ ((total * 17 + bi * 13) & 0xFF)) & 0xFF
        enc[bi] = stage2[bi] ^ k
    blob = ''.join(ALPHA[v % 91] for v in [])  # placeholder
    # base91 encode
    pad = (-len(enc)) % 4
    d = bytes(enc) + b'\x00' * pad
    chars = []
    for i in range(0, len(d), 4):
        v = struct.unpack_from('>I', d, i)[0]
        digs = []
        for _ in range(5):
            digs.append(v % 91)
            v //= 91
        chars.extend(ALPHA[x] for x in reversed(digs))
    blob = ''.join(chars)
    assert len(blob) <= blob_len, (len(blob), blob_len)
    blob = blob + ALPHA[0] * (blob_len - len(blob))

    # rebuild the pool: replace the blob entry and the total constant in place
    u = bytearray(c['u'])
    for (X, J, q, V, h, pt, off) in entries:
        if X == blob_i:
            new = blob.encode()
        elif X == total_i:
            if os.environ.get('TOTAL_MODE') == 'keep':
                continue
            new = struct.pack('<d', float(total))
        else:
            continue
        assert len(new) == h, (X, len(new), h)
        P = lrot32(c['keys'][V - 1], q) ^ rrot32((X * 93901) & 0xFFFFFFFF, (q % 7) + 1)
        u[off + 7:off + 7 + h] = pool_xor(new, P)
    # our own stage-1 decoder program, generated and compiled per build
    from gen.decoder import build_ast
    key2 = [(c['keys'][i % 16] >> ((i % 4) * 8)) & 0xFF for i in range(16)]
    ast_plain, ast_src = build_ast(
        vals, seed, c['L'],
        [vals[i] for i in idx[2]], [vals[i] for i in idx[3]], [vals[i] for i in idx[4:]])
    assert len(ast_plain) == c['L'], (len(ast_plain), c['L'])
    u[c['Z']:c['Z'] + c['L']] = rc4(ast_plain, key2)

    a = bytearray(c['a'])
    a[20:20 + c['Z'] + c['L'] + c['w']] = rc4(bytes(u), c['key1'])
    payload = b85(bytes(a))
    assert len(payload) == len(c['body']) - 4, (len(payload), len(c['body']) - 4)
    out = src[:c['p_start'] + 4] + 'DEX&' + payload + src[c['p_end']:]
    if tamper_path:
        # minify to a single line (comments and whitespace only) and carry it as a
        # field of the table, so the body still opens with `return setmetatable({`
        sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        from minify_lua import minify, tokens
        raw = open(tamper_path, encoding='latin-1', newline='').read()
        assert tokens(raw) == tokens(minify(raw)), 'minifier changed the token stream'
        field = ',[201]=(function()' + minify(raw) + 'end)(),Bs=function('
        assert out.count(',Bs=function(') == 1
        out = out.replace(',Bs=function(', field, 1)
    open(out_path, 'w', encoding='latin-1', newline='').write(out)
    print(f"stage4={len(stage4)} stage2={total} blob={len(blob)}/{blob_len} payload={len(payload)} file={len(out)}")
    return out_path


if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else SAMPLE,
          int(sys.argv[4]) if len(sys.argv) > 4 else 1234)
