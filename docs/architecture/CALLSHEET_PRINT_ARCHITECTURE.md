# Call Sheet Print Architecture

Call Sheet printing has one authority: the normalized print job created by the
print modal. Screen layout settings may describe the current board, but they
do not control paper orientation, columns, margin, page selection, or density.

## Print job contract

`normalizeCallSheetPrintOptions()` is the single normalization path for saved
settings, the modal summary, Print Studio presets, and the final job passed to
the renderer. It guarantees these values:

- paper: Letter, Legal, or Tabloid
- orientation: portrait or landscape
- pages: both, all, current, front, back, or personnel
- columns: 2, 3, or 4
- margin: tight, normal, or wide
- calls can use compact spacing or indented continuation lines
- Smart Fit defaults to on and can be disabled for the original layout

Both paths use the same page renderer in `_csPreparePrintJob()`. Smart Fit
measures each selected side at the printable size after margins. It places
tall categories first in the columns with the most free space and keeps
the original order within each column. At every trial size it measures
wrapped rows again and checks how much space remains in each column.
If a whole category no longer fits, the fewest feasible continuation blocks
run left to right with repeated headers. A split keeps hash pairs aligned
and keeps a divider and subsequent blanks with the next call. Only the
first block includes the category note. Scaling is per side. Both call
layouts allow long text to wrap. The preview reports each scale and warns
when a side drops below 75%. For denser sheets, try larger paper.

The preview scales the fitted pages to the window. Its Print button sends
the measured HTML to `_csRunPrint()`. The print stylesheet keeps the fitted
content in an atomic inline block so PDF engines scale it before pagination.
Match the selected paper and orientation at 100% in the system dialog.
During a job, repeat requests leave the active paper and content alone.
Cleanup restores the previous paper rule if the job still owns it. When
viewing Index Cards, the standard current-page job uses the previous grid.
The separate 4×6 print action still prints the cards.

With Smart Fit off, compact calls can clip and wrapped calls can span extra
pages. The print dialog and preview warn about these tradeoffs.

## Boundaries

- `js/callsheet-print.js` owns print-job normalization, modal controls, print
  rendering, and cleanup.
- `js/print-studio.js` may set a preset through the same print-option setter;
  it does not render its own Call Sheet output.
- `css/print.css` owns shared measurement and output styles.
- Screen layout and Call Sheet display settings remain separate inputs to the
  screen renderer and to the call-text choices, not the paper job itself.

## Verification

Test Front + Back, Current page, 2-column portrait, 4-column landscape, and
a long call while the on-screen board orientation differs from the selected
paper orientation. The paper job must remain internally consistent.
