// Builds audit test PDFs with pdf-lib. Inputs are passed as paths; nothing is executed from them.
//   node mkpdf.cjs images <out.pdf> <srcPdfForSizes> <png1> [png2...]   full-page images at the source's page sizes
//   node mkpdf.cjs rotate <in.pdf> <out.pdf> <deg> [pagesCsv]           sets /Rotate on pages (all when omitted)
//   node mkpdf.cjs concat <out.pdf> <times> <in.pdf>                    repeats a document's pages N times
//   node mkpdf.cjs mixed <out.pdf> <a.pdf> <b.pdf>                       a's pages then b's pages (mixed sizes)
//   node mkpdf.cjs synth <outDir>                                        synthetic families (see below)
//   node mkpdf.cjs encrypt <in.pdf> <out.pdf> <userPw>                   password-protected copy
const fs = require('fs');
const path = require('path');
const lib = require('/home/user/formfilling/node_modules/@cantoo/pdf-lib');
const { PDFDocument, StandardFonts, degrees, rgb, PDFName, PDFNumber } = lib;

async function images(out, src, pngs) {
  const s = await PDFDocument.load(fs.readFileSync(src), { ignoreEncryption: true });
  const sizes = s.getPages().map((p) => {
    const { width, height } = p.getSize();
    const rot = p.getRotation().angle % 180 !== 0;
    return rot ? [height, width] : [width, height];
  });
  const doc = await PDFDocument.create();
  for (let i = 0; i < pngs.length; i++) {
    const img = /\.jpe?g$/i.test(pngs[i]) ? await doc.embedJpg(fs.readFileSync(pngs[i])) : await doc.embedPng(fs.readFileSync(pngs[i]));
    const [w, h] = sizes[i] ?? sizes[0];
    const page = doc.addPage([w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  fs.writeFileSync(out, await doc.save());
}


// Upright on screen but stored turned: content drawn a quarter turn counter-clockwise on a landscape
// MediaBox, then /Rotate 90 (how Word and many scanners save portrait pages).
async function turned(inp, out) {
  const s = await PDFDocument.load(fs.readFileSync(inp), { ignoreEncryption: true });
  const doc = await PDFDocument.create();
  const embedded = await doc.embedPages(s.getPages());
  for (const e of embedded) {
    const { width: w, height: h } = e;
    const page = doc.addPage([h, w]);
    page.drawPage(e, { x: h, y: 0, rotate: degrees(90) });
    page.setRotation(degrees(90));
  }
  fs.writeFileSync(out, await doc.save());
}

async function rotate(inp, out, deg, pages) {
  const doc = await PDFDocument.load(fs.readFileSync(inp));
  const list = pages ? pages.split(',').map(Number) : doc.getPages().map((_, i) => i);
  for (const i of list) doc.getPage(i).setRotation(degrees(Number(deg)));
  fs.writeFileSync(out, await doc.save());
}

async function concat(out, times, inp) {
  const src = await PDFDocument.load(fs.readFileSync(inp));
  const doc = await PDFDocument.create();
  for (let t = 0; t < Number(times); t++) {
    const pages = await doc.copyPages(src, src.getPageIndices());
    pages.forEach((p) => doc.addPage(p));
  }
  fs.writeFileSync(out, await doc.save());
}

async function mixed(out, a, b) {
  const doc = await PDFDocument.create();
  for (const f of [a, b]) {
    const src = await PDFDocument.load(fs.readFileSync(f));
    const pages = await doc.copyPages(src, src.getPageIndices());
    pages.forEach((p) => doc.addPage(p));
  }
  fs.writeFileSync(out, await doc.save());
}

async function encrypt(inp, out, pw) {
  const doc = await PDFDocument.load(fs.readFileSync(inp));
  doc.encrypt({ userPassword: pw, ownerPassword: pw + '-owner', permissions: { printing: 'highResolution', modifying: false, copying: false, annotating: false, fillingForms: true, contentAccessibility: true, documentAssembly: false } });
  fs.writeFileSync(out, await doc.save());
}

/** Synthetic one-page forms for families not covered by public samples. */
async function synth(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const make = async (name, size, draw) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage(size);
    await draw(page, font, bold, doc);
    fs.writeFileSync(path.join(dir, name + '.pdf'), await doc.save());
  };
  const txt = (page, font, s, x, yTop, size = 10) => page.drawText(s, { x, y: page.getHeight() - yTop, size, font });
  const hline = (page, x1, x2, yTop, t = 0.6) => page.drawLine({ start: { x: x1, y: page.getHeight() - yTop }, end: { x: x2, y: page.getHeight() - yTop }, thickness: t, color: rgb(0, 0, 0) });
  const vline = (page, x, y1, y2, t = 0.6) => page.drawLine({ start: { x, y: page.getHeight() - y1 }, end: { x, y: page.getHeight() - y2 }, thickness: t, color: rgb(0, 0, 0) });

  // 1. Blanks that are only "Label:" followed by empty space (no underscores, no lines).
  await make('label-colon', [612, 792], (p, f, b) => {
    txt(p, b, 'VISITOR REGISTRATION', 72, 72, 14);
    const labels = ['Name:', 'Company:', 'Email:', 'Phone:', 'Address:', 'City:', 'State:', 'ZIP:', 'Date:', 'Host Name:', 'Badge Number:', 'Purpose of Visit:', 'Vehicle Plate:', 'Emergency Contact:', 'Signature:'];
    labels.forEach((l, i) => txt(p, f, l, 72, 120 + i * 32, 11));
  });
  // 2. Same, two columns: "Label:" with the next label 150pt to the right on the same row.
  await make('label-colon-2col', [612, 792], (p, f, b) => {
    txt(p, b, 'EMPLOYEE INFORMATION', 72, 72, 14);
    const rows = [['First Name:', 'Last Name:'], ['Date of Birth:', 'SSN:'], ['Phone:', 'Email:'], ['Street:', 'Apt:'], ['City:', 'State:'], ['ZIP:', 'Country:'], ['Start Date:', 'Department:'], ['Manager:', 'Title:']];
    rows.forEach(([a, c], i) => { txt(p, f, a, 72, 120 + i * 30, 11); txt(p, f, c, 330, 120 + i * 30, 11); });
  });
  // 3. A table of repeated rows: header row, 10 empty ruled rows (e.g. employment history / dependents).
  await make('table-rows', [612, 792], (p, f, b) => {
    txt(p, b, 'DEPENDENTS', 72, 72, 14);
    const cols = [72, 220, 330, 430, 540];
    const heads = ['Full name', 'Relationship', 'Date of birth', 'SSN'];
    const top = 100;
    const rh = 22;
    for (let r = 0; r <= 11; r++) hline(p, 72, 540, top + r * rh);
    cols.forEach((x) => vline(p, x, top, top + 11 * rh));
    heads.forEach((h, i) => txt(p, b, h, cols[i] + 4, top + 15, 9));
    txt(p, f, 'List every dependent you claim.', 72, top + 11 * rh + 24, 10);
  });
  // 4. Landscape page with underscore blanks.
  await make('landscape', [792, 612], (p, f, b) => {
    txt(p, b, 'SIGN-IN SHEET (LANDSCAPE)', 72, 60, 14);
    txt(p, f, 'Event: ______________________________   Date: ______________   Location: ________________________', 72, 110, 11);
    txt(p, f, 'Organizer name: ____________________________   Phone: ____________________', 72, 150, 11);
    txt(p, f, 'Signature: _________________________________', 72, 520, 11);
  });
  // 5. Non-English (French / German / Spanish) underscore and label forms.
  await make('non-english', [612, 792], (p, f, b) => {
    txt(p, b, 'FORMULAIRE D\u2019INSCRIPTION / ANMELDEFORMULAR / SOLICITUD', 60, 60, 12);
    const lines = ['Nom : ____________________________', 'Pr\u00e9nom : _________________________', 'Adresse : ______________________________________', 'Code postal : __________   Ville : ____________________', 'T\u00e9l\u00e9phone : ____________________', 'Courriel : ______________________________', 'Date de naissance : ____/____/________', 'Name: ____________________________', 'Vorname: _________________________', 'Stra\u00dfe: ______________________________', 'PLZ: __________   Ort: ____________________', 'Geburtsdatum: ____________________', 'Unterschrift: ______________________________', 'Nombre: ____________________________', 'Apellidos: _________________________', 'Correo electr\u00f3nico: ______________________________', 'Fecha: ________________', 'Firma: ______________________________'];
    lines.forEach((l, i) => txt(p, f, l, 60, 100 + i * 30, 11));
  });
}

(async () => {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'images') await images(a[0], a[1], a.slice(2));
  else if (cmd === 'turned') await turned(a[0], a[1]);
  else if (cmd === 'rotate') await rotate(a[0], a[1], a[2], a[3]);
  else if (cmd === 'concat') await concat(a[0], a[1], a[2]);
  else if (cmd === 'mixed') await mixed(a[0], a[1], a[2]);
  else if (cmd === 'encrypt') await encrypt(a[0], a[1], a[2]);
  else if (cmd === 'synth') await synth(a[0]);
  else if (cmd === 'xfa') return;
  else throw new Error('unknown command ' + cmd);
  console.log('ok', cmd);
})().catch((e) => { console.error(e); process.exit(1); });

// Dynamic XFA (XFA-only) stand-in: the "Please wait..." page every such form carries, an /AcroForm with an /XFA
// array (template + datasets) and no /Fields, and /NeedsRendering, which is what a viewer without XFA sees.
if (process.argv[2] === 'xfa') (async () => {
  const out = process.argv[3];
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const msg = ['Please wait...', '', 'If this message is not eventually replaced by the proper contents of the document, your PDF', 'viewer may not be able to display this type of document.', '', 'You can upgrade to the latest version of Adobe Reader for Windows, Mac, or Linux by', 'visiting http://www.adobe.com/go/reader_download.'];
  msg.forEach((s, i) => page.drawText(s, { x: 40, y: 740 - i * 16, size: i === 0 ? 14 : 10, font }));
  const template = `<?xml version="1.0" encoding="UTF-8"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb"><pageSet><pageArea name="Page1"><contentArea x="0.25in" y="0.25in" w="8in" h="10.5in"/><medium stock="letter"/></pageArea></pageSet><subform name="Applicant" layout="tb"><field name="FamilyName" w="3in" h="9mm"><caption><value><text>Family name</text></value></caption><ui><textEdit/></ui></field><field name="GivenName" w="3in" h="9mm"><caption><value><text>Given name(s)</text></value></caption><ui><textEdit/></ui></field><field name="DOB" w="2in" h="9mm"><caption><value><text>Date of birth (YYYY-MM-DD)</text></value></caption><ui><dateTimeEdit/></ui></field><field name="Sex" w="2in" h="9mm"><caption><value><text>Sex</text></value></caption><ui><choiceList/></ui><items><text>F</text><text>M</text><text>X</text></items></field></subform></subform></template></xdp:xdp>`;
  const datasets = `<?xml version="1.0" encoding="UTF-8"?><xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1><Applicant><FamilyName/><GivenName/><DOB/><Sex/></Applicant></form1></xfa:data></xfa:datasets>`;
  const ctx = doc.context;
  const t = ctx.register(ctx.flateStream(template));
  const d = ctx.register(ctx.flateStream(datasets));
  const acro = ctx.obj({ Fields: [], XFA: [lib.PDFString.of('template'), t, lib.PDFString.of('datasets'), d] });
  doc.catalog.set(PDFName.of('AcroForm'), ctx.register(acro));
  doc.catalog.set(PDFName.of('NeedsRendering'), lib.PDFBool.True);
  fs.writeFileSync(out, await doc.save());
  console.log('ok xfa');
})();
