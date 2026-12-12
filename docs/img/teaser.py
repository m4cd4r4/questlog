"""Teaser: one panel shows what every session is doing, and which one needs you.

Writes teaser.png and teaser.svg (760 wide, tabs left, panel right) and teaser-narrow.png
and .svg (460 wide, tabs on top, panel below) for phones and narrow columns.

The README's opening figure, and the hero on the product page. It shows the one idea a
newcomer needs: with several Claude Code sessions open, every tab looks the same, so you
cannot tell which is doing what or which one is waiting for you. Questlog puts them in
one panel, one row each.

Left, the baseline: four terminal tabs, all grey and all named alike, under "without
questlog". This is Claude Code as it is (grey = unchanged).

Right, the Questlog panel, one row per concept, numbered and coloured as in every figure:
1. Plan (accent): a session's plan, the step it is on and its progress segments, filled in
   the clay the real sidebar uses.
2. Needs you: a session stopped on a permission prompt, with the reason, as the sidebar
   writes it.
3. Pick up: a session left unfinished, with the play button that reopens it.
4. This month: the month's plans, kept to look back on.

The rows hold real examples: the plan and step from the README's own screenshots
(Checkout flow for cart, Add tests, run npm test) and the sidebar's real waiting line.
A sketch, so no numbers anywhere: the progress shows as segments, never "3 of 5".
"""

from pathlib import Path

import matplotlib.pyplot as plt

from concepts import MONTH, NEEDS, PICKUP, PLAN
from figkit import PALETTE, Canvas

GREY, MUTED, LINE = PALETTE["grey"], PALETTE["grey_ink"], PALETTE["line"]

TITLE = "One panel shows what every session is doing, and which one needs you"
WITHOUT = "without questlog"
QUESTION = "which one needs you?"
TAB = "Claude Code"
PANEL = "Questlog"

ROWS = [
    # concept, title, second line, right-hand mark
    (PLAN, "Checkout flow for cart", "now: Add tests, run npm test", "segments"),
    (NEEDS, "Rate limit the login route", "Needs you: permission prompt", "dot"),
    (PICKUP, "Move docs to Astro", "unfinished: reopen it where it stopped", "play"),
    (MONTH, "This month", "every plan, by repo, with its steps", "chevron"),
]

WIDE = {
    "size": (760, 372), "title": [TITLE], "title_size": 18,
    "without": (32, 86), "tabs": [(32, 102 + 50 * i) for i in range(4)], "tab_w": 196,
    "question": (32, 324), "arrow": [(240, 214), (274, 214)],
    "panel": (284, 64, 452, 288), "row_y0": 116, "pitch": 64,
}
NARROW = {
    "size": (460, 608), "title": ["One panel shows what every session", "is doing, and which one needs you"],
    "title_size": 18,
    "without": (20, 104), "tabs": [(20, 118), (236, 118), (20, 162), (236, 162)], "tab_w": 204,
    "question": (20, 222), "arrow": [(230, 232), (230, 260)],
    "panel": (16, 268, 428, 324), "row_y0": 322, "pitch": 72,
}


def tabs(c, L):
    c.text(*L["without"], WITHOUT, size=12, color=MUTED)
    for x, y in L["tabs"]:
        box = c.card(x, y, L["tab_w"], 36, radius=7)
        c.ax.add_patch(plt.Circle((x + 18, y + 18.5), 3.5, facecolor=GREY, edgecolor="none", zorder=3))
        c.text(x + 30, y + 23, TAB, size=12, mono=True, color=MUTED,
               within=(box[0] + 4, box[1], box[2] - 4, box[3]))
    c.text(*L["question"], QUESTION, size=13, weight=600, color=MUTED)
    c.arrow(L["arrow"], MUTED, lw=1.8, size=8)


def mark(c, kind, colour, x1, y):
    """The row's right-hand mark, its right edge at x1, centred on y."""
    if kind == "segments":
        for k in range(5):
            c.rect(x1 - 5 * 22 + k * 22 + 4, y - 3, 18, 6, fill=colour if k < 3 else LINE,
                   radius=3, z=3)
    elif kind == "dot":
        c.ax.add_patch(plt.Circle((x1 - 6, y), 6, facecolor=colour, edgecolor="none", zorder=3))
    elif kind == "play":
        c.ax.add_patch(plt.Circle((x1 - 11, y), 11, facecolor=colour, edgecolor="none", zorder=3))
        cx = x1 - 11
        c.ax.fill([cx - 3, cx - 3, cx + 5], [y - 5.5, y + 5.5, y], color=PALETTE["on_colour"],
                  zorder=4)
    elif kind == "chevron":
        c.polyline([(x1 - 9, y - 6), (x1 - 3, y), (x1 - 9, y + 6)], colour, lw=2)


def panel(c, L):
    px, py, pw, ph = L["panel"]
    box = c.card(px, py, pw, ph)
    inner = (box[0] + 10, box[1] + 4, box[2] - 10, box[3] - 4)
    c.text(px + 18, py + 26, PANEL, size=14, weight=600, within=inner)
    for i, (concept, title, second, kind) in enumerate(ROWS):
        y = L["row_y0"] + L["pitch"] * i
        colour = concept["colour"]
        if i:
            c.line(px + 12, y - 20, px + pw - 12, y - 20, LINE, lw=1)
        c.badge(px + 26, y, concept["n"], colour)
        right = px + pw - 18
        c.text(px + 46, y + 4.5, title, size=13, weight=500, within=(px + 40, y - 16, right - 120, y + 12))
        mark(c, kind, colour, right, y)
        accent = kind == "dot"
        c.text(px + 46, y + 25, second, size=11.5, weight=600 if accent else 400,
               color=colour if accent else MUTED, within=inner)


def draw(L, stem):
    c = Canvas(*L["size"])
    x0 = L["without"][0]
    for j, line in enumerate(L["title"]):
        c.text(x0, 40 + j * (L["title_size"] + 8), line, size=L["title_size"], weight=600)
    tabs(c, L)
    panel(c, L)
    c.save(Path(__file__).with_name(stem))


def main():
    draw(WIDE, "teaser")
    draw(NARROW, "teaser-narrow")


if __name__ == "__main__":
    main()
