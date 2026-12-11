---
description: Persistent frontend design workflow and standards for DAKH Edu Solutions UI, pages, and dashboards.
---

# DAKH Edu Solutions — Frontend Design Workflow

Before implementing any UI, page redesign, component, or dashboard change in this repository:

1. Read and apply the workspace skill `.agents/skills/frontend-design/SKILL.md` (Anthropic's official `frontend-design` skill).
2. Understand the requirement and study the existing DAKH interface, brand palette (`#9333ea` primary purple, `#facc15` yellow accent, `#0f172a` slate ink, `#ffffff` / `#f9fafb` light surfaces), and `Gabarito` typography.
3. Plan in two passes: define compact color/type/layout tokens and critique them against generic AI defaults before writing code.
4. Design standards:
   - Intentional, human-crafted hierarchy, typography, alignment, and spacing.
   - Avoid excessive neon, glowing borders, decorative gradient washes, repetitive identical SaaS card grids, all-caps eyebrows above every heading, or scattered scroll-reveal animations.
   - Use meaningful illustrations or authentic photography where appropriate.
   - Use purposeful, restrained motion that respects `prefers-reduced-motion` and preserves performance.
   - Maintain mobile, tablet, and desktop responsiveness plus keyboard/contrast accessibility.
   - Avoid unnecessary dependencies, paid APIs, and extra storage usage.
   - Never compromise existing functionality, auth, payments, certificates, or backend APIs for visual changes.
5. Verify responsiveness, accessibility, build health, and existing functionality after changes.
