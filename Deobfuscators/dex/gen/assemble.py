"""Assemble a grown container: the anti-tamper compiled into the AST, a larger
constant pool to carry the constants it needs, and a payload that is rebuilt
from the new geometry instead of being fitted into the sample's.

The sample supplies the outer loader text and the constant pool; everything the
program needs that the pool lacks is appended as a real constant, so no
statement in the AST has to do without.
"""
import os
import random
import struct
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

from gen.build import build_stage2, build_stage3, b85, rc4, lrot32, rrot32, pool_xor
from gen import decoder as D
from gen import luac
from gen import template as T
from gen.peel import locals_of

ALPHA = T.ALPHA


def encode_entry(X, J, q, V, pt, keys):
    h = len(pt)
    P = lrot32(keys[V - 1], q) ^ rrot32((X * 93901) & 0xFFFFFFFF, (q % 7) + 1)
    return bytes([J, q, V]) + struct.pack('<I', h) + bytes(pool_xor(pt, P))


def num_pt(v):
    return struct.pack('<d', float(v))


def str_pt(s):
    return s.encode('utf-8', 'surrogateescape')


class GrowPool(D.Pool):
    """Pool that records missing constants instead of failing, for a probe pass."""

    def __init__(self, vals, seed, reserved=()):
        D.Pool.__init__(self, vals, seed, reserved)
        self.need_names = []
        self.need_numbers = []
        self.need_strings = []
        self.need_slots = 0

    def name(self, ident):
        if ident in D.FIXED:
            return D.FIXED[ident]
        if ident not in self.bound and ident not in self.by_value:
            if ident not in self.need_names:
                self.need_names.append(ident)
            return D.FIXED['string']
        try:
            return D.Pool.name(self, ident)
        except KeyError:
            self.need_slots += 1
            return D.FIXED['string']

    def field(self, key):
        if key not in self.by_value:
            if key not in self.need_strings:
                self.need_strings.append(key)
            return 1
        return D.Pool.field(self, key)

    def number(self, v):
        if isinstance(v, float) and v == int(v):
            v = int(v)
        if v not in self.by_value:
            if v not in self.need_numbers:
                self.need_numbers.append(v)
            return 1
        return D.Pool.number(self, v)

    def string(self, s):
        if s not in self.by_value:
            if s not in self.need_strings:
                self.need_strings.append(s)
            return 1
        return D.Pool.string(self, s)


FRESH = 'abcdefghijklmnopqrstuvwxyz'


def fresh_ident(taken, rng):
    while True:
        s = '_' + ''.join(rng.choice(FRESH) for _ in range(6))
        if s not in taken:
            taken.add(s)
            return s


def base91_stage2(stage2, sa, sb, s1, s2, m1, m2, a1, a2):
    total = len(stage2)
    enc = bytearray(total)
    _s1, _s2 = s1, s2
    for bi in range(total):
        _s1 = (_s1 * m1 + a1 + bi * 131 + sa[bi % len(sa)]) & 0xFFFFFFFF
        _s2 = (_s2 * m2 + a2 + bi * 137 + sb[bi % len(sb)]) & 0xFFFFFFFF
        r8 = (_s1 >> 8) & 0xFF
        k = (r8 ^ (_s2 & 0xFF) ^ ((_s1 + _s2) & 0xFF)) & 0xFF
        k = (k ^ ((total * 17 + bi * 13) & 0xFF)) & 0xFF
        enc[bi] = stage2[bi] ^ k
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
    return ''.join(chars)


QUIET = os.environ.get('QUIET_TAMPER') == '1'


def tamper_block(tamper_src):
    """His anti-tamper as a function called first, so a failed guard warns and
    the program still runs.

    QUIET_TAMPER=1 shadows warn inside the guard, which silences his own two
    messages (both the failure notice and the success notice). Off by default:
    his file prints what it prints."""
    return (
        'local function _tamper()\n'
        'local type_ = type\n'
        + ('local warn = function() end\n' if QUIET else '') + tamper_src + '\nend\n'
        'local _tamper_ok = pcall(_tamper)\n'
        'if not _tamper_ok then\n'
        '  pcall(warn, "[DEX] Environment Check Failed")\n'
        'end\n'
    )


def program_source(vals, seed, tamper_src, sa_vals, sb_vals, nums, blob):
    s1, s2, m1, m2, a1, a2, total = nums
    base = D.DECODER % {
        'alpha': vals[D.ALPHA_I], 'blob': blob,
        'sa': D._array(sa_vals), 'sb': D._array(sb_vals),
        's1': s1, 's2': s2, 'm1': m1, 'm2': m2, 'a1': a1, 'a2': a2, 'total': total,
    }
    # the self-test's own failure notice; it reuses the guard's message rather
    # than the sample's string, so a failure is never misread as theirs
    selftest = D._selftest_source(D.CHECKS) + chr(10) + D.RUN_SELFTEST % '[DEX] Environment Check Failed'
    return tamper_block(tamper_src) + selftest + base + chr(10) + D.DECODER_FN + chr(10) + D.TAIL


