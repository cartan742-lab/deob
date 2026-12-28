#!/usr/bin/env python3
"""Static parser and disassembler for the local Devoid VM container.

This program never evaluates Lua, invokes loadstring, contacts any remote service,
decrypts a server response, or executes VM instructions. It only parses the
embedded local container and prints its bytecode as an analysis listing.
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import re
import struct
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

MASK32 = 0xFFFFFFFF
CHECK_XOR = 1928351913
CHECK_EXPECTED = 2036665790
HEADER_XOR = 1060173111

OP_NAMES = {
    0: "IDIV", 1: "BUILTIN", 2: "CALL", 3: "GETGLOBAL",
    4: "FORPREP", 5: "MOVE", 6: "NE", 7: "GETTABLEK",
    8: "GE", 9: "BOOL", 10: "MOD", 11: "DIV",
    12: "POW", 13: "SETTABLE", 14: "JMP", 15: "TFORCALL",
    16: "UNM", 17: "NEWTABLE1", 18: "CLOSURE", 19: "CLEAR",
    20: "GETUPVAL", 21: "GETTABLE", 22: "RETURN", 23: "SETLIST",
    24: "FORLOOP", 25: "GT", 26: "CONCAT", 27: "SETTABLEK",
    28: "SETGLOBAL", 29: "LEN", 30: "NOT", 31: "SETI1",
    32: "EQ", 33: "NEWTABLE", 34: "JMPIFNOT", 35: "LOADK",
    36: "SETUPVAL", 37: "LT", 38: "GETI1_COPY", 39: "ADD",
    40: "MUL", 41: "VARARG", 42: "SUB", 43: "GETTABLEK_COPY",
    44: "LE", 45: "ITERPREP", 46: "JMPIF", 47: "TYPE",
}


def u32(value: int) -> int:
    return value & MASK32


def rol32(value: int, count: int) -> int:
    count &= 31
    value &= MASK32
    if count == 0:
        return value
    return u32((value << count) | (value >> (32 - count)))


def h9mi(seed: int, data: bytes) -> int:
    """Reproduce the loader's 32-bit H9MI checksum."""
    h = seed & MASK32
    for byte in data:
        previous = h
        h = u32((previous ^ byte) + rol32(previous, 7))
        h = u32(h ^ (h >> 11))
    return h


def zcw1(index: int, seed_i: int, seed_w: int) -> int:
    """Position-dependent byte mask used by the local container."""
    i = index
    h = u32(seed_i ^ i)
    h = u32(h + rol32(seed_w, i & 31))
    h = u32(h ^ rol32(h, 13))
    h = u32(h + (seed_i ^ ((i << 7) & MASK32)))
    h = u32(h ^ (h >> 15))
    h = u32(h + (seed_w ^ ((i << 3) & MASK32)))
    return (h ^ (h >> 8) ^ (h >> 16)) & 0xFF


def extract_blob(source: str) -> bytes:
    matches = re.findall(r'_DV8Z\s*\(\s*"([A-Za-z0-9+/=]+)"\s*\)', source)
    if not matches:
        raise ValueError('Could not find a Base64 literal passed to _DV8Z("...").')
    encoded = max(matches, key=len)
    try:
        return base64.b64decode(encoded, validate=True)
    except Exception as exc:
        raise ValueError(f"Embedded Base64 is invalid: {exc}") from exc


class Reader:
    """Bounds-checked reader for the position-masked container stream."""

    def __init__(self, blob: bytes, seed_i: int, seed_w: int):
        self.blob = blob
        self.seed_i = seed_i
        self.seed_w = seed_w
        self.pos = 13

    def byte_at(self, pos: int) -> int:
        if pos < 0 or pos >= len(self.blob):
            raise ValueError(f"Read outside container at byte offset {pos}.")
        return self.blob[pos] ^ zcw1(pos, self.seed_i, self.seed_w)

    def read_u8(self) -> int:
        value = self.byte_at(self.pos)
        self.pos += 1
        return value

    def read_u16(self) -> int:
        lo = self.read_u8()
        return lo | (self.read_u8() << 8)

    def read_u32(self) -> int:
        return sum(self.read_u8() << (8 * i) for i in range(4))

    def read_i32(self) -> int:
        value = self.read_u32()
        return value - 0x100000000 if value & 0x80000000 else value


