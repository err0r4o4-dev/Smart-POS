# SmartPOS Design Guide

SmartPOS helps customers order food and helps restaurant teams set up their store, serve orders, and run the kitchen. Use the same visual language across these workflows. Give customers room to browse and give staff enough density to scan and act quickly.

## Foundations

- **Color:** Use the semantic values in [tokens.css](apps/web/src/styles/tokens.css). Keep SmartPOS yellow for brand emphasis and primary actions. Use status colors with text labels; select and check the actual foreground and background together.
- **Typography:** Keep local Inter and Noto Sans Thai. Use the existing type roles for headings, body copy, and labels. Allow Thai and mixed-language text to wrap, and align comparable amounts and quantities consistently.
- **Spacing and shape:** Use existing spacing and radius tokens. Give related controls a clear group and each task area one obvious primary action. Reserve pills for patterns such as status tags and filters.
- **Surfaces and motion:** Use solid surfaces for prices, totals, tables, and validation. Use borders or shadows to show grouping and depth. Keep blur optional, with a solid fallback, and use short transitions that clarify state changes. Respect reduced motion.
- **Icons:** Use Lucide. Give icon-only actions an accessible name and pair important status icons with text.

The CSS owns token values; this guide describes how to use them. Reuse an existing token before adding one for a recurring need.

## Layout by workspace

| Workspace                                                                                                                        | Prioritize                                                                                           | Adapt to narrow screens                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [Customer storefront](apps/web/src/layouts/StorefrontLayout.tsx)                                                                 | Food images, item names, prices, and the next ordering action. Give browsing more space.             | Reflow cards and filters, and keep cart actions reachable without covering content.                                       |
| [Account](apps/web/src/layouts/AuthLayout.tsx) and store setup                                                                   | The current step, visible field labels, nearby validation, and a clear continue action.              | Stack fields in reading order and make the next action reachable with the on-screen keyboard open.                        |
| [Management](apps/web/src/layouts/ManagementLayout.tsx), [staff](apps/web/src/layouts/RoleWorkspaceLayout.tsx), POS, and kitchen | Efficient tables and lists, with order status, totals, quantities, and the next action easy to scan. | Reflow or group related data. Keep essential labels and values visible; confine wide-table scrolling to the table region. |

Keep the same task, routes, and access rules across sizes. Match layout to the space available. For sticky actions and overlays, allow for safe areas and the on-screen keyboard.

## Shared components and feedback

- Start with [`Button`, `Card`, `Tag`, `Loading`, and `ErrorState`](apps/web/src/components/ui/primitives.tsx). For management pages, check the [StandardPage patterns](apps/web/src/components/ui/StandardPage.tsx) for headers, filters, search, status tabs, and pagination before creating a variant.
- Make controls usable with touch and keyboard. Aim for touch targets of at least `44 x 44` CSS pixels and leave enough space between adjacent actions. Keep keyboard focus visible and clear of sticky bars. For modal dialogs and sheets, move focus inside, support Escape, and return focus to the trigger on close where possible.
- Keep labels visible and put errors next to their fields. Preserve entered values after a recoverable failure. Show loading, empty, error, and retry states where the workflow can encounter them. Tell users what happened and what they can do next.
- Show payment, order, and stock status from confirmed system data. If the result is unknown, say so and give the user a way to check it. Never show a success state just because a request was sent.

## Review checklist

- Inspect the affected flow at `390px` mobile and `1440px` desktop widths. Add a narrower phone, tablet, or widths around a changed breakpoint when the layout calls for them.
- Check long Thai and mixed-language labels, large values, enlarged text or zoom, and realistic content extremes. Verify wrapping, clipping, horizontal overflow, and access to primary actions.
- Check keyboard order and focus, touch targets, dialog and sheet behavior, contrast, and the applicable loading, empty, validation, error, and recovery states.
- Record which browsers, viewports, and input modes were checked. Distinguish emulation from real-device evidence, especially for touch, safe areas, and on-screen keyboard behavior.
