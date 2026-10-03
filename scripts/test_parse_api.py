"""Test /api/parse with 2 simulated screenshots (merge scenario)."""
import base64
import json
import urllib.request


def to_data_url(path: str) -> str:
    with open(path, "rb") as f:
        return "data:image/png;base64," + base64.b64encode(f.read()).decode()


payload = json.dumps(
    {
        "images": [
            to_data_url("/home/z/my-project/scripts/test_shot1.png"),
            to_data_url("/home/z/my-project/scripts/test_shot2.png"),
        ]
    }
).encode()

req = urllib.request.Request(
    "http://localhost:3000/api/parse",
    data=payload,
    headers={"Content-Type": "application/json"},
    method="POST",
)

try:
    with urllib.request.urlopen(req, timeout=180) as res:
        data = json.loads(res.read())
        results = data.get("results", [])
        print(f"HTTP {res.status} — {len(results)} tim terdeteksi:")
        for r in results:
            print(f"  rank={r['rank']:>2}  {r['teamName']:<15} kills={r['kills']}")
        expected = {
            1: ("ESPORTS ID", 11), 2: ("RRQ KAZU", 9), 3: ("TIM BOCIL", 7),
            4: ("ALOG SQUAD", 6), 5: ("PHANTOM", 5), 6: ("GARUDA", 4),
            7: ("NAGA SASRA", 3), 8: ("BOOYAH TEAM", 3), 9: ("FANGZ", 2),
            10: ("SUZURAN", 2), 11: ("REBIRTH", 1), 12: ("LAST BORN", 0),
        }
        ok = True
        if len(results) != 12:
            ok = False
            print(f"!! Jumlah tim {len(results)} != 12")
        for r in results:
            exp = expected.get(r["rank"])
            if exp and (exp[0].upper() not in r["teamName"].upper() or exp[1] != r["kills"]):
                ok = False
                print(f"!! Mismatch rank {r['rank']}: dapat {r['teamName']}({r['kills']}), harap {exp}")
        print("HASIL: PASS ✓" if ok else "HASIL: PERLU DICEK")
except urllib.error.HTTPError as e:
    print("HTTP ERROR", e.code)
    print(e.read().decode()[:600])
