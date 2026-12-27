# protection/



- `

Neither is shipped inside the generated file: the build reads the source and compiles it
into the container's AST.

## Where it is placed

Compiled into the AST, as its first statement, which is where the sample's own
environment check sits:

    stmt 0   local function _tamper() <the supplied source, compiled> end
    stmt 1   local _tamper_ok = pcall(_tamper)
    stmt 2   if not _tamper_ok then warn("[DEX] Environment Check Failed") end

The AST is RC4-encrypted inside the container, so no part of the source appears in the
file as plaintext: `DEXUTILITYAB12`, `TamperExec`, `Environment Tested`,
`__DEX_TAMPER_EXEC` and `EdG_expected` all count zero occurrences.

## How it is compiled

The supplied source is Luau, and the format's node set covers it. The compiler
(`gen/luac.py`) was extended until it accepted the whole file:

- compound assignment `+= -= *= /= //= %= ^=` (statement tag 3)
- `repeat ... until` (tag 7)
- generic `for ... in` (tag 9)
- Luau if-expressions `if c then a else b` (expression tag 27)
- bare call statements, lowered to `local _stmtN = <call>` (the format has no node for a
  call on its own)

The constant pool is grown to carry every constant the file needs: 1,353 new entries
(742 identifiers, 518 strings, 93 numbers), appended after the sample's 341, so every
original index keeps its value. Pool entries, the pool length `Z`, the AST length `L`,
the header, the base85 payload and the file length are all recomputed from the new
contents.

Two lines are compiled in front of the body: `local type_ = type`, because the supplied
source uses `type_` 50 times and never declares it (its executor environment supplies
it), and the `pcall` around the call, because the supplied source ends its guard with
`return` - inside a function that return ends the guard rather than the whole chunk.
Nothing in the source itself was rewritten: all 63 `check(...)` blocks and every
`expect`/`exact`/`near`/`expectError` call are present in the compiled body.

## What it does in this environment

With `type_` bound the guard runs to the end. Outside Roblox 44 of its 63 check blocks
fail, because they call the Roblox API (`game`, `Instance`, `Path2D`, `UDim2`, `Enum`,
`task`, `DateTime`, `loadstring`, executor functions), and the guard takes its failure
path: it prints `[DEX] Environment Check Failed` and the program still runs. Inside
Roblox those checks pass and it prints `[DEXUTILITYAB12] Environment Tested`. One line
either way, which is the check reporting the environment it was given.
Time`, `loadstring`, executor functions), and the guard takes its failure
path: it prints `[DEX] Environment Check Failed` and the program still runs. Inside
Roblox those checks pass and it prints `[DEXUTILITYAB12] Environment Tested`. One line
either way, which is the check reporting the environment it was given.
