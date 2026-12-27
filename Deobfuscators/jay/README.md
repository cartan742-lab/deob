# Catboy HQ deobfuscator / %rev Discord bot

## Included

- `bot.py` — Discord Components V2 bot with `.aqua`, `.snowveil`, `.boronide`, `.prom`, `.luast`, `.jay`, `.clean`, `.help`; custom emojis, typo suggestion and Run Command button.
- `rubis_upload.py` — validates Rubis upload responses, supports public / private scrap configuration and verifies the returned raw link before advertising it.
- `deobf.js` — Jayfuscator transport extraction / known-VM reconstruction and standalone `--clean-only` mode.
- `utils/junkcleaner.js`, `utils/deadfields.js`, `utils/flowcleaner.js`, `utils/tablecleaner.js` — conservative code cleanup and stats.
- `utils/renamer.js` — Roblox services, UI and callback names.
- `utils/decoder.lua`, `utils/lifter.js`, `utils/optimizer.js`, `utils/v2.js`, `utils/syntax.lua` — existing recovery engine.
- `cleaned-user.lua` — cleaned version of the uploaded 2,251-line output.

## Start the bot

Install Python 3.10+, Node.js 18+ and Lua 5.1 or luatex. Run:

```powershell
py -m pip install -r requirements.txt
$env:DISCORD_TOKEN='YOUR_BOT_TOKEN'
py bot.py
```

Enable **Message Content Intent** for your Discord application. The `internals.config.TOKEN` import is also supported, without requiring it to exist.

For engine locations, use `AQUA_DEOBF_PATH`, `SNOWVEIL_DEOBF_PATH`, `BORONIDE_DEOBF_PATH`, `PROM_DEOBF_PATH`, `LUAST_DEOBF_PATH`, `JAY_DEOBF_PATH` as paths to their entry script or directory. Defaults include the paths from your uploaded bot.

## Rubis settings

Rubis' website says its **public** free-tier scraps need no authentication, while **private** scraps use access keys. Public uploads are the default, preserving the behavior of your prior bot.

- `RUBIS_ENABLED=false` — do not upload recovered scripts to Rubis; Discord attachment still works.
- `RUBIS_PRIVATE=true` — create private scraps, but require Rubis to return a valid keyed raw URL. The key will be visible to anyone receiving the bot's raw link.
- `RUBIS_PASSWORD=...` — optional experimental `password` create parameter, only when `RUBIS_PRIVATE=true`. This field's server-side support could not be confirmed from official public documentation; it is **not** a substitute for Rubis access keys.

**Critical fix:** the bot never advertises a fabricated private raw link. It accepts only `https://api.rubis.app/v2/scrap/<id>/raw` URLs; if Rubis returns a keyed URL, its query string is preserved. An upload is counted as a valid link only when a GET of the raw URL returns content matching the uploaded output exactly. If GET returns 401/403/404, the result includes the error but keeps the recovered Lua attachment. Raw verification is a live operation when you run the bot; mock tests do not prove current Rubis availability.

## Standalone cleaner

```powershell
node deobf.js recovered.lua -o clean.lua --clean-only
node deobf.js obfuscated.lua -o deobfuscated.lua
```

Cleaning phases: comments (except the exact CHQ output header), isolated empty blocks, unused side-effect-free literal locals, unused VM-generated `values.*` functions, reachability pruning of recognized `pc` state machines, unconditional jump threading, straight-line state flattening when provably safe, and folding consecutive simple table fields into constructors. After cleaning, `utils/renamer.js` runs. Cleaner stats are returned in console and `.clean` / `.jay` bot replies.

**Important:** Remaining live `pc` state machines are not removed by pretending they were junk. Proper reconstruction requires devirtualization and structured control-flow recovery. The generated Lua still may not be functionally equivalent to the original, and not every Jayfuscator protection level or VM profile is supported. The only Lua output header is `-->> catboy hq deobfuscated this <<--`.

## Tests

```powershell
node tests/smoke.js
node tests/cleaner.js
py -m unittest discover -s tests -p "test_*.py" -v
```

The Rubis tests mock the API; they do not make real uploads. The Lua tests validate syntax and key cleanup behavior, not complete runtime equivalence.
