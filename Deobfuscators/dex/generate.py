#!/usr/bin/env python3
"""Generate a Dexfuscator v1.0.4 file: the sample's outer text verbatim, our payload,
with the supplied anti-tamper compiled into the AST as its first statement.

    python3 generate.py <input.lua> <output.lua> [seed] [anti-tamper.lua]
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from gen.assemble import assemble

if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    seed = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else 1234
    tamper = sys.argv[4] if len(sys.argv) > 4 else os.path.join(HERE, 'protection', 'anti-tamper-source.lua')
    assemble(os.path.join(HERE, 'template', 'sample-v104.lua'), sys.argv[1], sys.argv[2],
             open(tamper, encoding='latin-1').read(), seed=seed)
