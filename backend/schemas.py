from pydantic import AfterValidator, BaseModel, Field, field_validator, model_validator
from datetime import date as date_type
from decimal import Decimal
from typing import Annotated, Literal

Name = Annotated[str, Field(min_length=1, max_length=100)]


# Accents are stripped from vowels; ñ is a letter and is kept
ACCENTS = str.maketrans("áéíóúü", "aeiouu")


def normalize_name(v: str) -> str:
    v = " ".join(v.lower().translate(ACCENTS).split())
    if not v:
        raise ValueError("El nombre no puede estar vacío")
    return v


def normalize_optional_name(v: str | None) -> str | None:
    return normalize_name(v) if v and v.strip() else None


# Owner, period, worker, account, category, catalog and purchase item names are stored lowercase, unaccented, with single spaces
LowerName = Annotated[Name, AfterValidator(normalize_name)]
ShortText = Annotated[str | None, Field(default=None, max_length=200)]
PositiveAmount = Annotated[Decimal, Field(gt=0, lt=Decimal("100000000"))]


class MovementCreate(BaseModel):
    account_id: int  # the movement's owner is this account's owner
    period_id: int | None = None
    description: Annotated[str | None, Field(max_length=100)] = None
    notes: str | None = None
    date: date_type


class PurchaseItemCreate(BaseModel):
    catalog_item_id: int | None = None
    name: LowerName
    quantity: Annotated[Decimal, Field(gt=0, lt=Decimal("10000000"))]
    unit: Annotated[str, Field(min_length=1, max_length=50)]
    unit_price: PositiveAmount
    total: PositiveAmount


class MovementDetailCreate(BaseModel):
    category_id: int
    description: Annotated[str | None, Field(max_length=100)] = None
    amount: Annotated[Decimal, Field(gt=Decimal("-100000000"), lt=Decimal("100000000"))]
    purchase_items: list[PurchaseItemCreate] = []

    @field_validator("amount")
    @classmethod
    def amount_not_zero(cls, v: Decimal) -> Decimal:
        if v == 0:
            raise ValueError("El monto no puede ser cero")
        return v


class MovementWithDetail(BaseModel):
    movement: MovementCreate
    detail: Annotated[list[MovementDetailCreate], Field(min_length=1)]


class LoanCreate(BaseModel):
    account_id: int  # the loan's owner is this account's owner
    category_id: int
    borrower_name: Name
    total_amount: PositiveAmount
    date: date_type
    description: Annotated[str | None, Field(max_length=100)] = None
    notes: str | None = None


class LoanRepaymentCreate(BaseModel):
    category_id: int
    account_id: int | None = None  # defaults to the loan's account
    amount: PositiveAmount
    date: date_type
    description: Annotated[str | None, Field(max_length=100)] = None


class PurchaseItemLink(BaseModel):
    names: Annotated[list[str], Field(min_length=1)]
    catalog_item_id: int | None = None  # None unlinks


class CatalogItemCreate(BaseModel):
    category_id: int
    name: LowerName
    unit: Annotated[str, Field(min_length=1, max_length=50)]


class CategoryCreate(BaseModel):
    name: LowerName
    type: Literal["income", "expense", "transfer"]
    parent_category_id: int | None = None  # set for a sub-category (one level, same type)
    description: ShortText = None


class PeriodCreate(BaseModel):
    name: LowerName
    start_date: date_type
    end_date: date_type
    description: ShortText = None

    @model_validator(mode="after")
    def check_dates(self):
        if self.end_date < self.start_date:
            raise ValueError("La fecha fin debe ser igual o posterior a la fecha inicio")
        return self


class WorkerCreate(BaseModel):
    name: LowerName
    # Normalized like names, so "Cocinera" and "cocinera " are the same type
    type: Annotated[str | None, Field(max_length=50), AfterValidator(normalize_optional_name)] = None


class HireCreate(BaseModel):
    worker_id: int
    period_id: int
    account_id: int  # the hire's owner is this account's owner
    category_id: int
    pay_type: Literal["monthly", "task"]
    rate: PositiveAmount  # per month or per task, by pay_type
    description: Annotated[str | None, Field(max_length=100)] = None
    notes: str | None = None
    start_date: date_type
    end_date: date_type | None = None

    @model_validator(mode="after")
    def check_dates(self):
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("La fecha de salida debe ser igual o posterior a la de ingreso")
        return self


Units = Annotated[Decimal, Field(gt=0, lt=Decimal("100000"))]


class HireAdvanceCreate(BaseModel):
    account_id: int | None = None  # defaults to the hire's account
    # Either an amount, or a number of tasks/months that the server prices at the hire's rate
    amount: PositiveAmount | None = None
    units: Units | None = None
    date: date_type

    @model_validator(mode="after")
    def amount_or_units(self):
        if (self.amount is None) == (self.units is None):
            raise ValueError("Indica el monto o la cantidad de tareas, no ambos")
        return self


class HireWorkCreate(BaseModel):
    units: Units  # tasks done
    date: date_type


class HireFinalPayment(BaseModel):
    account_id: int | None = None  # defaults to the hire's account
    units: Units  # months or tasks worked
    date: date_type


class OwnerCreate(BaseModel):
    name: LowerName
    description: ShortText = None


class AccountCreate(BaseModel):
    owner_id: int  # who holds the money
    parent_account_id: int | None = None  # set for a sub-account (one level only)
    name: LowerName
    type: Literal["debit", "credit", "investment", "cash", "salary"]
    description: ShortText = None


class LoginRequest(BaseModel):
    username: Annotated[str, Field(min_length=1, max_length=50)]
    password: Annotated[str, Field(min_length=1, max_length=200)]