@dataclass
class Constant:
    index: int
    tag: int
    value: Any
    offset: int
    length: int


@dataclass
class Instruction:
    pc: int
    opcode: int
    name: str
    a: int
    b: int
    c: int


@dataclass
class Prototype:
    index: int
    salt: int
    params: int
    vararg: bool
    max_registers: int
    upvalues: list[dict[str, int]]
    constants: list[Constant]
    instructions: list[Instruction]


def decode_constant(blob: bytes, seed_i: int, seed_w: int, salt: int,
                    index: int, tag: int, offset: int, length: int) -> Any:
    decoded = bytearray()
    for j in range(length):
        absolute = offset + j
        salt_mask = rol32(salt, absolute & 31) & 0xFF
        decoded.append(blob[absolute] ^ zcw1(absolute, seed_i, seed_w) ^ salt_mask)
    if tag == 1:
        if length != 8:
            raise ValueError(f"Float constant {index} has invalid length {length}.")
        value = struct.unpack("<d", decoded)[0]
        if math.isnan(value):
            return "NaN"
        if math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        return value
    return bytes(decoded).decode("utf-8", errors="replace")


def parse_container(blob: bytes) -> tuple[dict[str, Any], list[Prototype]]:
    if len(blob) < 13:
        raise ValueError(f"Container is too short ({len(blob)} bytes; expected 13+).")
    if blob[0] != 181:
        raise ValueError(f"Unexpected marker 0x{blob[0]:02x}; expected 0xb5.")

    stored = struct.unpack_from("<I", blob, 9)[0]
    jz2k = (
        h9mi(3590221428, blob[:9])
        ^ h9mi(3954087513, blob[13:])
        ^ (stored ^ HEADER_XOR)
    )
    actual_check = jz2k ^ CHECK_XOR
    if actual_check != CHECK_EXPECTED:
        raise ValueError(
            f"Integrity check failed: computed 0x{actual_check:08x}, "
            f"expected 0x{CHECK_EXPECTED:08x}."
        )

    seed_i = (1357417860 ^ jz2k) | 1
    seed_w = (3733569935 ^ rol32(jz2k, 13)) | 1
    reader = Reader(blob, seed_i, seed_w)

    prototype_count = reader.read_u32()
    if prototype_count > 10000:
        raise ValueError(f"Implausible prototype count: {prototype_count}.")

    prototypes: list[Prototype] = []
    total_instructions = 0
    for proto_index in range(prototype_count):
        salt = reader.read_u32()
        params = reader.read_u16()
        vararg = reader.read_u8() != 0
        max_registers = reader.read_u16()
        upvalue_count = reader.read_u16()
        if upvalue_count > 4096:
            raise ValueError("Implausible upvalue count.")
        upvalues = []
        for _ in range(upvalue_count):
            kind = reader.read_u8()
            source_index = reader.read_u16()
            upvalues.append({"kind": kind, "index": source_index})

        constant_count = reader.read_u32()
        if constant_count > 1_000_000:
            raise ValueError("Implausible constant count.")
        constants = []
        for constant_index in range(constant_count):
            tag = reader.read_u8()
            if tag == 1:
                offset, length = reader.pos, 8
                reader.pos += 8
            else:
                length = reader.read_u32()
                offset = reader.pos
                reader.pos = offset + length
            if reader.pos > len(blob):
                raise ValueError("Constant data extends beyond the container.")
            value = decode_constant(
                blob, seed_i, seed_w, salt, constant_index, tag, offset, length
            )
            constants.append(Constant(constant_index, tag, value, offset, length))

        instruction_count = reader.read_u32()
        if instruction_count > 10_000_000:
            raise ValueError("Implausible instruction count.")
        raw_ops, aa, bb, cc = [], [], [], []
        for _ in range(instruction_count):
            raw_ops.append(reader.read_u8())
            aa.append(reader.read_i32())
            bb.append(reader.read_i32())
            cc.append(reader.read_i32())

        instructions = []
        for pc, (raw, a, b, c) in enumerate(zip(raw_ops, aa, bb, cc), start=1):
            mask = rol32(salt, pc & 31) & 0xFF
            opcode = raw ^ mask
            if opcode not in OP_NAMES:
                raise ValueError(
                    f"Prototype {proto_index + 1}, instruction {pc}: "
                    f"unknown opcode {opcode}."
                )
            instructions.append(Instruction(pc, opcode, OP_NAMES[opcode], a, b, c))

        total_instructions += instruction_count
        prototypes.append(Prototype(
            proto_index + 1, salt, params, vararg, max_registers,
            upvalues, constants, instructions
        ))

    # These two trailing counts are present after the prototype array.
    native_count = reader.read_u32()
    closure_count = reader.read_u32()
    if reader.pos != len(blob):
        raise ValueError(
            f"Parser stopped at offset {reader.pos}; {len(blob) - reader.pos} "
            "container bytes remain. The format may have changed."
        )

    metadata = {
        "container_bytes": len(blob),
        "header_bytes": 13,
        "integrity": "passed",
        "integrity_value": f"0x{actual_check:08x}",
        "prototype_count": prototype_count,
        "instruction_count": total_instructions,
        "native_count": native_count,
        "closure_count": closure_count,
        "seed_i": f"0x{seed_i:08x}",
        "seed_w": f"0x{seed_w:08x}",
        "bytes_consumed": reader.pos,
    }
    return metadata, prototypes


