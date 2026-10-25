import torch
from pathlib import Path
from engines.atlas.service import InferenceService

service = InferenceService()
service.load_all()
print("All Atlas models loaded successfully!")
