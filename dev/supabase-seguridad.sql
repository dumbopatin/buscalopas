-- ============================================================================
-- BUSCALOPAS — BLINDAJE DE PERMISOS EN SUPABASE (12/2026)
-- ============================================================================
-- Ejecutar DESPUÉS de dev/supabase.sql, en: SQL Editor > New query > Run.
-- Es idempotente: se puede volver a ejecutar sin romper nada.
-- Para deshacerlo: dev/supabase-seguridad-rollback.sql
--
-- QUÉ CAMBIA
-- Antes la clave pública (anon, visible en la web) podía leer y escribir TODO:
-- cambiar la contraseña, el dinero o las estadísticas de cualquier cuenta,
-- leer todos los chats privados, borrar amistades y escribir como Lucifer.
-- Ahora:
--   * Las contraseñas se guardan con bcrypt y NUNCA salen de la base de datos.
--     (el juego sigue mandando el mismo hash SHA-256 de siempre, así que nadie
--     tiene que cambiar su contraseña).
--   * Toda escritura pasa por funciones bl_* que comprueban la contraseña en
--     el servidor. Las cuentas de invitado (sin contraseña) siguen pudiendo
--     guardar su partida, como hasta ahora.
--   * Chats privados: solo los leen sus dos participantes (bl_chat_fetch).
--     Los avisos de Lucifer siguen siendo públicos y solo Lucifer los escribe.
--   * Sugerencias: cualquiera envía, solo Lucifer las lee.
--   * Tiempo real del chat privado: nueva tabla chat_pings (solo "quién escribe
--     a quién", sin el texto) para avisar al instante sin exponer mensajes.
-- ============================================================================

begin;

set local search_path = public, extensions;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1) CONTRASEÑAS: copia de seguridad (para el rollback) y paso a bcrypt
-- ---------------------------------------------------------------------------
create table if not exists scores_pass_backup (
    name text primary key,
    pass text not null,
    saved_at timestamptz not null default now()
);
-- Nunca accesible desde la API (Supabase da permisos por defecto a anon en
-- las tablas nuevas de public: se activa RLS sin políticas y se revocan).
alter table scores_pass_backup enable row level security;
revoke all on scores_pass_backup from anon, authenticated;

insert into scores_pass_backup (name, pass)
select name, pass from scores
where pass is not null and pass not like '$2%'
on conflict (name) do nothing;

update scores
set pass = crypt(pass, gen_salt('bf', 8))
where pass is not null and pass not like '$2%';

-- Columna pública "tiene contraseña" (el juego la usa para pedirla al entrar).
alter table scores add column if not exists has_pass boolean
    generated always as (pass is not null) stored;

-- ---------------------------------------------------------------------------
-- 2) PERMISOS DE TABLAS
-- ---------------------------------------------------------------------------
-- scores: lectura pública SOLO de columnas públicas; sin escritura directa.
drop policy if exists "insert_scores" on scores;
drop policy if exists "update_scores" on scores;
drop policy if exists "read_scores" on scores;
create policy "read_scores" on scores for select using (true);
revoke all on scores from anon, authenticated;
grant select (name, score, total, stats, updated_at, has_pass) on scores to anon, authenticated;

-- Amistades y solicitudes: se pueden ver (realtime de solicitudes), no tocar.
drop policy if exists "all_friendships" on friendships;
drop policy if exists "read_friendships" on friendships;
create policy "read_friendships" on friendships for select using (true);
revoke all on friendships from anon, authenticated;
grant select on friendships to anon, authenticated;

drop policy if exists "all_friend_requests" on friend_requests;
drop policy if exists "read_friend_requests" on friend_requests;
create policy "read_friend_requests" on friend_requests for select using (true);
revoke all on friend_requests from anon, authenticated;
grant select on friend_requests to anon, authenticated;

-- Chat: lectura directa SOLO de los avisos públicos de Lucifer.
drop policy if exists "all_chat_messages" on chat_messages;
drop policy if exists "read_broadcast" on chat_messages;
create policy "read_broadcast" on chat_messages for select
    using (user_to = '__avisos_lucifer__');
revoke all on chat_messages from anon, authenticated;
grant select on chat_messages to anon, authenticated;

-- Notas: el juego ya no las usa. Cerradas del todo.
drop policy if exists "all_notes" on notes;
revoke all on notes from anon, authenticated;

