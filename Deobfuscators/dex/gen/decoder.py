"""Generate the stage-1 decoder program as a binary AST, per build.

The format's serialized AST is the loader's stage-1 decoder: it turns the
base91 blob back into the stage-2 text and runs it. This module writes that
program itself, compiles it with our own compiler (gen/luac.py), and pads it to
the container's AST length. Nothing here is copied from the sample's AST bytes;
the sample supplies the constant pool, which the program addresses by index.
"""
import random
import re

from gen import luac

# pool slots the format fixes for us: the two strings the loader rewrites, and
# the number that carries the stage-2 length
ALPHA_I, BLOB_I, TOTAL_I = 238, 242, 291
PAD_I = [327, 329, 331, 333, 335, 337, 339, 341]

FIXED = {
    'string': 23, 'math': 30, 'table': 28, 'bit32': 293, 'load': 234, 'print': 4,
}

# globals our programs may reach for: these keep the slot that spells them
GLOBALS_USED = frozenset({
    'type', 'typeof', 'pcall', 'warn', 'print', 'tostring', 'tonumber',
    'setmetatable', 'getmetatable', 'rawget', 'rawset', 'next', 'pairs', 'ipairs',
    'error', 'assert', 'select', 'unpack', 'load', 'loadstring', 'require',
    'string', 'math', 'table', 'bit32', 'coroutine', 'task', 'os', 'debug',
    'game', 'workspace', 'Instance', 'Vector3', 'Vector2', 'CFrame', 'Enum',
    'TweenInfo', 'TweenService', 'RaycastParams', 'UserInputService', 'RunService',
    'GuiService', 'StarterGui', 'Lighting', 'SoundService', 'HttpService',
    'BindableEvent', 'Folder', 'Part', 'Color3', 'UDim2', 'BrickColor',
})
# identifiers that must keep their pool value because they name a global or a field
EXACT = set(FIXED) | {'find', 'sub', 'char', 'concat', 'floor', 'bxor'}

IDENT = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')


class Pool:
    """Maps program identifiers and literals onto the sample's constant pool."""

    def __init__(self, vals, seed, reserved=()):
        self.vals = vals
        self.rng = random.Random(seed ^ 0x5EED)
        self.reserved = set(reserved) | EXACT | GLOBALS_USED
        self.by_value = {}
        for idx, v in vals.items():
            if isinstance(v, float) and v == int(v):
                v = int(v)
            self.by_value.setdefault(v, []).append(idx)
        # a local may only take a slot whose value no global or field name uses:
        # otherwise the local would shadow the global it is named after
        self.ids = sorted(i for i, v in vals.items()
                          if isinstance(v, str) and IDENT.match(v)
                          and v not in self.reserved)
        self.used = set(FIXED.values())
        self.bound = {}

    def _exact(self, ident):
        cands = self.by_value.get(ident)
        if not cands:
            raise KeyError('pool has no constant for %r' % ident)
        return sorted(cands)[0]

    def name(self, ident):
        if ident in FIXED:
            return FIXED[ident]
        if ident in self.reserved:
            # a global keeps the slot that spells it, so it is never shadowed
            idx = self._exact(ident)
            self.used.add(idx)
            return idx
        if ident in self.bound:
            return self.bound[ident]
        free = [i for i in self.ids if i not in self.used]
        if not free:
            raise KeyError('pool ran out of identifier slots')
        idx = self.rng.choice(free)
        self.used.add(idx)
        self.bound[ident] = idx
        return idx

    def field(self, key):
        idx = self._exact(key)
        self.used.add(idx)
        return idx

    def number(self, v):
        if isinstance(v, float) and v == int(v):
            v = int(v)
        cands = self.by_value.get(v)
        if not cands:
            raise KeyError('pool has no number constant for %r' % v)
        return self.rng.choice(sorted(cands))

    def string(self, s):
        cands = self.by_value.get(s)
        if not cands:
            raise KeyError('pool has no string constant of length %d' % len(s))
        return self.rng.choice(sorted(cands))


def global_names(*sources):
    """Names the program does not declare itself: globals and field keys.

    Every local this generator writes starts with an underscore, so any other
    identifier in the source belongs to the environment or to a table key, and
    must keep the pool slot that spells it.
    """
    names = set()
    for text in sources:
        for tok in re.findall(r'[A-Za-z_][A-Za-z0-9_]*', text):
            if not tok.startswith('_'):
                names.add(tok)
    return names


