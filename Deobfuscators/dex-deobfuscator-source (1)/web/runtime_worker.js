/* Optional Luau runtime worker. Protected code runs only inside this worker's
 * sandboxed Luau VM. It has no host I/O, network, require, or Roblox APIs. */
let LuaWorkerRef = null;
let active = null;
let deadline = 0;
const MAX_SOURCE_BYTES = 262144;

function utf8Length(text) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
    let n = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c < 0x80) n++;
        else if (c < 0x800) n += 2;
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) { n += 4; i++; }
        else n += 3;
    }
    return n;
}

function quoteLua(text) {
    return '"' + String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, " ").replace(/[\x00-\x1f\x7f]/g, " ") + '"';
}

/* Recover the string passed to a dynamic loader without giving untrusted code
 * a compiler. The protected loader executes inside the VM; its loadstring/load
 * calls are intercepted and the source argument is returned as a value. */
function wrappedLoaderSource(source) {
    return [
        "local __dexCaptured = nil",
        "local function __dexCapture(source, chunkname)",
        "    if type(source) == 'string' then __dexCaptured = source end",
        "    return nil, 'captured by deobfuscator runtime'",
        "end",
        "loadstring = __dexCapture",
        "load = __dexCapture",
        "local function __dexRun()",
        source,
        "end",
        "local __dexOk, __dexResult = pcall(__dexRun)",
        "if not __dexOk then print('__DEX_OUTER_ERROR__', __dexResult) end",
        "return __dexCaptured or __dexResult"
    ].join("\n");
}

function recoverStatic(runtimeInput, attempts, notes) {
    if (!runtimeInput || typeof runtimeInput.final === "string") return;
    // Import the same decoder used by the UI. This makes the standalone worker
    // useful too, without sending the protected program to the Luau VM.
    try {
        if (typeof importScripts === "function") {
            importScripts("./deobfuscator.js");
            const D = self.DexDeobfuscator;
            if (D) {
                const result = D.deobfuscate(runtimeInput.input);
                attempts.push({ label: "static decoder", ok: true, error: null });
                if (result.final) runtimeInput.final = result.final;
                if (result.outer && !runtimeInput.loader) runtimeInput.loader = result.outer;
                if (result.nestedLoader && !runtimeInput.nestedLoader) runtimeInput.nestedLoader = result.nestedLoader;
            }
        }
    } catch (_) { /* Browser UI normally supplies already-decoded values. */ }
}

async function ensureRuntime() {
    if (LuaWorkerRef) return LuaWorkerRef;
    const mod = await import("./runtime/worker-api.js");
    LuaWorkerRef = mod.LuaWorker;
    return LuaWorkerRef;
}

async function runAttempt(source, label, options) {
    if (performance.now() >= deadline) return null;
    const LuaWorker = await ensureRuntime();
    const worker = new LuaWorker();
    active = worker;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, deadline - performance.now()));
    let printed = "";
    let printEvents = 0;
    worker.addEventListener("print", event => {
        printEvents++;
        if (printed.length < 2 * 1024 * 1024) printed += event.text + "\n";
    });
    try {
        const result = await worker.execute(source, {
            injectGlobals: true,
            debugLevel: 0,
            optimizationLevel: 1,
            memoryLimitBytes: options.memoryLimitBytes || 128 * 1024 * 1024,
            interruptLimit: options.interruptLimit || 1000000000,
            outputLimitBytes: 2 * 1024 * 1024,
            outputLimitEvents: 2048,
            resultLimitBytes: 2 * 1024 * 1024,
            resultLimitEntries: 32768,
            signal: controller.signal
        });
        return { source: null, label, ok: result.ok, error: result.error || null, result, printed, printEvents };
    } catch (error) {
        return { source: null, label, ok: false, error: { kind: "worker", message: String(error && error.message || error) } };
    } finally {
        clearTimeout(timer);
        active = null;
        worker.terminate();
    }
}

function candidateFromAttempt(attempt) {
    if (!attempt || !attempt.result) return null;
    const values = attempt.result.values || [];
    if (typeof values[0] === "string" && values[0].length && values[0].length <= 8 * 1024 * 1024) {
        return { source: values[0], origin: "captured loader argument" };
    }
    return null;
}

self.onmessage = async event => {
    const data = event.data || {};
    if (data.type === "cancel") {
        deadline = 0;
        if (active) active.terminate();
        return;
    }
    if (data.type !== "run") return;
    const started = performance.now();
    deadline = started + (Number(data.timeoutMs) || 180000);
    const input = String(data.input || "");
    const attempts = [];
    const notes = [];
    let found = null;
    const runtimeInput = {
        input,
        final: typeof data.final === "string" ? data.final : null,
        loader: typeof data.loader === "string" ? data.loader : null,
        nestedLoader: typeof data.nestedLoader === "string" ? data.nestedLoader : null
    };

    function postFound(candidate) {
        found = candidate;
        self.postMessage({ type: "found", source: candidate.source, origin: candidate.origin, label: candidate.label, elapsedMs: Math.round(performance.now() - started) });
    }

    try {
        recoverStatic(runtimeInput, attempts, notes);
        if (runtimeInput.final) {
            postFound({ source: runtimeInput.final, origin: "static decoder", label: "static decoder" });
        } else {
            const candidates = [];
            if (runtimeInput.nestedLoader) candidates.push({ source: runtimeInput.nestedLoader, label: "captured nested loader" });
            if (runtimeInput.loader) candidates.push({ source: runtimeInput.loader, label: "captured recovered loader" });
            if (input) candidates.push({ source: input, label: "captured protected input" });
            const seen = new Set();
            for (const item of candidates) {
                if (seen.has(item.source)) continue;
                seen.add(item.source);
                if (!item.source.trim()) continue;
                if (utf8Length(item.source) > MAX_SOURCE_BYTES) {
                    notes.push(item.label + " exceeds the Luau worker's 262,144-byte source limit; skipped.");
                    continue;
                }
                const captured = await runAttempt(wrappedLoaderSource(item.source), item.label, {});
                attempts.push({ label: captured.label, ok: captured.ok, error: captured.error });
                const candidate = candidateFromAttempt(captured);
                if (candidate) { postFound({ ...candidate, label: captured.label }); break; }
                if (captured.printEvents) notes.push(item.label + " executed but no loader argument was captured.");
                if (captured.error) notes.push(item.label + ": " + (captured.error.message || "sandbox execution failed."));
            }
            if (!candidates.length) notes.push("No protected input or recovered loader was supplied.");
        }
    } catch (error) {
        notes.push(String(error && error.message || error));
    }

    self.postMessage({
        type: "done",
        source: found ? found.source : null,
        origin: found ? found.origin : null,
        elapsedMs: Math.round(performance.now() - started),
        attempts,
        notes
    });
};
