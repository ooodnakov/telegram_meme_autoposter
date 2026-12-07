"""Background job management API routes."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import JSONResponse

import telegram_auto_poster.web.app as web_app

router = APIRouter()


@router.get("/api/jobs")
async def api_jobs() -> JSONResponse:
    """Return administrative job states."""

    return JSONResponse({"items": await web_app.job_manager.list_jobs()})


@router.post("/api/jobs/{job_name}/run")
async def api_jobs_run(request: Request, job_name: str) -> JSONResponse:
    """Start a background administrative job."""

    try:
        job = await web_app.job_manager.run_job(job_name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Unknown job") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    await web_app._record_event(
        "job_run",
        origin="jobs",
        request=request,
        extra={"job_name": job_name},
    )
    return JSONResponse(job, status_code=status.HTTP_202_ACCEPTED)


@router.post("/api/jobs/{job_name}/pause")
async def api_jobs_pause(request: Request, job_name: str) -> JSONResponse:
    """Pause a running administrative job."""

    try:
        job = await web_app.job_manager.pause_job(job_name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Unknown job") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    await web_app._record_event(
        "job_pause",
        origin="jobs",
        request=request,
        extra={"job_name": job_name},
    )
    return JSONResponse(job)


@router.post("/api/jobs/{job_name}/resume")
async def api_jobs_resume(request: Request, job_name: str) -> JSONResponse:
    """Resume a paused administrative job."""

    try:
        job = await web_app.job_manager.resume_job(job_name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Unknown job") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    await web_app._record_event(
        "job_resume",
        origin="jobs",
        request=request,
        extra={"job_name": job_name},
    )
    return JSONResponse(job)
