-- Conversation WhatsApp de chaque client : le fournisseur veut son identifiant pour répondre dans la fenêtre de 24 h.
-- Retenu à chaque message reçu (la fiche du client est créée s'il n'existe pas encore : même règle que la réception).

alter table public.personnes add column wa_conversation_id text;
comment on column public.personnes.wa_conversation_id is 'Identifiant de la conversation WhatsApp chez le fournisseur (dernier connu).';

create function public.wa_conversation_memoriser(p_telephone public.telephone, p_conversation text) returns void
language sql security definer set search_path = public as $$
  insert into public.personnes (telephone, wa_conversation_id) values (p_telephone, nullif(btrim(p_conversation), ''))
  on conflict (telephone) do update
    set wa_conversation_id = excluded.wa_conversation_id, modifie_le = now()
    where excluded.wa_conversation_id is not null and personnes.wa_conversation_id is distinct from excluded.wa_conversation_id;
$$;

create function public.wa_conversation_lire(p_telephone public.telephone) returns text
language sql stable security definer set search_path = public as $$
  select wa_conversation_id from public.personnes where telephone = p_telephone;
$$;

do $$ declare f text; begin
  foreach f in array array['wa_conversation_memoriser(public.telephone, text)', 'wa_conversation_lire(public.telephone)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
