// Audit: what classifyBlank makes of common "Label:" captions (prints kind and label).
import { test } from 'vitest';
import { classifyBlank } from '../../src/engine/classify';
test('classify labels', () => {
  const labels = ['Date of Birth:', 'SSN:', 'Apt:', 'Country:', 'Start Date:', 'Department:', 'Manager:', 'Badge Number:', 'Purpose of Visit:', 'Vehicle Plate:', 'Emergency Contact:', 'Host Name:', 'Nom :', 'Prénom :', 'Unterschrift:', 'Firma:', 'Fecha:', 'Datum:', 'Event:', 'Location:', '(a) First name and middle initial', 'Social security number:', 'Employer identification number:'];
  for (const l of labels) { const c = classifyBlank(l, ''); console.log(JSON.stringify([l, c.kind, c.confidence, c.label, !!(c as { others?: boolean }).others])); }
});
