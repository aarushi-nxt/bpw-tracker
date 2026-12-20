# Updating the BPW Tracker

The dashboard reads one file, `bpw-dashboard/data/bpw.json`. That file is built
from the master workbook, `bpw-dashboard/data/BPW_Master.xlsx`, which is the
only file anyone edits by hand. When a new workbook is uploaded to the `main`
branch, a GitHub Action rebuilds `bpw.json` and the site updates on its own.

## Log a new BPW meeting

1. Open the meeting's Agenda and Summary PDFs at
   https://bpw.maryland.gov/MeetingDocs (for example `2026-Dec-16-Agenda.pdf`
   and `2026-Dec-16-Summary.pdf`).
2. Open `BPW_Master.xlsx` and go to the **BPW Awards** tab. Add one row per
   relevant item at the bottom of the table, filling the same columns as the
   rows above it. Use the dropdowns for Net New / MOD, BPW Action, Relevance,
   NXT Area, Resident Business, Count in Totals, Discussed and Contract.
   - **BPW Date** is the meeting date. It sets the year used in every chart.
   - **Award End Date** drives the Recompete Pipeline. Use the latest approved
     end date, including options and modifications.
   - **NXT Area** can hold several areas separated by ` / `, for example
     `Technology / Cyber`.
   - **Count in Totals** is `Yes` for a normal award. Use `No` for possible
     duplicates, withdrawn items and multi-vendor master contract ceilings, and
     say why in **Flags**.
   - **Source** is `BPW log 2025-2026` for rows logged from the PDFs.
   - Put the Agenda and Summary PDF links and page numbers in **Link to Agenda**,
     **Agenda Page**, **Summary PDF** and **Summary Page**, so the Contract
     Explorer can open the right page.
3. Copy the **Record ID** and **Recompete Watch Date** formulas down into the new
   rows. (The dashboard works out the watch date itself, as Award End Date minus
   18 months, so a missing formula does not break the site.)
4. Go to the **Meetings** tab and add the meeting: date, source, and the Agenda
   and Summary PDF links. If the meeting was listed as "Not logged yet", update
   that row instead of adding a new one.
5. Save the workbook. Keep the file name `BPW_Master.xlsx` and the tab names
   "BPW Awards", "Meetings" and "Vehicle Holders".
6. Upload it to the repo: on GitHub, open `bpw-dashboard/data/`, choose
   **Add file > Upload files**, drop in `BPW_Master.xlsx` (it replaces the old
   one) and commit to `main`.

## What happens next

- The **Build dashboard data** action starts (see the **Actions** tab). It runs
  `scripts/build_data.py`, which reads the workbook and writes
  `bpw-dashboard/data/bpw.json`, then commits that file.
- GitHub Pages then publishes the new data, usually within a few minutes.
- The action's log lists the row and dollar totals and any checks to review,
  such as a counted row with no amount or a meeting whose row count does not
  match.

If the site does not change, open the **Actions** tab: a red mark means the
build failed, and its log says which tab or column it could not read. The
action can also be started by hand from the Actions tab with **Run workflow**.

## Build the data on your own computer (optional)

```
python -m pip install pandas openpyxl
python scripts/build_data.py
```

Then open `bpw-dashboard/index.html` through a local web server, for example
`python -m http.server` from the `bpw-dashboard` folder.

## Rules for the data

- Only rows with Count in Totals = `Yes` go into dollar totals and charts. The
  other rows still show in the Contract Explorer with their Flags.
- The script reads only the "BPW Awards", "Meetings" and "Vehicle Holders" tabs,
  and only the columns it needs. It never reads contact details.
- Do not add names of individuals, email addresses or phone numbers to the
  workbook. Company and agency names are fine.
