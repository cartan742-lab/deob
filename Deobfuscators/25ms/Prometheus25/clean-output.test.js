'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanLuaSource, keystreamDecode } = require('./clean-output');
const { classifySource, repairTruncatedKeyword } = require('./adapter');

// Build a keystream-pool fixture with test-chosen constants (not copied
// from any sample): encode `plain` so the emitted decoder shape decodes it.
function encodeFor(dec, plain, key) {
  // Recover the keystream by decoding zero bytes with prev tracking removed:
  // decode(enc) walks prev = (enc + ks + prev) % 256, so choosing enc from
  // the desired plaintext needs ks in order. Simulate the same generator.
  let state = key % dec.M;
  let aux = (key % 255) + 2;
  let buffer = [];
  const nextByte = () => {
    if (buffer.length === 0) {
      state = (state * dec.A + dec.C) % dec.M;
      do { aux = (aux * dec.B) % 257; } while (aux === 1);
      const shift = aux % 32;
      const rotated = Math.floor(state / 2 ** (13 - (aux - shift) / 32)) % 4294967296 / 2 ** shift;
      const word = Math.floor((rotated % 1) * 4294967296) + Math.floor(rotated);
      const lo = word % 65536;
      const hi = (word - lo) / 65536;
      buffer = [lo % 256, ((lo - (lo % 256)) / 256), hi % 256, (hi - (hi % 256)) / 256];
    }
    return buffer.pop();
  };
  let prev = dec.P;
  return [...plain].map((ch) => {
    const byte = ch.charCodeAt(0);
    const enc = (((byte - nextByte() - prev) % 256) + 256) % 256;
    prev = byte;
    return enc;
  });
}

function poolFixture(dec, entries) {
  const calls = entries.map(({ plain, key }, i) => {
    const enc = encodeFor(dec, plain, key)
      .map((b) => `\\${String(b).padStart(3, '0')}`).join('');
    return `local v${20 + i} = v1[(nil)("${enc}", ${key})]`;
  }).join('\n');
  return `
local v1, f1 = nil, nil
do
  local floor = math.floor
  local random = math.random
  local remove = table.remove
  local char = string.char
  local v2 = 0
  local v3 = 2
  local v4 = {}
  local v5 = {}
  for i = 1, 256 do v5[i] = i end
  repeat
    local v6 = remove(v5, (random(1, #v5)))
    v4[v6] = char(v6 - 1)
  until #v5 == 0
  local v7 = {}
  local function f2()
    if #v7 == 0 then
      v2 = (v2 * ${dec.A} + ${dec.C}) % ${dec.M}
      repeat v3 = v3 * ${dec.B} % 257 until v3 ~= 1
      local v8 = v3 % 32
      local v9 = floor(v2 / 2 ^ (13 - (v3 - v8) / 32)) % 4294967296 / 2 ^ v8
      local v10 = floor(v9 % 1 * 4294967296) + floor(v9)
      local v11 = v10 % 65536
      local v12 = (v10 - v11) / 65536
      local v13 = v11 % 256
      local v14 = (v11 - v13) / 256
      v7 = { v13, v14, v12 % 256, (v12 - v12 % 256) / 256 }
    end
    return table.remove(v7)
  end
  local v16 = {}
  v1 = setmetatable({}, { __index = v16, __metatable = nil })
  function f1(p1, p2)
    if v16[p2] then
    else
      v7 = {}
      v2 = p2 % ${dec.M}
      v3 = p2 % 255 + 2
      local v17 = string.len(p1)
      v16[p2] = ""
      local v18 = ${dec.P}
      for j = 1, v17 do
        v18 = (string.byte(p1, j) + f2() + v18) % 256
        v16[p2] = v16[p2] .. v4[v18 + 1]
      end
    end
    return p2
  end
end
${calls}
local svc = _ENV[v20]
print(v21, svc)
`;
}

test('keystream pool constants are decoded and the decoder block removed', () => {
  const dec = { A: 37, C: 1234567890123, M: 35184372088832, B: 91, P: 17 };
  const code = poolFixture(dec, [
    { plain: 'game', key: 9876543210987 },
    { plain: 'Hello, world!', key: 123456789 },
  ]);
  const result = cleanLuaSource(code);
  assert.ok(result, 'clean should apply');
  assert.equal(result.stats.poolDecoded, 2);
  assert.equal(result.stats.poolsRemoved, 1);
  assert.doesNotMatch(result.code, /setmetatable|\(nil\)/);
  assert.match(result.code, /print\("Hello, world!", game\)/);
});

test('keystreamDecode round-trips the encoder', () => {
  const dec = { A: 221, C: 999999999999, M: 35184372088832, B: 19, P: 200 };
  const enc = encodeFor(dec, 'RoundTrip-42', 555444333222);
  assert.equal(
    Buffer.from(keystreamDecode(dec, enc, 555444333222)).toString('latin1'),
    'RoundTrip-42',
  );
});

test('member, method, folding, and numeric-for recovery', () => {
  const code = `
local obj = _ENV["workspace"]
local total = (2 + 3) * 4
obj["Destroy"](obj)
local i = 1
while i <= 3 do
  print(i, total)
  i = i + 1
end
local t = { ["Name"] = "x" }
print(t["Name"], string.char(72, 105), #"abcd")
`;
  const result = cleanLuaSource(code);
  assert.ok(result);
  assert.match(result.code, /workspace:Destroy\(\)/);
  assert.match(result.code, /for i = 1, 3 do/);
  assert.match(result.code, /Name = "x"/);
  assert.match(result.code, /print\(t\.Name, "Hi", 4\)/);
});

test('unparseable input fails closed', () => {
  assert.equal(cleanLuaSource('local = = broken ('), null);
  assert.equal(cleanLuaSource(''), null);
});

test('structural acceptance ignores banners and rejects loaders', () => {
  const vm = 'return(function(...)local p={"a","b","c","d","e","f","g","h","i"} end)(...)';
  assert.equal(classifySource(vm).accepted, true);
  assert.equal(classifySource(`--[[ discord.gg/25ms ]] ${vm}`).accepted, true);
  assert.equal(
    classifySource('--[[ discord.gg/25ms ]] loadstring(game:HttpGet("https://x"))()').accepted,
    false,
  );
  assert.equal(classifySource('print("hi")').accepted, false);
});

test('truncated leading keyword is repaired only at the start', () => {
  assert.equal(repairTruncatedKeyword('eturn(function(...) end)()').repaired, 'return');
  assert.match(repairTruncatedKeyword('--[[ banner ]] eturn(function() end)').source, /return\(function/);
  assert.equal(repairTruncatedKeyword('local eturn = 1').repaired, null);
});
