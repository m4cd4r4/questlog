---
type: regex
target: trace
pattern: '\{"text":\s*"(?:[^"\s]+\s+){8,}[^"\s]+",\s*"status"'
match: not_contains
---
Every step label sent to questlog is under 8 words. The pattern anchors on a step object (text followed by status) so the assistant's own reply text never matches.
