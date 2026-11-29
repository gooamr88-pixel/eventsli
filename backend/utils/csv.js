/**
 * CSV for spreadsheets (RFC 4180), safe to open in Excel.
 *
 * A cell that starts with = + - @ (or a tab / carriage return) is a FORMULA to
 * Excel and Sheets: a log entry holding `=HYPERLINK(...)` would run when an
 * admin opens the download. Such cells get a leading apostrophe, which the
 * spreadsheet shows as plain text. Objects and arrays are written as JSON.
 */
function cell(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const line = (values) => `${values.map(cell).join(',')}\r\n`;

module.exports = { cell, line };