def format_constant(value: Any) -> str:
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    return repr(value)


def format_instruction(ins: Instruction, proto: Prototype) -> str:
    a, b, c, op = ins.a, ins.b, ins.c, ins.opcode
    const = lambda idx: (
        f"K[{idx}]={format_constant(proto.constants[idx].value)}"
        if 0 <= idx < len(proto.constants) else f"K[{idx}]=<out-of-range>"
    )
    forms = {
        0: f"R[{a}] = R[{b}] // R[{c}]",
        1: f"R[{a}] = BUILTIN[{b}]",
        2: f"CALL R[{a}], args={b}, results={c}",
        3: f"R[{a}] = GLOBAL {const(b)}",
        4: f"FORPREP R[{a}], target={b}",
        5: f"R[{a}] = R[{b}]",
        6: f"R[{a}] = (R[{b}] ~= R[{c}])",
        7: f"R[{a}] = R[{b}][{const(c)}]",
        8: f"R[{a}] = (R[{b}] >= R[{c}])",
        9: f"R[{a}] = {str(b != 0)}",
        10: f"R[{a}] = R[{b}] % R[{c}]",
        11: f"R[{a}] = R[{b}] / R[{c}]",
        12: f"R[{a}] = R[{b}] ^ R[{c}]",
        13: f"R[{a}][R[{b}]] = R[{c}]",
        14: f"JMP {a}",
        15: f"TFORCALL R[{a}], count={b}, target={c}",
        16: f"R[{a}] = -R[{b}]",
        17: f"R[{a}] = {{ R[{b}] }}",
        18: f"R[{a}] = CLOSURE proto[{b + 1}]",
        19: f"CLEAR R[{a}..R[{a}+{b - 1}]]",
        20: f"R[{a}] = UPVALUE[{b}]",
        21: f"R[{a}] = R[{b}][R[{c}]]",
        22: f"RETURN R[{a}], count={b}, extra={c}",
        23: f"SETLIST R[{a}], first=R[{b}], table-index={c}",
        24: f"FORLOOP R[{a}], target={b}",
        25: f"R[{a}] = (R[{b}] > R[{c}])",
        26: f"R[{a}] = R[{b}] .. R[{c}]",
        27: f"R[{a}][{const(b)}] = R[{c}]",
        28: f"GLOBAL {const(b)} = R[{a}]",
        29: f"R[{a}] = #R[{b}]",
        30: f"R[{a}] = not R[{b}]",
        31: f"R[{a}][1] = R[{b}]",
        32: f"R[{a}] = (R[{b}] == R[{c}])",
        33: f"R[{a}] = {{}}",
        34: f"JMP {b} if not R[{a}]",
        35: f"R[{a}] = {const(b)}",
        36: f"UPVALUE[{a}] = R[{b}]",
        37: f"R[{a}] = (R[{b}] < R[{c}])",
        38: f"R[{a}] = R[{b}][1]; R[{a}+1] = R[{b}]",
        39: f"R[{a}] = R[{b}] + R[{c}]",
        40: f"R[{a}] = R[{b}] * R[{c}]",
        41: f"VARARG R[{a}], count={b}",
        42: f"R[{a}] = R[{b}] - R[{c}]",
        43: f"R[{a}] = R[{b}][{const(c)}]; R[{a}+1] = R[{b}]",
        44: f"R[{a}] = (R[{b}] <= R[{c}])",
        45: f"ITERPREP R[{a}]",
        46: f"JMP {b} if R[{a}]",
        47: f"R[{a}] = type(R[{b}])",
    }
    return forms.get(op, f"UNKNOWN_{op} {a}, {b}, {c}")


