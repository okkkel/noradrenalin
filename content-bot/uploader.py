"""Swipe upload pipeline integration.

Uses the Swipe backend upload API to upload videos through the normal
processing pipeline (HLS transcoding, thumbnails, moderation).
"""

import logging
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

    def initiate_upload(self, filename: str, file_size: int, mime_type: str = "video/mp4",
                        visibility: str = "public", category: str = "general") -> dict | None:
        """Create an upload session."""
        try:
            resp = self.client.post(
                f"{self.backend_url}/api/videos/upload/initiate",
                json={
                    "filename": filename,
                    "file_size": file_size,
                    "mime_type": mime_type,
                    "visibility": visibility,
                    "category": category,
                },
            )
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Failed to initiate upload: {e}")
            return None

    def upload_part_local(self, session_id: str, part_number: int, data: bytes) -> str | None:
        """Upload a part via the local endpoint. Returns ETag."""
        try:
            resp = self.client.put(
                f"{self.backend_url}/api/videos/upload/local/{session_id}/{part_number}",
                content=data,
                headers={"Content-Type": "application/octet-stream"},
            )
            resp.raise_for_status()
            # ETag from response header or body
            etag = resp.headers.get("ETag", f"part-{part_number}")
            return etag
        except Exception as e:
            logger.error(f"Failed to upload part {part_number}: {e}")
            return None

    def complete_upload(self, session_id: str, parts: list[dict]) -> dict | None:
        """Complete the upload session."""
        try:
            resp = self.client.post(
                f"{self.backend_url}/api/videos/upload/complete",
                json={
                    "session_id": session_id,
                    "parts": parts,
                },
            )
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Failed to complete upload: {e}")
            return None

    def abort_upload(self, session_id: str):
        """Abort an upload session."""
        try:
            self.client.post(
                f"{self.backend_url}/api/videos/upload/abort",
                json={"session_id": session_id},
            )
        except Exception as e:
            logger.error(f"Failed to abort upload: {e}")

    def upload_video(self, file_path: str, title: str, description: str = "",
                     visibility: str = "public", category: str = "general") -> str | None:
        """Full upload pipeline: initiate → upload parts → complete. Returns video ID."""
        file_size = os.path.getsize(file_path)
        filename = os.path.basename(file_path)

        # Initiate
        session = self.initiate_upload(filename, file_size, "video/mp4", visibility, category)
        if not session:
            return None

        session_id = session.get("session_id") or session.get("id")
        local_mode = session.get("local_mode", True)
        parts_info = session.get("parts", [])

        if not session_id:
            logger.error("No session_id in initiate response")
            return None

        # Upload parts
        parts = []
        with open(file_path, "rb") as f:
            part_number = 1
            while True:
                chunk = f.read(PART_SIZE)
                if not chunk:
                    break
                if local_mode:
                    etag = self.upload_part_local(session_id, part_number, chunk)
                    if not etag:
                        self.abort_upload(session_id)
                        return None
                    parts.append({"part_number": part_number, "etag": etag})
                else:
                    # Remote: use presigned URL from parts_info
                    part_url = None
                    for p in parts_info:
                        if p.get("part_number") == part_number:
                            part_url = p.get("upload_url")
                            break
                    if not part_url:
                        logger.error(f"No presigned URL for part {part_number}")
                        self.abort_upload(session_id)
                        return None
                    try:
                        resp = httpx.put(part_url, content=chunk, timeout=120.0)
                        resp.raise_for_status()
                        etag = resp.headers.get("ETag", f"part-{part_number}")
                        parts.append({"part_number": part_number, "etag": etag})
                    except Exception as e:
                        logger.error(f"Failed to upload part {part_number} to S3: {e}")
                        self.abort_upload(session_id)
                        return None
                part_number += 1

        # Complete
        result = self.complete_upload(session_id, parts)
        if not result:
            return None

        video_id = result.get("video_id") or result.get("id")
        logger.info(f"Upload complete: video_id={video_id}")
        return video_id

    def close(self):
        self.client.close()