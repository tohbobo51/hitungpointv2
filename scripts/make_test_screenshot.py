"""Generate simulated Free Fire scoreboard screenshots for testing /api/parse."""
from PIL import Image, ImageDraw, ImageFont

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

TEAMS = [
    (1, "ESPORTS ID", [4, 3, 2, 2]),   # total 11
    (2, "RRQ KAZU", [3, 2, 2, 2]),     # total 9
    (3, "TIM BOCIL", [2, 2, 2, 1]),    # total 7
    (4, "ALOG SQUAD", [2, 2, 1, 1]),   # total 6
    (5, "PHANTOM", [2, 1, 1, 1]),      # total 5
    (6, "GARUDA", [2, 1, 1, 0]),       # total 4
    (7, "NAGA SASRA", [1, 1, 1, 0]),   # total 3
    (8, "BOOYAH TEAM", [1, 1, 1, 0]),  # total 3
    (9, "FANGZ", [1, 1, 0, 0]),        # total 2
    (10, "SUZURAN", [1, 1, 0, 0]),     # total 2
]

TEAMS2 = [
    (11, "REBIRTH", [1, 0, 0, 0]),     # total 1
    (12, "LAST BORN", [0, 0, 0, 0]),   # total 0
]


def draw_board(path, teams, title):
    W, H = 720, 130 + len(teams) * 88 + 30
    img = Image.new("RGB", (W, H), (18, 20, 28))
    d = ImageDraw.Draw(img)
    f_title = ImageFont.truetype(FONT_BOLD, 30)
    f_head = ImageFont.truetype(FONT_BOLD, 22)
    f_rank = ImageFont.truetype(FONT_BOLD, 26)
    f_team = ImageFont.truetype(FONT_BOLD, 24)
    f_small = ImageFont.truetype(FONT, 18)
    f_kill = ImageFont.truetype(FONT_BOLD, 22)

    d.text((W // 2 - 190, 18), title, font=f_title, fill=(249, 115, 22))

    # header row
    y = 72
    d.rectangle([16, y, W - 16, y + 44], fill=(194, 65, 12))
    d.text((110, y + 10), "RANK", font=f_head, fill=(255, 255, 255))
    d.text((280, y + 10), "TEAM / PLAYER", font=f_head, fill=(255, 255, 255))
    d.text((590, y + 10), "KILLS", font=f_head, fill=(255, 255, 255))

    y += 52
    for i, (rank, team, kills) in enumerate(teams):
        row_h = 80
        bg = (26, 30, 40) if i % 2 == 0 else (22, 25, 34)
        d.rectangle([16, y, W - 16, y + row_h], fill=bg)
        # rank badge
        d.ellipse([90, y + 20, 140, y + 70], fill=(249, 115, 22))
        d.text((106, y + 30), str(rank), font=f_rank, fill=(20, 20, 20))
        # team name
        d.text((180, y + 12), team, font=f_team, fill=(250, 250, 250))
        # member kills
        x = 180
        for k in kills:
            d.text((x, y + 46), f"player: {k} kill", font=f_small, fill=(150, 155, 165))
            x += 128
        # total kills
        d.text((596, y + 26), str(sum(kills)), font=f_kill, fill=(251, 191, 36))
        y += row_h + 8

    img.save(path)
    print("saved", path)


if __name__ == "__main__":
    draw_board("/home/z/my-project/scripts/test_shot1.png", TEAMS, "MATCH 1 - RANKING")
    draw_board("/home/z/my-project/scripts/test_shot2.png", TEAMS2, "MATCH 1 - RANKING")
