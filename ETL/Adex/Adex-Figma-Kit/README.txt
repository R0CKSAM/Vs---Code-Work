INDIA TV ADEX   /   DESKTOP DESIGN KIT
12 frames at 1440 × 900  |  Inter Regular and Bold

REVIEW
Open Adex-Walkthrough.pdf in a PDF viewer that supports internal links. Start with Overview, use the left sidebar to move between reports and try the two View list links. Choose Filters or the reset icon to see the control states.

EDIT IN FIGMA
For individual vector designs, drag any SVG in Frames onto an empty Figma Design canvas. SVG text handling can vary. For native text layers and presentation links, use the importer below.

1. Extract the ZIP. In Figma Desktop, create a blank Design file.
2. Under Plugins > Development, choose Import plugin from manifest. Select Adex Importer/manifest.json from the extracted folder.
3. Run India TV Adex – Dashboard frames from Plugins > Development. The importer adds 12 frames to the current page. It does not use the network.
4. Start the prototype from 01 Overview. To edit text, hide the group named Prototype links at the top of the frame and select a text layer. Show the group again before presenting.

If your editor requires a Figma-issued plugin ID, create a new local run-once Figma Design plugin, keep its generated manifest and replace its main code.js with the supplied code.js. Then run your local plugin. No build steps or dependencies are required. The importer has been syntax-checked and tested on a simulated API, not in a live Figma editor. Small font and icon adjustments may be needed.

LAYOUT AND NAVIGATION
The left rail is 208 px. A 78 px toolbar holds the shared date selector, filter panel, reset confirmation, Apply and CSV action. The comparison context sits above a 1180 px working area. Card spacing is 16 px. Green denotes India TV or an action, blue denotes peer comparisons, amber denotes declines. Use one set of filters across all views. In production, persist these on refresh and apply any pending edits together.

01  Overview          Airtime, share, rank, regions, client movement, sales leads and scenario.
02  Yearly overview   Matched-month comparisons, including share per minute of ad time.
03  Zones             Combined North and West decline. Other area-level totals are unknown.
04  Advertisers       Current clients and peer-only advertisers by prior India TV activity.
05  Opportunities     Split outreach prospects into win-backs and prospects.
06  Sales shortlist   Win-back selection. Select the second table row for prospects.
07  Sales analysis    Advertiser movement and retention waterfall.
08  Sales growth      Planning example using assumed incremental airtime.
09  Filters           Filter state. Apply returns to the overview in the prototype.
10  Data tables       Year-over-year summary with links to supporting views.
11  Reset filters     Confirmation state. Cancel returns to the filter panel.
12  Prospect list     New-business selection. Select the first row for win-backs.

DATA AND SCOPE
Values follow the provided Dashboard Design Brief for Jan–Nov 2026 versus Jan–Nov 2025. The five channels are India TV, Aaj Tak, News18 India, ABP News and TV9 Bharatvarsh. Inhouse is #N/A. FCT is recorded ad time in seconds. Revenue, ratings and audience reach are outside the scope. Share per minute is a normalised ratio of selected ad airtime. The 40-advertiser illustration assumes 6,000 incremental seconds per account and unchanged existing bookings.

The design demonstrates navigation, not live queries. Filters, CSV, tables and the planner illustrate their intended states. No client identities, unverified splits, agency records or month-by-month figures were invented. A dash indicates missing information, not zero. Replace the typographic brand treatment with an approved India TV mark before production.
