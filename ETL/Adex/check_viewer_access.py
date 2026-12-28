"""Run section access checks against a disposable Adex account database."""
import secrets
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

import app


def check_access(directory):
    # No snapshot is required. An authorized data request reaches the 503 handler.
    dashboard = app.create_app(directory=directory, snapshot=directory / "missing.parquet")
    dashboard.testing = True
    db, _ = app.auth.initialize(directory)
    password = secrets.token_hex()
    admin_id = "manager@example.com"
    viewer_id = "reader@example.com"
    with closing(app.auth.connect(db)) as con, con:
        con.execute("INSERT INTO users VALUES (?, ?, 'admin')", (admin_id, app.generate_password_hash(password)))
        con.execute("INSERT INTO users VALUES (?, ?, 'viewer')", ("existing@example.com", app.generate_password_hash(password)))

    def csrf(client):
        with client.session_transaction() as session:
            return session["csrf"]

    def login(email):
        client = dashboard.test_client()
        client.get("/login")
        response = client.post("/login", data={"email": email, "password": password, "csrf": csrf(client)})
        assert response.status_code == 303
        return client

    admin = login(admin_id)
    assert login("existing@example.com").get("/api/report").status_code == 503

    def save(sections, operation="sections", email=viewer_id):
        payload = {"operation": operation, "email": email, "section": sections, "csrf": csrf(admin)}
        if operation == "add":
            payload["password"] = password
        assert admin.post("/admin", data=payload).status_code == 303

    save(["zones"], "add")
    user = login(viewer_id)
    assert user.get("/admin").status_code == 403
    assert user.post("/admin", data={"operation": "sections", "email": viewer_id,
                                    "section": "overview", "csrf": csrf(user)}).status_code == 403
    assert admin.post("/admin", data={"operation": "sections", "email": viewer_id}).status_code == 403
    for path in ("briefing", "briefing?_section=overview", "briefing?_section=zones&impact=1",
                 "report", "channel-clients", "zone-channels?years=1", "sales-growth/overlap",
                 "sales-analysis", "sales-opportunities", "advertisers", "yearly-overview"):
        assert user.get("/api/" + path).status_code == 403, path
    for path in ("briefing?_section=zones", "zone-channels"):
        assert user.get("/api/" + path).status_code == 503, path

    save([])
    save(["invalid"])
    save(["zones"], email=admin_id)
    assert user.get("/api/report").status_code == 403
    assert admin.get("/admin").status_code == 200
    save(["overview", "activity"])
    assert user.get("/api/revision").status_code == 401
    user = login(viewer_id)
    assert user.get("/api/briefing?_section=overview&impact=1").status_code == 503
    assert user.get("/api/sales-growth/overlap").status_code == 503
    assert user.get("/api/zone-channels").status_code == 403
    assert user.get("/api/report").status_code == 403
    save(["reports"])
    user = login(viewer_id)
    assert user.get("/api/report").status_code == 503
    assert user.get("/api/briefing?_section=overview").status_code == 403
    print("Viewer section access checks passed.")


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        check_access(Path(folder))