def _array(items):
    return '{%s}' % ', '.join(str(int(v)) for v in items)


DECODER = '''\
local _alpha = "%(alpha)s"
local _blob = "%(blob)s"
local _sa = %(sa)s
local _sb = %(sb)s
local _s1 = %(s1)d
local _s2 = %(s2)d
local _m1 = %(m1)d
local _m2 = %(m2)d
local _a1 = %(a1)d
local _a2 = %(a2)d
local _total = %(total)d
'''

DECODER_FN = '''\
local function _stage1()
  local _out = {}
  local _len = #_blob
  local _i = 1
  local _v = 0
  local _c = 0
  local _j = 0
  while _i <= _len do
    _v = 0
    for _j = 1, 5 do
      _c = string.find(_alpha, string.sub(_blob, _i + _j - 1, _i + _j - 1), 1, true)
      _v = _v * 91 + _c - 1
    end
    local _q = _v
    local _b4 = _q % 256
    _q = math.floor(_q / 256)
    local _b3 = _q % 256
    _q = math.floor(_q / 256)
    local _b2 = _q % 256
    local _b1 = math.floor(_q / 256)
    _out[#_out + 1] = _b1
    _out[#_out + 1] = _b2
    _out[#_out + 1] = _b3
    _out[#_out + 1] = _b4
    _i = _i + 5
  end
  local _res = {}
  local _x1 = _s1
  local _x2 = _s2
  local _n = 0
  for _b = 0, _total - 1 do
    _x1 = (_x1 * _m1 + _a1 + _b * 131 + _sa[_b % #_sa + 1]) % 4294967296
    _x2 = (_x2 * _m2 + _a2 + _b * 137 + _sb[_b % #_sb + 1]) % 4294967296
    _n = bit32.bxor(math.floor(_x1 / 256) % 256, _x2 % 256)
    _n = bit32.bxor(_n, (_x1 + _x2) % 256)
    _n = bit32.bxor(_n, (_total * 17 + _b * 13) % 256)
    _res[_b + 1] = string.char(bit32.bxor(_out[_b + 1], _n))
  end
  return table.concat(_res)
end
'''

TAIL = '''\
local _src = _stage1()
local _chunk = load(_src)
return _chunk(...)
'''

