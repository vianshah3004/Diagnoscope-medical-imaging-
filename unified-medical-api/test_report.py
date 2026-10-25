from unified_medical_api.models.schemas import ReportRequest
from unified_medical_api.services.report_service import report_service

request = ReportRequest(
    patient_name="Test",
    doctor_name="Dr Test",
    diagnosis="Test",
    confidence=0.9,
    metrics={},
    images={},
    modality="ECG"
)

try:
    report_service.generate_report(request)
except Exception as e:
    import traceback
    traceback.print_exc()
