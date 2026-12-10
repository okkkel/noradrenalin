"""Swipe upload pipeline integration.

Uses the Swipe backend upload API to upload videos through the normal
processing pipeline (HLS transcoding, thumbnails, moderation).
"""

import logging
import mimetypes
import os

import httpx

logger = logging.getLogger(__name__)

PART_SIZE = 8 * 1024 * 1024  # 8 MiB


class SwipeUploader:
    def __init__(self, backend_url: str, access_token: str):
        self.backend_url = backend_url.rstrip("/")
        self.access_token = access_token
        self.client = httpx.Client(
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=120.0,
        )

    @staticmethod
    def _error_detail(response: httpx.Response) -> str:
        try:
            return f"{response.status_code} {response.text[:300]}"
        except Exception:
            return str(response.status_code)

    def initiate_upload(
        self,
        filename: str,
        file_size: int,
        content_type: str = "video/mp4",
    ) -> dict | None:
        """Creates a multipart upload session."""
        try:
            response = self.client.post(
                f"{self.backend_url}/api/videos/upload/initiate",
                json={
                    "filename": filename,
                    "content_type": content_type,
                    "file_size": file_size,
                },
            )
            response.raise_for_status()
            return response.json()
        except httpx.HTTPError as error:
            response = getattr(error, "response", None)
            detail = self._error_detail(response) if response is not None else str(error)
            logger.error("Failed to initiate upload: %s", detail)
            return None
        except Exception as error:
            logger.error("Failed to initiate upload: %s", error)
            return None

    def upload_part_local(self, session_id: str, part_number: int, data: bytes) -> str | None:
        """Uploads one part via the local backend endpoint. Returns its ETag."""
        try:
            response = self.client.put(
                f"{self.backend_url}/api/videos/upload/local/{session_id}/{part_number}",
                content=data,
                headers={"Content-Type": "application/octet-stream"},
            )
            response.raise_for_status()
            return response.headers.get("ETag", "")
        except httpx.HTTPError as error:
            response = getattr(error, "response", None)
            detail = self._error_detail(response) if response is not None else str(error)
            logger.error("Failed to upload part %s: %s", part_number, detail)
            return None
        except Exception as error:
            logger.error("Failed to upload part %s: %s", part_number, error)
            return None

    def complete_upload(
        self,
        session_id: str,
        parts: list[dict],
        *,
        title: str,
        description: str = "",
        hashtags: list[str] | None = None,
        visibility: str = "public",
        allow_comments: bool = True,
        category: str | None = None,
        tags: str | None = None,
        language: str | None = None,
    ) -> dict | None:
        """Completes the session and creates the video record."""
        payload = {
            "session_id": session_id,
            "parts": parts,
            "title": title,
            "description": description or None,
            "hashtags": hashtags or [],
            "visibility": visibility,
            "allow_comments": allow_comments,
            "category": category,
            "tags": tags or None,
            "language": language,
        }
        try:
            response = self.client.post(
                f"{self.backend_url}/api/videos/upload/complete",
                json=payload,
            )
            response.raise_for_status()
            return response.json()
        except httpx.HTTPError as error:
            response = getattr(error, "response", None)
            detail = self._error_detail(response) if response is not None else str(error)
            logger.error("Failed to complete upload: %s", detail)
            return None
        except Exception as error:
            logger.error("Failed to complete upload: %s", error)
            return None

    def abort_upload(self, session_id: str) -> None:
        """Best-effort teardown of a multipart session."""
        try:
            self.client.post(
                f"{self.backend_url}/api/videos/upload/abort",
                json={"session_id": session_id},
            )
        except Exception as error:
            logger.error("Failed to abort upload: %s", error)

    def upload_video(
        self,
        file_path: str,
        title: str,
        description: str = "",
        *,
        visibility: str = "public",
        category: str | None = "general",
        tags: str | None = None,
        hashtags: list[str] | None = None,
        language: str | None = None,
    ) -> str | None:
        """Full upload pipeline: initiate → upload parts → complete. Returns video ID."""
        file_size = os.path.getsize(file_path)
        filename = os.path.basename(file_path)
        content_type = mimetypes.guess_type(filename)[0] or "video/mp4"

        session = self.initiate_upload(filename, file_size, content_type)
        if not session:
            return None

        session_id = session.get("session_id") or session.get("id")
        local_mode = bool(session.get("local_mode", True))
        parts_info = session.get("parts", [])
        expected_parts = int(session.get("part_count") or 0)

        if not session_id:
            logger.error("No session_id in initiate response")
            return None
        if expected_parts and len(parts_info) != expected_parts:
            logger.warning(
                "Initiate returned %d presigned parts but part_count is %d",
                len(parts_info),
                expected_parts,
            )

        uploaded_parts: list[dict] = []
        with open(file_path, "rb") as file_handle:
            part_number = 1
            while True:
                chunk = file_handle.read(PART_SIZE)
                if not chunk:
                    break

                if local_mode:
                    etag = self.upload_part_local(session_id, part_number, chunk)
                    if etag is None:
                        self.abort_upload(session_id)
                        return None
                    uploaded_parts.append({"part_number": part_number, "etag": etag})
                else:
                    part_url = next(
                        (
                            part.get("url") or part.get("upload_url")
                            for part in parts_info
                            if part.get("part_number") == part_number
                        ),
                        None,
                    )
                    if not part_url:
                        logger.error("No presigned URL for part %s", part_number)
                        self.abort_upload(session_id)
                        return None
                    try:
                        response = httpx.put(part_url, content=chunk, timeout=120.0)
                        response.raise_for_status()
                    except Exception as error:
                        logger.error("Failed to upload part %s to storage: %s", part_number, error)
                        self.abort_upload(session_id)
                        return None
                    uploaded_parts.append(
                        {
                            "part_number": part_number,
                            "etag": response.headers.get("ETag", ""),
                        }
                    )

                part_number += 1

        if expected_parts and len(uploaded_parts) != expected_parts:
            logger.error(
                "Uploaded %d parts but the session expects %d",
                len(uploaded_parts),
                expected_parts,
            )
            self.abort_upload(session_id)
            return None

        result = self.complete_upload(
            session_id,
            uploaded_parts,
            title=title,
            description=description,
            hashtags=hashtags,
            visibility=visibility,
            category=category,
            tags=tags,
            language=language,
        )
        if not result:
            self.abort_upload(session_id)
            return None

        video_id = result.get("id") or result.get("video_id")
        logger.info("Upload complete: video_id=%s", video_id)
        return video_id

    def close(self) -> None:
        self.client.close()
