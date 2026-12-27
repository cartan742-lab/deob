"""v1.0.4 format-compatible generator (our own implementation of the format).

Pipeline (encoding direction):
  stage4 program bytes
    -> stage3 text   (byte fragments + shuffled order + 2-stream xor)
    -> stage2 text   (mod-16 affine nibbles + 3-stream xor, 9 gfd calls)
    -> base91 blob + dual-LCG keystream params (11 locals in the AST)
    -> constant pool (7-byte entries, LCG keystream) + binary AST
    -> RC4(key1) container, header, base85(offset 38) payload
    -> outer file
"""
import random, struct, string, sys, os, re

# ---------------- primitives (format, reimplemented) ----------------

def lrot32(v, n):
    n &= 31; v &= 0xFFFFFFFF
    return ((v << n) | (v >> (32 - n))) & 0xFFFFFFFF if n else v

def rrot32(v, n):
    n &= 31; v &= 0xFFFFFFFF
    return ((v >> n) | (v << (32 - n))) & 0xFFFFFFFF if n else v

def rc4(data, key):
    sbox = list(range(256)); j = 0; kl = len(key)
    for i in range(256):
        j = (j + sbox[i] + key[i % kl]) & 0xFF
        sbox[i], sbox[j] = sbox[j], sbox[i]
    out = bytearray(len(data)); x = y = 0
    for idx, b in enumerate(data):
        x = (x + 1) & 0xFF
        y = (y + sbox[x]) & 0xFF
        sbox[x], sbox[y] = sbox[y], sbox[x]
        out[idx] = b ^ sbox[(sbox[x] + sbox[y]) & 0xFF]
    return out

def pool_xor(data, P):
    s = P % 268435456
    out = bytearray(len(data))
    for i, b in enumerate(data):
        s = (829307 * s + 160273017) % 268435456
        pv = lrot32(P, (i % 7) + 1)
        out[i] = b ^ ((s >> 12) & 0xFF) ^ ((pv >> ((i % 4) * 8)) & 0xFF) ^ ((i * 41) & 0xFF)
    return out

def b85(data):
    assert len(data) % 4 == 0
    out = []
    for i in range(0, len(data), 4):
        v = struct.unpack_from('<I', data, i)[0]
        d = []
        for _ in range(5):
            d.append(v % 85); v //= 85
        out.extend(chr(38 + x) for x in reversed(d))
    return ''.join(out)

def gfd(seed, mulc, addc, modn):
    m = 0
    for v in seed:
        m = (m * mulc + v + addc) % modn
    return m

# ---------------- identifier / text helpers ----------------

LET = string.ascii_uppercase
def rid(rng):
    return '_' + ''.join(rng.choice(LET) for _ in range(4)) + f'{rng.randrange(0, 100):02d}'

# ---------------- stage 3 text ----------------

