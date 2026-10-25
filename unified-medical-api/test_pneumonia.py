import asyncio
from unified_medical_api.services.analysis_service import analysis_service

from unified_medical_api.services.registry import registry

async def main():
    registry.atlas.load()
    with open("/Users/vineetkumarshah/Hackathon/atlas/unified-medical-api/.venv/lib/python3.10/site-packages/sklearn/datasets/images/china.jpg", "rb") as f:
        data = f.read()
    
    res = analysis_service.analyze_files("lung", [("test.jpg", data)])
    print("KEYS:", [v.key for v in res.results[0].visuals])
    
asyncio.run(main())
