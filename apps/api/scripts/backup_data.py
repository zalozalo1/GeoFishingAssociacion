from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import tarfile
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def snapshot_database(source_path: Path, destination_path: Path) -> None:
    if not source_path.is_file():
        raise SystemExit(f"Database does not exist: {source_path}")

    source_uri = f"file:{source_path.resolve().as_posix()}?mode=ro"
    source = sqlite3.connect(source_uri, uri=True)
    destination = sqlite3.connect(destination_path)
    try:
        source.backup(destination)
        result = destination.execute("PRAGMA quick_check").fetchone()
        if result is None or result[0] != "ok":
            raise SystemExit(f"SQLite snapshot failed quick_check: {result!r}")
    finally:
        destination.close()
        source.close()


def create_backup(database_path: Path, photos_path: Path, output_path: Path) -> Path:
    output_path.mkdir(parents=True, exist_ok=True)
    created_at = datetime.now(UTC)
    archive_name = f"geofishing-{created_at.strftime('%Y%m%dT%H%M%SZ')}.tar.gz"
    final_archive = output_path / archive_name
    partial_archive = output_path / f".{archive_name}.partial"

    if final_archive.exists() or partial_archive.exists():
        raise SystemExit(f"Backup target already exists: {final_archive}")

    with tempfile.TemporaryDirectory(prefix="geofishing-backup-") as temporary:
        temporary_path = Path(temporary)
        snapshot_path = temporary_path / "geofishing.db"
        manifest_path = temporary_path / "manifest.json"

        snapshot_database(database_path, snapshot_path)

        photo_files = sorted(path for path in photos_path.rglob("*") if path.is_file())
        manifest = {
            "format_version": 1,
            "created_at": created_at.isoformat(),
            "database_sha256": sha256_file(snapshot_path),
            "photo_count": len(photo_files),
            "photo_bytes": sum(path.stat().st_size for path in photo_files),
        }
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

        try:
            with tarfile.open(partial_archive, "w:gz") as archive:
                archive.add(snapshot_path, arcname="database/geofishing.db")
                archive.add(manifest_path, arcname="manifest.json")
                if photos_path.is_dir():
                    archive.add(photos_path, arcname="photos", recursive=True)
            partial_archive.replace(final_archive)
        finally:
            partial_archive.unlink(missing_ok=True)

    checksum = sha256_file(final_archive)
    final_archive.with_suffix(final_archive.suffix + ".sha256").write_text(
        f"{checksum}  {final_archive.name}\n", encoding="ascii"
    )
    return final_archive


def purge_expired_backups(output_path: Path, retention_days: int) -> list[Path]:
    """Remove only dated archives this script created, plus their matching checksum.

    Keeping unknown files untouched makes this safe for an operator's hand-written notes or
    separately managed exports in the same directory. The policy pages promise a 30-day upper
    bound; invoking the backup job therefore performs this retention pass before writing a new
    snapshot.
    """
    if retention_days < 1:
        raise ValueError("retention_days must be at least 1")
    cutoff = datetime.now(UTC) - timedelta(days=retention_days)
    removed: list[Path] = []
    for archive in output_path.glob("geofishing-*.tar.gz"):
        stamp = archive.name.removeprefix("geofishing-").removesuffix(".tar.gz")
        try:
            created_at = datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        except ValueError:
            continue
        if created_at >= cutoff:
            continue
        archive.unlink()
        archive.with_suffix(archive.suffix + ".sha256").unlink(missing_ok=True)
        removed.append(archive)
    return removed


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Create a SQLite-safe database and local-photo backup archive"
    )
    parser.add_argument("--database", type=Path, default=Path("/data/geofishing.db"))
    parser.add_argument("--photos", type=Path, default=Path("/data/photos"))
    parser.add_argument("--output", type=Path, default=Path("/backups"))
    parser.add_argument(
        "--retention-days", type=int, default=30,
        help="Delete dated GeoFishing archives older than this many days (default: 30)",
    )
    args = parser.parse_args()

    args.output.mkdir(parents=True, exist_ok=True)
    for expired in purge_expired_backups(args.output, args.retention_days):
        print(f"Removed expired {expired}")
    archive = create_backup(args.database, args.photos, args.output)
    print(f"Created {archive} and {archive}.sha256")


if __name__ == "__main__":
    main()
