-- =============================================================================
-- DAKH EDU SOLUTIONS — Non-Destructive intern_number Normalization & Guard
-- =============================================================================
-- Purpose:
-- 1. Convert any existing blank/whitespace-only intern_number values ('', '  ')
--    to NULL so they never collide on ux_registrations_intern_number.
-- 2. Keep the existing unique constraint (ux_registrations_intern_number) intact.
-- 3. Add a BEFORE INSERT OR UPDATE trigger on registrations & students to
--    automatically coerce blank intern_number strings to NULL.
-- 4. Preserve ALL existing real Intern IDs, student records, payments, and
--    certificates (zero rows deleted).
-- =============================================================================

BEGIN;

-- 1. Convert existing blank/whitespace intern_number values to NULL
UPDATE public.registrations
SET intern_number = NULL
WHERE intern_number IS NOT NULL AND btrim(intern_number) = '';

UPDATE public.students
SET intern_number = NULL
WHERE intern_number IS NOT NULL AND btrim(intern_number) = '';

-- 2. Database-level guard: coerce blank strings to NULL automatically
CREATE OR REPLACE FUNCTION public.normalize_blank_intern_number()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.intern_number IS NOT NULL THEN
    NEW.intern_number := NULLIF(btrim(NEW.intern_number), '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrations_normalize_intern_number ON public.registrations;
CREATE TRIGGER trg_registrations_normalize_intern_number
  BEFORE INSERT OR UPDATE OF intern_number ON public.registrations
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_blank_intern_number();

DROP TRIGGER IF EXISTS trg_students_normalize_intern_number ON public.students;
CREATE TRIGGER trg_students_normalize_intern_number
  BEFORE INSERT OR UPDATE OF intern_number ON public.students
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_blank_intern_number();

COMMIT;
