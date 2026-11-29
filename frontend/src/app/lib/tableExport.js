/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A list on screen, saved as Excel or CSV (2026-11-29: "I cannot download").
 *
 *   await exportTable({
 *     format: 'xlsx' | 'csv',
 *     filename: 'adel-ogla-reservations',          // no extension
 *     sheet: 'Reservations',
 *     title: 'Adel OglA — offline reservations',   // first line of the sheet
 *     columns: [{ header, value: (row) => …, kind: 'text'|'money'|'date'|'number', width }],
 *     rows,
 *   });
 *
 * Money arrives in MINOR units with its currency (`value` returns
 * `{ cents, currency }`) and is written as a real number, so a spreadsheet can
 * add it up. Dates are real dates. CSV cells that a spreadsheet would run as a
 * formula (= + - @) are written as text. exceljs loads only on click.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { minorUnits } from './markets';

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A file-name-safe slug: "Adel OglA" → "adel-ogla". */
export function fileSlug(text) {
  return String(text || 'export').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'export';
}

/** The plain value of one cell, as CSV and the tests read it. */
export function cellValue(column, row) {
  const v = column.value(row);
  if (v === null || v === undefined) return '';
  if (column.kind === 'money') {
    if (typeof v !== 'object') return v;
    const units = Number(v.cents || 0) / 10 ** minorUnits(v.currency);
    return units.toFixed(minorUnits(v.currency));
  }
  if (column.kind === 'date') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace('T', ' ').slice(0, 16);
  }
  return v;
}

export function csvCell(value) {
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns, rows) {
  const line = (cells) => `${cells.map(csvCell).join(',')}\r\n`;
  return `﻿${line(columns.map((c) => c.header))}${rows.map((r) => line(columns.map((c) => cellValue(c, r)))).join('')}`;
}

/** The workbook, built with the exceljs it is given (testable without a browser). */
export function buildWorkbook(ExcelJS, { sheet = 'Sheet1', title, columns, rows }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Eventsli';
  wb.created = new Date();
  const ws = wb.addWorksheet(sheet.slice(0, 31));
  let headerRow = 1;
  if (title) {
    ws.addRow([title]).font = { bold: true, size: 14 };
    ws.addRow([`Exported ${new Date().toLocaleString('en-US')} · ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`]).font = { color: { argb: 'FF6B7280' }, size: 10 };
    ws.addRow([]);
    headerRow = 4;
  }
  const head = ws.addRow(columns.map((c) => c.header));
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD61F2C' } };
    cell.alignment = { vertical: 'middle' };
  });
  head.height = 20;

  for (const r of rows) {
    const row = ws.addRow(columns.map((c) => {
      const v = c.value(r);
      if (v === null || v === undefined) return null;
      if (c.kind === 'money' && typeof v === 'object') return Number(v.cents || 0) / 10 ** minorUnits(v.currency);
      if (c.kind === 'date') { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
      return v;
    }));
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (c.kind === 'money') cell.numFmt = '#,##0.00';
      if (c.kind === 'date') cell.numFmt = 'yyyy-mm-dd hh:mm';
    });
  }

  columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width || (c.kind === 'date' ? 18 : c.kind === 'money' ? 14 : 22); });
  ws.views = [{ state: 'frozen', ySplit: headerRow }];
  if (rows.length) ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: columns.length } };
  return wb;
}

export async function exportTable({ format = 'xlsx', filename, sheet, title, columns, rows }) {
  if (format === 'csv') {
    saveBlob(new Blob([toCsv(columns, rows)], { type: 'text/csv;charset=utf-8' }), `${filename}.csv`);
    return rows.length;
  }
  const mod = await import('exceljs');
  const ExcelJS = mod.default || mod;
  const wb = buildWorkbook(ExcelJS, { sheet, title, columns, rows });
  const buffer = await wb.xlsx.writeBuffer();
  saveBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${filename}.xlsx`);
  return rows.length;
}
