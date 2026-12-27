local a,b=loadfile(arg[1])
if not a then io.stderr:write(tostring(b)..'\n') os.exit(1) end