-- Sugerencias: cualquiera puede ENVIAR (con límites); leer solo Lucifer (RPC).
drop policy if exists "all_suggestions" on suggestions;
drop policy if exists "insert_suggestions" on suggestions;
create policy "insert_suggestions" on suggestions for insert
    with check (length(note) between 1 and 2000 and length(username) between 1 and 40);
revoke all on suggestions from anon, authenticated;
grant insert (username, note) on suggestions to anon, authenticated;

-- Avisos de chat privado en tiempo real (sin el texto del mensaje).
create table if not exists chat_pings (
    id bigint generated always as identity primary key,
    user_to text not null,
    user_from text not null,
    created_at bigint not null
);
create index if not exists chat_pings_created_idx on chat_pings (created_at);
alter table chat_pings enable row level security;
drop policy if exists "read_chat_pings" on chat_pings;
create policy "read_chat_pings" on chat_pings for select using (true);
revoke all on chat_pings from anon, authenticated;
grant select on chat_pings to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) FUNCIONES (todas comprueban la contraseña en el servidor)
--    p_pass = el hash SHA-256 que calcula el juego (hashPassword en game.js).
-- ---------------------------------------------------------------------------

-- Interna: ¿p_pass es la contraseña de p_name? (no expuesta a la API)
create or replace function bl_auth_ok(p_name text, p_pass text)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
    select exists (
        select 1 from scores
        where name = p_name
          and pass is not null
          and p_pass is not null
          and length(p_pass) between 8 and 200
          and pass = crypt(p_pass, pass)
    );
$$;

-- Interna: lanza 'auth' si la contraseña no es válida.
create or replace function bl_require_auth(p_name text, p_pass text)
returns void
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
    if not bl_auth_ok(p_name, p_pass) then
        raise exception 'auth' using errcode = '28000', hint = 'Contraseña incorrecta o sesión caducada';
    end if;
end;
$$;

-- Interna: valida un nombre de jugador.
create or replace function bl_check_name(p_name text)
returns void
language plpgsql immutable
as $$
begin
    if p_name is null or length(btrim(p_name)) = 0 or length(p_name) > 30 or p_name <> btrim(p_name) then
        raise exception 'nombre no válido' using errcode = '22023';
    end if;
    if p_name like '\_\_%' then
        raise exception 'nombre reservado' using errcode = '22023';
    end if;
end;
$$;

-- Login: true si la contraseña es correcta.
create or replace function bl_check_login(p_name text, p_pass text)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
    select bl_auth_ok(p_name, p_pass);
$$;

-- Guardar cartera / total / estadísticas. Crea la fila si no existe (invitado).
-- p_score: cartera exacta (null = no cambiar). p_total: el total solo SUBE.
create or replace function bl_save_player(
    p_name text,
    p_pass text default null,
    p_score bigint default null,
    p_total bigint default null,
    p_stats jsonb default null
)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
    r scores%rowtype;
begin
    perform bl_check_name(p_name);
    if p_score is not null and (p_score < 0 or p_score > 1000000000) then
        raise exception 'cartera fuera de rango' using errcode = '22023';
    end if;
    if p_total is not null and (p_total < 0 or p_total > 1000000000) then
        raise exception 'total fuera de rango' using errcode = '22023';
    end if;
    if p_stats is not null and (jsonb_typeof(p_stats) <> 'object' or length(p_stats::text) > 65536) then
        raise exception 'stats no válidas' using errcode = '22023';
    end if;

    select * into r from scores where name = p_name for update;
    if found then
        if r.pass is not null then
            perform bl_require_auth(p_name, p_pass);
        end if;
        update scores set
            score = coalesce(p_score, score),
            total = greatest(total, coalesce(p_total, total)),
            stats = coalesce(p_stats, stats),
            updated_at = now()
        where name = p_name;
    else
        -- Mismo nombre con otras mayúsculas = ya está en uso.
        if exists (select 1 from scores where lower(name) = lower(p_name)) then
            raise exception 'nombre en uso' using errcode = '23505';
        end if;
        insert into scores (name, score, total, stats)
        values (p_name, coalesce(p_score, 0), coalesce(p_total, 0), coalesce(p_stats, '{}'::jsonb));
    end if;
end;
$$;

-- Poner o cambiar contraseña. Si la cuenta ya tiene, hace falta la actual.
create or replace function bl_set_password(p_name text, p_new_pass text, p_old_pass text default null)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
    r scores%rowtype;
