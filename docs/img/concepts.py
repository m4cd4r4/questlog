"""questlog's four concepts: one number and one colour each, the same in every figure.

Numbers follow the order things happen to a session, the same order as the README's
"What it does" bullets: Claude reports a plan, a session stops to wait for you, you leave
work unfinished and come back to it, and the month's plans are kept to look back on.

The plan card is questlog's central idea, so it takes the product accent: the clay the
sidebar fills its progress segments with (extension/src/webview.ts, --accent). Grey means
Claude Code itself, unchanged.
"""

from figkit import PALETTE, set_accent

set_accent("#d1805f")  # extension/src/webview.ts: --accent, the progress segments

PLAN = {"n": 1, "name": "Plan", "colour": PALETTE["accent"]}
NEEDS = {"n": 2, "name": "Needs you", "colour": "#d64541"}  # the sidebar's waiting dot is red
PICKUP = {"n": 3, "name": "Pick up", "colour": PALETTE["amber"]}  # its unfinished dot is amber
MONTH = {"n": 4, "name": "This month", "colour": PALETTE["purple"]}
