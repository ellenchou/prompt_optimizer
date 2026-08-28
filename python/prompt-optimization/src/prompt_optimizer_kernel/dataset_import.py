"""Private Workspace dataset discovery and bounded JSONL normalization."""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

from .store_errors import KernelError

DATASET_SOURCE_HANDLE_PATTERN = re.compile(r"^dataset-source-[0-9a-f]{64}$")
DATASET_IMPORT_PREVIEW_PATTERN = re.compile(r"^dataset-preview-[0-9a-f]{64}$")
MAX_DATASET_SOURCE_BYTES = 64 * 1024 * 1024
MAX_DATASET_FILES = 200
MAX_DATASET_SCAN_DEPTH = 16
MAX_DATASET_SAMPLES = 20_000
MAX_DATASET_ISSUES = 32
MAX_SAMPLE_INPUT_BYTES = 8_192
MAX_SAMPLE_SEGMENTS = 128
_FILE_ATTRIBUTE_REPARSE_POINT = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
_FILE_READ_FLAGS = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)


@dataclass(frozen=True)
class DatasetFile:
    """One non-link JSONL file below a canonical Workspace root."""

    relative_path: str
    canonical_path: str
    size_bytes: int
    mtime_ns: int
    device: int
    inode: int
    stat_fingerprint: str


@dataclass(frozen=True)
class ParsedDataset:
    """One bounded JSONL source normalized without retaining its path publicly."""

    source_sha256: str
    byte_size: int
    line_count: int
    samples: tuple[dict[str, Any], ...]
    issues: tuple[dict[str, Any], ...]

    @property
    def valid(self) -> bool:
        return not self.issues and bool(self.samples)


def _fail(code: str, message: str, details: Mapping[str, Any] | None = None) -> None:
    raise KernelError(code, message, dict(details or {}))


def _has_reparse(metadata: os.stat_result) -> bool:
    return bool(getattr(metadata, "st_file_attributes", 0) & _FILE_ATTRIBUTE_REPARSE_POINT)


def _canonical_root(root: str) -> Path:
    requested = Path(root)
    try:
        requested_metadata = requested.lstat()
        if stat.S_ISLNK(requested_metadata.st_mode) or _has_reparse(requested_metadata):
            _fail("DATASET_SOURCE_LINK_FORBIDDEN", "Workspace dataset root must be a real directory")
        value = requested.resolve(strict=True)
        metadata = value.lstat()
    except OSError as error:
        raise KernelError("DATASET_SOURCE_NOT_FOUND", "Workspace dataset root is unavailable") from error
    if not stat.S_ISDIR(metadata.st_mode) or stat.S_ISLNK(metadata.st_mode) or _has_reparse(metadata):
        _fail("DATASET_SOURCE_LINK_FORBIDDEN", "Workspace dataset root must be a real directory")
    return value


def _relative_parts(relative_path: str) -> tuple[str, ...]:
    value = Path(relative_path)
    if value.is_absolute() or not value.parts or any(part in {"", ".", ".."} for part in value.parts):
        _fail("DATASET_SOURCE_OUTSIDE_WORKSPACE", "dataset source path must stay inside the Workspace")
    return tuple(value.parts)


def inspect_workspace_file(root: str, relative_path: str) -> DatasetFile:
    """Resolve one regular non-link file while rejecting link-shaped path components."""

    canonical_root = _canonical_root(root)
    parts = _relative_parts(relative_path)
    current = canonical_root
    for index, part in enumerate(parts):
        current = current / part
        try:
            metadata = current.lstat()
        except OSError as error:
            raise KernelError("DATASET_SOURCE_NOT_FOUND", "dataset source is unavailable") from error
        if stat.S_ISLNK(metadata.st_mode) or _has_reparse(metadata):
            _fail("DATASET_SOURCE_LINK_FORBIDDEN", "dataset source cannot traverse a link or reparse point")
        if index + 1 < len(parts):
            if not stat.S_ISDIR(metadata.st_mode):
                _fail("DATASET_SOURCE_NOT_FOUND", "dataset source parent is not a directory")
        elif not stat.S_ISREG(metadata.st_mode):
            _fail("DATASET_SOURCE_NOT_FOUND", "dataset source is not a regular file")
    try:
        canonical_path = current.resolve(strict=True)
        if os.path.commonpath((os.fspath(canonical_root), os.fspath(canonical_path))) != os.fspath(canonical_root):
            _fail("DATASET_SOURCE_OUTSIDE_WORKSPACE", "dataset source resolves outside the Workspace")
    except OSError as error:
        raise KernelError("DATASET_SOURCE_NOT_FOUND", "dataset source is unavailable") from error
    if metadata.st_size > MAX_DATASET_SOURCE_BYTES:
        _fail(
            "DATASET_SOURCE_TOO_LARGE",
            f"dataset source cannot exceed {MAX_DATASET_SOURCE_BYTES} bytes",
        )
    fingerprint = hashlib.sha256(
        f"{metadata.st_dev}:{metadata.st_ino}:{metadata.st_size}:{metadata.st_mtime_ns}".encode("ascii")
    ).hexdigest()
    return DatasetFile(
        relative_path=Path(*parts).as_posix(),
        canonical_path=os.fspath(canonical_path),
        size_bytes=int(metadata.st_size),
        mtime_ns=int(metadata.st_mtime_ns),
        device=int(metadata.st_dev),
        inode=int(metadata.st_ino),
        stat_fingerprint=fingerprint,
    )


