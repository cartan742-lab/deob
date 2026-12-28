# Devoid VM Inspector

A static parser and disassembler for the **local** Devoid loader container.

## Safety and scope

The tool reads a Lua source file as text. It does not execute Lua, invoke `loadstring`,
contact `api.devoidhub.me`, obtain or decrypt a server response, or execute VM
instructions. It parses only the bytecode container embedded in the supplied file.

It validates the local integrity header, decodes the container's position-masked
fields, reads prototype metadata and constants, and writes a readable instruction
listing. The listing is a disassembly, not reconstructed or runnable Lua source.
Server-delivered code is not included in the local container and is not retrieved.

## Requirements

- Python 3.9+
- No third-party packages

## Usage

From the repository root:

```bash
python3 devoid_vm_inspector/devoid_vm_inspect.py path/to/loader.lua
```

By default this writes `devoid_disassembly.txt` in the current directory.

Optional JSON metadata and a decoded byte-stream artifact:

```bash
python3 devoid_vm_inspector/devoid_vm_inspect.py path/to/loader.lua \
  --output report.txt \
  --json report.json \
  --stream-output decoded_stream.bin
```

The command reports the integrity status, prototype count, instruction count,
and output paths. The binary stream is an analysis artifact, not a Lua program;
do not pass it to an interpreter.

## Current format support

- Extract the embedded Base64 container passed to `_DV8Z`
- Verify the 13-byte container header and H9MI integrity value
- Decode position-masked fields and per-prototype constants
- Parse prototype parameters, vararg flags, register counts and upvalues
- Decode the 32-bit operands and per-instruction opcode mask
- Disassemble the 48-opcode VM instruction set
- Export readable text and optional JSON metadata

## Validation against the supplied sample

The parser format was checked against the supplied 18,980-byte sample:
- Integrity check passed
- 9 prototypes parsed
- 1,228 instructions parsed
- Prototype instruction counts: 30, 63, 24, 12, 278, 79, 55, 25, 662
- Parser consumed the full container with no trailing bytes

## Limitations

- It does not emulate the VM or execute instructions.
- It does not reconstruct high-level Lua control flow or variable names.
- Built-in/native closure references are shown as indices because their runtime
  implementations are outside the prototype stream.
- It does not access the remote handshake or download the server-side payload.

Contributions should preserve the static-only behavior.
