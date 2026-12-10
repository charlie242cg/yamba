-- Étape 4 : grand livre. Le code calcule les écritures ; la base les enregistre de façon atomique et rejouable.

-- Deux paramètres que le cahier des charges cite sans les chiffrer dans la section 14.
insert into public.parametres (cle, valeur, motif) values
  ('livraison.bonus_relais',       '300', 'Section 8.4 : bonus du livreur relais, à la charge de Yamba'),
  ('argent.plafond_confirme_jours', '60', 'Section 6.3 : un livreur confirmé passe de 5 000 à 10 000 FCFA de confiance après ce délai')
on conflict do nothing;

-- Enregistre un lot d'écritures. Tout ou rien. Rejouer le même lot ne crée rien ; rejouer une clé avec
-- un montant, un compte ou un type différent est une erreur (c'est un bug de l'appelant, pas un doublon).
create function public.poster_ecritures(p_ecritures jsonb)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  l        jsonb;
  v_cle    text;
  v_nb     integer := 0;
  v_id     uuid;
  v_ex     public.ecritures;
begin
  if jsonb_typeof(p_ecritures) is distinct from 'array' then
    raise exception 'poster_ecritures attend un tableau d''écritures';
  end if;

  for l in select * from jsonb_array_elements(p_ecritures) loop
    v_cle := l ->> 'cle_unique';
    if v_cle is null or v_cle = '' then
      raise exception 'Écriture sans clé unique : %', l;
    end if;

    insert into public.ecritures (compte, montant, type, course_id, paiement_id, cle_unique)
    values (
      l ->> 'compte',
      (l ->> 'montant')::bigint,
      l ->> 'type',
      nullif(l ->> 'course_id', '')::uuid,
      nullif(l ->> 'paiement_id', '')::uuid,
      v_cle
    )
    on conflict (cle_unique) do nothing
    returning id into v_id;

    if v_id is not null then
      v_nb := v_nb + 1;
    else
      select * into v_ex from public.ecritures where cle_unique = v_cle;
      if v_ex.compte <> l ->> 'compte'
         or v_ex.montant <> (l ->> 'montant')::bigint
         or v_ex.type <> l ->> 'type' then
        raise exception 'La clé % existe déjà avec d''autres valeurs (compte %, montant %, type %)',
          v_cle, v_ex.compte, v_ex.montant, v_ex.type;
      end if;
    end if;
    v_id := null;
  end loop;

  return v_nb;
end;
$$;

-- Soldes : toujours la somme des écritures, jamais un champ modifié.
create view public.soldes_comptes with (security_invoker = true) as
  select compte, sum(montant)::bigint as solde, count(*)::integer as nb_ecritures
  from public.ecritures
  group by compte;

create function public.solde_compte(p_compte text)
returns bigint
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(sum(montant), 0)::bigint from public.ecritures where compte = p_compte;
$$;

-- Droits : le serveur seulement. La vue est en lecture seule.
revoke all on public.soldes_comptes from public, anon, authenticated;
revoke insert, update, delete, truncate on public.soldes_comptes from service_role;
grant select on public.soldes_comptes to service_role;

revoke all on function public.poster_ecritures(jsonb) from public, anon, authenticated;
revoke all on function public.solde_compte(text)      from public, anon, authenticated;
grant execute on function public.poster_ecritures(jsonb) to service_role;
grant execute on function public.solde_compte(text)      to service_role;