def list_workspace_datasets(root: str, query: str, *, max_results: int = MAX_DATASET_FILES) -> tuple[DatasetFile, ...]:
    """List a bounded, name-sorted set of non-link JSONL files below a Workspace."""

    canonical_root = _canonical_root(root)
    normalized_query = query.casefold().strip()
    found: list[DatasetFile] = []
    stack: list[tuple[Path, int]] = [(canonical_root, 0)]
    while stack:
        directory, depth = stack.pop()
        if depth > MAX_DATASET_SCAN_DEPTH:
            continue
        try:
            entries = sorted(os.scandir(directory), key=lambda entry: entry.name.casefold(), reverse=True)
        except OSError:
            continue
        for entry in entries:
            try:
                if entry.is_symlink():
                    continue
                metadata = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if _has_reparse(metadata):
                continue
            path = Path(entry.path)
            if stat.S_ISDIR(metadata.st_mode):
                stack.append((path, depth + 1))
                continue
            if not stat.S_ISREG(metadata.st_mode) or path.suffix.casefold() != ".jsonl":
                continue
            relative = path.relative_to(canonical_root).as_posix()
            if normalized_query and normalized_query not in relative.casefold():
                continue
            try:
                found.append(inspect_workspace_file(os.fspath(canonical_root), relative))
            except KernelError:
                continue
            if len(found) >= max_results:
                return tuple(sorted(found, key=lambda item: item.relative_path.casefold()))
    return tuple(sorted(found, key=lambda item: item.relative_path.casefold()))


