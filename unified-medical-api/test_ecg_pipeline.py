import os
import sys
import numpy as np

sys.path.insert(0, os.path.abspath('.'))

from unified_medical_api.utils.files import parse_signal_file
from unified_medical_api.services.diagno_adapter import DiagnoAdapter
from engines.diagno.api_ecg import predict, preprocess

print("=== Test 1: Three-column TXT ===")
with open("/Users/vineetkumarshah/Hackathon/atlas/ecg1.txt", "rb") as f:
    content = f.read()
signal_data = parse_signal_file(content, "ecg1.txt")
assert signal_data["sample_count"] == 60000, f"Expected 60000 samples, got {signal_data['sample_count']}"
assert signal_data["channel_count"] == 3, f"Expected 3 channels, got {signal_data['channel_count']}"
print("Pass")

print("=== Test 2: Channel preservation ===")
c1, c2, c3 = signal_data["channels"]
assert abs(c1[0] - 0.058536) < 1e-5
assert abs(c2[0] - -0.043902) < 1e-5
assert abs(c3[0] - 0) < 1e-5
assert abs(c1[1] - 0.058536) < 1e-5
assert abs(c2[1] - -0.043902) < 1e-5
assert abs(c3[1] - 0) < 1e-5
print("Pass")

print("=== Test 3: First model window ===")
res = predict(signal_data, channel_index=0)
assert res["window_start"] == 0
assert res["window_length"] == 200
assert res["channel_index"] == 0
print("Pass")

print("=== Test 4: Tensor shape ===")
tensor = preprocess(c1[0:200])
assert list(tensor.shape) == [1, 1, 200]
print("Pass")

print("=== Test 5: Short signal ===")
try:
    predict({"channels": [[0]*100], "channel_count": 1, "sample_count": 100}, channel_index=0)
    print("Fail: Short signal didn't raise error")
except ValueError as e:
    print("Pass: Short signal raised error ->", str(e))

print("=== Test 6: Constant signal ===")
try:
    preprocess([5.0]*200)
    print("Fail: Constant signal didn't raise error")
except ValueError as e:
    print("Pass: Constant signal raised error ->", str(e))

print("=== Integration Test: DiagnoAdapter ===")
adapter = DiagnoAdapter()
adapter.load()
res = adapter.analyze_ecg_signal(content, "ecg1.txt")
print("Adapter returned prediction:", res["prediction"], "confidence:", res["confidence"])
print("Sample count:", res["sample_count"], "Channel index:", res["channel_index"])
print("ALL TESTS COMPLETE")

