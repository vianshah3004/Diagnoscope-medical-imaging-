import numpy as np
import torch
import sys

# 1. ECG1.txt Forensics
filename = "/Users/vineetkumarshah/Hackathon/atlas/ecg1.txt"
try:
    data = np.loadtxt(filename)
    rows, cols = data.shape
    print(f"=== ECG1.TXT FORENSICS ===")
    print(f"Exact rows: {rows}")
    print(f"Exact columns: {cols}")
    
    for i in range(cols):
        col = data[:, i]
        diffs = np.diff(col)
        # Check if constant difference
        var_diff = np.var(diffs)
        # Check monotonicity
        is_increasing = np.all(diffs >= 0)
        is_decreasing = np.all(diffs <= 0)
        # Sign changes
        sign_changes = np.sum(np.sign(diffs[:-1]) != np.sign(diffs[1:]))
        
        print(f"Column {i+1}:")
        print(f"  Min: {np.min(col):.6f}, Max: {np.max(col):.6f}, Mean: {np.mean(col):.6f}, Std: {np.std(col):.6f}")
        print(f"  Variance of diffs: {var_diff:.10f}")
        print(f"  Monotonic increasing: {is_increasing}, Monotonic decreasing: {is_decreasing}")
        print(f"  Sign changes in diffs: {sign_changes}")
        
    # Correlations
    print("Correlation matrix:")
    print(np.corrcoef(data.T))
except Exception as e:
    print("Error reading ecg1.txt:", e)

# 3. Model Checkpoint Forensics
model_path = "/Users/vineetkumarshah/Hackathon/atlas/unified-medical-api/weights/ecg_mit_model.pth"
print(f"\n=== MODEL CHECKPOINT FORENSICS ===")
try:
    checkpoint = torch.load(model_path, map_location='cpu')
    print(f"Type of checkpoint: {type(checkpoint)}")
    if isinstance(checkpoint, dict):
        print("Keys in checkpoint:", list(checkpoint.keys()))
        for k, v in checkpoint.items():
            if isinstance(v, torch.Tensor):
                print(f"Tensor {k}: shape {v.shape}")
            else:
                print(f"Metadata {k}: {v}")
    else:
        print("Checkpoint is not a dictionary.")
except Exception as e:
    print("Error loading model:", e)

