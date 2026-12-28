"""Opt-in, read-only RevenueLive account lookup for loopback development."""
from pathlib import Path
import sys


class Reader:
    def __init__(self, connection):
        self.connection = connection

    def execute(self, sql, args=()):
        if not sql.lstrip().upper().startswith("SELECT "):
            raise ValueError("Expected an account lookup.")
        cursor = self.connection.cursor()
        cursor.execute(sql.replace("?", "%s"), args)
        return cursor

    def close(self):
        self.connection.close()


def local_directory(root: Path):
    from dotenv import dotenv_values
    settings = dotenv_values(root.parent / "RevenueLive" / ".env", interpolate=False)
    if (settings.get("APP_ENV", "").lower() == "production"
            or settings.get("DB_HOST") not in ("127.0.0.1", "localhost")
            or not settings.get("DB_DATABASE")):
        raise RuntimeError("Shared login requires a local development database.")
    packages = root / "instance" / "preview" / "packages"
    if packages.is_dir():
        sys.path.append(str(packages))
    import pymysql

    def connect():
        db = pymysql.connect(host="127.0.0.1", port=int(settings.get("DB_PORT","3306")),
                             user=settings["DB_USERNAME"], password=settings["DB_PASSWORD"],
                             database=settings["DB_DATABASE"], cursorclass=pymysql.cursors.DictCursor,
                             charset="utf8mb4", connect_timeout=3, read_timeout=4, write_timeout=4,
                             init_command="START TRANSACTION READ ONLY")
        return Reader(db)

    return connect
