#!/usr/bin/env python3
"""Static Devoid loader container inspector.

This tool never evaluates Lua, contacts the loader API, or decrypts server payloads.
It extracts the embedded Base64 container, verifies its local integrity header,
and exports the position-masked byte stream for further format analysis.
"""
from __future__ import annotations

import argparse
import base64
import json
import re
import struct
import sys
from pathlib import Path

MASK32 = 0xFFFFFFFF
CHECK_XOR = 1928351913
CHECK_EXPECTED = 2036665790
HEADER_XOR = 1060173111


def u32(value: int) -> int:
    return value & MASK32


def rol32(value: int, count: int) -> int:
    count &= 31
    value &= MASK32
    return u32((value << count) | (value >> (32 - count if count else 32)))


def h9mi(seed: int, data: bytes) -> int:
    h = seed & MASK32
    for byte in data:
        previous = h
        h = u32((previous ^ byte) + rol32(previous, 7))
        h = u32(h ^ (h >> 11))
    return h


def zcw1(index: int, seed_i: int, seed_w: int) -> int:
    i = index
    h = u32(seed_i ^ i)
    h = u32(h + rol32(seed_w, i & 31))
    h = u32(h ^ (h >> 13))
    h = u32(h + (seed_i ^ ((i << 7) & MASK32)))
    h = u32(h ^ (h >> 15))
    h = u32(h + (seed_w ^ (i >> 3)))
    return (h ^ (h >> 8) ^ (h >> 16)) & 0xFF


def extract_blob(source: str) -> bytes:
    # The payload is passed as a quoted literal to the local _DV8Z decoder.
    matches = re.findall(r'_DV8Z\s*\(\s*"([A-Za-z0-9+/=]+)"\s*\)', source)
    if not matches:
        raise ValueError('Could not find a Base64 string passed to _DV8Z("...").')
    # Select the longest candidate to avoid unrelated short calls.
    encoded = max(matches, key=len)
    encoded = re.sub(r'\s+', '', encoded)
    try:
        return base64.b64decode(encoded, validate=True)
    except Exception as exc:
        raise ValueError(f'Embedded Base64 is invalid: {exc}') from exc


def inspect(data: bytes) -> dict:
    if len(data) < 13:
        raise ValueError(f'Container is too short ({len(data)} bytes; expected at least 13).')
    if data[0] != 181:
        raise ValueError(f'Unexpected container marker 0x{data[0]:02x}; expected 0xb5.')

    stored = struct.unpack_from('<I', data, 9)[0]
    left = h9mi(3590221428, data[:9])
    right = h9mi(3954087513, data[13:])
    jz2k = left ^ right ^ (stored ^ HEADER_XOR)
    actual_check = jz2k ^ CHECK_XOR
    if actual_check != CHECK_EXPECTED:
        raise ValueError(
            'Integrity check failed: '
            f'computed 0x{actual_check:08x}, expected 0x{CHECK_EXPECTED:08x}.'
        )

    seed_i = (1357417860 ^ jz2k) | 1
    seed_w = (3733569935 ^ rol32(jz2k, 13)) | 1

    # The local VM stream starts immediately after the 13-byte container header.
    encoded_stream = data[13:]
    decoded_stream = bytes(
        value ^ zcw1(position, seed_i, seed_w)
        for position, value in enumerate(encoded_stream)
    )
    return {
        "container_bytes": len(data),
        "marker": data[0],
        "header_bytes": 13,
        "embedded_stream_bytes": len(encoded_stream),
        "integrity": "passed",
        "integrity_value": f"0x{actual_check:08x}",
        "seed_i": f"0x{seed_i:08x}",
        "seed_w": f"0x{seed_w:08x}",
        "decoded_stream_bytes": len(decoded_stream),
        "decoded_stream": decoded_stream,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Statically inspect the local Devoid VM container (no execution)."
    )
    parser.add_argument("input", type=Path, help="DevoidHub Lua source file")
    parser.add_argument("-o", "--output", type=Path, default=Path("devoid_stream.bin"),
                        help="decoded stream output (default: devoid_stream.bin)")
    parser.add_argument("--json", dest="json_path", type=Path,
                        help="optional JSON metadata report")
    args = parser.parse_args()

    try:
        source = args.input.read_text(encoding="utf-8")
        blob = extract_blob(source)
        result = inspect(blob)
        args.output.write_bytes(result.pop("decoded_stream"))
        result["stream_output"] = str(args.output)
        if args.json_path:
            args.json_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print("Devoid container inspection")
        print(f"  Container:       {result['container_bytes']} bytes")
        print(f"  Embedded stream: {result['embedded_stream_bytes']} bytes")
        print(f"  Integrity:       {result['integrity']}")
        print(f"  Decoded stream:  {result['decoded_stream_bytes']} bytes")
        print(f"  Output:          {args.output}")
        if args.json_path:
            print(f"  Metadata:        {args.json_path}")
        print("\nNote: this exports the masked VM byte stream; it does not yet disassemble")
        print("prototype records or reconstruct executable Lua.")
        return 0
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
