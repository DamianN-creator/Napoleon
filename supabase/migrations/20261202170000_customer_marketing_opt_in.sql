/*
  # Consentimiento para recibir ofertas y novedades por email

  - marketing_opt_in: el cliente acepto recibir ofertas/promociones/novedades.
    Por defecto false (el consentimiento tiene que ser expreso).
  - marketing_opt_in_at / marketing_opt_out_at: constancia de cuando acepto o
    se dio de baja. Las completa la base con un trigger (no el navegador),
    para que la fecha sea confiable.
*/

ALTER TABLE customer_profiles
  ADD COLUMN IF NOT EXISTS marketing_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_opt_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS marketing_opt_out_at timestamptz;

CREATE OR REPLACE FUNCTION public.customer_profiles_marketing_dates()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.marketing_opt_in_at := CASE WHEN NEW.marketing_opt_in THEN now() END;
    NEW.marketing_opt_out_at := NULL;
  ELSE
    -- Las fechas no se pueden tocar desde afuera: solo cambian si cambia el consentimiento
    NEW.marketing_opt_in_at := OLD.marketing_opt_in_at;
    NEW.marketing_opt_out_at := OLD.marketing_opt_out_at;
    IF NEW.marketing_opt_in AND NOT OLD.marketing_opt_in THEN
      NEW.marketing_opt_in_at := now();
    ELSIF NOT NEW.marketing_opt_in AND OLD.marketing_opt_in THEN
      NEW.marketing_opt_out_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_profiles_marketing_dates ON customer_profiles;
CREATE TRIGGER customer_profiles_marketing_dates
  BEFORE INSERT OR UPDATE ON customer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.customer_profiles_marketing_dates();
