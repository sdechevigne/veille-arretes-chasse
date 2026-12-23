import re,sys
S=sys.argv[1]
src=open('/home/user/meschasses/supabase/migrations/00000000000000_baseline_prod.sql').read()
out=["create role anon; create role authenticated; create role service_role; create schema if not exists extensions; create schema if not exists auth; create or replace function auth.uid() returns uuid language sql as 'select null::uuid'; create or replace function auth.role() returns text language sql as 'select ''service_role''::text';"]
for t in ['arretes','periodes_chasse','ref_departements','ref_departements_voisins','system_config']:
    out.append(re.search(r'CREATE TABLE public\.%s \([^;]+;'%t,src).group(0))
for m in re.finditer(r'ALTER TABLE ONLY public\.(arretes|periodes_chasse|ref_departements|ref_departements_voisins|system_config)\n\s+ADD CONSTRAINT [^;]+;',src):
    if 'FOREIGN KEY' in m.group(0) and 'periodes_chasse_arrete_id_fkey' not in m.group(0): continue
    out.append(m.group(0))
i=src.index('CREATE FUNCTION public._apply_arrete_core'); tag=re.search(r'\$[A-Za-z_]*\$',src[i:]).group(0)
a=src.index(tag,i); b=src.index(tag,a+len(tag)); out.append(src[i:src.index(';',b)+1])
for fn in ['_deaccent_fr']:
    for m in re.finditer(r'CREATE (OR REPLACE )?FUNCTION public\.%s\('%fn,src):
        i=m.start(); tag=re.search(r'\$[A-Za-z_]*\$',src[i:]).group(0); a=src.index(tag,i); b=src.index(tag,a+len(tag)); out.append(src[i:src.index(';',b)+1])
out.append("""create or replace function public.is_admin() returns boolean language sql as 'select false';
create or replace function public.log_audit_event(p_action_type text, p_resource_type text, p_resource_id uuid, p_description text, p_old_values jsonb DEFAULT NULL, p_new_values jsonb DEFAULT NULL, p_severity text DEFAULT 'MEDIUM', p_reason text DEFAULT NULL) returns void language sql as 'select';
create or replace function public.log_audit_event(p_action_type text, p_resource_type text, p_resource_id text, p_description text, p_old_values jsonb DEFAULT NULL, p_new_values jsonb DEFAULT NULL, p_severity text DEFAULT 'MEDIUM', p_reason text DEFAULT NULL, p_context jsonb DEFAULT NULL, p_user_agent text DEFAULT NULL) returns void language sql as 'select';
create or replace function public.set_updated_at_arretes() returns trigger language plpgsql as $f$ begin new.updated_at := now(); return new; end $f$;""")
open(S+'/pg/socle.sql','w').write('\n\n'.join(out)+'\n')
