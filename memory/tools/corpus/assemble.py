"""Write the ground truth and source lines for the fillable forms.

For each slug: reads work/cls/<slug>.json (blanks with kind and the flattened page's visual), work/orig/<slug>.json and
work/flat/<slug>.json (extractor dumps of the original and the flattened copy), checks the flattened copy (no widgets
left, same page sizes), and writes gt/<slug>.json. With --sources it also appends one line per form to sources.jsonl,
skipping slugs already listed there (other agents append to the same file).

Rules: signature blanks whose page shows nothing are dropped (a signature widget that draws nothing); a widget lying on
top of an earlier one of the same kind (IoU > 0.9) is dropped as a duplicate. 'who' is 'applicant' except inside the
sections listed in WHO (office use, employer, requester, representative, health care provider).

usage: python3 -I assemble.py <corpus_dir> [--sources] [slug ...]
"""
import glob
import json
import os
import re
import statistics
import sys
from collections import Counter

ROOT = sys.argv[1]
WRITE_SOURCES = '--sources' in sys.argv
ONLY = [a for a in sys.argv[2:] if not a.startswith('--')]

URLS = {
    'irs-w9': 'https://www.irs.gov/pub/irs-pdf/fw9.pdf',
    'irs-w4': 'https://www.irs.gov/pub/irs-pdf/fw4.pdf',
    'irs-4506t': 'https://www.irs.gov/pub/irs-pdf/f4506t.pdf',
    'irs-ss4': 'https://www.irs.gov/pub/irs-pdf/fss4.pdf',
    'irs-8822': 'https://www.irs.gov/pub/irs-pdf/f8822.pdf',
    'irs-w8ben': 'https://www.irs.gov/pub/irs-pdf/fw8ben.pdf',
    'irs-2848': 'https://www.irs.gov/pub/irs-pdf/f2848.pdf',
    'dol-wh380e': 'https://www.dol.gov/sites/dolgov/files/WHD/legacy/files/WH-380-E.pdf',
    'dol-wh347': 'https://www.kansascommerce.gov/wp-content/uploads/2025/05/WH-347-Payroll-Form-Fillable.pdf',
    'sf95': 'https://www.moed.uscourts.gov/sites/moed/files/documents/forms/sf-0095.pdf',
    'ca-de4': 'https://edd.ca.gov/siteassets/files/pdf_pub_ctr/de4.pdf',
    'ny-it2104': 'https://www.tax.ny.gov/pdf/current_forms/it/it2104_fill_in.pdf',
    'tx-resale-01339': 'https://comptroller.texas.gov/forms/01-339.pdf',
    'ny-mv82': 'https://dmv.ny.gov/forms/mv82.pdf',
    'ca-sc100': 'https://courts.ca.gov/sites/default/files/courts/default/2024-11/sc100.pdf',
    'ca-mc030': 'https://courts.ca.gov/sites/default/files/courts/default/2024-11/mc030.pdf',
    'dd-direct-mn': 'https://mn.gov/mmb/assets/Direct%20Deposit%20Form_tcm1059-743780.pdf',
    'emp-app-braham': 'https://brahammn.gov/vertical/sites/%7B7EC913ED-A65B-4E08-A2EF-E535A7854808%7D/uploads/Employment_Application_Fillable.pdf',
    'rental-app-boston': 'https://www.boston.gov/sites/default/files/metrolist_pdf/2020/07/newrental-application-2021.pdf',
    'rental-app-platteville': 'https://www.platteville.org/sites/default/files/fileattachments/community_development/page/316/housing_authority_blank_application.pdf',
    'vendor-kennesaw': 'https://campus.kennesaw.edu/offices-services/fiscal-services/accounting-operations/vendor-registration/docs/supplier-information-form.pdf',
    'vendor-case': 'https://case.edu/procurement/sites/default/files/2026-05/Supplier%20Information%20Form%20rev%20May%202026.pdf',
    'claim-bcbsm': 'https://www.bcbsm.com/content/dam/microsites/medicare/documents/medical-claim-form-ppo.pdf',
    'claim-hmsa': 'https://www.hmsa.com/content/assets/hmsa-member-claim-form.pdf',
    'claim-selecthealth': 'https://selecthealth.org/content/dam/selecthealth/forms/common/claim-reimbursement-form.pdf',
    'intake-smartsheet': 'https://www.smartsheet.com/sites/default/files/2023-07/IC-Patient-Intake-Form-10851_PDF.pdf',
    'sba-413': 'https://cdn.www.sba.gov/app/uploads/2025/02/23230710/SBAForm413.pdf?download=1',
    'ferpa-uconn': 'https://mba.business.uconn.edu/wp-content/uploads/sites/3633/2023/02/Fillable-FERPA-Release.pdf',
    'lic-mn-licensure': 'https://mn.gov/boards/assets/1-Fillable%20Application%20for%20Licensure%202026%20CBC%20Fees%20Update_tcm21-354767.pdf',
    'lic-ca-chiro': 'https://www.chiro.ca.gov/forms_pubs/chiro_app.pdf',
    'cms1500-kaiser': 'https://healthy.kaiserpermanente.org/content/dam/kporg/final/documents/community-providers/hi/ever/cms-claims-form.pdf',
    'ca-dwc1': 'http://www.dir.ca.gov/dwc/DWCForm1.pdf',
    'credit-app-ecoenclose': 'https://ecoenclose.com/content/vspfiles/downloadables/EcoEnclose%20-%202023%20Credit%20Application%20-%20Net%2030.Editable.pdf',
    'lease-ga-hud911': 'https://dca.georgia.gov/document/forms/07hud911modelleasefillableupdated2020pdf/download',
}

TITLES = {
    'ca-de4': "Employee's Withholding Allowance Certificate (California DE 4)",
    'ca-dwc1': "Workers' Compensation Claim Form (DWC 1) & Notice of Potential Eligibility (California)",
    'ca-mc030': 'Declaration (California Judicial Council MC-030)',
    'ca-sc100': "Plaintiff's Claim and ORDER to Go to Small Claims Court (California SC-100)",
    'claim-bcbsm': 'Member Reimbursement Form (BCBSM Medicare Plus Blue PPO medical claim)',
    'claim-hmsa': 'Member Claim Form (HMSA)',
    'claim-selecthealth': 'Claim Reimbursement Form (SelectHealth)',
    'cms1500-kaiser': 'Health Insurance Claim Form (CMS-1500 style, Kaiser Permanente Hawaii)',
    'credit-app-ecoenclose': 'Credit Application for Net 30 Terms (EcoEnclose)',
    'dd-direct-mn': 'Direct Deposit Change Form (State of Minnesota MMB)',
    'dol-wh347': 'Davis-Bacon and Related Acts Weekly Certified Payroll Form (DOL WH-347)',
    'dol-wh380e': "Certification of Health Care Provider for Employee's Serious Health Condition (DOL WH-380-E)",
    'emp-app-braham': 'Application for Employment (City of Braham, MN)',
    'ferpa-uconn': 'FERPA Consent to Release Form (UConn)',
    'intake-smartsheet': 'Patient Intake Form Template (Smartsheet)',
    'irs-2848': 'Form 2848 Power of Attorney and Declaration of Representative (IRS)',
    'irs-4506t': 'Form 4506-T Request for Transcript of Tax Return (IRS)',
    'irs-8822': 'Form 8822 Change of Address (IRS)',
    'irs-ss4': 'Form SS-4 Application for Employer Identification Number (IRS)',
    'irs-w4': "Form W-4 Employee's Withholding Certificate (IRS)",
    'irs-w8ben': 'Form W-8BEN Certificate of Foreign Status of Beneficial Owner (IRS)',
    'irs-w9': 'Form W-9 Request for Taxpayer Identification Number and Certification (IRS)',
    'lease-ga-hud911': '811 Project Rental Assistance Demonstration Lease, HUD-92236-PRA model lease (Georgia DCA)',
    'lic-ca-chiro': 'Application for a License to Practice Chiropractic (California Board of Chiropractic Examiners)',
    'lic-mn-licensure': 'Standard License Application (Minnesota board)',
    'ny-it2104': "IT-2104 Employee's Withholding Allowance Certificate (New York State)",
    'ny-mv82': 'MV-82 Vehicle Registration/Title Application (New York DMV)',
    'rental-app-boston': 'Rental Application (City of Boston Metrolist)',
    'rental-app-platteville': 'Housing Authority Application / Re-certification Paperwork (City of Platteville)',
    'sba-413': 'SBA Form 413 Personal Financial Statement',
    'sf95': 'SF-95 Claim for Damage, Injury, or Death',
    'tx-resale-01339': 'Texas Sales and Use Tax Resale Certificate (Form 01-339)',
    'vendor-case': 'Supplier Information Form (Case Western Reserve University)',
    'vendor-kennesaw': 'Supplier Information Form (Kennesaw State University)',
}

