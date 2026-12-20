# Append printed-family entries to corpus/sources.jsonl (URLs from cand/round*.txt, pages from pagedump). Run: python3 -I printed_sources.py <SP>
import json, os, sys, glob
sp = sys.argv[1]; c = os.path.join(sp, 'corpus')
urls = {}
for f in sorted(glob.glob(os.path.join(c, 'cand', 'round*.txt'))):
    for line in open(f):
        parts = line.split()
        if len(parts) >= 2 and parts[0].startswith('pr-'):
            urls[parts[0]] = parts[1]
META = [
 ('pr-credit-hpd', 'Hi-Performance Designs confidential credit (dealer) application', ['cover-letter-page', 'boxed-cells-caption-top-left', 'small-italic-captions', 'shaded-cells', 'signature-table', 'inline-blanks']),
 ('pr-emp-canaan', 'Regency Hotel Management application for employment', ['lines-caption-left', 'yes-no-drawn-boxes', 'header-bar-tables', 'short-underscore-choices', 'office-use-shaded', 'caption-under-line']),
 ('pr-vendor-osuipc', 'Ohio State University vendor setup form (IRS substitute W-9)', ['boxed-cells-caption-top-left', 'checkbox-drawn', 'circle-radio-drawn', 'comb-boxes', 'date-slashes', 'shaded-section-bars']),
 ('pr-med-racgp', 'RACGP sample new patient registration form', ['boxes-caption-above', 'checkbox-drawn', 'date-slash-boxes', 'phone-area-code-boxes', 'diagonal-watermark', 'crop-marks', 'tinted-background']),
 ('pr-rental-irpc0f9', 'RE/MAX Rental Resources rental application', ['lines-caption-left', 'checkbox-vertical-yes-no', 'repeated-rows', 'instructions-page', 'inline-blanks', 'caption-under-line']),
 ('pr-med-baycare', 'BayCare Medical Group patient registration form', ['underscores-caption-left', 'two-column', 'checkbox-glyph', 'date-slashes']),
 ('pr-med-inova', 'Inova Physician Services patient registration form', ['underscores-caption-left', 'checkbox-drawn', 'dense-single-page', 'boxed-sections', 'patient-label-box']),
 ('pr-coa-irs1995', 'IRS Form 8822 Change of Address (Rev. May 1995)', ['boxed-rows-caption-top-left', 'checkbox-drawn', 'dotted-separators', 'sign-here-block', 'three-column-small-print']),
 ('pr-reseller-riffi', 'Riffi Audio dealer (reseller) application', ['underscores-caption-left', 'two-column', 'underscore-choices', 'signature-block']),
 ('pr-inv-rutgers', 'Rutgers rental inspection checklist', ['bordered-table', 'row-labels-left', 'column-headers', 'empty-rows']),
 ('pr-school-dcps', 'DCPS school year 2023/2024 enrollment form', ['boxed-cells-caption-left', 'checkbox-glyph', 'yes-no', 'rotated-labels', 'underscores', 'table', 'office-use']),
 ('pr-rental-mmi', 'Housing and Credit Counseling rental application', ['caption-under-line', 'lines-caption-left', 'table', 'checkbox-drawn', 'office-use-grid', 'legal-size']),
 ('pr-med-smhfpg', 'First Physicians Group patient registration information', ['caption-under-line', 'underscores-caption-left', 'underscore-choices', 'checkbox-glyph', 'phone-parentheses']),
 ('pr-med-ctdds', 'Connecticut DDS dental clinic medical history form', ['drawn-underlines', 'yes-no-box-pairs', 'four-column-checkbox-grid']),
 ('pr-emp-barharbor', 'Hotel application for employment', ['boxed-cells-caption-top-left', 'checkbox-drawn', 'circle-one', 'rotated-labels', 'small-print', 'repeated-blocks']),
 ('pr-rental-moland', 'Moland Management application to rent', ['boxed-cells-caption-top-left', 'tiny-captions', 'checkbox-glyph', 'mo-yr-subcaptions', 'text-page']),
 ('pr-signin-osha', 'OSHA training sign-in sheet', ['underscores-unlabeled', 'two-column', 'labels-without-lines']),
 ('pr-coa-usps', 'USPS landlord change of address request', ['underscores-caption-left', 'underscore-choices', 'caption-under-line', 'office-use-table']),
 ('pr-rental-irp60f1', 'Countryside Property Management rental application', ['underscores-caption-left', 'yes-no', 'table', 'office-use']),
 ('pr-med-adventist', 'Adventist Health patient registration form', ['boxed-cells-caption-top-left', 'circle-one', 'checkbox-glyph', 'date-slashes', 'shaded-section-bars']),
 ('pr-vendor-umc', 'UMMC new vendor packet', ['underscores-caption-left', 'checkbox', 'boxed-sections', 'prefilled-internal-text', 'instructions-pages']),
 ('pr-svc-uf', 'University of Florida contract for services', ['inline-blanks', 'notice-address-blocks', 'signature-block', 'dense-terms']),
 ('pr-nda-asu', 'ASU mutual confidentiality agreement template', ['inline-blanks', 'signature-block', 'caption-under-line']),
 ('pr-referral-cavallo', 'Cavallo referral partner agreement', ['inline-blanks', 'signature-block', 'caption-above-line', 'dense-terms']),
 ('pr-med-hagerstown', 'Hagerstown CC dental clinic medical and dental health history', ['boxed-cells-caption-top-left', 'underscores', 'checkbox-glyph', 'yes-no', 'three-column', 'two-column']),
 ('pr-rental-lhc', 'Louisiana Housing Corporation sample rental application', ['boxed-cells-caption-top-left', 'checkbox-glyph', 'yes-no', 'table', 'sub-captions-in-cell']),
 ('pr-med-purdue', 'New patient health history form (one to one health)', ['boxed-tables', 'checkbox-glyph', 'yes-no-columns', 'table', 'family-history-grid']),
 ('pr-merchant-cpay', 'Central Payment merchant processing application and agreement', ['boxed-cells-caption-top-left', 'rotated-labels', 'checkbox-glyph', 'tiny-print', 'signature-block']),
 ('pr-inv-dre', 'California DRE move-in/move-out inventory checklist', ['landscape', 'boxed-grid', 'rotated-labels', 'header-date-blanks']),
 ('pr-inv-bloomington', 'City of Bloomington rental move-in checklist', ['two-column', 'underscores-caption-left', 'signature-block']),
 ('pr-rental-rentcafe', 'Guardian Management / Multifamily NW rental application (Oregon)', ['flattened', 'prefilled-values', 'small-print', 'rotated-labels', 'checkbox', 'caption-under-line', 'stamp-overlay']),
 ('pr-dd-vatc9', 'HMRC VAT Direct Debit instruction (VATC9)', ['comb-boxes', 'prefilled-comb', 'boxed-address', 'a4', 'tinted-background']),
 ('pr-dd-bacs-ddi5', 'Bacs Direct Debit Instruction, small landscape template', ['landscape', 'small-page', 'comb-boxes', 'placeholder-text']),
 ('pr-vendor-brockton', 'City of Brockton vendor setup procedure form', ['instructions-pages', 'underscores-caption-left', 'explanation-lines']),
 ('pr-release-cde', 'California Department of Education sample photo/video release', ['underscores', 'caption-under-line', 'placeholders']),
 ('pr-release-oregon', 'Oregon Department of Education photo/video permission release', ['underscores-caption-left', 'hint-under-line']),
]
kept = sorted(os.path.basename(d) for d in glob.glob(os.path.join(c, 'raw', 'pr-*')))
assert sorted(m[0] for m in META) == kept, (set(kept) ^ set(m[0] for m in META))
lines = []
for slug, title, layouts in META:
    pages = len(json.load(open(os.path.join(c, 'pagedump', slug + '.json')))['pages'])
    lines.append(json.dumps({'slug': slug, 'family': 'printed', 'url': urls[slug], 'title': title, 'pages': pages, 'layouts': layouts}))
with open(os.path.join(c, 'sources.jsonl'), 'a') as fh:
    fh.write('\n'.join(lines) + '\n')
print('appended', len(lines))
