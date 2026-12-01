# UNSLOP-1: admin design pass

Owner, 2 Dec 2026 about 01:25 IST, with three reels ("20 AI design slop indicators" twice, "20 design terms you
should know"): "do these design update in admin ui and homeomed stores", then "run multiple agents to fix
everywhere". The storefront half is homeomedstorefront docs/UNSLOP-1.md, which lists both reels in full. Lane
session work-2b. Worktree .claude/worktrees/unslop-1, branch unslop-1 from main 044a34b.

## Audit (main 044a34b, 746 source files)

- Copy: about 176 arrows and 485 middle dots in visible text (the owner's no symbols rule already bans both).
- 447 uppercase labels (340 of them small eyebrow labels), 360 wide tracking classes, 62 negative tracking.
- 803 font-mono uses, nearly all identifiers (AWB, SKU, GSTIN, payment ids).
- Sparkle and wand icons in 16 files, pulsing dots in 4, coloured left stripes in 16, gradients in 17.
- The frame (ADMIN-BRAND-1): gradient sidebar, gradient active row, gradient table header band, gradient card
  header strips, an orange glow in the page ground. The ERP kit: gradient primary button, an orange bar before
  every section card title, a gradient icon tile beside every page title, stat tiles with a coloured left stripe,
  a small caps label and an icon tile. Status chips and badges are pills.
- Not slop here: the neutrals are only faintly warm (about 0.004 chroma, not cream); amber-50 notices are warning
  tints; "real" in copy is functional ("books real shipments", not a test).

## Standing owner decisions this pass keeps

- Light sidebar with depth and the orange active row (25 Sep, 27 Nov): depth now from the edge shadow, the row a
  flat orange. The darker page ground stays, without the glow.
- Order page facts chips (27 Nov "information chips and icons"): kept, with tag corners.
- Inter with Plus Jakarta Sans; 13px table rows on the 40px rhythm.
- Every control stays. Only decoration, copy glyphs and type styling change (never-remove-working-controls).
- theme.css is the shared kit mirror and is not edited; admin only overrides in index.css.

## Changes

1. index.css: flat sidebar, active row, table header band, card header strip and page ground; table headers in
   sentence case at 12px; no negative tracking on headings; kerning; no widows; mono only for real code
   (identifiers in the text face with tabular, slashed zero figures; POS slips and template text stay
   monospaced); Radix menus grow from their anchor (origin aware); an opt-in .tap-44 class for a 44px hit
   area on small, isolated icon buttons. Left out after review: a global hit area (neighbouring buttons stole
   taps) and a dialog optical-centre shift (it could cut a tall dialog's top).
2. Kit: badges and status chips as tags (6px), no tracking on card titles; ERP button flat; section card without
   the bar or gradient; page header without the icon tile; stat tile without stripe, small caps or icon tile.
3. Every screen (agents by area, disjoint files): arrows and middle dots out of copy; eyebrow and small caps
   labels in sentence case; negative and wide tracking off; sparkle icons replaced by plain ones that say what
   the button does; pulsing dots still; coloured left stripes replaced by a whole soft border or tint; decorative
   gradients flat (photo scrims stay); titles without full stops; two word slogans and filler cut where they
   repeat the label.

Information is never deleted (owner, 2 Dec 2026: "don't just remove all info put in i type tooltip"): what a
pass takes off the screen goes into an (i) InfoTip beside its label. The references the first pass cut (books
self-check I14, migration 088, settings 4.4 and 4.5, the sidebar list path) are back that way.

Not in this pass: rewriting long help text screen by screen (an editorial pass per area, owner to pick the
first area); a combobox swap for long selects (needs each screen's data shape; list in the review record).

## Checks (by code, no screenshots)

tsc clean (npx tsc --noEmit -p .); the audit counts before and after; diff of every changed component for removed
buttons, inputs, options, tabs or filters (must be none); no new arrows, middle dots, em or en dashes in copy;
files with another session's uncommitted edits on main left alone.

## Hand in

Commit on unslop-1 from main's tip, review record in growcord-rs .runs/UNSLOP-1/, hand in to the release lead for
the next build window. Push and deploy wait for the owner's word.
