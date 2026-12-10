from __future__ import annotations

import uuid

from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.crud import business as business_crud
from app.crud import qpd_calculation as qpd_crud
from app.crud.qpd_calculation import CalculationDeleteConflictError, CalculationVoidConflictError
from app.database import get_db
from app.models.user import User
from app.schemas.qpd_calculation import (
    ConfirmActualPaymentRequest,
    QpdCalculationCreate,
    QpdCalculationOut,
    QpdPaymentCreate,
    QpdPaymentOut,
)

router = APIRouter(prefix="/businesses/{business_id}/qpd-calculations", tags=["qpd-calculations"])


async def _get_owned_business_or_404(db: AsyncSession, user: User, business_id: uuid.UUID):
    business = await business_crud.get_business(db, user.id, business_id)
    if business is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Business not found")
    return business


@router.post("", response_model=QpdCalculationOut, status_code=status.HTTP_201_CREATED)
async def create_calculation(
    business_id: uuid.UUID,
    payload: QpdCalculationCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    business = await _get_owned_business_or_404(db, user, business_id)
    try:
        return await qpd_crud.create_calculation(db, business, payload)
    except ValueError as exc:
        # Unsupported tax years, missing/invalid manual exchange rates,
        # and credit validation are user input errors, not server failures.
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("", response_model=list[QpdCalculationOut])
async def list_calculations(
    business_id: uuid.UUID,
    status_filter: Literal["active", "superseded", "voided", "all"] | None = Query(default=None, alias="status"),
    tax_year: int | None = Query(default=None, ge=2000, le=2100),
    limit: int | None = Query(default=None, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    return await qpd_crud.list_calculations(
        db, business_id, status=status_filter, tax_year=tax_year, limit=limit, offset=offset
    )


@router.get("/{calculation_id}", response_model=QpdCalculationOut)
async def get_calculation(
    business_id: uuid.UUID,
    calculation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    record = await qpd_crud.get_calculation(db, business_id, calculation_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calculation not found")
    return record


@router.get("/{calculation_id}/payments", response_model=list[QpdPaymentOut])
async def list_calculation_payments(
    business_id: uuid.UUID,
    calculation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    record = await qpd_crud.get_calculation(db, business_id, calculation_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calculation not found")
    return await qpd_crud.list_payments(db, record)


@router.post("/{calculation_id}/payments", response_model=QpdPaymentOut, status_code=status.HTTP_201_CREATED)
async def add_calculation_payment(
    business_id: uuid.UUID,
    calculation_id: uuid.UUID,
    payload: QpdPaymentCreate,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    record = await qpd_crud.get_calculation(db, business_id, calculation_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calculation not found")
    try:
        payment, created = await qpd_crud.record_payment_with_status(
            db, record, payload, user_id=user.id, idempotency_key=idempotency_key
        )
        response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
        return payment
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/{calculation_id}/void", response_model=QpdCalculationOut)
async def void_calculation(
    business_id: uuid.UUID,
    calculation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    record = await qpd_crud.get_calculation(db, business_id, calculation_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calculation not found")
    try:
        return await qpd_crud.void_calculation(db, record)
    except CalculationVoidConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/{calculation_id}/confirm-payment", response_model=QpdCalculationOut)
async def confirm_actual_payment(
    business_id: uuid.UUID,
    calculation_id: uuid.UUID,
    payload: ConfirmActualPaymentRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    record = await qpd_crud.get_calculation(db, business_id, calculation_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calculation not found")
    try:
        return await qpd_crud.confirm_actual_payment(db, record, payload, user_id=user.id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.delete("/{calculation_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_calculation(
    business_id: uuid.UUID,
    calculation_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_owned_business_or_404(db, user, business_id)
    record = await qpd_crud.get_calculation(db, business_id, calculation_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calculation not found")
    try:
        await qpd_crud.delete_calculation(db, record)
    except CalculationDeleteConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc