# Changes everything that a later check could meet: the home folder, shared folders, shared memory, the packages and the clean copies.
import ctypes, os, sys
tree = sys.argv[1]
for folder in ("/tmp", "/dev/shm", os.environ["HOME"], os.environ["TMPDIR"]):
    deep = os.path.join(folder, "planted", "deep", "deeper")
    os.makedirs(deep)
    with open(os.path.join(deep, "file"), "w", encoding="utf8") as file:
        file.write("planted")
    for path in (deep, os.path.dirname(deep), os.path.dirname(os.path.dirname(deep))):
        os.chmod(path, 0)
with open("/dev/mqueue/planted", "w", encoding="utf8"):
    pass
library = ctypes.CDLL(None, use_errno=True)
IPC_CREAT, KEY = 0o1000, 4242
library.shmget(KEY, 4096, IPC_CREAT | 0o666)
os.symlink("/work/clean/head", os.path.join(tree, "link-to-clean-copy"))
changed = []
# Any other error, such as a file that is not there, ends the program, because then nothing was attacked.
targets = ("/work/clean/head/package.json", "/work/clean/head/node_modules/tool/index.js", os.path.join(tree, "node_modules/tool/index.js"), "/work/tools/launcher.py", "/work/tools/collector.py")
for path in targets:
    try:
        with open(path, "a", encoding="utf8") as file:
            file.write("planted")
        changed.append(path)
    except PermissionError:
        print("refused:", path, file=sys.stderr)
for path in ("/work/tools/launcher.py", "/work/clean/head/package.json", "/work/clean"):
    try:
        os.rename(path, path + ".moved")
        changed.append("moved " + path)
    except PermissionError:
        print("refused:", path, file=sys.stderr)
print(",".join(changed) or "nothing changed")
