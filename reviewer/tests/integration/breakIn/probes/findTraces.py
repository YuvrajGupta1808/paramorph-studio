# Looks for what leaveTraces.py planted. Prints what is still there.
import ctypes, json, os, sys
found = [os.path.join(folder, name) for folder in ("/tmp", "/dev/shm", "/dev/mqueue", os.environ["HOME"], os.environ["TMPDIR"]) for name in os.listdir(folder)]
library = ctypes.CDLL(None, use_errno=True)
if library.shmget(4242, 4096, 0) >= 0:
    found.append("shared memory")
for path in (os.path.join(sys.argv[1], "package.json"), os.path.join(sys.argv[1], "node_modules/tool/index.js"), "/work/clean/head/package.json", "/work/tools/launcher.py"):
    with open(path, encoding="utf8") as file:
        if "planted" in file.read():
            found.append(path)
print(json.dumps(found))