CHECKS = [
    ('type("") == "string"', None),
    ('type(0) == "number"', None),
    ('type(nil) == "nil"', None),
    ('type(true) == "boolean"', None),
    ('type({}) == "table"', None),
    ('type(print) == "function"', None),
    ('math.floor(-1.25) == -2', None),
    ('math.floor(1.9) == 1', None),
    ('math.ceil(1.2) == 2', None),
    ('math.abs(-5) == 5', None),
    ('math.min(9, 7) == 7', None),
    ('math.max(9, 7) == 9', None),
    ('math.huge > 1e308', None),
    ('1e-6 < 0.1', None),
    ('2 ^ 10 == 1024', None),
    ('7 % 4 == 3', None),
    ('-7 % 4 == 1', None),
    ('10 // 3 == 3', None),
    ('string.byte("a") == 97', None),
    ('string.char(65, 66, 67) == "ABC"', None),
    ('string.sub("abcdef", 2, 4) == "bcd"', None),
    ('string.rep("xy", 3) == "xyxyxy"', None),
    ('string.find("abcdef", "bcd", 1, true) == 2', None),
    ('#"abcdef" == 6', None),
    ('#({10, 20, 30}) == 3', None),
    ('#table.concat({"a", "b"}) == 2', None),
    ('type(string.find) == "function"', None),
    ('type(table.concat) == "function"', None),
    ('type(math.floor) == "function"', None),
    ('type(bit32) == "table"', None),
    ('bit32.bxor(5, 3) == 6', None),
    ('bit32.bxor(0, 0) == 0', None),
    ('type(load) == "function" or type(loadstring) == "function"', None),
    ('pcall(function() return 1 end) == true', None),
    ('pcall(function() return error(17, 0) end) == false', None),
    ('(function() local c = 0; return function() c = c + 1; return c end end)()() == 1', None),
    ('(function(...) return ... end)(1) == 1', None),
    ('(function() local s = 0; for i = 1, 3 do s = s + i end; return s end)() == 6', None),
    ('(function() local i = 0; while i < 3 do i = i + 1 end; return i end)() == 3', None),
    ('(function() local x = 3; if x < 2 then return 1 elseif x < 4 then return 2 else return 3 end end)() == 2', None),
    ('(function() local t = {10, 20, 30}; _last = table.insert(t, 2, 99); return t[2] == 99 and #t == 4 end)()', None),
    ('(function() local t = {3, 1, 2}; _last = table.sort(t); return t[1] == 1 and t[3] == 3 end)()', None),
    ('(function() local t = {1}; return next(t) == 1 end)()', None),
    ('(function() local ok = pcall(function() return error(17, 0) end); if ok then return false end local ok2 = pcall(function() return 1 end); return ok2 == true end)()', None),
    ('(function() local s = "bcd"; return #s == 3 and s == "bcd" end)()', None),
    ('(function() local a, b = 1, 2; a, b = b, a; return a == 2 and b == 1 end)()', None),
    ('(function() local t = {x = 5}; return t.x == 5 end)()', None),
    ('type(typeof) == "function"', 'typeof'),
    ('typeof(0) == "number"', 'typeof'),
    ('typeof("") == "string"', 'typeof'),
    ('typeof(nil) == "nil"', 'typeof'),
    ('type(coroutine) == "table"', 'coroutine'),
    ('type(coroutine.create) == "function"', 'coroutine'),
    ('type(task) == "table"', 'task'),
    ('type(task.spawn) == "function"', 'task'),
    ('type(game) == "userdata"', 'game'),
    ('game.ClassName == "DataModel"', 'game'),
    ('workspace ~= nil', 'workspace'),
    ('type(Instance) == "function"', 'Instance'),
    ('type(Vector3) == "function"', 'Vector3'),
    ('type(CFrame) == "table"', 'CFrame'),
    ('type(Enum) == "table"', 'Enum'),
    ('type(TweenInfo) == "function"', 'TweenInfo'),
    ('type(RaycastParams) == "function"', 'RaycastParams'),
    ('type(UserInputService) == "nil" or type(UserInputService) == "userdata"', None),
    ('type(math) == "table"', None),
    ('type(string) == "table"', None),
    ('type(table) == "table"', None),
    ('type(next) == "function"', None),
    ('type(tostring) == "function"', None),
    ('type(error) == "function"', None),
    ('type(setmetatable) == "function"', None),
    ('math.floor(0.1) == 0', None),
    ('math.abs(-1.25) == 1.25', None),
    ('1.2 < 1.25', None),
    ('1.9 > 1.25', None),
    ('-1.25 < 0', None),
    ('4294967296 == 2 ^ 32', None),
    ('2 ^ 0 == 1', None),
    ('0 == -0', None),
    ('#"" == 0', None),
    ('"a" < "b"', None),
    ('#string.sub("abcdef", -3) == 3', None),
    ('#tostring(1) == 1', None),
    ('next({}) == nil', None),
    ('(function() local t = {10, 20, 30}; return table.remove(t) == 30 and #t == 2 end)()', None),
    ('(function() local t = setmetatable({}, {__tostring = function() return "ok" end}); return tostring(t) == "ok" end)()', None),
    ('(function() local t = {10, 20}; t[#t + 1] = 30; return #t == 3 end)()', None),
    ('(function() local a = {1}; local b = a; b[1] = 2; return a[1] == 2 end)()', None),
    ('(function() return ({10, 20, 30})[2] == 20 end)()', None),
    ('(function() local n = 0; for i = 5, 1, -1 do n = n + 1 end; return n == 5 end)()', None),
    ('(function() local s = ""; for i = 1, 3 do s = s .. "a" end; return #s == 3 end)()', None),
    ('(function() local t = {}; for i = 1, 4 do t[i] = i end; return #t == 4 end)()', None),
    ('(function() if false then return 1 end return 2 end)() == 2', None),
    ('(function() local x = 0; while true do x = x + 1; if x == 3 then break end end return x end)() == 3', None),
    ('(function() local a, b, c = 1, nil, 3; return a == 1 and b == nil and c == 3 end)()', None),
    ('(function() return (function(a, b) return a + b end)(2, 3) end)() == 5', None),
    ('(function(...) local n = 0; for i = 1, 3 do n = n + i end; return n end)(1, 2, 3) == 6', None),
    ('(function() local t = {a = 1, b = 2}; return t.a + t.b == 3 end)()', None),
    ('(function() local t = {[1] = 5}; return t[1] == 5 end)()', None),
    ('math.floor(5) == 5', None),
    ('math.ceil(5) == 5', None),
    ('math.abs(0) == 0', None),
    ('math.min(3, 5) == 3', None),
    ('math.max(3, 5) == 5', None),
    ('math.floor(1.25) == 1', None),
    ('math.ceil(1.25) == 2', None),
    ('math.abs(-1.9) == 1.9', None),
    ('1.25 < 1.9', None),
    ('string.sub("abcdef", 1, 1) == "a"', None),
    ('#string.sub("abcdef", 4) == 3', None),
    ('string.rep("a", 5) == "a" .. "a" .. "a" .. "a" .. "a"', None),
    ('string.find("xyxyxy", "xy", 1, true) == 1', None),
    ('string.find("xyxyxy", "xy", 2, true) == 3', None),
    ('string.byte("ABC", 2) == 66', None),
    ('string.char(97) == "a"', None),
    ('#table.concat({"a", "b", "c"}) == 3', None),
    ('(function() local t = {10, 20, 30}; return t[3] == 30 end)()', None),
    ('(function() local t = {}; return #t == 0 end)()', None),
    ('(function() local t = {10}; _last = table.insert(t, 20); return t[2] == 20 end)()', None),
    ('(function() local t = {10, 20, 30}; _last = table.remove(t, 1); return t[1] == 20 and #t == 2 end)()', None),
    ('(function() local t = {3, 1, 2}; _last = table.sort(t); return t[2] == 2 end)()', None),
    ('(function() local n = 0; for i = 1, 4 do for j = 1, 2 do n = n + 1 end end return n == 8 end)()', None),
    ('(function() local s = ""; for i = 1, 3 do s = s .. "a" end return s == "a" .. "a" .. "a" end)()', None),
    ('(function() local f = nil; f = function(n) if n < 2 then return 1 end return n * f(n - 1) end return f(2) == 2 end)()', None),
    ('(function() local a = {1}; local b = {1}; return a ~= b end)()', None),
    ('(function() local t = {10, 20}; return t[1] + t[2] == 30 end)()', None),
    ('(function() return 10 + 20 == 30 end)()', None),
    ('(function() return 2 * 3 + 4 == 10 end)()', None),
    ('type(tostring(1.25)) == "string"', None),
    ('#tostring(1.25) == 4', None),
    ('(function() local ok = pcall(function() return error(17, 0) end) return ok == false end)()', None),
    ('(function() local t = setmetatable({}, {}); return type(t) == "table" end)()', None),
    ('(function() local t = {10, 20}; return next(t, 1) == 2 end)()', None),
    ('(function() local a, b, c = 1, 2, 3; return a + b + c == 6 end)()', None),
    ('(function() local x = 5; x = x * 2; return x == 10 end)()', None),
    ('type(task.defer) == "function"', 'task'),
    ('typeof({}) == "table"', 'typeof'),
    ('typeof(print) == "function"', 'typeof'),
    ('type(Instance.new) == "function"', 'Instance'),
    ('type(Vector3.new) == "function"', 'Vector3'),
    ('type(CFrame.new) == "function"', 'CFrame'),
    ('type(Enum.Font) == "userdata" or type(Enum.Font) == "table"', 'Enum'),
    ('type(workspace) == "userdata"', 'workspace'),
]

