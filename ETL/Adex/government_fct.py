"""Government advertiser groups and approved rates for Adex FCT analysis."""

import csv
from decimal import Decimal
import io
import re


GOVERNMENT_SCOPES = ("all", "mapped", "central", "state", "review")

# Advertiser labels from the Central Govt. tables on slides 127–131.
CENTRAL_ADVERTISERS = tuple(label.lower() for label in """
MINISTRY OF SKILL DEVP& ENTREPRENEURSHIP
NATIONAL BOOK TRUST
NATIONAL PENSION SYSTEM TRUST
DOORDARSHAN-PRASAR BHARTI
INDIAN AIR FORCE
DIREC OF INCOME TAX
MINISTRY OF PETROLEUM & NATURAL GAS
MINISTRY OF ROAD TRANSPORT & HIGHWAYS
GOVT OF INDIA
MINISTRY OF NEW & RENEW ENERGY
MINISTRY OF HOME AFFAIRS
MINISTRY OF FINANCE
MINISTRY OF RURAL DEVELOPMENT
PUNJAB NATIONAL BANK
INDIAN NAVY ORGANISATION
PENSION FUND REGULATORY & DEVP AUTHORITY
MINISTRY OF STAT&PROG IMPLEMEN
INDIA POST
MINISTRY OF TOURISM
NATIONAL HEALTH AGENCY
MINISTRY OF COMMUNICATIONS & INFO TECH
MINISTRY OF AGRICULTURE &FARMERS WELFARE
MINISTRY OF MICRO SMALL&MEDIM ENTERPRISE
MINISTRY OF FOOD PROCESS INDUSTRY
MINISTRY OF HOUSING AND URBAN AFFAIRS
MINISTRY OF DEFENCE
MINISTRY OF AYUSH
NEW INDIA ASSURANCE CO LTD
MINISTRY OF CULTURE
MINISTRY OF INFORMATION & BROADCAST
DEPT OF PHARMACEUTICALS
MINISTRY OF DRINKING WATER & SANITATION
MINISTRY OF YOUTH AFFAIRS & SPORTS
DEPT FOR PROMOTION OF INDUSTRY&INTERNAL
MINISTRY OF DEVELOPMENT OF NORTH EAST
NTPC(NATIONAL THERMAL POWER CORPORATION)
DEPT OF FINANCIAL SERVICES
MINISTRY OF OVERSEAS INDIAN AFFAIRS
MINISTRY OF SOCIAL JUSTICE & EMPOWERMENT
MINISTRY OF HEALTH & FAMILY WELFARE
DEPT OF FOOD&PUBLIC DISTR
CIDCO
""".strip().splitlines())

# Advertiser labels from slide 134, with the long-form Uttarakhand and J&K names.
STATE_ADVERTISERS = tuple(label.lower() for label in """
GOVT OF UTTAR PRADESH
GOVT OF PUNJAB
GOVT OF MADHYA PRADESH
GOVT OF UK
GOVT OF UTTARAKHAND
GOVT OF HARYANA
GOVT OF GUJARAT
GOVT OF DELHI
GOVT OF BIHAR
GOVT OF CHHATTISGARH
GOVT OF JHARKHAND
GOVT OF ARUNACHAL
GOVT OF RAJASTHAN
GOVT OF MAHARASHTRA
GOVT OF ASSAM
GOVT OF WEST BENGAL
GOVT OF J&K
GOVT OF JAMMU & KASHMIR
GOVT OF TELANGANA
""".strip().splitlines())

RATE_FIELDS = ("month", "channel", "government_scope", "rate_inr_per_10_seconds", "source_reference")
RATE_SCHEMA = """
    CREATE TABLE IF NOT EXISTS government_fct_rates (
        month TEXT NOT NULL, channel TEXT NOT NULL, government_scope TEXT NOT NULL,
        rate_paise INTEGER NOT NULL, source_reference TEXT NOT NULL,
        PRIMARY KEY (month, channel, government_scope)
    )
"""


def parse_rate_card(content, channels):
    try:
        reader = csv.DictReader(io.StringIO(content.decode("utf-8-sig")), strict=True)
        return validate_rate_rows(reader, channels)
    except (UnicodeDecodeError, csv.Error) as error:
        raise ValueError("Upload a valid UTF-8 rate-card CSV.") from error


def validate_rate_rows(reader, channels):
    if tuple(reader.fieldnames or ()) != RATE_FIELDS:
        raise ValueError("Use the FCT rate-card CSV template and keep its column headers.")
    channel_names = {name: name for name in channels}
    rows = {}
    for line, row in enumerate(reader, start=2):
        if None in row or any(value is None for value in row.values()):
            raise ValueError(f"FCT rate-card row {line} has the wrong number of columns.")
        month, channel, scope, rate, reference = (row[field].strip() for field in RATE_FIELDS)
        channel = channel_names.get(channel)
        scope = scope.lower()
        if (not re.fullmatch(r"[1-9][0-9]{3}-(?:0[1-9]|1[0-2])", month)
                or channel is None or scope not in {"central", "state"}
                or not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,2})?", rate) or not 1 <= len(reference) <= 200):
            raise ValueError(f"Check month, exact channel, Central/State scope, INR rate and source reference in row {line}.")
        key = (month, channel, scope)
        if key in rows:
            raise ValueError(f"FCT rate-card row {line} repeats a month, channel and scope.")
        rows[key] = (int(Decimal(rate) * 100), reference)
    if not rows:
        raise ValueError("The FCT rate card has no rate rows.")
    return [(*key, *value) for key, value in rows.items()]
