# Étape 4 : rejoue chaque proposition lue dans la vraie fonction de la base (copie locale), mode observation.
import json,glob,os,subprocess,sys,uuid,hashlib
S=sys.argv[1]
def sql(q):
    r=subprocess.run(['psql','-h','/tmp','-p','54398','-U','postgres','-v','ON_ERROR_STOP=1','-q','-At'],input=q,capture_output=True,text=True)
    return r.returncode,r.stdout.strip(),r.stderr.strip()
lit=lambda s:"'"+s.replace("'","''")+"'"
for f in sorted(glob.glob(S+'/e2e/passages/*/*.json')):
    if f.endswith('.rpc.json'): continue
    cible=f[:-5]+'.rpc.json'
    if os.path.exists(cible): continue
    j=json.load(open(f)); p=j.get('proposition')
    if not p: continue
    prep=json.load(open(f"{S}/e2e/docs/{j['dep']}.json"))['document']
    did=str(uuid.uuid4()); sha=hashlib.sha256((f).encode()).hexdigest()
    for k in ('id','decision','annulee_le','created_at'): p.pop(k,None)
    p['document_id']=did
    c,o,e=sql(f"insert into arretes_documents(id,departement,saison,url,sha256,type_detecte,statut_traitement,qualite_texte) values ('{did}',{lit(j['dep'])},{lit(p['saison'])},{lit(prep['url'].replace('http://','https://'))},'{sha}',{lit(prep['type_detecte'])},'a_lire',{lit(prep['qualite_texte'])}); select updated_at from arretes where departement={lit(j['dep'])} and saison={lit(p['saison'])} and type_arrete='prefectoral_general';")
    if c: json.dump({'erreur':e},open(cible,'w')); print(j['dep'],'ERREUR doc',e[:200]); continue
    if p.get('mode')=='difference': p['base_arrete_maj']=o or None
    c,o,e=sql(f"select public.robot_soumettre_proposition({lit(json.dumps(p,ensure_ascii=False))}::jsonb);")
    r={'erreur':e} if c else json.loads(o)
    json.dump(r,open(cible,'w'),ensure_ascii=False,indent=1)
    ctl=r.get('controles',{})
    print(j['dep'],os.path.basename(os.path.dirname(f)),r.get('decision'),' '.join(f"{k}={v.get('statut')}" for k,v in sorted(ctl.items())),(r.get('motif') or r.get('erreur') or '')[:150],sep='\t')