def assemble(sample_path, stage4_path, out_path, tamper_src, seed=1234, verbose=True):
    src = open(sample_path, encoding='latin-1', newline='').read()
    c = T.parse_container(src)
    n, entries, vals = T.const_map(c)
    keys = c['keys']
    idx = locals_of(c, vals)
    blob_i, total_i = idx[1], idx[10]
    sa = [vals[i] for i in idx[2]]
    sb = [vals[i] for i in idx[3]]
    nums = [vals[i] for i in idx[4:]]

    rng = random.Random(seed)
    stage4 = open(stage4_path, 'rb').read()
    stage3 = build_stage3(stage4, rng).encode()
    stage2 = build_stage2(stage3, rng).encode()
    total = len(stage2)
    blob = base91_stage2(stage2, sa, sb, *nums[:6])

    # the pool as it must be: sample entries, blob regrown, total updated
    pool = []
    for (X, J, q, V, h, pt, off) in entries:
        if X == blob_i:
            pool.append([X, 1, q, V, str_pt(blob)])
        elif X == total_i:
            pool.append([X, 2, q, V, num_pt(total)])
        else:
            pool.append([X, J, q, V, pt])
    vals = dict(vals)
    vals[blob_i] = blob
    vals[total_i] = total
    nums = [vals[i] for i in idx[4:]]

    # probe: which constants does the program need that the pool lacks?
    probe_vals = dict(vals)
    for X, J, q, V, pt in pool:
        probe_vals[X] = struct.unpack('<d', pt)[0] if J == 2 else pt.decode('utf-8', 'surrogateescape')
    src_text = program_source(probe_vals, seed, tamper_src, sa, sb, nums, blob)
    gp = GrowPool(probe_vals, seed, reserved=D.global_names(tamper_src, src_text))
    luac.compile_chunk(src_text, gp)
    added = []
    taken = set(probe_vals.values())
    for name in gp.need_names:
        added.append([None, 1, None, None, str_pt(name)])
        taken.add(name)
    for s in gp.need_strings:
        added.append([None, 1, None, None, str_pt(s)])
        taken.add(s)
    for v in gp.need_numbers:
        added.append([None, 2, None, None, num_pt(v)])
        taken.add(v)
    rng2 = random.Random(seed ^ 0xA11)
    for _ in range(gp.need_slots):
        s = fresh_ident(taken, rng2)
        added.append([None, 1, None, None, str_pt(s)])
    X = n
    for row in added:
        X += 1
        row[0] = X
        row[2] = rng2.randrange(256)
        row[3] = rng2.randrange(1, 17)
    for row in pool + added:
        pass
    all_entries = pool + [[r[0], r[1], r[2], r[3], r[4]] for r in added]
    full_vals = dict(probe_vals)
    for r in added:
        full_vals[r[0]] = struct.unpack('<d', r[4])[0] if r[1] == 2 else r[4].decode('utf-8', 'surrogateescape')

    # real compile against the grown pool
    src_text = program_source(full_vals, seed, tamper_src, sa, sb, nums, blob)
    ast_stmts, ast_plain = luac.compile_chunk(src_text, D.Pool(full_vals, seed))
    ast_src = src_text

    pool_bytes = b''.join(encode_entry(X, J, q, V, pt, keys) for (X, J, q, V, pt) in all_entries)
    Z2 = 4 + len(pool_bytes)
    L2 = len(ast_plain)
    w = c['w']
    trailing = bytes(c['u'][c['Z'] + c['L']:c['Z'] + c['L'] + w])
    while (Z2 + L2 + len(trailing)) % 4:
        trailing += b'\x00'
    key2 = [(keys[i % 16] >> ((i % 4) * 8)) & 0xFF for i in range(16)]
    u2 = struct.pack('<I', len(all_entries)) + pool_bytes + rc4(ast_plain, key2) + trailing
    assert len(u2) == Z2 + L2 + len(trailing), (len(u2), Z2 + L2 + len(trailing))

    a = bytearray(c['a'][:20]) + bytearray(rc4(u2, c['key1']))
    struct.pack_into('<5I', a, 0, c['F'], c['e'], Z2, L2, len(trailing))
    payload = b85(bytes(a))
    out = src[:c['p_start'] + 4] + 'DEX&' + payload + src[c['p_end']:]
    open(out_path, 'w', encoding='latin-1', newline='').write(out)
    if verbose:
        print(f"stage4={len(stage4)} stage2={total} blob={len(blob)} pool={n}->{len(all_entries)} "
              f"Z={c['Z']}->{Z2} L={c['L']}->{L2} w={len(trailing)} payload={len(payload)} file={len(out)}")
        print(f"added {len(gp.need_names)} identifiers, {gp.need_slots} fresh slots, "
              f"{len(gp.need_strings)} strings, {len(gp.need_numbers)} numbers")
    return dict(out=out, ast_src=ast_src, added=added, Z=Z2, L=L2, total=total,
                blob=blob, stage2=stage2, n=n)


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit('usage: python3 gen/assemble.py <input.lua> <out.lua> [seed] [tamper.lua]')
    seed = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else 1234
    tp = sys.argv[4] if len(sys.argv) > 4 else os.path.join(HERE, 'protection', 'anti-tamper-source.lua')
    assemble(os.path.join(HERE, 'template', 'sample-v104.lua'), sys.argv[1], sys.argv[2],
             open(tp, encoding='latin-1').read(), seed=seed)
