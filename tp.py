import os
from huggingface_hub import whoami

token = os.getenv("HF_TOKEN")

print("HF_TOKEN exists:", bool(token))

if token:
    print(whoami(token)["name"])