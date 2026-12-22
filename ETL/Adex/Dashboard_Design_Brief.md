# India TV Adex dashboard design brief

Design a desktop-first dashboard for India TV’s TV advertising sales team. A stakeholder should quickly see how India TV performed, where the change came from, and which advertisers the team should approach. Propose a layout and visual mockup, with the tables and drill-downs available when someone needs the detail.

## Data available

- The source workbook is `All Channels Raw 2024, 2025 & 2026.xlsx`. The dashboard queries `instance/adex.parquet` with DuckDB. The checked snapshot contains 24,50,060 rows and covers January 2024 through November 2026. The reporting grain is month × channel × advertiser, with finer brand, agency and other breakdowns. Multiple source rows can contribute to the same reporting group.
- Fields include channel, network, channel language, genre, advertiser, advertiser group, brand, sector, category, client type, zone, master agency, sister agency, Inhouse, promo tags and BARC language and region.
- FCT means **Fixed Commercial Time**, measured in seconds. Sum the recorded FCT for the active filters. Share divides a channel’s FCT by total FCT in the same scope. Label the period and comparison channels. The workbook measures recorded ad airtime. Revenue, audience reach and ratings are outside this dataset. Government airtime valuation requires a separate approved rate card.
- Count distinct advertiser names across the requested scope. An advertiser can appear on several channels or in several zones. For overlap and sales cohorts, activity requires positive FCT. A missed advertiser has positive FCT on a selected peer and none on the focus channel in that scope. An exclusive advertiser has FCT on only one channel within the comparison scope.
- Compare matching months for YoY. Show growth when both periods have coverage and the prior value is positive. Use `—` for unavailable comparisons. Missing coverage and a verified zero have different meanings.
- Reporting rolls local variants into North, South, East and West. GOVT and Unassigned stay separate.

## Current dashboard · 22 December 2026

[Open Adex locally](http://127.0.0.1:8842/). Keep one dashboard with six main views. Yearly Overview is part of Overview. Sales Shortlist lives in Opportunities.

| View | What to show |
| --- | --- |
| Overview | Lead with FCT, share, active advertisers and rank. Show channel rank movement, gap to leader, zones, advertiser movement and FCT by advertiser group. India TV also has a monthly FCT heatmap and advertiser impact panel. |
| Zones | Compare channels within each zone. Clicking a zone in Overview applies the zone filter and opens this comparison. |
| Advertisers | Compare shared, peer-only and exclusive buyers. Open Advertiser overlap for details. |
| Opportunities | Identify win-back accounts and prospects, see where they buy and open Agency & zone details. |
| Sales Analysis | Compare advertiser movement and retention by channel. |
| Sales Growth | Compare channel FCT and YoY growth. Distinguish what-if targets from recorded results. |

### Data tables

| Category | Reports |
| --- | --- |
| Channel Performance | Overview, Yearly, Channel scorecard |
| Yearly Zone Performance | All metrics, FCT seconds, FCT share %, Advertiser count |
| Advertiser Intelligence | Channel activity, Advertiser comparison, Client movement, Monthly buying patterns |
| Agency Intelligence | Opportunities by zone, Agency ranking, Agency portfolio |
| Category & Brand Intelligence | Category opportunities, Brand gaps |

**Yearly Zone Performance → All metrics** groups three tables per year, oldest first. Individual reports show one metric across years. Keep zones frozen on the left, sortable channels across the top, bold green leaders and clickable positive values for advertiser details by channel, zone and year.

- **FCT seconds** shows recorded seconds, YoY growth when available, and row and column totals.
- **FCT share %** divides each channel’s seconds by the selected channels’ total in that zone and year. Rows with positive totals sum to 100% before rounding. Zero denominators mean unavailable share.
- **Advertiser count** counts distinct valid advertiser names per channel, zone and year. Adding these counts across zones or channels can double-count buyers.
- CSV exports include year, date range, month coverage, metric, zone and channel values. YoY percentages have separate rows.

## Filters and comparison rules

- Preserve applied filters across views and refresh. Defaults are India TV, Aaj Tak, News18 India, ABP News and TV9 Bharatvarsh with Inhouse `#N/A`. Clearing Channel includes all channels matching the remaining filters. Use one date selector, show Apply only for pending changes and confirm reset and CSV download. Calendar sheet is internal.
- Overview defaults to January through the latest available month in the latest year. Compare the selected window with the same window shifted back one year. Label both periods and the focus channel. India TV is the default focus. If an explicit channel selection excludes it, use the first selected channel.
- Yearly zone tables align calendar months. Jan–Nov 2026 gives Jan–Nov in 2024, 2025 and 2026. Flag incomplete coverage and show actual dates on detail reports.
- YoY % = (current − prior) ÷ prior × 100. Share change is the difference in percentage points. Rank 1 has the highest FCT. Per-hour FCT equals fractional channel share × 3,600 seconds of selected FCT.
- Retained buyers are active in both periods, added buyers only in the current period and lapsed buyers only in the prior period. Win-back accounts are lapsed buyers still active on peers. Prospects are current peer buyers absent from the focus channel in both periods.

## Real example to design with

Jan–Nov 2026 vs Jan–Nov 2025, with the five default channels and Inhouse `#N/A`.

| Signal | Verified value |
| --- | --- |
| India TV FCT | 35,66,025 sec. vs 45,19,774 sec. · −21.10% YoY |
| India TV share and rank | 15.91% · down 4.60 percentage points · 5th of 5, previously 3rd |
| Main drivers | North and West accounted for 80.3% of the FCT decline |
| India TV advertiser movement | 322 prior → 260 current · 158 retained, 164 lapsed, 102 active in 2026 only |
| Outreach | 56 lapsed advertisers still aired on peers. Another 235 peer advertisers had no India TV FCT in either period. |

## UI direction

Use compact, asymmetric tiles with a clear reading order. Keep the India TV identity, a light surface, strong text contrast and restrained green accents. Use amber or red for declines and blue for peer comparisons. Avoid pink and keep text readable at laptop widths. Show the period and units beside the figures, with full Indian-grouped values where they fit. Prefer a few purposeful charts and direct drill-downs over a row of identical KPI cards. Preserve access to the underlying tables and CSV exports.
