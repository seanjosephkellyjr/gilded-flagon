# UI Target - Approved Design Spec

These mockups are the APPROVED visual spec for the game panel, approved by the owner on 2026-12-22/23.
They are the acceptance bar: every UI change must move the live panel CLOSER to these images
(carved-oak frame, parchment content, gold trim, hanging rope tabs, stat plaques, ledger rows with
round portrait rings, coin-stack prices, oak buttons, ale-mug festival gauge, candlelight accents).

- desktop-ui.png: desktop layout (1672x940)
- phone-ui.png: phone layout (941x1672), 360px target

Hard rules:
1. Framed pixel art uses 9-slice border-image with border-width == slice: frame pixels render 1:1,
   only the middle band stretches. Elements never shorter than the art's native frame height
   (sign >= 40px, tabs >= 28px, plaque >= 28px, ribbon >= 24px).
2. Every text/background pair passes WCAG AA (>=4.5:1 body, >=3:1 large).
3. image-rendering: pixelated on all kit PNGs.
4. The ui2 kit (panel/assets/ui2/, manifest entries) is the furniture set - use it.
