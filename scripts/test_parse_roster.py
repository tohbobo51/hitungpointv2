"""Uji /api/parse dengan roster: tim di luar roster harus ditandai 'unknown'."""
import base64
import json
import urllib.request

BASE = "http://localhost:3000"

def b64(path):
    with open(path, "rb") as f:
        return "data:image/png;base64," + base64.b64encode(f.read()).decode()

# Roster C1: SEMUA tim di screenshot KECUALI FANGZ & SUZURAN
# (seolah FANGZ & SUZURAN adalah tim dari seri C2 yang ke-screenshot)
ROSTER = [
    "ESPORTS ID", "RRQ KAZU", "TIM BOCIL", "ALOG SQUAD", "PHANTOM",
    "GARUDA", "NAGA SASRA", "BOOYAH TEAM", "REBIRTH", "LAST BORN",
]

# Login
req = urllib.request.Request(
    f"{BASE}/api/auth",
    data=json.dumps({"email": "tohbobo51@gmail.com", "password": "Admin123"}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
resp = opener.open(req)
print("login:", resp.status)

# Parse 2 screenshot + roster
payload = json.dumps({"images": [b64("scripts/test_shot1.png"), b64("scripts/test_shot2.png")], "roster": ROSTER}).encode()
req = urllib.request.Request(
    f"{BASE}/api/parse", data=payload,
    headers={"Content-Type": "application/json"}, method="POST",
)
data = json.loads(opener.open(req, timeout=180).read())

print("\nunknownCount:", data.get("unknownCount"))
print(f"{'RANK':<5}{'TEAM (hasil AI)':<22}{'STATUS':<10}{'ROSTER MATCH'}")
for r in data["results"]:
    mark = " <<<<" if r.get("rosterStatus") == "unknown" else ""
    print(f"{r['rank']:<5}{r['teamName']:<22}{r.get('rosterStatus','-'):<10}{str(r.get('rosterName'))}{mark}")

unknowns = [r["teamName"] for r in data["results"] if r.get("rosterStatus") == "unknown"]
print("\nTim ditandai asing:", unknowns)
expected = {"FANGZ", "SUZURAN"}
got = set(unknowns)
print("SESUAI HARAPAN (FANGZ & SUZURAN ditandai):", got == expected)