def build_stage3(stage4: bytes, rng) -> str:
    qdv, quu, fbs, sxa, jjc, akm = 1, 3, 1, 1, 5, 1
    lvc = bytearray(len(stage4))
    for i, b in enumerate(stage4):
        lvc[i] = b ^ ((qdv + i * quu + fbs) % 256) ^ ((sxa + i * jjc + akm) % 256)
    frags = []
    i = 0
    while i < len(lvc):
        n = min(len(lvc) - i, rng.randrange(40, 120))
        frags.append(list(lvc[i:i + n])); i += n
    K = len(frags)
    order = list(range(1, K + 1)); rng.shuffle(order)
    # order[j] = physical fragment read at position j+1  ->  physical[order[j]-1] = chunk j
    chunks = frags
    physical = [None] * K
    for j, o in enumerate(order):
        physical[o - 1] = chunks[j]

    xh, gf, s1, s2, prm = rid(rng), rid(rng), rid(rng), rid(rng), rid(rng)
    Q, UU, FB, SX, JJ, AK = [rid(rng) for _ in range(6)]
    CK, FR, OR, AC, NN, TT, JJ2, OO, BB, SRC, FF, RR, EE = [rid(rng) for _ in range(13)]
    i1, j1, k1, b1, x1 = rid(rng), rid(rng), rid(rng), rid(rng), rid(rng)
    primes = [3, 5, 7, 9, 11, 13, 17, 19, 21, 23, 29, 31, 37, 41, 43, 47, 53, 59]
    chk = 0
    for idx, v in enumerate([qdv, quu, fbs, sxa, jjc, akm], start=1):
        chk = (chk * 193 + v + idx) % 2147483647
    frag_txt = ','.join('{' + ','.join(str(v) for v in f) + '}' for f in physical)
    nbytes = len(lvc)
    # consistency hash of the fragment stream, as the real stage 3 carries
    h = 0
    for idx, v in enumerate(lvc, start=1):
        h = (h * 257 + v + idx) % 2147483647
    h2 = 0
    for i, b in enumerate(stage4):
        bb = b ^ ((qdv + i * quu + fbs) % 256) ^ ((sxa + i * jjc + akm) % 256)
        bb = lvc[i]
        # decode side value equals stage4 byte
        h2 = (h2 * 65599 + stage4[i] + i + 1) % 2147483647

    t = f'''local function {xh}(a,b)
  a=a%256;b=b%256
  local r,p=0,1
  for _=1,8 do
    local aa,bb=a%2,b%2
    if aa~=bb then r=r+p end
    a=math.floor((a-aa)/2);b=math.floor((b-bb)/2);p=p*2
  end
  return r
end
local function {gf}(seed,mulc,addc,modn)
  local _MSV=0
  for i=1,#seed do _MSV=(_MSV*mulc+seed[i]+addc)%modn end
  return _MSV
end
local {s1}={{1}}
local {s2}={{0}}
local {prm}={{{','.join(map(str, primes))}}}
local {Q}={gf}({s1},1,0,97);if {Q}==0 then {Q}=1 end
local {UU}={prm}[({gf}({s2},1,0,97)%18)+1]
local {FB}={gf}({s1},1,0,97);if {FB}==0 then {FB}=1 end
local {SX}={gf}({s1},1,0,97);if {SX}==0 then {SX}=1 end
local {JJ}={prm}[({gf}({s1},1,0,97)%18)+1]
local {AK}={gf}({s1},1,0,97);if {AK}==0 then {AK}=1 end
local {CK}=0
for i,v in ipairs({{{Q},{UU},{FB},{SX},{JJ},{AK}}}) do {CK}=({CK}*193+v+i)%2147483647 end
if {CK}~={chk} then error("DEXUTILITYMZ85",0) end
local {FR}={{{frag_txt}}}
local {OR}={{{','.join(map(str, order))}}}
local {AC}={{}}
local {NN}=0
if type({FR})~="table" or type({OR})~="table" or #{FR}~=#{OR} then error("DEXUTILITYZS31",0) end
for {i1}=1,#{OR} do
  local {TT}={FR}[{OR}[{i1}]]
  if type({TT})~="table" then error("DEXUTILITYZS31",0) end
  for {j1}=1,#{TT} do
    {NN}={NN}+1
    {AC}[{NN}]={TT}[{j1}]
  end
end
if {NN}~={nbytes} then error("DEXUTILITYZS31",0) end
local {OO}=0
for {k1}=1,{NN} do
  local {b1}={AC}[{k1}]
  if type({b1})~="number" or {b1}%1~=0 or {b1}<0 or {b1}>255 then error("DEXUTILITYZS31",0) end
  {OO}=({OO}*257+{b1}+{k1})%2147483647
end
if {OO}~={h} then error("DEXUTILITYHW85",0) end
local {SRC}={{}}
local {x1}=0
for {k1}=1,{NN} do
  local {b1}={AC}[{k1}]
  {b1}={xh}({b1},({Q}+(({k1}-1)*{UU})+{FB})%256)
  {b1}={xh}({b1},({SX}+(({k1}-1)*{JJ})+{AK})%256)
  {x1}=({x1}*65599+{b1}+{k1})%2147483647
  {SRC}[{k1}]=string.char({b1})
end
if {x1}~={h2} then error("DEXUTILITYGV44",0) end
local {RR}=table.concat({SRC})
local {FF}=loadstring or load
local {JJ2},{EE}={FF}({RR})
if not {JJ2} then error({EE} or "DEXUTILITYBF11",0) end
return {JJ2}()
'''
    return t

