"""Start the isolated Adex development site on http://127.0.0.1:8850/Adex/admin."""
from datetime import date
from time import monotonic

from flask import g, request
from waitress import serve
from werkzeug.middleware.dispatcher import DispatcherMiddleware
from werkzeug.wrappers import Response

from admin_control import Control
import adex_mail
from preview_8850.app import ROOT, SECTIONS, auth, create_app
from workbook_admin import Uploads, register


def indian(value):
    digits = str(int(value))
    groups = [digits[-3:]]
    digits = digits[:-3]
    while digits:
        groups.append(digits[-2:])
        digits = digits[:-2]
    return ",".join(reversed(groups))


def preview_app(directory, seed=None, *, revenue_connect=None, mail_sender=None):
    uploads = Uploads(directory)
    app = create_app(directory, snapshot=uploads.snapshot, seed=seed)
    app.config.update(SESSION_COOKIE_NAME="adex_local_preview", SESSION_COOKIE_PATH="/Adex")
    app.jinja_env.filters.update(indian=indian, day=lambda v: date.fromisoformat(v).strftime("%d %b %Y"))
    control = Control(directory, directory/"accounts.sqlite3", app.secret_key, auth, SECTIONS, uploads, revenue_connect)
    app.extensions["adex_control"] = control
    control.catalog.mount(app)
    adex_mail.install(app, control, mail_sender)
    app.add_url_rule("/account", "account", control.account, methods=["GET","POST"])
    register(app, uploads, auth)

    # Reuse section navigation without changing accounts or the original dashboard.
    # Reloading the page picks up edits to the list of section IDs from app.SECTIONS.
    app.config["PREVIEW_SECTIONS"] = ROOT / "preview_sections.json"

    @app.after_request
    def record_response(response):
        if hasattr(g,"start"):
            code = response.status_code
            control.journal.log.info("%s %s %s %.0fms",request.method,request.endpoint,code,
                                     (monotonic()-g.start)*1000)
            if code in (403,413) or code>=500:
                actor = g.user["username"] if g.get("user") else "anonymous"
                control.journal.event(actor, "request", request.endpoint or "unknown",
                                      "denied" if code==403 else "failed", f"HTTP {code}")
        return response

    return app


def mounted(app):
    def fallback(environ, start_response):
        path = environ["PATH_INFO"]
        response = (Response(status=302, headers={"Location": "/Adex/admin"})
                    if path == "/" else Response("Not found", status=404))
        return response(environ, start_response)
    return DispatcherMiddleware(fallback, {"/Adex": app})


if __name__ == "__main__":
    import argparse
    from revenue_local import local_directory
    parser = argparse.ArgumentParser()
    parser.add_argument("--local-revenue", action="store_true")
    args = parser.parse_args()
    folder = ROOT / "instance"
    app = preview_app(folder / "preview", seed=folder / "accounts.sqlite3",
                      revenue_connect=local_directory(ROOT) if args.local_revenue else None,
                      mail_sender=adex_mail.configured_sender())
    serve(mounted(app), host="127.0.0.1", port=8850, threads=4,
          trusted_proxy="127.0.0.1", trusted_proxy_headers={"x-forwarded-for", "x-forwarded-proto"})
