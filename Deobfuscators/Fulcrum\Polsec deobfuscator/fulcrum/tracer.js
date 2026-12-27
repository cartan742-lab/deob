// Deobfuscators/polsecdeobf/fulcrum/tracer.js
'use strict';

// Wir gehen zurück zu fengari, weil es im Node-Speicher stabil läuft
const fengari = require('fengari');
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

const TIMEOUT_MS = 30_000;

function createSandbox(onLoad) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);

  // ---- Sandbox ----
  for (const lib of ['os', 'io', 'debug', 'package']) {
    lua.lua_pushnil(L);
    lua.lua_setglobal(L, to_luastring(lib));
  }
  for (const fn of ['require', 'dofile', 'loadfile', 'collectgarbage']) {
    lua.lua_pushnil(L);
    lua.lua_setglobal(L, to_luastring(fn));
  }

  lua.lua_pushjsfunction(L, function (L) {
    const chunkType = lua.lua_type(L, 1);
    let bytes = null;
    
    if (chunkType === lua.LUA_TSTRING) {
      const raw = lua.lua_tolstring(L, 1, null);
      if (raw) bytes = Uint8Array.from(raw);
    }

    if (bytes && bytes.length > 0) {
      try { onLoad(bytes, '=?'); } catch (_) {}
    }

    // Echtes load ausführen
    const status = lauxlib.luaL_loadbufferx
      ? lauxlib.luaL_loadbufferx(L, bytes, bytes.length, to_luastring('=?'), null)
      : lauxlib.luaL_loadbuffer(L, bytes, bytes.length, to_luastring('=?'));
      
    if (status !== lua.LUA_OK) {
      lua.lua_pushnil(L);
      lua.lua_insert(L, -2);
      return 2;
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring('load'));
  lua.lua_pushvalue(L, -1);
  lua.lua_setglobal(L, to_luastring('loadstring'));

  return {
    L,
    run(source) {
      return new Promise((resolve) => {
        let resolved = false;
        const timer = setTimeout(() => {
          if (resolved) return;
          resolved = true;
          resolve({ ok: false, error: `Timeout` });
        }, TIMEOUT_MS);

        try {
          // HIER DER FIX: Wir nutzen den Lua 5.1 Parser von fengari!
          // Das Zauberwort ist das Flag "LUA51" (ohne Unterstrich)
          const status = lauxlib.luaL_loadbufferx
            ? lauxlib.luaL_loadbufferx(L, to_luastring(source), source.length, to_luastring('@fulcrum'), to_luastring('LUA51'))
            : lauxlib.luaL_loadbuffer(L, to_luastring(source), source.length, to_luastring('@fulcrum'));

          if (status !== lua.LUA_OK) {
            clearTimeout(timer);
            if (resolved) return;
            resolved = true;
            let err = 'parse error';
            try { err = to_jsstring(lua.lua_tostring(L, -1)); } catch (_) {}
            lua.lua_pop(L, 1);
            return resolve({ ok: false, error: `Parse error: ${err}` });
          }

          const callStatus = lua.lua_pcall(L, 0, 0, 0);
          clearTimeout(timer);
          if (resolved) return;
          resolved = true;

          if (callStatus !== lua.LUA_OK) {
            let err = 'runtime error';
            try { err = to_jsstring(lua.lua_tostring(L, -1)); } catch (_) {}
            lua.lua_pop(L, 1);
            return resolve({ ok: false, error: `Runtime error: ${err}` });
          }
          resolve({ ok: true });
        } catch (e) {
          clearTimeout(timer);
          if (resolved) return;
          resolved = true;
          resolve({ ok: false, error: `Exception: ${e.message}` });
        }
      });
    },
  };
}

async function extractBytecode(source) {
  const captures = [];
  const sandbox = createSandbox((bytes, chunkname) => {
    captures.push({ bytes: Buffer.from(bytes), chunkname });
  });

  let run;
  try { run = await sandbox.run(source); }
  catch (e) { return { ok: false, error: `Tracer exception: ${e.message}` }; }

  if (captures.length === 0) {
    return {
      ok: false,
      error: run.ok ? 'Lief ohne load()' : `Fehler vor load(): ${run.error}`,
    };
  }

  const sorted = [...captures].sort((a, b) => b.bytes.length - a.bytes.length);
  const best = sorted[0];

  const isLuaBytecode = best.bytes.length >= 4 && best.bytes[0] === 0x1B && best.bytes[1] === 0x4C && best.bytes[2] === 0x75 && best.bytes[3] === 0x61;

  if (!isLuaBytecode) {
    return { ok: false, error: `Capture ist kein Bytecode (Header: ${best.bytes.slice(0,4).toString('hex')})` };
  }

  return {
    ok: true,
    bytecode: best.bytes,
    info: { captures: captures.length, chosenSize: best.bytes.length, chunkname: best.chunkname, allSizes: captures.map(c => c.bytes.length) },
  };
}

module.exports = { extractBytecode };