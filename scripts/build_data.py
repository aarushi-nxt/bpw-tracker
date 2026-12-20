"""Build bpw-dashboard/data/bpw.json from bpw-dashboard/data/BPW_Master.xlsx.

Usage (from the repo root):
    python scripts/build_data.py
    python scripts/build_data.py --xlsx path/to/BPW_Master.xlsx --out path/to/bpw.json

Reads only the "BPW Awards", "Meetings" and "Vehicle Holders" tabs, and only the
columns listed below. Any other column (for example a contact column added
later) is never read.
"""
import argparse
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_XLSX = ROOT / "bpw-dashboard" / "data" / "BPW_Master.xlsx"
DEFAULT_OUT = ROOT / "bpw-dashboard" / "data" / "bpw.json"

# Workbook column -> key in bpw.json. Only these columns are read.
AWARD_COLS = {
    "Record ID": "id",
    "Award Year": "ay",
    "Using Agency": "ag",
    "Using Agency (w/ Subagency)": "sub",
    "Contract Name": "nm",
    "Link to Agenda": "au",
    "Award": "v",
    "State": "st",
    "Resident Business": "res",
    "Award Amount": "amt",
    "Award Start Date": "s",
    "Award End Date": "e",
    "MBE Participation": "mbe",
    "MBE Dollar Value": "mbeAmt",
    "VSBE Participation": "vsbe",
    "BPW Date": "d",
    "Description": "desc",
    "Net New / MOD": "nn",
    "Contract": "veh",
    "Procurement Method": "pm",
    "Comments": "cm",
    "Item #": "it",
    "Item Type": "ity",
    "Action Detail": "ad",
    "Total Contract / NTE": "tot",
    "Fund Source": "fund",
    "BPW Action": "act",
    "Discussed": "disc",
    "NXT Area": "ar",
    "Relevance": "rel",
    "Agenda Page": "ap",
    "Summary PDF": "su",
    "Summary Page": "sp",
    "Auto-check": "chk",
    "Fields Unverified": "fu",
    "Source": "src",
    "Count in Totals": "c",
    "Flags": "fl",
    "Vendor (Normalized)": "vn",
}
REQUIRED_AWARD = ["Record ID", "Using Agency", "Contract Name", "Award", "Award Amount",
                  "Award End Date", "BPW Date", "NXT Area", "Source", "Count in Totals"]
MEETING_COLS = ["Meeting Date", "Status", "Source", "Rows (all sources)", "Rows Logged",
                "Agenda Items in Summary (all)", "Agenda PDF", "Summary PDF"]
VEHICLE_COLS = ["Vehicle", "Vendor"]

DATE_KEYS = {"s", "e", "d"}
NUM_KEYS = {"amt", "mbe", "mbeAmt", "vsbe", "tot", "ap", "sp", "ay"}
TEXT_KEYS_TO_SCRUB = {"desc", "cm", "ad", "nm", "chk", "fu", "fl", "fund", "pm"}

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
PHONE = re.compile(r"(?<!\d)(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)")
HONORIFIC = re.compile(r"\b(Mr|Ms|Mrs|Dr)\.?\s+[A-Z][a-z]+")


def clean_text(v):
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return ""
    if isinstance(v, (pd.Timestamp, datetime)):
        return v.strftime("%Y-%m-%d")
    s = str(v).strip()
    if s.lower() in ("nan", "nat", "none"):
        return ""
    return s


def scrub(s, warnings, where):
    """Remove email addresses and phone numbers; warn about possible personal names."""
    if not s:
        return s
    if EMAIL.search(s) or PHONE.search(s):
        warnings.append(f"{where}: removed an email address or phone number")
        s = PHONE.sub("[removed]", EMAIL.sub("[removed]", s))
    if HONORIFIC.search(s):
        warnings.append(f"{where}: text may contain a person's name; please review")
    return s


