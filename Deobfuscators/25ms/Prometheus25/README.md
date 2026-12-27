# Prometheus25 — 25ms-specific static adapter

This is a 25ms-focused driver for the repository's existing Prometheus static
lifter. It is deliberately kept separate from `WeAreDevs-Deobfuscator`: it
accepts inputs by VM structure (wrapper, constant pool, setmetatable
anti-tamper head, keystream prelude, or emitted operator macros) rather than
by banner, repairs an unambiguous truncated leading keyword, restores the
operator macros, then runs the Prometheus pipeline. A banner alone on a
payload-less HttpGet loader is rejected. It never executes the input.

## Run

```sh
node 25ms/Prometheus25/adapter.js input.txt output.lua report.json
```

The output is written with exclusive-create semantics. The input is never
modified and an existing output is never overwritten. Engine output then goes
through the fail-closed AST readability pass in `clean-output.js`: keystream
string-pool decoding (the `setmetatable` cache pool whose decoder binding the
lifter loses, leaving `pool[(nil)("bytes", key)]` call sites; decoder
constants are read from the emitted code and simulated statically),
member/method recovery, constant folding, literal-local inlining, dead-local
removal, empty-branch and numeric-for reconstruction, and evidence-based
renames. Any failure in that pass delivers the exact raw engine output
instead, and the report's `clean.status` says which happened.
The JSON report records input/output hashes, lift counts, and independent Lua
syntax status. `recoveryClaim` intentionally remains `not-established`: a
parseable lift and a zero missing-entry count are not proof that original source
or behavior has been fully recovered.

The pass is static-only. If the 25ms macro normalizer cannot safely parse a
variant, the adapter marks the macro pass as skipped and lets the Prometheus
parser try the original text. Inputs without 25ms/Prometheus VM structure are
rejected. Lua output that fails syntax/scope validation is still retained
with `syntax.valid: false`, so its real result can be
inspected without disguising it as successful source recovery.

## Optional semantic Renamer (separate copy only)

```sh
node 25ms/Prometheus25/renamer.js input.lua renamed-copy.lua report.json
```

This is not called by the Prometheus adapter. It uses the repository's
scope-aware semantic-renaming stage, with a 25ms-specific mode for compact
`uN`/`tN`/`vN` registers and `pN` parameters. It uses evidence-based role names
when supported by the binding's writes and references, and collision-free
`TemporaryN` names when evidence is ambiguous; local function declarations
and their resolved call sites are renamed together. The JSON report includes a static call-site map, inferred/temporary name source, and call-site counts; these are AST observations, not runtime hooks or captured behavior. It targets bound identifier references;
not globals, property/table keys, strings, comments, expressions, or control
flow. Names are best-effort labels inferred from observable usage, never claims
about the original source names. The renamer creates a *new* output file using
exclusive-create semantics and refuses input/output path collisions or existing
outputs. It does not rewrite the raw Prometheus result unless someone explicitly
runs it with that file as input and a different destination. The historical
`*.prometheus25.raw.lua` artifacts are intentionally not passed through it.
