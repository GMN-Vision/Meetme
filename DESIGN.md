# Melanam design

Melanam uses Manrope, rounded controls, defined surface boundaries, and separate marketing and meeting contexts. The [v0 analysis in awesome-design-md](https://github.com/VoltAgent/awesome-design-md/blob/f263c872e7ca1d41581cfee762df0017ce9018cc/design-md/v0/DESIGN.md) informed the guidance on action hierarchy and quiet panel borders. The existing Melanam styles and components define the visual system.

## Typography

- Use Manrope with the existing Arial and sans-serif fallbacks. `app/layout.tsx` loads weights 400–800. Use 400–500 for reading text and 600–800 for controls and headings according to the nearest component.
- Keep body copy near the existing 1.6 line height. Reuse `.font-display`, `.section-title`, and existing responsive heading sizes. Reserve 12px labels for secondary information and let important text wrap.

## Colour and surfaces

- Use semantic `--palette-*` and `--app-*` tokens. The default light theme shares the landing page's ice-blue canvas (`#f8fcff`), white panels, navy text (`#112b48`), and blue accent (`#07558d`). The darker palette remains available to the existing theme code.
- Public and signed-in pages share a faint static grid behind the page opening. The landing page also has its animated grid. Live meeting controls use light surfaces around a dark video stage. Keep media and overlays readable on any video frame.
- Reuse semantic success, warning, and destructive treatments. Pair colour with text or a meaningful icon. Use borders and surface tone to establish hierarchy.

## Layout and components

- Follow the existing Tailwind spacing scale. Start with 8px between an icon and its label, 12–16px between controls or at narrow edges, and 24–40px between sections according to the route. Shared page shells use 16px side gutters, a 1152px maximum width, and 24px mobile or 40px desktop vertical padding.
- Use `AppChrome`, `Navbar`, `Brand`, and the relevant components in `components/ui` and `components/meetings`. Reuse `.surface`, `.button-primary`, `.button-secondary`, and `.input-modern` where the surrounding route uses them. Preserve room-specific panel and toolbar controls.
- Keep one clear primary action per task. Existing primary and secondary pills start at 44px tall and modern inputs at 48px. Preserve idle, hover, keyboard focus, pressed, disabled, loading, empty, and error states where relevant.
- Verify the affected surface around 320–390px and at tablet and desktop sizes. Stack panels on narrow screens, keep essential meeting actions reachable, and constrain intentional scrolling to the component, such as a wide comparison table or room toolbar. Allow long titles and captions to wrap.

## Accessibility and interaction

- Use semantic headings, native controls, persistent form labels, accessible names for icon-only actions, and visible keyboard focus. Check tab order, dialog Escape and focus return, and any keyboard interaction that changes.
- Check text contrast of at least 4.5:1 for normal copy and 3:1 for large text in the relevant themes. Check focus and control boundaries and respect reduced-motion preferences. Use live announcements where needed for actionable status changes.
- Preserve media, capture, and meeting state when panels resize or move. Test layout changes with representative long text and focus states.