# Layout traits a reader would name that the blanks alone do not show.
EXTRA_LAYOUTS = {
    'ca-dwc1': ['bilingual', 'instructions-pages'],
    'ca-mc030': ['court-caption-header', 'borderless-fields-in-cells'],
    'ca-sc100': ['court-caption-header'],
    'cms1500-kaiser': ['dense-grid', 'checkbox-without-box', 'tiny-captions'],
    'dol-wh347': ['rotated-headers', 'repeated-rows'],
    'dol-wh380e': ['multi-party-sections'],
    'emp-app-braham': ['repeated-blocks'],
    'ferpa-uconn': ['borderless-fields'],
    'irs-2848': ['borderless-fields-in-cells', 'repeated-blocks'],
    'lease-ga-hud911': ['inline-blanks-in-text', 'monospace-font', 'dense-terms'],
    'lic-ca-chiro': ['checkbox-without-box', 'yes-no-rows'],
    'ny-mv82': ['glyph-checkboxes', 'office-use-sections', 'date-tick-boxes'],
    'rental-app-boston': ['instructions-pages', 'office-use-sections'],
    'rental-app-platteville': ['office-use-sections', 'repeated-rows'],
    'sba-413': ['tables', 'repeated-rows'],
    'vendor-case': ['instructions-pages'],
    'intake-smartsheet': ['non-letter-page-size'],
}

# (page, x0, x1, y0, y1) in pt, top-left origin -> who fills it, for sections meant for someone else.
BIG = 1e9
WHO = {
    'irs-w4': [((1, 0, BIG, 718, BIG), 'employer')],
    'ca-de4': [((1, 0, BIG, 436, BIG), 'employer')],
    'ny-it2104': [((1, 0, BIG, 410, BIG), 'employer')],
    'ca-dwc1': [((4, 0, BIG, 505, BIG), 'employer')],
    'irs-w9': [((1, 385, BIG, 278, 330), 'requester')],
    'vendor-case': [((3, 0, BIG, 0, 110), 'requester')],
    'irs-2848': [((2, 0, BIG, 290, BIG), 'representative')],
    'dol-wh380e': [((1, 0, BIG, 183, 594), 'employer'), ((1, 0, BIG, 594, BIG), 'provider'),
                   ((2, 0, BIG, 0, BIG), 'provider'), ((3, 0, BIG, 0, BIG), 'provider'), ((4, 0, BIG, 0, BIG), 'provider')],
    'dd-direct-mn': [((4, 0, BIG, 0, BIG), 'office')],
    'rental-app-boston': [((3, 425, BIG, 0, 105), 'office')],
    'rental-app-platteville': [((8, 0, BIG, 676, BIG), 'office'), ((11, 0, BIG, 642, BIG), 'office')],
}


def who_of(slug, page, r):
    cx, cy = r['x'] + r['w'] / 2, r['y'] + r['h'] / 2
    for (p, x0, x1, y0, y1), who in WHO.get(slug, []):
        if p == page and x0 <= cx <= x1 and y0 <= cy <= y1:
            return who
    return 'applicant'


def iou(a, b):
    ix = max(0.0, min(a['x'] + a['w'], b['x'] + b['w']) - max(a['x'], b['x']))
    iy = max(0.0, min(a['y'] + a['h'], b['y'] + b['h']) - max(a['y'], b['y']))
    inter = ix * iy
    u = a['w'] * a['h'] + b['w'] * b['h'] - inter
    return inter / u if u > 0 else 0.0


