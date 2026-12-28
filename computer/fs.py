"""File operations for the daemon, always executed as the unprivileged `agent` user.

Running these out of process means a symlink planted by a bot can only ever reach
files that user could already read. Usage: fs.py <op> <path>; content on stdin.
"""

import json
import os
import shutil
import sys

ROOT = os.environ.get("MUSE_FS_ROOT", "/workspace")
CONFINED = "MUSE_FS_ROOT" in os.environ  # without a separate user to run as, stay inside the workspace


def main() -> None:
    op, path = sys.argv[1], os.path.join(ROOT, sys.argv[2])
    if CONFINED:
        real, root = os.path.realpath(path), os.path.realpath(ROOT)
        if real != root and not real.startswith(root + os.sep):
            sys.exit("file tools only work inside the workspace; use shell for anything else")
    if op == "list":
        entries = []
        with os.scandir(path) as it:
            for e in it:
                try:
                    st = e.stat()
                except OSError:
                    st = e.stat(follow_symlinks=False)
                entries.append({"name": e.name, "dir": e.is_dir(), "size": st.st_size, "mtime": st.st_mtime})
        entries.sort(key=lambda e: (not e["dir"], e["name"].lower()))
        print(json.dumps(entries))
    elif op == "read":
        limit = int(sys.argv[3])
        with open(path, "rb") as f:
            data = f.read(limit + 1)
        if len(data) > limit:
            sys.exit(f"file is larger than {limit} bytes")
        sys.stdout.buffer.write(data)
    elif op == "write":
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            shutil.copyfileobj(sys.stdin.buffer, f)
    elif op == "delete":
        if os.path.realpath(path) == os.path.realpath(ROOT):
            sys.exit("refusing to delete the workspace root")
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        else:
            os.remove(path)
    else:
        sys.exit(f"unknown op {op}")


try:
    main()
except OSError as e:
    sys.exit(f"{e.strerror}: {sys.argv[2]}")