# ---------------- stage 2 text ----------------

def build_stage2(stage3: bytes, rng) -> str:
    zue, nzr, fgm = 1, 3, 1
    mef, paf, atb = 1, 3, 1
    eyd, pnd, uft = 1, 3, 1
    ztd = (((zue + eyd + nzr + pnd) % 8) * 2) + 1
    gmx = (mef + atb + uft) % 16
    snu = next(c for c in range(1, 16) if (ztd * c) % 16 == 1)
    assert (ztd, gmx, snu) == (1, 3, 1), (ztd, gmx, snu)
    nib = []
    for i, b in enumerate(stage3):
        bi = i + 1
        rk1 = (zue + (bi - 1) * nzr + fgm) % 256
        rk2 = (mef + (bi - 1) * paf + atb) % 256
        rk3 = (eyd + (bi - 1) * pnd + uft) % 256
        twd = b ^ rk1 ^ rk2 ^ rk3
        nib.append(((twd >> 4) * ztd + gmx) % 16)
        nib.append(((twd & 15) * ztd + gmx) % 16)
    frags = []
    i = 0
    while i < len(nib):
        n = min(len(nib) - i, rng.randrange(60, 120))
        frags.append(list(nib[i:i + n])); i += n
    K = len(frags)
    order = list(range(1, K + 1)); rng.shuffle(order)
    physical = [None] * K
    for j, o in enumerate(order):
        physical[o - 1] = frags[j]

    xh, gf = rid(rng), rid(rng)
    A, B, PRM = rid(rng), rid(rng), rid(rng)
    ZUE, NZR, FGM, MEF, PAF, ATB, EYD, PND, UFT = [rid(rng) for _ in range(9)]
    ZTD, GMX, SNU, CK, XD, FR, OR, AC, NN, TT, JJ2 = [rid(rng) for _ in range(11)]
    i1, j1, k1, b1, tw, x1 = [rid(rng) for _ in range(6)]
    OUT, SRC, FF, RR, EE = [rid(rng) for _ in range(5)]
    primes = [3, 5, 7, 9, 11, 13, 17, 19, 21, 23, 29, 31, 37, 41, 43, 47, 53, 59]
    chk = 0
    for idx, v in enumerate([zue, nzr, fgm, mef, paf, atb, eyd, pnd, uft], start=1):
        chk = (chk * 193 + v + idx) % 2147483647
    frag_txt = ','.join('{' + ','.join(str(v) for v in f) + '}' for f in physical)
    decoy = ','.join('{' + ','.join(str(rng.randrange(0, 16)) for _ in range(rng.randrange(20, 50))) + '}' for _ in range(3))
    hsrc = 0
    for i, b in enumerate(stage3):
        hsrc = (hsrc * 257 + b + i + 1) % 2147483647

    t = f'''local function {xh}(a,b)
  a=a%256;b=b%256
  if bit32 and bit32.bxor then return bit32.bxor(a,b) end
  local r,p=0,1
  for _=1,8 do
    local aa,bb=a%2,b%2
    if aa~=bb then r=r+p end
    a=math.floor((a-aa)/2);b=math.floor((b-bb)/2);p=p*2
  end
  return r
end
local function {gf}(seed,mulc,addc,modn)
  local _MSV=0
  for i=1,#seed do
    _MSV=(_MSV*mulc+seed[i]+addc)%modn
  end
  return _MSV
end
local {A}={{1}}
local {B}={{0}}
local {PRM}={{{','.join(map(str, primes))}}}
-- Validate seed shape and byte ranges before deriving the runtime schedule.
local {ZUE}={gf}({A},1,0,97)
local {NZR}={PRM}[({gf}({B},1,0,97)%18)+1]
local {FGM}={gf}({A},1,0,97)
local {MEF}={gf}({A},1,0,97)
local {PAF}={PRM}[({gf}({B},1,0,97)%18)+1]
local {ATB}={gf}({A},1,0,97)
local {EYD}={gf}({A},1,0,97)
local {PND}={PRM}[({gf}({B},1,0,97)%18)+1]
local {UFT}={gf}({A},1,0,97)
local {ZTD}=((({ZUE}+{EYD}+{NZR}+{PND})%8)*2)+1
local {GMX}=({MEF}+{ATB}+{UFT})%16
local {SNU}=1
for _c=1,15 do if ({ZTD}*_c)%16==1 then {SNU}=_c break end end
local {CK}=0
for i,v in ipairs({{{ZUE},{NZR},{FGM},{MEF},{PAF},{ATB},{EYD},{PND},{UFT}}}) do
  {CK}=({CK}*193+v+i)%2147483647
end
if {CK}~={chk} then error("DEXUTILITY2_KEYHASH",0) end
-- decoy paths (never taken)
if false then
  local {XD}={{{decoy}}}
  for _,t in ipairs({XD}) do
    local s=0
    for i=1,#t do s=s+t[i]*i end
    if s==0x7fffffff then return end
  end
end
local {FR}={{{frag_txt}}}
local {OR}={{{','.join(map(str, order))}}}
local {AC}={{}}
local {NN}=0
for {i1}=1,#{OR} do
  local {TT}={FR}[{OR}[{i1}]]
  for {j1}=1,#{TT} do
    {NN}={NN}+1
    {AC}[{NN}]={TT}[{j1}]
  end
end
local {OUT}={{}}
for {k1}=1,{NN},2 do
  local {b1}=((({AC}[{k1}]-{GMX})%16)*{SNU})%16
  local {tw}=((({AC}[{k1}+1]-{GMX})%16)*{SNU})%16
  local _n={b1}*16+{tw}
  local bi=(({k1}-1)/2)+1
  _n={xh}(_n,({ZUE}+(bi-1)*{NZR}+{FGM})%256)
  _n={xh}(_n,({MEF}+(bi-1)*{PAF}+{ATB})%256)
  _n={xh}(_n,({EYD}+(bi-1)*{PND}+{UFT})%256)
  {OUT}[(bi-1)+1]=string.char(_n)
end
local {SRC}=table.concat({OUT})
if #{SRC}~={len(stage3)} then error("DEXUTILITY7_LENGTH",0) end
local {FF}=loadstring or load
local {JJ2},{EE}={FF}({SRC})
if not {JJ2} then error({EE} or "DEXUTILITY9_LOADFAILURE",0) end
return {JJ2}()
'''
    return t

