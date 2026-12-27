// polsecdeobf/lib/sandbox-hooks.js
// Implementiert den load()/loadstring()-Hook als native JS-Funktion.
// Wird von sandbox.js aufgerufen.

const { lua, to_luastring, to_jsstring } = require("fengari");

/**
 * Ersetzt das globale `load` in L durch einen JS-Hook, der
 * - den Bytecode/Quelltext abfängt
 * - den onLoad-Callback mit den Bytes aufruft
 * - das Original-`load`-Verhalten nachbildet (Chunk als Funktion zurückgeben)
 */
function pushLoadHook(L, onLoad) {
  lua.lua_pushjsfunction(L, function (L) {
    // Argumente: [chunk:string, chunkname?:string, mode?:string, env?:table]
    const nargs = lua.lua_gettop(L);
    if (nargs < 1) {
      lua.lua_pushnil(L);
      lua.lua_pushliteral(L, "load: missing argument");
      return 2;
    }

    const chunkType = lua.lua_type(L, 1);
    let bytes = null;
    let chunkname = "=?";

    if (chunkType === lua.LUA_TSTRING) {
      // Bytes aus dem Lua-String ziehen
      let len = 0;
      const ptr = lua.lua_tolstring(L, 1, len); // len als out-param geht nicht direkt, fengari nutzt Array
      // fengari: lua_tolstring gibt Uint8Array zurück; länge via lua_rawlen
      const raw = lua.lua_tolstring(L, 1, null);
      bytes = raw; // Uint8Array
    } else if (chunkType === lua.LUA_TFUNCTION) {
      // load(function) — Fulcrum nutzt das manchmal; wir können das
      // nicht einfach extrahieren. Wir geben einen Fehler zurück.
      lua.lua_pushnil(L);
      lua.lua_pushliteral(L, "load: function-chunks not supported by tracer");
      return 2;
    } else {
      lua.lua_pushnil(L);
      lua.lua_pushliteral(L, "load: unsupported chunk type");
      return 2;
    }

    if (nargs >= 2 && lua.lua_type(L, 2) === lua.LUA_TSTRING) {
      chunkname = to_jsstring(lua.lua_tostring(L, 2));
    }

    if (bytes && bytes.length > 0) {
      try {
        onLoad(bytes, chunkname);
      } catch (e) {
        lua.lua_pushnil(L);
        lua.lua_pushliteral(L, `tracer-callback-error: ${e.message}`);
        return 2;
      }
    }

    // Jetzt den Chunk mit dem Original-`load`-Verhalten kompilieren:
    // Wir rufen `luaL_loadbuffer` mit denselben Bytes.
    const status = lua.luaL_loadbuffer(L, bytes, bytes.length, to_luastring(chunkname));
    if (status !== lua.LUA_OK) {
      lua.lua_pushnil(L);
      lua.lua_insert(L, -2);
      return 2;
    }
    // Chunk als Funktion auf dem Stack → wir geben 1 Wert zurück
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("load"));
}

module.exports = { pushLoadHook };