def to_date(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        if math.isnan(v):
            return None
        # Excel serial number
        return (pd.Timestamp("1899-12-30") + pd.Timedelta(days=float(v))).normalize()
    try:
        t = pd.to_datetime(v, errors="coerce", format="mixed")
    except (ValueError, TypeError):
        return None
    return None if pd.isna(t) else t.normalize()


def to_num(v):
    if v is None:
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return None if math.isnan(v) else float(v)
    s = re.sub(r"[$,\s]", "", str(v))
    if s == "" or s.lower() in ("nan", "none"):
        return None
    if s.startswith("(") and s.endswith(")"):
        s = "-" + s[1:-1]
    try:
        return float(s)
    except ValueError:
        return None


def iso(t):
    return t.strftime("%Y-%m-%d") if t is not None else ""


def safe_url(u):
    u = clean_text(u)
    return u if re.match(r"^https?://", u, re.I) else ""


def read_sheet(path, name, wanted, required=()):
    df = pd.read_excel(path, sheet_name=name, engine="openpyxl", dtype=object)
    df.columns = [str(c).strip() for c in df.columns]
    missing = [c for c in required if c not in df.columns]
    if missing:
        sys.exit(f"Tab '{name}' is missing column(s): {', '.join(missing)}")
    keep = [c for c in wanted if c in df.columns]
    return df[keep]


def source_code(s):
    low = s.lower()
    if "bpw log" in low:
        return "log"
    if "consolidated" in low:
        return "cons"
    return s


def build(xlsx, out):
    warnings = []
    awards = read_sheet(xlsx, "BPW Awards", list(AWARD_COLS), REQUIRED_AWARD)
    meetings = read_sheet(xlsx, "Meetings", MEETING_COLS, ["Meeting Date"])
    holders = read_sheet(xlsx, "Vehicle Holders", VEHICLE_COLS, VEHICLE_COLS)

    rows = []
    seen_ids = set()
    for n, rec in enumerate(awards.to_dict("records"), start=2):
        if all(clean_text(v) == "" for v in rec.values()):
            continue  # blank line in the sheet
        r = {}
        for col, key in AWARD_COLS.items():
            if col not in rec:
                continue
            v = rec[col]
            if key in DATE_KEYS:
                t = to_date(v)
                if t is not None:
                    r[key] = iso(t)
            elif key in NUM_KEYS:
                x = to_num(v)
                if x is not None:
                    r[key] = round(x, 2)
            else:
                s = clean_text(v)
                if key in ("au", "su"):
                    s = safe_url(s)
                if key in TEXT_KEYS_TO_SCRUB:
                    s = scrub(s, warnings, f"BPW Awards row {n} ({col})")
                if s:
                    r[key] = s
        rid = r.get("id") or f"ROW-{n:05d}"
        r["id"] = rid
        if rid in seen_ids:
            warnings.append(f"Duplicate Record ID {rid} (sheet row {n})")
        seen_ids.add(rid)
        # Recompete watch date = Award End Date minus 18 months (computed here, not read).
        if r.get("e"):
            r["w"] = iso(pd.Timestamp(r["e"]) - pd.DateOffset(months=18))
        if r.get("d"):
            r["y"] = int(r["d"][:4])
        r["ar"] = [a.strip() for a in r.get("ar", "").split("/") if a.strip()]
        r["src"] = source_code(r.get("src", ""))
        r["c"] = 1 if r.get("c", "").strip().lower() == "yes" else 0
        if r["c"] and r.get("amt") is None:
            warnings.append(f"{rid}: counted in totals but has no Award Amount")
        if r.get("s") and r.get("e") and r["e"] < r["s"]:
            warnings.append(f"{rid}: Award End Date is before Award Start Date")
        rows.append(r)

    # Meetings: rows logged and High/Medium/Low are counted from BPW Awards,
    # so they stay right even when the sheet uses formulas.
    by_date = {}
    for r in rows:
        if r.get("d"):
            m = by_date.setdefault(r["d"], {"n": 0, "High": 0, "Medium": 0, "Low": 0, "log": 0})
            m["n"] += 1
            m["log"] += r["src"] == "log"
            if r.get("rel") in ("High", "Medium", "Low"):
                m[r["rel"]] += 1
    meet = []
    meet_dates = set()
    for rec in meetings.to_dict("records"):
        t = to_date(rec.get("Meeting Date"))
        if t is None:
            continue
        d = iso(t)
        meet_dates.add(d)
        # "Status" (Logged / Check / Not logged yet) is the current column; older
        # workbooks used "Source", where "Not logged yet" also marked a pending meeting.
        status_text = (clean_text(rec.get("Status")) or clean_text(rec.get("Source"))).lower()
        counts = by_date.get(d, {"n": 0, "High": 0, "Medium": 0, "Low": 0, "log": 0})
        sheet_rows = to_num(rec.get("Rows (all sources)"))
        if sheet_rows is None:
            sheet_rows = to_num(rec.get("Rows Logged"))
        if sheet_rows is not None and int(sheet_rows) != counts["n"]:
            warnings.append(f"Meeting {d}: Meetings tab says {int(sheet_rows)} rows, BPW Awards has {counts['n']}")
        if "not logged" in status_text or counts["n"] == 0:
            status = "none"
        elif status_text.startswith("check"):
            status = "check"
        else:
            status = "logged"
        m = {
            "d": d,
            "status": status,
            "src": "log" if counts["log"] else ("cons" if counts["n"] else ""),
            "n": counts["n"],
            "hi": counts["High"], "med": counts["Medium"], "low": counts["Low"],
            "au": safe_url(rec.get("Agenda PDF")),
            "su": safe_url(rec.get("Summary PDF")),
        }
        items = to_num(rec.get("Agenda Items in Summary (all)"))
        if items is not None:
            m["items"] = int(items)
        meet.append(m)
    for d in sorted(set(by_date) - meet_dates):
        warnings.append(f"BPW Date {d} has {by_date[d]['n']} award row(s) but is not on the Meetings tab")
    meet.sort(key=lambda m: m["d"])

    vehicles = {}
    for rec in holders.to_dict("records"):
        veh, ven = clean_text(rec.get("Vehicle")), clean_text(rec.get("Vendor"))
        if veh and ven:
            vehicles.setdefault(veh, set()).add(ven)

    data = {
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "rows": rows,
        "meetings": meet,
        "vehicleHolders": {k: sorted(v) for k, v in sorted(vehicles.items())},
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    counted = [r for r in rows if r["c"]]
    total = sum(r.get("amt") or 0 for r in counted)
    dates = sorted(r["d"] for r in rows if r.get("d"))
    logged = [m for m in meet if m["status"] == "logged"]
    print(f"Wrote {out}")
    print(f"Rows: {len(rows)}  Counted in totals: {len(counted)}  Counted dollars: ${total:,.2f}")
    print(f"Meetings on the Meetings tab: {len(meet)}  logged: {len(logged)}  marked Check: {sum(m['status'] == 'check' for m in meet)}  not logged yet: {sum(m['status'] == 'none' for m in meet)}")
    if dates:
        print(f"BPW dates: {dates[0]} to {dates[-1]}")
    if warnings:
        print(f"\n{len(warnings)} check(s) to review:")
        for w in warnings[:200]:
            print(" -", w)
        if len(warnings) > 200:
            print(f" - ...and {len(warnings) - 200} more")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--xlsx", type=Path, default=DEFAULT_XLSX)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    a = ap.parse_args()
    if not a.xlsx.exists():
        sys.exit(f"Workbook not found: {a.xlsx}")
    build(a.xlsx, a.out)


if __name__ == "__main__":
    main()
