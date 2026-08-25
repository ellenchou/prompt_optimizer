"""Private content-addressed persistence for Prompt Optimization artifacts."""

from __future__ import annotations

import errno
import hashlib
import os
import secrets
import stat
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

from .store_errors import KernelError

ARTIFACT_REF_PREFIX = "artifact:sha256:"
SHA256_LENGTH = 64
_DIRECTORY_FLAGS = (
    os.O_RDONLY
    | getattr(os, "O_CLOEXEC", 0)
    | getattr(os, "O_DIRECTORY", 0)
    | getattr(os, "O_NOFOLLOW", 0)
)
_FILE_READ_FLAGS = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
_FILE_CREATE_FLAGS = (
    os.O_CREAT
    | os.O_EXCL
    | os.O_WRONLY
    | getattr(os, "O_CLOEXEC", 0)
    | getattr(os, "O_NOFOLLOW", 0)
)
_SUPPORTS_DIRECTORY_FDS = (
    os.name == "posix"
    and os.open in os.supports_dir_fd
    and os.mkdir in os.supports_dir_fd
    and os.unlink in os.supports_dir_fd
    and os.link in os.supports_dir_fd
)
_FILE_ATTRIBUTE_REPARSE_POINT = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


@dataclass(frozen=True)
class ArtifactRecord:
    """Verified metadata for one immutable content-addressed artifact."""

    ref: str
    sha256: str
    kind: str
    media_type: str
    byte_size: int


