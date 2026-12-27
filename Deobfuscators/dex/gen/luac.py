"""Our own compiler: a Lua subset -> the format's binary AST.

The format carries a serialized syntax tree, not opcodes. This module lexes and
parses a Lua subset and emits the tree in the format's node numbering:

  statements  1 local, 2 assign, 4 function, 5 if, 6 while, 8 numeric for,
              10 return (multi), 13 do, 14 return (single)
  expressions 20 nil, 21 bool, 22 vararg, 23 string const, 24 name/number const,
              25 unary, 26 binary, 28 function, 29 table, 30 index (const key),
              31 index (expr key), 32 call, 33 method call, 34 paren

Every identifier, number and string is an index into the constant pool, so the
compiler is handed the pool and refuses any literal the pool cannot supply.
"""

import struct

# ---- node tags -------------------------------------------------------------
ST_LOCAL, ST_ASSIGN, ST_FUNC, ST_IF, ST_WHILE, ST_FORNUM = 1, 2, 4, 5, 6, 8
ST_RETURN, ST_DO, ST_RETURN1 = 10, 13, 14
ST_ASSIGN_OP, ST_REPEAT, ST_FORIN = 3, 7, 9
COMPOUND = frozenset({'+=', '-=', '*=', '/=', '//=', '%=', '^=', '..='})
E_NIL, E_BOOL, E_VARARG, E_STR, E_NAME, E_UN, E_BIN = 20, 21, 22, 23, 24, 25, 26
E_FUNC, E_TABLE, E_IDXK, E_IDX, E_CALL, E_METHOD, E_PAREN = 28, 29, 30, 31, 32, 33, 34
E_IFEXPR = 27

BINOP = {'or': 16, 'and': 15, '<': 11, '>': 13, '<=': 12, '>=': 14,
         '~=': 10, '==': 9, '..': 8, '+': 1, '-': 2, '*': 3, '/': 4,
         '//': 5, '%': 6, '^': 7}
UNOP = {'not': 1, '-': 2, '#': 3}
# left binding power; right-associative operators use bp-1 as their right bp
PREC = {'or': 1, 'and': 2, '<': 3, '>': 3, '<=': 3, '>=': 3, '~=': 3, '==': 3,
        '..': 8, '+': 9, '-': 9, '*': 10, '/': 10, '//': 10, '%': 10, '^': 12}
RIGHT = {'..', '^'}

KEYWORDS = {'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for',
            'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat',
            'return', 'then', 'true', 'until', 'while'}


class CompileError(Exception):
    pass


# ---- lexer -----------------------------------------------------------------
def lex(src):
    toks, i, n = [], 0, len(src)
    while i < n:
        ch = src[i]
        if ch in ' \t\r\n':
            i += 1
            continue
        if src.startswith('--', i):
            j = src.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if ch.isalpha() or ch == '_':
            j = i
            while j < n and (src[j].isalnum() or src[j] == '_'):
                j += 1
            word = src[i:j]
            toks.append(('kw' if word in KEYWORDS else 'name', word))
            i = j
            continue
        if ch.isdigit():
            j = i
            while j < n and (src[j].isdigit() or src[j] == '.'):
                j += 1
            if j < n and src[j] in 'eE':
                k = j + 1
                if k < n and src[k] in '+-':
                    k += 1
                while k < n and src[k].isdigit():
                    k += 1
                j = k
            text = src[i:j]
            val = float(text) if ('.' in text or 'e' in text or 'E' in text) else int(text)
            toks.append(('num', val))
            i = j
            continue
        if ch in '"\'':
            quote, j, buf = ch, i + 1, []
            while j < n and src[j] != quote:
                if src[j] == '\\':
                    nxt = src[j + 1]
                    buf.append({'n': '\n', 't': '\t', 'r': '\r', '\\': '\\',
                                '"': '"', "'": "'"}.get(nxt, nxt))
                    j += 2
                else:
                    buf.append(src[j])
                    j += 1
            toks.append(('str', ''.join(buf)))
            i = j + 1
            continue
        for op in ('...', '..=', '//=', '+=', '-=', '*=', '/=', '%=', '^=',
                   '..', '==', '~=', '<=', '>=', '//'):
            if src.startswith(op, i):
                toks.append(('op', op))
                i += len(op)
                break
        else:
            if ch in '+-*/%^#<>=(){}[];:,.~&|':
                toks.append(('op', ch))
                i += 1
            else:
                raise CompileError('unexpected character %r' % ch)
    toks.append(('eof', None))
    return toks


