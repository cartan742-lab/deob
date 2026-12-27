/* Dexfuscator v1.0.3 static deobfuscator
 * Pure JavaScript. Never executes protected Luau.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.DexDeobfuscator = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
    "use strict";

    class DexError extends Error {
        constructor(message, detail) { super(message); this.name = "DexError"; this.detail = detail; }
    }

    function luaUnescape(s) {
        let out = "", i = 0;
        while (i < s.length) {
            if (s[i] !== "\\") { out += s[i++]; continue; }
            if (++i >= s.length) throw new DexError("Trailing backslash in Lua string");
            const c = s[i++];
            const simple = { n: "\n", r: "\r", t: "\t", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'" };
            if (Object.prototype.hasOwnProperty.call(simple, c)) out += simple[c];
            else if (c === "z") { while (i < s.length && /\s/.test(s[i])) i++; }
            else if (c === "x" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i, i + 2))) { out += String.fromCharCode(parseInt(s.slice(i, i + 2), 16)); i += 2; }
            else if (c === "u" && s[i] === "{") {
                const end = s.indexOf("}", i + 1);
                if (end < 0 || !/^[0-9A-Fa-f]+$/.test(s.slice(i + 1, end))) throw new DexError("Invalid Lua \\u{...} escape");
                out += String.fromCodePoint(parseInt(s.slice(i + 1, end), 16)); i = end + 1;
            } else if (c >= "0" && c <= "9") {
                let d = c;
                while (i < s.length && d.length < 3 && s[i] >= "0" && s[i] <= "9") d += s[i++];
                const v = parseInt(d, 10); if (v > 255) throw new DexError(`Decimal escape ${d} exceeds 255`);
                out += String.fromCharCode(v);
            } else out += c;
        }
        return out;
    }

    function extractPayload(source) {
        // Newer builds randomize the payload field name. The long-bracket
        // payload remains the format anchor; prefer the largest candidate.
        const re = /\b([A-Za-z_]\w*)=\[==\[/g;
        let m, found = null;
        while ((m = re.exec(source))) {
            const start = m.index + m[1].length + 5;
            const end = source.indexOf("]==]", start);
            if (end < 0) continue;
            const candidate = { index: m.index, name: m[1], start, end, length: end - start };
            if (!found || candidate.length > found.length) found = candidate;
        }
        if (!found) throw new DexError("No long-bracket protected payload field found");
        return { name: found.name, raw: source.slice(found.start, found.end), offset: found.index };
    }

    function scanLuaTable(source, open) {
        let depth = 0, quote = null, escaped = false;
        for (let i = open; i < source.length; i++) {
            const ch = source[i];
            if (quote) {
                if (escaped) escaped = false;
                else if (ch === "\\") escaped = true;
                else if (ch === quote) quote = null;
                continue;
            }
            if (ch === '"' || ch === "'") { quote = ch; continue; }
            if (ch === "{") depth++;
            else if (ch === "}" && --depth === 0) return { body: source.slice(open + 1, i), end: i };
        }
        return null;
    }

    function extractD3(source) {
        // The replacement table is a single-line map of one-character strings
        // to five-character strings. Its variable name is randomized, and some
        // values contain literal braces, so scan quoted Lua strings rather than
        // using a brace-delimited regular expression.
        const tableRe = /\b([A-Za-z_]\w*)=\{/g;
        let m, best = null;
        while ((m = tableRe.exec(source))) {
            const table = scanLuaTable(source, m.index + m[1].length + 1);
            if (!table) continue;
            const map = new Map();
            const re = /\["((?:\\.|[^"\\])*)"\]="((?:\\.|[^"\\])*)"/g;
            let e;
            while ((e = re.exec(table.body))) map.set(luaUnescape(e[1]), luaUnescape(e[2]));
            if (map.size >= 8 && [...map.values()].every(v => v.length === 5)) best = map;
            tableRe.lastIndex = table.end + 1;
        }
        if (!best) throw new DexError("Five-character replacement table not found");
        return best;
    }

    function extractT(source) {
        const re = /\b([A-Za-z_]\w*)=\{([0-9,\s]+)\}/g;
        let m, best = null;
        while ((m = re.exec(source))) {
            const vals = m[2].split(",").map(x => x.trim()).filter(Boolean).map(Number);
            if (vals.length === 16 && vals.every(Number.isFinite)) best = vals;
        }
        if (!best) throw new DexError("16-entry numeric key table not found");
        return best;
    }

    function decodePacked(raw, d3) {
        let p = raw.slice(4); // Lua string.sub(payload, 5)
        let out = "";
        for (const ch of p) out += d3.has(ch) ? d3.get(ch) : ch;
        if (out.length % 5 !== 0) throw new DexError(`Expanded payload length ${out.length} is not divisible by 5`);
        const bytes = new Uint8Array((out.length / 5) * 4);
        let w = 0;
        for (let i = 0; i < out.length; i += 5) {
            let v = 0;
            for (let j = 0; j < 5; j++) {
                const n = out.charCodeAt(i + j) - 38;
                if (n < 0 || n >= 85) throw new DexError(`Invalid payload character ${JSON.stringify(out[i + j])} at ${i + j}`);
                v = v * 85 + n;
            }
            if (v > 0xffffffff) throw new DexError("Base85 word overflow");
            bytes[w++] = v & 255; bytes[w++] = (v >>> 8) & 255; bytes[w++] = (v >>> 16) & 255; bytes[w++] = (v >>> 24) & 255;
        }
        return bytes;
    }

    function u32(b, o) {
        if (o < 0 || o + 4 > b.length) throw new DexError(`u32 read out of bounds at ${o}`);
        return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    }
    function rotl(x, n) { n &= 31; return ((x << n) | (x >>> (32 - n))) >>> 0; }
    function rotr(x, n) { n &= 31; return ((x >>> n) | (x << (32 - n))) >>> 0; }

    function rc4(input, key) {
        const S = new Uint8Array(256);
        for (let i = 0; i < 256; i++) S[i] = i;
        let j = 0;
        for (let i = 0; i < 256; i++) {
            j = (j + S[i] + key[i % key.length]) & 255;
            [S[i], S[j]] = [S[j], S[i]];
        }
        const out = new Uint8Array(input.length);
        let i = 0; j = 0;
        for (let k = 0; k < input.length; k++) {
            i = (i + 1) & 255; j = (j + S[i]) & 255;
            [S[i], S[j]] = [S[j], S[i]];
            out[k] = input[k] ^ S[(S[i] + S[j]) & 255];
        }
        return out;
    }

    function decodeProtected(source) {
        const payload = extractPayload(source);
        const d3 = extractD3(source);
        const t = extractT(source);
        const packed = decodePacked(payload.raw, d3);
        if (packed.length < 20) throw new DexError("Packed payload is too short");
        const expected = u32(packed, 0), seed = u32(packed, 4), zlen = u32(packed, 8), llen = u32(packed, 12), wlen = u32(packed, 16);
        const total = zlen + llen + wlen;
        if (20 + total > packed.length) throw new DexError(`Header lengths exceed packed data (${20 + total} > ${packed.length})`);
        const headerOk = (((t[0] ^ t[1]) >>> 0) === expected);
        const key1 = new Uint8Array(16);
        for (let i = 0; i < 16; i++) key1[i] = ((t[i] ^ (seed >>> ((i % 4) * 8))) & 255);
        let raw = rc4(packed.subarray(20, 20 + total), key1);

        // Constant directory
        const count = u32(raw, 0);
        if (count > 100000) throw new DexError(`Implausible constant count ${count}`);
        const entries = [];
        let h = 4;
        for (let i = 1; i <= count; i++) {
            if (h + 7 > raw.length) throw new DexError("Constant directory overruns buffer");
            const flag = raw[h], q = raw[h + 1], v = raw[h + 2], len = u32(raw, h + 3);
            if (v < 1 || v > 16) throw new DexError(`Constant ${i} has invalid key index ${v}`);
            if (h + 7 + len > raw.length) throw new DexError(`Constant ${i} overruns buffer`);
            entries.push({ index: i, offset: h, flag, q, v, length: len });
            h += 7 + len;
        }
        if (h > zlen) throw new DexError(`Constant directory ends at ${h}, beyond declared length ${zlen}`);

        const constants = new Array(count + 1);
        for (const ent of entries) {
            const R = t[ent.v - 1];
            const n = rotl(R, ent.q);
            const C = rotr((ent.index * 93901) >>> 0, (ent.q % 7) + 1);
            const P = (n ^ C) >>> 0;
            let s = P % 268435456;
            const b = new Uint8Array(ent.length);
            for (let k = 0; k < ent.length; k++) {
                s = (829307 * s + 160273017) % 268435456;
                const d = (rotl(P, (k % 7) + 1) >>> ((k % 4) * 8)) & 255;
                const l = (s >>> 12) & 255;
                const Y = (l ^ d ^ ((k * 41) & 255)) & 255;
                b[k] = raw[ent.offset + 7 + k] ^ Y;
            }
            let value;
            if (ent.flag === 2) {
                const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
                value = dv.getFloat64(0, true);
                if (Number.isInteger(value) && value > -9007199254740992 && value < 9007199254740992) value = Math.trunc(value);
            } else {
                value = new TextDecoder("utf-8", { fatal: false }).decode(b);
            }
            constants[ent.index] = { flag: ent.flag, q: ent.q, v: ent.v, length: ent.length, value };
        }

        // Second RC4 pass over AST region.
        const key2 = new Uint8Array(256);
        for (let i = 0; i < 256; i++) key2[i] = (t[i % 16] >>> ((i % 4) * 8)) & 255;
        const astBytes = rc4(raw.subarray(zlen, zlen + llen), key2);
        const trailing = raw.slice(zlen + llen);

        return { payloadName: payload.name, payloadOffset: payload.offset, d3Size: d3.size, t, packed, header: { expected, seed, zlen, llen, wlen, headerOk }, raw, constants, astBytes, trailing };
    }

    class AstParser {
        constructor(bytes) { this.b = bytes; this.p = 0; this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
        u8() { if (this.p >= this.b.length) throw new DexError(`AST u8 read out of bounds at ${this.p}`); return this.b[this.p++]; }
        u32() { if (this.p + 4 > this.b.length) throw new DexError(`AST u32 read out of bounds at ${this.p}`); const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
        flag() { return this.u8() === 1; }
        stmtList() { const n = this.u32(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = this.stmt(); return a; }
        exprList() { const n = this.u8(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = this.expr(); return a; }
        idList() { const n = this.u8(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = this.u32(); return a; }
        lvalue() {
            const t = this.u8();
            if (t === 1) return { t: "name", id: this.u32() };
            if (t === 2) return { t: "index_name", obj: this.expr(), id: this.u32() };
            return { t: "index", obj: this.expr(), key: this.expr() };
        }
        stmt() {
            const t = this.u8();
            switch (t) {
                case 1: return { t: "local", names: this.idList(), values: this.exprList() };
                case 2: { const n = this.u8(), targets = new Array(n); for (let i = 0; i < n; i++) targets[i] = this.lvalue(); return { t: "assign", targets, values: this.exprList() }; }
                case 3: return { t: "compound", op: this.u8(), target: this.lvalue(), value: this.expr() };
                case 4: {
                    const kind = this.u8();
                    const target = kind === 1 ? { kind: "local", id: this.u32() } : { kind: "lvalue", lv: this.lvalue() };
                    const n = this.u8(), params = new Array(n); for (let i = 0; i < n; i++) params[i] = this.u32();
                    const method = this.flag(), body = this.stmtList();
                    return { t: "function", target, params, method, body };
                }
                case 5: {
                    const n = this.u8(), clauses = new Array(n);
                    for (let i = 0; i < n; i++) clauses[i] = { cond: this.expr(), body: this.stmtList() };
                    const hasElse = this.flag(), otherwise = hasElse ? this.stmtList() : null;
                    return { t: "if", clauses, else: otherwise };
                }
                case 6: return { t: "while", cond: this.expr(), body: this.stmtList() };
                case 7: return { t: "repeat", body: this.stmtList(), cond: this.expr() };
                case 8: {
                    const vari = this.u32(), start = this.expr(), stop = this.expr(), step = this.flag() ? this.expr() : null, body = this.stmtList();
                    return { t: "fornum", var: vari, start, stop, step, body };
                }
                case 9: return { t: "forin", names: this.idList(), values: this.exprList(), body: this.stmtList() };
                case 10: return { t: "return", values: this.exprList() };
                case 11: return { t: "break" };
                case 12: return { t: "continue" };
                case 13: return { t: "do", body: this.stmtList() };
                case 14: return { t: "exprstmt", expr: this.expr() };
                case 15: return { t: "integrity", id: this.u32() };
                default: throw new DexError(`Unknown AST statement type ${t} at ${this.p - 1}`);
            }
        }
        expr() {
            const t = this.u8();
            switch (t) {
                case 20: return { t: "nil" };
                case 21: return { t: "bool", value: this.flag() };
                case 22: return { t: "vararg" };
                case 23: return { t: "const", id: this.u32() };
                case 24: return { t: "global", id: this.u32() };
                case 25: return { t: "unary", op: this.u8(), value: this.expr() };
                case 26: return { t: "binary", op: this.u8(), left: this.expr(), right: this.expr() };
                case 27: {
                    const n = this.u8(), clauses = new Array(n);
                    for (let i = 0; i < n; i++) clauses[i] = { cond: this.expr(), value: this.expr() };
                    return { t: "ifexpr", clauses, else: this.expr() };
                }
                case 28: {
                    const n = this.u8(), params = new Array(n); for (let i = 0; i < n; i++) params[i] = this.u32();
                    const vararg = this.flag(), body = this.stmtList();
                    return { t: "function", params, vararg, body };
                }
                case 29: {
                    const n = this.u32(), fields = new Array(n);
                    for (let i = 0; i < n; i++) {
                        const k = this.u8();
                        if (k === 1) fields[i] = { kind: "list", value: this.expr() };
                        else if (k === 2) fields[i] = { kind: "named", id: this.u32(), value: this.expr() };
                        else fields[i] = { kind: "keyed", key: this.expr(), value: this.expr() };
                    }
                    return { t: "table", fields };
                }
                case 30: return { t: "index_name", obj: this.expr(), id: this.u32() };
                case 31: return { t: "index", obj: this.expr(), key: this.expr() };
                case 32: return { t: "call", func: this.expr(), args: this.exprList() };
                case 33: return { t: "methodcall", obj: this.expr(), id: this.u32(), args: this.exprList() };
                case 34: return { t: "group", value: this.expr() };
                default: throw new DexError(`Unknown AST expression type ${t} at ${this.p - 1}`);
            }
        }
    }

    const BIN = {
        1: ["+", 5], 2: ["-", 5], 3: ["*", 6], 4: ["/", 6], 5: ["//", 6], 6: ["%", 6], 7: ["^", 8],
        8: ["..", 4], 9: ["==", 3], 10: ["~=", 3], 11: ["<", 3], 12: ["<=", 3], 13: [">", 3], 14: [">=", 3],
        15: ["and", 2], 16: ["or", 1]
    };
    const UN = { 1: "not ", 2: "-", 3: "#" };

    function quoteLua(s) {
        let out = '"';
        for (const ch of s) {
            const o = ch.codePointAt(0);
            if (ch === '"') out += '\\"';
            else if (ch === "\\") out += "\\\\";
            else if (ch === "\n") out += "\\n";
            else if (ch === "\r") out += "\\r";
            else if (ch === "\t") out += "\\t";
            else if (o < 32 || o === 127) out += "\\" + String(o).padStart(3, "0");
            else out += ch;
        }
        return out + '"';
    }
    function numLua(v) {
        if (Number.isNaN(v)) return "(0/0)";
        if (v === Infinity) return "(1/0)";
        if (v === -Infinity) return "(-1/0)";
        if (Object.is(v, -0)) return "-0";
        if (Number.isInteger(v)) return String(v);
        return String(v);
    }

    class Renderer {
        constructor(constants) { this.c = constants; }
        cv(i) { return this.c[i].value; }
        name(i) { const v = this.cv(i); if (typeof v !== "string") throw new DexError(`Constant ${i} is not an identifier`); return v; }
        expr(e, parentPrec = 0) {
            let text, prec = 10;
            switch (e.t) {
                case "nil": text = "nil"; break;
                case "bool": text = e.value ? "true" : "false"; break;
                case "vararg": text = "..."; break;
                case "const": { const v = this.cv(e.id); text = typeof v === "string" ? quoteLua(v) : numLua(v); break; }
                case "global": case "name": text = this.name(e.id); break;
                case "unary": {
                    prec = 7; text = UN[e.op] + this.expr(e.value, prec);
                    if (e.op === 2 && e.value.t === "unary" && e.value.op === 2) text = "- " + this.expr(e.value, prec);
                    break;
                }
                case "binary": {
                    const [sym, p] = BIN[e.op]; if (!sym) throw new DexError(`Unknown binary op ${e.op}`);
                    prec = p; const rightAssoc = e.op === 7 || e.op === 8;
                    const left = this.expr(e.left, rightAssoc ? p + 1 : p);
                    const right = this.expr(e.right, rightAssoc ? p : p + 1);
                    text = left + " " + sym + " " + right; break;
                }
                case "ifexpr": {
                    const parts = [];
                    for (const c of e.clauses) parts.push((parts.length ? "elseif" : "if") + " " + this.expr(c.cond) + " then " + this.expr(c.value));
                    parts.push("else " + this.expr(e.else)); text = parts.join(" "); prec = 0; break;
                }
                case "function": {
                    const ps = e.params.map(i => this.name(i)); if (e.vararg) ps.push("...");
                    text = "function(" + ps.join(", ") + ")\n" + this.block(e.body, 1) + "\n" + this.ind(1) + "end"; break;
                }
                case "table": {
                    const fs = e.fields.map(f => f.kind === "list" ? this.expr(f.value) : f.kind === "named" ? this.name(f.id) + " = " + this.expr(f.value) : "[" + this.expr(f.key) + "] = " + this.expr(f.value));
                    text = "{" + fs.join(", ") + "}"; break;
                }
                case "index_name": case "index": {
                    const base = this.needsBaseParens(e.obj) ? "(" + this.expr(e.obj) + ")" : this.expr(e.obj, 10);
                    text = base + (e.t === "index_name" ? "." + this.name(e.id) : "[" + this.expr(e.key) + "]"); break;
                }
                case "call": {
                    const base = this.needsBaseParens(e.func) ? "(" + this.expr(e.func) + ")" : this.expr(e.func, 10);
                    text = base + "(" + e.args.map(x => this.expr(x)).join(", ") + ")"; break;
                }
                case "methodcall": {
                    const base = this.needsBaseParens(e.obj) ? "(" + this.expr(e.obj) + ")" : this.expr(e.obj, 10);
                    text = base + ":" + this.name(e.id) + "(" + e.args.map(x => this.expr(x)).join(", ") + ")"; break;
                }
                case "group": text = "(" + this.expr(e.value) + ")"; break;
                default: throw new DexError(`Cannot render expression ${e.t}`);
            }
            return prec < parentPrec ? "(" + text + ")" : text;
        }
        needsBaseParens(e) { return ["function", "binary", "unary", "ifexpr"].includes(e.t); }
        ind(n) { return "    ".repeat(n); }
        block(stmts, level) { return stmts.map(s => this.stmt(s, level)).join("\n"); }
        target(lv) {
            if (lv.t === "name") return this.name(lv.id);
            if (lv.t === "index_name") return this.expr(lv.obj, 10) + "." + this.name(lv.id);
            return this.expr(lv.obj, 10) + "[" + this.expr(lv.key) + "]";
        }
        stmt(s, level = 0) {
            const p = this.ind(level);
            switch (s.t) {
                case "local": return p + "local " + s.names.map(i => this.name(i)).join(", ") + (s.values.length ? " = " + s.values.map(x => this.expr(x)).join(", ") : "");
                case "assign": return p + s.targets.map(x => this.target(x)).join(", ") + " = " + s.values.map(x => this.expr(x)).join(", ");
                case "compound": return p + this.target(s.target) + " " + BIN[s.op][0] + "= " + this.expr(s.value);
                case "function": {
                    const tg = s.target;
                    let lhs = tg.kind === "local" ? "local function " + this.name(tg.id) : "function " + this.target(tg.lv);
                    const ps = s.params.map(i => this.name(i));
                    if (s.method) ps.unshift("self");
                    lhs += "(" + ps.join(", ") + ")";
                    return p + lhs + "\n" + this.block(s.body, level + 1) + "\n" + p + "end";
                }
                case "if": {
                    const out = [];
                    s.clauses.forEach((c, i) => { out.push(p + (i ? "elseif " : "if ") + this.expr(c.cond) + " then"); out.push(this.block(c.body, level + 1)); });
                    if (s.else) { out.push(p + "else"); out.push(this.block(s.else, level + 1)); }
                    out.push(p + "end"); return out.join("\n");
                }
                case "while": return p + "while " + this.expr(s.cond) + " do\n" + this.block(s.body, level + 1) + "\n" + p + "end";
                case "repeat": return p + "repeat\n" + this.block(s.body, level + 1) + "\n" + p + "until " + this.expr(s.cond);
                case "fornum": return p + "for " + this.name(s.var) + " = " + this.expr(s.start) + ", " + this.expr(s.stop) + (s.step ? ", " + this.expr(s.step) : "") + " do\n" + this.block(s.body, level + 1) + "\n" + p + "end";
                case "forin": return p + "for " + s.names.map(i => this.name(i)).join(", ") + " in " + s.values.map(x => this.expr(x)).join(", ") + " do\n" + this.block(s.body, level + 1) + "\n" + p + "end";
                case "return": return p + "return" + (s.values.length ? " " + s.values.map(x => this.expr(x)).join(", ") : "");
                case "break": case "continue": return p + s.t;
                case "do": return p + "do\n" + this.block(s.body, level + 1) + "\n" + p + "end";
                case "exprstmt": return p + this.expr(s.expr);
                case "integrity": return p + "-- [protector integrity check removed: " + quoteLua(String(this.cv(s.id))) + "]";
                default: throw new DexError(`Cannot render statement ${s.t}`);
            }
        }
    }


    function lowbitMask(n) {
        if (n === 0) return 31;
        return (1 << ((n & -n).toString(2).length)) - 1;
    }

    function decodePositionMask(bytes) {
        const out = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) {
            const offset = i & 31;
            const block = i >>> 5;
            let key = lowbitMask(offset);
            if (offset === 16) key ^= lowbitMask(block + 2) << 5;
            out[i] = bytes[i] ^ key;
        }
        return out;
    }

    function decodeNestedBytes(bytes, verify) {
        const attempts = [];
        let integrityProblem = "";
        function add(candidate, note, integrityBytes) {
            try {
                if (verify) {
                    const problem = verify(integrityBytes || candidate);
                    if (problem) { integrityProblem = problem; return; }
                }
                const text = new TextDecoder("utf-8", { fatal: true }).decode(candidate);
                if (/^\s*(?:(?:local|function|return|if|for|while|repeat|do|end)\b|[A-Za-z_]\w*\s*=)/.test(text)) attempts.push({ text, note });
            } catch (_) {}
        }
        add(bytes, "direct UTF-8", bytes);
        add(decodePositionMask(bytes), "two-level low-bit position mask", bytes);
        if (!attempts.length) throw new DexError(verify ? "Decoded second stage failed its declared length/hash checks or was not valid UTF-8 in a supported nested-loader variant" + (integrityProblem ? " (" + integrityProblem + ")" : "") : "Decoded second stage was not valid UTF-8 in a supported nested-loader variant");
        return attempts[0];
    }

    function recoverCompactLoader(source, diagnostics) {
        const log = diagnostics || (()=>{});
        try {
            const arrays = [...source.matchAll(/local\s+([A-Za-z_]\w*)=\{([0-9, ]+)\}/g)].map(m => ({ name: m[1], values: m[2].split(",").map(Number) }));
            if (arrays.length < 3) return null;
            const byArray = new Map(arrays.map(a => [a.name, a.values]));
            const helper = (seed, mulc, addc, modn) => { let h = 0; for (const b of seed) h = (h * mulc + b + addc) % modn; return h; };
            const states = [];
            const assignment = /local\s+([A-Za-z_]\w*)\s*=\s*(?:[A-Za-z_]\w*\(([A-Za-z_]\w*),\s*(\d+),\s*(\d+),\s*(\d+)\)|([A-Za-z_]\w*)\[\([A-Za-z_]\w*\(([A-Za-z_]\w*),\s*(\d+),\s*(\d+),\s*(\d+)\)\s*%\s*(\d+)\)\s*\+\s*1\])/g;
            let m;
            while ((m = assignment.exec(source)) && states.length < 6) {
                if (m[2] !== undefined) {
                    const seed = byArray.get(m[2]);
                    if (!seed) return null;
                    const value = helper(seed, +m[3], +m[4], +m[5]);
                    states.push({ name: m[1], value: value === 0 ? 1 : value });
                } else {
                    const primes = byArray.get(m[6]), seed = byArray.get(m[7]);
                    if (!primes || !seed) return null;
                    states.push({ name: m[1], value: primes[helper(seed, +m[8], +m[9], +m[10]) % +m[11]] });
                }
            }
            if (states.length !== 6 || states.some(x => !Number.isFinite(x.value))) return null;
            const rows = [];
            const rowTableRe = /\blocal\s+[A-Za-z_]\w*\s*=\s*\{/g;
            let rowMatch;
            while ((rowMatch = rowTableRe.exec(source))) {
                const open = rowMatch.index + rowMatch[0].lastIndexOf("{");
                const table = scanLuaTable(source, open);
                if (!table) continue;
                if (/^\s*\{/.test(table.body)) {
                    const parsedRows = [];
                    let cursor = 0;
                    while (cursor < table.body.length) {
                        while (cursor < table.body.length && /[\s,]/.test(table.body[cursor])) cursor++;
                        if (cursor >= table.body.length) break;
                        if (table.body[cursor] !== "{") { parsedRows.length = 0; break; }
                        const row = scanLuaTable(table.body, cursor);
                        if (!row) { parsedRows.length = 0; break; }
                        const values = row.body.split(",").map(x => x.trim()).filter(Boolean).map(Number);
                        if (!values.length || values.some(v => !Number.isInteger(v) || v < 0 || v > 255)) { parsedRows.length = 0; break; }
                        parsedRows.push(values);
                        cursor = row.end + 1;
                    }
                    if (parsedRows.length) rows.push(...parsedRows);
                }
                rowTableRe.lastIndex = table.end + 1;
            }
            if (!rows.length) return null;
            let permutation = rows.length === 1 ? [1] : null;
            if (!permutation) {
                for (const a of arrays) {
                    if (a.values.length === rows.length && a.values.every((v, i) => v >= 1 && v <= rows.length) && new Set(a.values).size === rows.length) { permutation = a.values; break; }
                }
            }
            if (!permutation) return null;
            const wire = permutation.flatMap(i => rows[i - 1]);
            if (wire.some(v => !Number.isInteger(v) || v < 0 || v > 255)) return null;
            const byName = Object.fromEntries(states.map(x => [x.name, x.value]));
            const bytes = new Uint8Array(wire.length);
            for (let i = 0; i < wire.length; i++) {
                let value = wire[i];
                value ^= (byName[states[0].name] + i * byName[states[1].name] + byName[states[2].name]) % 256;
                value ^= (byName[states[3].name] + i * byName[states[4].name] + byName[states[5].name]) % 256;
                bytes[i] = value & 255;
            }
            let hashName = null, hashMul = null;
            for (const candidate of source.matchAll(/local\s+([A-Za-z_]\w*)\s*=\s*0/g)) {
                const formula = source.match(new RegExp(escapeRe(candidate[1]) + "\\s*=\\s*\\(" + escapeRe(candidate[1]) + "\\s*\\*\\s*(\\d+)\\s*\\+\\s*[A-Za-z_]\\w*\\s*\\+\\s*[A-Za-z_]\\w*\\s*\\)\\s*%\\s*2147483647"));
                if (formula && +formula[1] === 65599) { hashName = candidate[1]; hashMul = +formula[1]; break; }
            }
            const expectedHash = hashName && source.match(new RegExp("if\\s+" + escapeRe(hashName) + "\\s*~=\\s*(\\d+)\\s+then"));
            if (!expectedHash) return null;
            let hash = 0;
            for (let i = 0; i < bytes.length; i++) hash = (hash * hashMul + bytes[i] + i + 1) % 2147483647;
            if (hash !== +expectedHash[1]) throw new DexError("compact-loader source hash " + hash + " (expected " + expectedHash[1] + ")");
            const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            log("Compact nested loader: declared source hash " + hash + " verified; recovered " + bytes.length + " bytes.");
            return text;
        } catch (e) { log("Compact nested loader error: " + (e.message || e)); return null; }
    }

    function recoverFinal(r, diagnostics, details) {
        const log = diagnostics || (()=>{});
        const recovered = details || {};
        try {
            const rowsStmt = r.ast.find(n => n && n.t === "local" && n.values[0] && n.values[0].t === "table" && n.values[0].fields.length > 1 && n.values[0].fields[0].value.t === "table");
            if (!rowsStmt) { log("No nested fragment-row table found."); return null; }
            const permStmt = r.ast.find(n => n && n.t === "local" && n.values[0] && n.values[0].t === "table" && n.values[0].fields.length === rowsStmt.values[0].fields.length && n.values[0].fields[0].value.t === "const");
            if (!permStmt) { log("No matching fragment permutation table found."); return null; }
            const rows = rowsStmt.values[0].fields.map(f => f.value.fields.map(x => x.value && x.value.t === "const" ? r.constants[x.value.id].value : NaN));
            const perm = permStmt.values[0].fields.map(f => f.value && f.value.t === "const" ? r.constants[f.value.id].value : NaN);
            if (rows.some(row => row.some(x => !Number.isInteger(x) || x < 0 || x > 15)) || perm.some(x => !Number.isInteger(x) || x < 1 || x > rows.length)) {
                log("Fragment values are not valid nibbles/permutation indices."); return null;
            }

            const helpers = [...r.outer.matchAll(/local function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)([\s\S]*?)\nend/g)];
            const helperMatch = helpers.find(x => /\*\s*mulc/.test(x[3]));
            if (!helperMatch) { log("No arithmetic key-schedule helper found."); return null; }
            const helperName = helperMatch[1];
            function helper(seed, mulc, addc, modn) { let h = 0; for (const b of seed) h = (h * mulc + b + addc) % modn; return h; }
            const seedNames = [], seeds = [];
            const tableRe = /local\s+([A-Za-z_]\w*)\s*=\s*\{([0-9, ]+)\}/g;
            const seedTables = []; let sm;
            while ((sm = tableRe.exec(r.outer)) && seedTables.length < 4) seedTables.push({ name: sm[1], values: sm[2].split(",").map(Number) });
            if (seedTables.length < 4) { log("Expected three seed arrays and one lookup array; found " + seedTables.length + "."); return null; }
            for (let i = 0; i < 3; i++) { seedNames.push(seedTables[i].name); seeds.push(seedTables[i].values); }
            const primes = seedTables[3].values;
            const state = [];
            for (let si = 0; si < 3; si++) {
                const re = new RegExp("local\\s+([A-Za-z_]\\w*)\\s*=\\s*(?:" + escapeRe(helperName) + "\\(" + escapeRe(seedNames[si]) + ",\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\)|" + escapeRe(seedTables[3].name) + "\\[\\((" + escapeRe(helperName) + "\\(" + escapeRe(seedNames[si]) + ",\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\))\\s*%\\s*(\\d+)\\)\\s*\\+\\s*1\\])", "g");
                let m;
                while ((m = re.exec(r.outer)) && state.length < 9) {
                    if (m[2] !== undefined) {
                        const value = helper(seeds[si], +m[2], +m[3], +m[4]);
                        state.push({ name: m[1], value: value === 0 ? 1 : value });
                    } else state.push({ name: m[1], value: primes[(helper(seeds[si], +m[6], +m[7], +m[8]) % +m[9])] });
                }
            }
            if (state.length < 9) { log("Resolved " + state.length + " of 9 expected key-schedule values."); return null; }
            const byName = Object.fromEntries(state.map(x => [x.name, x.value]));
            if (state.some(x => !Number.isFinite(x.value))) { log("A key-schedule value could not be resolved."); return null; }

            // Refreshed builds permute each stored nibble as
            //   wire = (decoded + bias) * multiplier mod 16.
            // Resolve the two derived values from their declarations before
            // reversing that permutation.
            let nibbleTransform = null;
            const nibbleDecode = r.outer.match(/local\s+decoded\s*=\s*\(\(\(v\s*-\s*([A-Za-z_]\w*)\)\s*%\s*16\)\s*\*\s*([A-Za-z_]\w*)\)\s*%\s*16/);
            if (nibbleDecode) {
                const biasName = nibbleDecode[1], multiplierName = nibbleDecode[2];
                const inverseSource = r.outer.match(/for\s+candidate\s*=\s*1\s*,\s*15\s+do\s+if\s*\(([A-Za-z_]\w*)\s*\*\s*candidate\)\s*%\s*16\s*==\s*1\s+then/);
                const multDerived = inverseSource && r.outer.match(new RegExp("local\\s+" + escapeRe(inverseSource[1]) + "\\s*=\\s*\\(\\(\\(([A-Za-z_]\\w*)\\s*\\+\\s*([A-Za-z_]\\w*)\\s*\\+\\s*([A-Za-z_]\\w*)\\s*\\+\\s*([A-Za-z_]\\w*)\\)\\s*%\\s*(\\d+)\\)\\s*\\*\\s*(\\d+)\\)\\s*\\+\\s*(\\d+)"));
                const biasDerived = r.outer.match(new RegExp("local\\s+" + escapeRe(biasName) + "\\s*=\\s*\\(([A-Za-z_]\\w*)\\s*\\+\\s*([A-Za-z_]\\w*)\\s*\\+\\s*([A-Za-z_]\\w*)\\)\\s*%\\s*(\\d+)"));
                if (!multDerived || !biasDerived) { log("Nibble permutation parameters could not be resolved."); return null; }
                const multiplier = (((byName[multDerived[1]] + byName[multDerived[2]] + byName[multDerived[3]] + byName[multDerived[4]]) % +multDerived[5]) * +multDerived[6]) + +multDerived[7];
                const bias = (byName[biasDerived[1]] + byName[biasDerived[2]] + byName[biasDerived[3]]) % +biasDerived[4];
                let inverse = 0;
                for (let candidate = 1; candidate < 16; candidate++) if ((multiplier * candidate) % 16 === 1) { inverse = candidate; break; }
                if (!inverse || multiplier % 2 !== 1) { log("Nibble multiplier has no inverse modulo 16."); return null; }
                nibbleTransform = { bias, inverse };
            }
            const schedules = [];
            for (const baseName of [state[0].name, state[3].name, state[6].name]) {
                const re = new RegExp("local\\s+([A-Za-z_]\\w*)\\s*=\\s*\\(" + escapeRe(baseName) + "\\s*\\+\\s*\\(\\(" + "\\w+" + "\\s*-\\s*1\\s*\\)\\s*\\*\\s*([A-Za-z_]\\w*)\\)\\s*\\+\\s*([A-Za-z_]\\w*)\\)\\s*%\\s*256");
                const m = r.outer.match(re);
                if (!m) { log("Could not locate decode schedule for " + baseName + "."); return null; }
                schedules.push({ base: byName[baseName], step: byName[m[2]], bias: byName[m[3]] });
            }
            const nibbles = [];
            for (let step = 0; step < perm.length; step++) {
                const row = rows[perm[step] - 1];
                if (!row) continue;
                for (const wire of row) nibbles.push(nibbleTransform ? (((wire - nibbleTransform.bias) * nibbleTransform.inverse) % 16 + 16) % 16 : wire);
            }
            if (nibbles.length % 2) { log("Odd nibble count."); return null; }
            const bytes = new Uint8Array(nibbles.length / 2);
            for (let i = 0; i < bytes.length; i++) {
                let value = ((nibbles[i * 2] % 16) * 16) + (nibbles[i * 2 + 1] % 16);
                for (const s of schedules) value ^= ((s.base + i * s.step + s.bias) % 256);
                bytes[i] = value & 255;
            }
            const expectedHashMatch = r.outer.match(/if\s+_dex_source_hash\s*~=\s*(\d+)\s+then/);
            const expectedLengthMatch = r.outer.match(/if\s+#([A-Za-z_]\w*)\s*~=\s*(\d+)\s+then/);
            const hashFormulaMatch = r.outer.match(/_dex_source_hash\s*=\s*\(\s*_dex_source_hash\s*\*\s*(\d+)\s*\+\s*_n\s*\+\s*\(\(\s*([A-Za-z_]\w*)\s*\+\s*bi\s*\*\s*([A-Za-z_]\w*)\s*\+\s*([A-Za-z_]\w*)\s*\)\s*%\s*(\d+)\s*\)\s*\+\s*bi\s*\)\s*%\s*(\d+)/);
            if (!expectedHashMatch || !expectedLengthMatch || !hashFormulaMatch) {
                log("Nested source integrity declarations were not found; refusing to accept unverified bytes.");
                return null;
            }
            const expectedHash = Number(expectedHashMatch[1]);
            const expectedLength = Number(expectedLengthMatch[2]);
            const hashMul = Number(hashFormulaMatch[1]);
            const hashBase = byName[hashFormulaMatch[2]];
            const hashStep = byName[hashFormulaMatch[3]];
            const hashBias = byName[hashFormulaMatch[4]];
            const hashInnerMod = Number(hashFormulaMatch[5]);
            const hashOuterMod = Number(hashFormulaMatch[6]);
            if (![expectedHash, expectedLength, hashMul, hashBase, hashStep, hashBias, hashInnerMod, hashOuterMod].every(Number.isFinite)) {
                log("Nested source integrity values could not be resolved.");
                return null;
            }
            const verify = candidate => {
                if (candidate.length !== expectedLength) return "length " + candidate.length + " (expected " + expectedLength + ")";
                let h = 0;
                for (let i = 0; i < candidate.length; i++) {
                    const bi = i + 1;
                    h = (h * hashMul + candidate[i] + ((hashBase + bi * hashStep + hashBias) % hashInnerMod) + bi) % hashOuterMod;
                }
                if (h !== expectedHash) return "source hash " + h + " (expected " + expectedHash + ")";
                return null;
            };
            const decoded = decodeNestedBytes(bytes, verify);
            recovered.nestedLoader = decoded.text;
            log("Nested decoder: " + decoded.note + "; declared length " + expectedLength + " and source hash " + expectedHash + " verified.");
            const compact = recoverCompactLoader(decoded.text, log);
            return compact === null ? decoded.text : compact;
        } catch (e) { log("Nested decoder error: " + (e.message || e)); return null; }
    }

    function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

    function extractProtectorPattern(source) {
        const re = /\b([A-Za-z_]\w*)=("(?:\\.|[^"\\])*")/g;
        let m;
        while ((m = re.exec(source))) {
            const value = luaUnescape(m[2].slice(1, -1));
            if (value.length >= 2 && value[0] === "[" && value[value.length - 1] === "]" && /[$%{]/.test(value)) return value;
        }
        return "DEXUTILITY_INTEGRITY";
    }

    function extractRestrictedLoaderStub(source) {
        const invalidAt = source.indexOf('"invalid"');
        const tripleAt = source.indexOf('"==="', invalidAt);
        if (invalidAt < 0 || tripleAt < 0 || tripleAt - invalidAt > 4000) return null;
        const fnAt = source.lastIndexOf("=function", invalidAt);
        if (fnAt < 0) return null;
        const nameMatch = source.slice(0, fnAt).match(/([A-Za-z_]\w*)$/);
        if (!nameMatch) return null;
        const name = nameMatch[1];
        const argsStart = source.indexOf("(", fnAt + 8);
        const argsEnd = source.indexOf(")", argsStart + 1);
        if (argsStart < 0 || argsEnd < 0) return null;
        const args = source.slice(argsStart + 1, argsEnd);
        const fallbackProbe = source.indexOf('"1 %+ 1"', tripleAt);
        const defaultAt = source.indexOf("return function()return true;end;end;", fallbackProbe >= 0 ? fallbackProbe : tripleAt);
        const afterAt = defaultAt >= 0 && defaultAt - tripleAt < 4000 ? defaultAt + "return function()return true;end;end;".length : source.indexOf("end;", tripleAt);
        if (afterAt < 0) return null;
        const body = source.slice(argsEnd + 1, afterAt).replace(/;\s*$/, "");
        const rest = source.slice(afterAt, afterAt + 4000);
        const assignRe = /\[((?:[^\[\]]|\[[^\]]*\])+)\]=([A-Za-z_]\w*);/g;
        let assign;
        while ((assign = assignRe.exec(rest))) if (assign[2] === name) break;
        if (!assign || assign[2] !== name) return null;
        const bodyEnd = afterAt + assign.index;
        const tableName = rest.slice(0, assign.index).match(/([A-Za-z_]\w*)$/)[1];
        const fallbacks = [];
        const callRe = /if\s+[A-Za-z_]\w*\[\d+\]\([A-Za-z_]\w*,\s*("(?:\\.|[^"\\])*")\)\s*then\s*return\s+function\(\)\s*return\s+([^;]+);\s*end;?\s*end;/g;
        let f;
        while ((f = callRe.exec(body))) fallbacks.push({ pattern: luaUnescape(f[1].slice(1, -1)), value: f[2].trim() });
        if (!fallbacks.length) {
            for (const item of [
                { pattern: "1 %+ 1", value: "2" },
                { pattern: ":upper", value: '"HELLO"' },
                { pattern: "10 // 3", value: "3" },
                { pattern: "continue", value: "25" }
            ]) if (body.includes(quoteLua(item.pattern))) fallbacks.push(item);
        }
        return { name, args, body, table: tableName, key: assign[1], fallbacks };
    }

    function renderRestrictedLoader(stub) {
        const lines = [
            "local function __dexInstallRestrictedLoader(env)",
            "    local realLoader = env.loadstring or env.load",
            "    local function restricted(source, chunkname)",
            '        if type(source) ~= "string" then return nil, "invalid" end',
            '        if string.find(source, "===") then return nil, "syntax error" end',
            "        if realLoader then",
            "            local ok, fn = pcall(realLoader, source, chunkname)",
            '            if ok and type(fn) == "function" then return fn end',
            "        end"
        ];
        for (const item of stub ? stub.fallbacks : []) {
            lines.push("        if string.find(source, " + quoteLua(item.pattern) + ") then");
            lines.push("            return function() return " + item.value + " end");
            lines.push("        end");
        }
        lines.push("        return function() return true end");
        lines.push("    end");
        lines.push("    env.loadstring = restricted");
        lines.push("    env.load = restricted");
        lines.push("end");
        return lines.join("\n");
    }

    function extractAntiTamper(source) {
        const r = deobfuscate(source);
        const pattern = extractProtectorPattern(source);
        const integrityIds = [];
        const seen = new Set();
        (function walk(value) {
            if (!value || typeof value !== "object" || seen.has(value)) return;
            seen.add(value);
            if (value.t === "integrity" && !integrityIds.includes(value.id)) integrityIds.push(value.id);
            if (Array.isArray(value)) value.forEach(walk);
            else Object.values(value).forEach(walk);
        })(r.ast);

        const out = [
            "-- Dexfuscator v1.0.3 anti-tamper extraction",
            "-- Generated statically from " + r.payloadName + ".",
            "-- Protector integrity checks only; the recovered payload is not included.",
            "",
            "-- 1. Packed-header integrity",
            "local __dexKeyTable = {" + r.t.join(", ") + "}",
            "local __dexExpectedHeader = " + r.header.expected,
            "if bit32.bxor(__dexKeyTable[1], __dexKeyTable[2]) ~= __dexExpectedHeader then",
            "    error(" + quoteLua(pattern) + ", 0)",
            "end",
            "",
            "-- 2. VM sentinel checks",
            "local function __dexCheckVmSentinels(b)"
        ];
        for (const id of integrityIds) {
            const value = r.constants[id] && r.constants[id].value;
            const length = typeof value === "string" ? value.length : 64;
            out.push("    local S = b[" + id + "]");
            out.push("    if not S or #S ~= " + length + " then");
            out.push("        error(" + quoteLua(pattern) + ", 0)");
            out.push("    end");
        }
        if (!integrityIds.length) out.push("    -- No serialized VM sentinel assertions were found.");
        out.push("end", "", "-- 3. Restricted dynamic loader");
        const stub = extractRestrictedLoaderStub(source);
        out.push(renderRestrictedLoader(stub));
        if (stub) out.push("", "-- Installed by the protector as " + stub.table + "[" + stub.key + "] and " + stub.table + ".load.");
        out.push("", "-- 4. Second-stage loader integrity");

        const body = r.outer.includes("\n\n") ? r.outer.slice(r.outer.indexOf("\n\n") + 2) : r.outer;
        const start = body.indexOf("local function ");
        const ends = [body.indexOf("local _FGH18 ="), body.indexOf("local _DEXUTILITY_PAD_0")].filter(i => i >= 0);
        const end = ends.length ? Math.min(...ends) : body.length;
        if (start >= 0 && end > start) out.push(body.slice(start, end).trim());
        else out.push("-- No recognizable second-stage integrity block was found.");

        out.push("", "return {", "    checkVmSentinels = __dexCheckVmSentinels,", "    installRestrictedLoader = __dexInstallRestrictedLoader", "}", "");
        out.push("-- NOTE: This is a readable extraction, not an exact standalone copy.");
        out.push("-- Serialized VM bytecode, encrypted padding, and the final payload are omitted.");
        return {
            code: out.join("\n"),
            summary: {
                headerIntegrity: r.header.headerOk,
                sentinelChecks: integrityIds.length,
                restrictedLoader: !!extractRestrictedLoaderStub(source),
                secondStageIntegrity: start >= 0 && end > start,
                finalBytes: r.final ? r.final.length : 0
            },
            result: r
        };
    }

    function deobfuscate(source) {
        const dec = decodeProtected(source);
        const parser = new AstParser(dec.astBytes);
        const ast = parser.stmtList();
        if (parser.p !== dec.astBytes.length) throw new DexError(`AST parser consumed ${parser.p} of ${dec.astBytes.length} bytes`);
        const renderer = new Renderer(dec.constants);
        const outer = "-- Statically deobfuscated from " + dec.payloadName + "\n-- Protector integrity assertions are retained as comments.\n\n" + renderer.block(ast, 0) + "\n";
        const nestedDiagnostics = [];
        const nested = {};
        const final = recoverFinal({ ...dec, ast, outer }, msg => nestedDiagnostics.push(msg), nested);
        return { ...dec, ast, outer, final, nestedLoader: nested.nestedLoader || null, nestedDiagnostics };
    }

    function analyzeTrailer(bytes) {
        const out = [];
        if (bytes.length < 4) return out;
        const n = Math.min(65536, bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24));
        const avail = Math.floor((bytes.length - 4) / 4);
        const count = Math.max(0, Math.min(n >>> 0, avail));
        for (let i = 0; i < count; i++) {
            const o = 4 + i * 4;
            out.push({ index: i, offset: o, opcode: bytes[o], bytes: Array.from(bytes.subarray(o, o + 4)), u32: u32(bytes, o) });
        }
        return out;
    }

    function sha256(bytes) {
        return sha256Bytes(bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(bytes));
    }

    // Small synchronous SHA-256 for diagnostics only.
    function sha256Bytes(data) {
        const K = new Uint32Array([
            0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
            0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
            0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
            0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
            0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
            0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
            0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
            0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
        ]);
        const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
        const bitLen = data.length * 8;
        const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
        padded.set(data); padded[data.length] = 0x80;
        const dv = new DataView(padded.buffer); dv.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296)); dv.setUint32(padded.length - 4, bitLen >>> 0);
        const w = new Uint32Array(64);
        for (let off = 0; off < padded.length; off += 64) {
            for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
            for (let i = 16; i < 64; i++) {
                const x = w[i - 15], y = w[i - 2];
                const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
                const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
            }
            let [a,b,c,d,e,f,g,h] = H;
            for (let i = 0; i < 64; i++) {
                const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                const ch = (e & f) ^ (~e & g);
                const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
                const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const t2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
            }
            H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
            H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
        }
        return Array.from(H, x => x.toString(16).padStart(8, "0")).join("");
    }

    return { DexError, luaUnescape, extractPayload, extractD3, extractT, decodePacked, decodeProtected, AstParser, Renderer, deobfuscate, extractAntiTamper, recoverFinal, decodeNestedBytes, decodePositionMask, lowbitMask, analyzeTrailer, sha256, sha256Bytes };
});
