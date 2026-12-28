# Devoid VM Inspector

A **static-only** first-stage inspector for the custom Devoid loader container.

## Safety and scope

The tool reads a Lua source file as text. It does not execute Lua, invoke `loadstring`,
contact `api.devoidhub.me`, obtain a server response, or attempt to bypass the
loader's runtime checks. It only extracts the local embedded container, validates
its integrity header, and exports the position-masked byte stream.

This is an initial container-inspection stage. It does **not yet** decode prototype
records, disassemble VM instructions, or recover the remotely delivered feature code.

## Requirements

- Python 3.9+
- No third-party packages

## Usage

From the repository root:

```bash
python3 devoid_vm_inspector/devoid_vm_inspect.py path/to/loader.lua \
  --output decoded_stream.bin \
  --json inspection.json
```

The command prints container size, integrity status, and output paths. The binary
stream is an analysis artifact, not a Lua program; do not pass it to an interpreter.

## Current format observations

The inspector checks the 13-byte local container header and the integrity value
used by the loader. It then derives the two per-file mask seeds and applies the
position-dependent byte mask to the embedded stream.

## Development roadmap

- [x] Extract embedded Base64 container
- [x] Validate local integrity header
- [x] Derive stream-mask seeds
- [x] Export the masked VM stream and JSON metadata
- [ ] Parse constant pools and prototype records
- [ ] Disassemble VM instructions into a readable listing
- [ ] Add fixture-based regression tests

Contributions should preserve the static-only behavior.
