import json,glob,os,sys,collections
S='/tmp/claude-0/s/443659817958/scratchpad'
cal=json.load(open('/home/user/meschasses-landing/src/data/calendrier-chasse.json'))['departements']
P=os.environ.get('ESSAI_PASSAGES','p1,p2,p3').split(',')
def cle(p): return (p['espece_code'],p['date_ouverture'],p['date_fermeture'],p.get('mode_chasse'))
def dates(p): return (p['espece_code'],p['date_ouverture'],p['date_fermeture'])
lignes=[];tot=collections.Counter()
for d in sorted(cal):
    prep=f'{S}/e2e/docs/{d}.json'
    if not os.path.exists(prep): lignes.append((d,'pas préparé'));tot['pas_prepare']+=1;continue
    pj=json.load(open(prep)); doc=pj.get('document')
    if not doc: tot['telechargement_echec']+=1; lignes.append((d,'téléchargement',str(pj.get('http',{}).get('statut')),(pj.get('http',{}).get('erreur') or '')[:40]));continue
    if doc['statut_traitement']!='a_lire': tot['mecanique_'+doc['statut_traitement']]+=1; lignes.append((d,'mécanique',doc['statut_traitement'],doc.get('type_detecte') or '',(doc.get('erreur') or '')[:60]));continue
    pub=set((e['code'],p['dateOuverture'],p['dateFermeture']) for e in cal[d]['especes'] for p in e['periodes'])
    ens=[];dec=[];stat=[]
    for p in P:
        f=f'{S}/e2e/passages/{p}/{d}.json'
        if not os.path.exists(f): ens.append(None);dec.append('-');stat.append('-');continue
        j=json.load(open(f)); pr=j.get('proposition'); stat.append(j['statut'])
        ens.append(set(dates(x) for x in pr['payload']['periodes']) if pr else None)
        r=f[:-5]+'.rpc.json'
        if pr and os.path.exists(r):
            rj=json.load(open(r)); c=rj.get('controles',{})
            dec.append((rj.get('decision') or 'ERR')+':'+''.join(k[1] for k in sorted(c) if c[k].get('statut')=='bloquant'))
        else: dec.append('sans proposition' if not pr else '?')
    lus=[e for e in ens if e is not None]
    tot['lisibles']+=1
    if len(lus)==len(P): 
        ident=all(e==lus[0] for e in lus); tot['3_lectures']+=1; tot['identiques']+=ident
        inter=set.intersection(*lus); union=set.union(*lus)
        stab=len(inter)/len(union) if union else 1
    else: ident=None; inter=set.intersection(*lus) if lus else set(); union=set.union(*lus) if lus else set(); stab=None
    exact=[len(e&pub) for e in lus]
    lignes.append((d,doc['qualite_texte'],'/'.join(str(len(e)) if e is not None else 'x' for e in ens),'ident' if ident else ('diff' if ident is False else 'incomplet'),f'{stab:.2f}' if stab is not None else '',f'pub={len(pub)}',f'retrouvées={"/".join(map(str,exact))}',' '.join(dec)))
    for x in dec: tot['dec_'+x.split(':')[0]]+=1
for l in lignes: print('\t'.join(l))
print(dict(tot))
