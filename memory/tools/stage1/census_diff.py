# usage: census_diff.py <a> <b>  — compares two census folders under $OLD (written by sync_census.sh): steps lost
# and gained, and fields whose kind, title, caption, section, box or other-party mark changed. Titles of files with
# 'signed' in their name are not printed.
import json,glob,os,sys
OLD=os.environ.get('OLD','/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad')
a_dir=sys.argv[1]; b_dir=sys.argv[2]
tot=0; ntitle=0
for p in sorted(glob.glob(f'{OLD}/{a_dir}/*.json')):
    a=json.load(open(p)); b=json.load(open(p.replace(a_dir,b_dir)))
    name=a['file']
    A={f['id']:f for f in a['fields']}; B={f['id']:f for f in b['fields']}
    if a['count']!=b['count'] or set(A)!=set(B): print('!! FIELD SET CHANGED',name,a['count'],b['count'])
    lost=[A[i] for i in A if A[i]['step'] is not None and (i not in B or B[i]['step'] is None)]
    gained=[B[i] for i in B if B[i]['step'] is not None and (i not in A or A[i]['step'] is None)]
    keys=('kind','label','caption','section','title','confidence','other','x','y','w','h','filled','blockId','source')
    changed=[(A[i],B[i]) for i in A if i in B and any(A[i][k]!=B[i][k] for k in keys)]
    if lost or gained or changed:
        print(f"== {name}: fields {a['count']} -> {b['count']}, steps {a['steps']} -> {b['steps']}")
        hide='signed' in name
        for f in lost: print('   - no longer a step:', f['id'], f['kind'], 'p%d'%f['page'], '' if hide else repr(f['title'])); tot+=1
        for f in gained: print('   + new step:', f['id'], f['kind'], '' if hide else repr(f['title']))
        for x,y in changed:
            d={k:(x[k],y[k]) for k in keys if x[k]!=y[k]}
            if set(d)-{'other'}: ntitle+=1
            print('   ~', x['id'], x['kind'], sorted(d) if hide else d)
print('steps removed in total:',tot,'| fields changed beyond the other-party mark:',ntitle)
