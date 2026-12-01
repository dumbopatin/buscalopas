-- ============================================================================
-- BUSCALOPAS — DESHACER el blindaje (vuelve a los permisos abiertos de antes)
-- ============================================================================
-- Solo si el juego nuevo da problemas y hay que volver a la versión anterior
-- de game.js. Ejecutar en SQL Editor > New query > Run, y después publicar
-- la versión anterior del juego (la que leía/escribía las tablas directamente).
--
-- OJO: restaura las contraseñas guardadas en scores_pass_backup (las de antes
-- del blindaje). Quien haya CAMBIADO su contraseña después tendrá otra vez la
-- antigua; quien se haya REGISTRADO después se queda sin contraseña (como
-- invitado) y tendrá que volver a crearla.
-- ============================================================================

begin;

-- Contraseñas: de bcrypt al hash SHA-256 de antes.
update scores s set pass = b.pass
from scores_pass_backup b
where s.name = b.name;
update scores set pass = null where pass like '$2%';

-- Funciones y trigger nuevos fuera.
drop trigger if exists chat_messages_ping on chat_messages;
drop function if exists bl_chat_ping();
drop function if exists bl_check_login(text, text);
drop function if exists bl_save_player(text, text, bigint, bigint, jsonb);
drop function if exists bl_set_password(text, text, text);
drop function if exists bl_transfer_guest(text, text, text);
drop function if exists bl_friend_action(text, text, text, text);
drop function if exists bl_chat_fetch(text, text, text, integer);
drop function if exists bl_chat_send(text, text, text, text);
drop function if exists bl_suggestions_list(text, text);
drop function if exists bl_require_auth(text, text);
drop function if exists bl_auth_ok(text, text);
drop function if exists bl_check_name(text);

do $$
begin
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
               and schemaname = 'public' and tablename = 'chat_pings') then
        alter publication supabase_realtime drop table chat_pings;
    end if;
end $$;
drop table if exists chat_pings;

alter table scores drop column if exists has_pass;

-- Permisos abiertos como en dev/supabase.sql.
grant all on scores, friendships, friend_requests, chat_messages, notes, suggestions to anon, authenticated;

drop policy if exists "read_scores" on scores;
create policy "read_scores" on scores for select using (true);
drop policy if exists "insert_scores" on scores;
create policy "insert_scores" on scores for insert with check (true);
drop policy if exists "update_scores" on scores;
create policy "update_scores" on scores for update using (true) with check (true);

drop policy if exists "read_friendships" on friendships;
drop policy if exists "all_friendships" on friendships;
create policy "all_friendships" on friendships for all using (true) with check (true);

drop policy if exists "read_friend_requests" on friend_requests;
drop policy if exists "all_friend_requests" on friend_requests;
create policy "all_friend_requests" on friend_requests for all using (true) with check (true);

drop policy if exists "read_broadcast" on chat_messages;
drop policy if exists "all_chat_messages" on chat_messages;
create policy "all_chat_messages" on chat_messages for all using (true) with check (true);

drop policy if exists "all_notes" on notes;
create policy "all_notes" on notes for all using (true) with check (true);

drop policy if exists "insert_suggestions" on suggestions;
drop policy if exists "all_suggestions" on suggestions;
create policy "all_suggestions" on suggestions for all using (true) with check (true);

commit;
