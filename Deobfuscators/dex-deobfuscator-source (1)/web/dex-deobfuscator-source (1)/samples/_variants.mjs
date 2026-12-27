import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const D = require(path.join(root, 'web', 'deobfuscator.js'));

const cases = [
  ['uploads/ou.txt', 11800, 'ec8d711e2a69e9de7264242d1ae39805024ffda79c1f4001f7c31f173a574a7f'],
  ['samples/y7KdmHc8.luau', 11795, '48a34a2b4eda483f5f55bbc3c705cb157ac3ff6da52c928d4bc1a12d191f45f3'],
  ['samples/IaNxROmp.luau', 11798, '55207c00c816b41cf91017849abfbb4bf8700fe14135ac54c358bef1ea117bcd'],
  ['samples/6KQR05CH.luau', 11799, 'ed281bed5cec7f4325c2a6a98f3977f060fcd46350ad79cebaddde87d30689cd'],
  ['uploads/updated/MHU1eVW4.luau', 11, '336f365e3407c76220fd9683cb075331635d4b6cfab8a8421f48df0f80c73a13'],
  ['uploads/updated/q8rL1dfk.luau', 11, '336f365e3407c76220fd9683cb075331635d4b6cfab8a8421f48df0f80c73a13'],
  ['samples/user_uploads/adsasd.txt', 45, 'c7f8d34e53289ab2b2e3851e9fe25f5018342fc8bbc3c8528648b26df5298b9c'],
  ['samples/user_uploads/obfuscated (2).txt', 22, 'b28e29c5cf14ceae1bc31c8047a678d404e7179f5e02cb06daff39c88c355aae'],
  ['samples/user_uploads/obfuscated (4).txt', 33, 'c35473975f7ecbdaa67e69eee1241650d2693c9ecad70b8d598d4dc4f2fc83bf'],
  ['samples/user_uploads/tasdds.txt', 39, '54b400a01ffad6235d4340216db748923ba6905b4529d9a920df5f07a06020a6'],
  ['samples/user_uploads/txt (2).txt', 17, '1c9019a313e0a23c94737821c8c4f9468f8a6d965c3074532f4ca72c7c91ede9'],
  ['samples/user_uploads/txt (3).txt', 17, '1c9019a313e0a23c94737821c8c4f9468f8a6d965c3074532f4ca72c7c91ede9'],
  ['samples/user_uploads/txt.txt', 28, 'e7bf420a29dc91477232ab2fb1e4a4ea9da736e26a8bb60c478b7ac9597bb6ca'],
  ['samples/user_uploads/obfuscated.txt', 17050, 'd2cdc4a730cca0be8501732b70d37bdd4227fd34fa80bcb95e853e8456425d0a']
];

for (const [relativeFile, expectedLength, expectedHash] of cases) {
  const started = Date.now();
  const file = path.join(root, relativeFile);
  const result = D.deobfuscate(fs.readFileSync(file, 'utf8'));
  if (!result.final) throw new Error(`${relativeFile}: no final source; ${result.nestedDiagnostics.join('; ')}`);
  const hash = crypto.createHash('sha256').update(result.final).digest('hex');
  if (result.final.length !== expectedLength || hash !== expectedHash) {
    throw new Error(`${relativeFile}: mismatch (${result.final.length} bytes, ${hash})`);
  }
  console.log(`${relativeFile}: ${result.final.length} bytes, ${hash}, ${Date.now() - started} ms; ${result.nestedDiagnostics.join(' ')}`);
}
