const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const templatePath = path.join(__dirname, 'guide-template.html');
const outputPdfPath = path.resolve(
  __dirname,
  '..',
  'Algoritma_ve_Risk_Motoru_Egitim_Rehberi.pdf'
);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1400,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  try {
    await win.loadFile(templatePath);
    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      preferCSSPageSize: true,
    });
    fs.writeFileSync(outputPdfPath, pdfBuffer);
    console.log('PDF_CREATED_OK:', outputPdfPath, 'BYTES:', pdfBuffer.length);
    app.exit(0);
  } catch (err) {
    console.error('PDF_CREATE_ERR:', err);
    app.exit(1);
  }
});