begin
    perform bl_check_name(p_name);
    if p_new_pass is null or length(p_new_pass) not between 8 and 200 then
        raise exception 'contraseña no válida' using errcode = '22023';
    end if;
    select * into r from scores where name = p_name for update;
    if found then
        if r.pass is not null then
            perform bl_require_auth(p_name, p_old_pass);
        end if;
        update scores set pass = crypt(p_new_pass, gen_salt('bf', 8)), updated_at = now()
        where name = p_name;
    else
        if exists (select 1 from scores where lower(name) = lower(p_name)) then
            raise exception 'nombre en uso' using errcode = '23505';
        end if;
        insert into scores (name, score, total, stats, pass)
        values (p_name, 0, 0, '{}'::jsonb, crypt(p_new_pass, gen_salt('bf', 8)));
    end if;
end;
$$;

-- Al registrarse con un nombre nuevo desde un invitado: mueve amistades,
-- solicitudes y chats del invitado a la cuenta nueva y deja al invitado a cero
-- (antes se duplicaba el dinero). Solo desde un invitado SIN contraseña.
create or replace function bl_transfer_guest(p_old text, p_new text, p_new_pass text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
    r scores%rowtype;
begin
    perform bl_require_auth(p_new, p_new_pass);
    if p_old is null or p_old = p_new then return; end if;
    select * into r from scores where name = p_old for update;
    if not found then return; end if;
    if r.pass is not null then
        raise exception 'auth' using errcode = '28000', hint = 'La cuenta de origen tiene contraseña';
    end if;

    insert into friendships (user_a, user_b)
    select least(x, y), greatest(x, y) from (
        select case when user_a = p_old then p_new else user_a end as x,
               case when user_b = p_old then p_new else user_b end as y
        from friendships where user_a = p_old or user_b = p_old
    ) t where x <> y
    on conflict do nothing;
    delete from friendships where user_a = p_old or user_b = p_old;

    insert into friend_requests (from_name, to_name)
    select f, t from (
        select case when from_name = p_old then p_new else from_name end as f,
               case when to_name = p_old then p_new else to_name end as t
        from friend_requests where from_name = p_old or to_name = p_old
    ) q where f <> t
    on conflict do nothing;
    delete from friend_requests where from_name = p_old or to_name = p_old;

    update chat_messages set user_from = p_new where user_from = p_old;
    update chat_messages set user_to = p_new where user_to = p_old;

    update scores set score = 0, stats = '{}'::jsonb, updated_at = now() where name = p_old;
end;
$$;

-- Amistades: request | accept | decline | cancel | remove
create or replace function bl_friend_action(p_me text, p_pass text, p_action text, p_friend text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
begin
    perform bl_require_auth(p_me, p_pass);
    if p_friend is null or p_friend = p_me then
        raise exception 'amigo no válido' using errcode = '22023';
    end if;
    if p_action = 'request' then
        if not exists (select 1 from scores where name = p_friend) then
            raise exception 'ese lopero no existe' using errcode = '22023';
        end if;
        if exists (select 1 from friend_requests where from_name = p_friend and to_name = p_me) then
            -- Ya te lo había pedido él: queda aceptado directamente.
            delete from friend_requests where from_name = p_friend and to_name = p_me;
            insert into friendships (user_a, user_b) values (least(p_me, p_friend), greatest(p_me, p_friend))
            on conflict do nothing;
        else
            insert into friend_requests (from_name, to_name) values (p_me, p_friend)
            on conflict do nothing;
        end if;
    elsif p_action = 'accept' then
        delete from friend_requests where from_name = p_friend and to_name = p_me;
        if not found then
            raise exception 'no hay solicitud que aceptar' using errcode = '22023';
        end if;
        insert into friendships (user_a, user_b) values (least(p_me, p_friend), greatest(p_me, p_friend))
        on conflict do nothing;
    elsif p_action = 'decline' then
        delete from friend_requests where from_name = p_friend and to_name = p_me;
    elsif p_action = 'cancel' then
        delete from friend_requests where from_name = p_me and to_name = p_friend;
    elsif p_action = 'remove' then
        delete from friendships where user_a = least(p_me, p_friend) and user_b = greatest(p_me, p_friend);
    else
        raise exception 'acción no válida' using errcode = '22023';
    end if;
end;
$$;

-- Leer una conversación privada (los últimos p_limit mensajes, en orden).
create or replace function bl_chat_fetch(p_me text, p_pass text, p_with text, p_limit integer default 200)
returns table (user_from text, user_to text, text text, created_at bigint)
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
    perform bl_require_auth(p_me, p_pass);
    return query
    select m.user_from, m.user_to, m.text, m.created_at from (
        select c.user_from, c.user_to, c.text, c.created_at
        from chat_messages c
        where (c.user_from = p_me and c.user_to = p_with)
           or (c.user_from = p_with and c.user_to = p_me)
        order by c.created_at desc
        limit least(greatest(coalesce(p_limit, 200), 1), 500)
    ) m
    order by m.created_at asc;
end;
$$;

-- Enviar un mensaje (privado o, si eres Lucifer, aviso a todos).
create or replace function bl_chat_send(p_me text, p_pass text, p_to text, p_text text)
returns bigint
language plpgsql security definer
set search_path = public, extensions
as $$
declare
    v_text text := btrim(coalesce(p_text, ''));
    v_now bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
    perform bl_require_auth(p_me, p_pass);
    if length(v_text) = 0 or length(v_text) > 500 then
        raise exception 'mensaje no válido' using errcode = '22023';
    end if;
    if p_to = '__avisos_lucifer__' then
        if p_me <> 'Lucifer' then
            raise exception 'auth' using errcode = '28000', hint = 'Solo Lucifer manda avisos';
        end if;
    elsif p_to is null or p_to = p_me or not exists (select 1 from scores where name = p_to) then
        raise exception 'destinatario no válido' using errcode = '22023';
    end if;
    if exists (select 1 from chat_messages where user_from = p_me and created_at > v_now - 800) then
        raise exception 'despacio' using errcode = '54000', hint = 'Un momento entre mensaje y mensaje';
    end if;
    insert into chat_messages (user_from, user_to, text, created_at) values (p_me, p_to, v_text, v_now);
    return v_now;
end;
$$;

-- Buzón de sugerencias: solo lo lee Lucifer.
create or replace function bl_suggestions_list(p_me text, p_pass text)
returns table (username text, note text, created_at bigint)
language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
    perform bl_require_auth(p_me, p_pass);
    if p_me <> 'Lucifer' then
        raise exception 'auth' using errcode = '28000', hint = 'Solo Lucifer lee las sugerencias';
    end if;
    return query
    select s.username, s.note, s.created_at from suggestions s
    order by s.created_at desc limit 100;
end;
$$;

-- Trigger: cada mensaje privado deja un "ping" (sin texto) para el realtime.
create or replace function bl_chat_ping()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
begin
    if new.user_to <> '__avisos_lucifer__' then
        insert into chat_pings (user_to, user_from, created_at)
        values (new.user_to, new.user_from, new.created_at);
        delete from chat_pings where created_at < new.created_at - 86400000;
    end if;
    return new;
end;
$$;

drop trigger if exists chat_messages_ping on chat_messages;
create trigger chat_messages_ping after insert on chat_messages
    for each row execute function bl_chat_ping();

-- Permisos de las funciones: las internas, cerradas; las de la API, para anon.
revoke all on function bl_auth_ok(text, text) from public, anon, authenticated;
revoke all on function bl_require_auth(text, text) from public, anon, authenticated;
revoke all on function bl_check_name(text) from public, anon, authenticated;
revoke all on function bl_chat_ping() from public, anon, authenticated;

revoke all on function bl_check_login(text, text) from public;
revoke all on function bl_save_player(text, text, bigint, bigint, jsonb) from public;
revoke all on function bl_set_password(text, text, text) from public;
revoke all on function bl_transfer_guest(text, text, text) from public;
revoke all on function bl_friend_action(text, text, text, text) from public;
revoke all on function bl_chat_fetch(text, text, text, integer) from public;
revoke all on function bl_chat_send(text, text, text, text) from public;
revoke all on function bl_suggestions_list(text, text) from public;

grant execute on function bl_check_login(text, text) to anon, authenticated;
grant execute on function bl_save_player(text, text, bigint, bigint, jsonb) to anon, authenticated;
grant execute on function bl_set_password(text, text, text) to anon, authenticated;
grant execute on function bl_transfer_guest(text, text, text) to anon, authenticated;
grant execute on function bl_friend_action(text, text, text, text) to anon, authenticated;
grant execute on function bl_chat_fetch(text, text, text, integer) to anon, authenticated;
grant execute on function bl_chat_send(text, text, text, text) to anon, authenticated;
grant execute on function bl_suggestions_list(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4) TIEMPO REAL: avisos de chat privado (chat_pings)
-- ---------------------------------------------------------------------------
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                       and schemaname = 'public' and tablename = 'chat_pings') then
        alter publication supabase_realtime add table chat_pings;
    end if;
end $$;

commit;
