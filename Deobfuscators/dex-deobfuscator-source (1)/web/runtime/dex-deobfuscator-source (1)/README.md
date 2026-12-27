# Dexfuscator browser tool

Open `web/index.html` through the preview server, or serve the `web` directory over HTTP:

```sh
./start_site.sh
# or
cd web
python3 -m http.server 8080 --bind 0.0.0.0
```

The source archive is self-contained: it includes the site, pinned runtime assets, all regression samples, expected-output fixtures, and test harnesses.

The decoder itself is self-contained and can also be imported in Node:

```js
const Dex = require('/home/user/web/deobfuscator.js');
const result = Dex.deobfuscate(protectedLuau);
const antiTamper = Dex.extractAntiTamper(protectedLuau);
```

## Workflows

- **Deobfuscate** — statically recovers Luau source. The Final Luau tab contains source only by default.
- **Get anti-tamper** — one-click static extraction of the packed-header check, VM sentinel check, restricted dynamic loader, and second-stage integrity checks. It never executes the protected input.
- **Include anti-tamper code in the Deobfuscate output** — unchecked by default. When checked, the extracted anti-tamper code is appended after the recovered source. This is the only way Deobfuscate includes it.
- **Luau runtime** — optional fallback. It executes the recovered loader inside the bundled pinned `@luau-rs/luau` WebAssembly sandbox and intercepts `loadstring`/`load` arguments to capture source. It has no host I/O, network, `require`, or Roblox APIs and stops after 180 seconds or when source is found.

The anti-tamper result is a readable extraction, not a byte-exact standalone protector. Encrypted padding, serialized VM bytecode, and the recovered payload are omitted.

## Validation

```sh
node /home/user/samples/_variants.mjs
node /home/user/runtime_test/browser_test.mjs
node /home/user/runtime_test/updated_browser_test.mjs
node /home/user/runtime_test/all_uploads_browser_test.mjs
node /home/user/runtime_test/nested_runtime_test.mjs
```

Validated SHA-256 values:

| Sample | Final bytes | SHA-256 |
|---|---:|---|
| `uploads/ou.txt` (inline v1.0.3) | 11,800 | `ec8d711e2a69e9de7264242d1ae39805024ffda79c1f4001f7c31f173a574a7f` |
| `samples/y7KdmHc8.luau` | 11,795 | `48a34a2b4eda483f5f55bbc3c705cb157ac3ff6da52c928d4bc1a12d191f45f3` |
| `samples/IaNxROmp.luau` | 11,798 | `55207c00c816b41cf91017849abfbb4bf8700fe14135ac54c358bef1ea117bcd` |
| `samples/6KQR05CH.luau` | 11,799 | `ed281bed5cec7f4325c2a6a98f3977f060fcd46350ad79cebaddde87d30689cd` |
| `uploads/updated/MHU1eVW4.luau` (refreshed names + permuted nibbles + compact loader) | 11 | `336f365e3407c76220fd9683cb075331635d4b6cfab8a8421f48df0f80c73a13` |
| `uploads/updated/q8rL1dfk.luau` (refreshed names + permuted nibbles + compact loader) | 11 | `336f365e3407c76220fd9683cb075331635d4b6cfab8a8421f48df0f80c73a13` |
| `samples/user_uploads/adsasd.txt` | 45 | `c7f8d34e53289ab2b2e3851e9fe25f5018342fc8bbc3c8528648b26df5298b9c` |
| `samples/user_uploads/obfuscated (2).txt` | 22 | `b28e29c5cf14ceae1bc31c8047a678d404e7179f5e02cb06daff39c88c355aae` |
| `samples/user_uploads/obfuscated (4).txt` | 33 | `c35473975f7ecbdaa67e69eee1241650d2693c9ecad70b8d598d4dc4f2fc83bf` |
| `samples/user_uploads/tasdds.txt` | 39 | `54b400a01ffad6235d4340216db748923ba6905b4529d9a920df5f07a06020a6` |
| `samples/user_uploads/txt (2).txt` | 17 | `1c9019a313e0a23c94737821c8c4f9468f8a6d965c3074532f4ca72c7c91ede9` |
| `samples/user_uploads/txt (3).txt` | 17 | `1c9019a313e0a23c94737821c8c4f9468f8a6d965c3074532f4ca72c7c91ede9` |
| `samples/user_uploads/txt.txt` | 28 | `e7bf420a29dc91477232ab2fb1e4a4ea9da736e26a8bb60c478b7ac9597bb6ca` |
| `samples/user_uploads/obfuscated.txt` (64-row compact loader) | 17,050 | `d2cdc4a730cca0be8501732b70d37bdd4227fd34fa80bcb95e853e8456425d0a` |

The refreshed samples randomize the payload/replacement/key-table field names, permute stored nibbles before byte decoding, and add a compact second nested loader. The decoder resolves those changes from each input and verifies both nested integrity hashes. The attached samples recover different payloads, including full multi-kilobyte Luau scripts, demonstrating that output is derived from the input rather than hardcoded. The compact-loader parser supports arbitrary row counts and permutation tables; the 1.2 MB `obfuscated.txt` sample uses 64 rows and recovers 17,050 bytes.

The runtime fallback now tries the recovered compact nested loader first, then the outer recovered loader, then the original input. Each attempt runs in the sandboxed worker and intercepts `loadstring`/`load` arguments without exposing a compiler to the protected code.

Generated anti-tamper extractions are in `samples/*.anti_tamper.luau`; validated final sources are in `samples/*.validated.luau` and `uploads/updated/*.validated.luau`.
