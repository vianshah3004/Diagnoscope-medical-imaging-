import torch
import torch.nn as nn
import numpy as np
import re

np.set_printoptions(precision=4, suppress=True)

class ECGModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv1d(1, 32, 5)
        self.pool = nn.MaxPool1d(2)
        self.conv2 = nn.Conv1d(32, 64, 5)
        self.fc1 = nn.Linear(3008, 64)
        self.dropout = nn.Dropout(0.5)
        self.fc2 = nn.Linear(64, 4)
    def forward(self, x):
        x = self.pool(torch.relu(self.conv1(x)))
        x = self.pool(torch.relu(self.conv2(x)))
        x = x.view(x.size(0), -1)
        x = torch.relu(self.fc1(x))
        x = self.dropout(x)
        return self.fc2(x)

CLASSES = ["Normal", "PVC", "Atrial", "LBBB"]

def get_stats(tensor):
    t = tensor.detach().numpy()
    return {
        "min": float(np.min(t)), "max": float(np.max(t)),
        "mean": float(np.mean(t)), "std": float(np.std(t)),
        "zeros": int(np.sum(t == 0)), "nans": int(np.sum(np.isnan(t))),
        "infs": int(np.sum(np.isinf(t)))
    }

print("=== 1 & 2 & 3. Checkpoint Architecture and Weight Statistics ===")
model_path = "/Users/vineetkumarshah/Hackathon/atlas/unified-medical-api/weights/ecg_mit_model.pth"
checkpoint = torch.load(model_path, map_location="cpu")
for k, v in checkpoint.items():
    s = get_stats(v)
    print(f"Layer: {k:15} Shape: {str(list(v.shape)):15} Min: {s['min']:8.4f} Max: {s['max']:8.4f} Mean: {s['mean']:8.4f} Std: {s['std']:8.4f} Zeros: {s['zeros']:4d} NaNs: {s['nans']} Infs: {s['infs']}")

model = ECGModel()
model.load_state_dict(checkpoint)
model.eval()

def preprocess(signal):
    s = signal[:200]
    if len(s) < 200:
        s = np.pad(s, (0, 200 - len(s)))
    s = (s - np.mean(s)) / (np.std(s) + 1e-8)
    return torch.tensor(s, dtype=torch.float32).reshape(1, 1, 200)

def predict(signal):
    t = preprocess(signal)
    with torch.no_grad():
        out = model(t)
        probs = torch.softmax(out, dim=1).numpy()[0]
    pred_idx = np.argmax(probs)
    return out.numpy()[0], probs, CLASSES[pred_idx]

print("\n=== 4. Determinism Test ===")
z_input = np.zeros(200)
_, p1, c1 = predict(z_input)
_, p2, c2 = predict(z_input)
print(f"Zeros run 1: {p1} -> {c1}")
print(f"Zeros run 2: {p2} -> {c2}")

print("\n=== 5. Per-Column Experiment ===")
data = np.loadtxt("/Users/vineetkumarshah/Hackathon/atlas/ecg1.txt")
windows = [0, 10000, 20000, 30000, 40000, 50000]
for c in range(3):
    for w in windows:
        sig = data[w:w+200, c]
        log, prob, cl = predict(sig)
        print(f"Col {c+1} Window {w:5d} -> {cl:10s} Probs: {prob}")

print("\n=== 6. Interleaved Input Experiment ===")
# parse_signal_file flattens all 3 cols line by line
with open("/Users/vineetkumarshah/Hackathon/atlas/ecg1.txt", 'rb') as f:
    text = f.read().decode("utf-8", errors="ignore")
flat_vals = []
for row in text.splitlines():
    parts = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", row)
    for p in parts:
        try: flat_vals.append(float(p))
        except: pass
interleaved = np.array(flat_vals[:200])
l_int, p_int, c_int = predict(interleaved)
print(f"Interleaved 200 -> {c_int:10s} Probs: {p_int}")

print("\n=== 9. Input Sensitivity Test ===")
base_sig = data[0:200, 0]
tests = {
    "Original": base_sig,
    "Sign Inverted": -base_sig,
    "Scaled x2": base_sig * 2.0,
    "Scaled x0.5": base_sig * 0.5,
    "+Noise": base_sig + np.random.normal(0, 0.1, 200),
    "Circular Shift": np.roll(base_sig, 50),
    "Reversed": base_sig[::-1]
}
for k, v in tests.items():
    _, p, c = predict(v)
    print(f"{k:15s} -> {c:10s} Probs: {p}")

print("\n=== 10. Zero/Synthetic Input Test ===")
syn_tests = {
    "All Zeros": np.zeros(200),
    "Constant 5": np.ones(200) * 5,
    "Sine Wave": np.sin(np.linspace(0, 10*np.pi, 200)),
    "Gaussian Noise": np.random.normal(0, 1, 200)
}
for k, v in syn_tests.items():
    _, p, c = predict(v)
    print(f"{k:15s} -> {c:10s} Probs: {p}")

