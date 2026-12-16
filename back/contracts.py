"""Only this boundary needs mapping when connecting the real Agent."""
from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


class Evidence(BaseModel):
    field: str
    quote: str
    source: Literal['body', 'subject']


class ClassificationSuggestion(BaseModel):
    kind: Literal['tag', 'project']
    name: str = Field(min_length=1, max_length=80)
    evidence: str = Field(min_length=1, max_length=300)


class Extraction(BaseModel):
    classification_suggestions: list[ClassificationSuggestion] = Field(default_factory=list, max_length=6)
    content: str = Field(min_length=1)
    task_type: Literal['action', 'information', 'decision', 'unknown']
    work_category: str | None
    work_subcategory: str | None
    task_action: str | None
    importance: Literal['high', 'medium', 'low', 'unknown']
    importance_reason: str
    impact_confidence: float = Field(ge=0, le=1)
    situation_urgency: Literal['high', 'medium', 'low', 'unknown']
    incident_confirmed: bool | None
    due_text: str | None
    due_at: datetime | None
    due_type: Literal['explicit', 'relative', 'inferred', 'none', 'unknown']
    bottleneck: bool | None
    estimated_duration: int | None = Field(ge=0)
    evidence: list[Evidence]


class Priority(BaseModel):
    priority: Literal['P0', 'P1', 'P2', 'P3']
    urgency: Literal['high', 'medium', 'low', 'unknown']
    deadline_urgency: Literal['overdue', 'imminent', 'soon', 'normal', 'none', 'unknown']
    overdue: bool
    service_class: Literal['expedite', 'fixed_date', 'standard', 'intangible']
    quick_win: bool
    reason_code: list[str]
    human_readable_reason: str
    needs_review: bool


class Item(BaseModel):
    item_index: int = Field(ge=0)
    extraction: Extraction
    priority_result: Priority


class Analysis(BaseModel):
    job_id: str
    analysis_run_id: str
    mail_id: str
    model: str
    prompt_version: str
    policy_version: str
    reference_time: datetime
    requests: list[Item] = Field(max_length=100)


def validate_analysis(data, payload):
    for item in data.get('requests', []):
        p = item.get('priority_result', {})
        if 'servcie_class' in p:
            if 'service_class' in p and p['service_class'] != p['servcie_class']:
                raise ValueError('Conflicting service class')
            p['service_class'] = p.pop('servcie_class')
    result = Analysis.model_validate(data)
    if (result.job_id, result.analysis_run_id, result.mail_id) != (
            payload['job_id'], payload['analysis_run_id'], payload['mail']['id']):
        raise ValueError('Agent identifier mismatch')
    if result.reference_time != datetime.fromisoformat(payload['reference_time'].replace('Z', '+00:00')):
        raise ValueError('Agent reference time mismatch')
    indices = [i.item_index for i in result.requests]
    if len(indices) != len(set(indices)):
        raise ValueError('Duplicate item_index')
    for item in result.requests:
        e = item.extraction
        if e.due_at and e.due_at.tzinfo is None:
            raise ValueError('Missing due timezone')
        if e.due_type == 'none' and e.due_at is not None:
            raise ValueError('Invalid due date')
        for suggestion in e.classification_suggestions:
            if suggestion.evidence not in payload['mail']['subject']+'\n'+payload['mail']['body']:
                raise ValueError('Classification evidence not found in source')
        for evidence in e.evidence:
            if evidence.quote not in payload['mail'][evidence.source]:
                raise ValueError('Evidence not found in source')
    return result.model_dump(mode='json')