# ---- parser ----------------------------------------------------------------
class Parser:
    def __init__(self, src, pool):
        self.toks = lex(src)
        self.i = 0
        self.pool = pool

    # token helpers
    def peek(self, k=0):
        return self.toks[self.i + k]

    def next(self):
        tok = self.toks[self.i]
        self.i += 1
        return tok

    def check(self, kind, value=None):
        tok = self.peek()
        return tok[0] == kind and (value is None or tok[1] == value)

    def accept(self, kind, value=None):
        if self.check(kind, value):
            return self.next()
        return None

    def expect(self, kind, value=None):
        tok = self.next()
        if tok[0] != kind or (value is not None and tok[1] != value):
            raise CompileError('expected %s %r, got %r' % (kind, value, tok))
        return tok

    # entry
    def parse_chunk(self):
        block = self.parse_block()
        self.expect('eof')
        return block

    def parse_block(self):
        stmts = []
        while True:
            tok = self.peek()
            if tok[0] == 'eof' or (tok[0] == 'kw' and tok[1] in
                                   ('end', 'else', 'elseif', 'until')):
                return stmts
            if self.accept('op', ';'):
                continue
            stmt = self.parse_statement()
            if stmt is not None:
                stmts.append(stmt)
                if stmt[0] in (ST_RETURN, ST_RETURN1):
                    return stmts

    def parse_statement(self):
        tok = self.peek()
        if tok[0] == 'kw':
            word = tok[1]
            if word == 'local':
                self.next()
                if self.check('kw', 'function'):
                    self.next()
                    name = self.expect('name')[1]
                    fn = self.parse_funcbody()
                    return (ST_FUNC, 1, self.pool.name(name), fn[1], fn[2], fn[3])
                names = [self.expect('name')[1]]
                while self.accept('op', ','):
                    names.append(self.expect('name')[1])
                exprs = []
                if self.accept('op', '='):
                    exprs = self.parse_exprlist()
                return (ST_LOCAL, [self.pool.name(x) for x in names], exprs)
            if word == 'if':
                self.next()
                branches, alt = [], None
                cond = self.parse_expr()
                self.expect('kw', 'then')
                branches.append((cond, self.parse_block()))
                while self.accept('kw', 'elseif'):
                    cond = self.parse_expr()
                    self.expect('kw', 'then')
                    branches.append((cond, self.parse_block()))
                if self.accept('kw', 'else'):
                    alt = self.parse_block()
                self.expect('kw', 'end')
                return (ST_IF, branches, alt)
            if word == 'while':
                self.next()
                cond = self.parse_expr()
                self.expect('kw', 'do')
                body = self.parse_block()
                self.expect('kw', 'end')
                return (ST_WHILE, cond, body)
            if word == 'for':
                self.next()
                names = [self.expect('name')[1]]
                while self.accept('op', ','):
                    names.append(self.expect('name')[1])
                if self.accept('kw', 'in'):
                    iters = self.parse_exprlist()
                    self.expect('kw', 'do')
                    body = self.parse_block()
                    self.expect('kw', 'end')
                    return (ST_FORIN, [self.pool.name(x) for x in names], iters, body)
                if len(names) != 1:
                    raise CompileError('numeric for takes exactly one variable')
                var = names[0]
                self.expect('op', '=')
                start = self.parse_expr()
                self.expect('op', ',')
                limit = self.parse_expr()
                step = self.parse_expr() if self.accept('op', ',') else None
                self.expect('kw', 'do')
                body = self.parse_block()
                self.expect('kw', 'end')
                return (ST_FORNUM, self.pool.name(var), start, limit, step, body)
            if word == 'do':
                self.next()
                body = self.parse_block()
                self.expect('kw', 'end')
                return (ST_DO, body)
            if word == 'return':
                self.next()
                exprs = []
                if not (self.check('eof') or self.check('kw', 'end')
                        or self.check('kw', 'else') or self.check('kw', 'elseif')):
                    exprs = self.parse_exprlist()
                return (ST_RETURN, exprs)
            if word == 'break':
                self.next()
                return ('break',)
            if word == 'repeat':
                self.next()
                body = self.parse_block()
                self.expect('kw', 'until')
                return (ST_REPEAT, body, self.parse_expr())
            raise CompileError('unsupported keyword %r' % word)
        # assignment or call
        target = self.parse_prefixexp()
        if self.peek()[0] == 'op' and self.peek()[1] in COMPOUND:
            op = self.next()[1]
            return (ST_ASSIGN_OP, BINOP[op[:-1]], self.to_lhs(target), self.parse_expr())
        if self.check('op', '=') or self.check('op', ','):
            targets = [self.to_lhs(target)]
            while self.accept('op', ','):
                targets.append(self.to_lhs(self.parse_prefixexp()))
            self.expect('op', '=')
            return (ST_ASSIGN, targets, self.parse_exprlist())
        # the format has no call-statement node: keep the call, discard the value
        self.stmt_counter = getattr(self, 'stmt_counter', 0) + 1
        scratch = self.pool.name('_stmt%d' % self.stmt_counter)
        return (ST_LOCAL, [scratch], [target])

    def parse_prefixexp(self):
        tok = self.next()
        if tok[0] == 'name':
            return self.parse_suffixes((E_NAME, self.pool.name(tok[1])))
        if tok[0] == 'op' and tok[1] == '(':
            inner = self.parse_expr()
            self.expect('op', ')')
            return self.parse_suffixes((E_PAREN, inner))
        raise CompileError('expected a name or ( at start of statement, got %r' % (tok,))

    def to_lhs(self, node):
        if node[0] == E_NAME:
            return (1, node[1])
        if node[0] == E_IDXK:
            return (2, node[1], node[2])
        if node[0] == E_IDX:
            return (3, node[1], node[2])
        raise CompileError('cannot assign to %r' % (node,))

    def parse_exprlist(self):
        out = [self.parse_expr()]
        while self.accept('op', ','):
            out.append(self.parse_expr())
        return out

    def parse_funcbody(self):
        self.expect('op', '(')
        params = []
        vararg = False
        if not self.check('op', ')'):
            while True:
                if self.accept('op', '...'):
                    vararg = True
                    break
                params.append(self.pool.name(self.expect('name')[1]))
                if not self.accept('op', ','):
                    break
        self.expect('op', ')')
        body = self.parse_block()
        self.expect('kw', 'end')
        return (E_FUNC, params, vararg, body)

    def parse_expr(self, min_bp=0):
        tok = self.next()
        if tok[0] == 'num':
            # tag 23 is a literal constant (string or number); tag 24 is a name
            left = (E_STR, self.pool.number(tok[1]))
        elif tok[0] == 'str':
            left = (E_STR, self.pool.string(tok[1]))
        elif tok[0] == 'kw':
            if tok[1] == 'nil':
                left = (E_NIL,)
            elif tok[1] in ('true', 'false'):
                left = (E_BOOL, tok[1] == 'true')
            elif tok[1] == 'function':
                left = self.parse_funcbody()
            elif tok[1] == 'not':
                left = (E_UN, UNOP['not'], self.parse_expr(11))
            elif tok[1] == 'if':
                branches = []
                cond = self.parse_expr()
                self.expect('kw', 'then')
                branches.append((cond, self.parse_expr()))
                while self.accept('kw', 'elseif'):
                    cond = self.parse_expr()
                    self.expect('kw', 'then')
                    branches.append((cond, self.parse_expr()))
                self.expect('kw', 'else')
                left = (E_IFEXPR, branches, self.parse_expr())
            else:
                raise CompileError('unexpected keyword %r in expression' % tok[1])
        elif tok[0] == 'op':
            if tok[1] == '...':
                left = (E_VARARG,)
            elif tok[1] in ('-', '#'):
                left = (E_UN, UNOP[tok[1]], self.parse_expr(11))
            elif tok[1] == '(':
                inner = self.parse_expr()
                self.expect('op', ')')
                left = self.parse_suffixes((E_PAREN, inner))
            elif tok[1] == '{':
                left = self.parse_table_body(True)
            else:
                raise CompileError('unexpected operator %r' % tok[1])
        elif tok[0] == 'name':
            left = self.parse_suffixes((E_NAME, self.pool.name(tok[1])))
        else:
            raise CompileError('unexpected token %r' % (tok,))
        while True:
            tok = self.peek()
            if tok[0] in ('op', 'kw') and tok[1] in PREC:
                bp = PREC[tok[1]]
                if bp <= min_bp:
                    break
                self.next()
                right = self.parse_expr(bp - 1 if tok[1] in RIGHT else bp)
                left = (E_BIN, BINOP[tok[1]], left, right)
                continue
            break
        return left

    def parse_suffixes(self, node):
        while True:
            if self.accept('op', '.'):
                key = self.expect('name')[1]
                node = (E_IDXK, node, self.pool.field(key))
            elif self.accept('op', '['):
                key = self.parse_expr()
                self.expect('op', ']')
                node = (E_IDX, node, key)
            elif self.accept('op', ':'):
                method = self.expect('name')[1]
                args = self.parse_args()
                node = (E_METHOD, node, self.pool.field(method), args)
            elif self.check('op', '(') or self.check('op', '{') or self.check('str'):
                node = (E_CALL, node, self.parse_args())
            else:
                return node

    def parse_args(self):
        if self.check('op', '{'):
            return [self.parse_table_body()]
        if self.check('str'):
            return [(E_STR, self.pool.string(self.next()[1]))]
        self.expect('op', '(')
        args = []
        if not self.check('op', ')'):
            args = self.parse_exprlist()
        self.expect('op', ')')
        return args

    def parse_table_body(self, opened=False):
        if not opened:
            self.expect('op', '{')
        fields = []
        while not self.check('op', '}'):
            if self.accept('op', '['):
                key = self.parse_expr()
                self.expect('op', ']')
                self.expect('op', '=')
                fields.append((3, key, self.parse_expr()))
            elif self.check('name') and self.peek(1) == ('op', '='):
                key = self.next()[1]
                self.next()
                fields.append((2, self.pool.field(key), self.parse_expr()))
            else:
                fields.append((1, self.parse_expr()))
            if not self.accept('op', ','):
                break
        self.expect('op', '}')
        return (E_TABLE, fields)


