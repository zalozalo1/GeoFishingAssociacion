from fastapi import APIRouter, HTTPException, Query, status

from geofishing_api.dependencies import CurrentAdmin, ServicesDep
from geofishing_api.emails import approval_email, rejection_email, send_best_effort
from geofishing_api.enums import UserStatus
from geofishing_api.routers.auth import user_response
from geofishing_api.schemas import AdminStats, UserListResponse, UserStatusResponse
from geofishing_api.time import isoformat, utc_now

router = APIRouter(prefix="/admin", tags=["Administration"])


@router.get("/stats", response_model=AdminStats)
async def stats(_: CurrentAdmin, services: ServicesDep) -> AdminStats:
    return AdminStats.model_validate(await services.users.stats())


@router.get("/users", response_model=UserListResponse)
async def users(
    _: CurrentAdmin,
    services: ServicesDep,
    user_status: UserStatus | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> UserListResponse:
    rows, total = await services.users.list(user_status, search, limit, offset)
    return UserListResponse(
        items=[user_response(row) for row in rows], total=total, limit=limit, offset=offset
    )


async def transition(
    target_id: str,
    expected: UserStatus,
    desired: UserStatus,
    admin: dict,
    services,
) -> UserStatusResponse:
    target = await services.users.get(target_id)
    if not target:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if target["id"] == admin["id"] and desired == UserStatus.SUSPENDED:
        raise HTTPException(status.HTTP_409_CONFLICT, "Administrators cannot suspend themselves")
    previous = UserStatus(target["status"])
    if previous != expected:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Invalid status transition: expected {expected.value}, found {previous.value}",
        )
    changed = await services.users.transition_status(
        target_id, expected, desired, isoformat(utc_now())
    )
    if not changed:
        raise HTTPException(status.HTTP_409_CONFLICT, "User status changed concurrently; retry")
    if desired in {UserStatus.SUSPENDED, UserStatus.REJECTED}:
        await services.refresh_tokens.revoke_user(target_id, isoformat(utc_now()))
    return UserStatusResponse(user=user_response(changed), previous_status=previous)


@router.post("/users/{user_id}/approve", response_model=UserStatusResponse)
async def approve(user_id: str, admin: CurrentAdmin, services: ServicesDep) -> UserStatusResponse:
    result = await transition(user_id, UserStatus.PENDING, UserStatus.ACTIVE, admin, services)
    # The decision is already committed, so a mail outage must not turn a successful
    # approval into an error the administrator would retry against an active account.
    await send_best_effort(
        services.emails, approval_email(str(result.user.email), result.user.name)
    )
    return result


@router.post("/users/{user_id}/reject", response_model=UserStatusResponse)
async def reject(user_id: str, admin: CurrentAdmin, services: ServicesDep) -> UserStatusResponse:
    result = await transition(user_id, UserStatus.PENDING, UserStatus.REJECTED, admin, services)
    await send_best_effort(
        services.emails, rejection_email(str(result.user.email), result.user.name)
    )
    return result


@router.post("/users/{user_id}/suspend", response_model=UserStatusResponse)
async def suspend(user_id: str, admin: CurrentAdmin, services: ServicesDep) -> UserStatusResponse:
    return await transition(user_id, UserStatus.ACTIVE, UserStatus.SUSPENDED, admin, services)


@router.post("/users/{user_id}/reactivate", response_model=UserStatusResponse)
async def reactivate(user_id: str, admin: CurrentAdmin, services: ServicesDep) -> UserStatusResponse:
    return await transition(user_id, UserStatus.SUSPENDED, UserStatus.ACTIVE, admin, services)
