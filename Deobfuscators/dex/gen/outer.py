"""Outer scaffolding for the v1.0.4-shaped file: the setmetatable table, its
dead fields, and the loader that decodes this container and runs the payload.

Shape rules: the body opens with `return setmetatable({[k]=function(_A,o,W,x)`
and closes with `end},{}):Bs()(...);`; numeric keys are a sparse shuffled set;
every internal name is four random capitals plus two digits; no whitespace run
longer than two characters.
"""
import random, string

LET = string.ascii_uppercase


class Names:
    def __init__(self, rng):
        self.rng = rng
        self.used = set()

    def __call__(self):
        while True:
            n = '_' + ''.join(self.rng.choice(LET) for _ in range(4)) + f'{self.rng.randrange(0, 100):02d}'
            if n not in self.used:
                self.used.add(n)
                return n


def loader_body(KB, KP, KD, nm, BK=None):
    """Lua that expands the dictionary, decodes the container, and runs the payload."""
    v = {k: nm() for k in
         ['wb', 'ex', 'di', 'pa', 'a', 'bi', 'i', 'c', 'vv', 'kk', 'hh', 'zz', 'll', 'ww', 'uu',
          'k1', 'buf', 'nc', 'cn', 'h', 'x', 'j', 'q', 'vk', 'pv', 'sv', 'by', 'pp', 'out',
          'al', 'bl', 'sa', 'sb', 's1', 's2', 'm1', 'm2', 'a1', 'a2', 'tt', 'am', 'p3', 'sh', 'kbtab',
          'r8', 'key', 'byte', 'src', 'f8', 'b32', 'b8', 'rl', 'rr', 'rc', 'rd8', 'rd32',
          'expr', 'stmt', 'block', 'seq', 'pos', 'vals', 't8', 't32', 't', 'n', 'fld', 'ft',
          'args', 'idx', 'node', 'names', 'exprs', 'cc', 'ee', 'load', 'kbs', 'u8', 'ii', 'nn',
          'bb', 'bcr', 'bwu', 'bru']}
    kb = '{' + ','.join(str(k) for k in KB) + '}'
    L = []
    A = L.append
    A(f'Bs=function({v["kbs"]})')
    A(f'local {v["kbtab"]}={kb}')
    A(f'local {v["pa"]}={v["kbs"]}[{KP}]:sub(5)')
    A(f'local {v["bcr"]}={v["kbs"]}[{BK["create"]}]')
    A(f'local {v["bwu"]}={v["kbs"]}[{BK["writeu8"]}]')
    A(f'local {v["bru"]}={v["kbs"]}[{BK["readu8"]}]')
    A(f'local {v["di"]}={v["kbs"]}[{KD}]')
    A(f'local {v["wb"]}={KB and ""}')  # placeholder removed below
    L.pop()
    A(f'local {v["out"]}={{}}')
    A(f'for {v["i"]}=1,#{v["pa"]} do local {v["c"]}={v["pa"]}:sub({v["i"]},{v["i"]});{v["out"]}[{v["i"]}]={v["di"]}[{v["c"]}] or {v["c"]} end')
    A(f'local {v["wb"]}=table.concat({v["out"]})')
    A(f'local {v["bb"]}={v["bcr"]}(4*math.floor(#{v["wb"]}/5))')
    A(f'local {v["bi"]}=0')
    A(f'for {v["i"]}=1,#{v["wb"]},5 do')
    A(f'local {v["vv"]}=0')
    A(f'for {v["kk"]}=0,4 do {v["vv"]}={v["vv"]}*85+({v["wb"]}:byte({v["i"]}+{v["kk"]})-38) end')
    A(f'{v["bwu"]}({v["bb"]},{v["bi"]},{v["vv"]}%256)')
    A(f'{v["bwu"]}({v["bb"]},{v["bi"]}+1,math.floor({v["vv"]}/256)%256)')
    A(f'{v["bwu"]}({v["bb"]},{v["bi"]}+2,math.floor({v["vv"]}/65536)%256)')
    A(f'{v["bwu"]}({v["bb"]},{v["bi"]}+3,math.floor({v["vv"]}/16777216)%256)')
    A(f'{v["bi"]}={v["bi"]}+4')
    A('end')
    A(f'local {v["a"]}={{}} for {v["i"]}=1,4*math.floor(#{v["wb"]}/5) do {v["a"]}[{v["i"]}]={v["bru"]}({v["bb"]},{v["i"]}-1) end')
    A(f'local function {v["b8"]}({v["t8"]},{v["t32"]}) local {v["out"]}=0 local {v["kk"]}=1 '
      f'for {v["i"]}=1,8 do local {v["zz"]}={v["t8"]}%2 local {v["ll"]}={v["t32"]}%2 '
      f'if {v["zz"]}~={v["ll"]} then {v["out"]}={v["out"]}+{v["kk"]} end '
      f'{v["t8"]}=({v["t8"]}-{v["zz"]})/2 {v["t32"]}=({v["t32"]}-{v["ll"]})/2 {v["kk"]}={v["kk"]}*2 end return {v["out"]} end')
    A(f'local function {v["b32"]}({v["t8"]},{v["t32"]}) local {v["out"]}=0 local {v["kk"]}=1 '
      f'for {v["i"]}=1,32 do local {v["zz"]}={v["t8"]}%2 local {v["ll"]}={v["t32"]}%2 '
      f'if {v["zz"]}~={v["ll"]} then {v["out"]}={v["out"]}+{v["kk"]} end '
      f'{v["t8"]}=({v["t8"]}-{v["zz"]})/2 {v["t32"]}=({v["t32"]}-{v["ll"]})/2 {v["kk"]}={v["kk"]}*2 end return {v["out"]} end')
    A(f'local function {v["rl"]}({v["t8"]},{v["n"]}) {v["n"]}={v["n"]}%32 if {v["n"]}==0 then return {v["t8"]} end '
      f'return ({v["t8"]}*2^{v["n"]})%4294967296+math.floor({v["t8"]}/2^(32-{v["n"]})) end')
    A(f'local function {v["rr"]}({v["t8"]},{v["n"]}) {v["n"]}={v["n"]}%32 if {v["n"]}==0 then return {v["t8"]} end '
      f'return math.floor({v["t8"]}/2^{v["n"]})+({v["t8"]}%2^{v["n"]})*2^(32-{v["n"]}) end')
    A(f'local function {v["f8"]}({v["by"]}) local {v["zz"]}=0 local {v["kk"]}=2^-52 '
      f'for {v["i"]}=1,6 do {v["zz"]}={v["zz"]}+{v["by"]}[{v["i"]}]*256^({v["i"]}-1) end '
      f'{v["zz"]}={v["zz"]}+({v["by"]}[7]%16)*256^6 '
      f'local {v["ll"]}=({v["by"]}[8]%128)*16+math.floor({v["by"]}[7]/16) '
      f'local {v["hh"]}=(1+{v["zz"]}*{v["kk"]})*2^({v["ll"]}-1023) if {v["by"]}[8]>=128 then {v["hh"]}=-{v["hh"]} end return {v["hh"]} end')
    A(f'local function {v["rc"]}({v["a"]},{v["k1"]}) local {v["buf"]}={{}} for {v["i"]}=1,256 do {v["buf"]}[{v["i"]}]={v["i"]}-1 end '
      f'local {v["j"]}=0 for {v["i"]}=1,256 do {v["j"]}=({v["j"]}+{v["buf"]}[{v["i"]}]+{v["k1"]}[({v["i"]}-1)%#{v["k1"]}+1])%256 '
      f'local {v["zz"]}={v["buf"]}[{v["i"]}] {v["buf"]}[{v["i"]}]={v["buf"]}[{v["j"]}+1] {v["buf"]}[{v["j"]}+1]={v["zz"]} end '
      f'local {v["out"]}={{}} local {v["x"]}=0 local {v["q"]}=0 '
      f'for {v["i"]}=1,#{v["a"]} do {v["x"]}=({v["x"]}+1)%256 {v["q"]}=({v["q"]}+{v["buf"]}[{v["x"]}+1])%256 '
      f'local {v["zz"]}={v["buf"]}[{v["x"]}+1] {v["buf"]}[{v["x"]}+1]={v["buf"]}[{v["q"]}+1] {v["buf"]}[{v["q"]}+1]={v["zz"]} '
      f'{v["out"]}[{v["i"]}]={v["b8"]}({v["a"]}[{v["i"]}],{v["buf"]}[({v["buf"]}[{v["x"]}+1]+{v["buf"]}[{v["q"]}+1])%256+1]) end return {v["out"]} end')
    A(f'local {v["ee"]}={v["a"]}[5]+{v["a"]}[6]*256+{v["a"]}[7]*65536+{v["a"]}[8]*16777216')
    A(f'local {v["zz"]}={v["a"]}[9]+{v["a"]}[10]*256+{v["a"]}[11]*65536+{v["a"]}[12]*16777216')
    A(f'local {v["ll"]}={v["a"]}[13]+{v["a"]}[14]*256+{v["a"]}[15]*65536+{v["a"]}[16]*16777216')
    A(f'local {v["ww"]}={v["a"]}[17]+{v["a"]}[18]*256+{v["a"]}[19]*65536+{v["a"]}[20]*16777216')
    A(f'local {v["uu"]}={v["zz"]}+{v["ll"]}+{v["ww"]}')
    A(f'local {v["k1"]}={{}}')
    A(f'for {v["i"]}=0,15 do {v["k1"]}[{v["i"]}+1]={v["b32"]}({v["kbtab"]}[{v["i"]}+1],math.floor({v["ee"]}/2^(({v["i"]}%4)*8)))%256 end')
    A(f'local {v["buf"]}={{}} for {v["i"]}=1,{v["uu"]} do {v["buf"]}[{v["i"]}]={v["a"]}[20+{v["i"]}] end')
    A(f'{v["buf"]}={v["rc"]}({v["buf"]},{v["k1"]})')
    A(f'local {v["nc"]}={v["buf"]}[1]+{v["buf"]}[2]*256+{v["buf"]}[3]*65536+{v["buf"]}[4]*16777216')
    A(f'local {v["cn"]}={{}}')
    A(f'local {v["h"]}=4')
    A(f'for {v["x"]}=1,{v["nc"]} do')
    A(f'local {v["j"]}={v["buf"]}[{v["h"]}+1] local {v["q"]}={v["buf"]}[{v["h"]}+2] local {v["vk"]}={v["buf"]}[{v["h"]}+3]')
    A(f'local {v["hh"]}={v["buf"]}[{v["h"]}+4]+{v["buf"]}[{v["h"]}+5]*256+{v["buf"]}[{v["h"]}+6]*65536+{v["buf"]}[{v["h"]}+7]*16777216')
    A(f'local {v["pv"]}={v["b32"]}({v["rl"]}({v["kbtab"]}[{v["vk"]}],{v["q"]}),{v["rr"]}(({v["x"]}*93901)%4294967296,({v["q"]}%7)+1))')
    A(f'local {v["sv"]}={v["pv"]}%268435456')
    A(f'local {v["by"]}={{}}')
    A(f'for {v["i"]}=0,{v["hh"]}-1 do {v["sv"]}=(829307*{v["sv"]}+160273017)%268435456 '
      f'local {v["pp"]}={v["rl"]}({v["pv"]},({v["i"]}%7)+1) '
      f'{v["by"]}[{v["i"]}+1]={v["b8"]}({v["buf"]}[{v["h"]}+8+{v["i"]}],{v["b8"]}({v["b8"]}(math.floor({v["sv"]}/4096)%256,math.floor({v["pp"]}/2^(({v["i"]}%4)*8))%256),({v["i"]}*41)%256)) end')
    A(f'{v["h"]}={v["h"]}+7+{v["hh"]}')
    A(f'if {v["x"]}>1 then if {v["j"]}==2 then {v["cn"]}[{v["x"]}]={v["f8"]}({v["by"]}) else '
      f'local {v["out"]}={{}} for {v["i"]}=1,{v["hh"]} do {v["out"]}[{v["i"]}]=string.char({v["by"]}[{v["i"]}]) end '
      f'{v["cn"]}[{v["x"]}]=table.concat({v["out"]}) end end')
    A('end')
    A(f'local {v["k1"]}={{}} for {v["i"]}=0,15 do {v["k1"]}[{v["i"]}+1]=math.floor({v["kbtab"]}[{v["i"]}%16+1]/2^(({v["i"]}%4)*8))%256 end')
    A(f'local {v["a"]}={{}} for {v["i"]}={v["zz"]}+1,{v["zz"]}+{v["ll"]} do {v["a"]}[# {v["a"]}+1]={v["buf"]}[{v["i"]}] end')
    A(f'{v["a"]}={v["rc"]}({v["a"]},{v["k1"]})')
    A(f'for {v["i"]}=1,{v["ll"]} do {v["buf"]}[{v["zz"]}+{v["i"]}]={v["a"]}[{v["i"]}] end')
    A(f'local {v["pos"]}={v["zz"]}+1')
    A(f'local function {v["rd8"]}() local {v["t"]}={v["buf"]}[{v["pos"]}] {v["pos"]}={v["pos"]}+1 return {v["t"]} end')
    A(f'local function {v["rd32"]}() local {v["t"]}={v["buf"]}[{v["pos"]}]+{v["buf"]}[{v["pos"]}+1]*256+{v["buf"]}[{v["pos"]}+2]*65536+{v["buf"]}[{v["pos"]}+3]*16777216 {v["pos"]}={v["pos"]}+4 return {v["t"]} end')
    A(f'local {v["seq"]}={{}}')
    A(f'local {v["expr"]}, {v["stmt"]}, {v["block"]}')
    A(f'{v["expr"]}=function() local {v["t"]}={v["rd8"]}() if {v["t"]}==23 then return {{k={v["rd32"]}()}} end '
      f'if {v["t"]}==29 then local {v["n"]}={v["rd32"]}() local {v["fld"]}={{}} '
      f'for {v["i"]}=1,{v["n"]} do local {v["ft"]}={v["rd8"]}() if {v["ft"]}==1 then {v["fld"]}[{v["i"]}]={v["expr"]}() '
      f'elseif {v["ft"]}==2 then local {v["idx"]}={v["rd32"]}() {v["fld"]}[{v["i"]}]={v["expr"]}() else {v["expr"]}() {v["fld"]}[{v["i"]}]={v["expr"]}() end end '
      f'return {{t={v["fld"]}}} end if {v["t"]}==32 then {v["expr"]}() local {v["n"]}={v["rd8"]}() for {v["i"]}=1,{v["n"]} do {v["expr"]}() end return {{}} end return {{}} end')
    A(f'{v["block"]}=function() local {v["n"]}={v["rd32"]}() for {v["i"]}=1,{v["n"]} do {v["stmt"]}() end end')
    A(f'{v["stmt"]}=function() local {v["t"]}={v["rd8"]}() if {v["t"]}==1 then '
      f'local {v["nn"]}={v["rd8"]}() local {v["names"]}={{}} for {v["i"]}=1,{v["nn"]} do {v["names"]}[{v["i"]}]={v["rd32"]}() end '
      f'local {v["ee"]}={v["rd8"]}() local {v["exprs"]}={{}} for {v["i"]}=1,{v["ee"]} do {v["exprs"]}[{v["i"]}]={v["expr"]}() end '
      f'if {v["nn"]}==1 and {v["ee"]}==1 then {v["seq"]}[#{v["seq"]}+1]={{{v["names"]}[1],{v["exprs"]}[1]}} end '
      f'elseif {v["t"]}==10 then local {v["n"]}={v["rd8"]}() for {v["i"]}=1,{v["n"]} do {v["expr"]}() end '
      f'elseif {v["t"]}==13 then {v["block"]}() elseif {v["t"]}==15 then {v["rd32"]}() '
      f'elseif {v["t"]}==11 or {v["t"]}==12 then return else {v["rd32"]}() end end')
    A(f'{v["block"]}()')
    A(f'local {v["vals"]}={{}}')
    A(f'for {v["i"]}=1,#{v["seq"]} do local {v["node"]}={v["seq"]}[{v["i"]}][2] '
      f'if {v["node"]}.k then {v["vals"]}[{v["i"]}]={v["cn"]}[{v["node"]}.k] '
      f'elseif {v["node"]}.t then local {v["cc"]}={{}} for {v["kk"]}=1,#{v["node"]}.t do {v["cc"]}[{v["kk"]}]={v["cn"]}[{v["node"]}.t[{v["kk"]}].k] end {v["vals"]}[{v["i"]}]={v["cc"]} end end')
    A(f'local {v["idx"]}=0 for {v["i"]}=1,#{v["vals"]} do local {v["node"]}={v["vals"]}[{v["i"]}] '
      f'if type({v["node"]})=="string" and #{v["node"]}==91 then {v["idx"]}={v["i"]} break end end')
    A(f'local {v["al"]},{v["bl"]},{v["sa"]},{v["sb"]},{v["s1"]},{v["s2"]},{v["m1"]},{v["m2"]},{v["a1"]},{v["a2"]},{v["tt"]}='
      f'{v["vals"]}[{v["idx"]}],{v["vals"]}[{v["idx"]}+1],{v["vals"]}[{v["idx"]}+2],{v["vals"]}[{v["idx"]}+3],'
      f'{v["vals"]}[{v["idx"]}+4],{v["vals"]}[{v["idx"]}+5],{v["vals"]}[{v["idx"]}+6],{v["vals"]}[{v["idx"]}+7],'
      f'{v["vals"]}[{v["idx"]}+8],{v["vals"]}[{v["idx"]}+9],{v["vals"]}[{v["idx"]}+10]')
    A(f'local {v["am"]}={{}} for {v["i"]}=1,#{v["al"]} do {v["am"]}[{v["al"]}:sub({v["i"]},{v["i"]})]={v["i"]}-1 end')
    A(f'local {v["out"]}={{}}')
    A(f'local {v["p3"]}=1')
    A(f'while #{v["out"]}<{v["tt"]} and {v["p3"]}<=#{v["bl"]} do')
    A(f'local {v["vv"]}=0 for {v["kk"]}=0,4 do local {v["c"]}={v["bl"]}:sub({v["p3"]}+{v["kk"]},{v["p3"]}+{v["kk"]}) {v["vv"]}={v["vv"]}*91+({v["am"]}[{v["c"]}] or 0) end')
    A(f'{v["p3"]}={v["p3"]}+5')
    A(f'for {v["sh"]}=3,0,-1 do if #{v["out"]}<{v["tt"]} then local {v["bi"]}=#{v["out"]} '
      f'{v["s1"]}=({v["s1"]}*{v["m1"]}+{v["a1"]}+{v["bi"]}*131+{v["sa"]}[{v["bi"]}%#{v["sa"]}+1])%4294967296 '
      f'{v["s2"]}=({v["s2"]}*{v["m2"]}+{v["a2"]}+{v["bi"]}*137+{v["sb"]}[{v["bi"]}%#{v["sb"]}+1])%4294967296 '
      f'local {v["r8"]}=math.floor({v["s1"]}/256)%256 '
      f'local {v["key"]}={v["b8"]}({v["b8"]}({v["r8"]},{v["s2"]}%256),({v["s1"]}+{v["s2"]})%256) '
      f'{v["key"]}={v["b8"]}({v["key"]},({v["tt"]}*17+{v["bi"]}*13)%256) '
      f'{v["byte"]}=math.floor({v["vv"]}/2^({v["sh"]}*8))%256 '
      f'{v["out"]}[#{v["out"]}+1]=string.char({v["b8"]}({v["byte"]},{v["key"]})) end end')
    A('end')
    A(f'local {v["src"]}=table.concat({v["out"]})')
    A(f'local {v["load"]}=loadstring or load')
    A(f'return function() return {v["load"]}({v["src"]})() end')
    A('end')
    body = ' '.join(L)
    while '  ' in body:
        body = body.replace('  ', ' ')
    return body, v


def _esc(k):
    c = chr(k)
    if c == '"':
        return '\\"'
    if c == '\\':
        return '\\\\'
    return c


def gen(payload, keys, dict_pairs, rng, n_dead=68, target_len=0):
    nm = Names(rng)
    # sparse shuffled numeric keys, 1 reserved for the DEXUTILITY tag
    pool = [k for k in range(1, 185) if k != 1]
    rng.shuffle(pool)
    need = 13 + n_dead + 88      # opening fn, payload, dict, buffer fields, dead, ballast
    keys_n = pool[:need]
    KFN, KP, KD = keys_n[0], keys_n[1], keys_n[2]
    dead = keys_n[13:13 + n_dead]
    ball = keys_n[13 + n_dead:]
    _bk = ['create', 'writeu8', 'readu8', 'readu32', 'writeu32', 'tostring',
           'fromstring', 'len', 'readi8', 'writei8']
    bkeys = {n: keys_n[3 + i] for i, n in enumerate(_bk)}
    body, v = loader_body(keys, KP, KD, nm, bkeys)
    dict_txt = '{' + ','.join(f'["{_esc(ord(k))}"]="{s}"' for k, s in dict_pairs) + '}'
    tag = 'DEXUTILITY' + ''.join(rng.choice(LET) for _ in range(4))
    open_fn = (f'[{dead.pop()}]="unused"')
    a1, a2, a3, a4, a5 = nm(), nm(), nm(), nm(), nm()
    head = (f'return setmetatable({{[{KFN}]=function({a1},o,W,x)local {a2}={a1}[{KFN + 7}];'
            f'{a2}();for {a3},a in o,W,x do {a2}(true,{a3},a);end;end,[1]="{tag}",'
            f'[{KD}]={dict_txt},[{KP}]=[==[DEX&{payload}]==],'
            f'[{bkeys["create"]}]=(buffer and buffer.create),'
            f'[{bkeys["writeu8"]}]=(buffer and buffer.writeu8),'
            f'[{bkeys["readu8"]}]=(buffer and buffer.readu8),'
            f'[{bkeys["readu32"]}]=(buffer and buffer.readu32),'
            f'[{bkeys["writeu32"]}]=(buffer and buffer.writeu32),'
            f'[{bkeys["tostring"]}]=(buffer and buffer.tostring),'
            f'[{bkeys["fromstring"]}]=(buffer and buffer.fromstring),'
            f'[{bkeys["len"]}]=(buffer and buffer.len),'
            f'[{bkeys["readi8"]}]=(buffer and buffer.readi8),'
            f'[{bkeys["writei8"]}]=(buffer and buffer.writei8),')
    parts = [head]
    # dead fields, each carrying a few _XXXXnn names
    i = 0
    while dead:
        k = dead.pop()
        if i % 3 == 0:
            n1, n2, n3, n4 = nm(), nm(), nm(), nm()
            parts.append(f'[{k}]=function({n1},{n2})local {n3}={n1}+{n2};local {n4}={n3}%{rng.randrange(7, 251)};return {n4} end,')
        elif i % 3 == 1:
            n1, n2 = nm(), nm()
            key = ''.join(rng.choice(LET) for _ in range(5))
            parts.append(f'[{k}]={{["{key}"]={rng.randrange(0, 99999)},["{nm()}"]={rng.randrange(2, 90)}}},')
        else:
            n1, n2, n3 = nm(), nm(), nm()
            parts.append(f'[{k}]=function({n1})local {n2}={{{rng.randrange(0, 300)},{rng.randrange(0, 300)}}};'
                         f'local {n3}=0;for _=1,#{n2} do {n3}={n3}+{n2}[_]*{n1} end;return {n3} end,')
        i += 1
    # ballast: large dead numeric tables, so the outer text carries the file's
    # weight the way the real one does instead of inflating the container
    if target_len:
        cur = len(''.join(parts)) + len(body) + len('},{}):Bs()(...);') - len(payload)
        remaining = target_len - cur
        avail = len(ball)
        if remaining > 0 and avail > 0:
            nf = max(1, min(avail, remaining // 900))
            per = remaining // nf
            for j in range(nf):
                k = ball.pop()
                cnt = max(8, (per - 12) // 4)
                nums = ','.join(str(rng.randrange(0, 301)) for _ in range(cnt))
                parts.append(f'[{k}]={{{nums}}},')
    parts.append(f'Bs=function({v["kbs"]})' + body[len(f'Bs=function({v["kbs"]})'):])
    txt = ''.join(parts)
    txt = txt.replace(';end,[1]=', ';end,[1]=')
    return txt + '},{}):Bs()(...);'
