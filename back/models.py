from datetime import date, datetime, timezone
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
import re


def address(value):
    if not re.fullmatch(r'[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+', value) or len(value) > 254:
        raise ValueError('올바른 이메일 주소를 입력해 주세요.')
    return value


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Sender(Strict):
    email: str
    name: str | None = None
    department: str | None = None
    _email = field_validator('email')(address)


class Attachment(Strict):
    external_attachment_id: str
    filename: str
    content_type: str
    size_bytes: int = Field(ge=0)
    sha256: str | None = None


class Mail(Strict):
    source: str = Field(min_length=1, max_length=100)
    external_mail_id: str = Field(min_length=1, max_length=500)
    thread_id: str | None = None
    received_id: str | None = None
    received_at: datetime
    sender: Sender
    to: list[str] = Field(min_length=1, max_length=100)
    subject: str = Field(max_length=1000)
    body: str = Field(max_length=1_000_000)
    attachments: list[Attachment] = Field(default_factory=list, max_length=100)
    message_id: str | None = None
    in_reply_to: str | None = None
    references: list[str] = Field(default_factory=list)
    reply_to: list[str] = Field(default_factory=list)

    @field_validator('received_at')
    @classmethod
    def aware(cls, value):
        if value.tzinfo is None:
            raise ValueError('시간대가 필요합니다.')
        return value.astimezone(timezone.utc)

    @field_validator('to', 'reply_to')
    @classmethod
    def emails(cls, value):
        return [address(v) for v in value]

    @field_validator('subject', 'message_id', 'in_reply_to')
    @classmethod
    def header(cls, value):
        if value and ('\r' in value or '\n' in value):
            raise ValueError('헤더에는 줄바꿈을 넣을 수 없습니다.')
        return value

    @field_validator('references')
    @classmethod
    def refs(cls, value):
        for v in value:
            cls.header(v)
        return value


class CardFields(Strict):
    description: str = Field(default='', max_length=10000)


class ClassificationAssignment(Strict):
    kind: Literal['tag','project']
    name: str = Field(min_length=1,max_length=80)


class NewCard(CardFields):
    classifications: list[ClassificationAssignment] = Field(default_factory=list, max_length=100)
    content: str = Field(min_length=1, max_length=10000)
    priority: Literal['P0','P1','P2','P3'] = 'P2'
    status: Literal['todo','in_progress','done'] = 'todo'
    due_at: datetime | None = None

    @field_validator('due_at')
    @classmethod
    def aware(cls, value):
        return Mail.aware(value) if value else None


class CommentText(Strict):
    content: str = Field(min_length=1, max_length=3000)

    @field_validator('content')
    @classmethod
    def trimmed(cls, value):
        if not value.strip():
            raise ValueError('댓글을 입력하세요.')
        return value.strip()


class CardComment(CommentText):
    author: str = Field(default='나', min_length=1, max_length=40)


class LabelChanges(Strict):
    add: list[ClassificationAssignment] = Field(default_factory=list, max_length=100)
    remove: list[str] = Field(default_factory=list)
    reviews: dict[str, Literal['approve','reject']] = Field(default_factory=dict)


class TaskPatch(CardFields):
    label_changes: LabelChanges | None = None
    target_board_id: int | None = Field(default=None, gt=0)
    expected_version: int
    content: str | None = Field(default=None, min_length=1, max_length=10000)
    priority: Literal['P0', 'P1', 'P2', 'P3'] | None = None
    override_reason: str | None = None
    status: Literal['todo', 'in_progress', 'waiting', 'done', 'cancelled'] | None = None
    due_at: datetime | None = None
    needs_review: bool | None = None

    @field_validator('due_at')
    @classmethod
    def aware(cls, value):
        return Mail.aware(value) if value else None


class Answer(Strict):
    question_id: str
    value: str | None = Field(default=None, max_length=10000)
    unknown: bool = False

    @model_validator(mode='after')
    def consistent(self):
        if self.unknown and self.value is not None:
            raise ValueError('알 수 없음 선택 시 답변은 null이어야 합니다.')
        return self


class AnswerRequest(Strict):
    expected_version: int
    answers: list[Answer] = Field(min_length=1)


class DraftPatch(Strict):
    expected_version: int
    to: list[str] | None = Field(default=None, min_length=1, max_length=100)
    cc: list[str] | None = Field(default=None, max_length=100)
    subject: str | None = Field(default=None, max_length=1000)
    body: str | None = Field(default=None, min_length=1, max_length=100000)

    @field_validator('to', 'cc')
    @classmethod
    def emails(cls, value):
        return [address(v) for v in value] if value is not None else None

    @field_validator('subject')
    @classmethod
    def header(cls, value):
        return Mail.header(value)


class Completion(Strict):
    task_id: str
    after_send: Literal['done', 'waiting', 'unchanged']


class Approval(Strict):
    expected_draft_version: int
    expected_workflow_version: int
    task_versions: dict[str, int]
    completion_actions: list[Completion]


class Version(Strict):
    expected_version: int


class BoardPosition(Version):
    expected_position: int | None
    priority: Literal['P0', 'P1', 'P2', 'P3']
    anchor_id: str | None = None
    side: Literal['before', 'after'] = 'after'


class TaskNote(Strict):
    content: str = Field(min_length=1, max_length=5000)

    @field_validator('content')
    @classmethod
    def not_blank(cls, value):
        value = value.strip()
        if not value:
            raise ValueError('진행 메모를 입력해 주세요.')
        return value


class ClassificationReview(Strict):
    action: Literal['approve','reject']
    name: str | None = Field(default=None,min_length=1,max_length=80)


class ClassificationBatch(Strict):
    label_ids: list[str] = Field(min_length=1, max_length=100)


class BoardSchedule(Strict):
    start_date: date | None = None
    end_date: date | None = None

    @model_validator(mode='after')
    def check_range(self):
        if (self.start_date is None) != (self.end_date is None):
            raise ValueError('시작일과 종료일을 모두 선택하세요.')
        if self.start_date and self.end_date < self.start_date:
            raise ValueError('종료일은 시작일보다 빠를 수 없습니다.')
        return self


class BoardDetails(BoardSchedule):
    description: str = Field(default="", max_length=300)
    name: str = Field(min_length=1, max_length=80)


    @field_validator('name')
    @classmethod
    def clean_name(cls, value):
        if not value.strip():
            raise ValueError('보드 이름을 입력해 주세요.')
        return value.strip()


class BoardCreate(BoardDetails):
    current_id: int = Field(gt=0)


class ReplyLinks(Version):
    task_ids: list[str]


class ReplyResolution(Strict):
    complete: dict[str, int]