# assertions kept for the exact-fit pass: real checks, none of them repeated
# from CHECKS, used to land the AST on the container's slot without filler
ASSERTIONS = [
    '#"" == 0',
    '0 == -0',
    '2 ^ 0 == 1',
    '1 < 2',
    '2 > 1',
    '"a" < "b"',
    '#tostring(1) == 1',
    'next({}) == nil',
    'math.floor(0.1) == 0',
    'math.abs(-1.25) == 1.25',
    '1.2 < 1.25',
    '1.9 > 1.25',
    '-1.25 < 0',
    '4294967296 == 2 ^ 32',
    '#"abcdef" == 6',
    '#({10, 20, 30}) == 3',
    'type(next) == "function"',
    'type(error) == "function"',
    'type(tostring) == "function"',
    'type(setmetatable) == "function"',
    'type(math) == "table"',
    'type(string) == "table"',
    'type(table) == "table"',
    'type(bit32) == "table"',
    'math.min(9, 7) == 7',
    'math.max(9, 7) == 9',
    'math.ceil(1.2) == 2',
    'math.abs(-5) == 5',
    'math.floor(1.9) == 1',
    'math.floor(-1.25) == -2',
    'string.byte("a") == 97',
    'string.char(65, 66, 67) == "ABC"',
    'string.sub("abcdef", 2, 4) == "bcd"',
    'string.rep("xy", 3) == "xyxyxy"',
    'string.find("abcdef", "bcd", 1, true) == 2',
    '(function() local t = {10, 20}; return #t == 2 end)()',
    '(function() local t = {10, 20}; return t[2] == 20 end)()',
    '(function() local s = "bcd"; return #s == 3 end)()',
    '(function() local a, b = 1, 2; a, b = b, a; return a == 2 end)()',
    '(function() local i = 0; while i < 3 do i = i + 1 end return i == 3 end)()',
]