def layouts_of(slug, blanks, raw_blanks, pages):
    tags = []
    vis = Counter(b['visual'] for b in blanks)
    kinds = Counter(b['kind'] for b in blanks)
    if any(rb['f'].get('bottom') == 'under' and rb['visual'] == 'line' for rb in raw_blanks):
        tags.append('underscore-lines')
    if any(rb['f'].get('bottom') in ('rule', 'pix') and rb['visual'] == 'line' for rb in raw_blanks):
        tags.append('drawn-lines')
    if vis['box']:
        tags.append('boxes')
    if vis['comb']:
        tags.append('comb-boxes')
    if any(b['kind'] == 'check' and b['visual'] == 'check' for b in blanks):
        tags.append('checkboxes')
    if kinds['radio']:
        tags.append('radio-groups')
    if kinds['select']:
        tags.append('dropdowns')
    if kinds['multiline']:
        tags.append('multiline')
    if kinds['signature']:
        tags.append('signature-fields')
    if vis['none'] >= 3:
        tags.append('fields-without-visual-cue')
    if any(set(rb['flags']) & {'shade', 'fill'} for rb in raw_blanks):
        tags.append('shaded-fields')
    # rows: blanks whose vertical centres agree within 3 pt on one page
    rows = Counter((b['page'], round((b['rect']['y'] + b['rect']['h'] / 2) / 3)) for b in blanks if b['kind'] not in ('check', 'radio'))
    boxrows = Counter((b['page'], round((b['rect']['y'] + b['rect']['h'] / 2) / 3)) for b in blanks if b['visual'] == 'box')
    if sum(1 for v in boxrows.values() if v >= 4) >= 3:
        tags.append('table-grid')
    if sum(1 for v in rows.values() if v >= 2) >= 5:
        tags.append('multi-column')
    sizes = [g['size'] for p in pages for g in p['segments'] if g['text'].strip()]
    if sizes and statistics.median(sizes) < 8:
        tags.append('small-font')
    if any(p['width'] > p['height'] for p in pages):
        tags.append('landscape')
    if any(abs(p['width'] - 595.3) < 3 and abs(p['height'] - 841.9) < 3 for p in pages):
        tags.append('a4')
    if len(pages) > 1:
        tags.append('multi-page')
    return tags + [t for t in EXTRA_LAYOUTS.get(slug, []) if t not in tags]