# ---- serializer ------------------------------------------------------------
def u32(v):
    return struct.pack('<I', v & 0xFFFFFFFF)


def ser_block(block):
    return u32(len(block)) + b''.join(ser_stmt(s) for s in block)


def ser_lhs(t):
    if t[0] == 1:
        return b'\x01' + u32(t[1])
    if t[0] == 2:
        return b'\x02' + ser_expr(t[1]) + u32(t[2])
    return b'\x03' + ser_expr(t[1]) + ser_expr(t[2])


def ser_stmt(s):
    k = s[0]
    if k == ST_LOCAL:
        return b'\x01' + bytes([len(s[1])]) + b''.join(u32(x) for x in s[1]) \
            + bytes([len(s[2])]) + b''.join(ser_expr(e) for e in s[2])
    if k == ST_ASSIGN:
        return b'\x02' + bytes([len(s[1])]) + b''.join(ser_lhs(t) for t in s[1]) \
            + bytes([len(s[2])]) + b''.join(ser_expr(e) for e in s[2])
    if k == ST_FUNC:
        return b'\x04' + bytes([s[1]]) + u32(s[2]) + bytes([len(s[3])]) \
            + b''.join(u32(p) for p in s[3]) + bytes([1 if s[4] else 0]) + ser_block(s[5])
    if k == ST_IF:
        out = b'\x05' + bytes([len(s[1])])
        for cond, block in s[1]:
            out += ser_expr(cond) + ser_block(block)
        out += bytes([1]) + ser_block(s[2]) if s[2] is not None else bytes([0])
        return out
    if k == ST_WHILE:
        return b'\x06' + ser_expr(s[1]) + ser_block(s[2])
    if k == ST_FORNUM:
        out = b'\x08' + u32(s[1]) + ser_expr(s[2]) + ser_expr(s[3])
        out += (bytes([1]) + ser_expr(s[4])) if s[4] is not None else bytes([0])
        return out + ser_block(s[5])
    if k == ST_RETURN:
        return b'\x0a' + bytes([len(s[1])]) + b''.join(ser_expr(e) for e in s[1])
    if k == ST_DO:
        return b'\x0d' + ser_block(s[1])
    if k == ST_RETURN1:
        return b'\x0e' + ser_expr(s[1])
    if k == 3:
        return b'\x03' + bytes([s[1]]) + ser_lhs(s[2]) + ser_expr(s[3])
    if k == 7:
        return b'\x07' + ser_block(s[1]) + ser_expr(s[2])
    if k == 9:
        out = b'\x09' + bytes([len(s[1])]) + b''.join(u32(v) for v in s[1])
        out += bytes([len(s[2])]) + b''.join(ser_expr(e) for e in s[2])
        return out + ser_block(s[3])
    if k == 12:
        return b'\x0c'
    if k == 15:
        return b'\x0f' + u32(s[1])
    if k == 'break' or k == 11:
        return b'\x0b'
    if k == 'callstmt':
        raise CompileError('a bare call statement has no node in this format; '
                           'assign its result instead')
    raise CompileError('cannot serialize statement %r' % (k,))


