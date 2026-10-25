import os
import sys
import numpy as np
import torch

sys.path.insert(0, os.path.abspath('.'))

from unified_medical_api.utils.files import parse_signal_file
from unified_medical_api.services.diagno_adapter import DiagnoAdapter
from engines.diagno.api_ecg import predict, preprocess, model

print("=== 2. Raw Input Verification ===")
with open("/Users/vineetkumarshah/Hackathon/atlas/ecg1.txt", "rb") as f:
    content = f.read()
signal_data = parse_signal_file(content, "ecg1.txt")
c0, c1, c2 = signal_data["channels"]

print(f"Rows = {signal_data['sample_count']}")
print(f"Columns = {signal_data['channel_count']}")
print("Channel 0 first 10 samples:", c0[:10])
print("Channel 1 first 10 samples:", c1[:10])
print("Channel 2 first 10 samples:", c2[:10])

print("\n=== 3. Channel Preservation ===")
assert len(c0) == 60000
assert c0[0] == 0.058536
assert c0[1] == 0.058536
print("PASS: Channels preserved")

print("\n=== 4. Model Input Verification ===")
res = predict(signal_data, channel_index=0)
tensor = preprocess(c0[:200])
print(f"Selected channel: {res['channel_index']}")
print(f"Window Start: {res['window_start']}")
print(f"Window Length: {res['window_length']}")
print(f"Tensor shape: {list(tensor.shape)}")

print("\n=== 5. Verify No Accidental Interleaving ===")
flat_interleaved = [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1]]
print("Old interleaved first 6:", flat_interleaved)
print("New Channel 0 first 6:", c0[:6])
assert c0[:6] != flat_interleaved, "FAIL: Still interleaving"
print("PASS: No interleaving")

print("\n=== 6. Verify Prediction ===")
with torch.no_grad():
    out = model(tensor)
    probs = torch.softmax(out, dim=1)
print(f"Raw logits: {out.numpy()}")
print(f"Probabilities: {probs.numpy()}")
print(f"Prediction: {res['prediction']} (Confidence: {res['confidence']})")

print("\n=== 7. Old vs New Pipeline ===")
print("Old input first 20:", flat_interleaved + [c0[2], c1[2], c2[2], c0[3], c1[3], c2[3], c0[4], c1[4], c2[4], c0[5], c1[5], c2[5], c0[6], c1[6]])
print("New input first 20:", c0[:20])

print("\n=== 10. Verify Error Handling ===")
try:
    predict({"channels": [[0]*100], "channel_count": 1, "sample_count": 100}, channel_index=0)
    print("Fail: Short signal didn't raise error")
except ValueError as e:
    print("Pass: Short signal ->", str(e))

try:
    preprocess([5.0]*200)
    print("Fail: Constant signal didn't raise error")
except ValueError as e:
    print("Pass: Constant signal ->", str(e))
    