def main():
    slugs = ONLY or sorted(os.path.basename(p)[:-5] for p in glob.glob(f'{ROOT}/work/cls/*.json'))
    os.makedirs(f'{ROOT}/gt', exist_ok=True)
    listed = set()
    if os.path.exists(f'{ROOT}/sources.jsonl'):
        for line in open(f'{ROOT}/sources.jsonl'):
            line = line.strip()
            if line:
                listed.add(json.loads(line).get('slug'))
    out_lines = []
    report = []
    for slug in slugs:
        cls = json.load(open(f'{ROOT}/work/cls/{slug}.json'))
        orig = json.load(open(f'{ROOT}/work/orig/{slug}.json'))
        flat = json.load(open(f'{ROOT}/work/flat/{slug}.json'))
        # the flattened copy: same pages, nothing fillable left
        assert len(orig['pages']) == len(flat['pages']), slug
        for a, b in zip(orig['pages'], flat['pages']):
            assert abs(a['width'] - b['width']) < 0.01 and abs(a['height'] - b['height']) < 0.01, (slug, a['page'])
        assert not flat['widgets'] and not flat['raw'], (slug, len(flat['widgets']), len(flat['raw']))
        kept, raw_kept, dropped = [], [], Counter()
        for rb in sorted(cls['blanks'], key=lambda b: (b['page'], b['rect']['y'], b['rect']['x'])):
            if rb['kind'] == 'signature' and rb['visual'] == 'none':
                dropped['signature-draws-nothing'] += 1
                continue
            if any(k['page'] == rb['page'] and k['kind'] == rb['kind'] and iou(k['rect'], rb['rect']) > 0.9 for k in kept):
                dropped['duplicate'] += 1
                continue
            r = {k: round(v, 1) for k, v in rb['rect'].items()}
            b = {'page': rb['page'], 'rect': r, 'kind': rb['kind'], 'name': rb['name'], 'tooltip': rb['tooltip'],
                 'visual': rb['visual'], 'who': who_of(slug, rb['page'], rb['rect'])}
            if rb['kind'] in ('check', 'radio') and rb.get('exportValue'):
                b['option'] = rb['exportValue']
            if rb.get('maxLength'):
                b['maxLength'] = rb['maxLength']
            kept.append(b)
            raw_kept.append(rb)
        gt = {'file': slug, 'family': 'fillable', 'pdf': f'{ROOT}/flat/{slug}.pdf', 'original': f'{ROOT}/raw/{slug}/form.pdf',
              'blanks': kept}
        json.dump(gt, open(f'{ROOT}/gt/{slug}.json', 'w'), indent=1)
        lay = layouts_of(slug, kept, raw_kept, flat['pages'])
        visible_fields = sum(1 for b in kept if b['kind'] in ('text', 'multiline', 'comb', 'check'))
        report.append({'slug': slug, 'pages': len(flat['pages']), 'blanks': len(kept), 'layouts': lay,
                       'visual': dict(Counter(b['visual'] for b in kept)), 'who': dict(Counter(b['who'] for b in kept)),
                       'dropped': dict(dropped), 'skipped': cls['skipped'], 'textOrCheck': visible_fields})
        if slug not in listed:
            out_lines.append({'slug': slug, 'family': 'fillable', 'url': URLS[slug], 'title': TITLES[slug],
                              'pages': len(flat['pages']), 'widgets': len(orig['widgets']), 'blanks': len(kept),
                              'allWidgets': len(orig['raw']), 'layouts': lay})
        # image-only copy: same blanks, the page is a 200 dpi gray picture of the flattened copy
        scan_pdf = f'{ROOT}/scan/{slug}.pdf'
        if os.path.exists(scan_pdf):
            sdump = json.load(open(f'{ROOT}/work/scandump/{slug}.json'))
            assert len(sdump['pages']) == len(flat['pages']) and not sdump['widgets'], slug
            assert all(not p['segments'] for p in sdump['pages']), slug
            for a, b in zip(sdump['pages'], flat['pages']):
                assert abs(a['width'] - b['width']) < 0.01 and abs(a['height'] - b['height']) < 0.01, (slug, a['page'])
            sgt = {'file': f'{slug}-scan', 'family': 'scan', 'pdf': scan_pdf, 'original': f'{ROOT}/raw/{slug}/form.pdf',
                   'flat': f'{ROOT}/flat/{slug}.pdf', 'blanks': kept}
            json.dump(sgt, open(f'{ROOT}/gt/{slug}-scan.json', 'w'), indent=1)
            slay = lay + ['image-only', 'scan-200dpi-gray']
            report.append({'slug': f'{slug}-scan', 'pages': len(flat['pages']), 'blanks': len(kept), 'layouts': slay,
                           'visual': {}, 'who': {}, 'dropped': {}, 'skipped': {}, 'textOrCheck': visible_fields})
            if f'{slug}-scan' not in listed:
                out_lines.append({'slug': f'{slug}-scan', 'family': 'scan', 'url': URLS[slug],
                                  'title': TITLES[slug] + ' - image-only copy (flattened, rendered at 200 dpi gray)',
                                  'pages': len(flat['pages']), 'widgets': 0, 'blanks': len(kept), 'from': slug, 'layouts': slay})
    if WRITE_SOURCES and out_lines:
        with open(f'{ROOT}/sources.jsonl', 'a') as fh:
            for line in out_lines:
                fh.write(json.dumps(line) + '\n')
    json.dump(report, open(f'{ROOT}/work/assemble-report.json', 'w'), indent=1)
    for r in report:
        print(r['slug'], r['pages'], r['blanks'], r['visual'], r['who'], r['dropped'], r['skipped'], r['textOrCheck'])
        print('   ', ', '.join(r['layouts']))
    print('sources lines', 'appended' if WRITE_SOURCES else 'pending', len(out_lines))


main()
