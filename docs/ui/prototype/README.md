# Prototype source (reference only)

These are the source files of the approved clickable prototype:

- `Main.dc.html`: the desktop app
- `Mobile.dc.html`: the phone app (390 × 844)

**Do not run or copy these into the app.** They are written for a design-canvas runtime (`<x-dc>`, `<sc-if>`, `<sc-for>`, `{{…}}` bindings, `class Component extends DCLogic`). Use them to read:

- the exact structure and order of each screen (search for comments like `<!-- NEW INVOICE -->`, `<!-- PLAN DELIVERY -->`, `<!-- RECEIVE GOODS -->`),
- inline styles (sizes, colours, padding, radius),
- interaction logic in the script at the bottom (number pad, slide to confirm, pickers, calculations).

Tokens and component rules are summarised in `../design-system.md` and `../theme.css`.

To see the prototype running, open the design canvas link and press **Play** on an artboard. Take screenshots there and give them to Claude Code when building a screen.
