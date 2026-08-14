import hashlib
import json
import sqlite3
import tarfile

from scripts.backup_data import create_backup


def test_backup_contains_consistent_database_photos_and_checksum(tmp_path):
    database = tmp_path / "source" / "geofishing.db"
    photos = tmp_path / "source" / "photos"
    output = tmp_path / "backups"
    database.parent.mkdir()
    photos.mkdir()

    with sqlite3.connect(database) as connection:
        connection.execute("CREATE TABLE sample(value TEXT NOT NULL)")
        connection.execute("INSERT INTO sample(value) VALUES ('kept')")
        connection.commit()
    (photos / "catch.jpg").write_bytes(b"photo-bytes")

    archive_path = create_backup(database, photos, output)

    with tarfile.open(archive_path, "r:gz") as archive:
        assert set(archive.getnames()) >= {
            "database/geofishing.db",
            "manifest.json",
            "photos/catch.jpg",
        }
        manifest_file = archive.extractfile("manifest.json")
        database_file = archive.extractfile("database/geofishing.db")
        assert manifest_file is not None
        assert database_file is not None
        manifest = json.loads(manifest_file.read())
        snapshot_bytes = database_file.read()

    restored_database = tmp_path / "restored.db"
    restored_database.write_bytes(snapshot_bytes)
    with sqlite3.connect(restored_database) as connection:
        assert connection.execute("SELECT value FROM sample").fetchone() == ("kept",)

    assert manifest["database_sha256"] == hashlib.sha256(snapshot_bytes).hexdigest()
    assert manifest["photo_count"] == 1
    assert manifest["photo_bytes"] == len(b"photo-bytes")

    checksum_path = archive_path.with_suffix(archive_path.suffix + ".sha256")
    assert checksum_path.read_text(encoding="ascii").split()[0] == hashlib.sha256(
        archive_path.read_bytes()
    ).hexdigest()