def render_disassembly(metadata: dict[str, Any], prototypes: list[Prototype]) -> str:
    lines = [
        "Devoid VM static disassembly",
        "============================",
        "Static analysis only: no Lua execution, network requests, or VM evaluation.",
        "",
        f"Container bytes:   {metadata['container_bytes']}",
        f"Integrity:         {metadata['integrity']} ({metadata['integrity_value']})",
        f"Prototypes:        {metadata['prototype_count']}",
        f"Instructions:     {metadata['instruction_count']}",
        f"Native references: {metadata['native_count']}",
        f"Closure refs:      {metadata['closure_count']}",
        "",
    ]
    for proto in prototypes:
        lines.extend([
            f"Prototype {proto.index}",
            "-" * (11 + len(str(proto.index))),
            f"params={proto.params} vararg={proto.vararg} "
            f"max_registers={proto.max_registers} salt=0x{proto.salt:08x}",
            f"upvalues={len(proto.upvalues)} constants={len(proto.constants)} "
            f"instructions={len(proto.instructions)}",
        ])
        if proto.upvalues:
            lines.append("  Upvalues:")
            for i, up in enumerate(proto.upvalues):
                kind_name = "register" if up["kind"] == 0 else "parent-upvalue"
                lines.append(f"    U[{i}] <- {kind_name}[{up['index']}]")
        if proto.constants:
            lines.append("  Constants:")
            for const in proto.constants:
                lines.append(
                    f"    K[{const.index}] (tag={const.tag}) = "
                    f"{format_constant(const.value)}"
                )
        lines.append("  Instructions:")
        for ins in proto.instructions:
            lines.append(
                f"    {ins.pc:04d}  {ins.name:<15} "
                f"A={ins.a:<6} B={ins.b:<6} C={ins.c:<6} "
                f"; {format_instruction(ins, proto)}"
            )
        lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Statically parse and disassemble a local Devoid VM container."
    )
    parser.add_argument("input", type=Path, help="DevoidHub Lua source file")
    parser.add_argument("-o", "--output", type=Path, default=Path("devoid_disassembly.txt"),
                        help="human-readable disassembly output")
    parser.add_argument("--json", dest="json_path", type=Path,
                        help="optional JSON metadata/prototype report")
    parser.add_argument("--stream-output", type=Path,
                        help="optional decoded VM stream binary output")
    args = parser.parse_args()

    try:
        source = args.input.read_text(encoding="utf-8")
        blob = extract_blob(source)
        metadata, prototypes = parse_container(blob)
        listing = render_disassembly(metadata, prototypes)
        args.output.write_text(listing + "\n", encoding="utf-8")
        if args.stream_output:
            seed_i = int(metadata["seed_i"], 16)
            seed_w = int(metadata["seed_w"], 16)
            stream = bytes(
                byte ^ zcw1(pos, seed_i, seed_w)
                for pos, byte in enumerate(blob[13:], start=13)
            )
            args.stream_output.write_bytes(stream)
        if args.json_path:
            report = dict(metadata)
            report["prototypes"] = [
                {
                    "index": p.index,
                    "params": p.params,
                    "vararg": p.vararg,
                    "max_registers": p.max_registers,
                    "upvalues": p.upvalues,
                    "constants": [asdict(c) for c in p.constants],
                    "instructions": [asdict(i) for i in p.instructions],
                }
                for p in prototypes
            ]
            args.json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n",
                                      encoding="utf-8")
        print("Devoid VM static disassembly")
        print(f"  Integrity:     {metadata['integrity']}")
        print(f"  Prototypes:    {metadata['prototype_count']}")
        print(f"  Instructions:  {metadata['instruction_count']}")
        print(f"  Listing:       {args.output}")
        if args.json_path:
            print(f"  JSON report:   {args.json_path}")
        if args.stream_output:
            print(f"  VM stream:     {args.stream_output}")
        return 0
    except (OSError, ValueError, struct.error) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
