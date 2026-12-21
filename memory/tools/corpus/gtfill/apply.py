"""Apply a reviewed spec to a fillable form's widget ground truth, in place.

usage: python3 -I apply.py <slug> [--dry]
reads  work/gtfill/backup/<slug>.json (the ground truth as it was before review: blank indexes in the spec refer to it)
       tools/gtfill/spec/<slug>.py   (DROP {i: reason}, VISUAL {i: visual}, CAP {i: (caption, context)},
                                      SECTIONS {page: [(y_from, section), ...]}, SECTION {i: section}, NOTE {i: text})
writes gt/<slug>.json (blanks kept in order, with caption/context/section after kind; visual fixed) and, when it exists,
       gt/<slug>-scan.json (same blanks), plus work/gtfill/log/<slug>.json (what was dropped/changed and why).
A blank's section is the last SECTIONS entry on its page whose y_from <= the rect's top (+ SECTION overrides).
"""
import json
import os
import runpy
import sys

ROOT = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
VISUALS = {'line', 'box', 'comb', 'check', 'none'}


def main():
    slug = sys.argv[1]
    dry = '--dry' in sys.argv
    spec = runpy.run_path(f'{ROOT}/tools/gtfill/spec/{slug}.py')
    src = json.load(open(f'{ROOT}/work/gtfill/backup/{slug}.json'))
    blanks = src['blanks']
    n = len(blanks)
    DROP = spec.get('DROP', {})
    VIS = spec.get('VISUAL', {})
    CAP = spec.get('CAP', {})
    SECS = spec.get('SECTIONS', {})
    SEC1 = spec.get('SECTION', {})
    NOTE = spec.get('NOTE', {})
    for d in (DROP, VIS, CAP, SEC1, NOTE):
        bad = [k for k in d if not (isinstance(k, int) and 0 <= k < n)]
        assert not bad, f'bad index {bad}'
    missing = [i for i in range(n) if i not in DROP and i not in CAP]
    assert not missing, f'no caption for {missing}'
    both = [i for i in DROP if i in CAP]
    assert not both, f'dropped and captioned {both}'
    for i, v in VIS.items():
        assert v in VISUALS, (i, v)
    out, log = [], {'slug': slug, 'before': n, 'dropped': [], 'visual': [], 'notes': []}
    for i, b in enumerate(blanks):
        if i in DROP:
            log['dropped'].append({'i': i, 'reason': DROP[i], 'page': b['page'], 'rect': b['rect'], 'name': b.get('name')})
            continue
        cap, ctx = CAP[i]
        assert cap is None or (isinstance(cap, str) and cap.strip() == cap and cap), (i, cap)
        assert ctx is None or (isinstance(ctx, str) and ctx.strip() == ctx and ctx), (i, ctx)
        sec = None
        for y0, s in sorted(SECS.get(b['page'], []), key=lambda t: t[0]):
            if b['rect']['y'] + 0.5 >= y0:
                sec = s
        sec = SEC1.get(i, sec)
        nb = {}
        for k, v in b.items():
            if k in ('caption', 'context', 'section'):
                continue
            nb[k] = v
            if k == 'kind':
                nb['caption'] = cap
                nb['context'] = ctx
                nb['section'] = sec
        if i in VIS and VIS[i] != b.get('visual'):
            log['visual'].append({'i': i, 'from': b.get('visual'), 'to': VIS[i]})
            nb['visual'] = VIS[i]
        if i in NOTE:
            log['notes'].append({'i': i, 'note': NOTE[i]})
        out.append(nb)
    log['after'] = len(out)
    log['captions'] = sum(1 for b in out if b['caption'])
    gt = dict(src)
    gt['blanks'] = out
    gt['reviewed'] = {'by': 'gtfill', 'against': 'flattened page renders (110 dpi)', 'dropped': len(log['dropped']),
                      'visualFixed': len(log['visual'])}
    os.makedirs(f'{ROOT}/work/gtfill/log', exist_ok=True)
    if not dry:
        json.dump(gt, open(f'{ROOT}/gt/{slug}.json', 'w'), indent=1)
        sp = f'{ROOT}/gt/{slug}-scan.json'
        if os.path.exists(sp):
            sgt = json.load(open(sp))
            sgt['blanks'] = out
            sgt['reviewed'] = gt['reviewed']
            json.dump(sgt, open(sp, 'w'), indent=1)
            log['scan'] = True
        json.dump(log, open(f'{ROOT}/work/gtfill/log/{slug}.json', 'w'), indent=1)
    print(f"{slug}: {n} -> {len(out)} kept, dropped {len(log['dropped'])}, visual fixed {len(log['visual'])}, "
          f"captions {log['captions']}/{len(out)}, sections {sum(1 for b in out if b['section'])}, "
          f"contexts {sum(1 for b in out if b['context'])}{' (+scan)' if log.get('scan') else ''}{' DRY' if dry else ''}")


main()
