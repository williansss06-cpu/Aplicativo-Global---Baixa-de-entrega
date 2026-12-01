\set ON_ERROR_STOP on
UPDATE public.global_entrega_usuarios SET ativo=true WHERE user_id='10000000-0000-4000-8000-000000000002';
CREATE TABLE public.gd_race_cases (case_id text PRIMARY KEY, manifest_id uuid NOT NULL, route_id uuid NOT NULL);

DO $$
DECLARE
  v_manifest uuid;
  v_stop uuid;
  v_invoice uuid;
  v_hash text;
  v_payload jsonb;
  v_route jsonb;
  v_route_id uuid;
  v_tag text;
BEGIN
  FOREACH v_tag IN ARRAY ARRAY['a','b'] LOOP
    IF v_tag='a' THEN
      v_manifest := '21000000-0000-4000-8000-000000000001';
      v_stop := '31000000-0000-4000-8000-000000000001';
      v_invoice := '41000000-0000-4000-8000-000000000001';
      v_hash := repeat('b',64);
    ELSE
      v_manifest := '21000000-0000-4000-8000-000000000002';
      v_stop := '31000000-0000-4000-8000-000000000002';
      v_invoice := '41000000-0000-4000-8000-000000000002';
      v_hash := repeat('c',64);
    END IF;
    v_payload := jsonb_build_object(
      'id',v_manifest,'manifest_number','RACE-'||upper(v_tag),
      'driver_id','10000000-0000-4000-8000-000000000002','driver_name','Motorista Um',
      'vehicle_plate','TEST123','vehicle_type','Fiorino','origin_address','Depósito, Rio de Janeiro/RJ',
      'departure_at','2026-12-01T07:00:00-03:00','duty',jsonb_build_object('max_shift_minutes',720,'max_continuous_drive_minutes',0,'break_minutes',0,'safety_buffer_minutes',0),
      'duty_confirmed',true,'vehicle_confirmed',true,'checklist_confirmed',true,'review_confirmed',true,
      'original_observations','Teste concorrente local','source_sha256',v_hash,
      'source_pdf_path','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf',
      'stops',jsonb_build_array(jsonb_build_object('id',v_stop,'recipient','Destinatário de corrida','address','Rua de teste, 1','city','Rio de Janeiro','state','RJ','service_minutes',5,'confirmed',true,
        'invoices',jsonb_build_array(jsonb_build_object('id',v_invoice,'invoice_number','RACE-NF-3001','series','1','recipient','Destinatário de corrida','address','Rua de teste, 1','city','Rio de Janeiro','state','RJ')))),
      'restrictions','[]'::jsonb
    );
    PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);
    v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',jsonb_build_array(v_stop),'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
    v_route_id := public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
    INSERT INTO public.gd_race_cases VALUES(v_tag,v_manifest,v_route_id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.gd_test_pause_after_delivery_insert()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(2); RETURN NEW; END $$;
CREATE TRIGGER gd_test_pause_release BEFORE INSERT ON public.global_entregas
  FOR EACH ROW EXECUTE FUNCTION public.gd_test_pause_after_delivery_insert();