# ---------------- base91 blob ----------------

ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+,-./:;<=>?@[]^_`{|}~'
assert len(ALPHA) == 91

def base91_encode(data: bytes) -> str:
    pad = (-len(data)) % 4
    d = data + b'\x00' * pad
    out = []
    for i in range(0, len(d), 4):
        v = struct.unpack_from('>I', d, i)[0]
        digs = []
        for _ in range(5):
            digs.append(v % 91); v //= 91
        out.extend(ALPHA[x] for x in reversed(digs))
    return ''.join(out)

# ---------------- AST ----------------

def u32(v): return struct.pack('<I', v & 0xFFFFFFFF)

def st_local(name_idx, expr): return b'\x01' + bytes([1]) + u32(name_idx) + bytes([1]) + expr
def e_const(i): return b'\x17' + u32(i)
def e_table(idxs): return b'\x1d' + u32(len(idxs)) + b''.join(b'\x01' + b'\x17' + u32(i) for i in idxs)
def st_return(i): return b'\x0f' + u32(i)
def st_call(fidx, argidx):  # Call(Name(c), [Name(a)]) : 32
    return b'\x0a' + bytes([1]) + b'\x20' + e_const(fidx) + bytes([1]) + e_const(argidx)
def st_do(block): return b'\x0d' + block
def block(stmts): return u32(len(stmts)) + b''.join(stmts)

def build(payload_path, out_path, ref_path, seed=1234):
    rng = random.Random(seed)
    stage4 = open(payload_path, 'rb').read()
    stage3 = build_stage3(stage4, rng).encode()
    stage2 = build_stage2(stage3, rng).encode()
    # stage-1 dual-LCG stream over the stage-2 text
    sa = [rng.randrange(0, 256) for _ in range(8)]
    sb = [rng.randrange(0, 256) for _ in range(8)]
    s1v = rng.randrange(1 << 20, 1 << 31); s2v = rng.randrange(1 << 20, 1 << 31)
    m1, m2 = 7, 5; a1 = rng.randrange(100, 300); a2 = rng.randrange(100, 300)
    total = len(stage2)
    l2enc = bytearray(total)
    _s1, _s2 = s1v, s2v
    for bi in range(total):
        _s1 = (_s1 * m1 + a1 + bi * 131 + sa[bi % len(sa)]) & 0xFFFFFFFF
        _s2 = (_s2 * m2 + a2 + bi * 137 + sb[bi % len(sb)]) & 0xFFFFFFFF
        r8 = (_s1 >> 8) & 0xFF
        k = (r8 ^ (_s2 & 0xFF) ^ ((_s1 + _s2) & 0xFF)) & 0xFF
        k = (k ^ ((total * 17 + bi * 13) & 0xFF)) & 0xFF
        l2enc[bi] = stage2[bi] ^ k

    # ---- pool consts ----
    consts = []          # list of (J, bytes)
    consts.append((1, bytes(rng.randrange(256) for _ in range(14))))   # slot 1: decoy, never read
    def add_str(s):
        consts.append((1, s.encode() if isinstance(s, str) else s)); return len(consts)
    def add_num(v):
        consts.append((2, struct.pack('<d', float(v)))); return len(consts)

    blob = base91_encode(bytes(l2enc))
    s1v, s2v = s1v, s2v

    name_alpha = add_str(rid(rng)); c_alpha = add_str(ALPHA)
    name_blob = add_str(rid(rng)); c_blob = add_str(blob)
    name_sa = add_str(rid(rng)); c_sa = [add_num(v) for v in sa]
    name_sb = add_str(rid(rng)); c_sb = [add_num(v) for v in sb]
    name_s1 = add_str(rid(rng)); c_s1 = add_num(s1v)
    name_s2 = add_str(rid(rng)); c_s2 = add_num(s2v)
    name_m1 = add_str(rid(rng)); c_m1 = add_num(m1)
    name_m2 = add_str(rid(rng)); c_m2 = add_num(m2)
    name_a1 = add_str(rid(rng)); c_a1 = add_num(a1)
    name_a2 = add_str(rid(rng)); c_a2 = add_num(a2)
    name_t = add_str(rid(rng)); c_t = add_num(len(stage2))

    # dead decls before the alphabet table (so locals_seq has earlier entries)
    pre = []
    for _ in range(3):
        nm = add_str(rid(rng)); cv = add_str(''.join(rng.choice(string.ascii_letters) for _ in range(rng.randrange(3, 9))))
        pre.append(st_local(nm, e_const(cv)))

    seq = [
        st_local(name_alpha, e_const(c_alpha)),
        st_local(name_blob, e_const(c_blob)),
        st_local(name_sa, e_table(c_sa)),
        st_local(name_sb, e_table(c_sb)),
        st_local(name_s1, e_const(c_s1)),
        st_local(name_s2, e_const(c_s2)),
        st_local(name_m1, e_const(c_m1)),
        st_local(name_m2, e_const(c_m2)),
        st_local(name_a1, e_const(c_a1)),
        st_local(name_a2, e_const(c_a2)),
        st_local(name_t, e_const(c_t)),
    ]
    post = []
    for _ in range(6):
        nm = add_str(rid(rng)); cv = add_str(''.join(rng.choice(string.ascii_letters + string.digits) for _ in range(rng.randrange(4, 12))))
        post.append(st_local(nm, e_const(cv)))
    fname = add_str(rid(rng)); aname = add_str(rid(rng))
    post.append(st_call(fname, aname))
    post.append(st_do(block([st_local(add_str(rid(rng)), e_const(add_str('ok')))])))
    ret = add_num(0)
    stmts = pre + seq + post + [st_return(ret)]
    ast = block(stmts)

    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    import gen.outer as O
    keys = [rng.randrange(0, 1 << 32) for _ in range(16)]
    F = keys[0] ^ keys[1]
    e = rng.randrange(0, 1 << 32)
    w = 0
    L = len(ast)
    BANNER = '-- This file was protected using Dexfuscator v1.0.4 [.gg/2Shh6sVWNa]'
    TARGET_BODY = 265602

    dkeys = [32, 33, 34, 35, 36, 37, 123, 124, 125, 126]
    rng.shuffle(dkeys)
    vals = [''.join(rng.choice(string.ascii_letters + string.digits + '!@#%^&*()-_=+[]{};:,.<>/?|') for _ in range(5)) for _ in dkeys]
    seed0 = rng.randrange(1 << 30)
    OUTER_TARGET = 146392

    def make(payload, pad=0):
        vv = list(vals)
        vv[0] = vv[0] + 'x' * pad
        pairs = [(chr(k), x) for k, x in zip(dkeys, vv)]
        return O.gen(payload, keys, pairs, random.Random(seed0), target_len=OUTER_TARGET)

    fixed0 = len(make(''))
    pad = (TARGET_BODY - fixed0) % 5
    fixed = len(make('', pad))
    payload_len = TARGET_BODY - fixed
    assert payload_len % 5 == 0, (fixed, payload_len)

    def pool_bytes():
        return sum(7 + len(c[1]) for c in consts)
    U_avail = (payload_len // 5) * 4 - 20
    target_pool = U_avail - L - 4
    alphabet = string.ascii_letters + string.digits + ' .:-_/'
    while True:
        rem = target_pool - pool_bytes()
        if rem < 40:
            break
        n = min(rng.randrange(20, 400), rem - 14)
        if n < 1:
            break
        consts.append((1, ''.join(rng.choice(alphabet) for _ in range(n)).encode()))
    rem = target_pool - pool_bytes()
    if rem >= 7:
        consts.append((1, ''.join(rng.choice(alphabet) for _ in range(rem - 7)).encode()))
    Z = 4 + pool_bytes()
    U = Z + L
    padb = (-(20 + U)) % 4
    need_chars = ((20 + U + padb) // 4) * 5
    if need_chars > payload_len:      # big stage-4 program: let the file grow
        payload_len = need_chars + ((5 - need_chars % 5) % 5)

    pool = bytearray()
    for X, (J, body) in enumerate(consts, start=1):
        q = rng.randrange(0, 32); V = rng.randrange(1, 17)
        P = lrot32(keys[V - 1], q) ^ rrot32((X * 93901) & 0xFFFFFFFF, (q % 7) + 1)
        pool += bytes([J, q, V]) + u32(len(body)) + pool_xor(body, P)
    assert len(pool) == Z - 4
    key2 = [(keys[i % 16] >> ((i % 4) * 8)) & 0xFF for i in range(16)]
    ast_enc = rc4(ast, key2)
    u = u32(len(consts)) + bytes(pool) + bytes(ast_enc)
    assert len(u) == Z + L == U
    for _try in range(64):
        key1 = [((keys[i] ^ (e >> ((i % 4) * 8))) & 0xFFFFFFFF) & 0xFF for i in range(16)]
        u_enc = rc4(u, key1)
        a = u32(F) + u32(e) + u32(Z) + u32(L) + u32(w) + bytes(u_enc) + b'\x00' * padb
        assert len(a) % 4 == 0
        payload = b85(a)
        if ']==]' not in payload:
            break
        e = (e + 0x9E3779B1) & 0xFFFFFFFF
    else:
        raise SystemExit('could not avoid the long-bracket terminator in the payload')
    body = make(payload, pad)
    if len(payload) < payload_len:      # keep the target size when there is room
        body = make(payload + '&' * (payload_len - len(payload)), pad)
    assert ']==]' not in payload and ']==]' not in body.replace('[==[DEX&' + payload + ']==]', '')
    out = BANNER + '\r\n\r\n' + body
    open(out_path, 'w', encoding='latin-1', newline='').write(out)
    print(f"stage4={len(stage4)} stage3={len(stage3)} stage2={len(stage2)} blob={len(blob)} "
          f"consts={len(consts)} Z={Z} L={L} payload={len(payload)} file={len(out)}")
    return out_path

if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else '',
          int(sys.argv[4]) if len(sys.argv) > 4 else 1234)
