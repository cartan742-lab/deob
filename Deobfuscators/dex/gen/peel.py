"""Recover the eleven stage-1 locals from the sample's AST.

Self-contained: no dependency outside this tree. The container holds the AST as
RC4 ciphertext at [Z, Z+L) inside the buffer `u`; the stage-1 prefix opens with
eleven single-name assignments whose right-hand sides are a constant or a table
of constants. This module decrypts, reads the AST, and returns those eleven
values in declaration order.
"""
import struct


def _rc4(data, key):
    sbox = list(range(256))
    j = 0
    kl = len(key)
    for i in range(256):
        j = (j + sbox[i] + key[i % kl]) & 0xFF
        sbox[i], sbox[j] = sbox[j], sbox[i]
    out = bytearray(len(data))
    x = y = 0
    for idx, b in enumerate(data):
        x = (x + 1) & 0xFF
        y = (y + sbox[x]) & 0xFF
        sbox[x], sbox[y] = sbox[y], sbox[x]
        out[idx] = b ^ sbox[(sbox[x] + sbox[y]) & 0xFF]
    return out


class _Reader:
    def __init__(self, buf, pos):
        self.buf = buf
        self.pos = pos

    def u8(self):
        v = self.buf[self.pos]
        self.pos += 1
        return v

    def u32(self):
        v = struct.unpack_from('<I', self.buf, self.pos)[0]
        self.pos += 4
        return v

    def block(self):
        return [self.stmt() for _ in range(self.u32())]

    def lhs(self):
        t = self.u8()
        if t == 1:
            return (1, self.u32())
        if t == 2:
            return (2, self.expr(), self.u32())
        return (3, self.expr(), self.expr())

    def stmt(self):
        t = self.u8()
        if t == 1:
            return (1, [self.u32() for _ in range(self.u8())],
                    [self.expr() for _ in range(self.u8())])
        if t == 2:
            return (2, [self.lhs() for _ in range(self.u8())],
                    [self.expr() for _ in range(self.u8())])
        if t == 3:
            return (3, self.u8(), self.lhs(), self.expr())
        if t == 4:
            path = self.u8()
            target = self.u32() if path == 1 else self.lhs()
            params = [self.u32() for _ in range(self.u8())]
            vararg = self.u8() == 1
            return (4, path, target, params, vararg, self.block())
        if t == 5:
            branches = [(self.expr(), self.block()) for _ in range(self.u8())]
            alt = self.block() if self.u8() == 1 else None
            return (5, branches, alt)
        if t == 6:
            return (6, self.expr(), self.block())
        if t == 7:
            return (7, self.block(), self.expr())
        if t == 8:
            var = self.u32()
            start, limit = self.expr(), self.expr()
            step = self.expr() if self.u8() == 1 else None
            return (8, var, start, limit, step, self.block())
        if t == 9:
            return (9, [self.u32() for _ in range(self.u8())],
                    [self.expr() for _ in range(self.u8())], self.block())
        if t == 10:
            return (10, [self.expr() for _ in range(self.u8())])
        if t in (11, 12):
            return (t,)
        if t == 13:
            return (13, self.block())
        if t == 14:
            return (14, self.expr())
        return (15, self.u32())

    def expr(self):
        t = self.u8()
        if t in (20, 22):
            return (t,)
        if t == 21:
            return (21, self.u8() == 1)
        if t in (23, 24):
            return (t, self.u32())
        if t == 25:
            return (25, self.u8(), self.expr())
        if t == 26:
            return (26, self.u8(), self.expr(), self.expr())
        if t == 27:
            branches = [(self.expr(), self.expr()) for _ in range(self.u8())]
            return (27, branches, self.expr())
        if t == 28:
            params = [self.u32() for _ in range(self.u8())]
            vararg = self.u8() == 1
            return (28, params, vararg, self.block())
        if t == 29:
            fields = []
            for _ in range(self.u32()):
                ft = self.u8()
                if ft == 1:
                    fields.append((1, self.expr()))
                elif ft == 2:
                    fields.append((2, self.u32(), self.expr()))
                else:
                    fields.append((3, self.expr(), self.expr()))
            return (29, fields)
        if t == 30:
            return (30, self.expr(), self.u32())
        if t == 31:
            return (31, self.expr(), self.expr())
        if t == 32:
            callee = self.expr()
            return (32, callee, [self.expr() for _ in range(self.u8())])
        if t == 33:
            receiver = self.expr()
            method = self.u32()
            return (33, receiver, method, [self.expr() for _ in range(self.u8())])
        return (34, self.expr())


def read_ast(buf, start):
    return _Reader(buf, start).block()


def locals_of(container, vals):
    u = bytearray(container['u'])
    z, l = container['Z'], container['L']
    key = [(container['keys'][i % 16] >> ((i % 4) * 8)) & 0xFF for i in range(16)]
    u[z:z + l] = _rc4(u[z:z + l], key)
    seq = []
    for st in read_ast(u, z):
        if st[0] == 1 and len(st[1]) == 1 and len(st[2]) == 1:
            rhs = st[2][0]
            if rhs[0] == 23:
                seq.append(('const', rhs[1]))
            elif rhs[0] == 29 and len(rhs[1]) > 0:
                seq.append(('table', [f[1][1] for f in rhs[1]]))
    start = next(i for i, (k, v) in enumerate(seq)
                 if k == 'const' and isinstance(vals.get(v), str) and len(vals[v]) == 91)
    out = [v for k, v in seq[start:start + 11]]
    assert len(out) == 11, out
    return out