def read_workspace_dataset(source: DatasetFile) -> bytes:
    """Read one source through a no-follow descriptor and verify its registered identity."""

    try:
        descriptor = os.open(source.canonical_path, _FILE_READ_FLAGS)
    except OSError as error:
        raise KernelError("DATASET_SOURCE_NOT_FOUND", "dataset source cannot be opened") from error
    try:
        metadata = os.fstat(descriptor)
        if (
            not stat.S_ISREG(metadata.st_mode)
            or _has_reparse(metadata)
            or int(metadata.st_dev) != source.device
            or int(metadata.st_ino) != source.inode
            or int(metadata.st_size) != source.size_bytes
            or int(metadata.st_mtime_ns) != source.mtime_ns
        ):
            _fail("DATASET_SOURCE_CHANGED", "dataset source changed after it was selected")
        remaining = MAX_DATASET_SOURCE_BYTES + 1
        chunks: list[bytes] = []
        while remaining > 0:
            chunk = os.read(descriptor, min(65_536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
    finally:
        os.close(descriptor)
    if len(data) > MAX_DATASET_SOURCE_BYTES:
        _fail("DATASET_SOURCE_TOO_LARGE", f"dataset source cannot exceed {MAX_DATASET_SOURCE_BYTES} bytes")
    return data


def _issue(line: int, code: str) -> dict[str, Any]:
    return {"line": line, "code": code}


def _segments(value: object) -> list[str] | None:
    if isinstance(value, str):
        parts: list[str] = []
        current: list[str] = []
        index = 0
        while index < len(value):
            character = value[index]
            if character != "/":
                current.append(character)
                index += 1
                continue
            if index + 1 < len(value) and value[index + 1] == "/":
                current.append("/")
                index += 2
                continue
            if not current:
                return None
            parts.append("".join(current))
            current = []
            index += 1
        if not current:
            return None
        parts.append("".join(current))
    elif isinstance(value, list):
        parts = value
    else:
        return None
    if not parts or len(parts) > MAX_SAMPLE_SEGMENTS or any(not isinstance(part, str) or not part for part in parts):
        return None
    return list(parts)


def _sample_id(record: Mapping[str, Any], text: str, segments: Sequence[str]) -> str:
    external = record.get("sample_id", record.get("id"))
    payload = {
        "schema_version": 1,
        "external_id": external if isinstance(external, str) and external else None,
        "text": text,
        "gold_seg": list(segments),
    }
    digest = hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return f"sample-{digest}"


def _cluster_id(record: Mapping[str, Any], text: str) -> str | None:
    explicit = record.get("cluster_id")
    if isinstance(explicit, str) and re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,127}", explicit):
        return explicit
    target_rules = record.get("target_rules")
    if isinstance(target_rules, list) and target_rules and isinstance(target_rules[0], str):
        suffix = re.sub(r"[^a-z0-9]+", "-", target_rules[0].casefold()).strip("-")[:96]
        if suffix:
            return f"cluster-{suffix}"
    if " " in text:
        return "cluster-space-preservation"
    if "/" in text:
        return "cluster-literal-slash"
    if re.search(r"[A-Za-z]", text) and re.search(r"[0-9]", text):
        return "cluster-alphanumeric-model"
    if re.search(r"[0-9]", text):
        return "cluster-number-unit"
    if re.search(r"[()（）\[\]【】{}《》%％—_+,.，。:：;；!?！？\\-]", text):
        return "cluster-punctuation"
    if len(text) == 4 and all("\u4e00" <= character <= "\u9fff" for character in text):
        return "cluster-four-character"
    return "cluster-general"


def parse_dataset_jsonl(data: bytes) -> ParsedDataset:
    """Parse bounded JSONL into stable segmentation samples and redacted issues."""

    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise KernelError("DATASET_ENCODING_INVALID", "dataset source must be UTF-8 JSONL") from error
    samples: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    sample_ids: set[str] = set()
    input_hashes: set[str] = set()
    line_count = 0
    for line_number, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        line_count += 1
        if len(samples) >= MAX_DATASET_SAMPLES:
            issues.append(_issue(line_number, "sample_limit_exceeded"))
            break
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "invalid_json"))
            continue
        if not isinstance(record, dict):
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "record_not_object"))
            continue
        input_text = record.get("text")
        segments = _segments(record.get("gold_seg"))
        if not isinstance(input_text, str) or not input_text:
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "invalid_text"))
            continue
        try:
            input_bytes = input_text.encode("utf-8")
        except UnicodeEncodeError:
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "invalid_text_encoding"))
            continue
        if len(input_bytes) > MAX_SAMPLE_INPUT_BYTES:
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "text_too_large"))
            continue
        if segments is None or "".join(segments) != input_text:
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "invalid_gold_seg"))
            continue
        sample_id = _sample_id(record, input_text, segments)
        input_hash = hashlib.sha256(input_bytes).hexdigest()
        if sample_id in sample_ids or input_hash in input_hashes:
            if len(issues) < MAX_DATASET_ISSUES:
                issues.append(_issue(line_number, "duplicate_sample"))
            continue
        sample_ids.add(sample_id)
        input_hashes.add(input_hash)
        samples.append({
            "sample_id": sample_id,
            "input": input_text,
            "input_sha256": input_hash,
            "expected_segments": segments,
            "cluster_id": _cluster_id(record, input_text),
        })
    if line_count == 0:
        issues.append(_issue(0, "empty_dataset"))
    return ParsedDataset(
        source_sha256=hashlib.sha256(data).hexdigest(),
        byte_size=len(data),
        line_count=line_count,
        samples=tuple(samples),
        issues=tuple(issues[:MAX_DATASET_ISSUES]),
    )


def overlap_summary(datasets: Mapping[str, ParsedDataset]) -> tuple[dict[str, Any], ...]:
    """Return split-pair overlap counts and a hash of overlapping inputs."""

    summaries: list[dict[str, Any]] = []
    items = list(datasets.items())
    for index, (left_name, left) in enumerate(items):
        left_hashes = {str(sample["input_sha256"]) for sample in left.samples}
        for right_name, right in items[index + 1:]:
            overlap = sorted(left_hashes & {str(sample["input_sha256"]) for sample in right.samples})
            if not overlap:
                continue
            summaries.append({
                "left_split": left_name,
                "right_split": right_name,
                "count": len(overlap),
                "input_set_sha256": hashlib.sha256("\n".join(overlap).encode("ascii")).hexdigest(),
            })
    return tuple(summaries)


def source_fingerprint(datasets: Mapping[str, ParsedDataset]) -> str:
    """Hash exact split source identities for preview/commit fencing."""

    return hashlib.sha256(
        json.dumps(
            {name: dataset.source_sha256 for name, dataset in sorted(datasets.items())},
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
