"""How it works: what travels between Claude Code and the Questlog panel.

Writes how-it-works.png and .svg (760 wide: Claude Code left, the panel right, one row per
concept) and how-it-works-narrow.png and .svg (460 wide: the same rows as stacked bands)
for phones and narrow columns.

Laid out the way the parts sit (README, "Technical", and the code it names):

- Left: each Claude Code session, with the questlog mod loaded. Right: the Questlog
  sidebar in VS Code.
- One row per concept, numbered and coloured as in every other figure, each with a pill
  saying when it acts:
  1. Plan: Claude calls the mod's questlog tool with the plan and the whole step list
     (mod/hooks/register.tsx); the card shows the plan, the step and the progress.
  2. Needs you: the extension asks `claude agents --json` which sessions are waiting
     (extension/src/live.ts); a waiting one says why.
  3. Pick up: the play button reopens an unfinished session in a Claude tab
     (extension/src/extension.ts, claude-vscode.editor.open). The only arrow that points
     back at Claude Code.
  4. This month: once a day the mod moves old rows into the month's ledger
     (mod/hooks/retention.ts); This month and /questlog-stats read it.
- Bottom, the store: one JSON file per session in ~/.claude/questlog/. The mod writes it,
  the extension reads it. This is what lets one panel show every session.
"""

from pathlib import Path

from concepts import MONTH, NEEDS, PICKUP, PLAN
from figkit import PALETTE, Canvas, use_dark

INK, MUTED = PALETTE["ink"], PALETTE["grey_ink"]

TITLE = "Every session writes its plan to one folder, and one panel reads them all"
HOST = "Each Claude Code session"
PANEL = "Questlog sidebar"
STORE = ("~/.claude/questlog/", "one file per session")
WRITES, READS = "the mod writes", "the extension reads"

ROWS = [
    # concept, left (main, sub, mono main), right (main, sub), when, points left
    (PLAN, ("questlog tool", "Claude sends the plan and steps", True),
     ("plan, step, progress", "Checkout flow for cart"), "as each step starts or ends", False),
    (NEEDS, ("claude agents --json", "says a session is waiting", True),
     ("Needs you:", "permission prompt"), "while it waits", False),
    (PICKUP, ("a Claude tab", "the session opens again", False),
     ("unfinished", "with a play button"), "when you click play", True),
    (MONTH, ("the mod", "moves old rows to the ledger", False),
     ("This month", "and /questlog-stats"), "once a day", False),
]


def store(c, x, y, w, h):
    box = c.rect(x, y, w, h, fill=PALETTE["bg"], stroke=PLAN["colour"], lw=1.6, radius=7, z=3)
    sin = (box[0] + 6, box[1], box[2] - 6, box[3])
    c.text(x + w / 2, y + 19, STORE[0], size=11.5, weight=500, mono=True, anchor="center", within=sin)
    c.text(x + w / 2, y + 36, STORE[1], size=11, color=MUTED, anchor="center", within=sin)
    return box


def side_text(c, x, y, main, sub, mono, within, colour=None, anchor="left"):
    c.text(x, y - 2, main, size=11.5 if mono else 12, weight=500, mono=mono,
           color=colour or INK, anchor=anchor, within=within)
    c.text(x, y + 16, sub, size=11, color=colour or MUTED, anchor=anchor, within=within)