def ser_expr(e):
    k = e[0]
    if k == E_NIL:
        return b'\x14'
    if k == E_BOOL:
        return b'\x15' + bytes([1 if e[1] else 0])
    if k == E_VARARG:
        return b'\x16'
    if k == E_STR:
        return b'\x17' + u32(e[1])
    if k == E_NAME:
        return b'\x18' + u32(e[1])
    if k == E_UN:
        return b'\x19' + bytes([e[1]]) + ser_expr(e[2])
    if k == E_BIN:
        return b'\x1a' + bytes([e[1]]) + ser_expr(e[2]) + ser_expr(e[3])
    if k == E_IFEXPR:
        out = b'\x1b' + bytes([len(e[1])])
        for cond, value in e[1]:
            out += ser_expr(cond) + ser_expr(value)
        return out + ser_expr(e[2])
    if k == E_FUNC:
        return b'\x1c' + bytes([len(e[1])]) + b''.join(u32(p) for p in e[1]) \
            + bytes([1 if e[2] else 0]) + ser_block(e[3])
    if k == E_TABLE:
        out = b'\x1d' + u32(len(e[1]))
        for f in e[1]:
            if f[0] == 1:
                out += b'\x01' + ser_expr(f[1])
            elif f[0] == 2:
                out += b'\x02' + u32(f[1]) + ser_expr(f[2])
            else:
                out += b'\x03' + ser_expr(f[1]) + ser_expr(f[2])
        return out
    if k == E_IDXK:
        return b'\x1e' + ser_expr(e[1]) + u32(e[2])
    if k == E_IDX:
        return b'\x1f' + ser_expr(e[1]) + ser_expr(e[2])
    if k == E_CALL:
        return b'\x20' + ser_expr(e[1]) + bytes([len(e[2])]) \
            + b''.join(ser_expr(a) for a in e[2])
    if k == E_METHOD:
        return b'\x21' + ser_expr(e[1]) + u32(e[2]) + bytes([len(e[3])]) \
            + b''.join(ser_expr(a) for a in e[3])
    if k == E_PAREN:
        return b'\x22' + ser_expr(e[1])
    raise CompileError('cannot serialize expression %r' % (k,))


def compile_chunk(src, pool):
    """Compile Lua source to serialized AST bytes plus the statement list."""
    stmts = Parser(src, pool).parse_chunk()
    return stmts, ser_block(stmts)
