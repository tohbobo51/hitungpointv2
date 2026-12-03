#!/usr/bin/env python3
"""Dump isi db/custom.db: daftar tabel, jumlah baris, dan isi tiap tabel."""
import sqlite3, json

DB = "/home/z/my-project/db/custom.db"
con = sqlite3.connect(DB)
con.row_factory = sqlite3.Row
cur = con.cursor()

tables = [r[0] for r in cur.execute(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]

print("=== TABEL & JUMLAH BARIS ===")
for t in tables:
    n = cur.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
    print(f"{t:15s} {n} baris")

def show(title, rows, cols, limit=6):
    print(f"\n=== {title} ===")
    for r in rows[:limit]:
        print(" | ".join(f"{c}={r[c]}" for c in cols))
    if len(rows) > limit:
        print(f"... (+{len(rows)-limit} baris lagi)")

# Isi ringkas tiap tabel
show("TOURNAMENT (seri)", cur.execute("SELECT * FROM Tournament ORDER BY createdAt").fetchall(),
     ["id", "name"])
show("MATCH", cur.execute("SELECT * FROM Match ORDER BY id").fetchall(), ["id", "tournamentId", "matchNumber"])
show("SETTING", cur.execute("SELECT * FROM Setting").fetchall(),
     ["id", "tournamentName", "scorerCode"])
show("TEAM (roster resmi)", cur.execute("SELECT * FROM Team ORDER BY tournamentId, name").fetchall(),
     ["tournamentId", "name"], limit=15)
show("TEAMALIAS", cur.execute("SELECT * FROM TeamAlias").fetchall(), ["alias", "officialName"], limit=10)
show("MATCHLOG (riwayat)", cur.execute("SELECT * FROM MatchLog ORDER BY createdAt DESC").fetchall(),
     ["matchNumber", "action", "actor", "createdAt"], limit=8)

print("\n=== TEAMRESULT (hasil per match) ===")
for r in cur.execute("""
    SELECT m.id as mid, m.matchNumber as mn, t.rank, t.teamName, t.kills, t.totalPoint
    FROM TeamResult t JOIN Match m ON m.id = t.matchId
    ORDER BY m.matchNumber, t.rank""").fetchall():
    print(f"Match {r['mn']} | rank {r['rank']:>2} | {r['teamName']:<28} | kill {r['kills']:>2} | TP {r['totalPoint']:>3}")
