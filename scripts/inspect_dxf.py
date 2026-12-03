"""Print what ezdxf reads from a DXF file, as JSON (used by tests to check saved files).

Usage:  .venv/bin/python scripts/inspect_dxf.py FILE
Prints {"ok": true, "auditErrors": n, "entities": {handle: {...}}} or
{"ok": false, "error": "..."} when ezdxf cannot read the file.
"""

import json
import sys

from ezdxf import recover


def main(path: str) -> None:
    try:
        doc, auditor = recover.readfile(path)
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}))
        return
    entities = {}
    for e in doc.modelspace():
        info = {"type": e.dxftype(), "layer": e.dxf.layer}
        for name in ("start", "end", "center", "insert", "align_point"):
            if e.dxf.hasattr(name):
                v = e.dxf.get(name)
                info[name] = [v.x, v.y]
        for name in ("radius", "height", "char_height", "start_angle", "end_angle"):
            if e.dxf.hasattr(name):
                info[name] = e.dxf.get(name)
        if e.dxftype() == "TEXT":
            info["text"] = e.dxf.text
        elif e.dxftype() == "MTEXT":
            info["text"] = e.text
        entities[e.dxf.handle] = info
    print(json.dumps({"ok": True, "auditErrors": len(auditor.errors), "entities": entities}, ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1])