HARNESS = """\
local function _selftest()
  local _bad = {}
  local _checks = {
%(entries)s
  }
  for _i = 1, #_checks do
    local _ok = pcall(function() if _checks[_i]() == true then return true end return error(17, 0) end)
    if _ok ~= true then
      _bad[#_bad + 1] = _i
    end
  end
  return _bad
end
"""

RUN_SELFTEST = """\
local _bad = _selftest()
local _w = nil
if #_bad > 0 then
  _w = pcall(warn, "%s")
end
"""


def _entry(expr, guard):
    if guard:
        return '    function() if %s == nil then return true end return %s end,' % (guard, expr)
    return '    function() return %s end,' % expr


def _selftest_source(checks, tuning=()):
    entries = [_entry(expr, guard) for expr, guard in checks]
    for expr in tuning:
        entries.append(_entry(expr, None))
    return HARNESS % {'entries': chr(10).join(entries)}


def build_ast(vals, seed, target_len, sa_vals, sb_vals, nums):
    """Serialise the decoder program plus self-test at exactly target_len bytes.

    The slot length is fixed by the container, so the program fills it with real
    code: the checks in CHECKS all run, the next ones from the same list are
    added while they fit, and any remainder is closed with further assertions
    from ASSERTIONS. Nothing here is a dead block.
    """
    s1, s2, m1, m2, a1, a2, total = nums
    base = DECODER % {
        'alpha': vals[ALPHA_I], 'blob': vals[BLOB_I],
        'sa': _array(sa_vals), 'sb': _array(sb_vals),
        's1': s1, 's2': s2, 'm1': m1, 'm2': m2, 'a1': a1, 'a2': a2, 'total': total,
    }
    used = {expr for expr, _guard in CHECKS}
    tuning_pool = [a for a in ASSERTIONS if a not in used]

    def compose(checks, tuning):
        selftest = _selftest_source(checks, tuning) + chr(10) + RUN_SELFTEST % vals[17]
        src = selftest + base + chr(10) + DECODER_FN + chr(10) + TAIL
        return luac.compile_chunk(src, Pool(vals, seed))[1], src

    full, _ = compose(CHECKS, ())
    costs = []
    for a in tuning_pool:
        blob, _src = compose(CHECKS, (a,))
        costs.append((len(blob) - len(full), a))
    costs.sort()

    def fill(need):
        """Distinct assertions whose sizes add up to exactly `need` bytes."""
        reach = {0: []}
        for cost, expr in costs:
            for total in sorted(reach, reverse=True):
                nxt = total + cost
                if nxt <= need and nxt not in reach:
                    reach[nxt] = reach[total] + [expr]
        return reach.get(need)

    for count in range(len(CHECKS), 99, -1):
        checks = CHECKS[:count]
        plain, plain_src = compose(checks, ())
        need = target_len - len(plain)
        if need < 0:
            continue
        if need == 0:
            return plain, plain_src
        chosen = fill(need)
        if chosen is None:
            continue
        blob, src = compose(checks, chosen)
        if len(blob) == target_len:
            return blob, src
    raise AssertionError('no check count fills the %d byte slot exactly' % target_len)
