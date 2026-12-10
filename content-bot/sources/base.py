"""Shared source types.

Every source adapter (stock APIs and platform imports) produces the same
`VideoMetadata`, so the importer and uploader stay source-agnostic.
"""

from dataclasses import dataclass, field


@dataclass
class VideoMetadata:
    source: str
    source_id: str
    title: str
    description: str
    tags: list[str] = field(default_factory=list)
    creator_id: str = ""
    creator_name: str = ""
    creator_url: str = ""
    download_url: str = ""
    thumbnail_url: str = ""
    duration: int = 0
    width: int = 0
    height: int = 0
