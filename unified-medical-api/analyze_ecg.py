import numpy as np
import re

# 1. Simulate parse_signal_file
filename = "/Users/vineetkumarshah/Hackathon/atlas/ecg1.txt"
with open(filename, 'rb') as f:
    file_content = f.read()

text = file_content.decode("utf-8", errors="ignore")
rows = text.splitlines()
values = []
for row in rows[:200]: # Just need to see first few
    parts = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", row)
    for part in parts:
        try:
            values.append(float(part))
        except ValueError:
            continue

print("First 20 parsed values:", values[:20])
print(f"Raw shape (simulated lines): {len(rows)}")
# To get actual parsed shape, we count total values
total_values = 0
for row in rows:
    total_values += len(re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", row))
print(f"Parsed shape length: {total_values}")


# 6. Trace ecg1.txt numerically
data = np.loadtxt(filename)
print(f"Rows: {data.shape[0]}")
print(f"Columns: {data.shape[1]}")
for i in range(data.shape[1]):
    col = data[:, i]
    print(f"Column {i+1}:")
    print(f"  min = {np.min(col)}")
    print(f"  max = {np.max(col)}")
    print(f"  mean = {np.mean(col)}")
    print(f"  std = {np.std(col)}")
    print(f"  NaN count = {np.isnan(col).sum()}")
    print(f"  Infinity count = {np.isinf(col).sum()}")
    print(f"  Zero count = {(col == 0).sum()}")

# 8. Frontend simulation
print("\nFrontend First 20:")
frontend_vals = []
for row in rows[:20]:
    parts = re.split(r'[,\s\t]+', row.strip())
    for part in parts:
        try:
            val = float(part)
            if not np.isnan(val):
                frontend_vals.append(val)
                break
        except:
            pass
print(frontend_vals)

