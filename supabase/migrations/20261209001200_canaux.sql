-- Étape 5 : routeur de canaux. Les fonctions ci-dessous sont les seules façons dont le routeur touche aux messages.

alter table public.personnes
  add column wa_depuis_publicite boolean not null default false;
comment on column public.personnes.wa_depuis_publicite is
  'Le dernier message WhatsApp reçu venait d''une publicité avec bouton : la fenêtre dure 7 jours au lieu de 24 h (section 2).';

insert into public.parametres (cle, valeur, motif) values
  ('canaux.wa_fenetre_h',     '24',  'Section 2 : fenêtre WhatsApp après le dernier message reçu'),
  ('canaux.wa_fenetre_pub_h', '168', 'Section 2 : 7 jours si la conversation vient d''une publicité avec bouton')
on conflict do nothing;

-- Enregistre un message reçu : trouve ou crée la personne, ignore un id_externe déjà vu, met à jour la fenêtre des 24 h.
create function public.canaux_enregistrer_entrant(
  p_canal       public.canal,
  p_telephone   text,
  p_telegram_id bigint,
  p_contenu     text,
  p_media       jsonb,
  p_id_externe  text,
  p_recu_le     timestamptz,
  p_depuis_pub  boolean
) returns table (message_id uuid, personne_id uuid, doublon boolean)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_personne uuid;
  v_msg      uuid;
begin
  if p_id_externe is null or p_id_externe = '' then
    raise exception 'Un message reçu doit avoir un identifiant externe';
  end if;

  if p_telephone is not null then
    insert into public.personnes (telephone) values (p_telephone) on conflict (telephone) do nothing;
    select p.id into v_personne from public.personnes p where p.telephone = p_telephone;
    -- Un livreur lie son compte Telegram en partageant son numéro (jamais écrasé s'il est déjà lié).
    if p_telegram_id is not null then
      update public.personnes p set telegram_id = p_telegram_id
       where p.id = v_personne and p.telegram_id is null
         and not exists (select 1 from public.personnes x where x.telegram_id = p_telegram_id);
    end if;
  elsif p_telegram_id is not null then
    select p.id into v_personne from public.personnes p where p.telegram_id = p_telegram_id;
  end if;

  insert into public.messages as m (personne_id, canal, sens, contenu, media, id_externe, cree_le)
  values (v_personne, p_canal, 'entrant', p_contenu, p_media, p_id_externe, p_recu_le)
  on conflict (canal, sens, id_externe) where id_externe is not null do nothing
  returning m.id into v_msg;

  if v_msg is null then
    return query select null::uuid, v_personne, true;
    return;
  end if;

  if p_canal = 'whatsapp' and v_personne is not null then
    update public.personnes p set
      wa_depuis_publicite = case
        when p.wa_derniere_entree_le is null or p_recu_le >= p.wa_derniere_entree_le then coalesce(p_depuis_pub, false)
        else p.wa_depuis_publicite end,
      wa_derniere_entree_le = greatest(coalesce(p.wa_derniere_entree_le, p_recu_le), p_recu_le)
     where p.id = v_personne;
  end if;

  return query select v_msg, v_personne, false;
end;
$$;

create function public.canaux_enregistrer_sortant(p_personne uuid, p_canal public.canal, p_contenu text, p_media jsonb)
returns uuid
language sql
set search_path = public, pg_temp
as $$
  -- clock_timestamp() : plusieurs messages d'une même transaction restent dans l'ordre où ils ont été écrits.
  insert into public.messages (personne_id, canal, sens, contenu, media, statut_envoi, cree_le)
  values (p_personne, p_canal, 'sortant', p_contenu, p_media, 'en_attente', clock_timestamp())
  returning id;
$$;

create function public.canaux_marquer_envoi(p_id uuid, p_statut text, p_id_externe text, p_cout numeric)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if p_statut not in ('envoye', 'echec') then
    raise exception 'Statut d''envoi inconnu : %', p_statut;
  end if;
  update public.messages
     set statut_envoi = p_statut,
         id_externe   = coalesce(p_id_externe, id_externe),
         cout         = coalesce(p_cout, cout)
   where id = p_id and sens = 'sortant';
  if not found then
    raise exception 'Message sortant inconnu : %', p_id;
  end if;
end;
$$;

create function public.canaux_fusionner_media(p_id uuid, p_patch jsonb)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update public.messages set media = coalesce(media, '{}'::jsonb) || p_patch where id = p_id;
  if not found then
    raise exception 'Message inconnu : %', p_id;
  end if;
end;
$$;

-- Dernière question à boutons posée à cette personne, tant qu'elle n'y a pas répondu.
create function public.canaux_derniere_question(p_personne uuid)
returns table (message_id uuid, boutons jsonb)
language sql
stable
set search_path = public, pg_temp
as $$
  select q.id, q.media -> 'boutons'
    from (
      select m.id, m.media
        from public.messages m
       where m.personne_id = p_personne
         and m.sens = 'sortant'
         and jsonb_typeof(m.media -> 'boutons') = 'array'
         and coalesce(m.statut_envoi, '') <> 'echec'
       order by m.cree_le desc, m.id desc
       limit 1
    ) q
   where not (q.media ? 'repondu_par');
$$;

create function public.canaux_a_repondu_depuis(p_personne uuid, p_depuis timestamptz)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.messages m
     where m.personne_id = p_personne and m.sens = 'entrant' and m.cree_le > p_depuis
  );
$$;

create function public.canaux_lire_message(p_id uuid)
returns table (id uuid, personne_id uuid, canal public.canal, contenu text, media jsonb, cree_le timestamptz)
language sql
stable
set search_path = public, pg_temp
as $$
  select m.id, m.personne_id, m.canal, m.contenu, m.media, m.cree_le from public.messages m where m.id = p_id;
$$;

create function public.canaux_personne(p_id uuid)
returns table (id uuid, telephone text, roles text[], wa_derniere_entree_le timestamptz,
               wa_depuis_publicite boolean, sms_ok boolean, telegram_id bigint)
language sql
stable
set search_path = public, pg_temp
as $$
  select p.id, p.telephone::text, p.roles, p.wa_derniere_entree_le, p.wa_depuis_publicite, p.sms_ok, p.telegram_id
    from public.personnes p where p.id = p_id;
$$;

-- Droits : le serveur seulement.
do $$
declare f text;
begin
  foreach f in array array[
    'canaux_enregistrer_entrant(public.canal, text, bigint, text, jsonb, text, timestamptz, boolean)',
    'canaux_enregistrer_sortant(uuid, public.canal, text, jsonb)',
    'canaux_marquer_envoi(uuid, text, text, numeric)',
    'canaux_fusionner_media(uuid, jsonb)',
    'canaux_derniere_question(uuid)',
    'canaux_a_repondu_depuis(uuid, timestamptz)',
    'canaux_lire_message(uuid)',
    'canaux_personne(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
