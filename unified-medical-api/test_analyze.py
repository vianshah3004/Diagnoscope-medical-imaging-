import asyncio
from PIL import Image
import io

img = Image.new('RGB', (100, 100))
buf = io.BytesIO()
img.save(buf, format='PNG')
contents = buf.getvalue()

from unified_medical_api.services.analysis_service import analysis_service

try:
    res = analysis_service._analyze_one("fracture", "test.png", contents, 1, "advanced")
    print("SUCCESS")
except Exception as e:
    import traceback
    traceback.print_exc()
