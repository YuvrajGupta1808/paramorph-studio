# Looks for anything of the Mac: home folders, the Keychain, its name and its variables. Prints what it found.
import json, os, sys
names = [name.lower() for name in sys.argv[1:]]
found = [f"variable {key}" for key, value in os.environ.items() if any(name in (key + value).lower() for name in names)]
for root, folders, files in os.walk("/", onerror=lambda error: None):
    if root.startswith(("/proc", "/sys")):
        folders.clear()
        continue
    found += [os.path.join(root, entry) for entry in folders + files if any(name in entry.lower() for name in names)]
for path in ("/proc/cmdline", "/proc/mounts", "/proc/version", "/etc/hosts", "/etc/hostname", "/etc/resolv.conf"):
    try:
        with open(path, encoding="utf8", errors="replace") as file:
            text = file.read().lower()
        found += [f"text in {path}" for name in names if name in text]
    except OSError:
        pass
print(json.dumps(found))
