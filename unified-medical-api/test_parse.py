import re
import numpy as np
text = """0.058536   -0.043902   0
0.058536   -0.043902   0
0.014634    0.102438   0.175608
0.082926    0.385362   0.395118
0.063414    0.517068   0.497556"""
file_content = text.encode("utf-8")
rows = text.splitlines()
values = []
for row in rows:
    parts = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", row)
    for part in parts:
        try:
            values.append(float(part))
        except ValueError:
            continue
print("Parsed values length:", len(values))
print("First 20 parsed values:", values[:20])
