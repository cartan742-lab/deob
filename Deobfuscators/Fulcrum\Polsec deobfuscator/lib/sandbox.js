// polsecdeobf/lib/sandbox.js
// Sandbox-Konfiguration für fengari. Deaktiviert gefährliche APIs,
// setzt Ausführungs-Timeout.

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require("fengari");

const TIMEOUT_MS = 30_000;

/**
 * Erzeugt einen frischen fengari-Lua-State mit Sandbox + Load-Hook.
 *
 * @param {(chunk: Uint8Array, chunkname: string) => void} onLoad - Callback
 *   der bei jedem load()/loadstring() aufgerufen wird, BEVOR der Chunk läuft.
 * @returns {{ L: any, run: (source: string) => Promise<{ok, error?}>, close: () => void }}
 */
function createSandbox(onLoad) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);

  // ---- Sandbox: gefährliche Libs entfernen ----
  const blacklist = ["os", "io", "debug", "package"];
  for (const lib of blacklist) {
    lua.lua_pushnil(L);
    lua.lua_setglobal(L, to_luastring(lib));
  }

  // `require` und `dofile` aushebeln
  for (const fn of ["require", "dofile", "loadfile"]) {
    lua.lua_pushnil(L);
    lua.lua_setglobal(L, to_luastring(fn));
  }

  // `load`/`loadstring` wrappen — DAS ist unser Bytecode-Capture
  const origLoad = lua.lua_getglobal(L, to_luastring("load"));
  lua.lua_pop(L, 1);

  // Wir überschreiben load mit einer Lua-Funktion, die
  //  1. das Original-`load` aufruft (um den Bytecode zu validieren)
  //  2. den Bytecode an den JS-Callback gibt
  //  3. den Rückgabewert (die Funktion) weiterreicht
  //
  // Trick: Wir nutzen `lua_pushjsfunction` — dann haben wir direkten Zugriff
  // auf die Argumente (Bytecode-String als Lua-String auf dem Stack).
  const { pushLoadHook } = require("./sandbox-hooks");
  pushLoadHook(L, onLoad);

  // loadstring als Alias (Lua 5.1)
  lua.lua_pushvalue(L, -1);
  lua.lua_setglobal(L, to_luastring("loadstring"));

  let closed = false;
  return {
    L,
    run(source) {
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          if (!closed) resolve({ ok: false, error: `Execution timeout (${TIMEOUT_MS}ms) — possible anti-debug` });
        }, TIMEOUT_MS);

        try {
          const status = lauxlib.luaL_loadbuffer(
            L,
            to_luastring(source),
            source.length,
            to_luastring("@fulcrum-sample")
          );
          if (status !== lua.LUA_OK) {
            clearTimeout(timeout);
            const err = to_jsstring(lua.lua_tostring(L, -1));
            lua.lua_pop(L, 1);
            return resolve({ ok: false, error: `Parse error: ${err}` });
          }
          const callStatus = lua.lua_pcall(L, 0, 0, 0);
          clearTimeout(timeout);
          if (callStatus !== lua.LUA_OK) {
            const err = to_jsstring(lua.lua_tostring(L, -1));
            lua.lua_pop(L, 1);
            return resolve({ ok: false, error: `Runtime error: ${err}` });
          }
          resolve({ ok: true });
        } catch (e) {
          clearTimeout(timeout);
          resolve({ ok: false, error: `Fengari exception: ${e.message}` });
        }
      });
    },
    close() {
      closed = true;
      // fengari hat kein explizites close, GC macht das
    },
  };
}

module.exports = { createSandbox, TIMEOUT_MS };