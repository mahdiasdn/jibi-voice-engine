#!/usr/bin/env python3
"""Deploy the jibi-voice-engine Cloudflare Worker.

Uploads dist/worker.js (build first: node scripts/build.mjs) as the
Worker script `jibi-voice-engine` and enables its workers.dev
subdomain: https://jibi-voice-engine.mahdiasadyan.workers.dev

Credentials come from the Muse Secure Vault through the
custom.cloudflare connector's dynamic_credentials surrogate — the
same pattern as the connector helper. No secret is read from, or
written to, any file here, and the only host contacted is
api.cloudflare.com.

Usage:
  python3 scripts/deploy.py --dry-run   # check dist, print the plan
  python3 scripts/deploy.py             # upload + enable subdomain
"""
import json
import pathlib
import sys
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

API = "https://api.cloudflare.com/client/v4"
HOSTS = ["api.cloudflare.com"]
PROVIDER = "custom.cloudflare"
SCRIPT_NAME = "jibi-voice-engine"
ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist" / "worker.js"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")


OPENER = urllib.request.build_opener(NoRedirect())


def call(method, path, body=None, content_type="application/json"):
    req = urllib.request.Request(API + path, method=method)
    if body is not None:
        req.data = body if isinstance(body, bytes) else json.dumps(body).encode()
        req.add_header("Content-Type", content_type)
    add_surrogate_to_request(req, PROVIDER, allowed_hosts=HOSTS)
    try:
        with OPENER.open(req, timeout=60) as r:
            return r.status, read_json_response(r)
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {"success": False, "errors": [{"message": "unparseable error body"}]}


def main():
    dry_run = "--dry-run" in sys.argv[1:]
    if not DIST.is_file():
        print(json.dumps({"ok": False, "step": "dist_missing",
                          "hint": "run: node scripts/build.mjs"}))
        return 1
    script = DIST.read_bytes()
    if dry_run:
        print(json.dumps({"ok": True, "dry_run": True, "script": SCRIPT_NAME,
                          "dist_bytes": len(script),
                          "api_host": HOSTS[0], "provider": PROVIDER}))
        return 0

    s, r = call("GET", "/memberships")
    accts = [m["account"]["id"] for m in (r.get("result") or [])]
    if not accts:
        print(json.dumps({"ok": False, "step": "memberships", "status": s,
                          "errors": r.get("errors")}))
        return 1
    acct = accts[0]

    boundary = "----muse" + uuid.uuid4().hex
    metadata = json.dumps({"main_module": "worker.js",
                           "compatibility_date": "2026-12-01"}).encode()
    body = b""
    body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"metadata\"\r\n"
             "Content-Type: application/json\r\n\r\n").encode() + metadata + b"\r\n"
    body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"worker.js\"; "
             "filename=\"worker.js\"\r\n"
             "Content-Type: application/javascript+module\r\n\r\n").encode() + script + b"\r\n"
    body += f"--{boundary}--\r\n".encode()
    s, r = call("PUT", f"/accounts/{acct}/workers/scripts/{SCRIPT_NAME}", body,
                f"multipart/form-data; boundary={boundary}")
    print(json.dumps({"step": "upload", "status": s, "success": r.get("success"),
                      "errors": r.get("errors")}, ensure_ascii=False))
    if not r.get("success"):
        return 1

    s, r = call("POST", f"/accounts/{acct}/workers/scripts/{SCRIPT_NAME}/subdomain",
                {"enabled": True})
    print(json.dumps({"step": "subdomain_enable", "status": s,
                      "success": r.get("success"), "result": r.get("result"),
                      "errors": r.get("errors")}, ensure_ascii=False))
    if not r.get("success"):
        return 1

    s, r = call("GET", f"/accounts/{acct}/workers/subdomain")
    sub = (r.get("result") or {}).get("subdomain")
    print(json.dumps({"step": "subdomain", "status": s, "subdomain": sub,
                      "url": f"https://{SCRIPT_NAME}.{sub}.workers.dev" if sub else None,
                      "errors": r.get("errors")}, ensure_ascii=False))
    return 0 if sub else 1


if __name__ == "__main__":
    sys.exit(main())
