"""
NoovaStack VAPT Platform - Finding Routes
"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from database.models import Finding, FindingComment, AuditLog, MitigationPlan, PatchRecord, Project, Scan
from auth import get_finding_or_404, get_project_or_404, get_scan_or_404, project_access_clause, require_analyst, require_manager, require_user, User
from api.schemas import FindingCommentCreate, FindingCommentResponse, FindingResponse, FindingStatusUpdate

router = APIRouter()

RETEST_OUTCOMES = {"fixed", "partially_fixed", "not_fixed", "cannot_verify"}
REVIEWABLE = {"open", "flagged", "candidate", "confirmed", "verified"}
FINDING_TRANSITIONS = {
    "confirmed": REVIEWABLE,
    "rejected": REVIEWABLE,
    "false_positive": REVIEWABLE,
    "patch_planned": {"confirmed", "partially_fixed", "not_fixed"},
    "remediation_in_progress": {"confirmed", "patch_planned", "partially_fixed", "not_fixed"},
    "ready_for_retest": {"confirmed", "patch_planned", "remediation_in_progress", "partially_fixed", "not_fixed", "cannot_verify"},
    "retesting": {"ready_for_retest"},
    "risk_accepted": {"confirmed", "partially_fixed", "not_fixed", "cannot_verify"},
    **{outcome: {"retesting"} for outcome in RETEST_OUTCOMES},
}


async def _transition_finding(db, finding_id, user, target, action):
    review = target not in {"patch_planned", "remediation_in_progress", "ready_for_retest", "retesting"}
    await (require_manager if review else require_analyst)(user)
    accessible = await get_finding_or_404(db, finding_id, user)
    finding = (await db.execute(
        select(Finding).where(Finding.id == accessible.id).with_for_update().execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if finding is None:
        raise HTTPException(status_code=404, detail="Finding not found")
    if review:
        scan_requester = await db.scalar(select(Scan.requested_by).where(Scan.id == finding.scan_id))
        patch_implementer = await db.scalar(select(PatchRecord.id).where(
            PatchRecord.finding_id == finding.id,
            (PatchRecord.requested_by == user.id) | (PatchRecord.owner_id == user.id),
        ).limit(1))
        mitigation_implementer = await db.scalar(select(MitigationPlan.id).where(
            MitigationPlan.finding_id == finding.id, MitigationPlan.owner_id == user.id,
        ).limit(1))
        recorded_implementation = await db.scalar(select(AuditLog.id).where(
            AuditLog.scan_id == finding.scan_id, AuditLog.actor_id == user.id,
            AuditLog.event_type == "finding",
            AuditLog.details["finding_id"].as_string() == str(finding.id),
            AuditLog.details["new_status"].as_string().in_(["patch_planned", "remediation_in_progress", "ready_for_retest"]),
        ).limit(1))
        if any((
            scan_requester == user.id, patch_implementer is not None,
            mitigation_implementer is not None, recorded_implementation is not None,
        )):
            raise HTTPException(status_code=403, detail="An independent reviewer is required")
    if finding.status not in FINDING_TRANSITIONS[target]:
        raise HTTPException(status_code=409, detail=f"Cannot move finding from {finding.status} to {target}")
    previous = finding.status
    finding.status = target
    if target in {"confirmed", "fixed"}:
        finding.integrity_status = "verified"
    elif target in {"rejected", "false_positive"}:
        finding.integrity_status = "rejected"
    await _add_finding_audit(db, finding, user, action, previous)
    await db.commit()
    await db.refresh(finding)
    return finding


async def _add_finding_audit(
    db: AsyncSession,
    finding: Finding,
    current_user: User,
    action: str,
    previous_status: str,
) -> None:
    scan_context = (await db.execute(
        select(Scan.project_id, Scan.name).where(Scan.id == finding.scan_id)
    )).one_or_none()
    db.add(AuditLog(
        project_id=scan_context.project_id if scan_context else None,
        scan_id=finding.scan_id,
        actor_id=current_user.id,
        event_type="finding",
        action=action,
        details={
            "finding_id": str(finding.id),
            "title": finding.title,
            "severity": finding.severity,
            "cvss_score": finding.cvss_score,
            "previous_status": previous_status,
            "new_status": finding.status,
            "scan_name": scan_context.name if scan_context else None,
            "actor_email": current_user.email,
        },
    ))


@router.get("", response_model=list[FindingResponse])
async def list_findings(
    project_id: str | None = None,
    scan_id: str | None = None,
    severity: str | None = None,
    status_filter: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    if project_id:
        await get_project_or_404(db, project_id, current_user)
    if scan_id:
        await get_scan_or_404(db, scan_id, current_user)
    query = select(Finding).join(Scan, Scan.id == Finding.scan_id).join(Project, Project.id == Scan.project_id).where(project_access_clause(current_user))
    if project_id:
        query = query.where(Scan.project_id == project_id)
    if scan_id:
        query = query.where(Finding.scan_id == scan_id)
    if severity:
        query = query.where(Finding.severity == severity)
    if status_filter:
        query = query.where(Finding.status == status_filter)
    result = await db.execute(
        query.order_by(Finding.severity.desc(), Finding.created_at.desc()).limit(200)
    )
    return result.scalars().all()


@router.get("/{finding_id}", response_model=FindingResponse)
async def get_finding(
    finding_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    return await get_finding_or_404(db, finding_id, current_user)


@router.post("/{finding_id}/verify", response_model=FindingResponse)
async def verify_finding(
    finding_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    return await _transition_finding(db, finding_id, current_user, "confirmed", "finding_verified")


@router.post("/{finding_id}/status", response_model=FindingResponse)
async def update_finding_status(
    finding_id: str,
    data: FindingStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    return await _transition_finding(db, finding_id, current_user, data.status, "finding_status_updated")


@router.post("/{finding_id}/reject", response_model=FindingResponse)
async def reject_finding(
    finding_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    return await _transition_finding(db, finding_id, current_user, "rejected", "finding_rejected")


@router.post("/{finding_id}/mark-false-positive", response_model=FindingResponse)
async def mark_false_positive(
    finding_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    return await _transition_finding(db, finding_id, current_user, "false_positive", "finding_marked_false_positive")


@router.get("/{finding_id}/comments", response_model=list[FindingCommentResponse])
async def list_comments(
    finding_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    await get_finding_or_404(db, finding_id, current_user)
    result = await db.execute(
        select(FindingComment).where(FindingComment.finding_id == finding_id).order_by(FindingComment.created_at)
    )
    return result.scalars().all()


@router.post("/{finding_id}/comments", response_model=FindingCommentResponse, status_code=201)
async def add_comment(
    finding_id: str,
    data: FindingCommentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    await get_finding_or_404(db, finding_id, current_user)
    comment = FindingComment(
        finding_id=finding_id,
        author_id=current_user.id,
        author_name=current_user.full_name or current_user.username,
        body=data.body,
        comment_type=data.comment_type,
    )
    db.add(comment)
    await db.commit()
    await db.refresh(comment)
    return comment


@router.delete("/{finding_id}/comments/{comment_id}", status_code=204)
async def delete_comment(
    finding_id: str,
    comment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    result = await db.execute(
        select(FindingComment).where(
            FindingComment.id == comment_id,
            FindingComment.finding_id == finding_id,
        )
    )
    comment = result.scalar_one_or_none()
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    if str(comment.author_id) != str(current_user.id) and current_user.role not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="Cannot delete another user's comment")
    await db.delete(comment)
    await db.commit()