class ArtifactStore:
    """Stores immutable artifacts below one private, non-link root."""

    def __init__(self, root: str | Path):
        self.root = Path(os.path.abspath(os.fspath(root)))
        try:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
            metadata = self.root.lstat()
        except OSError as error:
            raise KernelError(
                "ARTIFACT_STORE_UNAVAILABLE", "artifact root could not be prepared"
            ) from error
        self._validate_private_directory(metadata, "artifact root")
        self._root_identity = (metadata.st_dev, metadata.st_ino)

    @staticmethod
    def ref_for(content: bytes) -> str:
        """Return the canonical opaque reference for exact artifact bytes."""

        return f"{ARTIFACT_REF_PREFIX}{hashlib.sha256(content).hexdigest()}"

    @staticmethod
    def digest_from_ref(ref: str) -> str:
        """Extract and validate the lowercase SHA-256 digest in an artifact reference."""

        if not ref.startswith(ARTIFACT_REF_PREFIX):
            raise KernelError("INVALID_ARTIFACT_REF", "artifact reference must use the SHA-256 namespace")
        digest = ref[len(ARTIFACT_REF_PREFIX):]
        if len(digest) != SHA256_LENGTH or any(character not in "0123456789abcdef" for character in digest):
            raise KernelError("INVALID_ARTIFACT_REF", "artifact reference must contain a lowercase SHA-256")
        return digest

    def put_text(self, kind: str, content: str, *, max_bytes: int) -> ArtifactRecord:
        """Atomically persist bounded UTF-8 text and return verified metadata."""

        try:
            encoded = content.encode("utf-8")
        except UnicodeEncodeError as error:
            raise KernelError(
                "INVALID_CANDIDATE_PROMPT", "candidate prompt must contain valid Unicode text"
            ) from error
        if len(encoded) > max_bytes:
            raise KernelError(
                "CANDIDATE_PROMPT_TOO_LARGE",
                f"candidate prompt cannot exceed {max_bytes} UTF-8 bytes",
            )
        ref = self.ref_for(encoded)
        digest = self.digest_from_ref(ref)
        if _SUPPORTS_DIRECTORY_FDS:
            self._put_posix(digest, encoded)
        else:
            self._put_portable(digest, encoded)
        return ArtifactRecord(
            ref=ref,
            sha256=digest,
            kind=kind,
            media_type="text/plain; charset=utf-8",
            byte_size=len(encoded),
        )

    def read_text(self, ref: str, *, max_bytes: int) -> str:
        """Read and verify one bounded UTF-8 artifact by opaque reference."""

        digest = self.digest_from_ref(ref)
        data = self._read_digest(digest, max_bytes=max_bytes)
        try:
            return data.decode("utf-8")
        except UnicodeDecodeError as error:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact is not valid UTF-8 text") from error

    def verify(self, ref: str, *, byte_size: int, max_bytes: int) -> None:
        """Verify that one referenced artifact exists with the expected size and digest."""

        digest = self.digest_from_ref(ref)
        data = self._read_digest(digest, max_bytes=max_bytes)
        if len(data) != byte_size:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact byte size does not match its metadata")

    def _path(self, digest: str) -> Path:
        return self.root / digest[:2] / digest

    @staticmethod
    def _validate_private_directory(metadata: os.stat_result, subject: str) -> None:
        if getattr(metadata, "st_file_attributes", 0) & _FILE_ATTRIBUTE_REPARSE_POINT:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", f"{subject} cannot be a reparse point")
        if not stat.S_ISDIR(metadata.st_mode):
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", f"{subject} is not a directory")
        if os.name == "posix":
            if hasattr(os, "geteuid") and metadata.st_uid != os.geteuid():
                raise KernelError("ARTIFACT_STORE_UNAVAILABLE", f"{subject} is not owned by this process user")
            if stat.S_IMODE(metadata.st_mode) & 0o077:
                raise KernelError("ARTIFACT_STORE_UNAVAILABLE", f"{subject} permissions are not private")

    @staticmethod
    def _validate_private_file(metadata: os.stat_result) -> None:
        if getattr(metadata, "st_file_attributes", 0) & _FILE_ATTRIBUTE_REPARSE_POINT:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object cannot be a reparse point")
        if not stat.S_ISREG(metadata.st_mode):
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object is not a regular file")
        if os.name == "posix":
            if hasattr(os, "geteuid") and metadata.st_uid != os.geteuid():
                raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object is not owned by this process user")
            if stat.S_IMODE(metadata.st_mode) & 0o077:
                raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object permissions are not private")

    @staticmethod
    def _read_descriptor(descriptor: int, digest: str, *, max_bytes: int) -> bytes:
        metadata = os.fstat(descriptor)
        ArtifactStore._validate_private_file(metadata)
        if metadata.st_size > max_bytes:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object exceeds its declared bound")
        chunks: list[bytes] = []
        remaining = max_bytes + 1
        while remaining > 0:
            chunk = os.read(descriptor, min(65_536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
        if len(data) > max_bytes:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object exceeds its declared bound")
        if hashlib.sha256(data).hexdigest() != digest:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact content does not match its reference")
        return data

    @contextmanager
    def _root_descriptor(self) -> Iterator[int]:
        try:
            descriptor = os.open(self.root, _DIRECTORY_FLAGS)
        except OSError as error:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact root could not be opened safely") from error
        try:
            metadata = os.fstat(descriptor)
            self._validate_private_directory(metadata, "artifact root")
            if (metadata.st_dev, metadata.st_ino) != self._root_identity:
                raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact root identity changed")
            yield descriptor
        finally:
            os.close(descriptor)

    @contextmanager
    def _shard_descriptor(self, digest: str, *, create: bool) -> Iterator[int]:
        with self._root_descriptor() as root_descriptor:
            shard = digest[:2]
            created = False
            if create:
                try:
                    os.mkdir(shard, mode=0o700, dir_fd=root_descriptor)
                    created = True
                except FileExistsError:
                    pass
                except OSError as error:
                    raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact shard could not be prepared") from error
                if created:
                    self._sync_directory(root_descriptor, "artifact root")
            try:
                descriptor = os.open(shard, _DIRECTORY_FLAGS, dir_fd=root_descriptor)
            except FileNotFoundError as error:
                raise KernelError("ARTIFACT_NOT_FOUND", "artifact object is missing") from error
            except OSError as error:
                raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact shard could not be opened safely") from error
            try:
                self._validate_private_directory(os.fstat(descriptor), "artifact shard")
                yield descriptor
            finally:
                os.close(descriptor)

    @staticmethod
    def _sync_directory(descriptor: int, subject: str) -> None:
        try:
            os.fsync(descriptor)
        except OSError as error:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", f"{subject} could not be synchronized") from error

    @staticmethod
    def _read_named_file(
        directory_descriptor: int,
        name: str,
        digest: str,
        *,
        max_bytes: int,
    ) -> bytes:
        try:
            descriptor = os.open(name, _FILE_READ_FLAGS, dir_fd=directory_descriptor)
        except FileNotFoundError as error:
            raise KernelError("ARTIFACT_NOT_FOUND", "artifact object is missing") from error
        except OSError as error:
            if error.errno == errno.ELOOP:
                raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object cannot be a symbolic link") from error
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact object could not be read") from error
        try:
            return ArtifactStore._read_descriptor(descriptor, digest, max_bytes=max_bytes)
        finally:
            os.close(descriptor)

    def _put_posix(self, digest: str, encoded: bytes) -> None:
        with self._shard_descriptor(digest, create=True) as shard_descriptor:
            try:
                self._read_named_file(shard_descriptor, digest, digest, max_bytes=len(encoded))
                return
            except KernelError as error:
                if error.code != "ARTIFACT_NOT_FOUND":
                    raise

            temporary = f".{digest}.{secrets.token_hex(16)}.tmp"
            descriptor: int | None = None
            try:
                descriptor = os.open(
                    temporary,
                    _FILE_CREATE_FLAGS,
                    0o600,
                    dir_fd=shard_descriptor,
                )
                with os.fdopen(descriptor, "wb", closefd=True) as sink:
                    descriptor = None
                    sink.write(encoded)
                    sink.flush()
                    os.fsync(sink.fileno())
                try:
                    os.link(
                        temporary,
                        digest,
                        src_dir_fd=shard_descriptor,
                        dst_dir_fd=shard_descriptor,
                        follow_symlinks=False,
                    )
                except FileExistsError:
                    self._read_named_file(
                        shard_descriptor, digest, digest, max_bytes=len(encoded)
                    )
                finally:
                    os.unlink(temporary, dir_fd=shard_descriptor)
                self._sync_directory(shard_descriptor, "artifact shard")
                data = self._read_named_file(
                    shard_descriptor, digest, digest, max_bytes=len(encoded)
                )
                if len(data) != len(encoded):
                    raise KernelError(
                        "ARTIFACT_INTEGRITY_ERROR",
                        "artifact byte size does not match its content",
                    )
            except KernelError:
                raise
            except OSError as error:
                raise KernelError(
                    "ARTIFACT_STORE_UNAVAILABLE",
                    "candidate artifact could not be persisted",
                ) from error
            finally:
                if descriptor is not None:
                    os.close(descriptor)
                try:
                    os.unlink(temporary, dir_fd=shard_descriptor)
                except FileNotFoundError:
                    pass
                except OSError:
                    # Temporary cleanup cannot change an already-linked immutable artifact.
                    pass

    def _read_digest(self, digest: str, *, max_bytes: int) -> bytes:
        if _SUPPORTS_DIRECTORY_FDS:
            with self._shard_descriptor(digest, create=False) as shard_descriptor:
                return self._read_named_file(
                    shard_descriptor, digest, digest, max_bytes=max_bytes
                )
        target = self._path(digest)
        self._validate_portable_root()
        try:
            shard_metadata = target.parent.lstat()
        except FileNotFoundError as error:
            raise KernelError("ARTIFACT_NOT_FOUND", "artifact object is missing") from error
        except OSError as error:
            raise KernelError(
                "ARTIFACT_STORE_UNAVAILABLE", "artifact shard could not be inspected"
            ) from error
        self._validate_private_directory(shard_metadata, "artifact shard")
        self._validate_portable_root()
        return self._read_verified_path(target, digest, max_bytes=max_bytes)

    def _put_portable(self, digest: str, encoded: bytes) -> None:
        target = self._path(digest)
        if self._prepare_portable_shard(target.parent):
            self._sync_portable_directory(self.root, "artifact root")
        if target.exists() or target.is_symlink():
            self._verify_file_path(target, digest, len(encoded))
            return
        temporary = target.parent / f".{digest}.{secrets.token_hex(16)}.tmp"
        descriptor: int | None = None
        try:
            descriptor = os.open(temporary, _FILE_CREATE_FLAGS, 0o600)
            with os.fdopen(descriptor, "wb", closefd=True) as sink:
                descriptor = None
                sink.write(encoded)
                sink.flush()
                os.fsync(sink.fileno())
                temporary_metadata = os.fstat(sink.fileno())
                self._validate_private_file(temporary_metadata)
                temporary_identity = (temporary_metadata.st_dev, temporary_metadata.st_ino)
            installed_metadata = temporary.lstat()
            self._validate_private_file(installed_metadata)
            if (installed_metadata.st_dev, installed_metadata.st_ino) != temporary_identity:
                raise KernelError(
                    "ARTIFACT_STORE_UNAVAILABLE",
                    "candidate artifact temporary file identity changed",
                )
            if target.exists() or target.is_symlink():
                self._verify_file_path(target, digest, len(encoded))
            else:
                os.replace(temporary, target)
                self._sync_portable_directory(target.parent, "artifact shard")
            self._verify_file_path(target, digest, len(encoded))
        except KernelError:
            raise
        except OSError as error:
            raise KernelError(
                "ARTIFACT_STORE_UNAVAILABLE",
                "candidate artifact could not be persisted",
            ) from error
        finally:
            if descriptor is not None:
                os.close(descriptor)
            try:
                temporary.unlink(missing_ok=True)
            except OSError:
                # Temporary cleanup cannot change an already-installed immutable artifact.
                pass

    def _prepare_portable_shard(self, path: Path) -> bool:
        self._validate_portable_root()
        created = False
        try:
            try:
                path.mkdir(parents=False, exist_ok=False, mode=0o700)
                created = True
            except FileExistsError:
                pass
            metadata = path.lstat()
        except OSError as error:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact shard could not be prepared") from error
        self._validate_private_directory(metadata, "artifact shard")
        self._validate_portable_root()
        return created

    def _validate_portable_root(self) -> None:
        try:
            metadata = self.root.lstat()
        except OSError as error:
            raise KernelError(
                "ARTIFACT_STORE_UNAVAILABLE", "artifact root could not be inspected"
            ) from error
        self._validate_private_directory(metadata, "artifact root")
        if (metadata.st_dev, metadata.st_ino) != self._root_identity:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact root identity changed")

    def _sync_portable_directory(self, path: Path, subject: str) -> None:
        if os.name != "posix":
            return
        try:
            descriptor = os.open(path, _DIRECTORY_FLAGS)
        except OSError as error:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", f"{subject} could not be opened safely") from error
        try:
            metadata = os.fstat(descriptor)
            self._validate_private_directory(metadata, subject)
            if path == self.root and (metadata.st_dev, metadata.st_ino) != self._root_identity:
                raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact root identity changed")
            self._sync_directory(descriptor, subject)
        finally:
            os.close(descriptor)

    @staticmethod
    def _read_verified_path(path: Path, digest: str, *, max_bytes: int) -> bytes:
        try:
            path_metadata = path.lstat()
        except FileNotFoundError as error:
            raise KernelError("ARTIFACT_NOT_FOUND", "artifact object is missing") from error
        except OSError as error:
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact object could not be inspected") from error
        ArtifactStore._validate_private_file(path_metadata)
        try:
            descriptor = os.open(path, _FILE_READ_FLAGS)
        except FileNotFoundError as error:
            raise KernelError("ARTIFACT_NOT_FOUND", "artifact object is missing") from error
        except OSError as error:
            if error.errno == errno.ELOOP:
                raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object cannot be a symbolic link") from error
            raise KernelError("ARTIFACT_STORE_UNAVAILABLE", "artifact object could not be read") from error
        try:
            descriptor_metadata = os.fstat(descriptor)
            ArtifactStore._validate_private_file(descriptor_metadata)
            if (descriptor_metadata.st_dev, descriptor_metadata.st_ino) != (
                path_metadata.st_dev,
                path_metadata.st_ino,
            ):
                raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact object identity changed")
            return ArtifactStore._read_descriptor(descriptor, digest, max_bytes=max_bytes)
        finally:
            os.close(descriptor)

    @classmethod
    def _verify_file_path(cls, path: Path, digest: str, byte_size: int) -> None:
        data = cls._read_verified_path(path, digest, max_bytes=byte_size)
        if len(data) != byte_size:
            raise KernelError("ARTIFACT_INTEGRITY_ERROR", "artifact byte size does not match its content")