def draw_wide(stem):
    c = Canvas(760, 470)
    c.text(32, 40, TITLE, size=18, weight=600)
    lx0, lx1, rx0, rx1, y0, y1 = 24, 238, 522, 736, 62, 372
    left, right = c.card(lx0, y0, lx1 - lx0, y1 - y0), c.card(rx0, y0, rx1 - rx0, y1 - y0)
    lin = (left[0] + 10, left[1] + 4, left[2] - 10, left[3] - 4)
    rin = (right[0] + 10, right[1] + 4, right[2] - 10, right[3] - 4)
    c.text(lx0 + 16, y0 + 26, HOST, size=14, weight=600, within=lin)
    c.text(rx0 + 16, y0 + 26, PANEL, size=14, weight=600, within=rin)

    for i, (concept, (lm, ls, mono), (rm, rs), when, back) in enumerate(ROWS):
        y = 124 + 66 * i
        colour = concept["colour"]
        side_text(c, lx0 + 16, y, lm, ls, mono, lin)
        side_text(c, rx0 + 16, y, rm, rs, False, rin, colour=colour if concept is NEEDS else None)
        a, b = (lx1 + 2, y), (rx0 - 2, y)
        c.arrow([b, a] if back else [a, b], colour, lw=2.2)
        mid = (lx1 + rx0) / 2
        name_w = c.measure(concept["name"], 13, 600) + 24
        c.badge(mid - name_w / 2 + 9, y - 16, concept["n"], colour)
        c.text(mid - name_w / 2 + 24, y - 11.5, concept["name"], size=13, weight=600)
        c.pill(mid, y + 7, when, colour, size=11, pad=8, h=21, anchor="center")

    sx, sy, sw, sh = 300, 400, 160, 46
    box = store(c, sx, sy, sw, sh)
    c.arrow([(130, y1 + 1), (130, sy + sh / 2), (sx - 1, sy + sh / 2)], PLAN["colour"], lw=1.8,
            dash=(6, 4), size=8)
    c.arrow([(box[2] + 1, sy + sh / 2), (630, sy + sh / 2), (630, y1 + 2)], PLAN["colour"], lw=1.8,
            dash=(6, 4), size=8)
    c.text(140, sy - 6, WRITES, size=11, color=MUTED)
    c.text(620, sy - 6, READS, size=11, color=MUTED, anchor="right")
    c.save(Path(__file__).with_name(stem))


def draw_narrow(stem):
    c = Canvas(460, 632)
    for j, line in enumerate(["Every session writes its plan to one", "folder, and one panel reads them all"]):
        c.text(20, 40 + 26 * j, line, size=18, weight=600)
    lx, rx, w = 20, 262, 178
    c.text(lx, 112, HOST, size=13, weight=600)
    c.text(rx, 112, PANEL, size=13, weight=600)
    for i, (concept, (lm, ls, mono), (rm, rs), when, back) in enumerate(ROWS):
        top = 126 + 106 * i
        colour = concept["colour"]
        band = c.card(16, top, 428, 96)
        inner = (band[0] + 6, band[1] + 2, band[2] - 6, band[3] - 2)
        c.badge(34, top + 20, concept["n"], colour)
        c.text(50, top + 24.5, concept["name"], size=13, weight=600, within=inner)
        c.pill(50 + c.measure(concept["name"], 13, 600) + 10, top + 9, when, colour, size=11, pad=8, h=21)
        y = top + 62
        side_text(c, lx + 8, y, lm, ls, mono, (lx, top + 36, lx + w, top + 94))
        side_text(c, rx, y, rm, rs, False, (rx - 4, top + 36, rx + w, top + 94),
                  colour=colour if concept is NEEDS else None)
        a, b = (lx + w + 4, y + 2), (rx - 10, y + 2)
        c.arrow([b, a] if back else [a, b], colour, lw=2, size=8)
    sx, sy, sw, sh = 130, 568, 200, 46
    store(c, sx, sy, sw, sh)
    c.text(sx + sw / 2, sy - 10, f"{WRITES}, {READS}", size=11, color=MUTED, anchor="center")
    c.save(Path(__file__).with_name(stem))


def main():
    global INK, MUTED
    draw_wide("how-it-works")
    draw_narrow("how-it-works-narrow")
    use_dark()
    INK, MUTED = PALETTE["ink"], PALETTE["grey_ink"]
    draw_wide("how-it-works-dark")
    draw_narrow("how-it-works-narrow-dark")


if __name__ == "__main__":
    main()
